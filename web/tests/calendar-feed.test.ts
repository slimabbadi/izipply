import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { testDatabase } from './fixtures/database';
import * as schema from '@/lib/db/schema';
import { addJob, deleteJob } from '@/lib/jobs';
import { addActivity, completeActivity, deleteActivity, updateActivity } from '@/lib/activities';
import {
  addCalendarEntry, calendarEntryInput, deleteCalendarEntry, exportCalendarEntries, updateCalendarEntry,
} from '@/lib/calendar';
import {
  FEED_MAX_EVENTS, calendarFeedEvents, calendarFeedIcs, createCalendarFeed, findCalendarFeed, loadCalendarFeed,
  readCalendarFeed, removeCalendarFeed,
} from '@/lib/calendar-feed';
import { createCalendarFeedHandler } from '@/lib/calendar-feed-api';
import { eventSequence } from '@/lib/ics';
import { dayPlus, timeZone } from '@/lib/dates';
import { exportJobs, exportJson } from '@/lib/export';
import { zonedMoment } from '@/lib/zone';
import { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } from '@/app/api/calendar/[token]/route';
import { createCalendarFeedAction, turnOffCalendarFeedAction } from '@/lib/actions';

const { getDb, viewer, headers } = vi.hoisted(() => ({
  getDb: vi.fn(),
  viewer: vi.fn(),
  headers: vi.fn(async () => new Headers({ host: 'evil.example', origin: 'https://evil.example' })),
}));
vi.mock('@/lib/db', () => ({ get db() { return getDb(); } }));
vi.mock('@/lib/auth', () => ({
  viewer,
  getAuth: vi.fn(),
  requireOwner: async () => {
    if ((await viewer()) !== 'owner') throw new Error('redirected to sign-in');
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers }));

const queries: string[] = [];
const db = testDatabase(queries);
getDb.mockReturnValue(db);

const blank = { company: '', title: '', location: '', url: '', notes: '', appliedAt: null };
const add = async (company: string, over: Record<string, unknown> = {}) =>
  (await addJob(db, { ...blank, company, title: 'Engineer', ...over } as Parameters<typeof addJob>[1], 'applied')).id;

let ip = 0;
/** Each route call in these tests comes from its own address, so the per-address limit stays out of the way. */
const freshIp = () => `198.51.${(ip >> 8) % 250}.${(ip++ % 250) + 1}`;
const request = (method = 'GET', from = freshIp(), headers: Record<string, string> = {}) =>
  new Request('https://jobs.example.com/api/calendar/link.ics', {
    method,
    headers: { 'cf-connecting-ip': from, ...headers },
  });
const context = (file: string) => ({ params: Promise.resolve({ token: file }) });

const callFile = (file: string, method = 'GET', from = freshIp(), headers: Record<string, string> = {}) => {
  const req = request(method, from, headers);
  const ctx = context(file);
  if (method === 'GET') return GET(req, ctx);
  if (method === 'HEAD') return HEAD(req, ctx);
  if (method === 'POST') return POST(req, ctx);
  if (method === 'PUT') return PUT(req, ctx);
  if (method === 'PATCH') return PATCH(req, ctx);
  if (method === 'DELETE') return DELETE(req, ctx);
  return OPTIONS(req, ctx);
};

const shape = async (response: Response) => ({
  status: response.status,
  headers: Object.fromEntries(response.headers.entries()),
  body: await response.text(),
});

beforeEach(() => {
  viewer.mockResolvedValue('owner');
  headers.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the calendar subscription link', () => {
  it('makes a 256-bit token and stores only its hash', async () => {
    const now = new Date('2026-12-01T09:00:00Z');
    const token = await createCalendarFeed(db, now);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);

    const rows = await db.select().from(schema.calendarFeeds);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.hash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(rows[0]!.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(rows[0])).not.toContain(token);
    expect(await readCalendarFeed(db)).toEqual({ createdAt: now, lastFetchedAt: null });
  });

  it('replaces the old token and stops it working, and turning off removes the link', async () => {
    const first = await createCalendarFeed(db);
    expect((await callFile(`${first}.ics`)).status).toBe(200);

    const second = await createCalendarFeed(db);
    expect(await db.$count(schema.calendarFeeds)).toBe(1);
    expect((await callFile(`${first}.ics`)).status).toBe(404);
    expect((await callFile(`${second}.ics`)).status).toBe(200);

    await removeCalendarFeed(db);
    expect(await readCalendarFeed(db)).toBeNull();
    expect((await callFile(`${second}.ics`)).status).toBe(404);
    expect((await findCalendarFeed(db, second))).toBeUndefined();
  });

  it('never puts the token hash in an export', async () => {
    const token = await createCalendarFeed(db);
    const hash = createHash('sha256').update(token).digest('hex');
    const file = exportJson(await exportJobs(db), new Date('2026-12-12T10:00:00Z'), undefined, await exportCalendarEntries(db));
    expect(file).not.toContain(token);
    expect(file).not.toContain(hash);
  });
});

describe('the calendar feed route', () => {
  it('serves the feed without a session, with the private calendar headers', async () => {
    viewer.mockResolvedValue('nobody');
    const token = await createCalendarFeed(db);
    const response = await callFile(`${token}.ics`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    const body = await response.text();
    expect(body.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(body.endsWith('END:VCALENDAR\r\n')).toBe(true);
  });

  it('answers the same 404 for unknown, revoked, malformed and oversized tokens', async () => {
    const live = await createCalendarFeed(db);
    const revoked = await createCalendarFeed(db);
    expect((await callFile(`${revoked}.ics`)).status).toBe(200);
    await removeCalendarFeed(db);
    const refusals = await Promise.all([
      callFile(`${'A'.repeat(43)}.ics`), // well formed, never issued
      callFile(`${live}.ics`), // revoked
      callFile(`${revoked}.ics`), // revoked too
      callFile('short.ics'),
      callFile(`${'A'.repeat(42)}.ics`),
      callFile(`${'A'.repeat(44)}.ics`),
      callFile(`${'A'.repeat(43)}.icsx`),
      callFile('A'.repeat(43)),
      callFile(''),
      callFile(`${'A'.repeat(5000)}.ics`),
      callFile(`' OR 1=1--.ics`),
    ]);
    const shapes = await Promise.all(refusals.map(shape));
    expect(shapes[0]!.status).toBe(404);
    expect(shapes[0]!.body).toBe('');
    for (const refusal of shapes) expect(refusal).toEqual(shapes[0]);
  });

  it('refuses another method and answers HEAD without a body or writing a fetch', async () => {
    const token = await createCalendarFeed(db);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'] as const) {
      const response = await callFile(`${token}.ics`, method);
      expect(response.status, method).toBe(405);
      expect(response.headers.get('allow'), method).toBe('GET, HEAD');
      expect(response.headers.get('cache-control'), method).toBe('private, no-store');
      expect(await response.text(), method).toBe('');
    }

    const head = await callFile(`${token}.ics`, 'HEAD');
    expect(head.status).toBe(200);
    expect(head.headers.get('content-type')).toBe('text/calendar; charset=utf-8');
    expect(head.headers.get('cache-control')).toBe('private, no-store');
    const etag = head.headers.get('etag');
    expect(etag).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
    expect(await head.text()).toBe('');
    expect((await db.select().from(schema.calendarFeeds))[0]!.lastFetchedAt).toBeNull();

    const cached = await callFile(`${token}.ics`, 'HEAD', freshIp(), { 'if-none-match': etag! });
    expect(cached.status).toBe(304);
    expect(cached.headers.get('cache-control')).toBe('private, no-store');
    expect(cached.headers.get('etag')).toBe(etag);
    expect(await cached.text()).toBe('');
    expect((await db.select().from(schema.calendarFeeds))[0]!.lastFetchedAt).toBeNull();

    const unknown = await callFile(`${'A'.repeat(43)}.ics`, 'HEAD');
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toBe('');
  });

  it('rate limits callers with the existing limiter', async () => {
    const handler = createCalendarFeedHandler({ database: () => db, perAddress: { limit: 2, windowMs: 60_000 } });
    const token = await createCalendarFeed(db);
    const hit = (from: string) => handler.GET(request('GET', from), context(`${token}.ics`));
    expect((await hit('203.0.113.7')).status).toBe(200);
    expect((await hit('203.0.113.7')).status).toBe(200);
    const blocked = await hit('203.0.113.7');
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('cache-control')).toBe('private, no-store');
    expect(blocked.headers.get('retry-after')).toBe('60');
    expect((await hit('203.0.113.8')).status).toBe(200);
  });

  it('never logs a token on success, refusal or a malformed path', async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => void lines.push(args.map(String).join(' '));
    for (const method of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(capture);
    const token = await createCalendarFeed(db);
    const hash = createHash('sha256').update(token).digest('hex');
    await callFile(`${token}.ics`);
    await callFile(`${token}.ics`, 'HEAD');
    await callFile(`${'A'.repeat(43)}.ics`);
    await callFile(`${'A'.repeat(5000)}.ics`);
    await callFile(`${token}.ics`, 'POST');
    const everything = lines.join('\n');
    expect(everything).not.toContain(token);
    expect(everything).not.toContain(hash);
  });

  it('records last fetch at most once an hour', async () => {
    const token = await createCalendarFeed(db);
    const now = new Date('2026-12-15T10:00:00Z');
    expect(await loadCalendarFeed(db, token, now)).toContain('BEGIN:VCALENDAR');
    expect((await db.select().from(schema.calendarFeeds))[0]!.lastFetchedAt).toEqual(now);

    const recent = new Date(now.getTime() - 30 * 60_000);
    await db.update(schema.calendarFeeds).set({ lastFetchedAt: recent });
    await loadCalendarFeed(db, token, now);
    expect((await db.select().from(schema.calendarFeeds))[0]!.lastFetchedAt).toEqual(recent);

    const old = new Date(now.getTime() - 61 * 60_000);
    await db.update(schema.calendarFeeds).set({ lastFetchedAt: old });
    await loadCalendarFeed(db, token, now);
    expect((await db.select().from(schema.calendarFeeds))[0]!.lastFetchedAt).toEqual(now);
  });

  it('answers 304 for a matching If-None-Match with a stable strong ETag while the feed is unchanged', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T10:00:00Z'));
    const token = await createCalendarFeed(db);
    const job = await add('Acme GmbH');
    await addActivity(db, job, { kind: 'interview', day: '2026-12-16', time: '14:30', notes: '' });

    const first = await callFile(`${token}.ics`);
    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('private, no-store');
    const etag = first.headers.get('etag');
    expect(etag).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
    const body = await first.text();
    expect(body).toContain('BEGIN:VEVENT');

    // Later in the day the representation is byte-for-byte the same, so the ETag still matches.
    vi.setSystemTime(new Date('2026-12-15T10:30:00Z'));
    const cached = await callFile(`${token}.ics`, 'GET', freshIp(), { 'if-none-match': etag! });
    expect(cached.status).toBe(304);
    expect(cached.headers.get('etag')).toBe(etag);
    expect(cached.headers.get('cache-control')).toBe('private, no-store');
    expect(cached.headers.get('referrer-policy')).toBe('no-referrer');
    expect(cached.headers.get('x-robots-tag')).toBe('noindex');
    expect(await cached.text()).toBe('');

    // A weak tag in a list matches; another tag returns the full body again.
    expect((await callFile(`${token}.ics`, 'GET', freshIp(), { 'if-none-match': `"other", W/${etag!}` })).status).toBe(304);
    const other = await callFile(`${token}.ics`, 'GET', freshIp(), { 'if-none-match': '"other"' });
    expect(other.status).toBe(200);
    expect(await other.text()).toBe(body);

    await addActivity(db, job, { kind: 'deadline', day: '2026-12-18', time: null, notes: '' });
    const changed = await callFile(`${token}.ics`, 'GET', freshIp(), { 'if-none-match': etag! });
    expect(changed.status).toBe(200);
    const changedEtag = changed.headers.get('etag');
    expect(changedEtag).toMatch(/^"[A-Za-z0-9_-]{43}"$/);
    expect(changedEtag).not.toBe(etag);
    expect(await changed.text()).toContain('SUMMARY:Application deadline · Acme GmbH · Engineer');
  });
});

describe('what the feed contains', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  const unfold = (file: string) => file.replace(/\r\n /g, '');

  it('sends titles, starts, stable UIDs, revision and status, and none of the private text', async () => {
    const job = await add('Acme GmbH', {
      title: 'Senior Entwicklerin (m/w/d)',
      notes: 'PRIVATE-JOB-NOTES',
      location: 'PRIVATE-LOCATION',
      url: 'https://posting.example/PRIVATE-POSTING-URL',
      postingText: 'PRIVATE-POSTING-TEXT',
      companyMeta: {
        website: 'https://acme.example/PRIVATE-WEBSITE', industry: 'PRIVATE-INDUSTRY', size: 'PRIVATE-SIZE',
        description: 'PRIVATE-COMPANY-DESCRIPTION', employmentType: 'PRIVATE-EMPLOYMENT', salary: 'PRIVATE-SALARY',
        workMode: 'PRIVATE-WORK-MODE',
      },
      requirements: ['PRIVATE-REQUIREMENT'],
      tasks: ['PRIVATE-TASK'],
    });
    await db.insert(schema.jobReferences).values({
      jobId: job,
      description: 'PRIVATE-REFERENCE-DESCRIPTION',
      contacts: [{ name: 'PRIVATE-CONTACT-NAME', role: 'PRIVATE-CONTACT-ROLE', email: 'private-contact@example.de' }],
    });
    await db.insert(schema.jobPrepNotes).values({
      jobId: job, notes: 'PRIVATE-PREP-NOTES', questions: 'PRIVATE-PREP-QUESTIONS', createdAt: now, updatedAt: now,
    });
    await db.insert(schema.emails).values({
      id: 'private-email', jobId: job, from: 'PRIVATE-SENDER <private-sender@example.de>',
      subject: 'PRIVATE-EMAIL-SUBJECT', excerpt: 'PRIVATE-EMAIL-EXCERPT',
      receivedAt: now, kind: 'interview', phrase: 'PRIVATE-EMAIL-PHRASE', state: 'accepted',
    });

    await addActivity(db, job, { kind: 'interview', day: '2026-12-15', time: '14:30', notes: 'PRIVATE-ACTIVITY-NOTES' });
    await addActivity(db, job, { kind: 'follow-up', day: '2026-12-16', time: null, notes: 'PRIVATE-FOLLOWUP-NOTES' });
    await addActivity(db, job, { kind: 'deadline', day: '2026-12-17', time: null, notes: 'PRIVATE-DEADLINE-NOTES' });
    expect(await addCalendarEntry(db, calendarEntryInput.parse({
      title: 'Karrieremesse Berlin', day: '2026-12-18', time: '09:15', notes: 'PRIVATE-ENTRY-NOTES',
    }))).toBe(true);
    expect(await addCalendarEntry(db, calendarEntryInput.parse({
      title: 'Netzwerktreffen', day: '2026-12-19', time: null, notes: 'PRIVATE-ALLDAY-NOTES',
    }))).toBe(true);

    const interview = (await db.select().from(schema.jobActivities)
      .where(eq(schema.jobActivities.kind, 'interview')))[0]!;
    await db.update(schema.jobActivities).set({ updatedAt: new Date('2026-12-10T12:00:00Z') })
      .where(eq(schema.jobActivities.id, interview.id));

    queries.length = 0;
    const ics = await calendarFeedIcs(db, now);
    const feedQueries = [...queries];
    const flat = unfold(ics);

    // Kind, company and role in the title.
    expect(flat).toContain('SUMMARY:Interview · Acme GmbH · Senior Entwicklerin (m/w/d)\r\n');
    expect(flat).toContain('SUMMARY:Follow-up · Acme GmbH · Senior Entwicklerin (m/w/d)\r\n');
    expect(flat).toContain('SUMMARY:Application deadline · Acme GmbH · Senior Entwicklerin (m/w/d)\r\n');
    expect(flat).toContain('SUMMARY:Karrieremesse Berlin\r\n');
    expect(flat).toContain('SUMMARY:Netzwerktreffen\r\n');

    // Timed events in the owner's zone as UTC instants; date-only ones as all-day.
    expect(zonedMoment('2026-12-15', '14:30', timeZone)!.toISOString()).toBe('2026-12-15T13:30:00.000Z');
    expect(flat).toContain('DTSTART:20261215T133000Z\r\nDTEND:20261215T143000Z\r\n');
    expect(flat).toContain('DTSTART;VALUE=DATE:20261216\r\nDTEND;VALUE=DATE:20261217\r\n');
    expect(flat).toContain('DTSTART;VALUE=DATE:20261217\r\nDTEND;VALUE=DATE:20261218\r\n');
    expect(flat).toContain('DTSTART:20261218T081500Z\r\nDTEND:20261218T091500Z\r\n');
    expect(flat).toContain('DTSTART;VALUE=DATE:20261219\r\nDTEND;VALUE=DATE:20261220\r\n');

    // Stable UID, sequence, last modified and confirmed status.
    expect(flat).toContain(`UID:jobfill-activity-${interview.id}\r\n`);
    expect(flat).toContain(`SEQUENCE:${eventSequence(Date.parse('2026-12-10T12:00:00Z'))}\r\n`);
    expect(flat).toContain('LAST-MODIFIED:20261210T120000Z\r\nSTATUS:CONFIRMED\r\n');
    const entries = await db.select({ id: schema.calendarEntries.id }).from(schema.calendarEntries);
    for (const entry of entries) expect(flat).toContain(`UID:jobfill-entry-${entry.id}\r\n`);
    const again = await calendarFeedIcs(db, now);
    const uids = (file: string) => file.split('\r\n').filter((line) => line.startsWith('UID:')).sort();
    expect(uids(again)).toEqual(uids(ics));

    // Nothing private is in the file, and the queries never read the private columns.
    const markers = [
      'PRIVATE-JOB-NOTES', 'PRIVATE-LOCATION', 'PRIVATE-POSTING-URL', 'PRIVATE-POSTING-TEXT', 'PRIVATE-WEBSITE',
      'PRIVATE-INDUSTRY', 'PRIVATE-SIZE', 'PRIVATE-COMPANY-DESCRIPTION', 'PRIVATE-EMPLOYMENT', 'PRIVATE-SALARY',
      'PRIVATE-WORK-MODE', 'PRIVATE-REQUIREMENT', 'PRIVATE-TASK', 'PRIVATE-REFERENCE-DESCRIPTION',
      'PRIVATE-CONTACT-NAME', 'PRIVATE-CONTACT-ROLE', 'private-contact@example.de', 'PRIVATE-PREP-NOTES',
      'PRIVATE-PREP-QUESTIONS', 'PRIVATE-SENDER', 'private-sender@example.de', 'PRIVATE-EMAIL-SUBJECT',
      'PRIVATE-EMAIL-EXCERPT', 'PRIVATE-EMAIL-PHRASE', 'PRIVATE-ACTIVITY-NOTES', 'PRIVATE-FOLLOWUP-NOTES',
      'PRIVATE-DEADLINE-NOTES', 'PRIVATE-ENTRY-NOTES', 'PRIVATE-ALLDAY-NOTES',
    ];
    for (const marker of markers) expect(ics, marker).not.toContain(marker);
    expect(flat).not.toContain('DESCRIPTION');
    expect(flat).not.toContain('LOCATION');
    expect(feedQueries.join('\n')).not.toMatch(/"(notes|posting_text|company_meta|requirements|tasks|location|url|excerpt|subject|description|contacts)"/);
  });

  it('escapes CRLF, commas and semicolons in company and role names', async () => {
    const job = await add('Evil\r\nBEGIN:VEVENT, GmbH; X', { title: 'Dev;Admin\r\nX: y' });
    await addActivity(db, job, { kind: 'follow-up', day: '2026-12-15', time: null, notes: '' });
    const ics = await calendarFeedIcs(db, now);
    const flat = unfold(ics);
    expect(flat).toContain('SUMMARY:Follow-up · Evil\\nBEGIN:VEVENT\\, GmbH\\; X · Dev\\;Admin\\nX: y\r\n');
    // The injected text stays inside the escaped SUMMARY value, never on a line of its own.
    const feedLines = ics.split('\r\n');
    expect(feedLines.filter((line) => line === 'BEGIN:VEVENT')).toHaveLength(1);
    expect(feedLines.some((line) => line.startsWith('BEGIN:VEVENT:') || line.startsWith('X:'))).toBe(false);
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
    for (const line of ics.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it('keeps the window from 90 days back to 365 days ahead', async () => {
    const today = '2026-12-15';
    const at = new Date('2026-12-15T10:00:00Z');
    const from = dayPlus(today, -90);
    const to = dayPlus(today, 365);
    const job = await add('Window Co');
    const entries = [
      ['Before', dayPlus(from, -1)], ['Edge start', from], ['Today', today], ['Edge end', to], ['After', dayPlus(to, 1)],
    ] as const;
    for (const [title, day] of entries) {
      expect(await addCalendarEntry(db, calendarEntryInput.parse({ title, day, time: null, notes: '' }))).toBe(true);
    }
    await addActivity(db, job, { kind: 'follow-up', day: dayPlus(from, -1), time: null, notes: '' });
    await addActivity(db, job, { kind: 'deadline', day: to, time: null, notes: '' });

    const ics = unfold(await calendarFeedIcs(db, at));
    expect(ics).toContain('SUMMARY:Edge start\r\n');
    expect(ics).toContain('SUMMARY:Today\r\n');
    expect(ics).toContain('SUMMARY:Edge end\r\n');
    expect(ics).not.toContain('SUMMARY:Before\r\n');
    expect(ics).not.toContain('SUMMARY:After\r\n');
    expect(ics).not.toContain('SUMMARY:Follow-up');
    expect(ics).toContain('SUMMARY:Application deadline · Window Co · Engineer\r\n');
  });

  it('leaves out finished items, deleted jobs and removed items', async () => {
    const at = new Date('2026-12-12T10:00:00Z');
    const job = await add('Acme');
    await addActivity(db, job, { kind: 'follow-up', day: '2026-12-13', time: null, notes: '' });
    await addActivity(db, job, { kind: 'interview', day: '2026-12-14', time: '10:00', notes: '' });
    await addCalendarEntry(db, calendarEntryInput.parse({ title: 'Career fair', day: '2026-12-15', time: null, notes: '' }));
    await addCalendarEntry(db, calendarEntryInput.parse({ title: 'Networking call', day: '2026-12-16', time: null, notes: '' }));
    const [followUp] = (await db.select().from(schema.jobActivities)).filter((row) => row.kind === 'follow-up');
    const interview = (await db.select().from(schema.jobActivities)).find((row) => row.kind === 'interview')!;
    const [entry, networking] = await db.select().from(schema.calendarEntries)
      .then((rows) => rows.sort((a, b) => a.day.localeCompare(b.day)));

    let ics = await calendarFeedIcs(db, at);
    expect(ics).toContain('SUMMARY:Follow-up · Acme · Engineer');
    expect(ics).toContain('SUMMARY:Interview · Acme · Engineer');
    expect(ics).toContain('SUMMARY:Career fair');
    expect(ics).toContain('SUMMARY:Networking call');

    await completeActivity(db, followUp!.id);
    ics = await calendarFeedIcs(db, at);
    expect(ics).not.toContain('SUMMARY:Follow-up');

    await updateActivity(db, interview.id, { kind: 'interview', day: '2026-12-20', time: '11:00', notes: '' });
    ics = await calendarFeedIcs(db, at);
    expect(ics).toContain('DTSTART:20261220T100000Z');
    expect(ics).not.toContain('DTSTART:20261214T090000Z');
    await deleteActivity(db, interview.id);
    ics = await calendarFeedIcs(db, at);
    expect(ics).not.toContain('SUMMARY:Interview');

    await updateCalendarEntry(db, entry!.id, { title: 'Career fair moved', day: '2026-12-17', time: null, notes: '' });
    ics = await calendarFeedIcs(db, at);
    expect(ics).toContain('SUMMARY:Career fair moved');
    expect(ics).not.toContain('SUMMARY:Career fair\r\n');
    await deleteCalendarEntry(db, networking!.id);
    ics = await calendarFeedIcs(db, at);
    expect(ics).not.toContain('SUMMARY:Networking call');

    const other = await add('Other Co');
    await addActivity(db, other, { kind: 'deadline', day: '2026-12-18', time: null, notes: '' });
    expect(await calendarFeedIcs(db, at)).toContain('SUMMARY:Application deadline · Other Co · Engineer');
    await deleteJob(db, other);
    expect(await calendarFeedIcs(db, at)).not.toContain('SUMMARY:Application deadline');
  });

  it('caps the number of events it sends', async () => {
    const at = new Date('2026-12-15T10:00:00Z');
    const day = '2026-12-15';
    await db.insert(schema.calendarEntries).values(Array.from({ length: FEED_MAX_EVENTS + 5 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      title: `Entry ${index}`, day, time: null, notes: '', createdAt: at, updatedAt: at,
    })));
    const events = await calendarFeedEvents(db, at);
    expect(events).toHaveLength(FEED_MAX_EVENTS);
    expect(events[0]!.title).toBe('Entry 0');
    expect(events.at(-1)!.title).toBe(`Entry ${FEED_MAX_EVENTS - 1}`);
    expect((await calendarFeedIcs(db, at)).match(/BEGIN:VEVENT/g)).toHaveLength(FEED_MAX_EVENTS);
  });
});

describe('calendar subscription server actions', () => {
  it('builds the link from the configured public URL, not the Host header, and stores only its hash', async () => {
    vi.stubEnv('BETTER_AUTH_URL', 'https://jobs.example.com');
    const result = await createCalendarFeedAction();
    expect(result).toHaveProperty('url');
    const url = (result as { url: string }).url;
    expect(url).toMatch(/^https:\/\/jobs\.example\.com\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/);
    const token = /\/api\/calendar\/([A-Za-z0-9_-]{43})\.ics$/.exec(url)![1]!;
    expect(url).not.toContain('evil.example');
    expect(headers).not.toHaveBeenCalled();
    expect(JSON.stringify(await db.select().from(schema.calendarFeeds))).not.toContain(token);
    expect((await callFile(`${token}.ics`)).status).toBe(200);
  });

  it('says what to set when no public URL is configured, and writes nothing', async () => {
    vi.stubEnv('BETTER_AUTH_URL', '');
    expect(await createCalendarFeedAction()).toEqual({
      message: 'Set BETTER_AUTH_URL to this server’s public address, then create the link.',
    });
    expect(await db.$count(schema.calendarFeeds)).toBe(0);
  });

  it('turns the link off and lets only the owner create or turn off a link', async () => {
    vi.stubEnv('BETTER_AUTH_URL', 'https://jobs.example.com');
    viewer.mockResolvedValue('stranger');
    await expect(createCalendarFeedAction()).rejects.toThrow('redirected');
    await expect(turnOffCalendarFeedAction()).rejects.toThrow('redirected');
    expect(await db.$count(schema.calendarFeeds)).toBe(0);

    viewer.mockResolvedValue('owner');
    const made = await createCalendarFeedAction();
    expect(made).toHaveProperty('url');
    expect(await turnOffCalendarFeedAction()).toBe(true);
    expect(await db.$count(schema.calendarFeeds)).toBe(0);
  });
});
