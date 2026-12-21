import { browser } from 'wxt/browser';
import { sendToExtension } from './messaging';
import { withCleanDetails } from './job-details';
import type {
  Application, EducationEntry, ExperienceEntry, JobInfo, Profile, Resume, ResumeMeta, ResumeSlot, ResumeVariant,
  SavedAnswer, Settings, Status, VariantLink,
} from './types';
import { DEFAULT_SETTINGS, STATUSES, cleanSettings, compareStatusEvents } from './types';
import type { SyncMutation } from './sync-protocol';
import { norm } from './text';
import { parseAccent, toAccent } from './accent';
import type { Accent } from './accent';
import { cleanWorkHistory } from './work-history';
import { cleanStatusHistory } from './status-history';
import { getApplications } from './applications-store';
import { startOfDay } from './dates';
import { liveVariants } from './variants';

export { getApplications };

/**
 * The local copy stays in this browser even when job sync is enabled.
 * Keys are split so saving a profile doesn't rewrite the (possibly large) resume, and so the résumé
 * variants' metadata (here) never drags their files (each under its own `variant:<id>` key) along.
 * The single résumé and cover letter follow the same split: metadata here, bytes under `resumeFile`
 * and `coverLetterFile`.
 */
export interface Shape {
  profile: Profile;
  /** Local work history, beside the flat profile and never synced. */
  experience: ExperienceEntry[];
  education: EducationEntry[];
  /** Metadata only: the bytes are under `resumeFile`, so `getAll()` stays small. */
  resume: ResumeMeta | null;
  /** Anschreiben: German applications often require one as a separate upload */
  coverLetter: ResumeMeta | null;
  /** Metadata only: the bytes are under `variant:<id>`, so `getAll()` stays small. */
  variants: ResumeVariant[];
  /** Which variant each application was sent with, by application id. Local only: never in a sync payload. */
  variantLinks: Record<string, VariantLink>;
  /** Plain text of the resume, for the local resume fit. Never synced; backups include it. */
  resumeText: string;
  answers: SavedAnswer[];
  applications: Application[];
  settings: Settings;
}

const DEFAULTS: Shape = {
  profile: {},
  experience: [],
  education: [],
  resume: null,
  coverLetter: null,
  variants: [],
  variantLinks: {},
  resumeText: '',
  answers: [],
  applications: [],
  settings: DEFAULT_SETTINGS,
};
const SHAPE_KEYS = Object.keys(DEFAULTS) as (keyof Shape)[];

export const DOCUMENT_SLOTS: readonly ResumeSlot[] = ['resume', 'coverLetter'];
/** A document's bytes live beside the profile, one key each, like `variant:<id>`. */
export const documentFileKey = (slot: ResumeSlot) => `${slot}File`;

/** Splits a legacy combined document or a backup's nested file into metadata and bytes. */
export function splitStoredDocument(value: unknown): { meta: ResumeMeta | null; file: Resume | null } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { meta: null, file: null };
  const { dataUrl, ...meta } = value as Resume & Record<string, unknown>;
  return { meta: meta as ResumeMeta, file: typeof dataUrl === 'string' ? value as Resume : null };
}

/** Restored or older data can hold numbers or nulls; everything that reads a profile expects text. */
function cleanProfile(value: unknown): Profile {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).flatMap(([key, v]) => {
    if (typeof v === 'string') return [[key, v]];
    return typeof v === 'number' && Number.isFinite(v) ? [[key, String(v)]] : [];
  }));
}

function withDefault<K extends keyof Shape>(key: K, stored: unknown): Shape[K] {
  const value = stored as Shape[K] | undefined;
  if (key === 'profile') return cleanProfile(value) as Shape[K];
  if (key === 'resumeText') return (typeof value === 'string' ? value : '') as Shape[K];
  if (key === 'settings') return { ...DEFAULT_SETTINGS, ...(value as Settings | undefined) } as Shape[K];
  if (key === 'resume' || key === 'coverLetter') return splitStoredDocument(value).meta as Shape[K];
  return value ?? structuredClone(DEFAULTS[key]);
}

/** Moves legacy documents stored inside `resume` / `coverLetter` to their file keys, keeping metadata. */
async function migrateLegacyDocuments(stored: Record<string, unknown>): Promise<void> {
  for (const slot of DOCUMENT_SLOTS) {
    const { meta, file } = splitStoredDocument(stored[slot]);
    if (!meta || !file) continue;
    const key = documentFileKey(slot);
    try {
      const existing = (await browser.storage.local.get(key))[key];
      const next = { ...(splitStoredDocument(existing).meta ?? meta), updatedAt: Date.now() } as ResumeMeta;
      await browser.storage.local.set(existing ? { [slot]: next } : { [slot]: next, [key]: file });
      stored[slot] = next;
    } catch (error) {
      console.error(error);
    }
  }
}

/** Startup and read paths use this so an older store loses its last inline document blobs. */
export async function migrateStoredDocuments(): Promise<void> {
  const stored = await browser.storage.local.get([...DOCUMENT_SLOTS]);
  await migrateLegacyDocuments(stored as Record<string, unknown>);
}

async function get<K extends keyof Shape>(key: K): Promise<Shape[K]> {
  return withDefault(key, (await browser.storage.local.get(key))[key]);
}

async function set<K extends keyof Shape>(key: K, value: Shape[K]): Promise<void> {
  await browser.storage.local.set({ [key]: value });
}

export const id = () => crypto.randomUUID();

export const getProfile = () => get('profile');
/**
 * Write only the fields given, so edits made elsewhere meanwhile (the side panel, another tab) are kept. The
 * background merges them in its write queue, so two pages saving at once or a backup restore can't drop a field.
 */
export async function updateProfile(fields: Profile): Promise<void> {
  await sendToExtension({ type: 'update-profile', fields });
}
/** Background only: call it through the write queue (`updateLocalProfile`), never from a page. */
export const mergeProfile = async (fields: unknown) => set('profile', { ...(await getProfile()), ...cleanProfile(fields) });

/** Save one or both history lists from the Profile page, sanitized before writing. */
export async function updateWorkHistory(patch: Partial<Pick<Shape, 'experience' | 'education'>>): Promise<void> {
  const next = cleanWorkHistory({
    experience: patch.experience ?? (await get('experience')),
    education: patch.education ?? (await get('education')),
  });
  await browser.storage.local.set({ experience: next.experience, education: next.education });
}
/** Loads a document's bytes on demand; `getAll()` and React pages only carry its metadata. */
export async function getDocumentFile(slot: ResumeSlot): Promise<Resume | null> {
  const key = documentFileKey(slot);
  const stored = await browser.storage.local.get([key, slot]) as Record<string, unknown>;
  const direct = stored[key] as Resume | undefined;
  if (direct && typeof direct.dataUrl === 'string') return direct;
  const { file } = splitStoredDocument(stored[slot]);
  if (!file) return null;
  await migrateLegacyDocuments({ [slot]: stored[slot] });
  return file;
}

export async function saveDocumentFile(slot: ResumeSlot, file: Resume | null): Promise<void> {
  const key = documentFileKey(slot);
  if (!file) {
    await browser.storage.local.set({ [slot]: null });
    await browser.storage.local.remove(key);
    return;
  }
  const meta: ResumeMeta = { name: file.name, type: file.type, size: file.size, updatedAt: Date.now() };
  // Metadata and bytes land together, so a document never exists without its file.
  await browser.storage.local.set({ [slot]: meta, [key]: file });
}

export const getResume = () => getDocumentFile('resume');
export const saveResume = (r: Resume | null) => saveDocumentFile('resume', r);
export const getCoverLetter = () => getDocumentFile('coverLetter');
export const saveCoverLetter = (r: Resume | null) => saveDocumentFile('coverLetter', r);
export const getVariants = () => get('variants');
export const getVariantLinks = () => get('variantLinks');
/** A variant's bytes, beside the profile rather than inside it: one key per variant. */
export const variantFileKey = (variantId: string) => `variant:${variantId}`;
export async function getVariantFile(variantId: string): Promise<Resume | null> {
  const key = variantFileKey(variantId);
  const value = (await browser.storage.local.get(key))[key] as Resume | undefined;
  return value ?? null;
}
export const getResumeText = () => get('resumeText');
export const saveResumeText = (text: string) => set('resumeText', text);
export const getAnswers = () => get('answers');
/** Background only: pages change answers with `editAnswer`, so the write queue can merge them. */
export const saveAnswers = (a: SavedAnswer[]) => set('answers', a);
export const getSettings = async (): Promise<Settings> => cleanSettings((await browser.storage.local.get('settings')).settings);
/** Background only: pages change settings with `updateSettings`, so the write queue can merge them. */
export const saveSettings = (s: Settings) => set('settings', s);

/** A variant edit from the Profile page, applied in the background's write queue like answers and jobs. */
export type VariantEdit =
  | { kind: 'add'; name: string; note?: string; file: Resume }
  | { kind: 'update'; id: string; patch: { name?: string; note?: string } }
  | { kind: 'replace'; id: string; file: Resume }
  | { kind: 'delete'; id: string };

export const addVariant = (name: string, note: string | undefined, file: Resume): Promise<ResumeVariant> =>
  sendToExtension({ type: 'edit-variant', edit: { kind: 'add', name, note, file } });

export const updateVariant = (id: string, patch: { name?: string; note?: string }): Promise<ResumeVariant> =>
  sendToExtension({ type: 'edit-variant', edit: { kind: 'update', id, patch } });

export const replaceVariantFile = (id: string, file: Resume): Promise<ResumeVariant> =>
  sendToExtension({ type: 'edit-variant', edit: { kind: 'replace', id, file } });

export const deleteVariant = (id: string): Promise<void> =>
  sendToExtension({ type: 'edit-variant', edit: { kind: 'delete', id } });

/** Corrections go through a distinct message so a status edit and a variant choice never share a queue entry. */
export const linkVariant = (applicationId: string, variantId: string): Promise<VariantLink | undefined> =>
  sendToExtension({ type: 'link-variant', applicationId, variantId });

/**
 * Change only the settings given. The background merges them in its write queue, so a backup being marked done
 * while the Settings page or the popup saves a switch keeps both.
 */
export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  await sendToExtension({ type: 'update-settings', patch });
}

/**
 * The accent theme lives under its own keys, outside `Shape`, so backups and restores never carry it. `accentAt` is
 * when it was chosen (or taken from the server), for last-write-wins; a choice made before sync knew themes has none.
 */
const ACCENT = 'accent';
const ACCENT_AT = 'accentAt';
export const getAccent = async (): Promise<Accent> => toAccent((await browser.storage.local.get(ACCENT))[ACCENT]);

/** The stored choice with its time, for sync. The theme is undefined while nothing was ever chosen here. */
export async function getAccentChoice(): Promise<{ accent: Accent | undefined; at: number }> {
  const stored = await browser.storage.local.get([ACCENT, ACCENT_AT]);
  const at = stored[ACCENT_AT];
  return { accent: parseAccent(stored[ACCENT]), at: typeof at === 'number' && Number.isSafeInteger(at) && at > 0 ? at : 0 };
}

/** Background only: the write queue in sync-client.ts serialises it with sync's own writes. */
export const storeAccent = (accent: Accent, at: number): Promise<void> =>
  browser.storage.local.set({ [ACCENT]: accent, [ACCENT_AT]: at });

/** From a page: the background records the choice and syncs it. Rejects when the choice isn't saved. */
export async function saveAccent(accent: Accent): Promise<void> {
  await sendToExtension({ type: 'save-accent', accent });
}

/** Calls `fn` when another page of the extension picks a theme. */
export function onAccentChange(fn: (accent: Accent) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>, area: string) => {
    if (area === 'local' && ACCENT in changes) fn(toAccent(changes[ACCENT]!.newValue));
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

export async function getAll(): Promise<Shape> {
  const stored = await browser.storage.local.get(SHAPE_KEYS) as Record<string, unknown>;
  // An older store still has the document bytes inside these keys; move them out once.
  await migrateLegacyDocuments(stored);
  return Object.fromEntries(SHAPE_KEYS.map((key) => [key, withDefault(key, stored[key])])) as unknown as Shape;
}

/**
 * Everything a backup holds, variant files included, as it was at one moment. One `get` call is one read
 * of the store, so a restore or an edit landing meanwhile can't pair old metadata with new bytes. The file
 * keys come from an earlier read of the list, so a list that changed in between is read again.
 */
export async function readSnapshot(): Promise<{
  data: Shape;
  files: Map<string, Resume>;
  documents: Record<ResumeSlot, Resume | null>;
}> {
  const keys = [...SHAPE_KEYS, ...DOCUMENT_SLOTS.map(documentFileKey)];
  for (let attempt = 0; attempt < 5; attempt++) {
    const wanted = new Set(liveVariants(await getVariants()).map((variant) => variant.id));
    const stored = await browser.storage.local.get([...keys, ...[...wanted].map(variantFileKey)]) as Record<string, unknown>;
    const data = Object.fromEntries(SHAPE_KEYS.map((key) => [key, withDefault(key, stored[key])])) as unknown as Shape;
    const live = liveVariants(data.variants);
    if (live.some((variant) => !wanted.has(variant.id))) continue;
    const documents = Object.fromEntries(DOCUMENT_SLOTS.map((slot) => {
      const file = stored[documentFileKey(slot)] as Resume | undefined;
      const legacy = splitStoredDocument(stored[slot]).file;
      const doc = file ?? legacy;
      return [slot, doc && typeof doc.dataUrl === 'string' ? doc : null];
    })) as Record<ResumeSlot, Resume | null>;
    await migrateLegacyDocuments({ ...stored });
    const files = new Map(live.flatMap((variant) => {
      const file = stored[variantFileKey(variant.id)] as Resume | undefined;
      return file ? [[variant.id, file] as const] : [];
    }));
    return { data, files, documents };
  }
  throw new Error('Your résumé variants kept changing. Try again.');
}

/**
 * A backup as read from a file. The background checks its job list and its variant data before restoring
 * anything, and lays its settings over the current ones without changing when the last backup was made.
 * `variants` arrives with each variant's file nested; the background validates it and splits the bytes out.
 */
export type Backup = Omit<Shape, 'applications' | 'settings' | 'variants' | 'variantLinks' | 'resumeText' | 'resume' | 'coverLetter'> & {
  applications: unknown;
  settings: unknown;
  variants?: unknown;
  variantLinks?: unknown;
  /** Absent in older backups, which then leave the stored text as it is. */
  resumeText?: string;
  /** Older backups nest each document's bytes here; restore splits them back out. */
  resume?: Resume | ResumeMeta | null;
  coverLetter?: Resume | ResumeMeta | null;
};

/** What a restore put back, so Settings can say so without re-reading storage. */
export interface RestoreCounts {
  applications: number;
  answers: number;
  variants: number;
  links: number;
}

export type RestoreReply = { ok: true; counts: RestoreCounts } | { ok: false; error: string };

/**
 * One piece of a restore. Extension messages are limited to 64 MiB in Chromium and a full backup is larger,
 * so each file travels alone and everything else is cut into slices.
 */
export type RestorePart =
  | { kind: 'file'; slot: 'resume' | 'coverLetter' | number; file: unknown }
  | { kind: 'text'; text: string };

export type RestoreMessage =
  | { type: 'restore-part'; restoreId: string; index: number; part: RestorePart }
  | { type: 'restore-commit'; restoreId: string; parts: number }
  | { type: 'restore-abort'; restoreId: string };

export const RESTORE_SLICE = 4 * 1024 * 1024;

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';

export function restoreParts(data: Backup, slice = RESTORE_SLICE): RestorePart[] {
  const parts: RestorePart[] = [];
  const rest: Record<string, unknown> = { ...data };
  for (const slot of ['resume', 'coverLetter'] as const) {
    if (!isObject(data[slot])) continue;
    parts.push({ kind: 'file', slot, file: data[slot] });
    rest[slot] = null;
  }
  if (Array.isArray(data.variants)) {
    rest.variants = data.variants.map((variant, slot) => {
      if (!isObject(variant) || !isObject(variant.file)) return variant;
      const { file, ...metadata } = variant;
      parts.push({ kind: 'file', slot, file });
      return metadata;
    });
  }
  const text = JSON.stringify(rest);
  for (let from = 0; from < text.length;) {
    let to = Math.min(from + slice, text.length);
    // A cut between the two halves of an emoji would turn each half into a replacement character.
    const last = text.charCodeAt(to - 1);
    if (to < text.length && last >= 0xd800 && last <= 0xdbff) to--;
    parts.push({ kind: 'text', text: text.slice(from, to) });
    from = to;
  }
  return parts;
}

/**
 * Sends a backup to the background, which stages the parts and then swaps everything in one write. Nothing
 * stored changes unless that last step succeeds.
 */
export async function replaceAll(data: Backup): Promise<RestoreCounts> {
  const restoreId = id();
  const send = (message: RestoreMessage) => sendToExtension<RestoreReply | undefined>(message);
  const parts = restoreParts(data);
  try {
    for (const [index, part] of parts.entries()) await send({ type: 'restore-part', restoreId, index, part });
    const result = await send({ type: 'restore-commit', restoreId, parts: parts.length });
    if (!result?.ok) throw new Error(result?.error ?? 'Your backup couldn’t be restored. Try again.');
    return result.counts;
  } catch (error) {
    try {
      await send({ type: 'restore-abort', restoreId });
    } catch (cleanup) {
      // The background clears staged parts at the next restore or start, so only report it.
      console.error('izipply couldn’t discard an unfinished restore.', cleanup);
    }
    throw error;
  }
}

/** Re-run `fn` whenever any stored key changes (from this page, the popup, or a tab). */
export function onChange(fn: () => void): () => void {
  const listener = (changes: Record<string, unknown>, area: string) => {
    if (area === 'local' && SHAPE_KEYS.some((key) => key in changes)) fn();
  };
  browser.storage.onChanged.addListener(listener);
  return () => browser.storage.onChanged.removeListener(listener);
}

/** LinkedIn posting ID from a URL or urlKey, including legacy currentJobId keys; inlined to keep bundles small. */
function linkedInKeyId(value: string): string | undefined {
  const match = /(?:^|[./])linkedin\.com\/(?:(?:comm\/)?jobs\/view\/(?:[^/]*-)?(\d+)|[^#]*currentJobId=(\d+))/.exec(value);
  return match?.[1] ?? match?.[2];
}

function sameJob(a: Application, job: Pick<JobInfo, 'urlKey' | 'company' | 'title'>): boolean {
  if (job.urlKey && a.urlKey === job.urlKey) return true;
  // A LinkedIn posting stored before canonical URLs may carry its ID in currentJobId instead.
  const linked = linkedInKeyId(a.url) ?? linkedInKeyId(a.urlKey);
  if (linked && linkedInKeyId(job.urlKey) === linked) return true;
  return !!job.company && !!job.title && norm(a.company) === norm(job.company) && norm(a.title) === norm(job.title);
}

export function findApplication(apps: Application[], job: Pick<JobInfo, 'urlKey' | 'company' | 'title'>) {
  return apps.find((a) => sameJob(a, job));
}

export const rank = (s: Status) => STATUSES.indexOf(s);
const sent = (s: Status) => s !== 'saved' && s !== 'filled';

/** What an undo asks for: the job and the status being taken back, required so a stale request is refused. */
export interface UndoRequest {
  id: string;
  expected: Status;
}

export type ApplicationEdit =
  /** `variantId` is the variant the owner picked for this application, if any; see `linkFor`. */
  | { kind: 'record'; job: JobInfo; status: Status; variantId?: string | null }
  /** `link` is the attribution a deleted job had, when the owner brings it back. */
  | { kind: 'add'; job: Application; link?: VariantLink }
  | { kind: 'update'; id: string; patch: Partial<Application> }
  | { kind: 'delete'; id: string }
  /** Takes back the job's latest status change: the status and its history entry. */
  | ({ kind: 'undo' } & UndoRequest);

/**
 * What Undo would put back, when the newest history entry is the job's current status and a
 * different status came before it. A second change makes a newer entry, so only the latest change
 * is ever offered; two applications at one company have nothing to swap.
 */
export function undoStatus(app: Application): Status | undefined {
  const ordered = [...app.history].sort(compareStatusEvents);
  const latest = ordered.at(-1);
  if (!latest || latest.status !== app.status) return undefined;
  // One undo per change: nothing older is offered once an event has been taken back.
  if (app.undoneAt != null && app.undoneAt >= latest.at) return undefined;
  const previous = ordered.at(-2);
  return previous && previous.status !== latest.status ? previous.status : undefined;
}

/** What may leave the browser: the stored app without either undo marker. */
export function wireApplication(app: Application): Application {
  const { undoneAt: _local, undid: _wire, ...wire } = app;
  return { ...wire, history: cleanStatusHistory(wire.history) };
}

/**
 * Keeps the applied history entry on appliedAt when a job is recorded or its date sent is
 * corrected. A date-only save on the same local day keeps the stored instant, as the server does.
 */
export function alignAppliedHistory(job: Application, previous?: Application): Application {
  const sent = job.appliedAt;
  if (sent == null) return job;
  const applied = job.history.flatMap((event, index) => (event.status === 'applied' ? [{ event, index }] : []));
  if (!applied.length) return job;
  let target: { event: Application['history'][number]; index: number } | undefined;
  if (previous?.appliedAt != null) {
    if (startOfDay(new Date(previous.appliedAt)) === startOfDay(new Date(sent))) return job;
    const exact = applied.filter(({ event }) => event.at === previous.appliedAt);
    if (exact.length === 1) target = exact[0];
  }
  if (!target) {
    if (applied.length === 1) target = applied[0];
    else {
      const created = applied.filter(({ event }) => Math.abs(event.at - job.createdAt) < 1000 && event.at > sent);
      if (created.length === 1) target = created[0];
    }
  }
  if (!target || target.event.at === sent) return job;
  const history = job.history
    .map((event, index) => (index === target.index ? { ...event, at: sent } : event))
    .sort(compareStatusEvents);
  return { ...job, history };
}

/** See `linkFor` for what `variantId` says: a picked variant, `null` for a résumé that isn't one, or unknown. */
export const recordJob = (job: JobInfo, status: Status, variantId?: string | null): Promise<Application> =>
  sendToExtension({ type: 'edit-application', edit: { kind: 'record', job, status, variantId } });

export const addApplication = (job: Application, link?: VariantLink): Promise<Application> =>
  sendToExtension({ type: 'edit-application', edit: { kind: 'add', job, link } });

export async function updateApplication(id: string, patch: Partial<Application>): Promise<void> {
  await sendToExtension({ type: 'edit-application', edit: { kind: 'update', id, patch } });
}

/** Resolves to the variant link the job had, so an undo can give it back. */
export const deleteApplication = (id: string): Promise<VariantLink | undefined> =>
  sendToExtension({ type: 'edit-application', edit: { kind: 'delete', id } });

/** Takes back the latest status change, if it still is the latest one. */
export const undoApplication = (request: UndoRequest): Promise<Application | undefined> =>
  sendToExtension({ type: 'edit-application', edit: { kind: 'undo', ...request } });

export function editApplications(apps: Application[], edit: ApplicationEdit): {
  apps: Application[]; job?: Application; change?: SyncMutation;
  /** A record created this application or moved its status forward, so this is an application event now. */
  recorded?: boolean;
  /** The application as it was before a record. */
  previous?: Application;
} {
  const existing = 'job' in edit
    ? findApplication(apps, edit.job)
    : apps.find((a) => a.id === edit.id);
  const now = Math.max(Date.now(), existing ? existing.updatedAt + 1 : 0);

  if (edit.kind === 'delete') {
    if (!existing) return { apps };
    return {
      apps: apps.filter((a) => a.id !== edit.id),
      change: { kind: 'delete', id: edit.id, updatedAt: now },
    };
  }
  if (edit.kind === 'undo') {
    if (!existing || existing.status !== edit.expected) return { apps };
    const ordered = [...existing.history].sort(compareStatusEvents);
    const back = undoStatus(existing);
    const undone = ordered.at(-1);
    if (!back || !undone) return { apps };
    const history = cleanStatusHistory(ordered.slice(0, -1));
    const previous = history.at(-1);
    const job: Application = {
      ...existing,
      status: back,
      history,
      // A move back to an unsent status drops the date sent; otherwise the application keeps its day.
      appliedAt: sent(back) ? (existing.appliedAt ?? (previous && !previous.undated ? previous.at : undefined)) : undefined,
      updatedAt: now,
      // Remember that this change is spent, without ever sending that memory.
      undoneAt: undone.at,
    };
    return {
      apps: apps.map((item) => item.id === existing.id ? job : item),
      job,
      // The marker names the one event this push takes back; it lives only in the queue item.
      change: { kind: 'upsert', job: { ...wireApplication(job), undid: { status: undone.status, at: undone.at } } },
    };
  }
  if (edit.kind === 'add' && existing) return { apps, job: existing };
  if (edit.kind === 'update' && !existing) return { apps };

  let job: Application;
  let recorded = false;
  if (edit.kind === 'add') {
    job = edit.job;
  } else if (edit.kind === 'update' && existing) {
    // A date-only save on the same day keeps the stored instant, as the server keeps it.
    const patch = { ...edit.patch };
    if (patch.appliedAt !== undefined && existing.appliedAt != null
      && startOfDay(new Date(patch.appliedAt)) === startOfDay(new Date(existing.appliedAt))) {
      patch.appliedAt = existing.appliedAt;
    }
    job = { ...existing, ...patch, updatedAt: now };
    if (edit.patch.status && edit.patch.status !== existing.status) {
      job.history = [...existing.history, { status: edit.patch.status, at: now }];
      if (edit.patch.status === 'applied' && !job.appliedAt) job.appliedAt = now;
      if (edit.patch.status === 'saved' || edit.patch.status === 'filled') job.appliedAt = undefined;
      // A new change is a new undo opportunity.
      job.undoneAt = undefined;
    }
  } else if (edit.kind === 'record') {
    if (existing) {
      // Filling a form you already sent must not demote that application.
      const forward = rank(edit.status) > rank(existing.status) && rank(existing.status) < rank('applied');
      recorded = forward;
      job = {
        ...existing,
        company: existing.company || edit.job.company,
        title: existing.title || edit.job.title,
        location: existing.location || edit.job.location,
        // Details already on the job stay; a page seen later only fills the ones it never had.
        ...(!existing.companyMeta && edit.job.companyMeta && { companyMeta: edit.job.companyMeta }),
        ...(!existing.requirements && edit.job.requirements && { requirements: edit.job.requirements }),
        ...(!existing.tasks && edit.job.tasks && { tasks: edit.job.tasks }),
        // Text the owner pasted, edited or cleared is kept; read text fills only a job that never had any.
        ...(existing.postingText === undefined && edit.job.postingText && { postingText: edit.job.postingText }),
        status: forward ? edit.status : existing.status,
        history: forward ? [...existing.history, { status: edit.status, at: now }] : existing.history,
        appliedAt: forward && edit.status === 'applied' ? now : existing.appliedAt,
        updatedAt: now,
      };
    } else {
      recorded = true;
      job = {
        id: id(), ...edit.job, status: edit.status,
        appliedAt: edit.status === 'applied' ? now : undefined,
        createdAt: now, updatedAt: now, notes: '', history: [{ status: edit.status, at: now }],
      };
    }
  } else {
    return { apps };
  }
  // Stored and pushed within the protocol's limits, whichever page the edit came from.
  job = withCleanDetails(alignAppliedHistory({ ...job, history: cleanStatusHistory(job.history) }, existing));
  return {
    apps: existing ? apps.map((item) => item.id === existing.id ? job : item) : [job, ...apps],
    job,
    change: { kind: 'upsert', job },
    recorded,
    previous: existing,
  };
}

export type AnswerEdit =
  /** Answers typed into a submitted form: add or update by question, the most recent answer wins. */
  | { kind: 'learn'; found: { question: string; answer: string }[]; company: string }
  /** Set one answer's text, adding it with this question if it isn't saved (any more). */
  | { kind: 'set'; id: string; question: string; answer: string }
  | { kind: 'update'; id: string; patch: Partial<Pick<SavedAnswer, 'question' | 'answer'>> }
  | { kind: 'delete'; id: string };

/**
 * Change one answer, or learn several, without rewriting the others. The background applies it in its write
 * queue, so the side panel, a submitted form and the dashboard can't undo each other's edits. Returns how many
 * answers changed.
 */
export const editAnswer = (edit: AnswerEdit): Promise<number> =>
  sendToExtension({ type: 'edit-answer', edit });

export async function learnAnswers(found: { question: string; answer: string }[], company: string): Promise<number> {
  return found.length ? editAnswer({ kind: 'learn', found, company }) : 0;
}

export function editAnswers(answers: SavedAnswer[], edit: AnswerEdit): { answers: SavedAnswer[]; changed: number } {
  const now = Date.now();
  if (edit.kind === 'delete') {
    const next = answers.filter((a) => a.id !== edit.id);
    return { answers: next, changed: answers.length - next.length };
  }
  if (edit.kind === 'update' || edit.kind === 'set') {
    const existing = answers.find((a) => a.id === edit.id);
    if (!existing) {
      if (edit.kind === 'update') return { answers, changed: 0 };
      return { answers: [{ id: edit.id, question: edit.question, answer: edit.answer, updatedAt: now }, ...answers], changed: 1 };
    }
    const patch = edit.kind === 'set' ? { answer: edit.answer } : edit.patch;
    return { answers: answers.map((a) => (a === existing ? { ...a, ...patch, updatedAt: now } : a)), changed: 1 };
  }
  const next = [...answers];
  let changed = 0;
  for (const f of edit.found) {
    const at = next.findIndex((a) => norm(a.question) === norm(f.question));
    if (at >= 0) {
      if (next[at]!.answer === f.answer) continue;
      next[at] = { ...next[at]!, answer: f.answer, learnedFrom: edit.company, updatedAt: now };
    } else {
      next.push({ id: id(), question: f.question, answer: f.answer, learnedFrom: edit.company, updatedAt: now });
    }
    changed++;
  }
  return { answers: next, changed };
}
