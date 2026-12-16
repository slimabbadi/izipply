import { browser } from 'wxt/browser';
import { parseAccent } from './accent';
import { withCleanDetails } from './job-details';
import { array } from './schema';
import { syncAccent, syncAccentMutation, syncApplication, syncChange, syncMutation, syncPull } from './sync-protocol';
import type { SyncAccent, SyncAccentMutation, SyncChange, SyncMutation, SyncPull } from './sync-protocol';
import {
  editAnswers, editApplications, getAccentChoice, getAnswers, getApplications, getSettings, mergeProfile, saveAnswers, saveSettings, storeAccent, wireApplication,
} from './store';
import type { AnswerEdit, ApplicationEdit, Backup, Shape } from './store';
import type { Application, Settings } from './types';
import { logSyncFailure, SyncProblem, syncProblem, UNEXPECTED_SYNC } from './sync-error';
import { DOWN, jobId, readState, serverOrigin, UNREACHABLE } from './sync-status';
import type { SyncState } from './sync-status';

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

export async function editLocalApplication(edit: ApplicationEdit): Promise<Application | undefined> {
  const job = await write(async () => {
    const { apps, job, change } = editApplications(await getApplications(), edit);
    if (!change) return job;
    const state = await readState();
    if (state) state.queue.push(change);
    await browser.storage.local.set({ applications: apps, ...(state ? { syncState: state } : {}) });
    return job;
  });
  syncSoon();
  return job;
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
  write(async () => saveSettings({ ...(await getSettings()), ...fields(patch) }));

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

/** Validated here rather than in the dashboard, so the pages don't load the schema. */
export async function restoreLocalBackup(backup: Backup): Promise<{ ok: boolean; error?: string }> {
  const jobs = array(syncApplication).safeParse(backup.applications ?? []);
  if (!jobs.success) return { ok: false, error: 'The backup’s application list is damaged, so nothing was changed.' };
  await write(async () => {
    const { lastBackupAt, ...kept } = await getSettings();
    // The backup's settings win, but when this browser last saved a backup stays this browser's.
    const settings: Settings = { ...kept, ...fields(backup.settings), lastBackupAt };
    // `resumeText` stays absent for an older backup, so the stored text is left alone.
    // Only the keys a backup holds are written, so a message can't reach the accent, the sync state or any other key.
    // Work history follows the profile, which restore always replaces; restoreJson sanitizes it first and an older backup without it restores empty history.
    const { profile, resume, coverLetter, answers, resumeText } = backup;
    const experience = Array.isArray(backup.experience) ? backup.experience : [];
    const education = Array.isArray(backup.education) ? backup.education : [];
    const data: Omit<Shape, 'resumeText'> & { resumeText?: string } = {
      profile, experience, education, resume, coverLetter, answers, ...(resumeText !== undefined && { resumeText }),
      applications: jobs.data.map((job) => wireApplication(withCleanDetails(job))), settings,
    };
    const state = await readState();
    if (!state) {
      await browser.storage.local.set(data);
      return;
    }
    const applications = new Map((await getApplications()).map((app) => [app.id, app]));
    for (const job of data.applications) {
      const current = applications.get(job.id);
      if (!current || job.updatedAt > current.updatedAt) applications.set(job.id, job);
      state.queue.push({ kind: 'upsert', job: wireApplication(job) });
    }
    await browser.storage.local.set({ ...data, applications: [...applications.values()], syncState: state });
  });
  syncSoon();
  return { ok: true };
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
  apps.set(job.id, local?.undoneAt !== undefined ? { ...kept, undoneAt: local.undoneAt } : kept);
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
    await browser.storage.local.set({ applications: [...apps.values()], syncState: state });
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
        if (applicable.length) {
          const apps = new Map((await getApplications()).map((job) => [job.id, job]));
          for (const change of applicable) applyChange(apps, change);
          applications = [...apps.values()];
        }
        Object.assign(current, { cursor, epoch: epoch ?? current.epoch, failures: undefined, retryAt: undefined, error: undefined });
        if (!more) current.lastSync = Date.now();
        await browser.storage.local.set({
          syncState: current,
          ...(applications ? { applications } : {}),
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
