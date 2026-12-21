import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { acceptEmail, fileEmail } from '@/lib/emails';
import { dayMoment } from '@/lib/dates';
import { addJob, backupJobs, correctImportedAppliedDate, deleteJob, getJob, importJobs, jobInput, listJobs, retimeResponseEvent, setStatus, undoStatusChange, updateJob } from '@/lib/jobs';
import { mutateJob, pullChanges } from '@/lib/sync-jobs';
import { moveJobs } from '@/lib/bulk';
import { syncMutation } from '@shared/sync-protocol';
import type { Application } from '@shared/types';
import { blank, dataSuite, rejection } from '../fixtures/data';

const { queries, db, add } = dataSuite();

describe('job sync', () => {
  const posting: Application = {
    id: 'device-job', company: 'Acme', title: 'Developer', location: '', url: 'https://example.com/jobs/1',
    urlKey: '', source: '', status: 'applied', notes: '', appliedAt: 20, createdAt: 10, updatedAt: 20,
    history: [{ status: 'saved', at: 10 }, { status: 'applied', at: 20 }],
  };
  const upsert = (job = posting) => mutateJob(db, { kind: 'upsert', job });

  it('replays an upsert without repeating events or advancing the cursor', async () => {
    expect(await upsert()).toMatchObject({ kind: 'upsert', job: { id: posting.id } });
    const first = await pullChanges(db, 0);
    expect(first.changes).toMatchObject([{ kind: 'upsert', job: { history: posting.history } }]);
    await upsert();
    expect(await pullChanges(db, first.cursor)).toEqual({
      changes: [], cursor: first.cursor, more: false, accent: null, epoch: first.epoch,
    });
  });

  it('keeps the web-only fields on a device push and strips them from a pull', async () => {
    const id = (await addJob(db, {
      ...blank, company: 'Acme', title: 'Developer', url: 'https://acme.example/jobs/9',
      salary: '90k €', arrangement: 'remote', tags: ['Frontend'], favourite: true,
    }, 'saved')).id;
    // The extension knows none of these fields; its newer edit must not clear them.
    await upsert({
      ...posting, id, company: 'Acme', title: 'Developer', url: 'https://acme.example/jobs/9',
      appliedAt: Date.parse('2026-12-10T09:00:00Z'), updatedAt: Date.now() + 60_000, status: 'applied',
      history: [{ status: 'applied', at: Date.parse('2026-12-10T09:00:00Z') }],
    });
    expect((await getJob(db, id))!.job).toMatchObject({
      salary: '90k €', arrangement: 'remote', tags: ['Frontend'], favourite: true, status: 'applied',
    });

    const pulled = await pullChanges(db, 0);
    expect(JSON.stringify(pulled.changes)).not.toMatch(/salary|arrangement|tags|favourite|90k|Frontend/);
    expect(pulled.changes.find((change) => change.kind === 'upsert' && change.job.id === id))
      .toMatchObject({ kind: 'upsert', job: { status: 'applied' } });
  });

  it('dates an applied status sent without its history on the day it was applied', async () => {
    const appliedAt = Date.parse('2026-09-05T09:00:00Z');
    await upsert({ ...posting, id: 'no-history', appliedAt, updatedAt: Date.parse('2026-12-11T09:00:00Z'), history: [] });
    const { events } = (await getJob(db, 'no-history'))!;
    expect(events).toEqual([expect.objectContaining({ status: 'applied', at: new Date(appliedAt) })]);
  });

  it('matches posting URLs and normalized company and role, including jobs imported before sync', async () => {
    const old = backupJobs.parse([{ ...posting, id: 'backup-job', urlKey: 'old-format' }]);
    await importJobs(db, old);
    expect(await upsert({ ...posting, url: 'https://www.example.com/jobs/1/apply', company: 'Other' }))
      .toMatchObject({ kind: 'upsert', job: { id: 'backup-job' } });
    expect(await upsert({ ...posting, id: 'second-browser', url: '', company: 'acME' }))
      .toMatchObject({ kind: 'upsert', job: { id: 'backup-job' } });
    expect(await listJobs(db)).toHaveLength(1);
    // The alias still works after the response that assigned it was lost and the posting changes.
    await mutateJob(db, { kind: 'status', id: 'second-browser', status: 'interviewing', updatedAt: 30 });
    expect(await mutateJob(db, { kind: 'delete', id: posting.id, updatedAt: 40 }))
      .toEqual({ kind: 'delete', id: 'backup-job' });
    expect(await listJobs(db)).toEqual([]);
  });

  it('matches uppercase non-ASCII company and role on a sync upsert under a C/POSIX collation', async () => {
    const existing = (await addJob(db, { ...blank, company: 'ÉCOLE Müller GmbH', title: 'Ingénieur' }, 'saved')).id;
    expect(await upsert({
      ...posting, id: 'non-ascii-device', company: 'école müller gmbh', title: 'INGÉNIEUR', url: '',
    })).toMatchObject({ kind: 'upsert', job: { id: existing } });
    expect((await listJobs(db)).map((job) => job.id)).toEqual([existing]);
    expect(await db.select().from(schema.jobAliases)).toContainEqual({ id: 'non-ascii-device', jobId: existing });
  });

  it('pulls confirmed Gmail statuses and deletions after the last cursor', async () => {
    await upsert();
    const initial = await pullChanges(db, 0);
    await fileEmail(db, rejection);
    await acceptEmail(db, rejection.id, posting.id, 'rejected');
    const changed = await pullChanges(db, initial.cursor);
    expect(changed.cursor).toBeGreaterThan(initial.cursor);
    expect(changed.changes).toMatchObject([{ kind: 'upsert', job: { status: 'rejected' } }]);
    await deleteJob(db, posting.id);
    expect((await pullChanges(db, changed.cursor)).changes).toEqual([{ kind: 'delete', id: posting.id }]);
  });

  it('keeps the newest edit and all distinct status events when older edits arrive late', async () => {
    await upsert();
    await mutateJob(db, { kind: 'status', id: posting.id, status: 'offer', updatedAt: 50 });
    await upsert({ ...posting, updatedAt: 30, status: 'interviewing', history: [{ status: 'interviewing', at: 30 }] });
    const current = await mutateJob(db, { kind: 'delete', id: posting.id, updatedAt: 40 });
    expect(current).toMatchObject({ kind: 'upsert', job: {
      status: 'offer',
      history: [...posting.history, { status: 'interviewing', at: 30 }, { status: 'offer', at: 50 }],
    } });
    await mutateJob(db, { kind: 'delete', id: posting.id, updatedAt: 60 });
    expect(await upsert()).toEqual({ kind: 'delete', id: posting.id });
  });

  it('lets a newer web edit survive replay from a browser whose clock is ahead', async () => {
    const ahead = { ...posting, updatedAt: Date.now() + 60_000 };
    await upsert(ahead);
    await setStatus(db, posting.id, 'offer');
    expect(await upsert(ahead)).toMatchObject({ kind: 'upsert', job: { status: 'offer' } });
    await deleteJob(db, posting.id);
    expect(await upsert(ahead)).toEqual({ kind: 'delete', id: posting.id });
  });

  it('keeps a corrected reply when a device pushes the old timestamp again', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const applied = Date.parse('2026-12-01T09:00:00Z');
    const stale = Date.parse('2026-12-11T09:00:00Z');
    const corrected = dayMoment('2026-12-09', now);
    const retimed: Application = {
      ...posting, id: 'retimed', status: 'rejected', appliedAt: applied,
      createdAt: applied, updatedAt: Date.parse('2026-12-11T10:00:00Z'),
      history: [{ status: 'applied', at: applied }, { status: 'rejected', at: stale }],
    };
    await upsert(retimed);
    const rejected = (await getJob(db, 'retimed'))!.events.find((event) => event.status === 'rejected')!;
    expect(await retimeResponseEvent(db, 'retimed', rejected.id, rejected.at, corrected, now)).toBe(true);

    // The device has not pulled the correction, its edit is newer, and it brings a real new event.
    const offer = Date.parse('2026-12-12T09:00:00Z');
    await upsert({
      ...retimed, status: 'offer', notes: 'Later note', updatedAt: Date.now() + 60_000,
      history: [...retimed.history, { status: 'offer', at: offer }],
    });
    const after = (await getJob(db, 'retimed'))!;
    expect(after.job.notes).toBe('Later note');
    expect(after.job.status).toBe('offer');
    expect(after.events.filter((event) => event.status === 'rejected')).toEqual([
      expect.objectContaining({ at: corrected }),
    ]);
    expect(after.events).toContainEqual(expect.objectContaining({ status: 'offer', at: new Date(offer) }));
    expect(after.events).toHaveLength(3);
  });

  it('keeps a corrected date sent when a later device edit still carries the old one', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const staleApplied = Date.parse('2026-12-11T09:00:00Z');
    const corrected = dayMoment('2026-09-05', now);
    const id = (await addJob(db, { ...blank, company: 'Kake', appliedAt: new Date(staleApplied) }, 'applied', now)).id;
    await updateJob(db, id, { ...blank, company: 'Kake', appliedAt: corrected });

    await upsert({
      ...posting, id, company: 'Kake', status: 'applied', notes: 'Later note', appliedAt: staleApplied,
      createdAt: staleApplied, updatedAt: Date.now() + 60_000,
      history: [{ status: 'applied', at: staleApplied }],
    });
    const { job, events } = (await getJob(db, id))!;
    expect(job.notes).toBe('Later note');
    expect(job.appliedAt).toEqual(corrected);
    expect(events.filter((event) => event.status === 'applied')).toHaveLength(1);
    expect(events.find((event) => event.status === 'applied')!.at).toEqual(corrected);
  });

  it('keeps a corrected date sent when a device names the same old day at another time', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const stored = Date.parse('2026-12-11T09:00:00Z');
    const device = Date.parse('2026-12-11T12:00:00Z');
    const corrected = dayMoment('2026-09-05', now);
    const id = (await addJob(db, { ...blank, company: 'Kake', appliedAt: new Date(stored) }, 'applied', now)).id;
    await updateJob(db, id, { ...blank, company: 'Kake', appliedAt: corrected });

    // A device that has not pulled stores the same day as noon UTC instead.
    await upsert({
      ...posting, id, company: 'Kake', status: 'applied', appliedAt: device,
      createdAt: stored, updatedAt: Date.now() + 60_000, history: [],
    });
    const { job, events } = (await getJob(db, id))!;
    expect(job.appliedAt).toEqual(corrected);
    expect(events).toEqual([expect.objectContaining({ status: 'applied', at: corrected })]);
  });

  it('keeps a corrected date sent when one push carries the old applied moment and a distinct event', async () => {
    const appliedAt = Date.parse('2026-12-01T09:00:00Z');
    const correctedAt = Date.parse('2026-09-05T09:00:00Z');
    const interviewAt = Date.parse('2026-12-04T09:00:00Z');
    const id = 'in-push-correction';
    await upsert({
      ...posting, id, status: 'applied', appliedAt, createdAt: appliedAt, updatedAt: appliedAt,
      history: [{ status: 'applied', at: appliedAt }],
    });
    const correction: Application = {
      ...posting, id, status: 'interviewing', appliedAt: correctedAt, createdAt: appliedAt,
      updatedAt: appliedAt + 60_000,
      history: [{ status: 'applied', at: appliedAt }, { status: 'interviewing', at: interviewAt }],
    };
    const expected = [
      { status: 'applied', at: correctedAt },
      { status: 'interviewing', at: interviewAt },
    ];
    const eventsOf = async () => (await getJob(db, id))!.events.map(({ status, at }) => ({ status, at: at.getTime() }));

    await upsert(correction);
    expect((await getJob(db, id))!.job).toMatchObject({ status: 'interviewing', appliedAt: new Date(correctedAt) });
    expect(await eventsOf()).toEqual(expected);

    // Replaying the same correction leaves the corrected date and valid event in place.
    await upsert(correction);
    expect((await getJob(db, id))!.job).toMatchObject({ status: 'interviewing', appliedAt: new Date(correctedAt) });
    expect(await eventsOf()).toEqual(expected);
  });

  it('pulls the undated flag on a response event, omits it when dated, and keeps the server authoritative on push', async () => {
    const id = 'undated-wire';
    const applied = Date.parse('2026-12-01T09:00:00Z');
    await mutateJob(db, { kind: 'upsert', job: {
      ...posting, id, company: 'Wire Co', status: 'applied', appliedAt: applied,
      createdAt: applied, updatedAt: applied, history: [{ status: 'applied', at: applied }],
    } });
    await moveJobs(db, [id], 'rejected', true);
    const rejectedAt = (await getJob(db, id))!.events.find((event) => event.status === 'rejected')!.at.getTime();
    const pulled = JSON.parse(JSON.stringify(await pullChanges(db, 0))) as { changes: { kind: string; job?: { id: string; history: Record<string, unknown>[] } }[] };
    const events = pulled.changes.find((change) => change.kind === 'upsert' && change.job?.id === id)?.job?.history;
    expect(events).toEqual([
      { status: 'applied', at: applied },
      { status: 'rejected', at: rejectedAt, undated: true },
    ]);
    expect(events!.find((event) => event.status === 'applied')).not.toHaveProperty('undated');
    expect((await getJob(db, id))!.events.find((event) => event.status === 'rejected')!.undated).toBe(true);

    // A pushed event equal by status and time is not added again, whatever flag it carries or omits.
    type RawMutation = Parameters<typeof mutateJob>[1];
    const push = (history: { status: string; at: number; undated?: boolean }[], updatedAt: number) => mutateJob(db, {
      kind: 'upsert',
      job: {
        ...posting, id, url: '', urlKey: '', company: 'Wire Co', status: 'rejected', appliedAt: applied,
        createdAt: applied, updatedAt, history,
      },
    } as unknown as RawMutation);
    const same = (extra: { undated?: boolean }) => [
      { status: 'applied', at: applied },
      { status: 'rejected', at: rejectedAt, ...extra },
    ];
    await push(same({}), rejectedAt + 2_000);
    expect((await getJob(db, id))!.events).toHaveLength(2);
    expect((await getJob(db, id))!.events.find((event) => event.status === 'rejected')!.undated).toBe(true);
    await push(same({ undated: false }), rejectedAt + 3_000);
    expect((await getJob(db, id))!.events).toHaveLength(2);
    expect((await getJob(db, id))!.events.find((event) => event.status === 'rejected')!.undated).toBe(true);

    // A pushed undated flag on a stored dated event never changes the row.
    const datedId = 'dated-wire';
    await mutateJob(db, { kind: 'upsert', job: {
      ...posting, id: datedId, url: '', urlKey: '', company: 'Dated Co', status: 'rejected', appliedAt: applied,
      createdAt: applied, updatedAt: applied,
      history: [{ status: 'applied', at: applied }, { status: 'rejected', at: applied + 1_000 }],
    } });
    await mutateJob(db, {
      kind: 'upsert',
      job: {
        ...posting, id: datedId, url: '', urlKey: '', company: 'Dated Co', status: 'rejected', appliedAt: applied,
        createdAt: applied, updatedAt: applied + 2_000,
        history: [{ status: 'applied', at: applied }, { status: 'rejected', at: applied + 1_000, undated: true }],
      },
    } as unknown as RawMutation);
    expect((await getJob(db, datedId))!.events.find((event) => event.status === 'rejected')!.undated).toBe(false);
    expect((await getJob(db, datedId))!.events).toHaveLength(2);

    // A new pushed event is always dated, whatever flag the device sends.
    const newAt = rejectedAt + 10_000;
    await push([
      { status: 'applied', at: applied },
      { status: 'rejected', at: newAt, undated: true },
    ], newAt + 1_000);
    const added = (await getJob(db, id))!.events.find((event) => event.at.getTime() === newAt)!;
    expect(added).toMatchObject({ status: 'rejected', undated: false });
  });

  it('reads superseded rows once for an existing job and never for a new one', async () => {
    queries.length = 0;
    await upsert({ ...posting, id: 'fresh-query-job' });
    expect(queries.filter((query) => /superseded_status_events/.test(query))).toEqual([]);

    const corrected = Date.parse('2026-09-05T09:00:00Z');
    await upsert({
      ...posting, id: 'fresh-query-job', appliedAt: corrected, updatedAt: posting.updatedAt + 60_000,
      history: [{ status: 'applied', at: corrected }],
    });
    const superseded = queries.filter((query) => /superseded_status_events/.test(query));
    expect(superseded).toHaveLength(2);
    expect(superseded[0]).toMatch(/^select "status", "at", "reason" from "superseded_status_events"/);
    expect(superseded[1]).toMatch(/^insert into "superseded_status_events"/);
  });

  it('keeps superseded events out of a late status-only push and still merges a distinct one', async () => {
    const appliedAt = Date.parse('2026-12-01T09:00:00Z');
    const changedAt = Date.parse('2026-12-05T09:00:00Z');
    const id = 'late-status-only';
    await upsert({
      ...posting, id, status: 'applied', appliedAt, createdAt: appliedAt, updatedAt: appliedAt,
      history: [{ status: 'applied', at: appliedAt }],
    });
    await upsert({
      ...posting, id, status: 'interviewing', appliedAt, createdAt: appliedAt, updatedAt: changedAt,
      history: [{ status: 'applied', at: appliedAt }, { status: 'interviewing', at: changedAt }],
    });
    expect(await undoStatusChange(db, id, 'interviewing')).toBe('applied');

    const lateUndone = await mutateJob(db, { kind: 'status', id, status: 'interviewing', updatedAt: changedAt });
    expect(lateUndone).toMatchObject({
      kind: 'upsert',
      job: { status: 'applied', history: [{ status: 'applied', at: appliedAt }] },
    });
    expect((await getJob(db, id))!.events.map(({ status, at }) => ({ status, at: at.getTime() }))).toEqual([
      { status: 'applied', at: appliedAt },
    ]);

    const offerAt = Date.parse('2026-12-06T09:00:00Z');
    await mutateJob(db, { kind: 'status', id, status: 'offer', updatedAt: offerAt });
    const merged = (await getJob(db, id))!;
    expect(merged.job.status).toBe('applied');
    expect(merged.events.map(({ status, at }) => ({ status, at: at.getTime() }))).toEqual([
      { status: 'applied', at: appliedAt },
      { status: 'offer', at: offerAt },
    ]);
  });

  it('forgets every reply timestamp it moved away from across repeated corrections', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const applied = Date.parse('2026-12-01T09:00:00Z');
    const stale = Date.parse('2026-12-11T09:00:00Z');
    const first = dayMoment('2026-12-10', now);
    const second = dayMoment('2026-12-09', now);
    const retimed: Application = {
      ...posting, id: 'twice', status: 'rejected', appliedAt: applied,
      createdAt: applied, updatedAt: Date.parse('2026-12-11T10:00:00Z'),
      history: [{ status: 'applied', at: applied }, { status: 'rejected', at: stale }],
    };
    await upsert(retimed);
    const rejected = (await getJob(db, 'twice'))!.events.find((event) => event.status === 'rejected')!;
    expect(await retimeResponseEvent(db, 'twice', rejected.id, rejected.at, first, now)).toBe(true);
    expect(await retimeResponseEvent(db, 'twice', rejected.id, first, second, now)).toBe(true);

    // A device that pulled neither correction still sends the original history.
    await upsert({ ...retimed, updatedAt: Date.now() + 60_000 });
    const events = (await getJob(db, 'twice'))!.events;
    expect(events.filter((event) => event.status === 'rejected')).toEqual([
      expect.objectContaining({ at: second }),
    ]);
    expect(events).toHaveLength(2);
  });

  it('keeps a corrected imported application date when a stale push returns', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const imported = new Date('2026-12-11T09:00:00Z');
    const appliedDay = dayMoment('2026-09-05', now);
    const id = (await addJob(db, { ...blank, company: 'Kake', appliedAt: appliedDay }, 'applied', now)).id;
    await db.update(schema.jobs).set({ createdAt: imported }).where(eq(schema.jobs.id, id));
    await db.update(schema.statusEvents).set({ at: imported }).where(eq(schema.statusEvents.jobId, id));
    expect(await correctImportedAppliedDate(db, id)).toBe(true);

    // The device still has the day the job was added as its applied status.
    await upsert({
      ...posting, id, company: 'Kake', status: 'applied', appliedAt: appliedDay.getTime(),
      createdAt: imported.getTime(), updatedAt: Date.now() + 60_000,
      history: [{ status: 'applied', at: imported.getTime() }],
    });
    const { job, events } = (await getJob(db, id))!;
    expect(job.appliedAt).toEqual(appliedDay);
    expect(events).toEqual([expect.objectContaining({ status: 'applied', at: appliedDay })]);
  });

  it('omits posting text from sync until the server has received a value', async () => {
    const id = await add('Created before posting text sync');
    const changed = await mutateJob(db, {
      kind: 'status', id, status: 'interviewing', updatedAt: Date.now() + 60_000,
    });
    expect(changed).toMatchObject({ kind: 'upsert', job: { id, status: 'interviewing' } });
    expect(changed).not.toHaveProperty('job.postingText');
    expect((await pullChanges(db, 0)).changes[0]).not.toHaveProperty('job.postingText');

    await upsert({ ...posting, id, postingText: '', updatedAt: Date.now() + 120_000 });
    expect((await pullChanges(db, 0)).changes).toEqual([
      expect.objectContaining({ kind: 'upsert', job: expect.objectContaining({ id, postingText: '' }) }),
    ]);
  });

  it('carries the posting text the owner pasted, and a device that has none cannot clear it', async () => {
    const text = 'Senior Engineer\n\nWe build things. Ask about on-call.';
    await upsert({ ...posting, id: 'with-posting', postingText: text });
    expect((await getJob(db, 'with-posting'))!.job.postingText).toBe(text);
    expect(await pullChanges(db, 0)).toMatchObject({
      changes: [expect.objectContaining({ kind: 'upsert', job: expect.objectContaining({ id: 'with-posting', postingText: text }) })],
    });

    // An older device sends no posting text: the saved one stays.
    await upsert({ ...posting, id: 'with-posting', notes: 'Later note', updatedAt: Date.now() + 60_000 });
    expect((await getJob(db, 'with-posting'))!.job.postingText).toBe(text);

    // A repaste is normalized: Windows line endings become plain ones and NUL is dropped.
    await upsert({ ...posting, id: 'with-posting', postingText: 'one\r\ntwo\u0000', updatedAt: Date.now() + 120_000 });
    expect((await getJob(db, 'with-posting'))!.job.postingText).toBe('one\ntwo');

    // An explicit empty value is the owner clearing it, which does clear.
    await upsert({ ...posting, id: 'with-posting', postingText: '', updatedAt: Date.now() + 180_000 });
    expect((await getJob(db, 'with-posting'))!.job.postingText).toBe('');
  });

  it('keeps posting details an older device does not send, cleans what one does, and takes a clear', async () => {
    const details = { companyMeta: { industry: 'Logistics' }, requirements: ['Licence'], tasks: ['Deliver'] };
    await upsert({ ...posting, id: 'detailed', ...details });
    await upsert({ ...posting, id: 'detailed', notes: 'From an older extension', updatedAt: Date.now() + 60_000 });
    expect((await getJob(db, 'detailed'))!.job).toMatchObject(details);
    expect((await pullChanges(db, 0)).changes).toEqual([expect.objectContaining({ job: expect.objectContaining(details) })]);

    await upsert({
      ...posting, id: 'detailed', updatedAt: Date.now() + 120_000,
      companyMeta: { website: 'javascript:alert(1)', description: '<b>one</b>\u0000\r\ntwo\ud800' },
      requirements: ['  <script>alert(1)</script> ', '<script>alert(1)</script>', '\u0000', 'NUL\u0000 free'], tasks: [],
    });
    expect((await getJob(db, 'detailed'))!.job).toMatchObject({
      // Markup is only ever text: React escapes it, so it is stored as written.
      companyMeta: { description: '<b>one</b> two' }, requirements: ['<script>alert(1)</script>', 'NUL free'], tasks: [],
    });
  });

  it('refuses a push whose details exceed the protocol limits', () => {
    const push = (extra: object) => syncMutation.safeParse({ kind: 'upsert', job: { ...posting, id: 'x', ...extra } }).success;
    expect(push({ requirements: ['ok'] })).toBe(true);
    expect(push({ requirements: Array(41).fill('x') })).toBe(false);
    expect(push({ tasks: ['x'.repeat(501)] })).toBe(false);
    expect(push({ companyMeta: { description: 'x'.repeat(2001) } })).toBe(false);
    expect(push({ companyMeta: { salary: 5 } })).toBe(false);
  });

  it('does not send details for a job that never had any, and never pushes them to a deleted job’s pull', async () => {
    const id = await add('No details');
    expect((await pullChanges(db, 0)).changes[0]).not.toHaveProperty('job.companyMeta');
    expect((await getJob(db, id))!.job).toMatchObject({ companyMeta: {}, requirements: [], tasks: [] });
    await upsert({ ...posting, id, requirements: ['Secret'], updatedAt: Date.now() + 60_000 });
    await deleteJob(db, id);
    expect((await pullChanges(db, 0)).changes).toEqual([{ kind: 'delete', id }]);
  });

  it('leaves details alone on a web edit that carries none, and cleans one that does', async () => {
    const id = await add('Acme');
    await db.update(schema.jobs).set({ requirements: ['Licence'] }).where(eq(schema.jobs.id, id));
    await updateJob(db, id, jobInput.parse({ ...blank, company: 'Acme', title: 'Developer' }));
    expect((await getJob(db, id))!.job.requirements).toEqual(['Licence']);
    await updateJob(db, id, jobInput.parse({ ...blank, company: 'Acme', title: 'Developer', tasks: [' Ship\u0000 ', 'Ship'] }));
    expect((await getJob(db, id))!.job).toMatchObject({ requirements: ['Licence'], tasks: ['Ship'] });
  });

  it('fills missing details from a backup of a known job without overwriting saved ones', async () => {
    const id = await add('Acme');
    await db.update(schema.jobs).set({ requirements: ['Saved here'] }).where(eq(schema.jobs.id, id));
    const file = backupJobs.parse([{
      id, company: 'Acme', title: 'Developer', status: 'applied', createdAt: 1, updatedAt: 1,
      companyMeta: { industry: 'Logistics', website: 'javascript:x' }, requirements: ['From the file'], tasks: ['Deliver'],
    }]);
    expect(await importJobs(db, file)).toEqual({ added: 0, skipped: 1, filled: 1 });
    expect((await getJob(db, id))!.job).toMatchObject({
      companyMeta: { industry: 'Logistics' }, requirements: ['Saved here'], tasks: ['Deliver'],
    });
    expect(await importJobs(db, file)).toEqual({ added: 0, skipped: 1, filled: 0 });
  });

  it('keeps the saved posting text when an older device sends a new id for a known job', async () => {
    await upsert({ ...posting, id: 'known', postingText: 'Saved posting', updatedAt: 100 });

    // The device never had the field, and its own id is new: the posting URL makes it this job.
    const change = await upsert({ ...posting, id: 'device-b', updatedAt: 200 });

    expect(change).toMatchObject({ kind: 'upsert', job: { id: 'known', postingText: 'Saved posting' } });
    expect((await getJob(db, 'known'))!.job.postingText).toBe('Saved posting');
    expect(await listJobs(db)).toHaveLength(1);
  });
});
