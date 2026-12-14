import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { testDatabase } from './fixtures/database';
import { SystemHealthCard } from '@/components/system-health';
import * as schema from '@/lib/db/schema';
import { getSystemHealth, type SystemHealth } from '@/lib/system-health';
import { log, logError, logInfo, logWarn, parseSentryDsn, pingHeartbeat, reportError } from '@/lib/telemetry';

const DSN = 'https://publickey123@o1.ingest.sentry.io/42';

const lines: string[] = [];
beforeEach(() => {
  lines.length = 0;
  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((line: string) => void lines.push(line));
  }
  for (const name of ['SENTRY_DSN', 'JOBFILL_TAG', 'JOBFILL_VERSION', 'JOBFILL_WORKER_PING_URL']) vi.stubEnv(name, '');
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const stubFetch = (answer: () => Promise<Response>) => {
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(answer);
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
const only = () => {
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0]) as Record<string, unknown>;
};

describe('log', () => {
  it('writes one JSON line with the standard fields, on the console method for its level', () => {
    vi.stubEnv('JOBFILL_TAG', 'v1.2.3');
    logInfo('a.start', { service: 'worker', count: 2 });
    logWarn('a.slow');
    logError('a.failed', { note: 'two\nlines' });
    expect(console.log).toHaveBeenCalledOnce();
    expect(console.warn).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledOnce();
    expect(lines.every((line) => !line.includes('\n'))).toBe(true);
    expect(JSON.parse(lines[0])).toMatchObject({ level: 'info', service: 'worker', version: 'v1.2.3', event: 'a.start', count: 2 });
    expect(Date.parse((JSON.parse(lines[0]) as { ts: string }).ts)).not.toBeNaN();
    expect(JSON.parse(lines[1])).toMatchObject({ level: 'warn', service: 'jobfill' });
  });

  it('does not let a field replace the level, time, version or event', () => {
    logInfo('real', { ts: 'x', level: 'error', version: 'x', event: 'forged' });
    expect(only()).toMatchObject({ level: 'info', version: 'dev', event: 'real' });
    expect(only().ts).not.toBe('x');
  });

  it('redacts secret keys at any depth', () => {
    logInfo('a', {
      password: 'hunter2',
      refreshToken: 'rt-1',
      nested: { headers: [{ Authorization: 'Bearer abc.def' }, { 'set-cookie': 'sid=9' }] },
      apiKey: 'sk-1',
      clientSecret: 'cs-1',
      SENTRY_DSN: DSN,
      kept: 'visible',
    });
    for (const secret of ['hunter2', 'rt-1', 'abc.def', 'sid=9', 'sk-1', 'cs-1', 'publickey123']) {
      expect(lines[0]).not.toContain(secret);
    }
    expect(only().kept).toBe('visible');
  });

  it.each([
    ['database URL', 'connect postgres://jobfill:s3cretpw@db:5432/jobfill refused', 's3cretpw'],
    ['password with a slash', 'postgres://jobfill:s3cret/pw@db/jobfill', 's3cret'],
    ['password with a question mark', 'postgres://jobfill:s3cret?pw@db/jobfill', 's3cret'],
    ['DSN', `bad dsn ${DSN}`, 'publickey123'],
    ['URL query', 'GET https://x.test/cb?code=oauthcode1 failed', 'oauthcode1'],
    ['query with a slash and no path', 'https://x.test?next=/private9', 'private9'],
    ['path query', 'GET /api/gmail/callback?code=oauthcode2', 'oauthcode2'],
    ['bearer token', 'header was Bearer ya29.abc-DEF_123', 'ya29'],
    ['basic auth', 'sent Basic dXNlcjpwYXNzd29yZA==', 'dXNlcjpwYXNzd29yZA'],
    ['named value', 'refresh_token=1//0abcdef and more', '0abcdef'],
    ['quoted JSON value', 'body {"password": "open sesame"}', 'sesame'],
    ['cookie header', 'Cookie: a=first1; b=second2', 'second2'],
    ['failed query values', 'Failed query: select 1 where x = $1\nparams: Private subject', 'Private subject'],
  ])('removes a secret written into text: %s', (_name, text, secret) => {
    logInfo('a', { note: text, error: new Error(text) });
    logInfo(text);
    expect(lines.join('')).not.toContain(secret);
  });

  it('keeps the parts of a URL that are safe', () => {
    logInfo('a', { url: 'https://user:pw@x.test:8443/jobs/1?q=2#top' });
    expect(only().url).toBe('https://x.test:8443/jobs/1');
  });

  it('writes errors with their message, frames and cause, and nothing else they carry', () => {
    const error = Object.assign(new Error('outer', { cause: new Error('inner') }), { code: '23505', detail: 'owner@private.test' });
    logError('a', { error });
    expect(only().error).toMatchObject({ name: 'Error', message: 'outer', code: '23505', cause: { message: 'inner' } });
    expect(lines[0]).toContain('telemetry.test.ts');
    expect(lines[0]).not.toContain('owner@private.test');
  });

  it('never throws on values JSON cannot hold', () => {
    const loop: Record<string, unknown> = { big: 10n, bad: new Date('nope') };
    loop.self = loop;
    Object.defineProperty(loop, 'boom', { enumerable: true, get: () => { throw new Error('no'); } });
    expect(() => log('info', 'a', { loop, nothing: null })).not.toThrow();
    expect(only().loop).toEqual({ big: '10', bad: 'Invalid Date', self: '[circular]', boom: '[unreadable]' });
    expect(() => log('info', 'b', null as unknown as undefined)).not.toThrow();
  });
});

describe('parseSentryDsn', () => {
  it('reads the key, project and envelope address, with a path prefix if any', () => {
    expect(parseSentryDsn(DSN)).toEqual({
      publicKey: 'publickey123',
      projectId: '42',
      endpoint: 'https://o1.ingest.sentry.io/api/42/envelope/',
    });
    expect(parseSentryDsn('http://k@localhost:9000/sentry/7')?.endpoint).toBe('http://localhost:9000/sentry/api/7/envelope/');
  });

  it.each(['', 'not a url', 'https://o1.ingest.sentry.io/42', 'https://k@host', 'https://k@host/abc', 'ftp://k@host/1'])(
    'rejects %j',
    (dsn) => expect(parseSentryDsn(dsn)).toBeNull(),
  );
});

describe('reportError', () => {
  it('does nothing without a DSN', async () => {
    const fetch = stubFetch(async () => new Response());
    await reportError(new Error('x'));
    expect(fetch).not.toHaveBeenCalled();
    expect(lines).toEqual([]);
  });

  it('posts an envelope with the release, exception, frames and tags, without secrets', async () => {
    vi.stubEnv('SENTRY_DSN', DSN);
    vi.stubEnv('JOBFILL_VERSION', 'v9');
    const fetch = stubFetch(async () => new Response('{}'));
    await reportError(new TypeError('no route to postgres://u:s3cretpw@db/x'), {
      service: 'worker',
      event: 'gmail.check',
      tags: { attempt: '2', apiToken: 'tok-1' },
    });

    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe('https://o1.ingest.sentry.io/api/42/envelope/');
    expect(init?.method).toBe('POST');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(new Headers(init?.headers).get('x-sentry-auth')).toContain('sentry_key=publickey123');

    const body = init?.body as string;
    expect(body.endsWith('\n')).toBe(true);
    const [header, item, event] = body.trimEnd().split('\n').map((line) => JSON.parse(line));
    expect(header.event_id).toMatch(/^[0-9a-f]{32}$/);
    expect(item).toEqual({ type: 'event' });
    expect(event).toMatchObject({
      event_id: header.event_id,
      release: 'v9',
      level: 'error',
      tags: { service: 'worker', event: 'gmail.check', attempt: '2', apiToken: '[redacted]' },
      exception: { values: [{ type: 'TypeError', value: 'no route to postgres://db/x' }] },
    });
    const frames = event.exception.values[0].stacktrace.frames;
    expect(frames.at(-1)).toMatchObject({ filename: expect.stringContaining('telemetry.test.ts'), lineno: expect.any(Number) });
    for (const secret of ['s3cretpw', 'tok-1', 'publickey123']) expect(body).not.toContain(secret);
  });

  it('accepts a thrown value that is not an Error', async () => {
    vi.stubEnv('SENTRY_DSN', DSN);
    const fetch = stubFetch(async () => new Response());
    await reportError({ password: 'hunter2', step: 'x' });
    await reportError(undefined);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1]?.body).not.toContain('hunter2');
  });

  it.each([
    ['the network fails', () => Promise.reject(new TypeError('fetch failed')), 'sentry.unreachable'],
    ['the request times out', () => Promise.reject(new DOMException('slow', 'TimeoutError')), 'sentry.unreachable'],
    ['Sentry refuses it', async () => new Response('no', { status: 429 }), 'sentry.rejected'],
  ])('only logs when %s', async (_name, answer, event) => {
    vi.stubEnv('SENTRY_DSN', DSN);
    stubFetch(answer);
    await expect(reportError(new Error('x'))).resolves.toBeUndefined();
    expect(only()).toMatchObject({ level: 'warn', event });
    expect(lines[0]).not.toContain('publickey123');
  });

  it('warns about a bad DSN without printing it', async () => {
    vi.stubEnv('SENTRY_DSN', 'https://publickey123@host/not-a-project');
    const fetch = stubFetch(async () => new Response());
    await reportError(new Error('x'));
    expect(fetch).not.toHaveBeenCalled();
    expect(only().event).toBe('sentry.invalid_dsn');
    expect(lines[0]).not.toContain('publickey123');
  });
});

describe('pingHeartbeat', () => {
  const URL = 'https://hc-ping.com/check-uuid-1';

  it('sends nothing without a URL', async () => {
    const fetch = stubFetch(async () => new Response());
    expect(await pingHeartbeat(undefined)).toBe(false);
    expect(await pingHeartbeat('  ')).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('returns true for a 200, with a timeout on the request', async () => {
    const fetch = stubFetch(async () => new Response('OK'));
    expect(await pingHeartbeat(URL)).toBe(true);
    expect(fetch.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    expect(lines).toEqual([]);
  });

  it.each([
    ['a 500', async () => new Response('', { status: 500 })],
    ['a network error', () => Promise.reject(new TypeError(`Failed to parse URL from ${URL}`))],
  ])('returns false on %s, without logging the check URL', async (_name, answer) => {
    stubFetch(answer);
    expect(await pingHeartbeat(URL)).toBe(false);
    expect(lines).toHaveLength(1);
    expect(lines[0]).not.toContain('check-uuid-1');
  });
});

describe('system health', () => {
  const queries: string[] = [];
  const db = testDatabase(queries);
  const now = new Date('2026-12-14T12:00:00Z');
  const hours = (n: number) => new Date(now.getTime() + n * 3_600_000);

  const job = (id: string, deletedAt: Date | null = null) => ({
    id, company: 'Acme', title: 'Dev', location: '', url: '', urlKey: '', source: '', notes: '',
    status: 'applied' as const, appliedAt: null, createdAt: now, updatedAt: now, deletedAt, trashedAt: deletedAt,
  });
  const email = (id: string, state: 'pending' | 'found' | 'accepted') => ({
    id, from: '', subject: '', excerpt: 'private excerpt', receivedAt: now, kind: 'received' as const, phrase: '', state,
  });
  const connect = (watchExpiresAt: Date | null) =>
    db.insert(schema.gmailAccount).values({ id: 'me', email: 'owner@example.test', refreshToken: 'sealed-token', watchExpiresAt });
  const card = (health: SystemHealth) => renderToStaticMarkup(createElement(SystemHealthCard, { health, now }));
  const amber = (html: string) => html.match(/status [^"]*attention/g)?.length ?? 0;

  it('reports an empty database', async () => {
    const health = await getSystemHealth(db, now);
    expect(health).toMatchObject({
      version: 'dev',
      nodeVersion: process.version,
      counts: { liveJobs: 0, pendingReplies: 0, pendingProposals: 0 },
      gmail: { connected: false, email: '', watchExpiresAt: null, watchExpiringSoon: false, lastMessageAt: null },
      monitoring: { sentryConfigured: false, workerPingConfigured: false },
    });
    expect(health.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(health.dbLatencyMs).toBeGreaterThanOrEqual(0);
    expect(health.dbBytes === null || health.dbBytes > 0).toBe(true);
  });

  it('leaves the mail erased with a job out of the last message', async () => {
    await db.insert(schema.gmailMessages).values([
      { id: 'kept', receivedAt: hours(-5) },
      { id: 'erased', receivedAt: hours(-1), fetchedAt: hours(-1), erasedAt: hours(-1) },
    ]);

    expect((await getSystemHealth(db, now)).gmail.lastMessageAt).toEqual(hours(-5));
  });

  it('counts only live jobs, pending replies and pending suggestions, in seven queries that read no mail or token', async () => {
    await db.insert(schema.jobs).values([job('a'), job('b'), job('gone', now)]);
    await db.insert(schema.emails).values([email('1', 'pending'), email('2', 'found'), email('3', 'accepted')]);
    await db.insert(schema.mcpProposals).values([
      { id: 'p', kind: 'add', payload: {} },
      { id: 'd', kind: 'add', payload: {}, status: 'dismissed' },
    ]);
    await db.insert(schema.gmailMessages).values([
      { id: 'old', receivedAt: hours(-48), text: 'private body' },
      { id: 'new', receivedAt: hours(-1) },
      { id: 'queued' },
    ]);
    await connect(hours(160));
    vi.stubEnv('SENTRY_DSN', DSN);
    vi.stubEnv('JOBFILL_WORKER_PING_URL', 'https://hc-ping.com/x');
    queries.length = 0;

    const health = await getSystemHealth(db, now);

    expect(health.counts).toEqual({ liveJobs: 2, pendingReplies: 1, pendingProposals: 1 });
    expect(health.gmail).toEqual({
      connected: true,
      email: 'owner@example.test',
      watchExpiresAt: hours(160),
      watchExpiringSoon: false,
      lastMessageAt: hours(-1),
    });
    expect(health.monitoring).toEqual({ sentryConfigured: true, workerPingConfigured: true });
    // `select 1`, the size, three counts, the account and the last message.
    expect(queries).toHaveLength(7);
    expect(queries.join()).not.toMatch(/refresh_token|excerpt|"text"|subject/);
    const html = card(health);
    expect(amber(html)).toBe(0);
    for (const secret of ['publickey123', 'hc-ping', 'sealed-token']) expect(html).not.toContain(secret);
  });

  it.each([
    ['23 hours left', hours(23), true, 'Expires soon'],
    ['25 hours left', hours(25), false, 'Watching until'],
    ['already expired', hours(-1), true, 'Expired'],
    ['never watched', null, true, 'Not watching'],
  ])('flags the Gmail watch: %s', async (_name, expiresAt, soon, label) => {
    await connect(expiresAt);
    const health = await getSystemHealth(db, now);
    expect(health.gmail.watchExpiringSoon).toBe(soon);
    const html = card(health);
    expect(html).toContain(label);
    expect(amber(html)).toBe(soon ? 1 : 0);
  });

  it('shows one amber dot without Gmail, neutral dots for unset monitors, and no size it cannot read', async () => {
    const health = await getSystemHealth(db, now);
    const html = card({ ...health, dbBytes: null });
    expect(html).toContain('Gmail not connected');
    expect(amber(html)).toBe(1);
    expect(html.match(/status [^"]*neutral/g)).toHaveLength(2);
    expect(html).toContain('Unavailable');
  });

  it('returns a null size when the database has no pg_database_size', async () => {
    const execute = db.execute.bind(db);
    let calls = 0;
    vi.spyOn(db, 'execute').mockImplementation(((query: Parameters<typeof execute>[0]) => {
      if (++calls === 2) throw new Error('function pg_database_size does not exist');
      return execute(query);
    }) as typeof db.execute);
    expect((await getSystemHealth(db, now)).dbBytes).toBeNull();
    expect(lines.join()).toContain('health.database_size_unavailable');
  });
});
