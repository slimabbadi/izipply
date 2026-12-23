import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { acceptProposal, proposeEditJob } from '@/lib/mcp/proposals';
import { moveJobs, revertMoves } from '@/lib/bulk';
import { acceptEmail, fileEmail, rematchCached } from '@/lib/emails';
import { addJob, backupJobs, deleteJob, getJob, importJobs, jobCard, listJobCards, markNoResponses, reopenNoResponses, setStatus, undoNoResponses } from '@/lib/jobs';
import { respondToInvitation } from '@/lib/invitations';
import { addActivity } from '@/lib/activities';
import { exportJobs, exportJson } from '@/lib/export';
import { mutateJob, pullChanges } from '@/lib/sync-jobs';
import type { Application } from '@shared/types';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db, add } = dataSuite();

describe('no response', () => {
  const closedAt = new Date('2026-12-15T10:00:00Z');
  const incoming = (id: string, extra: Partial<Application> = {}): Application => ({
    id, company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '', status: 'applied',
    notes: '', createdAt: Date.now() - 60_000, updatedAt: Date.now() + 60_000,
    history: [{ status: 'applied', at: Date.now() - 60_000 }], ...extra,
  });

  it('closes only live applied jobs, lets them reopen, and refuses a closure on another status', async () => {
    const applied = await add('Applied');
    const saved = await addJob(db, { ...blank, company: 'Saved' }, 'saved').then((job) => job.id);
    const interviewing = await add('Interviewing');
    await setStatus(db, interviewing, 'interviewing');
    const gone = await add('Gone');
    await deleteJob(db, gone);

    expect(await markNoResponses(db, [applied, saved, interviewing, gone, 'missing'], closedAt))
      .toEqual([{ id: applied, at: closedAt.getTime() }]);
    const job = (await getJob(db, applied))!.job;
    expect(job).toMatchObject({ status: 'applied', noResponseAt: closedAt });
    // Closing again is a no-op, so an old Undo can't reopen a newer closure.
    expect(await markNoResponses(db, [applied], new Date(closedAt.getTime() + 1_000))).toEqual([]);

    expect(await reopenNoResponses(db, [applied])).toEqual([applied]);
    expect((await getJob(db, applied))!.job.noResponseAt).toBeNull();
    expect(await reopenNoResponses(db, [applied])).toEqual([]);

    await expect(db.update(schema.jobs).set({ noResponseAt: closedAt }).where(eq(schema.jobs.id, interviewing)))
      .rejects.toThrow();
  });

  it('undoes only the closure it made, and never a later closure or status change', async () => {
    const id = await add('Acme');
    const [first] = await markNoResponses(db, [id], closedAt);
    expect(await undoNoResponses(db, [first!])).toBe(1);
    expect((await getJob(db, id))!.job.noResponseAt).toBeNull();

    const later = new Date(closedAt.getTime() + 1_000);
    const [second] = await markNoResponses(db, [id], later);
    expect(await undoNoResponses(db, [first!])).toBe(0);
    expect((await getJob(db, id))!.job.noResponseAt).toEqual(later);

    await setStatus(db, id, 'withdrawn', new Date(closedAt.getTime() + 2_000));
    expect(await undoNoResponses(db, [second!])).toBe(0);
    expect((await getJob(db, id))!.job).toMatchObject({ status: 'withdrawn', noResponseAt: null });
  });

  it('clears on a status change from the web, bulk, sync and an accepted agent edit', async () => {
    const web = await add('Web');
    await markNoResponses(db, [web], closedAt);
    await setStatus(db, web, 'interviewing');
    expect((await getJob(db, web))!.job.noResponseAt).toBeNull();

    const bulk = await add('Bulk');
    await markNoResponses(db, [bulk], closedAt);
    await moveJobs(db, [bulk], 'offer');
    expect((await getJob(db, bulk))!.job.noResponseAt).toBeNull();

    const syncStatus = await add('Sync status');
    await markNoResponses(db, [syncStatus], closedAt);
    await mutateJob(db, { kind: 'status', id: syncStatus, status: 'interviewing', updatedAt: Date.now() + 60_000 });
    expect((await getJob(db, syncStatus))!.job.noResponseAt).toBeNull();

    const syncUpsert = await add('Sync upsert');
    await markNoResponses(db, [syncUpsert], closedAt);
    await mutateJob(db, { kind: 'upsert', job: incoming(syncUpsert, {
      status: 'rejected', history: [{ status: 'applied', at: Date.now() - 60_000 }, { status: 'rejected', at: Date.now() }],
    }) });
    expect((await getJob(db, syncUpsert))!.job.noResponseAt).toBeNull();

    const agent = await add('Agent');
    await markNoResponses(db, [agent], closedAt);
    const [{ revision }] = await db.select({ revision: schema.jobs.revision }).from(schema.jobs).where(eq(schema.jobs.id, agent));
    const queued = await proposeEditJob(db, agent, Number(revision), { notes: 'Agent note' }, { tokenName: 'Laptop' });
    expect(queued.ok).toBe(true);
    expect(await acceptProposal(db, queued.ok ? queued.proposalId : '')).toMatchObject({ ok: true });
    expect((await getJob(db, agent))!.job.noResponseAt).toBeNull();
  });

  it('undoes a bulk move to applied after the job was closed as no response', async () => {
    const id = await addJob(db, { ...blank, company: 'Undo Co' }, 'saved').then((job) => job.id);
    const { moved } = await moveJobs(db, [id], 'applied');
    await markNoResponses(db, [id], closedAt);
    expect(await revertMoves(db, moved)).toEqual({ reverted: 1 });
    expect((await getJob(db, id))!.job).toMatchObject({ status: 'saved', noResponseAt: null });
  });

  it('keeps the closure when a sync push only edits notes, and never exposes the field to sync', async () => {
    const id = await add('Acme');
    await markNoResponses(db, [id], closedAt);

    const change = await mutateJob(db, { kind: 'upsert', job: incoming(id, { notes: 'Later note' }) });
    expect((await getJob(db, id))!.job).toMatchObject({ notes: 'Later note', noResponseAt: closedAt });
    expect(JSON.stringify(change)).not.toContain('noResponse');
    expect(JSON.stringify(await pullChanges(db, 0))).not.toContain('noResponse');
  });

  it('clears when a reply is accepted, matched or quietly filed', async () => {
    const accepted = await add('Accepted');
    await markNoResponses(db, [accepted], closedAt);
    await db.insert(schema.emails).values({
      id: 'waiting', jobId: accepted, from: 'HR <hr@accepted.de>', subject: 'Hello', excerpt: '',
      receivedAt: closedAt, kind: 'received', phrase: '', state: 'pending',
    });
    await acceptEmail(db, 'waiting', accepted, null);
    expect((await getJob(db, accepted))!.job.noResponseAt).toBeNull();

    const matched = await add('Beta');
    await markNoResponses(db, [matched], closedAt);
    expect(await fileEmail(db, {
      id: 'matched-mail', from: 'HR <hr@beta.de>', subject: 'Ihre Bewerbung',
      text: 'Wir haben uns für andere Kandidaten entschieden.', receivedAt: closedAt,
    })).toBe('needs_review');
    expect((await getJob(db, matched))!.job.noResponseAt).toBeNull();

    const receipt = await add('Gamma');
    await markNoResponses(db, [receipt], closedAt);
    expect(await fileEmail(db, {
      id: 'receipt', from: 'HR <hr@gamma.de>', subject: 'Ihre Bewerbung',
      text: 'Vielen Dank für Ihre Bewerbung.', receivedAt: closedAt,
    })).toBe('linked');
    expect((await getJob(db, receipt))!.job.noResponseAt).toBeNull();

    const late = await add('Delta');
    await markNoResponses(db, [late], closedAt);
    await db.insert(schema.emails).values({
      id: 'found-delta', from: 'HR <hr@delta.de>', subject: 'Thanks', excerpt: 'Delta', receivedAt: closedAt,
      kind: 'received', phrase: '', company: 'Delta', state: 'found',
    });
    expect(await rematchCached(db, closedAt)).toBe(1);
    expect((await getJob(db, late))!.job.noResponseAt).toBeNull();
  });

  it('clears when an interview is scheduled, by hand or from an invitation, but not for other items', async () => {
    const id = await add('Acme');
    await markNoResponses(db, [id], closedAt);
    expect(await addActivity(db, id, { kind: 'follow-up', day: '2026-12-20', time: null, notes: '' })).not.toBeNull();
    expect((await getJob(db, id))!.job.noResponseAt).toEqual(closedAt);
    expect(await addActivity(db, id, { kind: 'interview', day: '2026-12-20', time: '14:30', notes: '' })).not.toBeNull();
    expect((await getJob(db, id))!.job.noResponseAt).toBeNull();

    const invited = await add('Inviteco');
    await markNoResponses(db, [invited], closedAt);
    await db.insert(schema.gmailMessages).values({
      id: 'invite-mail', from: 'Recruiter <r@inviteco.de>', subject: 'Interview', text: '', receivedAt: closedAt, fetchedAt: closedAt,
    });
    await db.insert(schema.emails).values({
      id: 'invite-mail', jobId: invited, from: 'Recruiter <r@inviteco.de>', subject: 'Interview', excerpt: '',
      receivedAt: closedAt, kind: 'interview', phrase: '', state: 'accepted',
    });
    await db.insert(schema.interviewInvitations).values({
      uid: 'invite-uid', messageId: 'invite-mail', sequence: 0, method: 'REQUEST',
      startsAt: new Date('2026-12-20T13:30:00Z'), title: 'Interview', organizer: 'Recruiter',
    });
    expect(await respondToInvitation(db, { uid: 'invite-uid', messageId: 'invite-mail', sequence: 0 }, 'add', closedAt))
      .toEqual({ ok: true, action: 'added' });
    expect((await getJob(db, invited))!.job.noResponseAt).toBeNull();
  });

  it('round-trips the closure through export and import, and refuses it on a non-applied backup row', async () => {
    const id = await add('Acme');
    await markNoResponses(db, [id], closedAt);
    const exported = await exportJobs(db);
    expect(exported).toEqual([expect.objectContaining({ id, noResponseAt: closedAt.getTime() })]);
    const file = JSON.parse(exportJson(exported, closedAt));

    // eslint-disable-next-line jobfill/no-job-hard-delete -- isolated test proves its own export restores it; no device syncs here
    await db.delete(schema.jobs);
    expect(await importJobs(db, backupJobs.parse(file.applications))).toEqual({ added: 1, skipped: 0, filled: 0 });
    expect((await getJob(db, id))!.job.noResponseAt).toEqual(closedAt);

    const bad = backupJobs.safeParse([{
      id: 'bad', company: 'Acme', title: 'Dev', status: 'rejected', createdAt: 1, updatedAt: 1, noResponseAt: 1,
    }]);
    expect(bad.success).toBe(false);
  });

  it('loads the closure in the one job-list query', async () => {
    const id = await add('Acme');
    await markNoResponses(db, [id], closedAt);
    queries.length = 0;

    const cards = (await listJobCards(db)).map(jobCard);
    expect(cards.find((job) => job.id === id)).toMatchObject({ status: 'applied', noResponseAt: closedAt.getTime() });
    expect(queries).toHaveLength(1);
  });
});
