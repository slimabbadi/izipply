import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { pendingProposalCount, pendingProposals, proposeAddJob, proposeDeleteJob } from '@/lib/mcp/proposals';
import { addJob } from '@/lib/jobs';
import { createDeviceToken, lastBrowserSync, listDeviceTokens, revokeDeviceToken, verifyDeviceToken } from '@/lib/device-tokens';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db } = dataSuite();

describe('agent suggestions', () => {
  it('counts the queue in SQL, lists it in one query with the job’s status and applied date', async () => {
    const appliedAt = new Date('2026-11-12T10:00:00Z');
    const id = (await addJob(db, { ...blank, company: 'Acme', appliedAt }, 'applied')).id;
    const [{ revision }] = await db.select({ revision: schema.jobs.revision }).from(schema.jobs);
    await proposeDeleteJob(db, id, revision, { tokenName: 'Laptop' });
    queries.length = 0;

    expect(await pendingProposalCount(db)).toBe(1);
    expect(queries).toEqual([expect.stringMatching(/^select count\(\*\)/i)]);
    queries.length = 0;
    expect(await pendingProposals(db)).toMatchObject([{
      kind: 'delete', jobId: id, company: 'Acme', status: 'applied', appliedAt,
    }]);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/"jobs"\."status", "jobs"\."applied_at"/);
    expect(queries[0]).not.toMatch(/"jobs"\."(notes|url|posting_text|company_meta|requirements|tasks)"/);
  });

  it('carries an addition’s own status and applied date for its card', async () => {
    const appliedAt = new Date('2026-11-12T10:00:00Z');
    expect(await proposeAddJob(
      db,
      { ...blank, company: 'Newco', title: 'Engineer', appliedAt },
      'applied',
      { tokenName: 'Laptop' },
    )).toMatchObject({ ok: true });
    expect(await pendingProposals(db)).toMatchObject([{
      kind: 'add', jobId: null, company: 'Newco', title: 'Engineer', status: 'applied', appliedAt,
    }]);
  });
});

describe('browser connection', () => {
  it('writes lastUsedAt on first use, then skips the UPDATE within five minutes and writes again after', async () => {
    const token = await createDeviceToken(db, 'Throttled laptop');
    const start = new Date('2026-12-20T10:00:00Z');
    const [stored] = await db.select().from(schema.deviceTokens);
    expect(stored!.lastUsedAt).toBeNull();

    // First use is always written at once, so lastBrowserSync sees it right away.
    queries.length = 0;
    expect(await verifyDeviceToken(db, token, 'sync', start)).toMatchObject({ name: 'Throttled laptop' });
    expect(queries.filter((query) => /^update /i.test(query))).toHaveLength(1);
    expect((await db.select().from(schema.deviceTokens))[0]!.lastUsedAt).toEqual(start);
    expect(await lastBrowserSync(db)).toEqual(start);

    queries.length = 0;
    expect(await verifyDeviceToken(db, token, 'sync', new Date(start.getTime() + 4 * 60_000))).toMatchObject({ name: 'Throttled laptop' });
    expect(queries.filter((query) => /^update /i.test(query))).toEqual([]);
    expect(queries.every((query) => /^select /i.test(query))).toBe(true);
    expect((await db.select().from(schema.deviceTokens))[0]!.lastUsedAt).toEqual(start);

    const later = new Date(start.getTime() + 5 * 60_000);
    queries.length = 0;
    expect(await verifyDeviceToken(db, token, 'sync', later)).toMatchObject({ name: 'Throttled laptop' });
    expect(queries.filter((query) => /^update /i.test(query))).toHaveLength(1);
    expect((await db.select().from(schema.deviceTokens))[0]!.lastUsedAt).toEqual(later);
  });

  it('never marks an unknown or wrong-scope token as used', async () => {
    const token = await createDeviceToken(db, 'Scoped laptop');
    const now = new Date('2026-12-20T10:00:00Z');
    expect(await verifyDeviceToken(db, token, 'mcp', now)).toBeUndefined();
    expect(await verifyDeviceToken(db, 'A'.repeat(43), 'sync', now)).toBeUndefined();
    expect((await db.select().from(schema.deviceTokens))[0]!.lastUsedAt).toBeNull();
  });

  it('reads the newest sync-token use in one aggregate query', async () => {
    expect(await lastBrowserSync(db)).toBeNull();

    const laptop = await createDeviceToken(db, 'Laptop');
    const work = await createDeviceToken(db, 'Work');
    await createDeviceToken(db, 'Agent', 'mcp');
    // A token that was made but never used is not a connected browser.
    expect(await lastBrowserSync(db)).toBeNull();

    await verifyDeviceToken(db, laptop, 'sync');
    const first = await lastBrowserSync(db);
    expect(first).toBeInstanceOf(Date);
    await verifyDeviceToken(db, work, 'sync');
    expect((await lastBrowserSync(db))!.getTime()).toBeGreaterThanOrEqual(first!.getTime());

    // An MCP client is not a browser, however recently it was used.
    await db.update(schema.deviceTokens).set({ lastUsedAt: new Date('2030-01-01T00:00:00Z') }).where(eq(schema.deviceTokens.name, 'Agent'));
    expect((await lastBrowserSync(db))!.getFullYear()).toBeLessThan(2030);

    queries.length = 0;
    await lastBrowserSync(db);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^select max\("last_used_at"\) from "device_tokens" where "device_tokens"\."scope" = \$1$/);
  });

  it('stops counting a browser once its sync token is revoked', async () => {
    const token = await createDeviceToken(db, 'Laptop');
    await verifyDeviceToken(db, token, 'sync');
    const [device] = await listDeviceTokens(db);
    expect(await lastBrowserSync(db)).toBeInstanceOf(Date);

    await revokeDeviceToken(db, device.id);
    expect(await lastBrowserSync(db)).toBeNull();
  });
});
