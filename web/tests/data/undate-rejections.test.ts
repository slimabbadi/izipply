import { describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { dayMoment, dayOf } from '@/lib/dates';
import { addJob, deleteJob, getJob, setStatus } from '@/lib/jobs';
import { undateRejections } from '@/scripts/undate-rejections';
import { blank, dataSuite } from '../fixtures/data';

const { db } = dataSuite();

const APPLIED_AT = new Date('2026-11-01T09:00:00Z');
const BURST_AT = new Date('2026-12-11T21:51:00Z');
const NOW = new Date('2026-12-21T10:00:00Z');

async function appliedJob(company: string, appliedAt = APPLIED_AT): Promise<string> {
  return (await addJob(db, { ...blank, company, title: 'Developer', appliedAt }, 'applied')).id;
}

async function rejectedJob(company: string, at = BURST_AT): Promise<string> {
  const id = await appliedJob(company);
  await setStatus(db, id, 'rejected', at);
  return id;
}

async function acceptedRejection(jobId: string, receivedAt: Date, state: 'accepted' | 'pending' = 'accepted') {
  await db.insert(schema.emails).values({
    id: `mail-${jobId}`, jobId, from: 'HR <jobs@example.test>', subject: 'Private rejection subject',
    excerpt: 'Private excerpt', receivedAt, kind: 'rejected', phrase: '', state,
  });
}

const eventOf = async (jobId: string, status: string) =>
  (await getJob(db, jobId))!.events.find((event) => event.status === status)!;

describe('undating burst rejections', () => {
  it('dry-runs without writing, retimes accepted rejection emails, marks the rest undated, and changes nothing on a second run', async () => {
    const retime = await rejectedJob('Email Day Co');
    await acceptedRejection(retime, new Date('2026-12-01T08:00:00Z'));

    const check = await rejectedJob('Too Early Co');
    await acceptedRejection(check, new Date('2026-10-15T08:00:00Z'));

    const pending = await rejectedJob('Pending Mail Co');
    await acceptedRejection(pending, new Date('2026-12-05T08:00:00Z'), 'pending');

    const plain = Array.from({ length: 17 }, (_, index) => `Plain Co ${index}`);
    const plainIds: string[] = [];
    for (const company of plain) plainIds.push(await rejectedJob(company));

    // Burst neighbours that are not candidates: a deleted job and one whose newest status moved on.
    const deleted = await rejectedJob('Deleted Co');
    await deleteJob(db, deleted);
    const withdrawn = await rejectedJob('Withdrawn Co');
    await setStatus(db, withdrawn, 'withdrawn', new Date('2026-12-12T09:00:00Z'));

    const checkBefore = await db.select({ revision: schema.jobs.revision, updatedAt: schema.jobs.updatedAt })
      .from(schema.jobs).where(eq(schema.jobs.id, check));
    const plainBefore = await db.select({ revision: schema.jobs.revision })
      .from(schema.jobs).where(eq(schema.jobs.id, plainIds[0]!));

    const dry = await undateRejections(db, { now: NOW });
    expect(dry).toMatchObject({ dryRun: true, scanned: 20, planned: 19, changed: 0 });
    expect(dry.retimed).toEqual({ count: 1, jobIds: [retime] });
    expect(dry.undated.count).toBe(18);
    expect(dry.undated.jobIds).toEqual(expect.arrayContaining([pending, ...plainIds]));
    expect(dry.undated.jobIds).not.toContain(retime);
    expect(dry.undated.jobIds).not.toContain(check);
    expect(dry.undated.jobIds).not.toContain(deleted);
    expect(dry.undated.jobIds).not.toContain(withdrawn);
    expect(dry.check).toEqual({ count: 1, jobIds: [check] });
    expect(JSON.stringify(dry)).not.toMatch(/Private|Company? Co|subject/);
    // Nothing changed in the dry run.
    expect(await eventOf(retime, 'rejected')).toMatchObject({ at: BURST_AT, undated: false });
    expect(await eventOf(plainIds[0]!, 'rejected')).toMatchObject({ at: BURST_AT, undated: false });
    expect(await db.select().from(schema.supersededStatusEvents)).toEqual([]);

    const applied = await undateRejections(db, { apply: true, batchSize: 5, now: NOW });
    expect(applied).toMatchObject({ dryRun: false, scanned: 20, planned: 19, changed: 19 });
    expect(applied.retimed).toEqual({ count: 1, jobIds: [retime] });
    expect(applied.undated.count).toBe(18);
    expect(applied.check).toEqual({ count: 1, jobIds: [check] });

    const retimedEvent = await eventOf(retime, 'rejected');
    expect(retimedEvent.undated).toBe(false);
    expect(dayOf(retimedEvent.at)).toBe('2026-12-01');
    expect(retimedEvent.at).toEqual(dayMoment('2026-12-01', NOW));
    expect((await getJob(db, retime))!.job.status).toBe('rejected');
    expect(await db.select().from(schema.supersededStatusEvents)).toContainEqual(
      expect.objectContaining({ jobId: retime, status: 'rejected', at: BURST_AT, reason: 'corrected' }),
    );

    for (const id of [pending, ...plainIds]) {
      const event = await eventOf(id, 'rejected');
      expect(event).toMatchObject({ at: BURST_AT, undated: true });
      expect((await getJob(db, id))!.job.status).toBe('rejected');
    }
    const plainAfter = await db.select({ revision: schema.jobs.revision })
      .from(schema.jobs).where(eq(schema.jobs.id, plainIds[0]!));
    expect(Number(plainAfter[0]!.revision)).toBeGreaterThan(Number(plainBefore[0]!.revision));

    // Refused placement is left dated and untouched, as are non-candidates.
    expect(await eventOf(check, 'rejected')).toMatchObject({ at: BURST_AT, undated: false });
    const checkAfter = await db.select({ revision: schema.jobs.revision, updatedAt: schema.jobs.updatedAt })
      .from(schema.jobs).where(eq(schema.jobs.id, check));
    expect(checkAfter).toEqual(checkBefore);
    const deletedEvent = await db.select({ at: schema.statusEvents.at, undated: schema.statusEvents.undated })
      .from(schema.statusEvents)
      .where(and(eq(schema.statusEvents.jobId, deleted), eq(schema.statusEvents.status, 'rejected')));
    expect(deletedEvent).toEqual([{ at: BURST_AT, undated: false }]);
    expect(await eventOf(withdrawn, 'rejected')).toMatchObject({ at: BURST_AT, undated: false });
    expect(await eventOf(withdrawn, 'withdrawn')).toMatchObject({ undated: false });
    expect(await db.$count(schema.statusEvents, eq(schema.statusEvents.jobId, retime))).toBe(2);

    const again = await undateRejections(db, { apply: true, batchSize: 5, now: NOW });
    expect(again).toMatchObject({ dryRun: false, scanned: 1, planned: 0, changed: 0 });
    expect(again.retimed).toEqual({ count: 0, jobIds: [] });
    expect(again.undated).toEqual({ count: 0, jobIds: [] });
    expect(again.check).toEqual({ count: 1, jobIds: [check] });
    expect(await eventOf(plainIds[0]!, 'rejected')).toMatchObject({ at: BURST_AT, undated: true });
  });

  it('treats twenty rejections across a five-minute boundary as one burst', async () => {
    const start = new Date('2026-12-11T12:00:00Z');
    const end = new Date('2026-12-11T12:04:59Z');
    const ids = [
      ...Array.from({ length: 10 }, (_, index) => index),
    ];
    for (const index of ids) await rejectedJob(`Early ${index}`, start);
    for (let index = 0; index < 10; index++) await rejectedJob(`Late ${index}`, end);
    // One more outside the same window is not in the burst and stays dated.
    const outside = await rejectedJob('Outside Co', new Date('2026-12-11T12:05:30Z'));

    const dry = await undateRejections(db, { now: NOW });
    expect(dry).toMatchObject({ dryRun: true, scanned: 20, planned: 20, changed: 0 });
    expect(dry.undated.count).toBe(20);
    expect(dry.undated.jobIds).not.toContain(outside);
  });

  it('does not treat nineteen rejections in five minutes as a burst', async () => {
    const start = new Date('2026-12-11T12:00:00Z');
    const end = new Date('2026-12-11T12:04:59Z');
    for (let index = 0; index < 10; index++) await rejectedJob(`Early ${index}`, start);
    for (let index = 0; index < 9; index++) await rejectedJob(`Late ${index}`, end);

    expect(await undateRejections(db, { now: NOW })).toMatchObject({
      dryRun: true, scanned: 0, planned: 0, changed: 0,
      retimed: { count: 0, jobIds: [] }, undated: { count: 0, jobIds: [] }, check: { count: 0, jobIds: [] },
    });
    expect(await db.select({ undated: schema.statusEvents.undated }).from(schema.statusEvents)
      .where(sql`${schema.statusEvents.status} = 'rejected'`)).toEqual(Array(19).fill({ undated: false }));
  });
});
