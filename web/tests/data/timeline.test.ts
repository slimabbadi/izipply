import { describe, expect, it, onTestFinished } from 'vitest';
import fc from 'fast-check';
import { statusTimelineMismatches } from '../fixtures/timeline';
import { eq, sql } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { acceptEmail, fileEmail } from '@/lib/emails';
import { dayMoment, dayOf } from '@/lib/dates';
import { addJob, backupJobs, correctImportedAppliedDate, getJob, importJobs, importedAppliedEvent, latestStatusChange, retimeResponseEvent, setStatus, undoStatusChange, updateJob } from '@/lib/jobs';
import { loadJobTimeline } from '@/lib/jobs/timeline';
import { moveJobs } from '@/lib/bulk';
import { readJob } from '@/lib/mcp/jobs';
import { mutateJob, pullChanges } from '@/lib/sync-jobs';
import type { Application, Status } from '@shared/types';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db, add } = dataSuite();

describe('jobs', () => {
  it('records the date sent once, and clears it when moved back', async () => {
    const id = await add('Acme', 'Dev', 'saved');
    await setStatus(db, id, 'applied', new Date('2026-12-01'));
    await setStatus(db, id, 'interviewing', new Date('2026-12-05'));
    expect((await getJob(db, id))!.job.appliedAt).toEqual(new Date('2026-12-01'));
    await setStatus(db, id, 'saved');
    expect((await getJob(db, id))!.job.appliedAt).toBeNull();
  });

  it('starts a new application on the day it was sent, in its history too', async () => {
    const id = (await addJob(db, { ...blank, company: 'Kake', appliedAt: new Date('2026-09-05') }, 'applied')).id;
    const { job, events } = (await getJob(db, id))!;
    expect(job.appliedAt).toEqual(new Date('2026-09-05'));
    expect(events).toEqual([expect.objectContaining({ status: 'applied', at: new Date('2026-09-05') })]);
  });

  it('moves the applied history when the owner corrects the date sent', async () => {
    const id = (await addJob(db, { ...blank, company: 'Kake', appliedAt: new Date('2026-12-11') }, 'applied')).id;
    await setStatus(db, id, 'rejected', new Date('2026-12-11'));

    await updateJob(db, id, { ...blank, company: 'Kake', appliedAt: new Date('2026-09-05') });

    const { job, events } = (await getJob(db, id))!;
    expect(job.appliedAt).toEqual(new Date('2026-09-05'));
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'applied', at: new Date('2026-09-05') }),
      expect.objectContaining({ status: 'rejected', at: new Date('2026-12-11') }),
    ]));
  });

  it('puts an imported applied date back only when the owner asks, and keeps a later application', async () => {
    const imported = new Date('2026-12-11T09:00:00Z');
    const id = (await addJob(db, { ...blank, company: 'Kake', title: 'Developer', appliedAt: new Date('2026-09-05') }, 'applied')).id;
    // What the old found-application import left behind: the first status at the job's creation time.
    await db.update(schema.jobs).set({ createdAt: imported }).where(eq(schema.jobs.id, id));
    await db.update(schema.statusEvents).set({ at: imported }).where(eq(schema.statusEvents.jobId, id));
    await db.insert(schema.statusEvents).values({ id: 'second', jobId: id, status: 'applied', at: new Date('2026-12-20') });

    const before = (await getJob(db, id))!;
    expect(importedAppliedEvent(before.job, before.events)).toMatchObject({ status: 'applied', at: imported });
    // Reading the page changes nothing; the owner decides.
    expect(before.events).toHaveLength(2);

    expect(await correctImportedAppliedDate(db, id)).toBe(true);
    const after = (await getJob(db, id))!;
    expect(after.events).toHaveLength(2);
    expect(after.events).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'applied', at: new Date('2026-09-05') }),
      expect.objectContaining({ status: 'applied', at: new Date('2026-12-20') }),
    ]));
    expect(await correctImportedAppliedDate(db, id)).toBe(false);
  });

  it('keeps the first superseded reason when a later correction names the same moment', async () => {
    const started = new Date('2026-11-01T10:00:00Z');
    const first = new Date('2026-12-03T09:00:00Z');
    const corrected = new Date('2026-10-01T09:00:00Z');
    const laterSameDay = new Date('2026-12-03T15:00:00Z');
    const id = (await addJob(db, { ...blank, company: 'Kake' }, 'saved', started)).id;
    await setStatus(db, id, 'applied', first);
    expect(await undoStatusChange(db, id, 'applied')).toBe('saved');
    // Apply again at the undone moment, then move the application date away from it.
    await setStatus(db, id, 'applied', first);
    await updateJob(db, id, { ...blank, company: 'Kake', appliedAt: corrected });

    expect(await db.select().from(schema.supersededStatusEvents)).toEqual([
      expect.objectContaining({ jobId: id, status: 'applied', at: first, reason: 'undone' }),
    ]);
    // The earlier undo still blocks that exact moment, not another time on its day.
    const pushed: Application = {
      id, company: 'Kake', title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'applied', notes: '', appliedAt: laterSameDay.getTime(), createdAt: first.getTime(),
      updatedAt: Date.now() + 60_000, history: [{ status: 'applied', at: laterSameDay.getTime() }],
    };
    await mutateJob(db, { kind: 'upsert', job: pushed });
    const { job, events } = (await getJob(db, id))!;
    expect(job.appliedAt).toEqual(laterSameDay);
    expect(events.filter((event) => event.status === 'applied')).toEqual([
      expect.objectContaining({ status: 'applied', at: laterSameDay }),
    ]);
  });

  it('moves only the leftover applied event when an older application is re-dated', async () => {
    const imported = new Date('2026-12-11T09:00:00Z');
    const id = (await addJob(db, { ...blank, company: 'Kake', title: 'Developer', appliedAt: new Date('2026-09-05') }, 'applied')).id;
    await db.update(schema.jobs).set({ createdAt: imported }).where(eq(schema.jobs.id, id));
    await db.update(schema.statusEvents).set({ at: imported }).where(eq(schema.statusEvents.jobId, id));
    await db.insert(schema.statusEvents).values({ id: 'second', jobId: id, status: 'applied', at: new Date('2026-12-20') });

    await updateJob(db, id, { ...blank, company: 'Kake', title: 'Developer', appliedAt: new Date('2026-10-01') });

    const { events } = (await getJob(db, id))!;
    expect(events).toHaveLength(2);
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'applied', at: new Date('2026-10-01') }),
      expect.objectContaining({ id: 'second', status: 'applied', at: new Date('2026-12-20') }),
    ]));
  });

  it('leaves applied history alone when no event is the one the old date names', async () => {
    const id = (await addJob(db, { ...blank, company: 'Kake', title: 'Developer', appliedAt: new Date('2026-09-10') }, 'applied')).id;
    await db.insert(schema.statusEvents).values({ id: 'second', jobId: id, status: 'applied', at: new Date('2026-12-20') });
    await db.update(schema.jobs).set({ appliedAt: new Date('2026-08-01') }).where(eq(schema.jobs.id, id));

    await updateJob(db, id, { ...blank, company: 'Kake', title: 'Developer', appliedAt: new Date('2026-10-01') });

    const { job, events } = (await getJob(db, id))!;
    expect(job.appliedAt).toEqual(new Date('2026-10-01'));
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'applied', at: new Date('2026-09-10') }),
      expect.objectContaining({ id: 'second', status: 'applied', at: new Date('2026-12-20') }),
    ]));
  });

  it('moves one response event to the day the owner gives, and refuses a stale edit', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const id = (await addJob(db, {
      ...blank, company: 'Kake', appliedAt: new Date('2026-12-01T09:00:00Z'),
    }, 'applied', now)).id;
    await setStatus(db, id, 'rejected', new Date('2026-12-11T09:00:00Z'));
    const rejected = (await getJob(db, id))!.events.find((event) => event.status === 'rejected')!;
    const corrected = dayMoment('2026-12-09', now);
    const [before] = await db.select({ revision: schema.jobs.revision }).from(schema.jobs).where(eq(schema.jobs.id, id));

    expect(await retimeResponseEvent(db, id, rejected.id, rejected.at, corrected, now)).toBe(true);
    const after = (await getJob(db, id))!;
    expect(after.job.status).toBe('rejected');
    expect(after.events).toContainEqual(expect.objectContaining({ id: rejected.id, status: 'rejected', at: corrected }));
    // The revision moves so the extension pulls the corrected history on its next sync.
    const [moved] = await db.select({ revision: schema.jobs.revision }).from(schema.jobs).where(eq(schema.jobs.id, id));
    expect(moved.revision).toBeGreaterThan(before.revision);

    // A second edit drawn from the old date cannot overwrite the new one.
    expect(await retimeResponseEvent(db, id, rejected.id, rejected.at, dayMoment('2026-12-08', now), now)).toBe(false);
    expect((await getJob(db, id))!.events).toContainEqual(expect.objectContaining({ id: rejected.id, at: corrected }));
  });

  it('clears undated when the owner sets a date, including when that day keeps the stored moment', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const id = (await addJob(db, {
      ...blank, company: 'Kake', appliedAt: new Date('2026-12-01T09:00:00Z'),
    }, 'applied', now)).id;
    await moveJobs(db, [id], 'rejected', true);
    const rejected = (await getJob(db, id))!.events.find((event) => event.status === 'rejected')!;
    expect(rejected.undated).toBe(true);
    const corrected = dayMoment('2026-12-09', now);
    expect(await retimeResponseEvent(db, id, rejected.id, rejected.at, corrected, now)).toBe(true);
    const after = (await getJob(db, id))!;
    expect(after.events.find((event) => event.id === rejected.id)).toMatchObject({ at: corrected, undated: false });
    expect(after.job.status).toBe('rejected');
    expect(await db.select().from(schema.supersededStatusEvents)).toContainEqual(
      expect.objectContaining({ jobId: id, status: 'rejected', at: rejected.at, reason: 'corrected' }),
    );

    // A correction that lands on the stored instant still clears the flag and bumps the revision.
    const sameAt = dayMoment('2026-12-09', now);
    await db.update(schema.statusEvents).set({ undated: true }).where(eq(schema.statusEvents.id, rejected.id));
    const [before] = await db.select({ revision: schema.jobs.revision }).from(schema.jobs).where(eq(schema.jobs.id, id));
    expect(await retimeResponseEvent(db, id, rejected.id, sameAt, sameAt, now)).toBe(true);
    const [afterRevision] = await db.select({ revision: schema.jobs.revision }).from(schema.jobs).where(eq(schema.jobs.id, id));
    expect((await getJob(db, id))!.events.find((event) => event.id === rejected.id)!.undated).toBe(false);
    expect(afterRevision!.revision).toBeGreaterThan(before!.revision);
  });

  it('still offers Undo for an undated latest status and takes it back', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const id = (await addJob(db, {
      ...blank, company: 'Undate Undo', appliedAt: new Date('2026-12-01T09:00:00Z'),
    }, 'applied', now)).id;
    await moveJobs(db, [id], 'rejected', true);
    const before = (await getJob(db, id))!;
    expect(latestStatusChange(before.job, before.events)).toMatchObject({ from: 'applied', to: 'rejected' });
    expect(before.undo).toMatchObject({ from: 'applied', to: 'rejected' });
    expect(await undoStatusChange(db, id, 'rejected')).toBe('applied');
    expect((await getJob(db, id))!).toMatchObject({
      job: { status: 'applied' },
      events: [expect.objectContaining({ status: 'applied' })],
    });
  });

  it('refuses a reply dated before the application, after today, or out of order', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const id = (await addJob(db, {
      ...blank, company: 'Kake', appliedAt: new Date('2026-12-05T09:00:00Z'),
    }, 'applied', now)).id;
    await setStatus(db, id, 'interviewing', new Date('2026-12-08T09:00:00Z'));
    await setStatus(db, id, 'rejected', new Date('2026-12-10T09:00:00Z'));
    const rejected = (await getJob(db, id))!.events.find((event) => event.status === 'rejected')!;

    // Tomorrow, before the application, and before the interview all leave the history alone.
    expect(await retimeResponseEvent(db, id, rejected.id, rejected.at, dayMoment('2026-12-13', now), now)).toBe(false);
    expect(await retimeResponseEvent(db, id, rejected.id, rejected.at, dayMoment('2026-12-04', now), now)).toBe(false);
    expect(await retimeResponseEvent(db, id, rejected.id, rejected.at, dayMoment('2026-12-07', now), now)).toBe(false);

    // The interview's own day is reachable, and the reply stays after the interview on that day.
    expect(await retimeResponseEvent(db, id, rejected.id, rejected.at, dayMoment('2026-12-08', now), now)).toBe(true);
    const events = (await getJob(db, id))!.events;
    const moved = events.find((event) => event.id === rejected.id)!;
    const interview = events.find((event) => event.status === 'interviewing')!;
    expect(dayOf(moved.at)).toBe('2026-12-08');
    expect(moved.at.getTime()).toBeGreaterThan(interview.at.getTime());
  });

  it('keeps the exact date sent and its history time when notes save on the same day', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const sentAt = new Date('2026-12-11T09:15:00Z');
    const id = (await addJob(db, { ...blank, company: 'Kake', appliedAt: sentAt }, 'applied', now)).id;

    // The web form sends the calendar day only.
    await updateJob(db, id, { ...blank, company: 'Kake', notes: 'First note', appliedAt: dayMoment('2026-12-11', now) });
    let { job, events } = (await getJob(db, id))!;
    expect(job.appliedAt).toEqual(sentAt);
    expect(events.find((event) => event.status === 'applied')!.at).toEqual(sentAt);

    // MCP sends the same day through `dayMoment` as its input boundary.
    await updateJob(db, id, { ...blank, company: 'Kake', notes: 'Second note', appliedAt: dayMoment('2026-12-11', now) });
    ({ job, events } = (await getJob(db, id))!);
    expect(job.appliedAt).toEqual(sentAt);
    expect(events.find((event) => event.status === 'applied')!.at).toEqual(sentAt);
  });

  it('stores a date-only application added this morning inside today, not later', async () => {
    const now = new Date('2026-12-12T05:00:00Z');
    // What the form and MCP send for today before noon: today's moment, which is now, not noon.
    const id = (await addJob(db, {
      ...blank, company: 'Morning', appliedAt: dayMoment('2026-12-12', now),
    }, 'applied', now)).id;
    const { job, events } = (await getJob(db, id))!;
    expect(dayOf(job.appliedAt!)).toBe('2026-12-12');
    expect(job.appliedAt!.getTime()).toBeLessThanOrEqual(now.getTime());
    expect(events[0].at.getTime()).toBe(job.appliedAt!.getTime());
  });

  it('keeps the application before a reply when both fall on the day the owner picks', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const id = (await addJob(db, {
      ...blank, company: 'Kake', appliedAt: new Date('2026-12-01T09:00:00Z'),
    }, 'applied', now)).id;
    await setStatus(db, id, 'rejected', new Date('2026-12-10T09:00:00Z'));

    // Noon in the owner's zone would sort after a 09:00 reply; the stored moment must not.
    await updateJob(db, id, { ...blank, company: 'Kake', appliedAt: dayMoment('2026-12-10', now) });

    const { events } = (await getJob(db, id))!;
    const applied = events.find((event) => event.status === 'applied')!;
    const rejected = events.find((event) => event.status === 'rejected')!;
    expect(dayOf(applied.at)).toBe('2026-12-10');
    expect(applied.at.getTime()).toBeLessThan(rejected.at.getTime());
  });

  it('looks up forgotten timestamps for one job with a single narrow query', async () => {
    const id = await add('Quiet Co');
    queries.length = 0;

    const timeline = await loadJobTimeline(db, id);
    expect(timeline.isPushedStatusSuperseded({ status: 'applied', history: [{ status: 'applied', at: 0 }] })).toBe(false);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^select "status", "at", "reason" from "superseded_status_events" where "superseded_status_events"\."job_id" = \$1$/);
  });

  it('migrates the per-job superseded timestamp key', async () => {
    const indexes = await db.select({ definition: sql<string>`indexdef` })
      .from(sql`pg_indexes`)
      .where(sql`tablename = 'superseded_status_events'`);

    expect(indexes.map(({ definition }) => definition)).toEqual([
      expect.stringMatching(/UNIQUE INDEX superseded_status_events_job_id_status_at_pk .*\(job_id, status, at\)$/),
    ]);
  });

  it('leaves a correction and its memory untouched when the move fails', async () => {
    db.markSchemaMutating();
    const now = new Date('2026-12-12T10:00:00Z');
    const id = (await addJob(db, {
      ...blank, company: 'Kake', appliedAt: new Date('2026-12-01T09:00:00Z'),
    }, 'applied', now)).id;
    await setStatus(db, id, 'rejected', new Date('2026-12-11T09:00:00Z'));
    const rejected = (await getJob(db, id))!.events.find((event) => event.status === 'rejected')!;
    await db.execute(sql`alter table status_events add constraint rejected_day check (at not between '2026-12-06' and '2026-12-07')`);

    await expect(retimeResponseEvent(db, id, rejected.id, rejected.at, dayMoment('2026-12-06', now), now)).rejects.toThrow();
    const { events } = (await getJob(db, id))!;
    expect(events.find((event) => event.id === rejected.id)).toMatchObject({ at: rejected.at });
    expect(await db.select().from(schema.supersededStatusEvents)).toEqual([]);
  });
});

describe('status timeline', () => {
  const moment = (iso: string) => new Date(iso);
  const ordered = async (id: string) =>
    (await getJob(db, id))!.events.sort((a, b) => a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : 1));

  it('orders same-instant status events by lifecycle before id on every server read', async () => {
    const at = moment('2026-11-04T14:04:56Z');
    for (const [appliedId, rejectedId] of [['a-applied', 'z-rejected'], ['z-applied', 'a-rejected']]) {
      const id = (await addJob(db, {
        ...blank, company: `Tie ${appliedId}`, title: 'Developer', appliedAt: at,
      }, 'applied')).id;
      await db.update(schema.jobs).set({ status: 'rejected' }).where(eq(schema.jobs.id, id));
      await db.delete(schema.statusEvents).where(eq(schema.statusEvents.jobId, id));
      await db.insert(schema.statusEvents).values([
        { id: rejectedId, jobId: id, status: 'rejected', at },
        { id: appliedId, jobId: id, status: 'applied', at },
      ]);

      const before = (await getJob(db, id))!;
      expect(before.events.map((event) => event.status)).toEqual(['applied', 'rejected']);
      expect(before.undo).toMatchObject({ eventId: rejectedId, from: 'applied', to: 'rejected' });
      expect(latestStatusChange(before.job, [...before.events].reverse())).toMatchObject({
        eventId: rejectedId, from: 'applied', to: 'rejected',
      });
      expect((await readJob(db, id))!.history.map((event) => event.status)).toEqual(['applied', 'rejected']);
      const pulled = await pullChanges(db, 0);
      const change = pulled.changes.find((item) => item.kind === 'upsert' && item.job.id === id);
      expect(change?.kind === 'upsert' && change.job.history.map((event) => event.status)).toEqual(['applied', 'rejected']);

      // The newest event is already this rejection at the same instant, so accepting it adds no second event.
      await db.insert(schema.emails).values({
        id: `tie-mail-${appliedId}`, jobId: id, from: 'HR <jobs@tie.example>', subject: 'Ihre Bewerbung',
        excerpt: '', receivedAt: at, kind: 'rejected', phrase: '', state: 'pending',
      });
      await acceptEmail(db, `tie-mail-${appliedId}`, id, 'rejected');
      expect((await getJob(db, id))!.events.filter((event) => event.status === 'rejected')).toHaveLength(1);
    }
  });

  it('dates a batch-recorded job’s applied event on its applied date and keeps its older rejection newest', async () => {
    const recorded = moment('2026-12-11T21:35:00Z');
    const appliedAt = moment('2026-10-21T08:02:48Z');
    const rejectedAt = moment('2026-10-26T05:00:37Z');
    const id = 'batch-recorded';
    // What the extension pushes after recording a job on 12-11 with its real, older applied date:
    // its history entry was stamped when it was recorded.
    await mutateJob(db, { kind: 'upsert', job: {
      id, company: 'Acme GmbH', title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'applied', notes: '', appliedAt: appliedAt.getTime(),
      createdAt: recorded.getTime(), updatedAt: recorded.getTime() + 7,
      history: [{ status: 'applied', at: recorded.getTime() }],
    } });
    let { job, events } = (await getJob(db, id))!;
    expect(job.appliedAt).toEqual(appliedAt);
    expect(events).toEqual([expect.objectContaining({ status: 'applied', at: appliedAt })]);
    // The job was actually imported or recorded with its older date through backup import too.
    await importJobs(db, backupJobs.parse([{
      id: 'imported-recorded', company: 'Kake GmbH', title: 'Developer', status: 'applied',
      appliedAt: appliedAt.getTime(), createdAt: recorded.getTime(), updatedAt: recorded.getTime(),
      history: [{ status: 'applied', at: recorded.getTime() }],
    }]));
    expect((await getJob(db, 'imported-recorded'))!.events).toEqual([
      expect.objectContaining({ status: 'applied', at: appliedAt }),
    ]);

    await db.insert(schema.emails).values({
      id: 'older-rejection', jobId: id, from: 'HR <jobs@acme.de>', subject: 'Ihre Bewerbung',
      excerpt: '', receivedAt: rejectedAt, kind: 'rejected', phrase: '', state: 'pending',
    });
    await acceptEmail(db, 'older-rejection', id, 'rejected');

    ({ job } = (await getJob(db, id))!);
    expect(job.status).toBe('rejected');
    expect(await ordered(id)).toEqual([
      expect.objectContaining({ status: 'applied', at: appliedAt }),
      expect.objectContaining({ status: 'rejected', at: rejectedAt }),
    ]);
  });

  it('accepts the extension’s date-sent correction on an existing job and moves its applied event', async () => {
    const first: Application = {
      id: 'date-corrected', company: 'Acme GmbH', title: 'Developer', location: '', url: 'https://acme.example/jobs/1',
      urlKey: '', source: '', status: 'applied', notes: '', appliedAt: Date.parse('2026-12-10T09:00:00Z'),
      createdAt: Date.parse('2026-12-10T09:00:00Z'), updatedAt: Date.parse('2026-12-10T09:00:00Z'),
      history: [{ status: 'applied', at: Date.parse('2026-12-10T09:00:00Z') }],
    };
    await mutateJob(db, { kind: 'upsert', job: first });
    const corrected = new Date('2026-10-01T09:00:00Z');
    await mutateJob(db, { kind: 'upsert', job: {
      ...first, appliedAt: corrected.getTime(), updatedAt: first.updatedAt + 60_000,
    } });
    expect((await getJob(db, first.id))!.events).toEqual([
      expect.objectContaining({ status: 'applied', at: corrected }),
    ]);
  });

  it('lets an accepted older pending reply set the status even after a later hand-set status', async () => {
    const id = (await addJob(db, {
      ...blank, company: 'Acme GmbH', title: 'Developer', appliedAt: moment('2026-10-21T08:02:48Z'),
    }, 'applied')).id;
    const rejectedAt = moment('2026-10-26T05:00:37Z');
    await setStatus(db, id, 'offer', moment('2026-12-12T09:00:00Z'));
    await db.insert(schema.emails).values({
      id: 'stale-rejection', jobId: id, from: 'HR <jobs@acme.de>', subject: 'Ihre Bewerbung',
      excerpt: '', receivedAt: rejectedAt, kind: 'rejected', phrase: '', state: 'pending',
    });

    await acceptEmail(db, 'stale-rejection', id, 'rejected');

    expect((await getJob(db, id))!.job.status).toBe('rejected');
    expect(await ordered(id)).toEqual([
      expect.objectContaining({ status: 'applied', at: moment('2026-10-21T08:02:48Z') }),
      expect.objectContaining({ status: 'rejected', at: rejectedAt }),
      expect.objectContaining({ status: 'offer', at: moment('2026-12-12T09:00:00Z') }),
    ]);
  });

  it('records a new rejection event when the owner accepts it for an already rejected job', async () => {
    const id = (await addJob(db, {
      ...blank, company: 'Acme GmbH', title: 'Developer', appliedAt: moment('2026-10-21T08:02:48Z'),
    }, 'applied')).id;
    await setStatus(db, id, 'rejected', moment('2026-10-26T05:00:37Z'));
    const later = moment('2026-12-16T13:43:00Z');
    await db.insert(schema.emails).values({
      id: 'second-rejection', jobId: id, from: 'HR <jobs@acme.de>', subject: 'Ihre Bewerbung',
      excerpt: '', receivedAt: later, kind: 'rejected', phrase: '', state: 'pending',
    });

    await acceptEmail(db, 'second-rejection', id, 'rejected');

    const { job, events } = (await getJob(db, id))!;
    expect(job.status).toBe('rejected');
    expect(events.filter((event) => event.status === 'rejected')).toHaveLength(2);
    expect((await ordered(id)).at(-1)).toMatchObject({ status: 'rejected', at: later });
  });

  it('records a new rejection even when a rejected job’s newest event is an application', async () => {
    const id = (await addJob(db, {
      ...blank, company: 'Acme GmbH', title: 'Developer', appliedAt: moment('2026-12-11T15:10:01.547Z'),
    }, 'applied')).id;
    await db.update(schema.jobs).set({ status: 'rejected' }).where(eq(schema.jobs.id, id));
    const later = moment('2026-12-16T13:43:00Z');
    await db.insert(schema.emails).values({
      id: 'legacy-rejection', jobId: id, from: 'HR <jobs@acme.de>', subject: 'Ihre Bewerbung',
      excerpt: '', receivedAt: later, kind: 'rejected', phrase: '', state: 'pending',
    });

    await acceptEmail(db, 'legacy-rejection', id, 'rejected');

    expect((await ordered(id)).at(-1)).toMatchObject({ status: 'rejected', at: later });
    expect((await getJob(db, id))!.job.status).toBe('rejected');
  });

  it('records a rejection event when the worker quietly files a new rejection for a rejected job', async () => {
    const id = (await addJob(db, {
      ...blank, company: 'Acme GmbH', title: 'Developer', appliedAt: moment('2026-10-21T08:02:48Z'),
    }, 'applied')).id;
    await setStatus(db, id, 'rejected', moment('2026-10-26T05:00:37Z'));
    const later = moment('2026-12-16T13:43:00Z');

    expect(await fileEmail(db, {
      id: 'worker-rejection', from: 'HR <jobs@acme.de>', subject: 'Ihre Bewerbung',
      text: 'Wir haben uns für andere Kandidaten entschieden.', receivedAt: later,
    })).toBe('linked');

    const { job, events } = (await getJob(db, id))!;
    expect(job.status).toBe('rejected');
    expect(events.filter((event) => event.status === 'rejected')).toHaveLength(2);
    expect((await ordered(id)).at(-1)).toMatchObject({ status: 'rejected', at: later });
  });

  it('keeps applied events on their applied day across random recording, import, correction and reply paths', async () => {
    const SENT = ['applied', 'interviewing', 'offer', 'rejected', 'withdrawn'] as const;
    const BASE = Date.UTC(2026, 8, 1);
    const DAY = 86_400_000;
    const status = fc.constantFrom<Status>(...SENT);
    const replyStatus = fc.constantFrom<Status | null>(...SENT, null);
    const time = fc.tuple(fc.integer({ min: 0, max: 180 }), fc.integer({ min: 0, max: 23 }))
      .map(([days, hours]) => BASE + days * DAY + hours * 3_600_000);
    const op = fc.oneof(
      fc.record({ kind: fc.constant('record' as const), time, recorded: time }),
      fc.record({ kind: fc.constant('import' as const), time, recorded: time }),
      fc.record({ kind: fc.constant('correct' as const), time }),
      fc.record({ kind: fc.constant('reply' as const), status: replyStatus, time }),
      fc.record({ kind: fc.constant('status' as const), status, time }),
      fc.record({ kind: fc.constant('sync-status' as const), status, time }),
    );

    let runs = 0;
    await fc.assert(fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 14 }), async (ops) => {
      const company = `Co ${++runs}${crypto.randomUUID().slice(0, 8)}`;
      let mails = 0;
      let recorded = 0;
      let imported = 0;
      const { id } = await addJob(db, { ...blank, company, title: 'Developer', appliedAt: new Date(BASE) }, 'applied');

      for (const [index, next] of ops.entries()) {
        switch (next.kind) {
          case 'record':
            await mutateJob(db, { kind: 'upsert', job: {
              id: crypto.randomUUID(), company: `${company} R${++recorded}`, title: 'Developer', location: '',
              url: '', urlKey: '', source: '', status: 'applied', notes: '', appliedAt: next.time,
              createdAt: next.recorded, updatedAt: Math.max(next.recorded, next.time),
              history: [{ status: 'applied', at: next.recorded }],
            } });
            break;
          case 'import':
            await importJobs(db, backupJobs.parse([{
              id: `${id}-import-${++imported}`, company: `${company} I${imported}`, title: 'Developer',
              status: 'applied', appliedAt: next.time, createdAt: next.recorded, updatedAt: next.recorded,
              history: [{ status: 'applied', at: next.recorded }],
            }]));
            break;
          case 'correct':
            await updateJob(db, id, { ...blank, company, title: 'Developer', appliedAt: new Date(next.time) });
            break;
          case 'reply': {
            const emailId = `${id}-mail-${++mails}`;
            await db.insert(schema.emails).values({
              id: emailId, jobId: id, from: 'HR <jobs@example.com>', subject: 'Ihre Bewerbung', excerpt: '',
              receivedAt: new Date(next.time), kind: 'rejected', phrase: '', state: 'pending',
            });
            await acceptEmail(db, emailId, id, next.status);
            break;
          }
          case 'status':
            await setStatus(db, id, next.status, new Date(next.time));
            break;
          case 'sync-status':
            await mutateJob(db, { kind: 'status', id, status: next.status, updatedAt: next.time });
            break;
        }
        expect(
          await statusTimelineMismatches(db),
          `after op ${index} ${JSON.stringify(next)} of ${JSON.stringify(ops)}`,
        ).toEqual([]);
      }
    }), { seed: 20261216, numRuns: 20 });
  }, 60_000);

  it('marks waiting and cached mail from before the update in the migration, except cancellations', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'email-invited-migration-'));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    mkdirSync(join(folder, 'meta'));
    const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'));
    const target = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith('_email_invited'));
    expect(target).toBeGreaterThan(0);
    journal.entries = journal.entries.slice(0, target);
    writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify(journal));
    for (const { tag } of journal.entries) copyFileSync(`drizzle/${tag}.sql`, join(folder, `${tag}.sql`));
    const memory = new PGlite();
    onTestFinished(() => memory.close());
    const old = drizzle(memory, { schema });
    await migrate(old, { migrationsFolder: folder });
    await memory.exec(['invited', 'cancelled', 'plain'].map((id) => `
      INSERT INTO gmail_messages (id, received_at, fetched_at) VALUES ('${id}', '2026-12-20', '2026-12-20');
      INSERT INTO emails (id, "from", subject, excerpt, received_at, kind, phrase, state)
        VALUES ('${id}', 'a', 'b', 'c', '2026-12-20', 'rejected', '', 'pending');
    `).join('') + `
      INSERT INTO interview_invitations (message_id, uid, method, starts_at) VALUES
        ('invited', 'u1', 'REQUEST', '2027-01-07'), ('cancelled', 'u2', 'CANCEL', NULL);
    `);
    await migrate(old, { migrationsFolder: 'drizzle' });
    const expected = [{ id: 'cancelled', invited: false }, { id: 'invited', invited: true }, { id: 'plain', invited: false }];
    expect((await memory.query('select id, invited from emails order by id')).rows).toEqual(expected);
    expect((await memory.query('select id, invited from gmail_messages order by id')).rows).toEqual(expected);
  });

  it('links suggestions that waited before the update to their token in the migration, when only one has that name and it is not newer', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'agent-auto-add-migration-'));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    mkdirSync(join(folder, 'meta'));
    const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'));
    const target = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith('_agent_auto_add'));
    expect(target).toBeGreaterThan(0);
    journal.entries = journal.entries.slice(0, target);
    writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify(journal));
    for (const { tag } of journal.entries) copyFileSync(`drizzle/${tag}.sql`, join(folder, `${tag}.sql`));
    const memory = new PGlite();
    onTestFinished(() => memory.close());
    const old = drizzle(memory, { schema });
    await migrate(old, { migrationsFolder: folder });
    await memory.exec(`
      INSERT INTO device_tokens (id, hash, name, scope) VALUES
        ('t1', 'h1', 'Scout', 'mcp'), ('t2', 'h2', 'Twin', 'mcp'), ('t3', 'h3', 'Twin', 'mcp'), ('t4', 'h4', 'Scout', 'sync'), ('t5', 'h5', 'Renewed', 'mcp');
      INSERT INTO mcp_proposals (id, kind, payload, token_name, created_at) VALUES ('before', 'add', '{}', 'Renewed', now() - interval '1 day');
      INSERT INTO mcp_proposals (id, kind, payload, token_name) VALUES ('one', 'add', '{}', 'Scout'), ('two', 'add', '{}', 'Twin'), ('three', 'add', '{}', 'Gone');
    `);
    await migrate(old, { migrationsFolder: 'drizzle' });
    expect((await memory.query('select id, token_id from mcp_proposals order by id')).rows)
      .toEqual([{ id: 'before', token_id: null }, { id: 'one', token_id: 't1' }, { id: 'three', token_id: null }, { id: 'two', token_id: null }]);
    expect((await memory.query('select distinct auto_add from device_tokens')).rows).toEqual([{ auto_add: 'ask' }]);
  });

  it('repairs late applied events once in the migration without touching status', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'applied-event-migration-'));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    mkdirSync(join(folder, 'meta'));
    const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'));
    const target = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith('_repair_late_applied_events'));
    expect(target).toBeGreaterThan(0);
    journal.entries = journal.entries.slice(0, target);
    writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify(journal));
    for (const { tag } of journal.entries) copyFileSync(`drizzle/${tag}.sql`, join(folder, `${tag}.sql`));
    const memory = new PGlite();
    onTestFinished(() => memory.close());
    const old = drizzle(memory, { schema });
    await migrate(old, { migrationsFolder: folder });

    const appliedAt = '2026-10-21T08:02:48Z';
    const recorded = '2026-12-11T21:35:00Z';
    const rejected = '2026-10-26T05:00:37Z';
    await memory.exec(`
      INSERT INTO jobs (id, company, title, location, url, url_key, source, status, notes, applied_at, created_at, updated_at)
      VALUES
        ('batch', 'Acme', 'Developer', '', '', '', '', 'rejected', '', '${appliedAt}', '${recorded}', '${recorded}'),
        ('two', 'Two Co', 'Developer', '', '', '', '', 'applied', '', '${appliedAt}', '${recorded}', '${recorded}'),
        ('no-date', 'No Date', 'Developer', '', '', '', '', 'applied', '', NULL, '${recorded}', '${recorded}');
      INSERT INTO status_events (id, job_id, status, at) VALUES
        ('b1', 'batch', 'applied', '${recorded}'),
        ('b2', 'batch', 'rejected', '${rejected}'),
        ('t1', 'two', 'applied', '${appliedAt}'),
        ('t2', 'two', 'applied', '${recorded}'),
        ('n1', 'no-date', 'applied', '${recorded}');
    `);
    const statusBefore = (await memory.query('select id, status from jobs order by id')).rows;
    const revisionBefore = (await memory.query('select id, revision from jobs order by id')).rows as { id: string; revision: number | string }[];

    await migrate(old, { migrationsFolder: 'drizzle' });

    const jobs = await old.select().from(schema.jobs).orderBy(schema.jobs.id);
    const events = await old.select({
      id: schema.statusEvents.id, jobId: schema.statusEvents.jobId,
      status: schema.statusEvents.status, at: schema.statusEvents.at, undated: schema.statusEvents.undated,
    }).from(schema.statusEvents).orderBy(schema.statusEvents.id);
    expect(events.every((event) => event.undated === false)).toBe(true);
    const at = (id: string) => events.find((event) => event.id === id)?.at;
    expect((await memory.query('select id, status from jobs order by id')).rows).toEqual(statusBefore);
    expect(jobs.map((job) => [job.id, job.updatedAt])).toEqual([
      ['batch', new Date(recorded)],
      ['no-date', new Date(recorded)],
      ['two', new Date(recorded)],
    ]);
    // The 12-11 shape: applied event moves back to the applied day, the rejection stays after it.
    expect(at('b1')).toEqual(new Date(appliedAt));
    expect(at('b2')).toEqual(new Date(rejected));
    expect(events.filter((event) => event.jobId === 'batch').map((event) => event.status)).toEqual(['applied', 'rejected']);
    // A job with more than one applied event, or no applied date, is left alone.
    expect(at('t1')).toEqual(new Date(appliedAt));
    expect(at('t2')).toEqual(new Date(recorded));
    expect(at('n1')).toEqual(new Date(recorded));
    // The old timestamp is remembered so a stale device push cannot add it back.
    expect(await old.select().from(schema.supersededStatusEvents)).toContainEqual(
      expect.objectContaining({ jobId: 'batch', status: 'applied', at: new Date(recorded) }),
    );
    // Affected jobs get a new revision so the extension pulls the corrected history.
    const revisions = await old.select({ id: schema.jobs.id, revision: schema.jobs.revision }).from(schema.jobs);
    for (const before of revisionBefore) {
      const after = revisions.find((job) => job.id === before.id)!;
      if (before.id === 'batch') expect(Number(after.revision)).toBeGreaterThan(Number(before.revision));
      else expect(Number(after.revision)).toBe(Number(before.revision));
    }
  });
});
