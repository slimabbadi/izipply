import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { isDemoMode } from './demo/mode';

const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;
const STALE_RUNNING_MS = 15 * 60_000;

export type UpdateState = 'idle' | 'queued' | 'running' | 'done' | 'failed';

export interface UpdateStatus {
  state: UpdateState;
  target?: string;
  startedAt?: string;
  finishedAt?: string;
  message?: string;
}

const statusSchema = z.object({
  state: z.enum(['queued', 'running', 'done', 'failed']),
  target: z.string().regex(RELEASE_TAG).optional(),
  startedAt: z.string().max(64).optional(),
  finishedAt: z.string().max(64).optional(),
  message: z.string().max(300).optional(),
});

/** Directory bind-mounted from the host watcher, or null when in-app updates aren't enabled. */
export function updateTriggerDir(env: Record<string, string | undefined> = process.env): string | null {
  if (isDemoMode(env)) return null;
  const raw = env.JOBFILL_UPDATE_TRIGGER_DIR?.trim();
  return raw ? raw : null;
}

export function selfUpdateEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return updateTriggerDir(env) !== null;
}

function writeAtomic(filePath: string, content: string): void {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o640 });
  renameSync(tmp, filePath);
}

/** Reads the host watcher's latest update status without calling GitHub or touching Docker. */
export function readUpdateStatus(
  env: Record<string, string | undefined> = process.env,
  now = new Date(),
): UpdateStatus {
  const dir = updateTriggerDir(env);
  if (!dir) return { state: 'idle' };
  const requestPath = path.join(dir, 'request');
  const statusPath = path.join(dir, 'status.json');

  let parsed: UpdateStatus | null = null;
  try {
    if (existsSync(statusPath)) {
      const raw = JSON.parse(readFileSync(statusPath, 'utf8')) as unknown;
      const checked = statusSchema.safeParse(raw);
      if (checked.success) parsed = checked.data;
    }
  } catch {
    parsed = null;
  }

  // A pending request file means the host watcher hasn't picked up the update yet.
  if (existsSync(requestPath)) {
    let target = parsed?.target;
    try {
      const rawTag = readFileSync(requestPath, 'utf8').trim();
      if (RELEASE_TAG.test(rawTag)) target = rawTag;
    } catch {
      // Ignore transient read race while host watcher consumes the file.
    }
    return {
      state: 'queued',
      ...(target ? { target } : {}),
      ...(parsed?.startedAt ? { startedAt: parsed.startedAt } : {}),
    };
  }

  if (!parsed) return { state: 'idle' };

  // If the host crashed mid-update, don't stay stuck in 'running' forever.
  if ((parsed.state === 'running' || parsed.state === 'queued') && parsed.startedAt) {
    const started = Date.parse(parsed.startedAt);
    if (Number.isFinite(started) && now.getTime() - started > STALE_RUNNING_MS) {
      return {
        state: 'failed',
        target: parsed.target,
        startedAt: parsed.startedAt,
        message: 'The update timed out before finishing. Check the Pi updater logs.',
      };
    }
  }
  return parsed;
}

/**
 * Queues a host-side update to a validated release tag. Only the tag string is written to the
 * bind-mounted trigger directory; the host systemd path unit runs deploy/pi-update.sh.
 */
export function requestUpdate(
  target: string,
  env: Record<string, string | undefined> = process.env,
  now = new Date(),
): UpdateStatus {
  const dir = updateTriggerDir(env);
  if (!dir) throw new Error('In-app updates are not enabled on this server.');
  if (!RELEASE_TAG.test(target)) throw new Error('Invalid release tag.');

  const current = readUpdateStatus(env, now);
  if (current.state === 'queued' || current.state === 'running') {
    return current;
  }

  const next: UpdateStatus = {
    state: 'queued',
    target,
    startedAt: now.toISOString(),
  };
  writeAtomic(path.join(dir, 'status.json'), `${JSON.stringify(next)}\n`);
  // Write the trigger file last so the host watcher always sees the initial status.
  writeAtomic(path.join(dir, 'request'), `${target}\n`);
  return next;
}
