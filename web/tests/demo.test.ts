import { EventEmitter } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inviteDisagrees, suggestedStatus } from '@shared/email-status';
import { RootDocument } from '@/app/root-document';
import { DEMO_COUNTER_SCRIPT } from '@/lib/demo/counter';
import { analytics, defaultRange } from '@/lib/analytics';
import { dueActivities, listJobActivities } from '@/lib/activities';
import { dayOf, dayPlus } from '@/lib/dates';
import { foundApplications, ignoredApplications, pendingEmails } from '@/lib/emails';
import { effortRows } from '@/lib/efforts';
import { calendarItems } from '@/lib/calendar';
import { readAccent } from '@/lib/accent-store';
import { getJob, listJobCards } from '@/lib/jobs';
import { DemoPool, type DemoPoolOptions } from '@/lib/demo/pool';
import {
  DEFAULT_MAX_VISITORS, DEMO_IDLE_MS, DemoStore, assertDemoDatabaseSafe, demoMaxVisitors,
  demoVisitorSchemaName, isDemoSchemaName, loadDemoMigrations, renderDemoSchemaSql,
} from '@/lib/demo/store';
import {
  DEMO_OWNER, assertDemoBootConfig, assertDemoRuntimeConfig, demoDatabaseUrl, isDemoMode,
} from '@/lib/demo/mode';
import { DEMO_API_ROUTES, DEMO_OFF_MESSAGE } from '@/lib/demo/routes';
import { seedDemoDb } from '@/lib/demo/seed';
import { newDemoVisitorId, signedDemoVisitorCookie, verifyDemoVisitorCookie } from '@/lib/demo/visitor-cookie';
import { invitationViewsForMessages } from '@/lib/invitations';
import { availableJudges, byWords } from '@/lib/judge';
import { pendingProposals } from '@/lib/mcp/proposals';
import { readJobReference } from '@/lib/references';
import { listPrepNotes } from '@/lib/prep';
import { listTrash, trashCount } from '@/lib/purge-jobs';
import type { Db } from '@/lib/db';
import { appSettings, gmailAccount } from '@/lib/db/schema';
import { freshDb } from './pglite';
import { demoTestMemory, schemaSnapshot } from './fixtures/demo-pglite';
import { expectStatusTimelineInvariant } from './fixtures/timeline';

const web = join(import.meta.dirname, '..');

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => new Map()),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.resetModules();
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

  it('reads no DEMO_* variable when demo mode is off, and needs a direct, valid URL when it is on', () => {
    expect(DEFAULT_MAX_VISITORS).toBe(200);
    expect(demoMaxVisitors({})).toBe(200);
    expect(demoMaxVisitors({ JOBFILL_DEMO_VISITORS: '3' })).toBe(3);
    expect(demoMaxVisitors({ JOBFILL_DEMO_VISITORS: 'nope' })).toBe(200);

    const untouched = new Proxy<Record<string, string | undefined>>({}, {
      get(_target, property) {
        if (typeof property === 'string' && property.startsWith('DEMO_')) throw new Error(`read ${property}`);
        return undefined;
      },
    });
    expect(() => assertDemoBootConfig(untouched)).not.toThrow();
    expect(() => assertDemoRuntimeConfig(untouched)).not.toThrow();
    expect(() => demoDatabaseUrl(untouched)).toThrow(/demo mode is off/);

    expect(() => assertDemoRuntimeConfig({ JOBFILL_DEMO: '1' })).toThrow(/DEMO_DATABASE_URL/);
    expect(() => assertDemoRuntimeConfig({ JOBFILL_DEMO: '1', DEMO_DATABASE_URL: '[SENSITIVE]' })).toThrow(/valid URL/);
    expect(() => assertDemoRuntimeConfig({
      JOBFILL_DEMO: '1',
      DEMO_DATABASE_URL: 'postgres://user:pass@ep-demo-pooler.eu-central-1.aws.neon.tech/neondb',
    })).toThrow(/-pooler|PgBouncer/);
    expect(demoDatabaseUrl({
      JOBFILL_DEMO: '1',
      DEMO_DATABASE_URL: 'postgres://user:pass@ep-demo-pooler.eu-central-1.aws.neon.tech/neondb',
      DEMO_DATABASE_URL_UNPOOLED: 'postgres://user:pass@ep-demo.eu-central-1.aws.neon.tech/neondb',
    })).toBe('postgres://user:pass@ep-demo.eu-central-1.aws.neon.tech/neondb');
    expect(demoDatabaseUrl({
      JOBFILL_DEMO: '1',
      DEMO_DATABASE_URL: 'postgres://user:pass@ep-demo.eu-central-1.aws.neon.tech/neondb',
    })).toBe('postgres://user:pass@ep-demo.eu-central-1.aws.neon.tech/neondb');
  });

  it('checks only the environment at server start, so a function without migration files or a database still starts', async () => {
    vi.stubEnv('JOBFILL_DEMO', '1');
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('JOBFILL_DRIZZLE_DIR', '/nowhere');
    vi.stubEnv('DEMO_DATABASE_URL_UNPOOLED', 'postgres://user:pass@127.0.0.1:1/demo');
    const { register } = await import('@/instrumentation');
    await expect(register()).resolves.toBeUndefined();
    vi.stubEnv('DEMO_DATABASE_URL_UNPOOLED', '');
    vi.stubEnv('DEMO_DATABASE_URL', '');
    await expect(register()).rejects.toThrow(/DEMO_DATABASE_URL/);
  });

  it('disallows every crawler in robots.txt only in demo mode', async () => {
    vi.stubEnv('JOBFILL_DEMO', '1');
    const demo = await import('@/app/robots');
    expect(demo.default()).toEqual({ rules: { userAgent: '*', disallow: '/' } });
    vi.unstubAllEnvs();
    vi.resetModules();
    const real = await import('@/app/robots');
    expect(real.default().rules).toEqual(expect.objectContaining({ userAgent: '*', allow: '/' }));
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
    expect(inDemo).toContain('Some emails are in German: izipply reads German and English.');
    expect(inDemo).toContain('href="https://izipply.com"');
    expect(inDemo).toContain('data-allow-external');
    vi.unstubAllEnvs();
    const real = renderToStaticMarkup(createElement(RootDocument, { lang: 'en', children: 'page' }));
    expect(real).not.toContain('Demo with example data. Changes reset.');
    expect(real).not.toContain('https://izipply.com');
  });

  it('puts the visit counter and its notice in the demo only, never in a real install', () => {
    vi.stubEnv('JOBFILL_DEMO', '1');
    const inDemo = renderToStaticMarkup(createElement(RootDocument, { lang: 'en', children: 'page' }));
    expect(inDemo).toContain('https://stats.slim-abbadi.com/v.js');
    expect(inDemo).toContain('Visits are counted without cookies.');
    vi.unstubAllEnvs();
    const real = renderToStaticMarkup(createElement(RootDocument, { lang: 'en', children: 'page' }));
    expect(real).not.toContain('stats.slim-abbadi.com');
    expect(real).not.toContain('Visits are counted');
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

describe('the demo visit counter', () => {
  const stats = 'https://stats.slim-abbadi.com/e';

  function load(hostname: string) {
    const sent: { url: string; body: string }[] = [];
    const added: { src?: string; dataset: Record<string, string> }[] = [];
    const navigator = { sendBeacon: (url: string, body: string) => sent.push({ url, body }) > 0 };
    const document = { createElement: () => ({ dataset: {} }), head: { appendChild: (node: (typeof added)[number]) => added.push(node) } };
    new Function('location', 'navigator', 'document', DEMO_COUNTER_SCRIPT)({ hostname }, navigator, document);
    const report = (said: { event: string; page: string; target?: string }) => {
      sent.length = 0;
      navigator.sendBeacon(stats, JSON.stringify(said));
      return sent[0] && JSON.parse(sent[0].body);
    };
    return { added, report };
  }

  it('loads only at the address of the hosted demo', () => {
    expect(load('demo.izipply.com').added).toMatchObject([
      { src: 'https://stats.slim-abbadi.com/v.js', dataset: { site: 'izipply-demo' } },
    ]);
    for (const host of ['localhost', 'jobs.example.com', 'izipply.com', 'demo.izipply.com.example.com']) {
      expect(load(host).added, host).toEqual([]);
    }
  });

  it('counts every page of the app and the site', () => {
    const { report } = load('demo.izipply.com');
    const routes = readdirSync(join(web, 'app'), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith(`${sep}page.tsx`) || file === 'page.tsx')
      .map((file) => `/${file.split(sep).slice(0, -1).filter((part) => !part.startsWith('(')).join('/')}`)
      // Not for visitors: a redirect into the app, an integration that is off in the demo, a development page and the dynamic legal slug.
      .filter((route) => !['/sign-in', '/desk', '/settings/prolife', '/[locale]/diagrams', '/[locale]/[legal]'].includes(route))
      .flatMap((route) => route.startsWith('/[locale]') ? [route.replace('[locale]', 'en'), route.replace('[locale]', 'de')] : [route]);
    for (const route of [...routes, '/en/privacy', '/en/imprint', '/de/datenschutz', '/de/impressum']) {
      expect(report({ event: 'page', page: route.replace('[id]', 'demo-applied-today') })?.page, route).toBe(route);
    }
  });

  it('never sends what a visitor typed into an address', () => {
    const { report } = load('demo.izipply.com');
    expect(report({ event: 'page', page: '/jobs/jane-doe@example.org' }).page).toBe('/jobs/[id]');
    expect(report({ event: 'page', page: '/settings#jane-doe' }).page).toBe('/settings');
    expect(report({ event: 'page', page: '/jane-doe' })).toBeUndefined();
    expect(report({ event: 'page', page: '/jobs/x/jane-doe' })).toBeUndefined();
  });

  it('reports clicks on our own links only, not on a posting link a visitor entered', () => {
    const { report } = load('demo.izipply.com');
    const click = (target: string) => report({ event: 'link', page: '/board', target });
    expect(click('izipply.com/').target).toBe('izipply.com/');
    expect(click('github.com/slimabbadi/izipply').target).toBe('github.com/slimabbadi/izipply');
    expect(click('careers.example.org/jane-doe')).toBeUndefined();
    expect(click('github.com/jane-doe')).toBeUndefined();
    expect(click('jane-doe.izipply.com/')).toBeUndefined();
  });
});

describe('the demo seed', () => {
  it('covers every Board status and every Home section with dates relative to now', async () => {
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

      expect(await pendingEmails(db)).toHaveLength(3);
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

  it('has one email that disagrees with its own invite, so Home asks instead of suggesting a status', async () => {
    const { db, memory } = freshDb();
    try {
      const now = new Date('2026-12-17T10:30:00Z');
      await seedDemoDb(db, now);
      const pending = await pendingEmails(db);
      const disagreeing = pending.filter(inviteDisagrees);
      expect(disagreeing.map((email) => email.id)).toEqual(['demo-email-pending-conflict']);
      const [email] = disagreeing;
      expect(suggestedStatus(email!)).toBeNull();
      // The demo sorts with word matching, so the row holds what word matching says about its text.
      expect(await byWords({ from: email!.from, subject: email!.subject, text: email!.excerpt, job: '' })).toMatchObject({ kind: email!.kind, phrase: email!.phrase });
      // Both invites can be added, and each one is still ahead.
      const offers = await invitationViewsForMessages(db, pending.map(({ id }) => id), now);
      expect(Object.fromEntries([...offers].map(([id, views]) => [id, views.map(({ kind, day }) => ({ kind, day }))]))).toEqual({
        'demo-email-pending-interview': [{ kind: 'add', day: '2026-12-19' }],
        'demo-email-pending-conflict': [{ kind: 'add', day: '2026-12-24' }],
      });
      expect(pending.filter(({ invited }) => invited).map(({ id }) => id).sort()).toEqual([...offers.keys()].sort());
    } finally {
      await memory.close();
    }
  }, 30_000);
});

const T0 = 1_800_000_000_000;

function seedOneSetting(accent: 'teal' | 'yellow' | 'rose' = 'teal') {
  return async (db: Db, now: Date) => {
    await db.insert(appSettings).values({ id: 'app', accent, accentUpdatedAt: now }).onConflictDoUpdate({
      target: appSettings.id,
      set: { accent, accentUpdatedAt: now },
    });
  };
}

async function schemaNames(memory: Awaited<ReturnType<typeof demoTestMemory>>['memory']) {
  const result = await memory.query<{ nspname: string }>(
    "SELECT nspname FROM pg_namespace WHERE nspname LIKE 'demo_v_%' ORDER BY nspname",
  );
  return result.rows.map((row) => row.nspname);
}

async function registryRows(memory: Awaited<ReturnType<typeof demoTestMemory>>['memory']) {
  const result = await memory.query<{ schema: string; version: string; hits: number }>(
    'SELECT "schema", version, hits FROM demo_meta.visitors ORDER BY "schema"',
  );
  return result.rows;
}

function testMigrations() {
  return loadDemoMigrations();
}

describe('the demo connection pool', () => {
  type Reply = { rows: unknown[] };
  /** A pg client whose sessions answer, or fail the way a closed or refused session does. */
  function fakeClients(options: { refuse?: number } = {}) {
    const state = { opened: 0, refused: 0, log: [] as string[], live: new Set<EventEmitter>() };
    class FakeClient extends EventEmitter {
      dead = false;
      // pg-pool keeps a released client only while these say it is usable.
      _queryable = true;
      _ending = false;
      connect(callback: (error?: Error) => void) {
        if (state.refused < (options.refuse ?? 0)) {
          state.refused += 1;
          setImmediate(callback, Object.assign(new Error("Couldn't connect to compute node"), { code: 'XX000' }));
          return;
        }
        state.opened += 1;
        state.live.add(this);
        setImmediate(callback);
      }
      async query(text: string): Promise<Reply> {
        if (this.dead) throw new Error('Connection terminated unexpectedly');
        state.log.push(text);
        if (text.includes('current_schema()')) return { rows: [{ schema: demoVisitorSchemaName('visitor-pool-0123456789') }] };
        return { rows: [] };
      }
      end(callback?: () => void) { state.live.delete(this); callback?.(); return Promise.resolve(); }
      ref() {}
      unref() {}
    }
    const killAll = () => { for (const client of state.live) (client as FakeClient).dead = true; };
    return { state, killAll, Client: FakeClient as unknown as NonNullable<DemoPoolOptions['Client']> };
  }
  function poolWith(Client: NonNullable<DemoPoolOptions['Client']>) {
    vi.stubEnv('JOBFILL_DEMO', '1');
    vi.stubEnv('DEMO_DATABASE_URL_UNPOOLED', 'postgres://user:pass@127.0.0.1:1/demo');
    const store = {
      version: 'v',
      ensureVisitor: async (_db: unknown, id: string) => ({ schema: demoVisitorSchemaName(id), created: false }),
    } as unknown as DemoStore;
    return new DemoPool({ Client, store, resolveVisitor: async () => 'visitor-pool-0123456789' });
  }

  it('makes Postgres close idle sessions, since a frozen instance never runs the pool’s own timer', async () => {
    const { Client, state } = fakeClients();
    const pool = poolWith(Client);
    (await pool.connect()).release();
    const setups = state.log.filter((text) => text.startsWith('SET'));
    expect(setups.length).toBeGreaterThan(0);
    expect(setups.every((text) => text.includes("idle_session_timeout = '10s'"))).toBe(true);
    expect(setups.at(-1)).toContain(`SET search_path TO "${demoVisitorSchemaName('visitor-pool-0123456789')}"`);
    await pool.end();
  });

  it('opens a new session when every pooled one was closed while the instance was frozen', async () => {
    const { Client, state, killAll } = fakeClients();
    const pool = poolWith(Client);
    const held = await Promise.all([pool.connect(), pool.connect(), pool.connect()]);
    for (const client of held) client.release();
    const before = state.opened;
    expect(before).toBe(3);
    killAll();
    const client = await pool.connect();
    expect(state.opened).toBe(before + 1);
    client.release();
    await pool.end();
  });

  it('waits and tries again while the database refuses sessions, then gives up', async () => {
    const brief = fakeClients({ refuse: 2 });
    const pool = poolWith(brief.Client);
    (await pool.connect()).release();
    expect(brief.state.refused).toBe(2);
    await pool.end();

    const down = fakeClients({ refuse: 100 });
    const failing = poolWith(down.Client);
    await expect(failing.connect()).rejects.toThrow(/compute node/);
    expect(down.state.refused).toBe(4);
    await failing.end();
  });
});

describe('the per-visitor demo Postgres store', () => {
  it('rewrites the migrations to one schema with no public reference and builds the same schema', async () => {
    const migrations = testMigrations();
    const schemaName = demoVisitorSchemaName('visitor-schema-check');
    expect(schemaName).toMatch(/^demo_v_[0-9a-f]{32}$/);
    expect(isDemoSchemaName(schemaName)).toBe(true);
    expect(isDemoSchemaName('public')).toBe(false);
    expect(isDemoSchemaName('demo_v_0123')).toBe(false);
    expect(isDemoSchemaName('demo_v_' + 'g'.repeat(32))).toBe(false);

    const rewritten = renderDemoSchemaSql(migrations, schemaName);
    expect(rewritten).not.toMatch(/public/i);
    expect(rewritten).toContain(`"${schemaName}"."jobs"`);
    expect(() => renderDemoSchemaSql(migrations, 'public')).toThrow(/demo_v_/);
    expect(() => renderDemoSchemaSql(migrations, 'demo_v_"injection')).toThrow(/demo_v_/);

    const visitor = await demoTestMemory();
    const baseline = freshDb();
    try {
      const store = new DemoStore({ migrations, seed: async () => {}, maxVisitors: 10 });
      await store.ensureVisitor(visitor.db, 'visitor-schema-check', T0);
      const got = await schemaSnapshot(visitor.memory, schemaName);
      const normal = await schemaSnapshot(baseline.memory, 'public');
      expect(got).toEqual(normal);
      expect(got.tables).toContain('jobs');
      expect(got.triggers.map((trigger) => trigger.name)).toContain('jobfill_revise_job');
      expect(got.constraints.some((constraint) => constraint.name === 'jobs_no_response_applied')).toBe(true);
    } finally {
      await visitor.memory.close();
      await baseline.memory.close();
    }
  }, 30_000);

  it('keeps visitors apart, hashes the visitor id, and counts requests after the cache expires', async () => {
    const migrations = testMigrations();
    const { memory, db } = await demoTestMemory();
    try {
      const store = new DemoStore({ migrations, seed: seedOneSetting('teal'), maxVisitors: 10 });
      const idA = 'visitor-alpha-0123456789';
      const idB = 'visitor-beta-0123456789';
      const a = await store.ensureVisitor(db, idA, T0);
      const b = await store.ensureVisitor(db, idB, T0);
      expect(a.schema).not.toBe(b.schema);
      expect(a.schema).toMatch(/^demo_v_[0-9a-f]{32}$/);
      expect(a.schema).not.toContain(idA);
      expect(a.created).toBe(true);
      expect(b.created).toBe(true);

      await memory.query(`UPDATE "${a.schema}".app_settings SET accent = 'yellow' WHERE id = 'app'`);
      const valueA = await memory.query<{ accent: string }>(`SELECT accent FROM "${a.schema}".app_settings WHERE id = 'app'`);
      const valueB = await memory.query<{ accent: string }>(`SELECT accent FROM "${b.schema}".app_settings WHERE id = 'app'`);
      expect(valueA.rows[0]!.accent).toBe('yellow');
      expect(valueB.rows[0]!.accent).toBe('teal');

      const rows = await registryRows(memory);
      expect(rows.map((row) => row.schema).sort()).toEqual([a.schema, b.schema].sort());
      expect(rows.every((row) => row.hits === 1)).toBe(true);

      const again = await store.ensureVisitor(db, idA, T0 + 1_000);
      expect(again).toEqual({ schema: a.schema, created: false });
      expect((await registryRows(memory)).find((row) => row.schema === a.schema)!.hits).toBe(2);
    } finally {
      await memory.close();
    }
  }, 30_000);

  it('recreates a schema when the migration or seed version changes, and when a cached schema disappeared', async () => {
    const migrations = testMigrations();
    const { memory, db } = await demoTestMemory();
    try {
      const first = new DemoStore({ migrations, seed: seedOneSetting('teal'), maxVisitors: 10 });
      const id = 'visitor-version-0123456789';
      const before = await first.ensureVisitor(db, id, T0);
      await memory.query(`UPDATE "${before.schema}".app_settings SET accent = 'yellow' WHERE id = 'app'`);

      const next = new DemoStore({
        migrations: { ...migrations, version: 'different-version' },
        seed: seedOneSetting('rose'),
        maxVisitors: 10,
      });
      const changed = await next.ensureVisitor(db, id, T0 + 1_000);
      expect(changed).toEqual({ schema: before.schema, created: true });
      const accent = await memory.query<{ accent: string }>(`SELECT accent FROM "${before.schema}".app_settings WHERE id = 'app'`);
      expect(accent.rows[0]!.accent).toBe('rose');
      const row = (await registryRows(memory))[0]!;
      expect(row.version).toBe('different-version');
      expect(row.hits).toBe(1);

      await memory.exec(`DROP SCHEMA "${before.schema}" CASCADE`);
      const missing = await next.ensureVisitor(db, id, T0 + 2_000);
      expect(missing).toEqual({ schema: before.schema, created: true });
      const restored = await memory.query<{ accent: string }>(`SELECT accent FROM "${before.schema}".app_settings WHERE id = 'app'`);
      expect(restored.rows[0]!.accent).toBe('rose');
    } finally {
      await memory.close();
    }
  }, 30_000);

  it('drops idle schemas in a cleanup bounded to five, and only names in the registry that match the pattern', async () => {
    const migrations = testMigrations();
    const { memory, db } = await demoTestMemory();
    try {
      const store = new DemoStore({ migrations, seed: async () => {}, maxVisitors: 100 });
      const schemas: string[] = [];
      for (let index = 0; index < 7; index += 1) {
        const created = await store.ensureVisitor(db, `visitor-cleanup-${index}`, T0 + index * 1_000);
        schemas.push(created.schema);
      }
      const now = T0 + DEMO_IDLE_MS + 60_000;
      const dropped = await store.cleanupIdle(db, now);
      expect(dropped).toBe(5);
      const left = await schemaNames(memory);
      expect(left).toEqual(schemas.slice(5).sort());
      expect((await registryRows(memory)).map((row) => row.schema)).toEqual(schemas.slice(5).sort());

      // A matching schema that is not in the registry is left alone, and a registry row with an invalid name is never dropped.
      const orphan = demoVisitorSchemaName('visitor-orphan-0123456789');
      await memory.exec(`CREATE SCHEMA "${orphan}"`);
      const victim = 'not_a_demo_schema';
      await memory.exec(`CREATE SCHEMA ${victim}`);
      await memory.query(
        `INSERT INTO demo_meta.visitors ("schema", version, created_at, last_used_at, hits)
         VALUES ($1, 'v', $2, $3, 1)`,
        [victim, new Date(T0).toISOString(), new Date(T0).toISOString()],
      );
      const second = await store.cleanupIdle(db, now + DEMO_IDLE_MS);
      expect(second).toBe(2);
      const remaining = await schemaNames(memory);
      expect(remaining).toContain(orphan);
      const victimExists = await memory.query<{ name: string | null }>(
        "SELECT to_regnamespace('not_a_demo_schema')::text AS name",
      );
      expect(victimExists.rows[0]!.name).toBe('not_a_demo_schema');
      const registry = await registryRows(memory);
      expect(registry.map((row) => row.schema)).toContain(victim);
      expect(registry.map((row) => row.schema)).not.toContain(orphan);
    } finally {
      await memory.close();
    }
  }, 30_000);

  it('evicts crawlers first, then the oldest idle visitor, and fails clearly when nothing is evictable', async () => {
    const migrations = testMigrations();
    const { memory, db } = await demoTestMemory();
    try {
      const store = new DemoStore({ migrations, seed: async () => {}, maxVisitors: 2 });
      const oldActive = 'visitor-old-active-0123456789';
      const crawler = 'visitor-crawler-0123456789';
      const fresh = 'visitor-fresh-0123456789';
      const later = 'visitor-later-0123456789';
      const minute = 60_000;

      const active = await store.ensureVisitor(db, oldActive, T0);
      await store.ensureVisitor(db, oldActive, T0 + 15 * minute); // hits = 2
      const crawlerSchema = await store.ensureVisitor(db, crawler, T0 + 23 * minute);
      // At T0 + 30 min: oldActive has been idle 15 min (>10), crawler has hits=1 and has been idle 7 min (>6).
      const freshSchema = await store.ensureVisitor(db, fresh, T0 + 30 * minute);
      expect(freshSchema.created).toBe(true);
      expect(await schemaNames(memory)).not.toContain(crawlerSchema.schema);
      expect(await schemaNames(memory)).toContain(active.schema);
      expect(await schemaNames(memory)).toContain(freshSchema.schema);

      await store.ensureVisitor(db, fresh, T0 + 30 * minute + 1_000); // hits = 2, idle starts at 30 min
      await store.ensureVisitor(db, later, T0 + 46 * minute);
      // Both oldActive and fresh are idle over 10 min; oldActive is the older one.
      expect(await schemaNames(memory)).not.toContain(active.schema);
      expect(await schemaNames(memory)).toContain(freshSchema.schema);
      expect(await schemaNames(memory)).toContain(demoVisitorSchemaName(later));
      expect((await registryRows(memory)).length).toBe(2);
    } finally {
      await memory.close();
    }

    const tight = await demoTestMemory();
    try {
      const store = new DemoStore({ migrations, seed: async () => {}, maxVisitors: 1 });
      const first = await store.ensureVisitor(tight.db, 'visitor-one-0123456789', T0);
      await expect(store.ensureVisitor(tight.db, 'visitor-two-0123456789', T0 + 1_000))
        .rejects.toThrow(/limit of 1 visitors/);
      expect(await schemaNames(tight.memory)).toEqual([first.schema]);
      expect((await registryRows(tight.memory)).map((row) => row.schema)).toEqual([first.schema]);
    } finally {
      await tight.memory.close();
    }
  }, 30_000);

  it('leaves nothing behind when creation fails, and refuses a real install with public.jobs', async () => {
    const migrations = testMigrations();
    const broken = await demoTestMemory();
    try {
      const store = new DemoStore({
        migrations: { version: 'broken', statements: ['CREATE TABLE "ok" ("id" text);', 'CREATE TABLE broken ('] },
        seed: async () => {},
        maxVisitors: 10,
      });
      await expect(store.ensureVisitor(broken.db, 'visitor-failed-0123456789', T0)).rejects.toThrow();
      expect(await schemaNames(broken.memory)).toEqual([]);
      expect(await registryRows(broken.memory)).toEqual([]);
    } finally {
      await broken.memory.close();
    }

    const real = await demoTestMemory();
    try {
      await real.memory.exec('CREATE TABLE public.jobs (id text)');
      await expect(assertDemoDatabaseSafe(real.db)).rejects.toThrow(/public\.jobs/);
    } finally {
      await real.memory.close();
    }
    const empty = await demoTestMemory();
    try {
      await expect(assertDemoDatabaseSafe(empty.db)).resolves.toBeUndefined();
    } finally {
      await empty.memory.close();
    }
    expect(migrations.version).toMatch(/^[0-9a-f]{64}$/);
  }, 30_000);
});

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
    const { GET: desk } = await import('@/app/api/prolife/desk/[...path]/route');
    blocked.push(['prolife desk', (request) => desk(request, { params: Promise.resolve({ path: ['queue'] }) })]);
    const { GET: resume } = await import('@/app/api/prolife/resume/route');
    blocked.push(['prolife resume', resume]);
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
