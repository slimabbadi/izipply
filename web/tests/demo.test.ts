import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RootDocument } from '@/app/root-document';
import { analytics, defaultRange } from '@/lib/analytics';
import { dueActivities, listJobActivities } from '@/lib/activities';
import { dayOf, dayPlus } from '@/lib/dates';
import { foundApplications, ignoredApplications, pendingEmails } from '@/lib/emails';
import { effortRows } from '@/lib/efforts';
import { calendarItems } from '@/lib/calendar';
import { readAccent } from '@/lib/accent-store';
import { getJob, listJobCards } from '@/lib/jobs';
import { getDemoClient, getDemoDb, resetDemoStoreForTests, demoStoreStats } from '@/lib/demo/store';
import { createDemoDb } from '@/lib/demo/db-proxy';
import { DEMO_OWNER, assertDemoBootConfig, isDemoMode } from '@/lib/demo/mode';
import { DEMO_API_ROUTES, DEMO_OFF_MESSAGE } from '@/lib/demo/routes';
import { seedDemoDb } from '@/lib/demo/seed';
import { newDemoVisitorId, signedDemoVisitorCookie, verifyDemoVisitorCookie } from '@/lib/demo/visitor-cookie';
import { availableJudges } from '@/lib/judge';
import { pendingProposals } from '@/lib/mcp/proposals';
import { readJobReference } from '@/lib/references';
import { recentEvents } from '@/lib/home';
import { listPrepNotes } from '@/lib/prep';
import { listTrash, trashCount } from '@/lib/purge-jobs';
import { gmailAccount } from '@/lib/db/schema';
import { freshDb } from './pglite';
import { expectStatusTimelineInvariant } from './fixtures/timeline';

const web = join(import.meta.dirname, '..');

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => new Map()),
}));

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
  await resetDemoStoreForTests();
});

describe('demo boot', () => {
  it('refuses JOBFILL_DEMO=1 with a real database or landing-only mode', () => {
    expect(isDemoMode({ JOBFILL_DEMO: '1' })).toBe(true);
    expect(isDemoMode({})).toBe(false);
    expect(isDemoMode({ JOBFILL_DEMO: '0' })).toBe(false);
    expect(() => assertDemoBootConfig({ JOBFILL_DEMO: '1', DATABASE_URL: 'postgres://owner@db/jobfill' }))
      .toThrow(/DATABASE_URL/);
    expect(() => assertDemoBootConfig({ JOBFILL_DEMO: '1', DATABASE_URL: '   ' })).not.toThrow();
    expect(() => assertDemoBootConfig({ JOBFILL_DEMO: '1', SITE_LANDING_ONLY: '1' })).toThrow(/SITE_LANDING_ONLY/);
    expect(() => assertDemoBootConfig({ JOBFILL_DEMO: 'true' })).toThrow(/JOBFILL_DEMO/);
    expect(() => assertDemoBootConfig({ DATABASE_URL: 'postgres://owner@db/jobfill' })).not.toThrow();
  });

  it('refuses to import the database module when both demo mode and a real database are configured', async () => {
    vi.stubEnv('JOBFILL_DEMO', '1');
    vi.stubEnv('DATABASE_URL', 'postgres://owner@db/jobfill');
    vi.resetModules();
    await expect(import('@/lib/db')).rejects.toThrow(/DATABASE_URL/);
  });

  it('shows the demo banner with the link back to izipply.com only in demo mode', () => {
    vi.stubEnv('JOBFILL_DEMO', '1');
    const inDemo = renderToStaticMarkup(createElement(RootDocument, { lang: 'en', children: 'page' }));
    expect(inDemo).toContain('Demo with example data. Changes reset.');
    expect(inDemo).toContain('href="https://izipply.com"');
    vi.unstubAllEnvs();
    const real = renderToStaticMarkup(createElement(RootDocument, { lang: 'en', children: 'page' }));
    expect(real).not.toContain('Demo with example data. Changes reset.');
    expect(real).not.toContain('https://izipply.com');
  });

  it('signs the visitor cookie and rejects a forged or malformed one', () => {
    const id = newDemoVisitorId();
    const cookie = signedDemoVisitorCookie(id);
    expect(verifyDemoVisitorCookie(cookie)).toBe(id);
    expect(verifyDemoVisitorCookie(`${id}.tampered`)).toBeUndefined();
    expect(verifyDemoVisitorCookie('not-a-cookie')).toBeUndefined();
    expect(verifyDemoVisitorCookie(`${'x'.repeat(10)}.${cookie.split('.')[1]}`)).toBeUndefined();
    expect(verifyDemoVisitorCookie(undefined)).toBeUndefined();
  });

  it('resolves the fixed demo owner without a sign-in session and uses only word matching', async () => {
    vi.stubEnv('JOBFILL_DEMO', '1');
    vi.stubEnv('GOOGLE_CLIENT_ID', '');
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '');
    const { account, viewer } = await import('@/lib/auth');
    await expect(viewer()).resolves.toBe('owner');
    await expect(account()).resolves.toEqual(DEMO_OWNER);
    expect(availableJudges({ JOBFILL_DEMO: '1', TYPESAFE_API_KEY: 'k', AI_API_KEY: 'k', AI_MODEL: 'm' }))
      .toEqual([expect.objectContaining({ name: 'words' })]);
  });
});

describe('the demo seed', () => {
  it('covers every Board status and every Home widget with dates relative to now', async () => {
    const { db, memory } = freshDb();
    try {
      const now = new Date('2026-12-17T10:30:00Z');
      await seedDemoDb(db, now);
      await expectStatusTimelineInvariant(db);

      const live = await listJobCards(db);
      expect(live).toHaveLength(25);
      const counts = Object.fromEntries(
        ['saved', 'filled', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn'].map((status) => [
          status, live.filter((job) => job.status === status).length,
        ]),
      );
      expect(counts).toEqual({ saved: 3, filled: 2, applied: 7, interviewing: 5, offer: 1, rejected: 5, withdrawn: 2 });
      // A closed-as-no-response job stays Applied and has its own timestamp.
      expect(live.filter((job) => job.noResponseAt !== null)).toHaveLength(1);
      // The rich job applied today for the job page screenshot and the streak.
      const today = live.find((job) => job.id === 'demo-applied-today')!;
      expect(dayOf(today.appliedAt!)).toBe(dayOf(now));
      expect(today.favourite).toBe(true);

      expect(await pendingEmails(db)).toHaveLength(2);
      expect(await pendingProposals(db)).toHaveLength(1);
      expect(await foundApplications(db)).toHaveLength(2);
      expect(await ignoredApplications(db)).toHaveLength(1);
      expect(await trashCount(db)).toBe(1);
      expect(await listTrash(db, now)).toHaveLength(1);

      const due = await dueActivities(db, now);
      expect(due.length).toBeGreaterThanOrEqual(6);
      expect(due.some((row) => row.day < dayOf(now))).toBe(true);

      const nextWeek = { from: dayOf(now), to: dayPlus(dayOf(now), 7) };
      const upcoming = await calendarItems(db, nextWeek, now);
      expect(upcoming.some((item) => item.type === 'applied')).toBe(true);
      expect(upcoming.some((item) => item.type === 'interview')).toBe(true);
      expect(upcoming.some((item) => item.type === 'mine')).toBe(true);

      const month = { from: `${dayOf(now).slice(0, 7)}-01`, to: `${dayOf(now).slice(0, 7)}-31` };
      expect((await effortRows(db, month)).length).toBeGreaterThan(0);
      expect((await recentEvents(db, 3, now)).length).toBeGreaterThan(0);

      const data = await analytics(db, defaultRange(now));
      expect(data.sent).toBeGreaterThan(0);
      expect(data.outcomes.offer).toBe(1);
      expect(data.outcomes.rejected).toBeGreaterThan(0);
      expect(data.sources.length).toBeGreaterThan(0);

      // The rich job page: history, a filed email, posting text/contacts and interview prep.
      const detail = await getJob(db, 'demo-applied-today');
      expect(detail!.events.map((event) => event.status)).toEqual(['applied']);
      expect(detail!.emails.length).toBeGreaterThan(0);
      const reference = (await readJobReference(db, 'demo-applied-today'))!;
      expect(reference.description).toContain('Nordlicht Software');
      expect(reference.contacts).toHaveLength(1);
      expect(await listPrepNotes(db, 'demo-applied-today')).toHaveLength(1);
      expect((await listJobActivities(db, 'demo-interview-1')).length).toBeGreaterThan(0);

      expect((await readAccent(db))?.value).toBe('teal');
      // No Gmail account is seeded; the Gmail panel says it is off in the demo.
      expect(await db.$count(gmailAccount)).toBe(0);
    } finally {
      await memory.close();
    }
  }, 30_000);
});

describe('per-visitor demo databases', () => {
  it('runs the app’s drizzle queries, subqueries and transactions through the lazy demo database', async () => {
    const id = newDemoVisitorId();
    const db = createDemoDb(() => getDemoClient(id));
    const now = new Date('2026-12-17T10:30:00Z');
    expect((await getJob(db, 'demo-applied-today'))!.job.status).toBe('applied');
    const { setStatus } = await import('@/lib/jobs');
    await setStatus(db, 'demo-applied-today', 'interviewing');
    expect((await getJob(db, 'demo-applied-today'))!.job.status).toBe('interviewing');
    expect((await analytics(db, defaultRange(now))).sent).toBeGreaterThan(0);
  }, 30_000);

  it('keeps one visitor’s writes away from another, and evicts by LRU and idle time', async () => {
    const first = newDemoVisitorId();
    const second = newDemoVisitorId();
    const third = newDemoVisitorId();
    const t0 = 1_800_000_000_000;
    vi.stubEnv('JOBFILL_DEMO_VISITORS', '2');

    const a = await getDemoDb(first, t0);
    await dbWrite(a);
    expect((await getJob(a, 'demo-applied-today'))!.job.status).toBe('interviewing');
    expect((await getJob(await getDemoDb(second, t0 + 10), 'demo-applied-today'))!.job.status).toBe('applied');
    expect(demoStoreStats().visitors).toBe(2);

    // A third visitor pushes out the least recently used one (first).
    await getDemoDb(third, t0 + 20);
    expect(demoStoreStats().visitors).toBe(2);
    expect((await getJob(await getDemoDb(first, t0 + 30), 'demo-applied-today'))!.job.status).toBe('applied');

    // Idle for more than 30 minutes drops that visitor's database, so the next visit starts fresh again.
    const b = await getDemoDb(second, t0 + 40);
    await dbWrite(b);
    expect((await getJob(b, 'demo-applied-today'))!.job.status).toBe('interviewing');
    const later = await getDemoDb(first, t0 + 40 + 31 * 60_000);
    expect((await getJob(later, 'demo-applied-today'))!.job.status).toBe('applied');
  }, 30_000);
});

async function dbWrite(db: Awaited<ReturnType<typeof getDemoDb>>) {
  const { setStatus } = await import('@/lib/jobs');
  await setStatus(db, 'demo-applied-today', 'interviewing');
}

function routeFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return routeFiles(path);
    return entry.name === 'route.ts' || entry.name === 'route.tsx' ? [path] : [];
  });
}

describe('the API route list in demo mode', () => {
  const routes = routeFiles(join(web, 'app', 'api'))
    .map((path) => relative(join(web, 'app'), path).split(sep).join('/').replace(/\/route\.tsx?$/, ''))
    .sort();

  it('has a demo decision for every route, and each disabled route uses its guard', () => {
    expect(routes).toEqual(Object.keys(DEMO_API_ROUTES).sort());
    for (const route of routes) {
      const source = readFileSync(join(web, 'app', `${route}/route.ts`), 'utf8');
      const decision = DEMO_API_ROUTES[route as keyof typeof DEMO_API_ROUTES];
      if (decision === 'blocked') expect(source, route).toMatch(/demoBlockedResponse/);
      if (decision === 'quiet') expect(source, route).toMatch(/demoEventsOffResponse/);
    }
  });

  it('answers every outward integration with 404 or a quiet 204, without any network call', async () => {
    vi.stubEnv('JOBFILL_DEMO', '1');
    vi.stubEnv('DATABASE_URL', '');
    vi.resetModules();
    const fetched = vi.fn();
    vi.stubGlobal('fetch', fetched);

    const blocked: [string, (request: Request) => Promise<Response>, Request?][] = [];
    const post = (url: string) => new Request(url, { method: 'POST' });
    const { GET: auth } = await import('@/app/api/auth/[...all]/route');
    blocked.push(['auth', auth]);
    const { GET: calendar } = await import('@/app/api/calendar/[token]/route');
    blocked.push(['calendar', (request) => calendar(request, { params: Promise.resolve({ token: 'x'.repeat(43) + '.ics' }) })]);
    const { GET: gmailCallback } = await import('@/app/api/gmail/callback/route');
    blocked.push(['gmail callback', gmailCallback]);
    const { GET: gmailConnect } = await import('@/app/api/gmail/connect/route');
    blocked.push(['gmail connect', gmailConnect]);
    const { POST: importRoute } = await import('@/app/api/import/route');
    blocked.push(['import', importRoute, post('https://example.com/api/import')]);
    const mcp = await import('@/app/api/mcp/route');
    blocked.push(['mcp get', mcp.GET], ['mcp post', mcp.POST, post('https://example.com/api/mcp')], ['mcp delete', mcp.DELETE, new Request('https://example.com/api/mcp', { method: 'DELETE' })]);
    const { GET: notifications } = await import('@/app/api/notifications/route');
    blocked.push(['notifications', notifications]);
    const { POST: pair } = await import('@/app/api/pair/route');
    blocked.push(['pair', pair, post('https://example.com/api/pair')]);
    const { GET: syncGet, POST: syncPost } = await import('@/app/api/sync/route');
    blocked.push(['sync get', syncGet], ['sync post', syncPost, post('https://example.com/api/sync')]);

    for (const [name, handler, request] of blocked) {
      const response = await handler(request ?? new Request('https://example.com/api/route'));
      expect(response.status, name).toBe(404);
      expect(response.headers.get('cache-control'), name).toBe('no-store');
      expect(await response.json(), name).toEqual({ error: DEMO_OFF_MESSAGE });
    }

    const { GET: events } = await import('@/app/api/events/route');
    expect((await events(new Request('https://example.com/api/events'))).status).toBe(204);
    const { GET: health } = await import('@/app/api/health/route');
    expect((await health()).status).toBe(204);
    expect(fetched).not.toHaveBeenCalled();
  }, 30_000);
});
