import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { eq, getTableColumns, is, sql } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import * as schema from '@/lib/db/schema';
import { acceptProposal, dismissProposals, proposeAddJob, proposeEditJob } from '@/lib/mcp/proposals';
import { ERASED_CHILDREN, ERASED_COLUMNS, KEPT_CHILDREN, listTrash, PURGE_BATCH, purgeDueJobs, purgeExpiredJobs, purgeJobs, TOMBSTONE_COLUMNS, trashCount } from '@/lib/purge-jobs';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { softDeleteJob } from '@/lib/mcp/jobs';
import { acceptReplies, addFoundGroups, deleteJobs, restoreJobs, undoAcceptedReplies, undoAddedFound } from '@/lib/bulk';
import { acceptEmail, discoverCached, fileEmail, rematchCached } from '@/lib/emails';
import type { Judge } from '@/lib/judge';
import { byWords } from '@/lib/judge';
import { addJob, backupJobs, deleteJob, getJob, importJobs, jobCard, listJobCards, markDeleted, updateJob } from '@/lib/jobs';
import { addActivity } from '@/lib/activities';
import { saveJobReference } from '@/lib/references';
import { addPrepNote } from '@/lib/prep';
import { exportJobs, exportJson } from '@/lib/export';
import { mutateJob, pullChanges } from '@/lib/sync-jobs';
import { syncMutation } from '@shared/sync-protocol';
import type { SyncMutation } from '@shared/sync-protocol';
import type { Application } from '@shared/types';
import { blank, dataSuite, rejection } from '../fixtures/data';

const { queries, db, add } = dataSuite();

/**
 * A backup that silently drops owner data is the worst kind of bug: nobody notices until the restore. Every table
 * and column in the schema must either come out of the JSON export (checked by seeding a distinct value in each and
 * finding it in the file, and again after an import) or be listed here with the reason it stays out. Adding a
 * column or table without doing one of the two fails this test; PRODUCT.md says what the export holds.
 */
describe('trash', () => {
  const DAY = 86_400_000;
  const DELETE_AFTER = 90 * DAY;
  const sent = Date.parse('2026-09-01T09:00:00Z');
  /** Every content field a device can send, each holding the word "zebra". */
  const zebra: Application = {
    id: 'zebra-job', company: 'Zebra GmbH', title: 'Quagga Engineer', location: 'Zebra Town',
    url: 'https://zebra.example/jobs/1', urlKey: '', source: 'zebra.example', status: 'applied', notes: 'Zebra notes',
    postingText: 'Zebra posting', companyMeta: { website: 'https://zebra.example/', salary: 'Zebra salary' },
    requirements: ['Zebra requirement'], tasks: ['Zebra task'], appliedAt: sent, createdAt: sent - 1000,
    updatedAt: sent, history: [{ status: 'applied', at: sent }],
  };
  const tables = Object.values(schema).filter((value) => is(value, PgTable)) as PgTable[];
  /** The whole database as one string. */
  const everything = async () => {
    const rows = [];
    for (const table of tables) rows.push(await db.select().from(table));
    return JSON.stringify(rows);
  };
  const row = async (id: string) => (await db.select().from(schema.jobs).where(eq(schema.jobs.id, id)))[0];

  /** The job with something in every table that can hold its content, all through the app's own writes. */
  async function seedZebra() {
    const link = { ...blank, company: 'Zebra GmbH', title: 'Quagga Engineer', url: 'https://zebra.example/jobs/1' };
    const source = { tokenName: 'Laptop', reason: 'Zebra reason' };
    // Dismissed before the job existed: nothing links it to the job but its link.
    const dismissed = await proposeAddJob(db, { ...link, company: 'Zebra (old name)' }, 'saved', source);
    await dismissProposals(db, [dismissed.ok ? dismissed.proposalId : '']);
    await mutateJob(db, { kind: 'upsert', job: zebra });
    await mutateJob(db, { kind: 'upsert', job: { ...zebra, id: 'zebra-second-browser' } });
    await saveJobReference(db, zebra.id, {
      description: 'Zebra reference', contacts: [{ name: 'Zebra Contact', role: 'Recruiter', email: 'zebra@example.de' }],
    });
    await addActivity(db, zebra.id, { kind: 'interview', day: '2027-01-05', time: '14:30', notes: 'Zebra interview' });
    await addPrepNote(db, zebra.id, { notes: 'Zebra prep', questions: 'Zebra questions?' });
    // Moving the date sent leaves a superseded event behind.
    const { job } = (await getJob(db, zebra.id))!;
    await updateJob(db, zebra.id, { ...link, notes: job.notes, location: job.location, appliedAt: new Date('2026-09-03T10:00:00Z') });
    for (const id of ['zebra-pending', 'zebra-filed']) {
      await fileEmail(db, { ...rejection, id, from: 'HR <jobs@zebra.example>', subject: 'Zebra Bewerbung' });
      await db.insert(schema.gmailMessages).values({
        id, from: 'HR <jobs@zebra.example>', subject: 'Zebra Bewerbung', text: 'Zebra text',
        receivedAt: rejection.receivedAt, fetchedAt: rejection.receivedAt,
      });
    }
    await acceptEmail(db, 'zebra-filed', zebra.id, null);
    await db.insert(schema.interviewInvitations).values({
      uid: 'zebra-uid', messageId: 'zebra-filed', sequence: 0, method: 'REQUEST',
      startsAt: new Date('2027-01-06T09:00:00Z'), title: 'Zebra interview', organizer: 'Zebra organizer',
    });
    await db.insert(schema.interviewInvitationDecisions).values({
      jobId: zebra.id, uid: 'zebra-uid', appliedStart: new Date('2027-01-06T09:00:00Z'),
      appliedMessageId: 'zebra-filed', appliedSequence: 0, appliedReceivedAt: rejection.receivedAt,
    });
    const [{ revision }] = await db.select({ revision: schema.jobs.revision }).from(schema.jobs);
    await proposeEditJob(db, zebra.id, revision, { notes: 'Zebra proposed' }, source);
  }

  it('has a decision for every jobs column and every table that hangs off a job', () => {
    expect(Object.keys(getTableColumns(schema.jobs)).sort(),
      'Add the new column to ERASED_COLUMNS, or to TOMBSTONE_COLUMNS if sync needs it, in web/lib/purge-jobs.ts')
      .toEqual([...Object.keys(ERASED_COLUMNS), ...TOMBSTONE_COLUMNS].sort());
    const name = (table: PgTable) => getTableConfig(table).name;
    const children = tables.filter((table) => table !== schema.jobs && (
      getTableConfig(table).foreignKeys.some((key) => key.reference().foreignTable === schema.jobs) ||
      Object.values(getTableColumns(table)).some((column) => column.name === 'job_id')));
    expect(children.map(name).sort(), 'Add the new table to ERASED_CHILDREN or KEPT_CHILDREN in web/lib/purge-jobs.ts')
      .toEqual([...ERASED_CHILDREN, ...KEPT_CHILDREN, schema.emails].map(name).sort());
    // A table under one of these would need the same decision.
    expect(tables.filter((table) => !children.includes(table) && getTableConfig(table).foreignKeys
      .some((key) => children.includes(key.reference().foreignTable as PgTable)))).toEqual([]);
  });

  it('leaves nothing of an erased job anywhere in the database but its tombstone', async () => {
    await seedZebra();
    await deleteJob(db, zebra.id);
    const before = await row(zebra.id);
    const now = new Date('2027-01-01T00:00:00Z');
    // Every table that should lose something has something to lose.
    for (const table of [...ERASED_CHILDREN, schema.emails, schema.interviewInvitations]) {
      expect(await db.$count(table), getTableConfig(table).name).toBeGreaterThan(0);
    }

    expect(await purgeJobs(db, [zebra.id], now)).toBe(1);

    expect((await everything()).toLowerCase()).not.toMatch(/zebra |quagga/);
    expect(await row(zebra.id)).toEqual({
      userId: before.userId, id: zebra.id, company: '', title: '', location: '', url: '', urlKey: '', source: '', status: 'saved', notes: '',
      salary: '', arrangement: null, tags: [], favourite: false,
      postingText: null, companyMeta: null, requirements: null, tasks: null, appliedAt: null, noResponseAt: null,
      createdAt: before.deletedAt, updatedAt: before.updatedAt, deletedAt: before.deletedAt, trashedAt: before.trashedAt, purgedAt: now,
      revision: expect.any(Number),
    });
    for (const table of [...ERASED_CHILDREN, schema.emails, schema.interviewInvitations]) {
      expect(await db.$count(table), getTableConfig(table).name).toBe(0);
    }
    expect(await db.select().from(schema.jobAliases)).toEqual([{ id: 'zebra-second-browser', jobId: zebra.id }]);
    // Ids, aliases and the cache's blank rows are all that may still name it.
    expect((await everything()).replace(/zebra-(job|second-browser|pending|filed)/g, '').toLowerCase()).not.toMatch(/zebra|quagga/);
  });

  it('erases the answered suggestions that added a job, and keeps the others', async () => {
    const source = { tokenName: 'Laptop' };
    const propose = async (company: string) => {
      const queued = await proposeAddJob(db, { ...blank, company, title: 'Developer' }, 'saved', source);
      return queued.ok ? queued.proposalId : '';
    };
    const accept = async (company: string) => {
      const result = await acceptProposal(db, await propose(company));
      return result.ok ? result.jobId : '';
    };
    const linked = await accept('Linked');
    // A suggestion accepted before this release has no job id, and is matched by company and role.
    const older = await accept('Older');
    await db.update(schema.mcpProposals).set({ jobId: null }).where(eq(schema.mcpProposals.jobId, older));
    await dismissProposals(db, [await propose('Unrelated')]);
    // The owner renamed this one, so only the link to its job finds its suggestion.
    await updateJob(db, linked, { ...blank, company: 'Renamed', title: 'Developer' });
    await deleteJobs(db, [linked, older]);
    const waiting = await propose('Older');

    await purgeJobs(db, [linked, older]);

    const left = await db.select().from(schema.mcpProposals);
    expect(left.map((proposal) => proposal.status).sort()).toEqual(['dismissed', 'pending']);
    expect(left.find((proposal) => proposal.status === 'pending')!.id).toBe(waiting);
    expect(JSON.stringify(left)).toContain('Unrelated');
    expect(JSON.stringify(left)).not.toContain('Linked');
  });

  it('erases a job 90 days after it was deleted, not a millisecond sooner', async () => {
    const id = await add('Acme');
    // The 90 days cross the start of summer time, which must not shift them.
    const deleted = Date.parse('2027-01-15T12:00:00Z');
    await markDeleted(db, id, new Date(deleted), new Date(deleted));
    expect(await row(id)).toMatchObject({ deletedAt: new Date(deleted), trashedAt: new Date(deleted) });
    const after = (ms: number) => new Date(deleted + ms);
    const daysLeft = async (ms: number) => (await listTrash(db, after(ms)))[0].daysLeft;

    expect([await daysLeft(0), await daysLeft(1), await daysLeft(DAY), await daysLeft(DELETE_AFTER - DAY - 1)])
      .toEqual([90, 90, 89, 2]);
    expect([await daysLeft(DELETE_AFTER - 1), await daysLeft(DELETE_AFTER), await daysLeft(DELETE_AFTER + DAY)])
      .toEqual([1, 0, 0]);

    expect(await purgeExpiredJobs(db, after(DELETE_AFTER - 1))).toBe(0);
    expect(await row(id)).toMatchObject({ company: 'Acme', purgedAt: null });
    expect(await purgeExpiredJobs(db, after(DELETE_AFTER))).toBe(1);
    expect(await row(id)).toMatchObject({ company: '', purgedAt: after(DELETE_AFTER) });
  });

  it('keeps the first deletion date when another device deletes the job again', async () => {
    await mutateJob(db, { kind: 'upsert', job: zebra });
    const first = sent + 1000;
    // The server sees the second delete 40 days after the first.
    await mutateJob(db, { kind: 'delete', id: zebra.id, updatedAt: first }, new Date(first));
    await mutateJob(db, { kind: 'delete', id: zebra.id, updatedAt: first + 40 * DAY }, new Date(first + 40 * DAY));

    expect(await row(zebra.id)).toMatchObject({ deletedAt: new Date(first), updatedAt: new Date(first + 40 * DAY) });
    expect(await purgeExpiredJobs(db, new Date(first + DELETE_AFTER))).toBe(1);

    // Restoring ends that count: the next delete starts a new one.
    const id = await add('Acme');
    await markDeleted(db, id, new Date(first), new Date(first));
    await restoreJobs(db, [id]);
    const again = Date.now() + 60_000;
    await mutateJob(db, { kind: 'delete', id, updatedAt: again }, new Date(again));
    expect(await row(id)).toMatchObject({ deletedAt: new Date(again), trashedAt: new Date(again) });
  });

  it('starts the 90 days again when a restored job is deleted again, however it was restored', async () => {
    const first = new Date('2027-02-01T09:00:00Z');
    const later = new Date(first.getTime() + 50 * DAY);
    const restoreByList = async (id: string) => { await restoreJobs(db, [id]); };
    const restoreBySync = async (id: string) => {
      await mutateJob(db, { kind: 'upsert', job: { ...zebra, id, updatedAt: first.getTime() + DAY } }, first);
    };
    for (const [company, restore] of [['Acme', restoreByList], ['Beta', restoreBySync]] as const) {
      const id = await add(company);
      await markDeleted(db, id, first, first);
      await restore(id);
      // The Trash clock stops with the restore: a job that is back on the board has no deletion date at all.
      expect(await row(id)).toMatchObject({ deletedAt: null, trashedAt: null });
      await markDeleted(db, id, new Date(later.getTime() + 1), later);
      expect(await row(id)).toMatchObject({ deletedAt: later, trashedAt: later });
      expect(await purgeExpiredJobs(db, new Date(first.getTime() + DELETE_AFTER))).toBe(0);
      expect(await purgeExpiredJobs(db, new Date(later.getTime() + DELETE_AFTER))).toBe(1);
    }
  });

  it('gives jobs already in Trash a full 90 days from the migration, and erases nothing on the first run', async () => {
    // The database as the release before this one left it: migrations 0000 to 0021 only.
    const folder = mkdtempSync(join(tmpdir(), 'trash-migration-'));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    mkdirSync(join(folder, 'meta'));
    const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'));
    const upTo = journal.entries.findIndex((entry: { tag: string }) => entry.tag === '0023_trash_purge');
    expect(upTo).toBeGreaterThan(0);
    journal.entries = journal.entries.slice(0, upTo);
    writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify(journal));
    for (const { tag } of journal.entries) copyFileSync(`drizzle/${tag}.sql`, join(folder, `${tag}.sql`));
    const memory = new PGlite();
    onTestFinished(() => memory.close());
    const old = drizzle(memory, { schema });
    await migrate(old, { migrationsFolder: folder });

    const deleted = new Date(Date.now() - 200 * DAY);
    const edited = new Date(deleted.getTime() - DAY);
    const insert = (id: string, deletedAt: Date | null, updatedAt: Date) => memory.query(
      `insert into jobs (id, company, title, location, url, url_key, source, notes, status, created_at, updated_at, deleted_at) values ($1, $2, 'Dev', '', '', '', '', '', 'saved', $3, $4, $5)`,
      [id, id, edited.toISOString(), updatedAt.toISOString(), deletedAt?.toISOString() ?? null],
    );
    await insert('old', deleted, deleted);
    const recent = new Date(Date.now() - 10 * DAY);
    await insert('recent', recent, edited);
    await insert('live', null, edited);

    const started = Date.now();
    await migrate(old, { migrationsFolder: 'drizzle' });
    const migrated = new Date((await old.select().from(schema.jobs).where(eq(schema.jobs.id, 'old')))[0].trashedAt!);
    expect(migrated.getTime()).toBeGreaterThanOrEqual(started - 1000);
    expect(migrated.getTime()).toBeLessThanOrEqual(Date.now());

    const rows = Object.fromEntries((await old.select().from(schema.jobs)).map((job) => [job.id, job]));
    // Every job already in Trash starts its 90 days at the migration; the delete and edit times are untouched for sync.
    expect(rows.old).toMatchObject({ deletedAt: deleted, updatedAt: deleted, trashedAt: migrated, purgedAt: null });
    expect(rows.recent).toMatchObject({ deletedAt: recent, updatedAt: edited, trashedAt: migrated });
    expect(rows.live).toMatchObject({ deletedAt: null, trashedAt: null });
    const trash = Object.fromEntries((await listTrash(old, migrated)).map((job) => [job.id, job.daysLeft]));
    expect(trash).toEqual({ old: 90, recent: 90 });

    // The first worker run after the deploy finds the 200-day-old job and erases nothing.
    expect(await purgeExpiredJobs(old)).toBe(0);
    expect(await purgeExpiredJobs(old, new Date(migrated.getTime() + DELETE_AFTER - 1))).toBe(0);
    expect((await old.select().from(schema.jobs).where(eq(schema.jobs.id, 'old')))[0]).toMatchObject({ company: 'old', purgedAt: null });

    // A job deleted after the migration counts its own 90 days, from the server's clock then.
    const deletedLater = new Date(migrated.getTime() + 30 * DAY);
    await markDeleted(old, 'live', deletedLater, deletedLater);
    expect(await purgeExpiredJobs(old, new Date(migrated.getTime() + DELETE_AFTER))).toBe(2);
    expect((await old.select().from(schema.jobs).where(eq(schema.jobs.id, 'live')))[0]).toMatchObject({ company: 'live', purgedAt: null });
    expect(await purgeExpiredJobs(old, new Date(deletedLater.getTime() + DELETE_AFTER - 1))).toBe(0);
    expect(await purgeExpiredJobs(old, new Date(deletedLater.getTime() + DELETE_AFTER))).toBe(1);
    expect((await old.select().from(schema.jobs).where(eq(schema.jobs.id, 'live')))[0]).toMatchObject({ company: '', purgedAt: expect.any(Date) });
  });

  it('treats existing mail as seen and backfills Gmail health on the reply marker migration', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'reply-marker-migration-'));
    onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
    mkdirSync(join(folder, 'meta'));
    const journal = JSON.parse(readFileSync('drizzle/meta/_journal.json', 'utf8'));
    const target = journal.entries.findIndex((entry: { tag: string }) => entry.tag.endsWith('_bumpy_sway'));
    expect(target).toBeGreaterThan(0);
    journal.entries = journal.entries.slice(0, target);
    writeFileSync(join(folder, 'meta/_journal.json'), JSON.stringify(journal));
    for (const { tag } of journal.entries) copyFileSync(`drizzle/${tag}.sql`, join(folder, `${tag}.sql`));
    const memory = new PGlite();
    onTestFinished(() => memory.close());
    const old = drizzle(memory, { schema });
    await migrate(old, { migrationsFolder: folder });

    const received = '2026-11-01T08:00:00Z';
    // The last completed history read or search, and a later run that read nothing.
    const listedAt = new Date('2026-11-30T09:00:00Z');
    const runAt = new Date('2026-12-01T09:00:00Z');
    await memory.exec(`
      INSERT INTO jobs (id, company, title, location, url, url_key, source, status, notes, applied_at, created_at, updated_at, deleted_at, trashed_at)
      VALUES
        ('live', 'Acme', 'Engineer', '', '', '', '', 'applied', '', '${received}', '${received}', '${received}', NULL, NULL),
        ('gone', 'Gone Co', 'Engineer', '', '', '', '', 'applied', '', '${received}', '${received}', '${received}', '${received}', '${received}');
      INSERT INTO emails (id, "from", subject, excerpt, received_at, kind, phrase, job_id, state)
      VALUES
        ('mail-pending', 'jobs@acme.example', 'Interview', '', '${received}', 'interview', '', 'live', 'pending'),
        ('mail-accepted', 'jobs@acme.example', 'Offer', '', '${received}', 'offer', '', 'live', 'accepted'),
        ('mail-deleted', 'jobs@gone.example', 'Received', '', '${received}', 'received', '', 'gone', 'accepted');
      INSERT INTO gmail_account (id, email, refresh_token, listed_until, last_run_at, problem)
      VALUES
        -- Reconnecting cleared the problem of a failed run: its empty problem proves nothing.
        ('reconnected', 'a@example.com', 'sealed', '${listedAt.toISOString()}', '${runAt.toISOString()}', ''),
        ('never-read', 'b@example.com', 'sealed', NULL, '${runAt.toISOString()}', ''),
        ('download-failed', 'c@example.com', 'sealed', '${listedAt.toISOString()}', '${runAt.toISOString()}', 'Gmail could not be reached. Trying again soon.'),
        ('signed-out', 'd@example.com', 'sealed', NULL, '${runAt.toISOString()}', 'Google disconnected Gmail. Connect it again below.');
    `);

    // This change and whatever came after it, which the current schema below expects.
    await migrate(old, { migrationsFolder: 'drizzle' });
    const db = drizzle(memory, { schema });

    // Mail and jobs that existed before the change are not "new since you looked".
    const cards = (await listJobCards(db)).map(jobCard);
    expect(cards.find((job) => job.id === 'live')!.newReplies).toBe(0);
    const views = await db.select().from(schema.jobViews).orderBy(schema.jobViews.jobId);
    expect(views.map((view) => view.jobId)).toEqual(['gone', 'live']);
    for (const view of views) expect(Math.abs(view.viewedAt.getTime() - Date.now())).toBeLessThan(60_000);

    // Filing time is known from now on; for old rows the closest known moment is delivery.
    const mail = await db.select({ id: schema.emails.id, filedAt: schema.emails.filedAt }).from(schema.emails).orderBy(schema.emails.id);
    expect(mail.map((email) => email.id)).toEqual(['mail-accepted', 'mail-deleted', 'mail-pending']);
    expect(mail.map((email) => email.filedAt.getTime())).toEqual(Array(3).fill(Date.parse(received)));

    // Only a completed read counts as a successful check, never a run or an empty problem alone.
    const accounts = await db.select({
      id: schema.gmailAccount.id, lastSuccessAt: schema.gmailAccount.lastSuccessAt, needsReauth: schema.gmailAccount.needsReauth,
    }).from(schema.gmailAccount).orderBy(schema.gmailAccount.id);
    expect(accounts).toEqual([
      { id: 'download-failed', lastSuccessAt: listedAt, needsReauth: false },
      { id: 'never-read', lastSuccessAt: null, needsReauth: false },
      { id: 'reconnected', lastSuccessAt: listedAt, needsReauth: false },
      { id: 'signed-out', lastSuccessAt: null, needsReauth: true },
    ]);

    // A job deleted before the change comes back without its old mail marked new.
    expect(await restoreJobs(db, ['gone'])).toEqual({ restored: ['gone'] });
    const restored = (await listJobCards(db)).map(jobCard).find((job) => job.id === 'gone')!;
    expect(restored).toMatchObject({ hasReplies: true, newReplies: 0 });
  });

  it('refuses a job with a deletion date but no Trash clock, or the other way round', async () => {
    const id = await add('Acme');
    await expect(db.update(schema.jobs).set({ deletedAt: new Date() }).where(eq(schema.jobs.id, id))).rejects.toThrow();
    await expect(db.update(schema.jobs).set({ trashedAt: new Date() }).where(eq(schema.jobs.id, id))).rejects.toThrow();
  });

  it('restores a job until it is erased, and never after', async () => {
    const id = await add('Acme');
    await deleteJob(db, id);
    expect(await restoreJobs(db, [id])).toEqual({ restored: [id] });
    await deleteJob(db, id);
    await purgeJobs(db, [id]);
    const erased = await row(id);

    expect(await restoreJobs(db, [id])).toEqual({ restored: [] });
    expect(await row(id)).toEqual(erased);
  });

  it('counts the 90 days from the server’s clock when a device’s clock is wrong', async () => {
    const now = new Date('2027-03-01T12:00:00Z');
    const device = (id: string, updatedAt: number) => ({ ...zebra, id, company: id, url: '', createdAt: now.getTime() - 400 * DAY, updatedAt, history: [] });
    // One device 200 days behind, one 200 days ahead, and a delete for a job the server never saw.
    const behind = now.getTime() - 200 * DAY;
    const ahead = now.getTime() + 200 * DAY;
    await mutateJob(db, { kind: 'upsert', job: device('behind', behind - DAY) }, now);
    await mutateJob(db, { kind: 'upsert', job: device('ahead', ahead - DAY) }, now);
    await mutateJob(db, { kind: 'delete', id: 'behind', updatedAt: behind }, now);
    await mutateJob(db, { kind: 'delete', id: 'ahead', updatedAt: ahead }, now);
    await mutateJob(db, { kind: 'delete', id: 'never-seen', updatedAt: behind }, now);

    // The device's time still decides whose edit is newer, and nothing else.
    for (const [id, updatedAt] of [['behind', behind], ['ahead', ahead], ['never-seen', behind]] as const) {
      expect(await row(id), id).toMatchObject({ deletedAt: now, updatedAt: new Date(updatedAt) });
    }
    // The clock that is behind doesn't erase its job on the next tick, and the one ahead isn't kept for ever.
    expect(await purgeExpiredJobs(db, now)).toBe(0);
    expect(await purgeExpiredJobs(db, new Date(now.getTime() + DELETE_AFTER - 1))).toBe(0);
    expect(await purgeExpiredJobs(db, new Date(now.getTime() + DELETE_AFTER))).toBe(3);
  });

  it.each([
    ['deleteJob', async (id: string) => { await deleteJob(db, id); }],
    ['deleteJobs', async (id: string) => { await deleteJobs(db, [id]); }],
    ['softDeleteJob', async (id: string) => {
      await softDeleteJob(db, id, (await row(id)).revision);
    }],
    ['undoAddedFound', async (id: string) => {
      await db.insert(schema.emails).values({
        id: 'found-mail', from: 'HR <jobs@initech.example>', subject: 'Thanks', excerpt: '', receivedAt: new Date('2026-12-01'),
        kind: 'received', phrase: '', company: 'Initech', state: 'found',
      });
      const { added } = await addFoundGroups(db, [{ ids: ['found-mail'], company: 'Initech', role: 'Developer' }]);
      id = added[0].jobId;
      await db.update(schema.jobs).set({ updatedAt: new Date(Date.now() + 200 * DAY) }).where(eq(schema.jobs.id, id));
      await undoAddedFound(db, added);
      return id;
    }],
  ])('sets deletedAt from the server’s clock in %s, whatever the job’s update time says', async (_name, remove) => {
    const id = await add('Acme');
    // A job last edited by a device whose clock is 200 days ahead: updating bumps past that time.
    const ahead = new Date(Date.now() + 200 * DAY);
    await db.update(schema.jobs).set({ updatedAt: ahead }).where(eq(schema.jobs.id, id));
    const before = Date.now();

    const found = await remove(id);

    const gone = await row(typeof found === 'string' ? found : id);
    expect(gone.deletedAt!.getTime()).toBeGreaterThanOrEqual(before);
    expect(gone.deletedAt!.getTime()).toBeLessThanOrEqual(Date.now());
    // Sync still orders it after every earlier edit.
    if (typeof found !== 'string') expect(gone.updatedAt.getTime()).toBeGreaterThan(ahead.getTime());
  });

  it('logs how many jobs the worker erased, and nothing when there were none', async () => {
    const lines = vi.spyOn(console, 'log').mockImplementation(() => {});
    onTestFinished(() => lines.mockRestore());
    const id = await add('Acme');
    await markDeleted(db, id, new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'));
    const logged = () => lines.mock.calls.map(([line]) => JSON.parse(String(line)))
      .filter((entry) => entry.event === 'worker.purged');

    expect(await purgeDueJobs(db, new Date('2026-01-01T00:00:00Z'))).toBe(0);
    expect(logged()).toEqual([]);
    expect(await purgeDueJobs(db, new Date('2026-04-02T00:00:00Z'))).toBe(1);
    expect(logged()).toEqual([expect.objectContaining({ level: 'info', service: 'worker', erased: 1 })]);
    expect(await purgeDueJobs(db, new Date('2026-04-03T00:00:00Z'))).toBe(0);
    expect(logged()).toHaveLength(1);
  });

  it('takes the writeJobs lock, then the job, the downloaded mail and emails, when it erases and when it stores an email', async () => {
    const id = await add('Acme');
    await db.insert(schema.gmailMessages).values({ id: 'm-order', receivedAt: rejection.receivedAt, fetchedAt: rejection.receivedAt });
    queries.length = 0;
    await fileEmail(db, { ...rejection, id: 'm-order' }, byWords, { cached: true });
    const first = (pattern: RegExp) => queries.findIndex((query) => pattern.test(query));
    const stored = [
      first(/pg_advisory_xact_lock/), first(/from "jobs" where .* for share/),
      first(/from "gmail_messages" where .* for share/), first(/insert into "emails"/),
    ];
    expect(stored.every((at) => at >= 0), queries.join('\n')).toBe(true);
    expect(stored).toEqual([...stored].sort((a, b) => a - b));

    await deleteJob(db, id);
    queries.length = 0;
    await purgeJobs(db, [id]);
    const erased = [
      first(/from "jobs" where .* for update/), first(/insert into "gmail_messages"/), first(/delete from "emails"/),
    ];
    expect(erased.every((at) => at >= 0), queries.join('\n')).toBe(true);
    expect(erased).toEqual([...erased].sort((a, b) => a - b));
  });

  it('files no email from a cached message whose row was erased', async () => {
    await add('Acme');
    await db.insert(schema.gmailMessages).values({
      id: 'erased', from: rejection.from, subject: rejection.subject, text: rejection.text,
      receivedAt: rejection.receivedAt, fetchedAt: rejection.receivedAt, erasedAt: rejection.receivedAt,
    });

    expect(await fileEmail(db, { ...rejection, id: 'erased' }, byWords, { cached: true })).toBe('duplicate');
    const judge = vi.fn<Judge>(async (input) => byWords(input));
    expect(await rematchCached(db, rejection.receivedAt, judge)).toBe(0);
    expect(await discoverCached(db, judge, 40, rejection.receivedAt)).toMatchObject({ checked: 0 });
    expect(judge).not.toHaveBeenCalled();
    expect(await discoverCached(db, byWords, 40, rejection.receivedAt)).toEqual({ checked: 0, found: 0, left: 0 });
    expect(await db.$count(schema.emails)).toBe(0);
  });

  it('files nothing from a message that was erased with another job after it was loaded', async () => {
    const acme = await add('Acme');
    await add('Globex');
    await db.insert(schema.gmailMessages).values({
      id: 'm1', from: 'HR <jobs@globex.example>', subject: 'Globex', text: rejection.text,
      receivedAt: rejection.receivedAt, fetchedAt: rejection.receivedAt,
    });
    // After the message was loaded for Globex, something else filed it under Acme, and Acme was erased.
    const judge: Judge = async (input) => {
      await db.insert(schema.emails).values({
        id: 'm1', from: input.from, subject: input.subject, excerpt: 'Globex excerpt', receivedAt: rejection.receivedAt,
        kind: 'rejected', phrase: '', jobId: acme, state: 'pending',
      });
      await deleteJob(db, acme);
      await purgeJobs(db, [acme]);
      return byWords(input);
    };

    await fileEmail(db, { ...rejection, id: 'm1', from: 'HR <jobs@globex.example>', subject: 'Globex' }, judge, { cached: true });

    expect(await db.$count(schema.emails)).toBe(0);
    expect(await db.select().from(schema.gmailMessages)).toEqual([expect.objectContaining({ id: 'm1', from: '', text: '' })]);
  });

  const goneMeanwhile = [
    ['erased', async (id: string) => { await deleteJob(db, id); await purgeJobs(db, [id]); }],
    ['moved to Trash', async (id: string) => { await deleteJob(db, id); }],
  ] as const;

  it.each(goneMeanwhile)('files nothing under a job %s while a rematch was reading its email', async (_name, lose) => {
    const acme = await add('Acme');
    await db.insert(schema.gmailMessages).values({
      id: 'm1', from: rejection.from, subject: rejection.subject, text: rejection.text,
      receivedAt: rejection.receivedAt, fetchedAt: rejection.receivedAt,
    });
    const judge: Judge = async (input) => { await lose(acme); return byWords(input); };

    expect(await rematchCached(db, rejection.receivedAt, judge)).toBe(0);

    expect(await db.$count(schema.emails)).toBe(0);
  });

  it.each(goneMeanwhile)('links no found application to a job %s between the match and the link', async (_name, lose) => {
    const acme = await add('Acme');
    await db.insert(schema.emails).values({
      id: 'earlier', from: 'HR <jobs@acme.de>', subject: 'Thanks', excerpt: 'Acme', receivedAt: rejection.receivedAt,
      kind: 'received', phrase: '', company: 'Acme', state: 'found',
    });
    const transaction = db.transaction.bind(db);
    // The rematch has matched the email to the job. The job goes before the transaction that links them begins.
    const spy = vi.spyOn(db, 'transaction').mockImplementationOnce(async (run, config) => {
      spy.mockRestore();
      await lose(acme);
      return transaction(run, config);
    });
    onTestFinished(() => spy.mockRestore());

    expect(await rematchCached(db, rejection.receivedAt)).toBe(0);

    expect((await row(acme)).deletedAt).not.toBeNull();
    expect(await db.select().from(schema.emails)).toEqual([expect.objectContaining({ state: 'found', jobId: null })]);
  });

  it('takes the writeJobs lock, then the job, before it links a found application to it', async () => {
    const acme = await add('Acme');
    await db.insert(schema.emails).values({
      id: 'earlier', from: 'HR <jobs@acme.de>', subject: 'Thanks', excerpt: 'Acme', receivedAt: rejection.receivedAt,
      kind: 'received', phrase: '', company: 'Acme', state: 'found',
    });
    queries.length = 0;

    expect(await rematchCached(db, rejection.receivedAt)).toBe(1);

    const at = [/pg_advisory_xact_lock/, /from "jobs" where .* for share/, /update "emails"/]
      .map((pattern) => queries.findIndex((query) => pattern.test(query)));
    expect(at[0], queries.join('\n')).toBeGreaterThanOrEqual(0);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    expect(at[1]).toBeGreaterThan(at[0]);
    expect(await db.select().from(schema.emails)).toEqual([expect.objectContaining({ state: 'pending', jobId: acme })]);
  });

  it('sends an undone reply back to no job when the one it came from has been erased', async () => {
    const [from, to] = [await add('Acme'), await add('Globex')];
    await db.insert(schema.emails).values({
      id: 'reply', from: 'HR <jobs@example.com>', subject: 'Hello', excerpt: '', receivedAt: rejection.receivedAt,
      kind: 'received', phrase: '', jobId: from, state: 'pending',
    });
    const { accepted } = await acceptReplies(db, [{ emailId: 'reply', jobId: to, status: null }]);
    await deleteJob(db, from);
    await purgeJobs(db, [from]);

    expect(await undoAcceptedReplies(db, accepted)).toEqual({ restored: 1 });

    expect(await db.select().from(schema.emails)).toEqual([expect.objectContaining({ state: 'pending', jobId: null })]);
  });

  it('erases only jobs that are still deleted, and only the ones asked for', async () => {
    const [live, other, gone] = [await add('Live'), await add('Other'), await add('Gone')];
    await deleteJobs(db, [other, gone]);

    expect(await purgeJobs(db, [live, gone])).toBe(1);

    expect(await row(live)).toMatchObject({ company: 'Live', deletedAt: null, purgedAt: null });
    expect(await row(other)).toMatchObject({ company: 'Other', purgedAt: null });
    expect(await listTrash(db)).toMatchObject([{ id: other }]);
  });

  it('changes nothing when run again', async () => {
    await seedZebra();
    await deleteJob(db, zebra.id);
    expect(await purgeJobs(db, [zebra.id])).toBe(1);
    const once = await everything();

    expect(await purgeJobs(db, [zebra.id])).toBe(0);
    expect(await purgeExpiredJobs(db, new Date(Date.now() + 2 * DELETE_AFTER))).toBe(0);
    expect(await everything()).toBe(once);
  });

  it('erases nothing when one of its writes fails', async () => {
    db.markSchemaMutating();
    await seedZebra();
    await deleteJob(db, zebra.id);
    // The job row is written last, after everything that hangs off it.
    await db.execute(sql`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`);
    await db.execute(sql`create trigger refuse before update on jobs for each row execute function refuse()`);
    const before = await everything();

    await expect(purgeJobs(db, [zebra.id])).rejects.toThrow();

    expect(await everything()).toBe(before);
  });

  it('erases more than one batch in one run', async () => {
    const ids = Array.from({ length: PURGE_BATCH + 1 }, (_, n) => `marker-${n}`);
    for (const id of ids) await mutateJob(db, { kind: 'delete', id, updatedAt: 1000 }, new Date(1000));

    expect(await purgeExpiredJobs(db)).toBe(ids.length);
    expect(await db.$count(schema.jobs, sql`${schema.jobs.purgedAt} is null`)).toBe(0);
  });

  it('takes no change to an erased job from any device, and tells each to drop it', async () => {
    await seedZebra();
    await deleteJob(db, zebra.id);
    const { cursor } = await pullChanges(db, 0);
    await purgeJobs(db, [zebra.id]);
    const pulled = await pullChanges(db, cursor);
    expect(pulled.changes).toEqual([{ kind: 'delete', id: zebra.id }]);
    const erased = await everything();

    const newer = Date.now() + DAY;
    const attempts: SyncMutation[] = [
      // An old device: its copy from before the delete.
      { kind: 'upsert', job: zebra },
      // A device that edited offline after the delete, which would otherwise bring the job back.
      { kind: 'upsert', job: { ...zebra, updatedAt: newer, history: [{ status: 'interviewing', at: newer }] } },
      { kind: 'upsert', job: { ...zebra, id: 'zebra-second-browser', updatedAt: newer } },
      { kind: 'status', id: zebra.id, status: 'offer', updatedAt: newer },
      { kind: 'status', id: zebra.id, status: 'offer', updatedAt: sent + 5 },
      { kind: 'delete', id: zebra.id, updatedAt: newer },
    ];
    for (const mutation of attempts) {
      expect(await mutateJob(db, mutation)).toEqual({ kind: 'delete', id: zebra.id });
    }

    expect(await everything()).toBe(erased);
    expect((await pullChanges(db, pulled.cursor)).changes).toEqual([]);
  });

  it('keeps an erased job erased when the stored queue of an old install is replayed', async () => {
    // Frozen: never edit this file.
    const queue = (JSON.parse(readFileSync('../tests/fixtures/sync-mutations.json', 'utf8')) as unknown[])
      .map((mutation) => syncMutation.parse(mutation));
    for (const mutation of queue) await mutateJob(db, mutation);
    await deleteJob(db, 'job-1');
    expect(await purgeJobs(db, ['job-1', 'job-2'])).toBe(2);
    const erased = await everything();

    const answers = [];
    for (const mutation of queue) answers.push(await mutateJob(db, mutation));

    expect(answers).toEqual(['job-1', 'job-2', 'job-1', 'job-2'].map((id) => ({ kind: 'delete', id })));
    expect(await everything()).toBe(erased);
  });

  it('adds nothing back when a backup from before the delete is imported', async () => {
    await seedZebra();
    const file = backupJobs.parse(JSON.parse(exportJson(await exportJobs(db), new Date())).applications);
    await deleteJob(db, zebra.id);
    await purgeJobs(db, [zebra.id]);
    const erased = await everything();

    // Under the job's own id, and under the id another browser knew it by.
    const both = [...file, ...file.map((job) => ({ ...job, id: 'zebra-second-browser' }))];
    expect(await importJobs(db, both)).toEqual({ added: 0, skipped: 2, filled: 0 });
    expect(await everything()).toBe(erased);
  });

  it('keeps the invitation query out of the extension sync and MCP job details', async () => {
    const id = await addJob(db, { ...blank, company: 'Acme', title: 'Developer' }, 'applied').then((job) => job.id);
    await db.insert(schema.gmailMessages).values({
      id: 'invite-mail', from: 'Anna <anna@example.test>', subject: 'Interview', text: 'Interview',
      receivedAt: new Date('2026-12-01'), fetchedAt: new Date('2026-12-01'),
    });
    await db.insert(schema.emails).values({
      id: 'invite-mail', jobId: id, from: 'Anna <anna@example.test>', subject: 'Interview', excerpt: 'Interview',
      receivedAt: new Date('2026-12-01'), kind: 'interview', phrase: '', state: 'accepted',
    });
    await db.insert(schema.interviewInvitations).values({
      uid: 'secret-uid', messageId: 'invite-mail', sequence: 0, method: 'REQUEST',
      startsAt: new Date('2026-12-15T13:30:00Z'), title: 'Private invitation title', organizer: 'Private organizer',
    });
    await db.insert(schema.interviewInvitationDecisions).values({
      jobId: id, uid: 'secret-uid', appliedStart: new Date('2026-12-15T13:30:00Z'),
      appliedMessageId: 'invite-mail', appliedSequence: 0, appliedReceivedAt: new Date('2026-12-01'),
    });
    const pulled = await pullChanges(db, 0);
    expect(JSON.stringify(pulled)).not.toMatch(/secret-uid|Private invitation|Private organizer/);
    const detail = await import('@/lib/mcp/jobs').then((mcp) => mcp.readJob(db, id));
    expect(JSON.stringify(detail)).not.toMatch(/secret-uid|Private invitation|Private organizer/);
  });

  it('files no email under an erased job from a page drawn before', async () => {
    const id = await add('Acme');
    await db.insert(schema.emails).values({
      id: 'late', from: 'HR <jobs@example.com>', subject: 'Offer', excerpt: '', receivedAt: new Date('2026-12-01'),
      kind: 'offer', phrase: '', state: 'pending',
    });
    await deleteJob(db, id);
    await purgeJobs(db, [id]);

    await acceptEmail(db, 'late', id, 'offer');

    expect(await db.select().from(schema.emails)).toEqual([expect.objectContaining({ state: 'pending', jobId: null })]);
    expect(await db.$count(schema.statusEvents)).toBe(0);
  });

  it('files no email under a job in Trash from a page drawn before', async () => {
    const id = await add('Acme');
    await db.insert(schema.emails).values({
      id: 'late', from: 'HR <jobs@example.com>', subject: 'Offer', excerpt: '', receivedAt: new Date('2026-12-01'),
      kind: 'offer', phrase: '', state: 'pending',
    });
    await deleteJob(db, id);

    await acceptEmail(db, 'late', id, 'offer');

    expect(await db.select().from(schema.emails)).toEqual([expect.objectContaining({ state: 'pending', jobId: null })]);
    expect(await row(id)).toMatchObject({ status: 'applied' });
  });

  it('lists deleted jobs that have something to restore, in one narrow query, and counts them in SQL', async () => {
    const [first, second, purged] = [await add('First'), await add('Second'), await add('Purged')];
    await add('Live');
    await markDeleted(db, first, new Date('2027-01-01T00:00:00Z'), new Date('2027-01-01T00:00:00Z'));
    await markDeleted(db, second, new Date('2027-01-02T00:00:00Z'), new Date('2027-01-02T00:00:00Z'));
    await markDeleted(db, purged, new Date('2027-01-03T00:00:00Z'), new Date('2027-01-03T00:00:00Z'));
    await purgeJobs(db, [purged]);
    // A sync marker for a job the server never saw has nothing to show.
    await mutateJob(db, { kind: 'delete', id: 'never-seen', updatedAt: 1000 });
    queries.length = 0;

    expect(await listTrash(db)).toMatchObject([{ id: second }, { id: first }]);
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/"(notes|posting_text|company_meta|requirements|tasks)"/);
    queries.length = 0;
    expect(await trashCount(db)).toBe(2);
    expect(queries).toEqual([expect.stringMatching(/^select count\(\*\)/i)]);
  });
});
