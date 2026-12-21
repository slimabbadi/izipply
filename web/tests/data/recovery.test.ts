import { describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { listTrash, trashCount } from '@/lib/purge-jobs';
import { restoreIgnoredFound } from '@/lib/bulk';
import { ignoredApplications } from '@/lib/emails';
import { addJob, deleteJob, findDuplicate, getJob, latestStatusChange, listJobCards, listJobs, setStatus, similarJobs, undoStatusChange } from '@/lib/jobs';
import { addActivity, dueActivities } from '@/lib/activities';
import { mutateJob, pullChanges } from '@/lib/sync-jobs';
import type { Application } from '@shared/types';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db, add } = dataSuite();

describe('recovery and duplicates', () => {
  const posting: Application = {
    id: 'recovery-job', company: 'Acme', title: 'Developer', location: '', url: 'https://example.com/jobs/1',
    urlKey: '', source: '', status: 'applied', notes: '', appliedAt: 20, createdAt: 10, updatedAt: 20,
    history: [{ status: 'saved', at: 10 }, { status: 'applied', at: 20 }],
  };

  it('keeps trashed jobs off the live lists, counts and Today while Trash still holds them', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const kept = await add('Kept Co');
    const gone = await add('Gone Co');
    await addActivity(db, gone, { kind: 'follow-up', day: '2026-12-12', time: null, notes: '' });
    await deleteJob(db, gone);

    expect((await listJobs(db)).map((job) => job.id)).toEqual([kept]);
    expect((await listJobCards(db)).map((job) => job.id)).toEqual([kept]);
    expect(await dueActivities(db, now)).toEqual([]);
    expect(await trashCount(db)).toBe(1);
    expect((await listTrash(db)).map((job) => job.id)).toEqual([gone]);
    expect(await listJobs(db)).toHaveLength(1);
  });

  it('finds only the same company and role, normalised, among live jobs', async () => {
    const hit = await add('Müller GmbH', 'Senior Engineer');
    await add('Müller GmbH', 'Data Analyst');
    await add('Acme', 'Senior Engineer');
    queries.length = 0;

    expect((await similarJobs(db, 'müller gmbh', 'Senior   Engineer')).map((job) => job.id)).toEqual([hit]);
    expect(queries).toHaveLength(1);
    // Same company with another role and same role at another company never match.
    expect(await similarJobs(db, 'Müller GmbH', 'Data Analyst')).toHaveLength(1);
    expect((await similarJobs(db, 'Acme', 'Senior Engineer')).map((job) => job.id)).not.toContain(hit);
    // A deleted job is not a job to warn about, and half a name never matches.
    await deleteJob(db, hit);
    expect(await similarJobs(db, 'Müller GmbH', 'Senior Engineer')).toEqual([]);
    expect(await similarJobs(db, 'Müller GmbH', '')).toEqual([]);
    expect(await similarJobs(db, '', 'Senior Engineer')).toEqual([]);
  });

  it('checks one duplicate with a narrow targeted query, without loading job text or deleted jobs', async () => {
    const linked = await addJob(db, { ...blank, company: 'Linked Co', url: 'https://linked.example/jobs/1' }, 'saved');
    const named = await add('Müller GmbH', 'Senior Engineer');
    await db.update(schema.jobs).set({ notes: 'Private note', postingText: 'Long posting text' })
      .where(eq(schema.jobs.id, linked.id));
    queries.length = 0;

    const byLink = await findDuplicate(db, 'linked.example/jobs/1', '', '');
    expect(byLink).toMatchObject({
      id: linked.id, urlKey: 'linked.example/jobs/1', company: 'Linked Co', title: '',
      notes: 'Private note', postingText: 'Long posting text',
    });
    expect(queries).toHaveLength(2);
    expect(queries[0]).toMatch(/^select "id", "url_key", "company", "title" from "jobs" where /);
    expect(queries[0].split(' from "jobs"')[0]).not.toMatch(/notes|posting_text|company_meta|requirements|tasks|location|source|status|revision/);
    expect(queries[1]).toMatch(/^select .* from "jobs" where "jobs"\."id" = \$1$/);

    queries.length = 0;
    const byName = await findDuplicate(db, '', 'müller gmbh', 'Senior   Engineer');
    expect(byName).toMatchObject({ id: named, urlKey: '', company: 'Müller GmbH', title: 'Senior Engineer' });
    expect(queries).toHaveLength(2);
    expect(queries[0]).toMatch(/^select "id", "url_key", "company", "title", "updated_at" from "jobs" where /);
    expect(queries[0].split(' from "jobs"')[0]).not.toMatch(/notes|posting_text|company_meta|requirements|tasks|location|source|status|revision/);
    expect(queries[1]).toMatch(/^select .* from "jobs" where "jobs"\."id" = \$1$/);

    await deleteJob(db, named);
    queries.length = 0;
    expect(await findDuplicate(db, '', 'Müller GmbH', 'Senior Engineer')).toBeUndefined();
    expect(queries).toHaveLength(1);

    // Neither half present: nothing to check and no query.
    queries.length = 0;
    expect(await findDuplicate(db, '', '', 'Senior Engineer')).toBeUndefined();
    expect(queries).toEqual([]);
  });

  it.each([
    ['Müller GmbH', 'Senior Engineer', 'MUELLER GMBH', 'senior engineer'],
    ['Straße AG', 'Developer', 'STRASSE AG', 'developer'],
    ['Café Crème', 'Développeur', 'Cafe Creme', 'Developpeur'],
    ["O'Reilly Media", 'Staff Engineer', 'OReilly Media', 'Staff Engineer'],
  ])('matches %s / %s with the same normalised names as before', async (company, title, queryCompany, queryTitle) => {
    const id = await add(company, title);
    expect((await findDuplicate(db, '', queryCompany, queryTitle))?.id).toBe(id);
    expect(await findDuplicate(db, '', `${queryCompany} Andere`, queryTitle)).toBeUndefined();
  });

  it('matches uppercase non-ASCII names under a C/POSIX database collation', async () => {
    const id = await add('ÉCOLE Müller GmbH', 'Ingénieur');
    expect((await findDuplicate(db, '', 'école müller gmbh', 'INGÉNIEUR'))?.id).toBe(id);
  });

  it('matches raw non-empty names that normalise to empty, as the full scan did', async () => {
    const id = await add('', '');
    expect((await findDuplicate(db, '', '!!!', '???'))?.id).toBe(id);
  });

  it('keeps a second application at the same company and role when the owner continues anyway', async () => {
    const first = await add('Kake', 'Developer');
    expect(await addJob(db, { ...blank, company: 'Kake', title: 'Developer' }, 'applied'))
      .toEqual({ id: first, existed: true });

    const second = await addJob(db, { ...blank, company: 'Kake', title: 'Developer' }, 'applied', new Date(), true);
    expect(second).toMatchObject({ existed: false });
    expect(second.id).not.toBe(first);
    expect(await listJobs(db)).toHaveLength(2);

    // The same posting is still one job, whatever the owner presses.
    await addJob(db, { ...blank, company: 'Linked', url: 'https://kake.example/jobs/1' }, 'applied');
    expect(await addJob(db, { ...blank, company: 'Linked again', url: 'https://kake.example/jobs/1' }, 'applied', new Date(), true))
      .toMatchObject({ existed: true });
  });

  it('offers undo only for the latest status change, and takes back its timeline entry once', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const id = (await addJob(db, {
      ...blank, company: 'Kake', appliedAt: new Date('2026-12-01T09:00:00Z'),
    }, 'applied', now)).id;
    await setStatus(db, id, 'interviewing', new Date('2026-12-05T09:00:00Z'));

    const before = (await getJob(db, id))!;
    expect(latestStatusChange(before.job, before.events)).toMatchObject({ from: 'applied', to: 'interviewing' });
    expect(before.undo).toMatchObject({ from: 'applied', to: 'interviewing' });
    expect(await undoStatusChange(db, id, 'interviewing')).toBe('applied');
    const after = (await getJob(db, id))!;
    expect(after.job).toMatchObject({ status: 'applied', appliedAt: new Date('2026-12-01T09:00:00Z') });
    expect(after.events).toEqual([expect.objectContaining({ status: 'applied' })]);
    // One undo per change: nothing older is offered, and a second undo is refused.
    expect(latestStatusChange(after.job, after.events)).toBeUndefined();
    expect(after.undo).toBeUndefined();
    expect(await undoStatusChange(db, id, 'applied')).toBeNull();

    await setStatus(db, id, 'offer', new Date('2026-12-06T09:00:00Z'));
    await setStatus(db, id, 'rejected', new Date('2026-12-07T09:00:00Z'));
    const latest = (await getJob(db, id))!;
    expect(latestStatusChange(latest.job, latest.events)).toMatchObject({ from: 'offer', to: 'rejected' });
    // An undo of an older expected status is refused and leaves the newer change alone.
    expect(await undoStatusChange(db, id, 'interviewing')).toBeNull();
    expect(await undoStatusChange(db, id, 'rejected')).toBe('offer');
    expect((await getJob(db, id))!.events.map((event) => event.status)).toEqual(['applied', 'offer']);
  });

  it('keeps a date sent when undo goes back to a sent status, and drops it for an unsent one', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const appliedAt = new Date('2026-12-03T09:00:00Z');
    const id = (await addJob(db, { ...blank, company: 'Sent Co', appliedAt }, 'applied', now)).id;
    await setStatus(db, id, 'interviewing', new Date('2026-12-05T09:00:00Z'));
    // A job from an older version can have lost the date; the applied event still knows it.
    await db.update(schema.jobs).set({ appliedAt: null }).where(eq(schema.jobs.id, id));

    expect(await undoStatusChange(db, id, 'interviewing')).toBe('applied');
    const after = (await getJob(db, id))!;
    expect(after.job.status).toBe('applied');
    expect(after.job.appliedAt).toEqual(appliedAt);

    const unsent = (await addJob(db, { ...blank, company: 'Clear Co' }, 'saved', new Date('2026-12-01T10:00:00Z'))).id;
    await setStatus(db, unsent, 'applied', new Date('2026-12-03T09:00:00Z'));
    expect(await undoStatusChange(db, unsent, 'applied')).toBe('saved');
    expect((await getJob(db, unsent))!.job.appliedAt).toBeNull();
  });

  it('does not block the whole day when an applied change is undone', async () => {
    const now = new Date('2026-12-01T10:00:00Z');
    const first = new Date('2026-12-03T09:00:00Z');
    const again = new Date('2026-12-03T15:00:00Z');
    const id = (await addJob(db, { ...blank, company: 'Same Day' }, 'saved', now)).id;
    await setStatus(db, id, 'applied', first);
    expect(await undoStatusChange(db, id, 'applied')).toBe('saved');

    // The device applies again on the same day at another time: its own date must be kept.
    const [live] = await db.select({ updatedAt: schema.jobs.updatedAt }).from(schema.jobs).where(eq(schema.jobs.id, id));
    await mutateJob(db, {
      kind: 'upsert',
      job: {
        ...posting, id, company: 'Same Day', status: 'applied', appliedAt: again.getTime(),
        createdAt: first.getTime(), updatedAt: live!.updatedAt.getTime() + 60_000,
        history: [{ status: 'saved', at: first.getTime() - 1_000 }, { status: 'applied', at: again.getTime() }],
      },
    });
    expect((await getJob(db, id))!.job).toMatchObject({ status: 'applied', appliedAt: again });
  });

  it('leaves the status and its timeline entry untouched when an undo cannot be written', async () => {
    db.markSchemaMutating();
    const now = new Date('2026-12-12T10:00:00Z');
    const id = (await addJob(db, {
      ...blank, company: 'Kake', appliedAt: new Date('2026-12-01T09:00:00Z'),
    }, 'applied', now)).id;
    await setStatus(db, id, 'interviewing', new Date('2026-12-05T09:00:00Z'));
    // The job goes back to Applied; this makes that write fail.
    await db.execute(sql`alter table jobs add constraint undo_block check (status <> 'applied')`);

    await expect(undoStatusChange(db, id, 'interviewing')).rejects.toThrow();
    const after = (await getJob(db, id))!;
    expect(after.job.status).toBe('interviewing');
    expect(after.events.map((event) => event.status)).toEqual(['applied', 'interviewing']);
    // Nothing was remembered about a moment the server still has.
    expect(await db.select().from(schema.supersededStatusEvents)).toEqual([]);
  });

  it('takes an extension undo back through its explicit marker, status and event together', async () => {
    const appliedAt = Date.parse('2026-12-01T09:00:00Z');
    const changedAt = Date.parse('2026-12-05T09:00:00Z');
    const started: Application = {
      ...posting, id: 'undo-job', status: 'applied', appliedAt, createdAt: appliedAt, updatedAt: changedAt,
      history: [{ status: 'applied', at: appliedAt }],
    };
    await mutateJob(db, { kind: 'upsert', job: started });
    await mutateJob(db, {
      kind: 'upsert',
      job: { ...started, status: 'interviewing', history: [...started.history, { status: 'interviewing', at: changedAt }] },
    });
    expect((await getJob(db, 'undo-job'))!.events).toHaveLength(2);

    await mutateJob(db, {
      kind: 'upsert',
      job: { ...started, updatedAt: changedAt + 1, undid: { status: 'interviewing', at: changedAt } },
    });
    const after = (await getJob(db, 'undo-job'))!;
    expect(after.job.status).toBe('applied');
    expect(after.events).toEqual([expect.objectContaining({ status: 'applied', at: new Date(appliedAt) })]);
    expect(await db.select().from(schema.supersededStatusEvents)).toMatchObject([
      { jobId: 'undo-job', status: 'interviewing', at: new Date(changedAt), reason: 'undone' },
    ]);

    // A stale push still carrying the undone event cannot bring it back.
    await mutateJob(db, {
      kind: 'upsert',
      job: {
        ...started,
        status: 'interviewing',
        updatedAt: changedAt + 60_000,
        history: [{ status: 'applied', at: appliedAt }, { status: 'interviewing', at: changedAt }],
      },
    });
    expect((await getJob(db, 'undo-job'))!.job.status).toBe('applied');
    expect((await getJob(db, 'undo-job'))!.events.map((event) => event.status)).toEqual(['applied']);
  });

  it('applies a winning undo with new notes while dropping the removed event from its own history', async () => {
    const appliedAt = Date.parse('2026-12-01T09:00:00Z');
    const changedAt = Date.parse('2026-12-05T09:00:00Z');
    const started: Application = {
      ...posting, id: 'undo-notes-job', status: 'applied', appliedAt, createdAt: appliedAt, updatedAt: appliedAt,
      history: [{ status: 'applied', at: appliedAt }],
    };
    await mutateJob(db, { kind: 'upsert', job: started });
    const interviewing: Application = {
      ...started, status: 'interviewing', updatedAt: changedAt,
      history: [...started.history, { status: 'interviewing', at: changedAt }],
    };
    await mutateJob(db, { kind: 'upsert', job: interviewing });
    const cursor = (await pullChanges(db, 0)).cursor;
    const undo: Application = {
      ...started, notes: 'New note after undo', updatedAt: changedAt + 1,
      history: interviewing.history,
      undid: { status: 'interviewing', at: changedAt },
    };

    const returned = await mutateJob(db, { kind: 'upsert', job: undo });
    const expected = [{ status: 'applied', at: appliedAt }];
    expect(returned).toMatchObject({
      kind: 'upsert',
      job: { id: 'undo-notes-job', status: 'applied', notes: 'New note after undo', history: expected },
    });
    const current = (await getJob(db, 'undo-notes-job'))!;
    expect(current.job).toMatchObject({ status: 'applied', notes: 'New note after undo' });
    expect(current.events.map(({ status, at }) => ({ status, at: at.getTime() }))).toEqual(expected);
    const [pulled] = (await pullChanges(db, cursor)).changes;
    expect(pulled).toMatchObject({
      kind: 'upsert',
      job: { id: 'undo-notes-job', status: 'applied', notes: 'New note after undo', history: expected },
    });

    await mutateJob(db, { kind: 'upsert', job: undo });
    const replayed = (await getJob(db, 'undo-notes-job'))!;
    expect(replayed.job).toMatchObject({ status: 'applied', notes: 'New note after undo' });
    expect(replayed.events.map(({ status, at }) => ({ status, at: at.getTime() }))).toEqual(expected);
  });

  it('ignores a marker that is not the newest event, and one on a losing push', async () => {
    const at = (day: number) => new Date(Date.UTC(2026, 11, day, 9)).getTime();
    const history = [
      { status: 'applied' as const, at: at(1) },
      { status: 'interviewing' as const, at: at(2) },
      { status: 'offer' as const, at: at(3) },
    ];
    const base: Application = {
      ...posting, id: 'stale-marker', status: 'offer', appliedAt: at(1),
      createdAt: at(1), updatedAt: at(3), history,
    };
    await mutateJob(db, { kind: 'upsert', job: base });

    await mutateJob(db, {
      kind: 'upsert',
      job: {
        ...base, status: 'applied', updatedAt: at(3) + 1_000,
        history: [{ status: 'applied', at: at(1) }],
        undid: { status: 'interviewing', at: at(2) },
      },
    });
    let events = (await getJob(db, 'stale-marker'))!.events;
    expect(events).toContainEqual(expect.objectContaining({ status: 'offer', at: new Date(at(3)) }));
    expect(events).toContainEqual(expect.objectContaining({ status: 'interviewing', at: new Date(at(2)) }));

    await mutateJob(db, { kind: 'upsert', job: { ...base, updatedAt: Date.now() + 60_000 } });
    await mutateJob(db, {
      kind: 'upsert',
      job: {
        ...base, status: 'applied', updatedAt: at(1) + 1,
        history: [{ status: 'applied', at: at(1) }],
        undid: { status: 'offer', at: at(3) },
      },
    });
    events = (await getJob(db, 'stale-marker'))!.events;
    expect(events).toContainEqual(expect.objectContaining({ status: 'offer', at: new Date(at(3)) }));
  });

  it('pulls a web undo to the other surface with the status and history reverted', async () => {
    const appliedAt = Date.parse('2026-12-01T09:00:00Z');
    const changedAt = Date.parse('2026-12-05T09:00:00Z');
    await mutateJob(db, {
      kind: 'upsert',
      job: {
        ...posting, id: 'pull-undo', status: 'interviewing', appliedAt, createdAt: appliedAt, updatedAt: changedAt,
        history: [{ status: 'applied', at: appliedAt }, { status: 'interviewing', at: changedAt }],
      },
    });
    const cursor = (await pullChanges(db, 0)).cursor;

    expect(await undoStatusChange(db, 'pull-undo', 'interviewing')).toBe('applied');
    const [change] = (await pullChanges(db, cursor)).changes;
    expect(change).toMatchObject({
      kind: 'upsert',
      job: { id: 'pull-undo', status: 'applied', history: [{ status: 'applied', at: appliedAt }] },
    });
  });

  it('restores ignored mail once, filing it under a job already on the board', async () => {
    const existing = await add('Initech', 'Developer');
    const at = new Date('2026-12-01T09:00:00Z');
    const letter = {
      from: 'HR <jobs@initech.example>', subject: 'Your application', excerpt: '', receivedAt: at,
      kind: 'received' as const, phrase: '', state: 'ignored' as const, jobId: null,
    };
    await db.insert(schema.emails).values([
      { ...letter, id: 'ignored-filed', company: 'Initech', role: 'Developer' },
      { ...letter, id: 'ignored-found', company: 'Nowhere', role: 'Developer' },
      { ...letter, id: 'ignored-news', company: '', role: '', kind: 'unsorted', from: 'news@other.de' },
    ]);
    queries.length = 0;
    expect((await ignoredApplications(db)).map((app) => app.company).sort()).toEqual(['Initech', 'Nowhere']);
    expect(queries).toHaveLength(1);

    expect(await restoreIgnoredFound(db, ['ignored-filed', 'ignored-found', 'ignored-news']))
      .toEqual({ restored: 2, filed: 1, advanced: 0 });
    const rows = Object.fromEntries((await db.select().from(schema.emails)).map((email) => [email.id, email]));
    // On the board already: filed there, nothing recreated. Not on the board: waiting in Found again.
    expect(rows['ignored-filed']).toMatchObject({ state: 'accepted', jobId: existing });
    expect(rows['ignored-found']).toMatchObject({ state: 'found', jobId: null });
    expect(rows['ignored-news']).toMatchObject({ state: 'ignored' });
    expect(await listJobs(db)).toHaveLength(1);

    // Running it again changes nothing.
    expect(await restoreIgnoredFound(db, ['ignored-filed', 'ignored-found'])).toEqual({ restored: 0, filed: 0, advanced: 0 });
    expect(await listJobs(db)).toHaveLength(1);
  });

  it('uses the mail name agreement for similar jobs and restored ignored mail', async () => {
    const titanom = await add('Titanom Solutions', 'Developer');
    await add('Concept Reply', 'Developer');
    expect((await similarJobs(db, 'Titanom', 'Developer')).map((job) => job.id)).toEqual([titanom]);
    expect(await similarJobs(db, 'Reply', 'Developer')).toEqual([]);

    const procure = await add('ProcureAI', 'Engineer');
    await db.insert(schema.emails).values({
      id: 'ignored-agree', from: 'HR <jobs@procure.example>', subject: 'Your application', excerpt: '',
      receivedAt: new Date('2026-12-01T09:00:00Z'), kind: 'received', phrase: '', company: 'Procure Ai',
      role: 'Engineer', state: 'ignored',
    });
    expect(await restoreIgnoredFound(db, ['ignored-agree'])).toEqual({ restored: 1, filed: 1, advanced: 0 });
    expect((await db.select().from(schema.emails))[0]).toMatchObject({ state: 'accepted', jobId: procure });
  });

  it('advances the job a restored ignored email points at, and tells open pages', async ({ onTestFinished }) => {
    const id = (await addJob(db, {
      ...blank, company: 'Initech', title: 'Developer', appliedAt: new Date('2026-12-01T09:00:00Z'),
    }, 'applied')).id;
    const heard: string[] = [];
    const stop = await db.$client.listen('jobfill_changed', () => heard.push('changed'));
    onTestFinished(() => stop());
    await db.insert(schema.emails).values({
      id: 'ignored-advance', from: 'Jobs <jobs@initech.example>', subject: 'Your application', excerpt: '',
      receivedAt: new Date('2026-12-04T09:00:00Z'), kind: 'rejected', phrase: '', company: 'Initech',
      role: 'Developer', state: 'ignored',
    });

    expect(await restoreIgnoredFound(db, ['ignored-advance'])).toEqual({ restored: 1, filed: 1, advanced: 1 });
    expect((await getJob(db, id))!.job.status).toBe('rejected');
    expect((await db.select().from(schema.emails))[0]).toMatchObject({ state: 'accepted', jobId: id });
    await vi.waitFor(() => expect(heard.length).toBeGreaterThanOrEqual(1));
  });
});
