/**
 * Logs, error reports and heartbeats for the web app and the worker. No dependencies, so the worker
 * bundle stays small. Nothing here throws: monitoring must never break the work it watches.
 */
import { randomUUID } from 'node:crypto';
import { isDemoMode } from './demo/mode';

export type LogLevel = 'info' | 'warn' | 'error';

/** The release this process runs, as the footer shows it. */
export const release = (): string => process.env.JOBFILL_TAG || process.env.JOBFILL_VERSION || 'dev';

const TIMEOUT = 5_000;
const SECRET_KEY = /token|secret|password|key|authorization|cookie|dsn/i;
const MAX_TEXT = 4_000;
const MAX_ITEMS = 50;
const MAX_DEPTH = 6;
const MAX_FRAMES = 30;

const URL_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>`]+/gi;
const NAMED_SECRET =
  /\b([\w-]*(?:token|secret|password|passwd|api[_-]?key|authorization|cookie|dsn)[\w-]*["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&"']+)/gi;

/** Drops the user, password, query and fragment. A URL too broken to take apart is dropped whole. */
function stripUrl(url: string): string {
  const start = url.indexOf('://') + 3;
  const scheme = url.slice(0, start);
  const rest = url.slice(start);
  const slash = rest.indexOf('/');
  const head = slash < 0 ? rest : rest.slice(0, slash);
  const at = head.lastIndexOf('@');
  const host = head.slice(at + 1);
  const query = host.search(/[?#]/);
  const authority = query < 0 ? host : host.slice(0, query);
  // `user:pa` cut off by a slash inside the password is not a host and a port.
  if (at < 0 && /:(?!\d*[),.;]*$)[^\]]*$/.test(authority)) return `${scheme}[redacted]`;
  const path = query < 0 && slash >= 0 ? rest.slice(slash).split(/[?#]/)[0] : '';
  return `${scheme}${authority}${path}`;
}

/** Removes credentials from free text such as an error message. */
function cleanText(text: string): string {
  return (
    text
      // Cut before matching, so a huge string can't stall the patterns. A URL cut short is dropped by stripUrl.
      .slice(0, MAX_TEXT)
      // Drizzle puts a failed query's values in its message, and those are the owner's data.
      .replace(/\bparams:[\s\S]*$/, 'params: [redacted]')
      .replace(URL_IN_TEXT, stripUrl)
      // Query strings on bare paths, such as an OAuth callback's ?code=.
      .replace(/(\/[^\s?"'<>]*)\?[^\s"'<>)]*/g, '$1')
      .replace(/\bbearer\s+[\w.~+/=-]+/gi, 'Bearer [redacted]')
      .replace(/\bBasic\s+[A-Za-z0-9+/]{8,}={0,2}/g, 'Basic [redacted]')
      .replace(/\b((?:set-)?cookie:\s*)[^\n]*/gi, '$1[redacted]')
      .replace(NAMED_SECRET, '$1[redacted]')
  );
}

/** The `at …` lines only. The message above them is cleaned separately and can hold private values. */
function stackLines(error: Error): string[] {
  const stack = typeof error.stack === 'string' ? error.stack : '';
  const found = error.message ? stack.indexOf(error.message) : -1;
  const rest = found < 0 ? stack : stack.slice(found + error.message.length);
  return rest
    .split('\n')
    .filter((line) => /^\s+at /.test(line))
    .slice(0, MAX_FRAMES)
    .map((line) => cleanText(line.trim()));
}

function clean(value: unknown, depth: number, seen: Set<object>): unknown {
  if (typeof value === 'string') return cleanText(value);
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'function' || typeof value === 'symbol') return `[${typeof value}]`;
  if (typeof value !== 'object' || value === null) return value;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  if (value instanceof URL) return cleanText(value.href);
  if (seen.has(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[truncated]';
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.slice(0, MAX_ITEMS).map((item) => clean(item, depth + 1, seen));
    if (value instanceof Error) {
      // Only these: database errors carry the query and its values in other properties.
      const { code } = value as Error & { code?: unknown };
      return {
        name: cleanText(String(value.name)),
        message: cleanText(String(value.message)),
        stack: stackLines(value),
        ...(code !== undefined && { code: clean(code, depth + 1, seen) }),
        ...(value.cause !== undefined && { cause: clean(value.cause, depth + 1, seen) }),
      };
    }
    return cleanEntries(value, depth, seen);
  } finally {
    seen.delete(value);
  }
}

function cleanEntries(value: object, depth: number, seen: Set<object>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (SECRET_KEY.test(key)) {
      out[key] = '[redacted]';
      continue;
    }
    try {
      out[key] = clean((value as Record<string, unknown>)[key], depth + 1, seen);
    } catch {
      out[key] = '[unreadable]';
    }
  }
  return out;
}

/** One JSON object per line. `fields.service` names the process; the other standard fields can't be replaced. */
export function log(level: LogLevel, event: string, fields?: Record<string, unknown>): void {
  try {
    const extra = cleanEntries(fields ?? {}, 0, new Set());
    delete extra.ts;
    delete extra.level;
    delete extra.version;
    delete extra.event;
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      service: 'jobfill',
      version: release(),
      event: cleanText(String(event)),
      ...extra,
    });
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
  } catch {
    process.stderr.write('{"level":"error","event":"log.failed"}\n');
  }
}

export const logInfo = (event: string, fields?: Record<string, unknown>): void => log('info', event, fields);
export const logWarn = (event: string, fields?: Record<string, unknown>): void => log('warn', event, fields);
export const logError = (event: string, fields?: Record<string, unknown>): void => log('error', event, fields);

export interface SentryDsn {
  publicKey: string;
  projectId: string;
  /** Where envelopes are posted. */
  endpoint: string;
}

/** `https://<publicKey>@<host>[/<prefix>]/<projectId>`, or null when it isn't one. */
export function parseSentryDsn(dsn: string): SentryDsn | null {
  let url: URL;
  try {
    url = new URL(dsn.trim());
  } catch {
    return null;
  }
  const path = url.pathname.split('/').filter(Boolean);
  const projectId = path.pop();
  if (!['http:', 'https:'].includes(url.protocol) || !url.username || !projectId || !/^\d+$/.test(projectId)) return null;
  const prefix = path.map((part) => `/${part}`).join('');
  return { publicKey: url.username, projectId, endpoint: `${url.origin}${prefix}/api/${projectId}/envelope/` };
}

export interface ErrorContext {
  service?: string;
  event?: string;
  tags?: Record<string, string>;
}

/** Sentry wants the oldest call first. */
function frames(error: Error) {
  return stackLines(error)
    .map((line) => {
      const match = /^at (?:(.*?) \()?(.*?):(\d+):(\d+)\)?$/.exec(line);
      if (!match) return { function: line.slice(3) };
      const [, name, filename, lineno, colno] = match;
      return { function: name || '<anonymous>', filename, lineno: Number(lineno), colno: Number(colno) };
    })
    .reverse();
}

function exception(error: unknown) {
  if (error instanceof Error) {
    return { type: cleanText(error.name), value: cleanText(error.message), stacktrace: { frames: frames(error) } };
  }
  const value = clean(error, 0, new Set());
  return { type: 'Error', value: typeof value === 'string' ? value : String(JSON.stringify(value)) };
}

/** Sends one error to Sentry when `SENTRY_DSN` is set, and does nothing when it isn't. */
export async function reportError(error: unknown, context: ErrorContext = {}): Promise<void> {
  if (isDemoMode()) return;
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) return;
  try {
    const sentry = parseSentryDsn(dsn);
    if (!sentry) {
      logWarn('sentry.invalid_dsn');
      return;
    }
    const eventId = randomUUID().replaceAll('-', '');
    const tags = cleanEntries(
      { ...context.tags, service: context.service ?? 'jobfill', ...(context.event && { event: context.event }) },
      0,
      new Set(),
    );
    const event = {
      event_id: eventId,
      timestamp: Date.now() / 1000,
      platform: 'node',
      level: 'error',
      release: release(),
      tags,
      exception: { values: [exception(error)] },
    };
    const envelope = [{ event_id: eventId, sent_at: new Date().toISOString() }, { type: 'event' }, event]
      .map((part) => `${JSON.stringify(part)}\n`)
      .join('');
    const response = await fetch(sentry.endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-sentry-envelope',
        'x-sentry-auth': `Sentry sentry_version=7, sentry_client=jobfill/1.0, sentry_key=${sentry.publicKey}`,
      },
      body: envelope,
      signal: AbortSignal.timeout(TIMEOUT),
    });
    // Unread bodies hold the connection open.
    await response.body?.cancel();
    if (!response.ok) logWarn('sentry.rejected', { status: response.status });
  } catch (failure) {
    logWarn('sentry.unreachable', { error: failure });
  }
}

/** Tells a dead-man's switch the job ran. False when no URL is set or the ping didn't arrive. */
export async function pingHeartbeat(url: string | undefined): Promise<boolean> {
  if (isDemoMode()) return false;
  const target = url?.trim();
  if (!target) return false;
  try {
    const response = await fetch(target, { signal: AbortSignal.timeout(TIMEOUT) });
    await response.body?.cancel();
    if (!response.ok) logWarn('heartbeat.rejected', { status: response.status });
    return response.ok;
  } catch (failure) {
    // The name only: a message can quote the URL, and the URL's path is the check's secret.
    logWarn('heartbeat.failed', { reason: failure instanceof Error ? failure.name : 'unknown' });
    return false;
  }
}
