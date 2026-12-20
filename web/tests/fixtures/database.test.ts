import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { testDatabase } from './database';
import * as schema from '@/lib/db/schema';

const now = new Date('2026-12-12T10:00:00Z');
const job = {
  id: 'fixture-job', company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '',
  status: 'applied' as const, notes: '', createdAt: now, updatedAt: now,
};

describe('testDatabase default isolation', () => {
  const db = testDatabase();

  it('leaves rows, a changed seed row, a sequence value and a schema object behind', async () => {
    await db.insert(schema.jobs).values(job);
    await db.update(schema.appSettings).set({ accent: 'rose', accentUpdatedAt: now });
    await db.execute(sql`create function public.fixture_default_probe() returns int language sql as 'select 1'`);
    expect(await db.$count(schema.jobs)).toBe(1);
  });

  it('truncates rows, restores migration seeds and restarts sequences without rebuilding the schema', async () => {
    expect(await db.$count(schema.jobs)).toBe(0);
    expect(await db.select({
      id: schema.appSettings.id,
      accent: schema.appSettings.accent,
      accentUpdatedAt: schema.appSettings.accentUpdatedAt,
    }).from(schema.appSettings)).toEqual([{ id: 'app', accent: null, accentUpdatedAt: null }]);
    const sequence = await db.$client.query<{ value: string }>("select nextval('job_sync_revision') as value");
    expect(Number(sequence.rows[0]!.value)).toBe(1);
    // If the default path rebuilt the schema, the function created in the first test would be gone.
    const probe = await db.$client.query("select 1 from pg_proc where proname = 'fixture_default_probe'");
    expect(probe.rows).toHaveLength(1);
  });

  it('keeps a schema mutation until the next test opts into rebuilding the schema', async () => {
    db.markSchemaMutating();
    await db.insert(schema.jobs).values(job);
    await db.execute(sql`create function public.fixture_next_probe() returns int language sql as 'select 1'`);
    expect(await db.$count(schema.jobs)).toBe(1);
  });

  it('rebuilds the schema after a test marked itself schema-mutating, and clears its rows', async () => {
    expect(await db.$count(schema.jobs)).toBe(0);
    const probe = await db.$client.query("select 1 from pg_proc where proname = 'fixture_next_probe'");
    expect(probe.rows).toHaveLength(0);
  });
});

describe('testDatabase rebuildSchema option', () => {
  const db = testDatabase(undefined, { rebuildSchema: true });

  it('leaves rows and a schema object behind', async () => {
    await db.insert(schema.jobs).values(job);
    await db.execute(sql`create function public.fixture_rebuild_probe() returns int language sql as 'select 1'`);
    expect(await db.$count(schema.jobs)).toBe(1);
  });

  it('drops rows and schema objects by rebuilding the schema', async () => {
    expect(await db.$count(schema.jobs)).toBe(0);
    const probe = await db.$client.query("select 1 from pg_proc where proname = 'fixture_rebuild_probe'");
    expect(probe.rows).toHaveLength(0);
  });
});
