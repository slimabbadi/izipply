import { browser } from 'wxt/browser';
import { parseAccent } from './accent';
import { withCleanDetails } from './job-details';
import { array, enumOf, integer, nullable, object, optional, string, uuid } from './schema';
import { syncAccent, syncAccentMutation, syncApplication, syncChange, syncMutation, syncPull } from './sync-protocol';
import type { SyncAccent, SyncAccentMutation, SyncChange, SyncMutation, SyncPull } from './sync-protocol';
import {
  DOCUMENT_SLOTS, alignAppliedHistory, documentFileKey, editAnswers, editApplications, getAccentChoice, getAnswers,
  getApplications, getSettings, getVariantLinks, getVariants, mergeProfile, migrateStoredDocuments, rank, saveAnswers,
  saveSettings, splitStoredDocument, storeAccent, variantFileKey, wireApplication,
} from './store';
import type { AnswerEdit, ApplicationEdit, Backup, RestoreMessage, RestorePart, RestoreReply, VariantEdit } from './store';
import { cleanSettings, compareStatusEvents } from './types';
import type { Application, Resume, ResumeVariant, Settings, VariantLink } from './types';
import { logSyncFailure, SyncProblem, syncProblem, UNEXPECTED_SYNC } from './sync-error';
import { DOWN, jobId, readState, serverOrigin, UNREACHABLE } from './sync-status';
import type { SyncState } from './sync-status';
import { cleanWorkHistory } from './work-history';
import { cleanStatusHistory } from './status-history';
import {
  applyLinkCorrection, dataUrlBytes, isTombstone, linkFor, liveVariants, MAX_CORRECTIONS, MAX_VARIANT_BYTES,
  MAX_VARIANT_DATA_URL, variantCapProblem,
} from './variants';

export { getSyncStatus, isUnreachable, serverJobLink, serverLink } from './sync-status';
export type { SyncStatus } from './sync-status';

export const SYNC_ALARM = 'job-sync';
export const SYNC_RETRY = 'job-sync-retry';

/** After this many failed runs in a row, Sync now sends nothing and says so. Automatic sync never stops. */
export const SYNC_RETRY_LIMIT = 5;
export const retryLimitMessage = (failures: number) =>
  `Sync has failed ${failures} times in a row. Automatic sync keeps retrying in the background; check your server.`;

/** What one run of the sync loop did, for the dashboard's Sync now. */
export type SyncOutcome = 'synced' | 'waiting' | 'failed' | 'disabled';

export interface SyncRun {
  outcome: SyncOutcome;
  /** The real cause when the run failed. */
  error?: string;
  /** The next automatic attempt, while the backoff waits. */
  retryAt?: number;
  /** Consecutive failures, this failed run included. */
  failures?: number;
}

interface Credentials {
  url: string;
  token: string;
}

// A single background instance writes jobs and the queue together. Network waits stay outside this lock.
let writes = Promise.resolve();
function write<T>(fn: () => Promise<T>): Promise<T> {
  const result = writes.then(fn);
  // The caller gets `result` and its failure. This tail only keeps the queue moving after one.
  // eslint-disable-next-line jobfill/no-swallowed-rejection -- the rejection is delivered through `result`
  writes = result.then(() => undefined, () => undefined);
  return result;
}

/** A restored timestamp: the same bounds the sync protocol uses. */
const restoredTime = integer({ min: 0, max: 8_640_000_000_000_000 });

/** A variant's bytes as a backup nests them. Base64 turns an 8 MB file into at most `MAX_VARIANT_DATA_URL`. */
const restoredFile = object({
  name: string({ max: 300 }),
  type: string({ max: 200 }),
  size: integer({ min: 0, max: MAX_VARIANT_BYTES }),
  dataUrl: string({ max: MAX_VARIANT_DATA_URL }),
});

const restoredVariant = object({
  id: uuid(),
  name: string({ min: 1, max: 60 }),
  note: optional(string({ max: 500 })),
  fileName: string({ max: 300 }),
  type: string({ max: 200 }),
  size: integer({ min: 0, max: MAX_VARIANT_BYTES }),
  createdAt: restoredTime,
  updatedAt: restoredTime,
  deletedAt: optional(nullable(restoredTime)),
  file: optional(restoredFile),
});

const restoredLink = object({
  variantId: string({ min: 1, max: 200 }),
  at: restoredTime,
  source: enumOf(['chosen', 'default'] as const),
  corrections: array(object({
    from: optional(string({ max: 200 })),
    to: string({ max: 200 }),
    at: restoredTime,
  }), { max: MAX_CORRECTIONS }),
});

/** A link map is a plain object; keep own properties only and refuse keys too long for a stored id. */
function restoredLinks(value: unknown): Record<string, VariantLink> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, VariantLink> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (key.length < 1 || key.length > 200) return undefined;
    const parsed = restoredLink.safeParse(raw);
    if (!parsed.success) return undefined;
    Object.defineProperty(out, key, { value: parsed.data, enumerable: true, writable: true, configurable: true });
  }
  return out;
}

const variantName = (value: unknown): string => {
  if (typeof value !== 'string') throw new Error('Give this résumé variant a name.');
  const name = [...value.trim()].slice(0, 60).join('').trimEnd();
  if (!name) throw new Error('Give this résumé variant a name.');
  return name;
};

const variantNote = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const note = [...value.trim()].slice(0, 500).join('').trimEnd();
  return note || undefined;
};

function checkedVariantFile(file: unknown): Resume {
  const parsed = restoredFile.safeParse(file);
  if (!parsed.success) throw new Error('That résumé file isn’t valid. Choose a file under 8 MB.');
  const bytes = dataUrlBytes(parsed.data.dataUrl);
  if (bytes === undefined || bytes !== parsed.data.size) throw new Error('That résumé file is damaged, so it wasn’t saved.');
  return parsed.data;
}

// Keys the store still has to delete: staged restore parts, and files a restore replaced or a tombstone dropped.
// Kept in the store, so a failed removal or an abandoned restore is finished later.
const PENDING = 'pendingRemovals';
const readPending = async (): Promise<string[]> => {
  const stored = (await browser.storage.local.get(PENDING))[PENDING];
  return Array.isArray(stored) ? stored as string[] : [];
};
const stageKey = (restoreId: string, index: number) => `restore:${restoreId}:${index}`;
/** A restore's snapshot of local variant metadata when it started, beside its staged parts. */
const restoreBaselineKey = (restoreId: string) => `restore:${restoreId}:base`;

/**
 * Which pending keys one operation owns. Variant cleanup only reclaims variant bytes; a restore cleanup
 * only takes the staged keys of the restore that owns them, and startup or a completed restore can take all.
 */
type PendingScope =
  | { kind: 'all' }
  | { kind: 'variant' }
  | { kind: 'restore'; restoreId: string }
  | { kind: 'restores' };

const ownsPending = (scope: PendingScope, key: string): boolean => {
  if (scope.kind === 'all') return true;
  if (scope.kind === 'variant') return key.startsWith('variant:');
  if (scope.kind === 'restore') return key.startsWith(`restore:${scope.restoreId}:`);
  return key.startsWith('restore:');
};

/** Inside the write queue only. A key a live variant still uses is never removed. */
async function reclaimPending(scope: PendingScope): Promise<void> {
  try {
    const pending = await readPending();
    const due = pending.filter((key) => ownsPending(scope, key));
    if (!due.length) return;
    const docs = await browser.storage.local.get([...DOCUMENT_SLOTS]);
    const used = new Set(liveVariants(await getVariants()).map((variant) => variantFileKey(variant.id)));
    for (const slot of DOCUMENT_SLOTS) if (docs[slot]) used.add(documentFileKey(slot));
    await browser.storage.local.remove(due.filter((key) => !used.has(key)));
    await browser.storage.local.set({ [PENDING]: pending.filter((key) => !due.includes(key)) });
  } catch (error) {
    // Leftover bytes only cost storage, and the list still names them for the next try.
    console.error('izipply couldn’t remove data a restore replaced. It will try again.', error);
  }
}

const RESTORE_VARIANT_CONFLICT =
  'A résumé variant changed during the restore, so nothing was changed. Check your résumé variants and try again.';

/** All metadata a variant edit can change, for comparing a restore's start with its commit. */
const variantState = (variant: ResumeVariant): string => JSON.stringify([
  variant.id, variant.name, variant.note ?? null, variant.fileName, variant.type, variant.size,
  variant.createdAt, variant.updatedAt, variant.deletedAt ?? null,
]);

async function readRestoreBaseline(restoreId: string): Promise<ResumeVariant[] | undefined> {
  const key = restoreBaselineKey(restoreId);
  const stored = (await browser.storage.local.get(key))[key];
  return Array.isArray(stored)
    && stored.every((item) => !!item && typeof item === 'object' && typeof (item as { id?: unknown }).id === 'string')
    ? stored as ResumeVariant[]
    : undefined;
}

/**
 * Keeps a variant the owner edited or deleted while the restore was running. A backup that would bring
 * back a newly deleted variant, or overwrite a changed one, is refused as a whole instead.
 */
function reconcileVariants(
  before: ResumeVariant[],
  current: ResumeVariant[],
  restored: ResumeVariant[],
): { variants: ResumeVariant[]; preservedLive: Set<string> } | { error: string } {
  const previous = new Map(before.map((variant) => [variant.id, variant]));
  const now = new Map(current.map((variant) => [variant.id, variant]));
  const fromBackup = new Map(restored.map((variant) => [variant.id, variant]));
  const changed = new Set<string>();
  for (const variant of current) {
    const old = previous.get(variant.id);
    if (!old || variantState(old) !== variantState(variant)) changed.add(variant.id);
  }
  for (const variant of before) if (!now.has(variant.id)) changed.add(variant.id);

  const preserved: ResumeVariant[] = [];
  const preservedLive = new Set<string>();
  for (const id of changed) {
    const mine = now.get(id);
    const theirs = fromBackup.get(id);
    if (theirs) {
      if (!mine) return { error: RESTORE_VARIANT_CONFLICT };
      if (isTombstone(theirs)) {
        if (!isTombstone(mine)) return { error: RESTORE_VARIANT_CONFLICT };
        // Both say deleted; keep the owner's newer deletion record.
        fromBackup.set(id, mine);
      } else if (isTombstone(mine) || variantState(mine) !== variantState(theirs)) {
        return { error: RESTORE_VARIANT_CONFLICT };
      }
      continue;
    }
    if (!mine) continue;
    if (!isTombstone(mine)) preservedLive.add(id);
    preserved.push(mine);
  }
  return { variants: [...fromBackup.values(), ...preserved], preservedLive };
}

/**
 * Add, rename, note, replace or tombstone a résumé variant. All edits share the write queue with jobs and
 * restores, so a replace cannot pair new metadata with old bytes or lose a concurrent edit.
 */
export async function editLocalVariant(edit: VariantEdit): Promise<ResumeVariant | undefined> {
  return write(async () => {
    const variants = await getVariants();
    const now = Date.now();
    if (edit.kind === 'add') {
      const name = variantName(edit.name);
      const note = variantNote(edit.note);
      const file = checkedVariantFile(edit.file);
      const variant: ResumeVariant = {
        id: crypto.randomUUID(), name, ...(note && { note }), fileName: file.name, type: file.type,
        size: file.size, createdAt: now, updatedAt: now,
      };
      const next = [...variants, variant];
      const problem = variantCapProblem(next);
      if (problem) throw new Error(problem);
      // Metadata and bytes land together, so a variant never exists without its file.
      await browser.storage.local.set({ variants: next, [variantFileKey(variant.id)]: file });
      return variant;
    }
    const existing = variants.find((variant) => variant.id === edit.id);
    if (edit.kind === 'update') {
      if (!existing || isTombstone(existing)) throw new Error('That résumé variant isn’t there any more.');
      const name = edit.patch.name === undefined ? existing.name : variantName(edit.patch.name);
      const note = edit.patch.note === undefined ? existing.note : variantNote(edit.patch.note);
      const updated: ResumeVariant = {
        ...existing, name, updatedAt: Math.max(now, existing.updatedAt + 1),
      };
      if (note) updated.note = note;
      else delete updated.note;
      await browser.storage.local.set({ variants: variants.map((variant) => variant.id === existing.id ? updated : variant) });
      return updated;
    }
    if (edit.kind === 'replace') {
      if (!existing || isTombstone(existing)) throw new Error('That résumé variant isn’t there any more.');
      const file = checkedVariantFile(edit.file);
      const updated: ResumeVariant = {
        ...existing, fileName: file.name, type: file.type, size: file.size,
        updatedAt: Math.max(now, existing.updatedAt + 1),
      };
      const next = variants.map((variant) => variant.id === existing.id ? updated : variant);
      const problem = variantCapProblem(next);
      if (problem) throw new Error(problem);
      await browser.storage.local.set({ variants: next, [variantFileKey(existing.id)]: file });
      return updated;
    }
    if (edit.kind === 'delete') {
      if (!existing || isTombstone(existing)) return existing;
      const deleted: ResumeVariant = { ...existing, deletedAt: now, updatedAt: Math.max(now, existing.updatedAt + 1) };
      // The tombstone keeps the name for past links; its bytes go through the retryable removal queue.
      await browser.storage.local.set({
        variants: variants.map((variant) => variant.id === existing.id ? deleted : variant),
        [PENDING]: [...await readPending(), variantFileKey(existing.id)],
      });
      await reclaimPending({ kind: 'variant' });
      return deleted;
    }
    return undefined;
  });
}

/**
 * The link map a write has to store, if it changes, built from the operation itself.
 *
 * A record may link an application that isn't sent yet: the owner's pick, or the last choice when the record
 * creates the application or moves it forward and the caller doesn't know the résumé. A fill has settled
 * that already, so nothing is assumed for an application that is `filled`. Recording a job you already sent
 * never claims a résumé for it. Bringing a deleted job back gives it the link it had.
 */
async function variantLinksFor(
  edit: ApplicationEdit,
  job: Application | undefined,
  recorded: boolean,
  previous: Application | undefined,
): Promise<Record<string, VariantLink> | undefined> {
  if (edit.kind === 'record' && job) {
    const applies = edit.variantId === undefined
      ? recorded && previous?.status !== 'filled'
      : !previous || rank(previous.status) < rank('applied');
    if (!applies) return undefined;
    const links = await getVariantLinks();
    const existing = links[job.id];
    // `linkFor` hands back the same object when the link should stay, so identity says whether to write.
    const link = linkFor(await getVariants(), links, job.id, edit.variantId);
    if (link === existing) return undefined;
    const next = { ...links };
    if (link) next[job.id] = link;
    else delete next[job.id];
    return next;
  }
  if (edit.kind === 'add' && job && edit.link) return { ...(await getVariantLinks()), [job.id]: edit.link };
  if (edit.kind === 'delete') {
    const links = await getVariantLinks();
    if (!links[edit.id]) return undefined;
    const rest = { ...links };
    delete rest[edit.id];
    return rest;
  }
  return undefined;
}

async function applyEdit(edit: ApplicationEdit) {
  const result = await write(async () => {
    const { apps, job, change, recorded = false, previous } = editApplications(await getApplications(), edit);
    if (!change) return { job };
    // The link is written in the same set as the job it describes, so the board and the attribution can
    // never disagree: a failed job write takes the link with it.
    const dropped = edit.kind === 'delete' ? (await getVariantLinks())[edit.id] : undefined;
    const variantLinks = await variantLinksFor(edit, job, recorded, previous);
    const state = await readState();
    if (state) state.queue.push(change);
    await browser.storage.local.set({
      applications: apps,
      ...(variantLinks ? { variantLinks } : {}),
      ...(state ? { syncState: state } : {}),
    });
    return { job, dropped };
  });
  syncSoon();
  return result;
}

export const editLocalApplication = async (edit: ApplicationEdit): Promise<Application | undefined> =>
  (await applyEdit(edit)).job;

/** What a page's edit message gets back: the job, or for a deletion the link the job had. */
export async function replyToApplicationEdit(edit: ApplicationEdit): Promise<Application | VariantLink | undefined> {
  const { job, dropped } = await applyEdit(edit);
  return edit.kind === 'delete' ? dropped : job;
}

/**
 * The owner corrected which variant a past application used. Only the link changes: the job's `history`
 * and `updatedAt` stay as they are, because a variant choice is not a status change. Writes nothing when
 * the application or the variant isn't there, so a stale dashboard can't leave a link dangling.
 */
export async function correctVariantLink(applicationId: string, variantId: string): Promise<VariantLink | undefined> {
  return write(async () => {
    const apps = await getApplications();
    if (!apps.some((app) => app.id === applicationId)) return undefined;
    const variants = await getVariants();
    if (!variants.some((variant) => variant.id === variantId)) return undefined;
    const links = await getVariantLinks();
    const current = links[applicationId];
    if (current?.variantId === variantId) return current;
    const link = applyLinkCorrection(current, variantId);
    await browser.storage.local.set({ variantLinks: { ...links, [applicationId]: link } });
    return link;
  });
}

/** Profile saves from the dashboard and the side panel share this queue with restores, so neither drops a field. */
export const updateLocalProfile = (fields: unknown) => write(() => mergeProfile(fields));

/** Answer edits from the side panel, submitted forms and the dashboard change one answer each, in the same queue. */
export const editLocalAnswer = (edit: AnswerEdit) => write(async () => {
  const { answers, changed } = editAnswers(await getAnswers(), edit);
  if (changed) await saveAnswers(answers);
  return changed;
});

const fields = (value: unknown): object =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {};

/** A switch saved on the Settings page and a finished backup change different settings, so both are kept. */
export const updateLocalSettings = (patch: Partial<Settings>) =>
  write(async () => saveSettings(cleanSettings({ ...(await getSettings()), ...fields(patch) })));

/**
 * The owner's accent choice from the dashboard or popup. The time is the choice's own, always later than the last one
 * kept here, so the latest pick wins on every device. Anything but one of the five themes is refused.
 */
export async function saveLocalAccent(value: unknown): Promise<void> {
  const accent = parseAccent(value);
  if (!accent) throw syncProblem('That isn’t one of the accent colours.');
  await write(async () => storeAccent(accent, Math.max(Date.now(), (await getAccentChoice()).at + 1)));
  syncSoon();
}

type Checked =
  | { error: string }
  | { jobs: Application[]; variants: ResumeVariant[]; files: Map<string, Resume>; links: Record<string, VariantLink> };

/** Validated here rather than in the dashboard, so the pages don't load the schema. */
function checkedBackup(backup: Backup): Checked {
  const jobs = array(syncApplication).safeParse(backup.applications);
  if (!jobs.success) return { error: 'The backup’s application list is damaged, so nothing was changed.' };
  const variants = array(restoredVariant).safeParse(backup.variants);
  if (!variants.success) return { error: 'The backup’s résumé variants are damaged, so nothing was changed.' };
  const links = restoredLinks(backup.variantLinks);
  if (!links) return { error: 'The backup’s résumé links are damaged, so nothing was changed.' };

  const restored: ResumeVariant[] = [];
  const files = new Map<string, Resume>();
  const seen = new Set<string>();
  for (const { deletedAt, file, ...metadata } of variants.data) {
    if (seen.has(metadata.id)) {
      return { error: 'The backup lists the same résumé variant twice, so nothing was changed.' };
    }
    seen.add(metadata.id);
    if (deletedAt != null) {
      // A tombstone's bytes are gone by definition; a file beside it would be bytes nothing can use.
      restored.push({ ...metadata, deletedAt });
      continue;
    }
    // A live variant without its bytes would restore a name that can never fill a form.
    if (!file) {
      return { error: `The backup is missing the file for “${metadata.name}”, so nothing was changed.` };
    }
    // Measure the bytes instead of trusting the declared sizes: a hand-edited file can claim one byte and
    // carry a megabyte, which would slip past a cap that counts what the backup says.
    const bytes = dataUrlBytes(file.dataUrl);
    if (bytes === undefined || bytes !== file.size || bytes !== metadata.size) {
      return { error: `The backup’s file for “${metadata.name}” doesn’t match its recorded size, so nothing was changed.` };
    }
    restored.push({ ...metadata, size: bytes });
    files.set(metadata.id, file);
  }
  return {
    jobs: jobs.data.map((job) => wireApplication(alignAppliedHistory(withCleanDetails(job)))),
    variants: restored, files, links,
  };
}

/** When the owner last did something to a link: recorded it, or corrected it. */
const touchedAt = (link: VariantLink) => Math.max(link.at, link.corrections.at(-1)?.at ?? 0);

/**
 * Jobs and links after a backup is merged into a synced list. A job comes from the backup when it is new or
 * newer, and takes the backup's link with it. A missing link is recovered whatever the job's age, and a
 * correction made here after the backup's record stays.
 */
function mergeIntoLocal(
  localJobs: Application[],
  localLinks: Record<string, VariantLink>,
  jobs: Application[],
  links: Record<string, VariantLink>,
) {
  const applications = new Map(localJobs.map((job) => [job.id, job]));
  const taken = new Set<string>();
  for (const job of jobs) {
    const current = applications.get(job.id);
    if (current && job.updatedAt <= current.updatedAt) continue;
    applications.set(job.id, job);
    taken.add(job.id);
  }
  const merged = { ...localLinks };
  for (const appId of new Set([...taken, ...Object.keys(links)])) {
    if (!applications.has(appId)) continue;
    const local = localLinks[appId];
    const theirs = links[appId];
    if (!local) {
      if (theirs) merged[appId] = theirs;
      continue;
    }
    const correctedSince = local.corrections.length > 0 && (!theirs || touchedAt(local) > touchedAt(theirs));
    if (!taken.has(appId) || correctedSince) continue;
    if (theirs) merged[appId] = theirs;
    else delete merged[appId];
  }
  return { applications: [...applications.values()], links: merged };
}

/** At browser start and after an update, when no restore can be in progress. */
export const cleanUpStorage = () => write(async () => {
  await migrateStoredDocuments();
  await reclaimPending({ kind: 'all' });
});

/** The restore's last step, inside the write queue: everything changes in one `set`, or nothing does. */
async function commitBackup(backup: Backup, staged: string[], restoreId: string): Promise<RestoreReply> {
  const checked = checkedBackup(backup);
  if ('error' in checked) return { ok: false, error: checked.error };
  const { jobs, variants: restored, files } = checked;

  const { lastBackupAt, ...kept } = await getSettings();
  // The backup's settings win, but when this browser last saved a backup stays this browser's. An old backup's
  // `openSidePanelOnClick` is ignored and its missing toolbar setting takes the side-panel default.
  const restoredSettings = fields(backup.settings) as Record<string, unknown>;
  const toolbarOpens = restoredSettings.toolbarOpens === 'popup' || restoredSettings.toolbarOpens === 'sidepanel'
    ? restoredSettings.toolbarOpens
    : 'sidepanel';
  const settings: Settings = cleanSettings({ ...kept, ...restoredSettings, toolbarOpens, lastBackupAt });
  const state = await readState();
  const local = await getVariants();
  let restoredVariants = restored;
  let preservedLive = new Set<string>();
  const baseline = await readRestoreBaseline(restoreId);
  if (baseline) {
    const reconciled = reconcileVariants(baseline, local, restored);
    if ('error' in reconciled) return { ok: false, error: reconciled.error };
    restoredVariants = reconciled.variants;
    preservedLive = reconciled.preservedLive;
  }
  let applications = jobs;
  let variantLinks = checked.links;
  let variants = restoredVariants;
  if (state) {
    ({ applications, links: variantLinks } = mergeIntoLocal(
      await getApplications(), await getVariantLinks(), jobs, checked.links,
    ));
    for (const job of jobs) state.queue.push({ kind: 'upsert', job });
    // A link that survives the merge keeps its résumé, even one the backup doesn't know.
    const linked = new Set(Object.values(variantLinks).map((link) => link.variantId));
    const known = new Set(restoredVariants.map((variant) => variant.id));
    variants = [...restoredVariants, ...local.filter((variant) => linked.has(variant.id) && !known.has(variant.id))];
  }
  const over = variantCapProblem(variants);
  if (over) return { ok: false, error: `That backup is over the limit: ${over} Nothing was changed.` };

  const history = cleanWorkHistory({ experience: backup.experience, education: backup.education });
  const answers = Array.isArray(backup.answers) ? backup.answers : [];
  const documents = Object.fromEntries(DOCUMENT_SLOTS.map((slot) => [slot, splitStoredDocument(backup[slot])])) as Record<
    (typeof DOCUMENT_SLOTS)[number], ReturnType<typeof splitStoredDocument>
  >;
  const previousFiles = await browser.storage.local.get(DOCUMENT_SLOTS.map(documentFileKey));
  const replacedDocuments = DOCUMENT_SLOTS
    .filter((slot) => !documents[slot].file && previousFiles[documentFileKey(slot)] !== undefined)
    .map(documentFileKey);
  const items: Record<string, unknown> = {
    profile: backup.profile,
    experience: history.experience,
    education: history.education,
    resume: documents.resume.meta,
    coverLetter: documents.coverLetter.meta,
    ...(typeof backup.resumeText === 'string' && { resumeText: backup.resumeText }),
    answers,
    applications,
    variants,
    variantLinks,
    settings,
    ...(state ? { syncState: state } : {}),
  };
  for (const slot of DOCUMENT_SLOTS) {
    const file = documents[slot].file;
    if (file) items[documentFileKey(slot)] = file;
  }
  for (const [id, file] of files) items[variantFileKey(id)] = file;
  // The old metadata names every file there is, so no scan of the whole store is needed.
  const replaced = local
    .filter((variant) => !files.has(variant.id) && !preservedLive.has(variant.id))
    .map((variant) => variantFileKey(variant.id));
  items[PENDING] = [
    ...await readPending(), ...replaced, ...replacedDocuments, ...staged, restoreBaselineKey(restoreId),
  ];
  await browser.storage.local.set(items);
  // The restore is the last operation in this queue task, so no newer restore is in progress here.
  await reclaimPending({ kind: 'all' });
  return {
    ok: true,
    counts: {
      applications: jobs.length,
      answers: answers.length,
      variants: restored.length,
      links: Object.entries(checked.links).filter(([appId, link]) => variantLinks[appId] === link).length,
    },
  };
}

/** Puts the parts back together. `undefined` when one is missing, which a newer restore or a restart causes. */
async function stagedBackup(keys: string[]): Promise<Backup | undefined> {
  const stored = await browser.storage.local.get(keys);
  const parts = keys.map((key) => stored[key] as RestorePart | undefined);
  if (!parts.length || !parts.every((part) => part !== undefined)) return undefined;
  const text = parts.map((part) => (part.kind === 'text' ? part.text : '')).join('');
  let backup: Backup & Record<string, unknown>;
  try {
    backup = JSON.parse(text) as Backup & Record<string, unknown>;
  } catch {
    return undefined;
  }
  for (const part of parts) {
    if (part.kind !== 'file') continue;
    if (typeof part.slot === 'number') {
      const variants = backup.variants as { file?: unknown }[] | undefined;
      if (!Array.isArray(variants) || !variants[part.slot]) return undefined;
      variants[part.slot]!.file = part.file;
    } else {
      backup[part.slot] = part.file as Resume;
    }
  }
  return backup;
}

export async function handleRestoreMessage(message: RestoreMessage): Promise<RestoreReply | undefined> {
  const { restoreId } = message;
  if (message.type === 'restore-part') {
    await write(async () => {
      // A new restore discards whatever an abandoned one left behind.
      if (message.index === 0) await reclaimPending({ kind: 'restores' });
      const key = stageKey(restoreId, message.index);
      const baseKey = restoreBaselineKey(restoreId);
      const pending = [...await readPending(), key];
      const items: Record<string, unknown> = { [key]: message.part };
      if (message.index === 0) {
        items[baseKey] = await getVariants();
        pending.push(baseKey);
      } else if ((await browser.storage.local.get(baseKey))[baseKey] === undefined) {
        // An older extension can stage parts without a baseline; keep its restore working.
        items[baseKey] = await getVariants();
        pending.push(baseKey);
      }
      items[PENDING] = pending;
      await browser.storage.local.set(items);
    });
    return undefined;
  }
  if (message.type === 'restore-abort') {
    await write(() => reclaimPending({ kind: 'restore', restoreId }));
    return undefined;
  }
  const reply = await write(async (): Promise<RestoreReply> => {
    const keys = Array.from({ length: message.parts }, (_, index) => stageKey(restoreId, index));
    const backup = await stagedBackup(keys);
    if (!backup) return { ok: false, error: 'The restore was interrupted, so nothing was changed. Try again.' };
    return commitBackup(backup, keys, restoreId);
  });
  if (reply.ok) syncSoon();
  return reply;
}

function credentials(rawUrl: string, rawToken: string): Credentials {
  const url = serverOrigin(rawUrl);
  if (!url) throw syncProblem('Enter the server’s HTTPS address, without a path.');
  const token = rawToken.trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw syncProblem('Copy a device token from the server’s Browser extension settings.');
  return { url, token };
}

// Cloudflare Tunnel and other proxies answer these while the server behind them is down or restarting.
const PROXY_DOWN = new Set([502, 503, 504, 520, 521, 522, 523, 524, 530]);

/** A change the server or this client refused as invalid; sending it again can never succeed. */
class Refused extends Error {}

async function request(config: Credentials, cursor: number, mutation?: SyncMutation | SyncAccentMutation): Promise<unknown> {
  const url = new URL('/api/sync', config.url);
  if (!mutation) url.searchParams.set('cursor', String(cursor));
  // Only protocol keys leave the browser: parsing drops anything else a stored job or an edit carries.
  const body = mutation && (mutation.kind === 'accent' ? syncAccentMutation : syncMutation).safeParse(mutation);
  if (body && !body.success) {
    // The server would refuse it, but only a server that answers can: while it is away or rejects the token,
    // this pull throws first and the change stays queued.
    await pullPage(config, cursor);
    throw new Refused();
  }
  let response: Response;
  try {
    response = await fetch(url, {
      method: mutation ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${config.token}`, ...(mutation ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body.data),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw syncProblem(UNREACHABLE, { cause: error });
  }
  if (PROXY_DOWN.has(response.status)) throw syncProblem(DOWN);
  if (response.status === 401) throw syncProblem('The server rejected this token. Create a new device token and update sync.');
  // Only for pushes: a 404 on a pull or connection test means a wrong address, not a bad change.
  if (mutation && [400, 404, 413, 422].includes(response.status)) throw new Refused();
  if (!response.ok) throw syncProblem('The server couldn’t sync your jobs. Check that it is running the latest izipply version.');
  // eslint-disable-next-line jobfill/no-swallowed-rejection -- an empty or non-JSON body is "no reply"; callers validate the reply with the protocol schema
  return response.json().catch(() => undefined);
}

export async function testConnection(url: string, token: string): Promise<void> {
  const current = await readState();
  const config = credentials(url, token || (URL.parse(url.trim())?.origin === current?.url ? current?.token ?? '' : ''));
  if (!syncPull.safeParse(await request(config, 0)).success) {
    throw syncProblem('This address didn’t return an izipply job list. Check the server address.');
  }
}

async function localUpserts(): Promise<SyncMutation[]> {
  return (await getApplications()).map((job) => ({ kind: 'upsert', job: wireApplication(job) }));
}

export async function configureSync(url: string, token: string): Promise<void> {
  await write(async () => {
    const current = await readState();
    const config = credentials(url, token || (URL.parse(url.trim())?.origin === current?.url ? current?.token ?? '' : ''));
    const generation = crypto.randomUUID();
    let state: SyncState;
    if (current?.url === config.url && (current.token || current.epoch || current.cursor || current.queue.length)) {
      state = { ...current, ...config, generation, error: undefined, failures: undefined, retryAt: undefined };
    } else {
      state = { ...config, generation, cursor: 0, queue: await localUpserts() };
    }
    await browser.storage.local.set({ syncState: state });
  });
  syncSoon();
}

export async function pauseSync(): Promise<void> {
  await write(async () => {
    const state = await readState();
    if (!state) return;
    await browser.storage.local.set({
      syncState: { ...state, token: undefined, generation: crypto.randomUUID(), error: undefined, failures: undefined, retryAt: undefined },
    });
  });
}

/** Fields an older server leaves out of its answers. */
const OPTIONAL_FIELDS = ['postingText', 'companyMeta', 'requirements', 'tasks'] as const;

const hasContent = (value: string | object) => (typeof value === 'string' ? value !== '' : Object.keys(value).length > 0);

/**
 * A server older than this extension answers without the posting text or posting details. Absent is not
 * empty, so the job keeps what this browser has; a server that sends an empty value is clearing it.
 */
function keepOwnFields(job: Application, ...local: (Application | undefined)[]): Application {
  let kept = job;
  for (const field of OPTIONAL_FIELDS) {
    if (job[field] !== undefined) continue;
    const values = local.map((item) => item?.[field]).filter((value) => value !== undefined);
    const value = values.find(hasContent) ?? values[0];
    if (value !== undefined) kept = { ...kept, [field]: value };
  }
  return kept;
}

/** `moved` is the local job under the id this change replaces. */
function applyChange(apps: Map<string, Application>, change: SyncChange, moved?: Application) {
  if (change.kind === 'delete') return apps.delete(change.id);
  // A marker only ever travels up. The local "undo is spent" note survives a pull, so the same
  // change cannot be undone twice, and a newer status change clears it through its own timestamp.
  const { undid: _wire, ...job } = change.job;
  const local = moved ?? apps.get(job.id);
  const kept = keepOwnFields(job, moved, apps.get(job.id));
  const sorted = { ...kept, history: cleanStatusHistory([...kept.history].sort(compareStatusEvents)) };
  apps.set(job.id, local?.undoneAt !== undefined ? { ...sorted, undoneAt: local.undoneAt } : sorted);
}

async function dropRefused(generation: string, sent: SyncMutation) {
  return write(async () => {
    const state = await readState();
    if (state?.generation !== generation || JSON.stringify(state.queue[0]) !== JSON.stringify(sent)) return false;
    state.queue.shift();
    const id = jobId(sent);
    const rejected = (state.rejected ?? []).filter((item) => item.id !== id);
    // A refused delete leaves no local text to protect.
    if (sent.kind !== 'delete') {
      const job = sent.kind === 'upsert' ? sent.job : (await getApplications()).find((app) => app.id === id);
      const name = [job?.company, job?.title].filter(Boolean).join(' – ').slice(0, 80) || 'an untitled job';
      rejected.push({ id, name });
    }
    await browser.storage.local.set({ syncState: { ...state, rejected } });
    return true;
  });
}

async function acceptPush(generation: string, sent: SyncMutation, change: SyncChange) {
  return write(async () => {
    const state = await readState();
    if (state?.generation !== generation) return false;
    const from = jobId(sent);
    const to = jobId(change);
    state.queue.shift();
    state.rejected = state.rejected?.filter((item) => item.id !== from);
    const apps = new Map((await getApplications()).map((job) => [job.id, job]));
    // The server's id becomes the job's id; the variant link follows it in the same write, or the
    // attribution is lost the first time this installation syncs. A deleted job keeps no link at all.
    let variantLinks: Record<string, VariantLink> | undefined;
    if (from !== to || change.kind === 'delete') {
      const links = await getVariantLinks();
      const next = { ...links };
      let touched = false;
      if (from !== to && next[from]) {
        // A link already stored under the server's id describes that job; it is not overwritten.
        next[to] ??= next[from];
        delete next[from];
        touched = true;
      }
      if (change.kind === 'delete' && next[to]) {
        delete next[to];
        touched = true;
      }
      if (touched) variantLinks = next;
    }
    const moved = from === to ? undefined : apps.get(from);
    if (from !== to) {
      const pending = state.queue.some((item) => jobId(item) === from);
      if (pending) {
        if (moved && moved.updatedAt >= (apps.get(to)?.updatedAt ?? 0)) apps.set(to, keepOwnFields({ ...moved, id: to }, apps.get(to)));
        state.queue = state.queue.map((item) => {
          if (jobId(item) !== from) return item;
          return item.kind === 'upsert' ? { ...item, job: { ...item.job, id: to } } : { ...item, id: to };
        });
      }
      // The pasted text and posting details outlive the old id even when a job already under the new one survives.
      const kept = apps.get(to);
      if (kept) apps.set(to, keepOwnFields(kept, moved));
      apps.delete(from);
    }
    const held = state.rejected?.some((item) => item.id === to);
    if (!held && !state.queue.some((item) => jobId(item) === to)) applyChange(apps, change, moved);
    await browser.storage.local.set({
      applications: [...apps.values()],
      ...(variantLinks ? { variantLinks } : {}),
      syncState: state,
    });
    return true;
  });
}

async function pullPage(config: Credentials, cursor: number) {
  const page = syncPull.safeParse(await request(config, cursor));
  if (!page.success) throw syncProblem('The server returned an invalid job list. Check that it is running the latest izipply version.');
  return page.data;
}

/**
 * Settles the accent theme with the server once a pull is complete: the later choice wins, and at the same moment the
 * server's does. `remote` is undefined for a server that predates accents, which has no opinion and is never sent one, and
 * null while the owner never chose. A choice made before this version has no time, so it never overrides the server's.
 */
async function reconcileAccent(config: Credentials, generation: string, remote: SyncPull['accent']) {
  if (remote === undefined) return;
  // A theme this build doesn't know (from a newer server) is not applied, but its time still orders the choices.
  const theirs = remote ? { accent: parseAccent(remote.value), at: remote.at } : { accent: undefined, at: 0 };
  const sent = await write(async (): Promise<SyncAccentMutation | undefined> => {
    if ((await readState())?.generation !== generation) return undefined;
    const mine = await getAccentChoice();
    // At the same moment with a different theme, the server's answer stands, so both sides end on one.
    if (theirs.accent && (theirs.at > mine.at || (theirs.at === mine.at && theirs.accent !== mine.accent))) {
      await storeAccent(theirs.accent, theirs.at);
    } else if (mine.accent && mine.at > theirs.at) {
      // The same theme needs only the time kept, not a request.
      if (mine.accent === theirs.accent) await storeAccent(mine.accent, theirs.at);
      else return { kind: 'accent', accent: mine.accent, updatedAt: mine.at };
    }
    return undefined;
  });
  if (!sent) return;
  let reply: SyncAccent;
  try {
    const parsed = syncAccent.safeParse(await request(config, 0, sent));
    if (!parsed.success) throw syncProblem('The server returned an invalid accent colour. Check that it is running the latest izipply version.');
    reply = parsed.data;
  } catch (error) {
    // The server refused the colour: nothing to retry, and the owner's jobs have synced.
    if (error instanceof Refused) return;
    throw error;
  }
  await write(async () => {
    if ((await readState())?.generation !== generation) return;
    const stored = parseAccent(reply.value);
    // The server answers with what it kept: our choice at the time it stored (earlier than ours when our clock runs
    // ahead), or a newer choice that beat it. A pick made while the request was out is newer still and goes next run.
    if (stored && (await getAccentChoice()).at <= sent.updatedAt) await storeAccent(stored, reply.at);
  });
}

async function resetForChangedEpoch(state: SyncState, epoch: string | undefined) {
  if (!epoch || !state.epoch || epoch === state.epoch) return false;
  await write(async () => {
    const current = await readState();
    if (current?.generation !== state.generation) return;
    const queue = [...await localUpserts(), ...current.queue];
    await browser.storage.local.set({ syncState: { ...current, epoch, cursor: 0, queue } });
    requested = true;
  });
  return true;
}

async function syncOnce(): Promise<SyncRun> {
  let state = await readState();
  if (!state?.token) return { outcome: 'disabled' };
  const config = { url: state.url, token: state.token };
  const { generation } = state;
  if (state.retryAt && state.retryAt > Date.now()) {
    await browser.alarms.create(SYNC_RETRY, { when: state.retryAt });
    return { outcome: 'waiting', retryAt: state.retryAt };
  }

  try {
    // A restore can remove jobs that pending mutations refer to. Replay local jobs first.
    if (state.epoch && state.queue.length) {
      const { epoch } = await pullPage(config, state.cursor);
      if (await resetForChangedEpoch(state, epoch)) return { outcome: 'synced' };
    }

    while (state?.generation === generation) {
      const sent = state.queue[0];
      if (!sent) break;
      let reply: unknown;
      try {
        reply = await request(config, state.cursor, sent);
      } catch (error) {
        // A refused change would block everything queued after it, so drop it and carry on.
        if (!(error instanceof Refused)) throw error;
        if (!(await dropRefused(generation, sent))) return { outcome: 'synced' };
        state = await readState();
        continue;
      }
      const change = syncChange.safeParse(reply);
      if (!change.success) throw syncProblem('The server returned an invalid job. Check that it is running the latest izipply version.');
      if (!(await acceptPush(generation, sent, change.data))) return { outcome: 'synced' };
      state = await readState();
    }

    while (state?.generation === generation) {
      const { more, changes, cursor, epoch, accent } = await pullPage(config, state.cursor);
      if (await resetForChangedEpoch(state, epoch)) return { outcome: 'synced' };
      if (more && cursor <= state.cursor) throw syncProblem('The server couldn’t advance sync. Check its version.');
      state = await write(async () => {
        const current = await readState();
        if (current?.generation !== generation) return undefined;
        // Queued changes go out first, and a refused job keeps what the owner typed instead of the server's copy.
        const held = new Set([...current.queue.map(jobId), ...(current.rejected ?? []).map((item) => item.id)]);
        const applicable = changes.filter((change) => !held.has(jobId(change)));
        let applications: Application[] | undefined;
        let variantLinks: Record<string, VariantLink> | undefined;
        if (applicable.length) {
          const apps = new Map((await getApplications()).map((job) => [job.id, job]));
          for (const change of applicable) applyChange(apps, change);
          applications = [...apps.values()];
          // A job deleted on the server takes its variant link with it: no job, no attribution.
          const gone = applicable.flatMap((change) => change.kind === 'delete' ? [change.id] : []);
          if (gone.length) {
            const links = await getVariantLinks();
            const dropped = gone.filter((id) => links[id]);
            if (dropped.length) {
              variantLinks = { ...links };
              for (const id of dropped) delete variantLinks[id];
            }
          }
        }
        Object.assign(current, { cursor, epoch: epoch ?? current.epoch, failures: undefined, retryAt: undefined, error: undefined });
        if (!more) current.lastSync = Date.now();
        await browser.storage.local.set({
          syncState: current,
          ...(applications ? { applications } : {}),
          ...(variantLinks ? { variantLinks } : {}),
        });
        return current;
      });
      if (!more) {
        await reconcileAccent(config, generation, accent);
        return { outcome: 'synced' };
      }
    }
    return { outcome: 'synced' };
  } catch (error) {
    logSyncFailure('izipply sync failed:', error, [config.token]);
    const run = await write(async () => {
      const current = await readState();
      if (current?.generation !== generation) return undefined;
      const failures = (current.failures ?? 0) + 1;
      const retryAt = Date.now() + Math.min(30 * 60_000, 30_000 * 2 ** (failures - 1));
      const message = error instanceof SyncProblem ? error.message : UNEXPECTED_SYNC;
      await browser.storage.local.set({ syncState: { ...current, failures, retryAt, error: message } });
      await browser.alarms.create(SYNC_RETRY, { when: retryAt });
      return { outcome: 'failed' as const, error: message, retryAt, failures };
    });
    return run ?? { outcome: 'synced' };
  }
}

let starting = false;

export interface SyncNowResult {
  ok: boolean;
  /** Another run was in flight, so this one did nothing. */
  busy?: boolean;
  /** Sync is off, so there is nothing to run. */
  disabled?: boolean;
  /** The backoff is still counting down; retryAt is when the next automatic attempt runs. */
  waiting?: boolean;
  retryAt?: number;
  /** Why the run didn't finish cleanly. */
  error?: string;
}

function syncNowResult(run: SyncRun): SyncNowResult {
  switch (run.outcome) {
    case 'synced':
      // A notice about a refused change is not a failed run; the outcome decides, not the status error.
      return { ok: true };
    case 'waiting':
      return { ok: false, waiting: true, ...(run.retryAt ? { retryAt: run.retryAt } : {}) };
    case 'disabled':
      return { ok: false, disabled: true };
    case 'failed':
      return {
        ok: false,
        error: (run.failures ?? 0) >= SYNC_RETRY_LIMIT ? retryLimitMessage(run.failures!) : run.error ?? 'Sync failed. izipply will try again.',
        ...(run.retryAt ? { retryAt: run.retryAt } : {}),
      };
  }
}

/**
 * The dashboard's Sync now. It goes through the same backoff state as automatic runs and refuses
 * to start while another run is in flight. At the retry limit it sends nothing; only Sync now has
 * that limit, and automatic sync keeps retrying.
 */
export async function syncNow(): Promise<SyncNowResult> {
  if (running || starting) return { ok: false, busy: true };
  starting = true;
  try {
    const state = await readState();
    if (!state?.token) return { ok: false, disabled: true };
    const failures = state.failures ?? 0;
    if (failures >= SYNC_RETRY_LIMIT) return { ok: false, error: retryLimitMessage(failures) };
    const run = await kickSync();
    return syncNowResult(run ?? { outcome: 'failed', error: 'Sync didn’t start. Try again.' });
  } finally {
    starting = false;
  }
}

let requested = false;
let running: Promise<SyncRun | undefined> | undefined;
const SEVERITY: Record<SyncOutcome, number> = { disabled: 0, synced: 1, waiting: 2, failed: 3 };

/** Starts a sync pass after a local change without making the change wait for it. syncOnce records sync failures in the sync state, so only a failure of that bookkeeping is logged. */
function syncSoon(): void {
  kickSync().catch((error) => console.error('izipply sync failed:', error));
}

export function kickSync(): Promise<SyncRun | undefined> {
  requested = true;
  if (!running) {
    running = Promise.resolve().then(async () => {
      // Keep the most severe run across follow-up iterations: a failed run stays failed even if a
      // local edit triggers a second iteration that only waits out the new backoff.
      let worst: SyncRun | undefined;
      while (requested) {
        requested = false;
        const run = await syncOnce();
        if (!worst || SEVERITY[run.outcome] > SEVERITY[worst.outcome]) worst = run;
      }
      return worst;
    }).finally(() => { running = undefined; });
  }
  return running;
}
