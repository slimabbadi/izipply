import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import fc from 'fast-check';
import { testDatabase } from './fixtures/database';
import { expectStatusTimelineInvariant, statusTimelineMismatches } from './fixtures/timeline';
import { eq, getTableColumns, is, sql } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import type { PgColumn } from 'drizzle-orm/pg-core';
import * as schema from '@/lib/db/schema';
import { acceptProposal, dismissProposals, pendingProposalCount, pendingProposals, proposeAddJob, proposeDeleteJob, proposeEditJob } from '@/lib/mcp/proposals';
import { ERASED_CHILDREN, ERASED_COLUMNS, KEPT_CHILDREN, listTrash, PURGE_BATCH, purgeDueJobs, purgeExpiredJobs, purgeJobs, TOMBSTONE_COLUMNS, trashCount } from '@/lib/purge-jobs';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { softDeleteJob } from '@/lib/mcp/jobs';
import { acceptReplies, addFoundGroups, deleteJobs, ignoreEmails, moveJobs, restoreIgnored, restoreIgnoredFound, restoreJobs, revertMoves, undoAcceptedReplies, undoAddedFound } from '@/lib/bulk';
import { acceptEmail, addFound, contradicts, discoverCached, fileEmail, foundApplications, foundEmailEvidence, ignoredApplications, pendingEmailCount, pendingEmails, rejudgePending, rematchCached } from '@/lib/emails';
import { guessCompany, guessRole } from '@/lib/guess';
import { GMAIL_STALE_MS, forgetAccount, gmailHealth, gmailHealthRow, gmailSettingsRow, saveAccount, saveWatch, seal, unseal } from '@/lib/gmail-account';
import type { GmailClient } from '@/lib/gmail-sync';
import { DOWNLOADS_PER_RUN, GmailProblem, HistoryGone, pruneExpired, syncGmail } from '@/lib/gmail-sync';
import { gmailMessage, readGmail } from '@/lib/gmail';
import type { Judge, Verdict } from '@/lib/judge';
import { availableJudges, byWords, chooseJudge, chosenJudge, sortingSettings, storeSortingSettings } from '@/lib/judge';
import { emptyWordRules, ruleIssues, sanitizeWordRules, type WordRules } from '@/lib/word-rules';
import { findMeaning, isNoise } from '@/lib/keywords';
import { dayMoment, dayOf } from '@/lib/dates';
import { COMPANY_LIMIT, addJob, backupJobs, companyOptions, correctImportedAppliedDate, deleteJob, getJob, importJobs, importedAppliedEvent, jobCard, jobInput, latestStatusChange, listJobCards, listJobs, markDeleted, markJobViewed, markNoResponses, reopenNoResponses, retimeResponseEvent, setStatus, similarJobs, supersededEvents, undoNoResponses, undoStatusChange, updateJob } from '@/lib/jobs';
import { analytics, weekJobs } from '@/lib/analytics';
import { norm } from '@shared/text';
import { respondToInvitation } from '@/lib/invitations';
import { activityInput, addActivity, checkKindTime, completeActivity, deleteActivity, dueActivities, listJobActivities, reopenActivity, updateActivity, type ActivityInput } from '@/lib/activities';
import { calendarItems, exportCalendarEntries, importCalendarEntries, listCalendarJobs } from '@/lib/calendar';
import { exportEffortEntries, importEffortEntries } from '@/lib/efforts';
import { homeLayout, recentEvents, resetHomeLayout, saveHomeLayout } from '@/lib/home';
import { HOME_WIDGET_IDS, groupHomeEvents, mergeHomeLayout, parseHomeLayout } from '@/lib/home-layout';
import { readJobReference, saveJobReference } from '@/lib/references';
import { addPrepNote, deletePrepNote, listPrepNotes, prepNoteInput, updatePrepNote } from '@/lib/prep';
import { parseJobReference, postingFor } from '@/lib/job-reference';
import type { JobReference } from '@/lib/job-reference';
import { exportJobs, exportJson } from '@/lib/export';
import { waitingNotifications } from '@/lib/notifications';
import { eventKey } from '@/lib/whats-new';
import { mutateJob, pullChanges } from '@/lib/sync-jobs';
import { syncMutation } from '@shared/sync-protocol';
import type { SyncMutation } from '@shared/sync-protocol';
import { createDeviceToken, lastBrowserSync, listDeviceTokens, revokeDeviceToken, verifyDeviceToken } from '@/lib/device-tokens';
import { readFollowUpTemplates, importFollowUpTemplates, saveFollowUpTemplates, storedFollowUpTemplates } from '@/lib/template-store';
import { DEFAULT_FOLLOW_UP_TEMPLATES } from '@/lib/templates';
import { calendarDay } from '@shared/calendar-day';
import type { Application, Status } from '@shared/types';

const queries: string[] = [];
const db = testDatabase(queries);
// Every write path exercised below has to keep applied events on the job's applied day.
afterEach(() => expectStatusTimelineInvariant(db));

const blank = { company: '', title: '', location: '', url: '', notes: '', appliedAt: null };
const add = async (company: string, title = 'Developer', status: 'applied' | 'saved' = 'applied') =>
  (await addJob(db, { ...blank, company, title }, status)).id;
const rejection = {
  id: 'm1',
  from: 'HR <jobs@acme.de>',
  subject: 'Ihre Bewerbung',
  text: 'Wir haben uns für andere Kandidaten entschieden.',
  receivedAt: new Date('2026-12-01'),
};

describe('jobs', () => {
  it('loads one narrow job-list query with only linked reply metadata', async () => {
    const id = await add('Acme');
    const otherId = await add('Other');
    const receivedAt = new Date('2027-01-01T08:00:00Z');
    await db.insert(schema.emails).values([
      { id: 'pending', jobId: id, subject: 'Offer', state: 'pending', kind: 'offer', wordsKind: 'interview', receivedAt, from: '', excerpt: 'private excerpt', phrase: '' },
      { id: 'ignored', jobId: id, subject: 'Ignored', state: 'ignored', kind: 'received', receivedAt, from: '', excerpt: '', phrase: '' },
    ]);
    queries.length = 0;

    const cards = (await listJobCards(db)).map(jobCard);
    expect(cards.find((job) => job.id === id)).toMatchObject({
      text: ['Offer'], hasReplies: true, disputed: true, receivedAt: receivedAt.getTime(),
    });
    expect(cards.find((job) => job.id === otherId)).toMatchObject({ text: [], hasReplies: false, disputed: false });
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/"(excerpt|revision|url_key|posting_text|company_meta|requirements|tasks)"/);
  });

  it('marks a reply as new until the owner opens the job, and never touches its state', async () => {
    const id = await add('Acme');
    const receivedAt = new Date('2026-12-01T08:00:00Z');
    await db.insert(schema.emails).values({
      id: 'first', jobId: id, subject: 'Re: application', state: 'pending', kind: 'received',
      receivedAt, filedAt: receivedAt, from: '', excerpt: '', phrase: '',
    });
    const card = async () => (await listJobCards(db)).map(jobCard).find((job) => job.id === id)!;
    const unseen = async () => (await getJob(db, id))!.emails.filter((email) => email.unseen).map((email) => email.id);
    expect((await card()).newReplies).toBe(1);
    expect(await unseen()).toEqual(['first']);

    // Opening the job clears the marker. The email stays waiting and the status stays as it was.
    expect(await markJobViewed(db, id, new Date('2026-12-02T08:00:00Z'))).toBe(true);
    expect((await card()).newReplies).toBe(0);
    expect(await unseen()).toEqual([]);
    expect((await getJob(db, id))!.job.status).toBe('applied');
    expect(await db.select({ state: schema.emails.state }).from(schema.emails).where(eq(schema.emails.id, 'first')))
      .toEqual([{ state: 'pending' }]);

    // Mail found after the visit counts again.
    await db.insert(schema.emails).values({
      id: 'second', jobId: id, subject: 'Interview invitation', state: 'pending', kind: 'interview',
      receivedAt: new Date('2026-12-03T08:00:00Z'), filedAt: new Date('2026-12-03T08:00:00Z'),
      from: '', excerpt: '', phrase: '',
    });
    expect((await card()).newReplies).toBe(1);
    // A job that is no longer on the list is left alone.
    expect(await markJobViewed(db, 'gone', new Date())).toBe(false);
  });

  const newReplies = async (id: string) => (await listJobCards(db)).map(jobCard).find((job) => job.id === id)!.newReplies;
  const reply = (id: string, jobId: string | null, filed: string, state: 'pending' | 'found' | 'accepted' = 'pending') => ({
    id, jobId, subject: id, state, kind: 'received' as const, receivedAt: new Date(filed), filedAt: new Date(filed),
    from: '', excerpt: '', phrase: '',
  });

  it('never moves the seen mark backward, whichever order the visits arrive in', async () => {
    const id = await add('Acme');
    await db.insert(schema.emails).values([reply('first', id, '2026-12-01T08:00:00Z'), reply('second', id, '2026-12-02T08:00:00Z')]);
    await markJobViewed(db, id, new Date('2026-12-02T08:00:00Z'));
    // A slower request from an older page lands afterwards.
    await markJobViewed(db, id, new Date('2026-12-01T08:00:00Z'));
    expect(await newReplies(id)).toBe(0);
    const [view] = await db.select().from(schema.jobViews);
    expect(view!.viewedAt).toEqual(new Date('2026-12-02T08:00:00Z'));
  });

  it('clears a reply with the filing time the job page read, however finely Postgres timed it', async () => {
    const id = await add('Acme');
    // Postgres times to the microsecond and a Date holds milliseconds, so the column must not keep
    // more than the job page can send back.
    await db.insert(schema.emails).values({
      ...reply('fine', id, '2026-12-01T08:00:00Z'), filedAt: sql`'2026-12-01T08:00:00.123456Z'::timestamptz`,
    });
    const [shown] = (await getJob(db, id))!.emails;
    await markJobViewed(db, id, shown!.filedAt);
    expect(await newReplies(id)).toBe(0);
  });

  it('counts exactly the linked states the job page shows', async () => {
    const id = await add('Acme');
    const filedAt = new Date('2026-12-01T08:00:00Z');
    await db.insert(schema.emails).values([
      ...schema.LINKED_EMAIL_STATES.map((state) => ({
        id: `linked-${state}`, jobId: id, subject: `A ${state} email`, state, kind: 'received' as const,
        receivedAt: filedAt, filedAt, from: '', excerpt: '', phrase: '',
      })),
      { id: 'ignored', jobId: id, subject: 'Ignored', state: 'ignored' as const, kind: 'received' as const, receivedAt: filedAt, filedAt, from: '', excerpt: '', phrase: '' },
    ]);

    const card = (await listJobCards(db)).map(jobCard).find((job) => job.id === id)!;
    const shown = (await getJob(db, id))!.emails;
    expect(card.newReplies).toBe(schema.LINKED_EMAIL_STATES.length);
    // Every state the marker counts is on the job page; what it does not count is not there.
    expect(new Set(shown.map((email) => email.state))).toEqual(new Set(schema.LINKED_EMAIL_STATES));
    expect(shown.map((email) => email.id).sort()).toEqual(schema.LINKED_EMAIL_STATES.map((state) => `linked-${state}`).sort());
  });

  it('counts when the reply was found, not when it arrived', async () => {
    const id = await add('Acme');
    await markJobViewed(db, id, new Date('2026-12-10T00:00:00Z'));
    await db.insert(schema.emails).values([
      // An old email a later search reached: received before the visit, found after it.
      {
        id: 'found-later', jobId: id, subject: 'Old reply, found late', state: 'pending', kind: 'interview',
        receivedAt: new Date('2026-11-01T08:00:00Z'), filedAt: new Date('2026-12-11T08:00:00Z'),
        from: '', excerpt: '', phrase: '',
      },
      // A reply that was already there when the owner looked stays quiet.
      {
        id: 'found-before', jobId: id, subject: 'Seen already', state: 'accepted', kind: 'offer',
        receivedAt: new Date('2026-11-20T08:00:00Z'), filedAt: new Date('2026-12-09T08:00:00Z'),
        from: '', excerpt: '', phrase: '',
      },
    ]);
    const card = (await listJobCards(db)).map(jobCard).find((job) => job.id === id)!;
    expect(card.newReplies).toBe(1);
  });

  it('clears only through the filing time the page showed, keeping a later reply new', async () => {
    const id = await add('Acme');
    await db.insert(schema.emails).values([
      reply('shown', id, '2026-12-01T08:00:00Z'),
      reply('later', id, '2026-12-02T08:00:00Z'),
    ]);
    await markJobViewed(db, id, new Date('2026-12-01T08:00:00Z'));
    expect(await newReplies(id)).toBe(1);
    const [later] = (await getJob(db, id))!.emails.filter((email) => email.id === 'later');
    expect(later!.unseen).toBe(true);
  });

  it('leaves no marker on a job the owner just acted on', async () => {
    const unread = async (id: string) => (await listJobCards(db)).map(jobCard).find((job) => job.id === id)!.newReplies;
    const filedAt = new Date('2026-12-01T08:00:00Z');
    const mail = (id: string, jobId: string | null, state: 'pending' | 'found') => ({
      id, jobId, subject: id, state, kind: 'received' as const, receivedAt: filedAt, filedAt, from: '', excerpt: '', phrase: '',
    });

    // One reply accepted on its own.
    const single = await add('Single');
    await db.insert(schema.emails).values(mail('m-single', single, 'pending'));
    await acceptEmail(db, 'm-single', single, null);
    expect(await unread(single)).toBe(0);

    // Several replies accepted together.
    const several = await add('Several');
    await db.insert(schema.emails).values(mail('m-several', several, 'pending'));
    await acceptReplies(db, [{ emailId: 'm-several', jobId: several, status: null }]);
    expect(await unread(several)).toBe(0);

    // A found application added to the board.
    await db.insert(schema.emails).values(mail('m-found', null, 'found'));
    const added = (await addFound(db, ['m-found'], 'Foundco', 'Engineer'))!;
    expect(await unread(added)).toBe(0);
  });

  const acceptances = [
    ['one reply on its own', 'pending', (jobId: string) => acceptEmail(db, 'acted', jobId, null)],
    ['replies together', 'pending', (jobId: string) => acceptReplies(db, [{ emailId: 'acted', jobId, status: null }])],
    ['a found application', 'found', () => addFound(db, ['acted'], 'Acme', 'Developer')],
  ] as const;

  it.each(acceptances)('keeps another reply marked when the owner accepts %s', async (_, state, accept) => {
    // The other reply arrived after the one acted on, then before it: neither may be cleared.
    for (const [other, left] of [['2026-12-03T08:00:00Z', 1], ['2026-12-01T08:00:00Z', 2]] as const) {
      await db.delete(schema.emails);
      await db.delete(schema.jobViews);
      const id = await add('Acme');
      await db.insert(schema.emails).values([
        reply('acted', state === 'found' ? null : id, '2026-12-02T08:00:00Z', state),
        reply('other', id, other),
      ]);
      await accept(id);
      expect(await db.select({ jobId: schema.emails.jobId }).from(schema.emails).where(eq(schema.emails.id, 'acted')))
        .toEqual([{ jobId: id }]);
      // With an older reply still unseen, the mark stops short of it, so the job stays marked.
      expect(await newReplies(id)).toBe(left);
    }
  });

  it('marks a found email as new when a later check first links it to a job', async () => {
    await db.insert(schema.emails).values({
      ...reply('late', null, '2026-12-01T08:00:00Z', 'found'), company: 'Latelink', from: 'jobs@latelink.de',
    });
    const id = await add('Latelink');
    await markJobViewed(db, id, new Date('2026-12-05T00:00:00Z'));
    expect(await newReplies(id)).toBe(0);
    expect(await rematchCached(db, new Date('2026-12-06T00:00:00Z'))).toBe(1);
    expect(await newReplies(id)).toBe(1);
  });

  it('files nothing under a job deleted since the page was drawn, one reply or many', async () => {
    const id = await add('Acme');
    await db.insert(schema.emails).values(reply('stale', null, '2026-12-01T08:00:00Z'));
    await deleteJob(db, id);
    await acceptEmail(db, 'stale', id, 'offer');
    expect(await acceptReplies(db, [{ emailId: 'stale', jobId: id, status: 'offer' }])).toEqual({ accepted: [], skipped: 1 });
    expect(await db.select({ state: schema.emails.state, jobId: schema.emails.jobId }).from(schema.emails))
      .toEqual([{ state: 'pending', jobId: null }]);
    expect(await db.select().from(schema.jobViews)).toEqual([]);
  });

  it('accepts replies without reading their contents', async () => {
    const id = await add('Acme');
    await db.insert(schema.emails).values([reply('one', id, '2026-12-01T08:00:00Z'), reply('two', id, '2026-12-01T09:00:00Z')]);
    queries.length = 0;
    await acceptEmail(db, 'one', id, null);
    await acceptReplies(db, [{ emailId: 'two', jobId: id, status: null }]);
    const touched = queries.filter((query) => /"emails"/.test(query));
    expect(touched.length).toBeGreaterThan(0);
    for (const query of touched) expect(query).not.toMatch(/"(excerpt|from|subject|reason)"|refresh_token/);
    expect(queries.filter((query) => /^select .* from "emails" where/.test(query)))
      .toEqual([expect.stringMatching(/^select "id", "job_id" from "emails"/)]);
    expect(queries.filter((query) => /^update "emails"/.test(query))).toEqual([
      expect.stringMatching(/returning "received_at"$/), expect.stringMatching(/returning "received_at"$/),
    ]);
  });

  it('does not add the same posting twice', async () => {
    const first = await addJob(db, { ...blank, company: 'A', url: 'https://x.io/jobs/1' }, 'saved');
    const second = await addJob(db, { ...blank, company: 'B', url: 'https://www.x.io/jobs/1/apply' }, 'saved');
    expect(second).toEqual({ id: first.id, existed: true });
  });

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

  it('keeps tags, favourite, salary and arrangement when a save leaves them out, and clears them on purpose', async () => {
    const id = (await addJob(db, {
      ...blank, company: 'Kake', title: 'Dev', salary: '90k €', arrangement: 'hybrid',
      tags: ['Frontend', 'Berlin'], favourite: true,
    }, 'saved')).id;

    // An older caller saving only the fields it knows about must not erase the new ones.
    await updateJob(db, id, { ...blank, company: 'Kake', title: 'Dev', notes: 'A note' });
    expect((await getJob(db, id))!.job).toMatchObject({
      notes: 'A note', salary: '90k €', arrangement: 'hybrid', tags: ['Frontend', 'Berlin'], favourite: true,
    });

    // The job page's save always sends every field, so clearing one is still possible.
    await updateJob(db, id, {
      ...blank, company: 'Kake', title: 'Dev', salary: '', arrangement: null, tags: [], favourite: false,
    });
    expect((await getJob(db, id))!.job).toMatchObject({
      salary: '', arrangement: null, tags: [], favourite: false,
    });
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

    expect((await supersededEvents(db, id)).keys.size).toBe(0);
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

  it('refuses links that are not web pages', () => {
    expect(jobInput.safeParse({ ...blank, url: 'javascript:alert(1)' }).success).toBe(false);
  });

  it('cleans the new salary and tag fields and refuses empty or control-only tags', () => {
    const parsed = jobInput.safeParse({
      ...blank, company: 'Acme', title: 'Developer',
      salary: '  90\u0000k €  ', tags: [' Front\u0001end ', ' Berlin '],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toMatchObject({ salary: '90k €', tags: ['Frontend', 'Berlin'] });

    expect(jobInput.safeParse({ ...blank, company: 'Acme', title: 'Developer', tags: ['\u0000'] }).success).toBe(false);
  });

  it('imports a backup once, and does not revive deleted jobs', async () => {
    const backup = backupJobs.parse([
      { id: 'b1', company: 'Acme', title: 'Dev', status: 'applied', appliedAt: 1, createdAt: 1, updatedAt: 1, history: [{ status: 'applied', at: 1 }] },
    ]);
    expect(await importJobs(db, backup)).toEqual({ added: 1, skipped: 0, filled: 0 });
    await deleteJob(db, 'b1');
    expect(await importJobs(db, backup)).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect(await listJobs(db)).toEqual([]);
  });

  it('exports live jobs with notes and history but no email, in a file the import takes back', async () => {
    const kept = (await addJob(db, {
      ...blank, company: 'Acme', title: 'Dev', url: 'https://acme.io/jobs/1', notes: 'Ask about visa',
      salary: '80–95k €', arrangement: 'remote', tags: ['Frontend', 'Berlin'], favourite: true,
    }, 'saved')).id;
    await setStatus(db, kept, 'applied', new Date('2030-01-02T09:00:00Z'));
    await db.update(schema.jobs).set({ postingText: 'Pasted posting' }).where(eq(schema.jobs.id, kept));
    await addPrepNote(db, kept, { notes: 'Reread the posting', questions: 'Ask about on-call' });
    await deleteJob(db, await add('Gone'));
    await db.insert(schema.emails).values({
      id: 'mail', jobId: kept, subject: 'Private subject', excerpt: 'private excerpt', state: 'accepted', kind: 'received',
      receivedAt: new Date('2026-12-03'), from: 'hr@acme.io', phrase: '',
    });
    queries.length = 0;

    const exported = await exportJobs(db);
    // Jobs, history, references, activities and prep notes: one narrow query each.
    expect(queries.filter((query) => /^select/i.test(query))).toHaveLength(5);
    expect(queries.join('\n')).not.toMatch(/"(emails|gmail_messages)"/);
    expect(exported).toEqual([expect.objectContaining({
      id: kept, company: 'Acme', notes: 'Ask about visa', postingText: 'Pasted posting', status: 'applied', appliedAt: Date.parse('2030-01-02T09:00:00Z'),
      salary: '80–95k €', arrangement: 'remote', tags: ['Frontend', 'Berlin'], favourite: true,
      history: [expect.objectContaining({ status: 'saved' }), { status: 'applied', at: Date.parse('2030-01-02T09:00:00Z') }],
      prepNotes: [expect.objectContaining({ notes: 'Reread the posting', questions: 'Ask about on-call', createdAt: expect.any(Number) })],
    })]);
    expect(JSON.stringify(exported)).not.toMatch(/Gone|Private subject|private excerpt|hr@acme/);

    const file = JSON.parse(exportJson(exported, new Date('2026-12-12T10:00:00Z')));
    expect(file).toMatchObject({ format: 'jobfill-jobs', version: 5, exportedAt: '2026-12-12T10:00:00.000Z', calendarEntries: [], effortEntries: [] });
    // Nothing was saved on Settings, so the starter text is not written as the owner's own.
    expect(file).not.toHaveProperty('templates');
    await db.delete(schema.emails);
    await db.delete(schema.statusEvents);
    // eslint-disable-next-line jobfill/no-job-hard-delete -- the test empties the table to prove an import restores it; no device syncs here
    await db.delete(schema.jobs);
    expect(await importJobs(db, backupJobs.parse(file.applications))).toEqual({ added: 1, skipped: 0, filled: 0 });
    expect(await exportJobs(db)).toEqual(exported);
  });

  it('keeps every round of interview preparation instead of overwriting the last one', async () => {
    const id = await add('Acme');

    expect(await addPrepNote(db, id, { notes: 'First round: reread the posting', questions: 'Ask about on-call' })).toBe(true);
    expect(await addPrepNote(db, id, { notes: 'Second round: salary', questions: '' })).toBe(true);
    let notes = await listPrepNotes(db, id);
    expect(notes.map((note) => note.notes).sort()).toEqual(['First round: reread the posting', 'Second round: salary']);

    const first = notes.find((note) => note.notes.startsWith('First'))!;
    expect(await updatePrepNote(db, id, first.id, { notes: 'First round, corrected', questions: 'Ask about on-call' })).toBe(true);
    notes = await listPrepNotes(db, id);
    expect(notes).toHaveLength(2);
    expect(notes.find((note) => note.id === first.id)?.notes).toBe('First round, corrected');

    expect(await deletePrepNote(db, id, first.id)).toBe(true);
    expect((await listPrepNotes(db, id)).map((note) => note.notes)).toEqual(['Second round: salary']);
  });

  it('lists one job’s prep notes newest first with one narrow query', async () => {
    const id = await add('Acme');
    const other = await add('Other');
    const at = calendarDay;
    await db.insert(schema.jobPrepNotes).values([
      { jobId: id, notes: 'Oldest', questions: '', createdAt: at('2026-12-01'), updatedAt: at('2026-12-01') },
      { jobId: id, notes: 'Newest', questions: 'One question', createdAt: at('2026-12-03'), updatedAt: at('2026-12-03') },
      { jobId: other, notes: 'Another job', questions: '', createdAt: at('2026-12-02'), updatedAt: at('2026-12-02') },
    ]);
    queries.length = 0;

    const notes = await listPrepNotes(db, id);
    expect(notes.map((note) => note.notes)).toEqual(['Newest', 'Oldest']);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^select "job_prep_notes"\."id", "job_prep_notes"\."notes", "job_prep_notes"\."questions", "job_prep_notes"\."created_at", "job_prep_notes"\."updated_at" from "job_prep_notes"/);
    // One join, only for whether the job is still on the board.
    expect(queries[0]).toMatch(/inner join "jobs" on "jobs"\."id" = "job_prep_notes"\."job_id"/);
    expect(queries[0]).not.toMatch(/"jobs"\."(company|title|notes|status)"/);
  });

  it('refuses an empty prep note and keeps typed text as it is', () => {
    expect(prepNoteInput.safeParse({ notes: '  \n', questions: '' }).success).toBe(false);
    expect(prepNoteInput.parse({ notes: 'Ask about on-call\r\nand the team', questions: '' })).toEqual({
      notes: 'Ask about on-call\nand the team',
      questions: '',
    });
    expect(prepNoteInput.safeParse({ notes: '', questions: 'Where is the team?' }).success).toBe(true);
  });

  it('hides a deleted job’s preparation and refuses to change it through the old page', async () => {
    const id = await add('Acme');
    await addPrepNote(db, id, { notes: 'Remember this', questions: 'Ask about on-call' });
    const [note] = await listPrepNotes(db, id);

    await deleteJob(db, id);

    // Deleting is the app's own soft delete; the rows stay for the day the job comes back but the
    // job page reads as having nothing, like its schedule.
    expect(await listPrepNotes(db, id)).toEqual([]);
    expect(await addPrepNote(db, id, { notes: 'Too late', questions: '' })).toBe(false);
    expect(await updatePrepNote(db, id, note.id, { notes: 'Too late', questions: '' })).toBe(false);
    expect(await deletePrepNote(db, id, note.id)).toBe(false);
    expect(await db.select().from(schema.jobPrepNotes)).toHaveLength(1);

    // A sync that revives the job brings its preparation back with it, like the schedule.
    const now = Date.now();
    await mutateJob(db, { kind: 'upsert', job: {
      id, company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'applied', notes: '', createdAt: now - 1_000, updatedAt: now + 60_000,
      history: [{ status: 'applied', at: now - 1_000 }],
    } });
    expect((await listPrepNotes(db, id)).map((entry) => entry.notes)).toEqual(['Remember this']);
  });
});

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

describe('status timeline', () => {
  const moment = (iso: string) => new Date(iso);
  const ordered = async (id: string) =>
    (await getJob(db, id))!.events.sort((a, b) => a.at.getTime() - b.at.getTime() || (a.id < b.id ? -1 : 1));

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
      status: schema.statusEvents.status, at: schema.statusEvents.at,
    }).from(schema.statusEvents).orderBy(schema.statusEvents.id);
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

describe('incoming email', () => {
  it('counts replies without selecting their contents', async () => {
    const id = await add('Acme');
    await fileEmail(db, rejection);
    await fileEmail(db, { ...rejection, id: 'm2' });
    await acceptEmail(db, 'm2', id, null);
    queries.length = 0;

    expect(await pendingEmailCount(db)).toBe(1);
    expect(queries).toEqual([expect.stringMatching(/^select count\(\*\)/i)]);
  });

  it('marks a reply whose saved excerpt stopped at the cap, and only that one', async () => {
    await add('Acme');
    const interview: Verdict = { kind: 'interview', phrase: '', judgedBy: 'test', confidence: 0.9, reason: '' };
    const judge: Judge = async () => interview;
    // The stored excerpt keeps 600 characters, so anything longer continues only in Gmail.
    await fileEmail(db, { ...rejection, id: 'long', text: 'We would like to invite you to an interview. '.repeat(20) }, judge);
    await fileEmail(db, { ...rejection, id: 'short', text: 'We would like to invite you to an interview.' }, judge);

    const replies = await pendingEmails(db);
    expect(replies.find((reply) => reply.id === 'long')!.excerpt).toHaveLength(600);
    expect(replies.find((reply) => reply.id === 'long')!.partial).toBe(true);
    expect(replies.find((reply) => reply.id === 'short')!.partial).toBe(false);
  });

  it('waits for the user before changing a status', async () => {
    const id = await add('Acme GmbH');
    expect(await fileEmail(db, rejection)).toBe('needs_review');
    expect((await pendingEmails(db))[0]).toMatchObject({ kind: 'rejected', jobId: id, phrase: 'für andere * entschieden' });
    expect((await getJob(db, id))!.job.status).toBe('applied');
    await acceptEmail(db, 'm1', id, 'rejected');
    const after = (await getJob(db, id))!;
    expect(after.job.status).toBe('rejected');
    expect(after.emails).toHaveLength(1);
    expect(await pendingEmails(db)).toEqual([]);
  });

  it('dates a confirmed reply by when it arrived, not when it was confirmed', async () => {
    const id = await add('Acme GmbH');
    await fileEmail(db, rejection);
    await acceptEmail(db, rejection.id, id, 'rejected');
    expect((await getJob(db, id))!.events).toContainEqual(
      expect.objectContaining({ status: 'rejected', at: rejection.receivedAt }),
    );
  });

  it('is stored once even if delivered twice', async () => {
    await add('Acme');
    await fileEmail(db, rejection);
    expect(await fileEmail(db, rejection)).toBe('duplicate');
  });

  it('keeps nothing about companies not on the list', async () => {
    expect(await fileEmail(db, rejection)).toBe('no_match');
    expect(await db.select().from(schema.emails)).toEqual([]);
  });

  it('files a receipt quietly when the job is already marked as applied', async () => {
    await add('Acme');
    expect(await fileEmail(db, { ...rejection, text: 'Vielen Dank für Ihre Bewerbung.' })).toBe('linked');
  });

  it('shows an email with no known phrase only when the company sent it', async () => {
    await add('Acme');
    expect(await fileEmail(db, { ...rejection, id: 'a', text: 'Hallo' })).toBe('needs_review');
    expect(await fileEmail(db, { ...rejection, id: 'b', from: 'news@other.de', text: 'Acme is in the news' })).toBe('no_match');
  });

  it('uses the role to choose between two jobs at one company', async () => {
    await add('Acme', 'Data Analyst');
    const id = await add('Acme', 'Frontend Developer (m/w/d)');
    await fileEmail(db, { ...rejection, id: 'a', subject: 'Frontend Developer' });
    await fileEmail(db, { ...rejection, id: 'b' });
    const byId = new Map((await pendingEmails(db)).map((e) => [e.id, e.jobId]));
    expect(byId.get('a')).toBe(id);
    expect(byId.get('b')).toBeNull();
  });

  it('does not match part of a word, or a job title saved as the company', async () => {
    await add('Acm');
    await add('Senior Engineer', 'Senior Engineer – Backend');
    expect(await fileEmail(db, { ...rejection, subject: 'Senior Engineer' })).toBe('no_match');
  });
});

describe('judging emails with a model', () => {
  const asked: string[] = [];
  const model = (verdict: Partial<Verdict> | Error): Judge => async (email) => {
    asked.push(email.subject);
    if (verdict instanceof Error) throw verdict;
    return { kind: 'rejected', phrase: '', judgedBy: 'test-model', confidence: 0.9, reason: '', ...verdict };
  };
  beforeEach(() => {
    asked.length = 0;
  });

  it('files what the model decided, and how sure it was', async () => {
    await add('Acme');
    const plain = { ...rejection, text: 'Thanks for your time. We went with someone else.' };
    expect(await fileEmail(db, plain, model({ reason: 'Went with someone else.' }))).toBe('needs_review');
    expect(await db.select().from(schema.emails).where(eq(schema.emails.id, rejection.id))).toMatchObject([
      { state: 'pending', kind: 'rejected', judgedBy: 'test-model', confidence: 0.9 },
    ]);
  });

  it('only asks the model about emails that name a company on the list', async () => {
    await add('Globex');
    expect(await fileEmail(db, rejection, model({}))).toBe('no_match');
    expect(asked).toEqual([]);
  });

  it('sets aside emails the model calls unrelated, and does not ask again', async () => {
    await add('Acme');
    const newsletter = { ...rejection, subject: 'Acme news', text: 'Our product update for December.' };
    expect(await fileEmail(db, newsletter, model({ kind: 'unrelated' }))).toBe('dismissed');
    expect(await pendingEmails(db)).toEqual([]);
    expect(await fileEmail(db, newsletter, model({}))).toBe('duplicate');
    expect(asked).toHaveLength(1);
  });

  it('flags a reply when word matching reads it differently, and never files it quietly', async () => {
    await add('Acme');
    expect(await fileEmail(db, rejection, model({ kind: 'received' }))).toBe('needs_review');
    const [email] = await pendingEmails(db);
    expect(email).toMatchObject({ kind: 'received', wordsKind: 'rejected', phrase: 'für andere * entschieden' });
    expect(contradicts(email)).toBe(true);
  });

  it('shows a reply the model calls unrelated when word matching found a meaning in it', async () => {
    await add('Acme');
    expect(await fileEmail(db, rejection, model({ kind: 'unrelated' }))).toBe('needs_review');
    expect(contradicts((await pendingEmails(db))[0])).toBe(true);
  });

  it('does not flag a reply when word matching found nothing', async () => {
    await add('Acme');
    const plain = { ...rejection, text: 'We went with someone else.' };
    await fileEmail(db, plain, model({}));
    expect(contradicts((await pendingEmails(db))[0])).toBe(false);
  });

  it('asks the model again about replies still waiting, without deciding them', async () => {
    await add('Acme');
    await fileEmail(db, rejection);
    const [result] = await rejudgePending(db, model({ kind: 'interview', confidence: 0.8 }));
    expect(result).toMatchObject({ before: 'rejected', verdict: 'interview', wordsKind: 'rejected' });
    const [email] = await db.select().from(schema.emails).where(eq(schema.emails.id, rejection.id));
    expect(email).toMatchObject({ kind: 'interview', judgedBy: 'test-model', confidence: 0.8, state: 'pending' });
    expect(contradicts(email)).toBe(true);
  });

  it('neither files automated mail nor asks the model about it', async () => {
    await add('Acme');
    const nudge = { ...rejection, from: 'notifications@app.instaffo.com', subject: 'Acme is still waiting for your reply' };
    expect(await fileEmail(db, nudge, model({ kind: 'interview' }))).toBe('no_match');
    expect(await fileEmail(db, { ...nudge, id: 'm2' }, model({ kind: 'interview' }), { discover: true })).toBe('no_match');
    expect(asked).toEqual([]);
    expect(await db.select().from(schema.emails)).toEqual([]);
  });

  it('does not file cached or earlier found noise as a reply when its company is added', async () => {
    const noise = { from: 'digest@example.com', subject: 'Your application at Initech', receivedAt: new Date('2026-12-01') };
    await db.insert(schema.gmailMessages).values({ ...noise, id: 'cached', text: 'Thank you for applying.', fetchedAt: noise.receivedAt });
    await db.insert(schema.emails).values({ ...noise, id: 'old', excerpt: '', kind: 'received', phrase: '', company: 'Initech', state: 'found' });
    await add('Initech');
    expect(await rematchCached(db, new Date('2026-12-02'), model({}))).toBe(0);
    expect(asked).toEqual([]);
    expect(await pendingEmails(db)).toEqual([]);
  });

  it('uses word matching when the model cannot be reached', async () => {
    await add('Acme');
    expect(await fileEmail(db, rejection, model(new Error('offline')))).toBe('needs_review');
    expect(await db.select().from(schema.emails).where(eq(schema.emails.id, rejection.id))).toMatchObject([
      { state: 'pending', kind: 'rejected', judgedBy: '', phrase: 'für andere * entschieden' },
    ]);
  });

  it('offers a model only when its key is set', () => {
    expect(availableJudges({}).map((j) => j.name)).toEqual(['words']);
    const withKey = availableJudges({ TYPESAFE_API_KEY: 'k' });
    expect(withKey.map((j) => j.name)).toEqual(['words', 'jev']);
    expect(availableJudges({ OPENCODE_API_KEY: 'k', AI_MODEL: 'some-model' }).map((j) => j.name)).toEqual(['words', 'jev', 'chat']);
  });

  it('remembers the choice made in Settings', async () => {
    expect(await chosenJudge(db)).toBe('words');
    await chooseJudge(db, 'jev');
    expect(await chosenJudge(db)).toBe('jev');
  });

  const keys = { TYPESAFE_API_KEY: 'k' };
  const rules = (change: Partial<Omit<WordRules, 'watch'>> & { watch?: Partial<WordRules['watch']> } = {}): WordRules => {
    const empty = emptyWordRules();
    return { ...empty, ...change, watch: { ...empty.watch, ...change.watch } };
  };
  const save = (change: { judge?: string; wordMatchingEnabled?: boolean; wordRules?: WordRules }) =>
    storeSortingSettings(db, { judge: 'jev', wordMatchingEnabled: true, wordRules: rules(), ...change }, keys);
  const aiOnly = () => save({ wordMatchingEnabled: false });

  it('starts with word matching on and no rules of the owner’s', async () => {
    const defaults = { judge: 'words', wordMatchingEnabled: true, wordRules: emptyWordRules() };
    // The row an earlier migration made, which the new columns were added to.
    expect(await db.$count(schema.appSettings)).toBe(1);
    expect(await sortingSettings(db)).toEqual(defaults);
    await db.delete(schema.appSettings);
    expect(await sortingSettings(db)).toEqual(defaults);
  });

  it('refuses to turn both sorters off, and keeps what was saved', async () => {
    await save({ wordRules: rules({ excludePhrases: ['Zusage'] }) });
    const before = await sortingSettings(db);
    expect(await save({ judge: 'words', wordMatchingEnabled: false })).toMatchObject({ ok: false, message: expect.stringContaining('Keep word matching') });
    expect(await sortingSettings(db)).toEqual(before);
  });

  it('has the database refuse both sorters off too', async () => {
    const violation = { cause: { constraint: 'app_settings_one_sorter' } };
    await expect(db.update(schema.appSettings).set({ wordMatchingEnabled: false })).rejects.toMatchObject(violation);
    await aiOnly();
    await expect(db.update(schema.appSettings).set({ judge: 'words' })).rejects.toMatchObject(violation);
    // Choosing no model turns word matching back on rather than leaving nothing.
    await chooseJudge(db, 'words');
    expect(await sortingSettings(db)).toMatchObject({ judge: 'words', wordMatchingEnabled: true });
  });

  it('refuses a model this server has no key for', async () => {
    const result = await storeSortingSettings(db, { judge: 'chat', wordMatchingEnabled: false, wordRules: rules() }, keys);
    expect(result).toMatchObject({ ok: false });
    expect(await chosenJudge(db)).toBe('words');
  });

  it('lets the model sort alone: no word reading and no dispute', async () => {
    await aiOnly();
    await add('Acme');
    expect(await fileEmail(db, rejection, model({ kind: 'received' }))).toBe('linked');
    const [email] = await db.select().from(schema.emails);
    expect(email).toMatchObject({ kind: 'received', phrase: '', wordsKind: null, state: 'accepted' });
    expect(contradicts(email)).toBe(false);
  });

  it('leaves a reply unsorted when the model sorting alone fails, even one only mentioning the company', async () => {
    await aiOnly();
    await add('Acme');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const viaAts = { ...rejection, from: 'noreply@ats.example', text: `Acme: ${rejection.text}` };
    expect(await fileEmail(db, viaAts, model(new Error('offline')))).toBe('needs_review');
    expect(log).toHaveBeenCalledWith('The AI judge failed, leaving the email unsorted:', 'offline');
    log.mockRestore();
    expect((await pendingEmails(db))[0]).toMatchObject({
      kind: 'unsorted', phrase: '', wordsKind: null, reason: 'The AI model couldn’t be reached, so this wasn’t sorted.',
    });
  });

  it('keeps word matching on when the model chosen to sort alone has lost its key', async () => {
    await aiOnly();
    await add('Acme');
    expect(await fileEmail(db, rejection, byWords)).toBe('needs_review');
    expect((await pendingEmails(db))[0]).toMatchObject({ kind: 'rejected', wordsKind: 'rejected' });
  });

  it('lets the owner’s phrases decide when the model fails', async () => {
    await save({ wordRules: rules({ watch: { offer: ['welcome aboard'] } }) });
    await add('Acme');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await fileEmail(db, { ...rejection, text: 'Welcome aboard!' }, model(new Error('offline')));
    log.mockRestore();
    expect((await pendingEmails(db))[0]).toMatchObject({ kind: 'offer', phrase: 'welcome aboard' });
  });

  it.each([
    ['C++', 'We picked a C++ expert.', true],
    ['C++', 'We picked a C expert.', false],
    ['C#', 'We need C# here.', true],
    ['C#', 'We need C++ here.', false],
    ['(m/w/d)', 'Entwickler (m/w/d) gesucht', true],
    ['[brackets]', 'see brackets below', true],
    ['.*', 'anything at all', false],
    ['a|b', 'b', false],
    ['(unclosed', 'still unclosed', true],
    ['Zuschlag', 'Du bekommst den ZUSCHLAG!', true],
    ['hire', 'hired yesterday', false],
  ])('matches the watch phrase %s literally in “%s”: %s', (phrase, text, hit) => {
    expect(!!findMeaning(text, '', rules({ watch: { offer: [phrase] } }))).toBe(hit);
  });

  it('checks the owner’s phrases in the same order: rejections first', () => {
    const own = rules({ watch: { offer: ['good news'], rejection: ['position closed'] } });
    expect(findMeaning('Good news: position closed.', '', own)).toEqual({ meaning: 'rejected', phrase: 'position closed' });
    expect(findMeaning('Vertragsangebot. Position closed.', '', own)?.meaning).toBe('rejected');
  });

  it.each([
    ['Zusage', 'Du erhältst deine Zusage.', undefined],
    ['coding challenge', 'Here is your coding challenge.', undefined],
    ['leider * absagen', 'Leider müssen wir dir absagen.', undefined],
    // Only the excluded words are silenced, not a longer phrase that says something else.
    ['Zusage', 'Wir können dir leider keine Zusage geben.', 'rejected'],
    ['schnelle Zusage', 'Bei uns gibt es eine schnelle Zusage.', undefined],
    ['schnelle Zusage', 'Eine schnelle Zusage versprachen wir. Hier ist deine Zusage.', 'offer'],
    ['teams schedule a call', 'Our teams schedule a call.', undefined],
  ])('excluding %s reads “%s” as %s', (phrase, text, meaning) => {
    expect(findMeaning(text, '', rules({ excludePhrases: [phrase] }))?.meaning).toBe(meaning);
  });

  it('excludes the owner’s own watch phrases too', () => {
    const own = rules({ watch: { offer: ['welcome'] }, excludePhrases: ['welcome to our newsletter'] });
    expect(findMeaning('Welcome to our newsletter', '', own)).toBeUndefined();
    expect(findMeaning('Welcome!', '', own)?.meaning).toBe('offer');
  });

  it.each([
    ['news@acme.de', 'Acme <News@ACME.de>', true],
    ['news@acme.de', 'jobs@acme.de', false],
    ['acme.de', 'jobs@acme.de', true],
    ['acme.de', 'jobs@mail.acme.de', true],
    ['acme.de', 'jobs@notacme.de', false],
    ['acme.de', 'jobs@acme.de.evil.example', false],
  ])('ignoring %s drops mail from %s: %s', (entry, from, dropped) => {
    expect(isNoise({ from, subject: 'Ihre Bewerbung' }, rules({ ignoreSenders: [entry] }))).toBe(dropped);
  });

  it('neither files nor asks the model about mail from an ignored sender, on any path', async () => {
    await add('Acme');
    await fileEmail(db, rejection, model({}));
    await save({ wordRules: rules({ ignoreSenders: ['@acme.de'] }) });
    asked.length = 0;
    expect(await fileEmail(db, { ...rejection, id: 'm2' }, model({}), { discover: true })).toBe('no_match');
    expect(await rejudgePending(db, model({ kind: 'offer' }))).toEqual([]);
    const at = new Date('2026-12-01');
    await db.insert(schema.gmailMessages).values({ ...rejection, id: 'm3', fetchedAt: at, receivedAt: at });
    expect(await rematchCached(db, new Date('2026-12-02'), model({}))).toBe(0);
    await discoverCached(db, model({}), 40, new Date('2026-12-02'));
    expect(asked).toEqual([]);
    expect(await db.$count(schema.emails)).toBe(1);
  });

  it('applies the owner’s saved rules to cached mail', async () => {
    await save({ judge: 'words', wordRules: rules({ watch: { interview: ['pick a slot'] } }) });
    const at = new Date('2026-12-01');
    await db.insert(schema.gmailMessages).values({
      id: 'slot', from: 'bot@ats.example', subject: 'Acme', text: 'Please pick a slot.', fetchedAt: at, receivedAt: at,
    });
    await add('Acme');
    expect(await rematchCached(db, new Date('2026-12-02'))).toBe(1);
    expect((await pendingEmails(db))[0]).toMatchObject({ kind: 'interview', phrase: 'pick a slot' });
  });

  it('asks the model alone again about waiting replies, clearing the old word reading', async () => {
    await add('Acme');
    await fileEmail(db, rejection);
    await aiOnly();
    await rejudgePending(db, model({ kind: 'interview' }));
    expect((await pendingEmails(db))[0]).toMatchObject({ kind: 'interview', phrase: '', wordsKind: null });
  });

  it('cleans the rules before storing them', async () => {
    const messy = rules({
      watch: { offer: ['  Welcome\u0000 aboard ', 'welcome ABOARD', '', '+++', 'Zu\u00adsage'] },
      ignoreSenders: ['Jobs <News@Acme.de>', '@Example.ORG', 'com', 'not an address', 'news@acme.de'],
    });
    expect(sanitizeWordRules(messy)).toEqual(rules({
      watch: { offer: ['Welcome aboard', 'Zusage'] },
      ignoreSenders: ['news@acme.de', 'example.org'],
    }));
    const many = Array.from({ length: 60 }, (_, i) => `phrase ${i}`);
    const bounded = sanitizeWordRules({ excludePhrases: [...many, 7], watch: { offer: ['x'.repeat(500)] } });
    expect(bounded.excludePhrases).toHaveLength(50);
    expect(bounded.watch.offer).toEqual(['x'.repeat(120)]);
    for (const damaged of [null, 'text', { watch: 'no', ignoreSenders: {} }]) {
      expect(sanitizeWordRules(damaged)).toEqual(emptyWordRules());
    }
  });

  it('refuses a save that would have to drop something the owner typed', async () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => `phrase ${i}`);
    const bad = rules({ watch: { offer: tooMany, received: ['x'.repeat(121)] }, excludePhrases: ['???'], ignoreSenders: ['com'] });
    expect(Object.keys(ruleIssues(bad)).sort()).toEqual(['excludePhrases', 'ignoreSenders', 'offer', 'received']);
    expect(await save({ wordRules: bad })).toMatchObject({ ok: false, issues: { ignoreSenders: expect.stringContaining('“com”') } });
    expect(await sortingSettings(db)).toMatchObject({ judge: 'words', wordRules: emptyWordRules() });
    // Blank lines and repeats are not worth refusing.
    expect(await save({ wordRules: rules({ excludePhrases: ['', 'Zusage', 'zusage'] }) })).toMatchObject({ ok: true });
    expect((await sortingSettings(db)).wordRules.excludePhrases).toEqual(['Zusage']);
  });
});

describe('syncing Gmail', () => {
  process.env.BETTER_AUTH_SECRET ??= 'test secret';
  const start = new Date('2026-12-11T09:00:00Z');
  const later = (minutes: number) => new Date(start.getTime() + minutes * 60_000);
  const quick = { pause: async () => {} };

  const message = (id: string, from = 'Jobs <jobs@acme.de>', text = rejection.text, subject = 'Ihre Bewerbung', at = start) => ({
    id,
    internalDate: String(at.getTime()),
    payload: {
      mimeType: 'text/plain',
      headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }],
      body: { data: Buffer.from(text).toString('base64url') },
    },
  });

  /** Search finds `ids`. Mail added later with `arrive` shows up in the history. */
  function fakeGmail(ids: string[]) {
    const queries: string[] = [];
    const downloads: string[] = [];
    const texts: Record<string, { text: string; subject?: string; from?: string }> = {};
    const received: Record<string, Date> = {};
    let failOn = '';
    let historyGone = false;
    let arrived = 0;
    const added: { id: string; labelIds: string[] }[] = [];
    const client: GmailClient = {
      async list(query) {
        queries.push(query);
        return { ids };
      },
      async get(id) {
        if (id === failOn) throw new GmailProblem('slow down', 15 * 60_000);
        downloads.push(id);
        return message(id, texts[id]?.from, texts[id]?.text, texts[id]?.subject, received[id]);
      },
      async historyId() {
        return String(added.length);
      },
      async history(start) {
        if (historyGone) throw new HistoryGone();
        return { added: added.slice(Number(start)), historyId: String(added.length) };
      },
    };
    return {
      client,
      queries,
      downloads,
      failOn: (id: string) => (failOn = id),
      forgetHistory: () => (historyGone = true),
      arrive: (id: string, text = rejection.text, labelIds = ['INBOX'], subject?: string, from?: string) => {
        texts[id] = { text, subject, from };
        // Each new message arrives a moment after the one before, as mail does.
        received[id] = new Date(start.getTime() + ++arrived);
        added.push({ id, labelIds });
      },
    };
  }

  beforeEach(async () => {
    await saveAccount(db, 'me@example.com', 'refresh-token');
  });

  it('sorts with the saved settings: an ignored sender is never asked about', async () => {
    await saveAccount(db, 'me@gmail.com', 'token');
    await add('Acme');
    await db.update(schema.appSettings).set({ wordRules: { ...emptyWordRules(), ignoreSenders: ['acme.de'] } });
    const judge = vi.fn<Judge>();
    await syncGmail(db, () => fakeGmail(['a']).client, { now: start, judge, ...quick });
    expect(judge).not.toHaveBeenCalled();
    expect(await db.$count(schema.emails)).toBe(0);
  });

  it.each([true, false])('asks the model only about mail naming a listed company, word matching on: %s', async (wordMatchingEnabled) => {
    await db.update(schema.appSettings).set({ judge: 'jev', wordMatchingEnabled });
    await add('Acme');
    await deleteJob(db, await add('Globex'));
    const judge = vi.fn<Judge>(async () => ({ kind: 'interview', phrase: '', judgedBy: 'test-model', confidence: 0.9, reason: '' }));
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start, judge });
    const arrive = (id: string, text: string, from: string, subject = 'Your application') =>
      gmail.arrive(id, text, ['INBOX'], subject, from);
    arrive('receipt', 'Thank you for applying to Initech!', 'jobs@initech.example');
    // Job words but no phrase: the kind of mail only a model could make something of.
    arrive('no-phrase', 'We will be in touch about your application.', 'jobs@hooli.example');
    arrive('deleted-job', 'Thank you for applying to Globex!', 'jobs@globex.example');
    arrive('lookalike', 'Thank you for applying to Acmeworks!', 'jobs@acmeworks.example');
    arrive('listed', rejection.text, rejection.from, rejection.subject);
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1), judge });

    expect(judge.mock.calls.map(([email]) => email.from)).toEqual([rejection.from]);
    expect((await foundApplications(db)).map((found) => found.company).sort()).toEqual(['Acmeworks', 'Globex', 'Initech']);
    // Nothing waits for a model to come back: discovery never needs one.
    expect(await db.$count(schema.gmailMessages, sql`${schema.gmailMessages.judgedAt} is null`)).toBe(0);
  });

  it('downloads each email once', async () => {
    await add('Acme');
    const gmail = fakeGmail(['m1']);
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ downloaded: 1, filed: 1 });
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(5) })).toMatchObject({ listed: 0, downloaded: 0 });
    expect(gmail.downloads).toEqual(['m1']);
  });

  it('downloads a few per run, so a backlog clears gradually', async () => {
    const ids = Array.from({ length: DOWNLOADS_PER_RUN + 5 }, (_, i) => `m${i}`);
    const gmail = fakeGmail(ids);
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ downloaded: DOWNLOADS_PER_RUN, waiting: 5 });
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(5) })).toMatchObject({ downloaded: 5, waiting: 0 });
  });

  it('reads new mail from the history, without searching again', async () => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('m2');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1) })).toMatchObject({ listed: 1, filed: 1 });
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(2) })).toMatchObject({ listed: 0, downloaded: 0 });
    expect(gmail.queries).toHaveLength(1);
  });

  it('reads new mail before older mail still waiting', async () => {
    const ids = Array.from({ length: DOWNLOADS_PER_RUN + 5 }, (_, i) => `old${i}`);
    const gmail = fakeGmail(ids);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('new');
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    expect(gmail.downloads[DOWNLOADS_PER_RUN]).toBe('new');
  });

  it('skips sent, promotional and spam mail without downloading it', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('sent', rejection.text, ['SENT']);
    gmail.arrive('ad', rejection.text, ['INBOX', 'CATEGORY_PROMOTIONS']);
    gmail.arrive('spam', rejection.text, ['SPAM']);
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1) })).toMatchObject({ listed: 0 });
    expect(gmail.downloads).toEqual([]);
  });

  it('keeps only the id of mail that is not about a job', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('pizza', 'Your order is on its way.', ['INBOX'], 'Pizza Roma');
    gmail.arrive('job', 'Thank you for your application.');
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    const kept = Object.fromEntries((await db.select().from(schema.gmailMessages)).map((m) => [m.id, m]));
    expect(kept.pizza).toMatchObject({ from: '', subject: '', text: '' });
    expect(kept.pizza.fetchedAt).not.toBeNull();
    expect(kept.job.text).toContain('Thank you');
  });

  it('searches from the last run when Gmail no longer has the history', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.forgetHistory();
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(10 * 24 * 60) })).toMatchObject({ state: 'done' });
    const after = (query: string) => Number(/after:(\d+)/.exec(query)![1]) * 1000;
    expect(after(gmail.queries[0])).toBe(start.getTime() - 365 * 86_400_000);
    expect(after(gmail.queries[1])).toBe(start.getTime() - 60 * 60_000);
  });

  it('moves on when an email was deleted before it was read', async () => {
    const gmail = fakeGmail(['gone', 'm1']);
    gmail.client.get = async (id) => (id === 'gone' ? null : message(id));
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ state: 'done', waiting: 0 });
  });

  it('finds an email again when its company is added later, without asking Gmail', async () => {
    const gmail = fakeGmail(['m1']);
    // About an application, but with no phrase that says what happened.
    gmail.client.get = async (id) => message(id, 'Jobs <jobs@acme.de>', 'Zu Ihrer Bewerbung melden wir uns bald.', 'Hallo');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ downloaded: 1, filed: 0 });
    await add('Acme');
    expect(await rematchCached(db, later(60))).toBe(1);
    expect(await pendingEmails(db)).toHaveLength(1);
  });

  it('finds applications to companies not on the board, and adds them at their latest stage', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('thanks', 'Thank you for applying to Initech! We will review your application.', ['INBOX'], 'Thank you for applying to Initech!');
    gmail.arrive('no', 'Leider haben wir uns für andere Kandidaten entschieden.', ['INBOX'], 'Initech | Ihre Bewerbung');
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    const [found] = await foundApplications(db);
    expect(found).toMatchObject({ company: 'Initech', status: 'rejected', ids: ['thanks', 'no'] });
    expect(await pendingEmails(db)).toEqual([]);

    const jobId = await addFound(db, found.ids, 'Initech', 'Developer');
    const { job, emails } = (await getJob(db, jobId!))!;
    expect(job).toMatchObject({ company: 'Initech', title: 'Developer', status: 'rejected' });
    expect(emails).toHaveLength(2);
    expect(await foundApplications(db)).toEqual([]);
  });

  it('turns a found application into a reply to check when its company is added', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('thanks', 'Thank you for applying to Initech!', ['INBOX'], 'Thank you for applying to Initech!');
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    await add('Initech');
    expect(await rematchCached(db, later(2))).toBe(1);
    expect(await foundApplications(db)).toEqual([]);
    expect(await pendingEmails(db)).toHaveLength(1);
  });

  it('rolls back the job and status history when a found email cannot be filed', async () => {
    await db.insert(schema.emails).values({
      id: 'found-rejection', from: 'jobs@example.com', subject: 'Your application',
      excerpt: '', receivedAt: start, kind: 'rejected', phrase: '', company: 'Example', state: 'found',
    });
    await db.execute(sql`alter table emails add constraint file_failure check (state <> 'accepted')`);

    await expect(addFound(db, ['found-rejection'], 'Example', 'Developer')).rejects.toThrow();
    expect(await listJobs(db)).toEqual([]);
    expect(await db.$count(schema.statusEvents)).toBe(0);
    expect(await foundApplications(db)).toMatchObject([{ ids: ['found-rejection'] }]);
  });

  it('reuses the company list while rematching cached messages', async () => {
    await add('Example');
    await db.insert(schema.gmailMessages).values([
      { id: 'id-only', receivedAt: start, fetchedAt: start },
      ...['first', 'second', 'third'].map((id) => ({
        id, subject: 'Your application at Example', text: 'Thank you for applying.',
        receivedAt: start, fetchedAt: start,
      })),
    ]);
    queries.length = 0;

    expect(await rematchCached(db, start)).toBe(3);
    const fromJobs = queries.filter((query) => query.includes('from "jobs"'));
    // Two loads of the company list, and one lookup by id per stored email: the job may have been erased.
    expect(fromJobs.filter((query) => query.includes('order by "jobs"."updated_at" desc'))).toHaveLength(2);
    expect(fromJobs).toHaveLength(5);
  });

  it('searches back a year once, for an account connected before', async () => {
    const gmail = fakeGmail([]);
    await db.update(schema.gmailAccount).set({ listedUntil: start, historyId: '0' });
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    await syncGmail(db, () => gmail.client, { ...quick, now: later(2) });
    expect(gmail.queries).toHaveLength(1);
    expect(gmail.queries[0]).toMatch(/after:\d+ before:\d+$/);
  });

  it.each([true, false])('checks earlier downloads with the owner’s word rules, never the model, word matching on: %s', async (wordMatchingEnabled) => {
    const rules = emptyWordRules();
    rules.watch.received = ['your profile reached us'];
    await db.update(schema.appSettings).set({ judge: 'jev', wordMatchingEnabled, wordRules: rules });
    const judge = vi.fn<Judge>();
    const cached = { subject: 'Hello', receivedAt: later(-60), fetchedAt: later(-60) };
    await db.insert(schema.gmailMessages).values([
      { ...cached, id: 'built-in', from: 'Careers <jobs@initech.example>', text: 'We received your application.' },
      { ...cached, id: 'own-phrase', from: 'Careers <jobs@hooli.example>', text: 'Your profile reached us.' },
    ]);
    expect(await discoverCached(db, judge, 40, start)).toEqual({ checked: 2, found: 2, left: 0 });
    expect(await discoverCached(db, judge, 40, start)).toEqual({ checked: 0, found: 0, left: 0 });
    expect(judge).not.toHaveBeenCalled();
    expect(await db.select().from(schema.emails).orderBy(schema.emails.id)).toMatchObject([
      { id: 'built-in', state: 'found', company: 'Initech', kind: 'received', wordsKind: 'received', judgedBy: '' },
      { id: 'own-phrase', state: 'found', company: 'Hooli', kind: 'received', phrase: 'your profile reached us', judgedBy: '' },
    ]);
  });

  it('migrates indexes for Gmail discovery order and expiry', async () => {
    const indexes = await db.select({ definition: sql<string>`indexdef` })
      .from(sql`pg_indexes`)
      .where(sql`tablename = 'gmail_messages'`);

    expect(indexes.map(({ definition }) => definition)).toEqual(expect.arrayContaining([
      expect.stringMatching(/gmail_messages_received.*\(received_at\)$/),
      expect.stringMatching(/gmail_messages_discovery.*\(received_at DESC\).*WHERE.*fetched_at IS NOT NULL.*judged_at IS NULL/),
    ]));
  });

  it('loads found applications without their email excerpts or model reasons', async () => {
    await db.insert(schema.emails).values({
      id: 'found-example',
      from: 'jobs@example.com',
      subject: 'Your application',
      excerpt: 'Thanks for applying.',
      receivedAt: start,
      kind: 'received',
      phrase: '',
      reason: 'Receipt',
      company: 'Example',
      state: 'found',
    });
    queries.length = 0;

    expect(await foundApplications(db)).toMatchObject([{ company: 'Example', ids: ['found-example'] }]);
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/\b(excerpt|reason|judged_by)\b/);
  });

  it('shows a found card’s emails newest first, the newer email setting the stage and the older one flagged', async () => {
    // eslint-disable-next-line jobfill/no-day-timestamp-string -- a fixture pinned to 09:00 UTC on that day, not a stored day moment
    const at = (day: string) => new Date(`${day}T09:00:00Z`);
    await db.insert(schema.emails).values([
      {
        id: 'older', from: 'Careers <jobs@initech.example>', subject: 'Your application', excerpt: 'We received your application.',
        receivedAt: at('2026-11-01'), kind: 'received', wordsKind: 'rejected', phrase: 'für andere * entschieden',
        company: 'Initech', role: 'Developer', state: 'found',
      },
      {
        id: 'newer', from: 'Careers <jobs@initech.example>', subject: 'Initech | Your application', excerpt: 'Unfortunately we are not moving forward.',
        receivedAt: at('2026-11-20'), kind: 'rejected', wordsKind: 'rejected', phrase: 'not moving forward',
        company: 'Initech', role: 'Developer', state: 'found',
      },
      // Decided in another tab: it must not show up as stale evidence.
      {
        id: 'filed', from: '', subject: 'Gone', excerpt: '', receivedAt: at('2026-11-25'), kind: 'rejected', wordsKind: null, phrase: '',
        company: 'Initech', state: 'accepted',
      },
    ]);
    queries.length = 0;
    const [found] = await foundApplications(db);
    expect(found).toMatchObject({ company: 'Initech', status: 'rejected', disputed: true, ids: ['older', 'newer'] });
    expect(queries).toHaveLength(1);

    queries.length = 0;
    const evidence = await foundEmailEvidence(db, [...found.ids, 'filed']);
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/\b(reason|judged_by|confidence|job_id)\b/);
    expect(evidence.deciding).toBe('newer');
    expect(evidence.messages.map((email) => email.id)).toEqual(['newer', 'older']);
    expect(evidence.messages[0]).toMatchObject({ kind: 'rejected', when: '20 Nov 2026', partial: false });
    expect(evidence.messages[1]).toMatchObject({ kind: 'received', wordsKind: 'rejected', phrase: 'für andere * entschieden' });
    expect(contradicts(evidence.messages[1])).toBe(true);

    // The Add mutation takes the same newest email as the deciding one.
    const jobId = await addFound(db, found.ids, 'Initech', 'Developer');
    const { job, events } = (await getJob(db, jobId!))!;
    expect(job.status).toBe('rejected');
    // Applied is the first email's day and the rejection the deciding email's, not the day it was added.
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'applied', at: at('2026-11-01') }),
      expect.objectContaining({ status: 'rejected', at: at('2026-11-20') }),
    ]));
  });

  it('dates a found application from its first confirmation, not from the day it was added', async () => {
    // eslint-disable-next-line jobfill/no-day-timestamp-string -- a fixture pinned to 09:00 UTC on that day, not a stored day moment
    const at = (day: string) => new Date(`${day}T09:00:00Z`);
    const confirmation = {
      from: 'LinkedIn <jobs-noreply@linkedin.com>', subject: 'Your application was sent to Kake',
      excerpt: 'Your application was sent to Kake.', kind: 'received' as const, phrase: '',
      company: 'Kake', role: 'Developer', state: 'found' as const,
    };
    await db.insert(schema.emails).values([
      { ...confirmation, id: 'kake-sep', receivedAt: at('2026-09-05') },
      { ...confirmation, id: 'kake-nov', receivedAt: at('2026-11-04') },
    ]);
    const [found] = await foundApplications(db);
    // Two confirmations say the application went out twice, never that it was rejected.
    expect(found).toMatchObject({ status: 'applied', ids: ['kake-sep', 'kake-nov'] });

    const jobId = await addFound(db, found.ids, 'Kake', 'Developer');
    const { job, events, emails } = (await getJob(db, jobId!))!;
    expect(job).toMatchObject({ status: 'applied', appliedAt: at('2026-09-05') });
    expect(events).toEqual([expect.objectContaining({ status: 'applied', at: at('2026-09-05') })]);
    expect(emails.map((email) => email.id).sort()).toEqual(['kake-nov', 'kake-sep']);
  });

  it.each(['rejected', 'interview', 'offer'] as const)(
    'dates a single found %s email after the application, so the history ends where the job stands',
    async (kind) => {
      const receivedAt = new Date('2026-09-05T09:00:00Z');
      await db.insert(schema.emails).values({
        id: 'only', from: 'jobs@tieco.example', subject: 'Re', excerpt: '', receivedAt, kind, phrase: '', company: 'Tieco', state: 'found',
      });

      const jobId = await addFound(db, ['only'], 'Tieco', 'Developer');
      const { job, events } = (await getJob(db, jobId!))!;
      const applied = events.find((event) => event.status === 'applied')!;
      const response = events.find((event) => event.status === job.status)!;
      expect(job.appliedAt).toEqual(receivedAt);
      expect(applied.at).toEqual(receivedAt);
      expect(response.at.getTime()).toBeGreaterThan(applied.at.getTime());
    },
  );

  it.each(['received', 'rejected'] as const)(
    'starts a saved job’s application on the first found email’s day when the latest is %s',
    async (kind) => {
      const first = new Date('2026-09-05T09:00:00Z');
      const last = new Date('2026-09-20T09:00:00Z');
      const saved = (await addJob(db, { ...blank, company: 'Tieco', title: 'Developer' }, 'saved', new Date('2026-09-01T09:00:00Z'))).id;
      const base = { from: 'jobs@tieco.example', excerpt: '', phrase: '', company: 'Tieco', role: 'Developer', state: 'found' as const };
      await db.insert(schema.emails).values([
        { ...base, id: 'a', subject: 'Thanks', kind: 'received', receivedAt: first },
        { ...base, id: 'b', subject: 'Again', kind, receivedAt: last },
      ]);

      expect(await addFound(db, ['a', 'b'], 'Tieco', 'Developer')).toBe(saved);
      const { job, events } = (await getJob(db, saved))!;
      expect(job.appliedAt).toEqual(first);
      expect(job.status).toBe(kind === 'received' ? 'applied' : 'rejected');
      expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'applied', at: first })]));
      if (kind === 'rejected') {
        expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'rejected', at: last })]));
      }
    },
  );

  it('lets the same email decide a found card when two arrive at once', async () => {
    const receivedAt = new Date('2026-11-10T09:00:00Z');
    const base = { from: 'jobs@tieco.example', excerpt: '', receivedAt, phrase: '', company: 'Tieco', role: '' };
    await db.insert(schema.emails).values([
      { ...base, id: 'a', subject: 'Thanks', kind: 'received', state: 'found' },
      { ...base, id: 'b', subject: 'No', kind: 'rejected', state: 'found' },
    ]);
    const [found] = await foundApplications(db);
    expect(found).toMatchObject({ status: 'rejected', ids: ['a', 'b'] });
    expect((await foundEmailEvidence(db, found.ids)).deciding).toBe('b');

    const jobId = await addFound(db, found.ids, 'Tieco', 'Developer');
    expect((await getJob(db, jobId!))!.job.status).toBe('rejected');
  });

  it('returns a found email without an excerpt, and marks a capped one', async () => {
    const receivedAt = new Date('2026-11-10T09:00:00Z');
    await db.insert(schema.emails).values([
      { id: 'blank', from: '', subject: 'No body', excerpt: '', receivedAt, kind: 'interview', phrase: '', company: 'Blankco', state: 'found' },
      { id: 'long', from: 'Jobs', subject: 'Long', excerpt: 'x'.repeat(600), receivedAt, kind: 'received', phrase: '', company: 'Blankco', state: 'found' },
    ]);
    const { messages } = await foundEmailEvidence(db, ['blank', 'long']);
    expect(messages.find((email) => email.id === 'blank')).toMatchObject({ excerpt: '', partial: false });
    expect(messages.find((email) => email.id === 'long')!.partial).toBe(true);
  });

  it('waits when Gmail asks to slow down, and keeps the queue', async () => {
    const gmail = fakeGmail(['m1', 'm2', 'm3']);
    gmail.failOn('m2');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ state: 'problem', downloaded: 1, waiting: 2 });
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(5) })).toMatchObject({ state: 'paused' });
    gmail.failOn('');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(16) })).toMatchObject({ state: 'done', downloaded: 2 });
    expect(gmail.downloads).toEqual(['m1', 'm2', 'm3']);
  });

  it('forgets cached emails after a year', async () => {
    const gmail = fakeGmail(['m1']);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    await syncGmail(db, () => fakeGmail([]).client, { ...quick, now: later(366 * 24 * 60) });
    expect(await db.select().from(schema.gmailMessages)).toEqual([]);
  });

  /** One email of each kind the retention rules tell apart, all received at `receivedAt`. */
  async function keptMail(jobId: string, receivedAt = start, prefix = '') {
    const base = { from: 'HR <jobs@acme.de>', excerpt: '', receivedAt, kind: 'interview' as const, phrase: '', company: 'Acme' };
    await db.insert(schema.emails).values([
      { ...base, id: `${prefix}pending`, subject: 'Invite', state: 'pending', jobId },
      { ...base, id: `${prefix}found`, subject: 'Thanks', state: 'found' },
      { ...base, id: `${prefix}ignored`, subject: 'News', state: 'ignored', jobId },
      { ...base, id: `${prefix}filed`, subject: 'Receipt', state: 'accepted', jobId },
    ]);
    await db.insert(schema.gmailMessages).values({ id: `${prefix}cached`, receivedAt, fetchedAt: receivedAt });
  }
  const emailIds = async () => (await db.select({ id: schema.emails.id }).from(schema.emails)).map((email) => email.id).sort();
  const cachedIds = async () => (await db.select({ id: schema.gmailMessages.id }).from(schema.gmailMessages)).map((message) => message.id).sort();
  /** Every delete from `emails` fails from here on, until the next test rebuilds the schema. */
  async function refuseEmailDeletes() {
    await db.execute(sql`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`);
    await db.execute(sql`create trigger refuse before delete on emails for each statement execute function refuse()`);
  }

  it('deletes every email not filed under a job on disconnect, and counts none of them', async () => {
    const jobId = await add('Acme');
    await keptMail(jobId);

    await forgetAccount(db);

    expect(await emailIds()).toEqual(['filed']);
    expect((await getJob(db, jobId))!.emails.map((email) => email.id)).toEqual(['filed']);
    expect(await cachedIds()).toEqual([]);
    expect(await pendingEmailCount(db)).toBe(0);
    expect(await pendingEmails(db)).toEqual([]);
    expect(await foundApplications(db)).toEqual([]);
  });

  it('disconnects nothing when deleting the emails fails', async () => {
    await keptMail(await add('Acme'));
    await refuseEmailDeletes();

    await expect(forgetAccount(db)).rejects.toThrow();

    expect(await db.$count(schema.gmailAccount)).toBe(1);
    expect(await cachedIds()).toEqual(['cached']);
    expect(await emailIds()).toEqual(['filed', 'found', 'ignored', 'pending']);
  });

  it('deletes the old mailbox’s unfiled emails when another one is connected', async () => {
    await keptMail(await add('Acme'));
    await saveAccount(db, 'other@example.com', 'token');
    expect(await emailIds()).toEqual(['filed']);
  });

  it('keeps a filed email through deleting its job, disconnecting, a year passing and undoing the delete', async () => {
    const jobId = await add('Acme');
    await keptMail(jobId);

    await deleteJob(db, jobId);
    await forgetAccount(db);
    await syncGmail(db, () => fakeGmail([]).client, { ...quick, now: later(400 * 24 * 60) });
    await restoreJobs(db, [jobId]);

    expect((await getJob(db, jobId))!.emails.map((email) => email.id)).toEqual(['filed']);
  });

  const DAYS_365 = 365 * 86_400_000;

  it('deletes unfiled emails once they are more than 365 days old', async () => {
    const now = dayMoment('2026-12-11');
    const jobId = await add('Acme');
    const cutoff = now.getTime() - DAYS_365;
    await keptMail(jobId, new Date(cutoff - 1), 'over-');
    await keptMail(jobId, new Date(cutoff), 'at-');
    await keptMail(jobId, new Date(cutoff + 1), 'under-');

    await syncGmail(db, () => fakeGmail([]).client, { ...quick, now });

    expect(await emailIds()).toEqual([
      'at-filed', 'at-found', 'at-ignored', 'at-pending',
      'over-filed',
      'under-filed', 'under-found', 'under-ignored', 'under-pending',
    ]);
    expect(await cachedIds()).toEqual(['at-cached', 'under-cached']);
    expect(await pendingEmailCount(db)).toBe(2);
    expect((await pendingEmails(db)).map((email) => email.id).sort()).toEqual(['at-pending', 'under-pending']);
  });

  it('deletes old unfiled emails with no mailbox connected', async () => {
    await forgetAccount(db);
    await keptMail(await add('Acme'));

    expect(await syncGmail(db, () => fakeGmail([]).client, { ...quick, now: later(366 * 24 * 60) }))
      .toMatchObject({ state: 'not_connected' });

    expect(await emailIds()).toEqual(['filed']);
    expect(await cachedIds()).toEqual([]);
  });

  it('keeps the downloaded mail too when pruning the emails fails', async () => {
    await keptMail(await add('Acme'));
    await refuseEmailDeletes();

    await expect(syncGmail(db, () => fakeGmail([]).client, { ...quick, now: later(366 * 24 * 60) })).rejects.toThrow();

    expect(await cachedIds()).toEqual(['cached']);
    expect(await emailIds()).toEqual(['filed', 'found', 'ignored', 'pending']);
  });

  it('stores nothing from an email that was being judged when Gmail was disconnected', async () => {
    await add('Acme');
    let asked = 0;
    const judge: Judge = async (email) => {
      asked++;
      await forgetAccount(db);
      return byWords(email);
    };

    await syncGmail(db, () => fakeGmail(['m1']).client, { ...quick, now: start, judge });

    expect(asked).toBe(1);
    expect(await emailIds()).toEqual([]);
    expect(await cachedIds()).toEqual([]);
  });

  it('stores nothing from a rematch that was judging when Gmail was disconnected', async () => {
    await db.insert(schema.gmailMessages).values({ ...rejection, receivedAt: start, fetchedAt: start });
    await add('Acme');
    let asked = 0;
    const judge: Judge = async (email) => {
      asked++;
      await forgetAccount(db);
      return byWords(email);
    };

    expect(await rematchCached(db, start, judge)).toBe(0);

    expect(asked).toBe(1);
    expect(await emailIds()).toEqual([]);
  });

  /** A receipt that a job marked applied already covers, so filing it needs no confirmation. */
  const receipt = 'vielen Dank für Ihre Bewerbung. Wir haben Ihre Unterlagen erhalten.';
  const changes = {
    disconnected: async () => { await forgetAccount(db); },
    switched: async () => { await saveAccount(db, 'other@example.com', 'other-token'); },
  };
  const spy = () => {
    const judge = vi.fn<Judge>(byWords);
    return { judge, options: { ...quick, now: start, judge } };
  };
  /** A connection no run has written on. */
  const untouched = { listedUntil: null, searchedFrom: null, historyId: null, lastRunAt: null, pausedUntil: null, problem: '' };
  async function expectNothingStored(change: keyof typeof changes) {
    expect(await emailIds()).toEqual([]);
    expect(await cachedIds()).toEqual([]);
    const accounts = await db.select().from(schema.gmailAccount);
    expect(accounts).toEqual(change === 'switched' ? [expect.objectContaining(untouched)] : []);
  }

  it('files the receipt the cases below interrupt', async () => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('m1', receipt);
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    expect(await db.select().from(schema.emails)).toEqual([expect.objectContaining({ id: 'm1', state: 'accepted' })]);
  });

  it.each(['disconnected', 'switched'] as const)('stops at the search when Gmail is %s during it', async (change) => {
    await add('Acme');
    const gmail = fakeGmail([]);
    gmail.arrive('m1', receipt);
    let searches = 0;
    gmail.client.list = async () => {
      searches++;
      await changes[change]();
      // One more page, so a run that doesn't stop asks again.
      return { ids: ['m1'], nextPageToken: searches === 1 ? 'more' : undefined };
    };
    const { judge, options } = spy();

    expect(await syncGmail(db, () => gmail.client, options)).toMatchObject({ state: 'superseded', listed: 0 });

    expect(searches).toBe(1);
    expect(gmail.downloads).toEqual([]);
    expect(judge).not.toHaveBeenCalled();
    await expectNothingStored(change);
  });

  it.each(['disconnected', 'switched'] as const)('stops at the history when Gmail is %s during it', async (change) => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    let pages = 0;
    gmail.client.history = async () => {
      pages++;
      await changes[change]();
      return { added: [{ id: 'm1', labelIds: ['INBOX'] }], historyId: '1', nextPageToken: pages === 1 ? 'more' : undefined };
    };
    const { judge, options } = spy();

    expect(await syncGmail(db, () => gmail.client, options)).toMatchObject({ state: 'superseded' });

    expect(pages).toBe(1);
    expect(gmail.downloads).toEqual([]);
    expect(judge).not.toHaveBeenCalled();
    await expectNothingStored(change);
  });

  it.each(['disconnected', 'switched'] as const)('never judges a message when Gmail is %s while it downloads', async (change) => {
    await add('Acme');
    const gmail = fakeGmail(['m1']);
    const get = gmail.client.get;
    gmail.client.get = async (id) => {
      await changes[change]();
      return get(id);
    };
    const { judge, options } = spy();

    expect(await syncGmail(db, () => gmail.client, options)).toMatchObject({ state: 'superseded' });

    expect(judge).not.toHaveBeenCalled();
    await expectNothingStored(change);
  });

  it('downloads no further message once disconnected between two', async () => {
    const gmail = fakeGmail(['m1', 'm2']);

    const result = await syncGmail(db, () => gmail.client, { now: start, pause: changes.disconnected });

    expect(result).toMatchObject({ state: 'superseded', downloaded: 1 });
    expect(gmail.downloads).toEqual(['m1']);
  });

  it('keeps an old run’s email out of a mailbox connected again while it was judged', async () => {
    await add('Acme');
    const judge: Judge = async (email) => {
      await forgetAccount(db);
      await saveAccount(db, 'me@example.com', 'refresh-token');
      // The new connection has listed the same message again.
      await db.insert(schema.gmailMessages).values({ id: 'm1' });
      return byWords(email);
    };

    expect(await syncGmail(db, () => fakeGmail(['m1']).client, { ...quick, now: start, judge })).toMatchObject({ state: 'superseded' });

    expect(await emailIds()).toEqual([]);
    expect(await db.select().from(schema.gmailAccount)).toEqual([expect.objectContaining(untouched)]);
  });

  it('does not put an old mailbox’s failure on the new one', async () => {
    const gmail = fakeGmail(['m1']);
    gmail.client.get = async () => {
      await changes.switched();
      throw new GmailProblem('Google disconnected Gmail.', 15 * 60_000);
    };

    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ state: 'superseded' });

    await expectNothingStored('switched');
  });

  const gate = () => {
    let open!: () => void;
    let reached!: () => void;
    const waiting = new Promise<void>((done) => { open = done; });
    const arrived = new Promise<void>((done) => { reached = done; });
    return { waiting, arrived, open, reached };
  };

  it('leaves a reconnected credential healthy when an old run gets a revoked result last', async () => {
    const run = gate();
    const gmail = fakeGmail([]);
    gmail.client.historyId = async () => {
      run.reached();
      await run.waiting;
      throw new GmailProblem('Google disconnected Gmail. Connect it again below.');
    };
    const running = syncGmail(db, () => gmail.client, { ...quick, now: start });
    await run.arrived;
    await saveAccount(db, 'me@example.com', 'reconnected-token');
    run.open();

    expect(await running).toMatchObject({ state: 'superseded' });

    const [account] = await db.select().from(schema.gmailAccount);
    expect(account).toMatchObject({ ...untouched, email: 'me@example.com' });
    expect(unseal(account.refreshToken)).toBe('reconnected-token');
    expect(await emailIds()).toEqual([]);
    expect(await cachedIds()).toEqual([]);
  });

  it('leaves a reconnected credential healthy when an old run would succeed last', async () => {
    const run = gate();
    const gmail = fakeGmail(['m1']);
    const list = gmail.client.list;
    gmail.client.list = async (query, pageToken) => {
      run.reached();
      await run.waiting;
      return list(query, pageToken);
    };
    const running = syncGmail(db, () => gmail.client, { ...quick, now: start });
    await run.arrived;
    await saveAccount(db, 'me@example.com', 'reconnected-token');
    run.open();

    expect(await running).toMatchObject({ state: 'superseded', listed: 0, downloaded: 0 });

    const [account] = await db.select().from(schema.gmailAccount);
    expect(account).toMatchObject({ ...untouched, email: 'me@example.com' });
    expect(unseal(account.refreshToken)).toBe('reconnected-token');
    expect(await emailIds()).toEqual([]);
    expect(await cachedIds()).toEqual([]);
  });

  it('leaves no account, mail or cursor when a run finishes after a disconnect', async () => {
    const run = gate();
    const gmail = fakeGmail(['m1']);
    const list = gmail.client.list;
    gmail.client.list = async (query, pageToken) => {
      run.reached();
      await run.waiting;
      return list(query, pageToken);
    };
    const running = syncGmail(db, () => gmail.client, { ...quick, now: start });
    await run.arrived;
    await forgetAccount(db);
    run.open();

    expect(await running).toMatchObject({ state: 'superseded', listed: 0, downloaded: 0 });
    expect(await db.select().from(schema.gmailAccount)).toEqual([]);
    expect(await emailIds()).toEqual([]);
    expect(await cachedIds()).toEqual([]);
  });

  it('records a revoked credential on the connection that ran', async () => {
    const gmail = fakeGmail([]);
    gmail.client.historyId = async () => {
      throw new GmailProblem('Google disconnected Gmail. Connect it again below.');
    };

    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ state: 'problem' });

    const [account] = await db.select().from(schema.gmailAccount);
    expect(account).toMatchObject({
      listedUntil: null, searchedFrom: null, historyId: null, lastRunAt: start, pausedUntil: null,
      problem: 'Google disconnected Gmail. Connect it again below.',
    });
    expect(unseal(account.refreshToken)).toBe('refresh-token');
  });

  it('keeps the last successful read apart from a failed run, and flags a revoked token', async () => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    const [afterSuccess] = await db.select().from(schema.gmailAccount);
    expect(afterSuccess).toMatchObject({ lastSuccessAt: start, problem: '', needsReauth: false });

    // Google no longer accepts the token: the run read nothing, so the last success must not move.
    const revoked: GmailClient = {
      ...gmail.client,
      async history() { throw new GmailProblem('Google no longer accepts this connection.', 0, true); },
      async historyId() { throw new GmailProblem('Google no longer accepts this connection.', 0, true); },
    };
    expect(await syncGmail(db, () => revoked, { ...quick, now: later(1) })).toMatchObject({ state: 'problem' });
    const [afterFailure] = await db.select().from(schema.gmailAccount);
    expect(afterFailure).toMatchObject({ lastRunAt: later(1), lastSuccessAt: start, needsReauth: true });
    expect(gmailHealth(afterFailure!, later(2))).toMatchObject({ state: 'reauth', lastSuccessAt: start });

    // Connecting again clears the flag; the next check is what proves mail is being read.
    await saveAccount(db, 'me@example.com', 'new-refresh-token');
    const [reconnected] = await db.select().from(schema.gmailAccount);
    expect(reconnected).toMatchObject({ needsReauth: false, problem: '', lastSuccessAt: start });
  });

  it('records a history read as a successful check even when a download after it fails', async () => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('m1');
    gmail.failOn('m1');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1) })).toMatchObject({ state: 'problem', downloaded: 0 });
    const [account] = await db.select().from(schema.gmailAccount);
    expect(account).toMatchObject({ listedUntil: later(1), lastSuccessAt: later(1), problem: 'slow down' });
  });

  it('records a search as a successful check even when a download after it fails', async () => {
    await add('Acme');
    const gmail = fakeGmail(['m1']);
    gmail.failOn('m1');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ state: 'problem', downloaded: 0 });
    const [account] = await db.select().from(schema.gmailAccount);
    expect(account).toMatchObject({ listedUntil: start, lastSuccessAt: start, problem: 'slow down' });
  });

  it('makes its Gmail client for the connection it runs on', async () => {
    await changes.switched();
    const connected: string[] = [];
    await syncGmail(db, (account) => {
      connected.push(`${account.email} ${unseal(account.refreshToken)}`);
      return fakeGmail([]).client;
    }, { ...quick, now: start });
    expect(connected).toEqual(['other@example.com other-token']);
  });

  it('records an inbox watch only on the connection that asked for it', async () => {
    const [old] = await db.select().from(schema.gmailAccount);
    await changes.switched();
    await saveWatch(db, old, later(1));
    expect(await db.select().from(schema.gmailAccount)).toEqual([expect.objectContaining({ watchExpiresAt: null })]);

    const [current] = await db.select().from(schema.gmailAccount);
    await saveWatch(db, current, later(2));
    expect(await db.select().from(schema.gmailAccount)).toEqual([expect.objectContaining({ watchExpiresAt: later(2) })]);
  });

  it.each([
    ['a rematch', (judge: Judge) => rematchCached(db, start, judge)],
    ['discovery', (judge: Judge) => discoverCached(db, judge, 40, start)],
  ])('hands the judge no more mail once %s is disconnected', async (_, run) => {
    for (const id of ['m1', 'm2']) {
      await db.insert(schema.gmailMessages).values({ ...rejection, id, receivedAt: start, fetchedAt: start });
    }
    await add('Acme');
    let asked = 0;
    const judge: Judge = async (email) => {
      asked++;
      await forgetAccount(db);
      return byWords(email);
    };

    await run(judge);

    expect(asked).toBe(1);
    expect(await emailIds()).toEqual([]);
  });

  it('stores the refresh token encrypted', async () => {
    const [account] = await db.select().from(schema.gmailAccount);
    expect(account.refreshToken).not.toContain('refresh-token');
    expect(unseal(account.refreshToken)).toBe('refresh-token');
    const [iv, tag, data] = seal('x').split('.');
    expect(() => unseal([iv, tag, `A${data}`].join('.'))).toThrow();
  });

  it('reads only what a health line needs, never the sealed refresh token', async () => {
    queries.length = 0;
    const row = await gmailHealthRow(db);
    expect(row).toMatchObject({ email: 'me@example.com', needsReauth: false, problem: '' });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/"email", "last_success_at", "needs_reauth", "problem"/);
    expect(queries[0]).not.toMatch(/refresh_token/);
  });

  it('gives Settings its two extra columns and still not the token', async () => {
    queries.length = 0;
    expect(await gmailSettingsRow(db)).toMatchObject({ email: 'me@example.com', lastRunAt: null, watchExpiresAt: null });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^select "email", "last_success_at", "needs_reauth", "problem", "last_run_at", "watch_expires_at" from "gmail_account"/);
    expect(queries[0]).not.toMatch(/refresh_token/);
  });
  it('never downloads or suggests the mail of an erased job again', async () => {
    const jobId = await add('Acme');
    const gmail = fakeGmail(['m1']);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    expect((await getJob(db, jobId))!.events).toHaveLength(1);
    expect(await db.$count(schema.emails, eq(schema.emails.jobId, jobId))).toBe(1);

    await deleteJob(db, jobId);
    expect(await purgeJobs(db, [jobId], later(1))).toBe(1);

    expect(await emailIds()).toEqual([]);
    const kept = { id: 'm1', from: '', subject: '', text: '', erasedAt: later(1) };
    expect(await db.select().from(schema.gmailMessages)).toEqual([expect.objectContaining(kept)]);

    // Gmail lists the message again: after losing its history, and after a reconnect.
    gmail.forgetHistory();
    await syncGmail(db, () => gmail.client, { ...quick, now: later(2) });
    await forgetAccount(db);
    expect(await db.select().from(schema.gmailMessages)).toEqual([expect.objectContaining(kept)]);
    await saveAccount(db, 'me@example.com', 'refresh-token');
    await syncGmail(db, () => gmail.client, { ...quick, now: later(3) });
    await rematchCached(db, later(4));
    await discoverCached(db, byWords, 40, later(4));

    expect(gmail.downloads).toEqual(['m1']);
    expect(await emailIds()).toEqual([]);
    expect(await foundApplications(db)).toEqual([]);

    // The id goes with the rest of the cache, when Gmail is no longer searched that far back.
    await pruneExpired(db, later(366 * 24 * 60));
    expect(await db.select().from(schema.gmailMessages)).toEqual([]);
  });

  it('stores nothing under a job erased while its email was being judged', async () => {
    const jobId = await add('Acme');
    const judge: Judge = async (email) => {
      await deleteJob(db, jobId);
      await purgeJobs(db, [jobId]);
      return byWords(email);
    };

    await fileEmail(db, rejection, judge);

    expect(await emailIds()).toEqual([]);
  });

  it('writes nothing back to the cache for an email erased while the run was storing it', async () => {
    await add('Acme');
    // Erases the message between the two writes the run makes for it.
    await db.execute(sql`create function erase_on_file() returns trigger language plpgsql as
      $$ begin update gmail_messages set erased_at = now() where id = new.id; return new; end $$`);
    await db.execute(sql`create trigger erase_on_file after insert on emails for each row execute function erase_on_file()`);

    await syncGmail(db, () => fakeGmail(['m1']).client, { ...quick, now: start });

    expect(await db.select().from(schema.gmailMessages)).toEqual([expect.objectContaining({ id: 'm1', from: '', text: '' })]);
  });
});

describe('Gmail health', () => {
  const now = new Date('2026-12-12T12:00:00Z');
  const account = (patch: Record<string, unknown> = {}) => ({
    email: 'me@example.com',
    lastSuccessAt: new Date(now.getTime() - 60_000),
    needsReauth: false,
    problem: '',
    ...patch,
  });

  it('tells never connected, connected, stale and needs re-auth apart', () => {
    expect(gmailHealth(null, now)).toMatchObject({ state: 'never', email: '', lastSuccessAt: null });
    expect(gmailHealth(account(), now)).toMatchObject({ state: 'ok', email: 'me@example.com' });

    // Connected, but no check has succeeded for longer than the window.
    expect(gmailHealth(account({ lastSuccessAt: new Date(now.getTime() - GMAIL_STALE_MS - 1) }), now))
      .toMatchObject({ state: 'stale' });
    // A mailbox that never finished a read says so instead of pretending it did.
    expect(gmailHealth(account({ lastSuccessAt: null }), now)).toMatchObject({ state: 'stale', lastSuccessAt: null });

    expect(gmailHealth(account({ needsReauth: true, problem: 'Revoked.' }), now))
      .toMatchObject({ state: 'reauth', problem: 'Revoked.' });
    expect(gmailHealth(account({ problem: 'Gmail answered 500' }), now))
      .toMatchObject({ state: 'error', problem: 'Gmail answered 500' });
  });
});

describe('reading what an email means', () => {
  it.each([
    ['Leider müssen wir dir mitteilen, dass wir uns für einen anderen Bewerber entschieden haben.', 'rejected'],
    ['Wir können Ihre Bewerbung leider nicht berücksichtigen.', 'rejected'],
    ['Wir wünschen Dir für Deine weitere Suche alles Gute!', 'rejected'],
    ['Thank you for applying. After the interview, we have decided to move forward with other candidates.', 'rejected'],
    ['Unfortunately, we won’t be moving forward with your application.', 'rejected'],
    ['Thank you for applying! We’d love to invite you to a first interview.', 'interview'],
    ['Wir laden dich herzlich zu einem Gespräch mit unserem Team ein.', 'interview'],
    ['We are thrilled and pleased to offer you the position.', 'offer'],
    ['Anbei erhältst du deinen Arbeitsvertrag.', 'offer'],
    ['We have received your application. Unfortunately we cannot reply to everyone individually.', 'received'],
    ['Deine Bewerbung ist bei uns eingegangen.', 'received'],
    ['Thanks for applying! In the meantime, we invite you to learn more about us on our website.', 'received'],
    ['We would like to invite you for a short call next week.', 'interview'],
    ['Our office moved to a new address.', undefined],
  ])('%s', (text, meaning) => {
    expect(findMeaning(text)?.meaning).toBe(meaning);
  });

  it.each([
    ['Neue Jobs für dich: Sichere dir deine Zusage. Unbefristeter Arbeitsvertrag.', undefined],
    ['Jobagent: passende Stellen mit unbefristetem Arbeitsvertrag', undefined],
    ['Your profile stands out for this popular role. Arbeitsvertrag unbefristet.', undefined],
    ['Unsere Empfehlung: Stelle mit schneller Zusage', undefined],
    ['Discover roles where teams can invite you to interview.', undefined],
    ['Create a profile and companies on Hired invite you to interview.', undefined],
    ['LeetCode Weekly Digest: try this week’s coding challenge', undefined],
    ['Take the daily coding challenge', undefined],
    // The same words in a real reply.
    ['Wir freuen uns, dir die Zusage für die Stelle zu geben.', 'offer'],
    ['Our teams would like to invite you to interview.', 'interview'],
    ['The hiring team was impressed and we invite you to an interview.', 'interview'],
    ['Our teams reviewed your application and invite you to an interview.', 'interview'],
    ['Please complete the coding challenge by Friday.', 'interview'],
    ['I saw your application and would love to set up a call.', 'interview'],
  ])('%s', (text, meaning) => {
    expect(findMeaning(text)?.meaning).toBe(meaning);
  });

  it.each([
    ['Complete our anonymous survey', 'Thank you for your application.', undefined],
    ['Ihre Meinung zählt – Feedback zu Ihrem Bewerbungsprozess', 'Vielen Dank für Ihre Bewerbung.', undefined],
    ['Fehlende Unterlagen', 'Vielen Dank für deine Bewerbung. Bitte sende uns dein Zeugnis.', undefined],
    ['Weitere Unterlagen zu Ihrer Bewerbung benötigt', 'Danke für Ihre Bewerbung, Dank für Ihre Bewerbung.', undefined],
    ['Rückfragen zu deiner Bewerbung', 'Thanks for applying.', undefined],
    ['Your application as Senior Full-Stack Engineer at Buying Labs', 'Thank you for applying. Complete our anonymous survey.', 'received'],
    ['Eingang deiner Bewerbung', 'Vielen Dank für deine Bewerbung. Fehlende Unterlagen kannst du nachreichen.', 'received'],
  ])('reads "%s" by its subject', (subject, text, meaning) => {
    expect(findMeaning(`${subject}\n${text}`, subject)?.meaning).toBe(meaning);
  });
});

describe('filtering automated mail', () => {
  const mail = (subject: string, from = 'Acme <careers@acme.de>') => ({ from, subject });

  it.each([
    mail('Neue Stellen für dich', 'Stepstone <info@jobagent.stepstone.de>'),
    mail('3 new questions', 'LeetCode <no-reply@leetcode.com>'),
    mail('This week in tech', 'A writer <writer@substack.com>'),
    mail('Level up', 'Brilliant <hello@updates.whybrilliant.com>'),
    mail('Stellen für dich', 'jobagent@example.de'),
    mail('Today', 'Board <digest@example.com>'),
    mail('Developer jobs', 'LinkedIn <jobalerts-noreply@linkedin.com>'),
    mail('Weekly Digest: Acme and more'),
    mail('our recommendation: Developer at Acme'),
    mail('Your profile stands out for this popular role'),
    mail('Your application was viewed by Acme', 'LinkedIn <jobs-noreply@linkedin.com>'),
    mail('Complete your application'),
    mail('Vervollständigen Sie Ihre Bewerbung'),
    mail('Reminder: Submit your application'),
    mail('Erinnerung: Schicken Sie Ihre Bewerbung ab'),
    mail('You’re almost there! Complete your application'),
    mail('Passwort erstellen'),
    mail('Security code for your application to Acme'),
    mail('Request for Consent to Process Your Personal Data'),
    mail('Bitte bestätige kurz deine E-Mail Adresse'),
    mail('Complete our anonymous survey'),
    mail('Ihre Meinung zählt – Feedback zu Ihrem Bewerbungsprozess'),
    mail('Your chat has gone quiet', 'Instaffo <notifications@app.instaffo.com>'),
    mail('Acme: your process is currently stuck', 'notifications@app.instaffo.com'),
    mail('Acme, dein Prozess hängt gerade fest', 'notifications@app.instaffo.com'),
    mail('Acme is still waiting for your reply', 'notifications@app.instaffo.com'),
    mail('One message away from talking to Acme', 'notifications@app.instaffo.com'),
    mail('Still pending: Your reply', 'notifications@app.instaffo.com'),
    mail('Heben Sie sich mit einer kurzen Nachricht ab', 'Indeed <donotreply@indeed.com>'),
  ])('drops "$subject" from $from', (email) => {
    expect(isNoise(email)).toBe(true);
  });

  it.each([
    mail('Anna sent you a message about your application', 'Anna via LinkedIn <inmail-hit-reply@linkedin.com>'),
    mail('Your application to Developer at Acme', 'LinkedIn <jobs-noreply@linkedin.com>'),
    mail('Your application was viewed by Acme', 'Anna <anna@acme.de>'),
    mail('Rückfragen zu deiner Bewerbung'),
    mail('Fehlende Unterlagen'),
    mail('Weitere Unterlagen zu Ihrer Bewerbung benötigt'),
    mail('Complete your application: documents missing'),
    mail('Re: Complete your application'),
    mail('Your application as Senior Full-Stack Engineer at Buying Labs'),
    mail('Ein kurzes Update von uns'),
    mail('Thank you for your time!'),
    mail('Einladung zum Vorstellungsgespräch'),
    mail('Ihre Zusage und Ihr Arbeitsvertrag'),
    mail('Anna is still waiting for your reply'),
    mail('Your interview at Acme', 'Instaffo <notifications@app.instaffo.com>'),
    mail('Your chat has gone quiet', 'Anna <anna@notinstaffo.com>'),
    mail('Hello', 'Anna <anna@mysubstack.com>'),
    mail('Hello', '"jobagent@example.de" <anna@acme.de>'),
  ])('keeps "$subject" from $from', (email) => {
    expect(isNoise(email)).toBe(false);
  });
});

describe('guessing the company an application email is about', () => {
  const mail = (from: string, subject: string, text = '') => ({ from, subject, text });
  it.each([
    [mail('LinkedIn <jobs-noreply@linkedin.com>', 'Slim, your application was sent to Initech'), 'Initech'],
    [mail('Careers <noreply@ats.example>', 'Thank you for applying to Initech!'), 'Initech'],
    [mail('Hiring <x@greenhouse-mail.io>', 'Initech | Your application'), 'Initech'],
    [mail('Anna Muster <initech-gmbh-jobs@m.personio.de>', 'Deine Bewerbung als Developer'), 'Initech GmbH'],
    [mail('Initech Hiring Team <no-reply@ashbyhq.com>', 'Thanks for your interest'), 'Initech'],
    [mail('jane.doe@initech.de', 'Ihre Bewerbung vom 19.09.2026'), 'Initech'],
    [mail('Careers <noreply@greenhouse-mail.io>', 'Thank you for your application', 'We are glad about your interest in us.'), ''],
    [mail('LinkedIn <jobs-noreply@linkedin.com>', 'Your application to Engineer (TypeScript) | Remote | bis 85.000 € at Initech'), 'Initech'],
    [mail('Ann <ann@initech.example>', 'Thanks', 'Thank you for applying to the UI/UX Engineer role at Initech Labs. Sadly…'), 'Initech Labs'],
    [mail('Indeed <noreply@indeed.com>', 'Die Anzeige für eine Stelle als Developer (m/w/d) bei Initech GmbH wurde geschlossen.'), 'Initech GmbH'],
    [mail('Ann <ann@initech.de>', 'AW: Bewerbung auf die Stellenanzeige "Developer"'), 'Initech'],
  ])('%o', (email, company) => {
    expect(guessCompany(email)).toBe(company);
  });

  it.each([
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Your application was sent to -> indeed'), ''],
    [mail('-> stepstone <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('-> Initech Team <noreply@greenhouse-mail.io>', 'Thanks'), 'Initech'],
    [mail('Jobs <no-reply@mail.recruitee-mail.com>', 'Thanks'), ''],
    [mail('Jobs <no-reply@recruitee-mailbox.com>', 'Thanks'), ''],
    [mail('Recruitee-mailbox Team <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Personio Recruiting <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Workday Careers <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Greenhouse Hiring <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Lever Team <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Ashby Team <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('SmartRecruiters Jobs <noreply@greenhouse-mail.io>', 'Thanks'), ''],
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Deine Bewerbung: wir werden uns bei Dir melden'), ''],
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Deine Bewerbung bei Dir'), ''],
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Deine Bewerbung bei Coopers Group AG erhalten'), 'Coopers Group AG'],
    [mail('Deine Bewerbung mgm technology partners gmbh <noreply@greenhouse-mail.io>', 'Thanks'), 'mgm technology partners gmbh'],
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Your application to Hawk has been received'), 'Hawk'],
    [mail('Jobs <noreply@greenhouse-mail.io>', 'Thank you for applying to Initech Labs!'), 'Initech Labs'],
    // A company whose legal name carries a board's name is still an employer.
    [mail('Personio SE <jobs@ats.example>', 'Thanks'), 'Personio SE'],
  ])('cleans junk out of %o', (email, company) => {
    expect(guessCompany(email)).toBe(company);
  });

  it.each([
    ['Your application for Software Engineer job was submitted successfully', 'Software Engineer'],
    ['Your application for the Founding Full‑Stack Engineer and will get back to you within a few days', 'Founding Full-Stack Engineer'],
    ['Your application for Hawk has been received', ''],
    ['Your application for Product Engineer and your interest in our services', 'Product Engineer'],
    ['Ihre Bewerbung als Product Engineer', 'Product Engineer'],
  ])('keeps confirmation prose out of the role: %s', (subject, role) => {
    expect(guessRole(mail('x@initech.example', subject))).toBe(role);
  });

  it('reads the role, and not the company, from the subject', () => {
    expect(guessRole(mail('x@initech.de', 'Ihre Bewerbung als Product Engineer (m/w/d)'))).toBe('Product Engineer');
    expect(guessRole(mail('x@lio.example', 'We got your application for Lio!'), 'Lio')).toBe('');
    expect(guessRole(mail('x@linkedin.com', 'Your application to Senior Engineer (TypeScript) | Remote at Initech'))).toBe('Senior Engineer');
  });
});

describe('reading a Gmail message', () => {
  const b64 = (s: string, encoding: BufferEncoding = 'utf8') => Buffer.from(s, encoding).toString('base64url');
  const read = (payload: object) => readGmail(gmailMessage.parse({ id: 'm1', internalDate: '1780000000000', payload }));

  it('prefers the plain text and leaves attachments out', () => {
    const got = read({
      mimeType: 'multipart/mixed',
      headers: [{ name: 'From', value: 'jobs@acme.de' }, { name: 'Subject', value: 'Ihre Bewerbung' }],
      parts: [
        { mimeType: 'multipart/alternative', parts: [
          { mimeType: 'text/plain', body: { data: b64('Für Sie') } },
          { mimeType: 'text/html', body: { data: b64('<p>HTML</p>') } },
        ] },
        { mimeType: 'text/plain', filename: 'cv.txt', body: { data: b64('attachment') } },
      ],
    });
    expect(got).toEqual({ id: 'm1', from: 'jobs@acme.de', subject: 'Ihre Bewerbung', text: 'Für Sie', receivedAt: new Date(1780000000000) });
  });

  it('reads emails that only have HTML', () => {
    const html = '<style>p{color:red}</style><p>F&uuml;r &amp;#8364;</p><p>Gr&#252;&szlig;e</p>';
    expect(read({ mimeType: 'text/html', body: { data: b64(html) } }).text.replace(/\s+/g, ' ').trim()).toBe('Für &#8364; Grüße');
  });

  it('reads older encodings', () => {
    const headers = [{ name: 'Content-Type', value: 'text/plain; charset="iso-8859-1"' }];
    expect(read({ mimeType: 'text/plain', headers, body: { data: b64('für', 'latin1') } }).text).toBe('für');
  });
});

describe('bulk actions', () => {
  const mail = (id: string, over: Partial<typeof schema.emails.$inferInsert> = {}) =>
    db.insert(schema.emails).values({
      id, from: 'HR <jobs@example.com>', subject: id, excerpt: '', receivedAt: new Date('2026-12-01'),
      kind: 'interview', phrase: '', judgedBy: '', reason: '', state: 'pending', ...over,
    });
  const statusOf = async (id: string) => (await getJob(db, id))!.job.status;
  const jobIds = async () => (await listJobs(db)).map((j) => j.id).sort();

  it('moves jobs together, skips the ones already there, and syncs each change', async () => {
    const [a, b, c] = [await add('A'), await add('B'), await add('C', 'Dev', 'saved')];
    const cursor = (await pullChanges(db, 0)).cursor;
    const { moved } = await moveJobs(db, [a, b, c, 'gone'], 'interviewing');
    expect(moved.map((m) => [m.id, m.from]).sort()).toEqual([[a, 'applied'], [b, 'applied'], [c, 'saved']].sort());
    expect(await Promise.all([a, b, c].map(statusOf))).toEqual(['interviewing', 'interviewing', 'interviewing']);
    expect((await moveJobs(db, [a, b], 'interviewing')).moved).toEqual([]);
    const pulled = (await pullChanges(db, cursor)).changes;
    expect(pulled.map((ch) => ch.kind === 'upsert' && ch.job.status)).toEqual(['interviewing', 'interviewing', 'interviewing']);
  });

  it('leaves a job that was deleted since the page was drawn', async () => {
    const [a, b] = [await add('A'), await add('B')];
    await deleteJob(db, b);
    expect((await moveJobs(db, [a, b], 'rejected')).moved.map((m) => m.id)).toEqual([a]);
    expect(await deleteJobs(db, [a, b])).toEqual({ deleted: [a] });
  });

  it('undoes a move by taking its timeline entry back, and skips a job moved again and back since', async () => {
    const [a, b] = [await add('A'), await add('B')];
    const before = (await getJob(db, a))!;
    const { moved } = await moveJobs(db, [a, b], 'saved');
    expect((await getJob(db, a))!.events).toContainEqual(
      expect.objectContaining({ id: moved.find((move) => move.id === a)!.eventId, status: 'saved' }),
    );
    expect((await getJob(db, a))!.job.appliedAt).toBeNull();

    // b left saved and came back to it: its destination matches the bulk move, but its timeline moved on.
    await setStatus(db, b, 'offer');
    await setStatus(db, b, 'saved');
    const bMovedOn = (await getJob(db, b))!;

    expect(await revertMoves(db, moved)).toEqual({ reverted: 1 });
    expect((await getJob(db, a))!.job).toMatchObject({ status: 'applied', appliedAt: before.job.appliedAt });
    expect((await getJob(db, a))!.events).toEqual(before.events);
    // b's newer move is kept, not overwritten by an undo of the older bulk change.
    expect((await getJob(db, b))!.job).toMatchObject({ status: 'saved', appliedAt: null });
    expect((await getJob(db, b))!.events).toEqual(bMovedOn.events);
  });

  it('sends the undone timeline entry away, and a stale push cannot bring it back', async () => {
    const [a, b] = [await add('A'), await add('B')];
    const sent = (await getJob(db, b))!.job.appliedAt;
    const pulledBefore = await pullChanges(db, 0);
    const { moved: movedA } = await moveJobs(db, [a], 'interviewing');
    const { moved: movedB } = await moveJobs(db, [b], 'saved');
    const afterMove = await pullChanges(db, pulledBefore.cursor);
    const stale = (id: string) => {
      const change = afterMove.changes.find((item) => item.kind === 'upsert' && item.job.id === id);
      if (change?.kind !== 'upsert') throw new Error('Expected the moved job in the pull.');
      return change.job;
    };
    expect(stale(a)).toMatchObject({ status: 'interviewing' });
    expect(stale(b)).toMatchObject({ status: 'saved' });

    // One job goes back to applied, the other back through saved, which also restores its date sent.
    expect(await revertMoves(db, [...movedA, ...movedB])).toEqual({ reverted: 2 });
    const afterUndo = await pullChanges(db, afterMove.cursor);
    const undone = (id: string) => {
      const change = afterUndo.changes.find((item) => item.kind === 'upsert' && item.job.id === id);
      if (change?.kind !== 'upsert') throw new Error('Expected the undone job in the pull.');
      return change.job;
    };
    expect(undone(a)).toMatchObject({ status: 'applied', history: [expect.objectContaining({ status: 'applied' })] });
    expect(undone(b)).toMatchObject({ status: 'applied', appliedAt: sent?.getTime(), history: [expect.objectContaining({ status: 'applied' })] });

    // Devices that sent before they pulled the undo still carry the undone events and the old statuses.
    const [liveA, liveB] = await Promise.all([a, b].map(async (id) =>
      (await db.select({ updatedAt: schema.jobs.updatedAt }).from(schema.jobs).where(eq(schema.jobs.id, id)))[0]!));
    const retryA = await mutateJob(db, {
      kind: 'upsert',
      job: { ...stale(a), updatedAt: liveA.updatedAt.getTime() + 60_000 },
    });
    const retryB = await mutateJob(db, {
      kind: 'upsert',
      job: { ...stale(b), updatedAt: liveB.updatedAt.getTime() + 60_000 },
    });

    expect(retryA).toMatchObject({ kind: 'upsert', job: { status: 'applied' } });
    expect(retryB).toMatchObject({ kind: 'upsert', job: { status: 'applied', appliedAt: sent?.getTime() } });
    expect((await getJob(db, a))!).toMatchObject({ job: { status: 'applied' }, events: [expect.objectContaining({ status: 'applied' })] });
    expect((await getJob(db, b))!).toMatchObject({
      job: { status: 'applied', appliedAt: sent },
      events: [expect.objectContaining({ status: 'applied' })],
    });
  });

  it('lets a job be applied again on the same day after that move was undone', async () => {
    const id = await add('Same Day Co', 'Dev', 'saved');
    const pulledBefore = await pullChanges(db, 0);
    const { moved } = await moveJobs(db, [id], 'applied');
    const movedAt = (await getJob(db, id))!.events.find((event) => event.id === moved[0]!.eventId)!.at;
    expect(await revertMoves(db, moved)).toEqual({ reverted: 1 });
    expect((await getJob(db, id))!).toMatchObject({ job: { status: 'saved', appliedAt: null } });
    const [saved] = (await pullChanges(db, pulledBefore.cursor)).changes;
    if (saved?.kind !== 'upsert') throw new Error('Expected the undone job in the pull.');
    const later = new Date(movedAt.getTime() + 1_000);
    const [live] = await db.select({ updatedAt: schema.jobs.updatedAt }).from(schema.jobs).where(eq(schema.jobs.id, id));

    await mutateJob(db, {
      kind: 'upsert',
      job: {
        ...saved.job,
        status: 'applied',
        appliedAt: later.getTime(),
        updatedAt: live!.updatedAt.getTime() + 60_000,
        history: [...saved.job.history, { status: 'applied', at: later.getTime() }],
      },
    });

    expect((await getJob(db, id))!).toMatchObject({
      job: { status: 'applied', appliedAt: later },
      events: [expect.objectContaining({ status: 'saved' }), expect.objectContaining({ status: 'applied', at: later })],
    });
  });

  it('deletes jobs, tells the extension, and brings them back when undone', async () => {
    const [a, b] = [await add('A'), await add('B')];
    const cursor = (await pullChanges(db, 0)).cursor;
    expect((await deleteJobs(db, [a, b, a])).deleted.sort()).toEqual([a, b].sort());
    expect(await listJobs(db)).toEqual([]);
    expect((await pullChanges(db, cursor)).changes.map((c) => c.kind)).toEqual(['delete', 'delete']);

    const back = (await pullChanges(db, 0)).cursor;
    expect((await restoreJobs(db, [a, b, 'unknown'])).restored.sort()).toEqual([a, b].sort());
    expect(await jobIds()).toEqual([a, b].sort());
    expect((await pullChanges(db, back)).changes.map((c) => c.kind)).toEqual(['upsert', 'upsert']);
  });

  it('does not restore a job that was added again in the meantime', async () => {
    const a = await add('A');
    await deleteJobs(db, [a]);
    const again = await add('A');
    expect(await restoreJobs(db, [a])).toEqual({ restored: [] });
    expect(await jobIds()).toEqual([again]);
  });

  it('files replies under the jobs chosen, applies the statuses chosen, and undoes both', async () => {
    const [a, b] = [await add('A'), await add('B')];
    const original = (await getJob(db, a))!;
    await mail('m1', { jobId: a, receivedAt: new Date('2026-12-01') });
    await mail('m2', { jobId: a, kind: 'offer', receivedAt: new Date('2026-12-02') });
    await mail('m3', { jobId: b });
    const result = await acceptReplies(db, [
      { emailId: 'm2', jobId: a, status: 'offer' },
      { emailId: 'm1', jobId: a, status: 'interviewing' },
      { emailId: 'm3', jobId: b, status: null },
    ]);
    expect(result.skipped).toBe(0);
    expect(await pendingEmails(db)).toEqual([]);
    // The newest reply decides where the job ends up.
    expect(await statusOf(a)).toBe('offer');
    expect(await statusOf(b)).toBe('applied');
    expect(result.accepted.map((r) => r.emailId)).toEqual(['m1', 'm3', 'm2']);

    expect(await undoAcceptedReplies(db, result.accepted)).toEqual({ restored: 3 });
    expect(await statusOf(a)).toBe('applied');
    expect((await getJob(db, a))!.job).toMatchObject({ appliedAt: original.job.appliedAt });
    expect((await getJob(db, a))!.events).toEqual(original.events);
    expect((await pendingEmails(db)).map((e) => e.id).sort()).toEqual(['m1', 'm2', 'm3']);
  });

  it('dates a confirmed reply in bulk by when it arrived', async () => {
    const a = await add('A');
    await mail('m1', { jobId: a, kind: 'rejected', receivedAt: new Date('2026-11-20T09:00:00Z') });
    await acceptReplies(db, [{ emailId: 'm1', jobId: a, status: 'rejected' }]);
    expect((await getJob(db, a))!.events).toContainEqual(
      expect.objectContaining({ status: 'rejected', at: new Date('2026-11-20T09:00:00Z') }),
    );
  });

  it('skips replies already decided, and replies for a job deleted since', async () => {
    const [a, b] = [await add('A'), await add('B')];
    await mail('m1', { jobId: a });
    await mail('m2', { jobId: b });
    await mail('m3', { jobId: a });
    await acceptEmail(db, 'm1', a, null);
    await deleteJob(db, b);
    const result = await acceptReplies(db, [
      { emailId: 'm1', jobId: a, status: 'rejected' },
      { emailId: 'm2', jobId: b, status: 'rejected' },
      { emailId: 'm3', jobId: a, status: 'rejected' },
    ]);
    expect(result.accepted.map((r) => r.emailId)).toEqual(['m3']);
    expect(result.skipped).toBe(2);
    expect(await statusOf(a)).toBe('rejected');
  });

  it('does not undo a reply whose job moved on after it was filed', async () => {
    const a = await add('A');
    await mail('m1', { jobId: a });
    const { accepted } = await acceptReplies(db, [{ emailId: 'm1', jobId: a, status: 'interviewing' }]);
    await setStatus(db, a, 'offer');
    expect(await undoAcceptedReplies(db, accepted)).toEqual({ restored: 1 });
    expect(await statusOf(a)).toBe('offer');
    expect((await pendingEmails(db)).map((e) => e.id)).toEqual(['m1']);
  });

  it('ignores only the emails still waiting, and puts them back', async () => {
    await mail('p1');
    await mail('p2');
    await mail('f1', { state: 'found', company: 'Initech' });
    await mail('done', { state: 'accepted' });
    expect((await ignoreEmails(db, ['p1', 'p2', 'f1', 'done', 'nope'], 'pending')).ignored.sort()).toEqual(['p1', 'p2']);
    expect(await pendingEmails(db)).toEqual([]);
    expect(await foundApplications(db)).toHaveLength(1);
    expect(await restoreIgnored(db, ['p1', 'f1'], 'pending')).toEqual({ restored: 1 });
    expect((await pendingEmails(db)).map((e) => e.id)).toEqual(['p1']);
  });

  it('adds found applications as jobs at their latest stage, and removes them again on undo', async () => {
    await mail('i1', { state: 'found', company: 'Initech', kind: 'received', receivedAt: new Date('2026-11-01') });
    await mail('i2', { state: 'found', company: 'Initech', kind: 'rejected', receivedAt: new Date('2026-11-20') });
    await mail('h1', { state: 'found', company: 'Hooli', kind: 'interview' });
    const groups = (await foundApplications(db)).map((g) => ({ ids: g.ids, company: g.company, role: 'Developer' }));
    const { added, skipped } = await addFoundGroups(db, [...groups, { ids: ['gone'], company: 'Nobody', role: '' }]);
    expect(skipped).toBe(1);
    expect(added).toHaveLength(2);
    expect(await foundApplications(db)).toEqual([]);
    const jobs = await listJobs(db);
    expect(jobs.map((j) => [j.company, j.status]).sort()).toEqual([['Hooli', 'interviewing'], ['Initech', 'rejected']]);

    expect(await undoAddedFound(db, added)).toEqual({ restored: 2 });
    expect(await listJobs(db)).toEqual([]);
    expect((await foundApplications(db)).map((g) => g.company).sort()).toEqual(['Hooli', 'Initech']);
  });

  it('keeps a job on undo when it was on the board already, or got a reply since', async () => {
    const existing = await add('Initech', 'Developer');
    await mail('i1', { state: 'found', company: 'Initech', kind: 'received' });
    const first = await addFoundGroups(db, [{ ids: ['i1'], company: 'Initech', role: 'Developer' }]);
    expect(first.added[0]).toMatchObject({ jobId: existing, created: false });
    await undoAddedFound(db, first.added);
    expect(await jobIds()).toEqual([existing]);

    await mail('h1', { state: 'found', company: 'Hooli', kind: 'received' });
    const second = await addFoundGroups(db, [{ ids: ['h1'], company: 'Hooli', role: '' }]);
    await mail('h2', { jobId: second.added[0].jobId, state: 'accepted' });
    await undoAddedFound(db, second.added);
    expect(await jobIds()).toContain(second.added[0].jobId);
  });

  it('does not move a job back when an older application’s rejection is added', async () => {
    const existing = await add('Kake', 'Developer');
    await setStatus(db, existing, 'offer', new Date('2026-11-10'));
    await mail('old', { state: 'found', company: 'Kake', role: 'Developer', kind: 'rejected', receivedAt: new Date('2026-09-05') });

    const result = await addFoundGroups(db, [{ ids: ['old'], company: 'Kake', role: 'Developer' }]);

    expect(result.added).toMatchObject([{ jobId: existing, created: false }]);
    expect(await statusOf(existing)).toBe('offer');
    expect((await getJob(db, existing))!.events.some((event) => event.status === 'rejected')).toBe(false);
  });

  it('announces each change to open pages', async ({ onTestFinished }) => {
    const heard: string[] = [];
    const stop = await db.$client.listen('jobfill_changed', () => heard.push('changed'));
    onTestFinished(() => stop());
    const a = await add('A');
    heard.length = 0;
    await mail('p1');
    await ignoreEmails(db, ['p1'], 'pending');
    await moveJobs(db, [a], 'offer');
    await vi.waitFor(() => expect(heard.length).toBeGreaterThanOrEqual(2));
  });
});

describe('scheduled activities', () => {
  // December in Europe/Berlin, so `now` is the 12th of December in the owner's calendar.
  const now = new Date('2026-12-12T10:00:00Z');
  const item = (day: string, over: Partial<ActivityInput> = {}): ActivityInput =>
    ({ kind: 'follow-up', day, time: null, notes: '', ...over });

  it('loads Today’s schedule in one narrow query, without deleted or closed jobs', async () => {
    const live = await add('Acme');
    const closed = await add('Closed Co');
    const gone = await add('Gone Co');
    await setStatus(db, closed, 'rejected');
    await deleteJob(db, gone);
    await addActivity(db, live, item('2026-12-12', { notes: 'Ask for feedback' }));
    await addActivity(db, live, item('2026-12-15', { kind: 'interview', time: '14:30' }));
    await addActivity(db, closed, item('2026-12-13', { kind: 'deadline' }));
    await addActivity(db, gone, item('2026-12-12'));
    queries.length = 0;

    const due = await dueActivities(db, now);
    expect(due.map((a) => [a.company, a.day, a.kind])).toEqual([
      ['Acme', '2026-12-12', 'follow-up'],
      ['Acme', '2026-12-15', 'interview'],
    ]);
    expect(due[0]).toMatchObject({ notes: 'Ask for feedback', time: null, title: 'Developer' });
    expect(due[1]).toMatchObject({ time: '14:30' });
    expect(queries).toHaveLength(1);
    // Only what Today draws: the query filters on job columns but never reads them.
    const selected = queries[0].slice(0, queries[0].indexOf(' from '));
    expect(selected).not.toMatch(/completed_at|updated_at|created_at|location|url_key|applied_at|"jobs"\."notes"|"jobs"\."status"/);
  });

  it('keeps every overdue item, today and seven days ahead, and nothing later', async () => {
    const id = await add('Acme');
    for (const day of ['2026-12-05', '2026-12-12', '2026-12-18', '2026-12-19', '2026-12-20']) {
      await addActivity(db, id, item(day));
    }
    const due = await dueActivities(db, now);
    expect(due.map((a) => a.day)).toEqual(['2026-12-05', '2026-12-12', '2026-12-18', '2026-12-19']);
  });

  it('lists a job’s whole schedule in one query, open items first, soonest first', async () => {
    const id = await add('Acme');
    await addActivity(db, id, item('2026-12-18', { kind: 'deadline' }));
    await addActivity(db, id, item('2026-12-12'));
    await addActivity(db, id, item('2026-12-15', { kind: 'interview', time: '10:00' }));
    const [done] = await listJobActivities(db, id);
    await completeActivity(db, done.id);
    queries.length = 0;

    const items = await listJobActivities(db, id);
    expect(queries).toHaveLength(1);
    expect(items.map((a) => [a.kind, a.day, !!a.completedAt])).toEqual([
      ['interview', '2026-12-15', false],
      ['deadline', '2026-12-18', false],
      ['follow-up', '2026-12-12', true],
    ]);
  });

  it('never touches the job’s status, whatever the owner schedules', async () => {
    const id = await add('Acme');
    await addActivity(db, id, item('2026-12-12'));
    const before = await db.$count(schema.statusEvents);
    const [added] = await listJobActivities(db, id);
    await completeActivity(db, added.id);
    await reopenActivity(db, added.id);
    await updateActivity(db, added.id, item('2026-12-14'));
    await deleteActivity(db, added.id);

    expect((await getJob(db, id))!.job.status).toBe('applied');
    expect(await db.$count(schema.statusEvents)).toBe(before);
  });

  it('takes an item off Today when it is done, and back when reopened', async () => {
    const id = await add('Acme');
    await addActivity(db, id, item('2026-12-12'));
    const [added] = await listJobActivities(db, id);
    await completeActivity(db, added.id);
    expect(await dueActivities(db, now)).toEqual([]);
    // Completing twice changes nothing.
    expect(await completeActivity(db, added.id)).toBe(false);
    await reopenActivity(db, added.id);
    expect(await dueActivities(db, now)).toHaveLength(1);
  });

  it('moves an item to the day the owner entered, and takes it off Today when that day is far off', async () => {
    const id = await add('Acme');
    await addActivity(db, id, item('2026-12-12'));
    const [added] = await listJobActivities(db, id);
    await updateActivity(db, added.id, { kind: 'follow-up', day: '2027-01-20', time: null, notes: 'Later' });
    expect(await dueActivities(db, now)).toEqual([]);
    await updateActivity(db, added.id, { kind: 'deadline', day: '2026-12-14', time: null, notes: 'Sooner' });
    const [moved] = await listJobActivities(db, id);
    expect(moved).toMatchObject({ kind: 'deadline', day: '2026-12-14', notes: 'Sooner' });
    expect(await dueActivities(db, now)).toHaveLength(1);
  });

  it('refuses to schedule around a job that is gone, and leaves its items alone', async () => {
    const id = await add('Acme');
    await addActivity(db, id, item('2026-12-12'));
    const [added] = await listJobActivities(db, id);
    await deleteJob(db, id);

    expect(await addActivity(db, id, item('2026-12-14'))).toBe(false);
    expect(await updateActivity(db, added.id, item('2026-12-14'))).toBe(false);
    expect(await completeActivity(db, added.id)).toBe(false);
    expect(await reopenActivity(db, added.id)).toBe(false);
    // Today shows nothing of it; the row itself is left for the day the job comes back.
    expect(await dueActivities(db, now)).toEqual([]);
    expect(await listJobActivities(db, id)).toHaveLength(1);
    // A trashed job's item cannot be deleted either, so restoring the job brings its schedule back.
    expect(await deleteActivity(db, added.id)).toBe(false);
    expect(await listJobActivities(db, id)).toHaveLength(1);
  });

  it('an interview needs a time of day; the other kinds are date-only', () => {
    expect(checkKindTime({ kind: 'interview', time: null })).toBe('An interview needs a time of day.');
    expect(checkKindTime({ kind: 'interview', time: '14:30' })).toBeNull();
    expect(checkKindTime({ kind: 'follow-up', time: '09:00' })).toMatch(/date-only/);
    expect(checkKindTime({ kind: 'deadline', time: null })).toBeNull();
  });

  it('rejects days and times that are not real', () => {
    const input = (over: Record<string, unknown>) => activityInput.safeParse({
      kind: 'follow-up', day: '2026-12-12', time: null, notes: '', ...over,
    });
    expect(input({ day: '2026-02-30' }).success).toBe(false);
    expect(input({ day: '12-12-2026' }).success).toBe(false);
    expect(input({ time: '24:00' }).success).toBe(false);
    expect(input({ time: '9:30' }).success).toBe(false);
    expect(input({ day: '2026-12-12', time: '09:30', kind: 'interview' }).success).toBe(true);
  });

  it('migrates the due and per-job indexes', async () => {
    const indexes = await db.select({ definition: sql<string>`indexdef` })
      .from(sql`pg_indexes`)
      .where(sql`tablename = 'job_activities'`);

    expect(indexes.map(({ definition }) => definition)).toEqual(expect.arrayContaining([
      expect.stringMatching(/job_activities_due.*\(day\).*WHERE.*completed_at IS NULL/),
      expect.stringMatching(/job_activities_job.*\(job_id\)$/),
    ]));
  });
});

describe('saved posting text and contacts', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  /** The panel's value, parsed the way the action parses it. */
  const reference = (over: Partial<JobReference> = {}): JobReference => {
    const parsed = parseJobReference({
      description: 'We are hiring a senior engineer.',
      contacts: [{ name: 'Anna Weber', role: 'Recruiter', email: 'anna@example.de' }],
      ...over,
    });
    if (!parsed.ok) throw new Error('The test value did not parse.');
    return parsed.value;
  };
  /** One job as it appears in an export or backup file. */
  const fileJob = (over: Record<string, unknown> = {}) => ({
    id: 'file-job', company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '',
    status: 'applied' as const, notes: '', appliedAt: 1, createdAt: 1, updatedAt: 1,
    history: [{ status: 'applied' as const, at: 1 }], ...over,
  });
  const file = (jobs: object[]) => backupJobs.parse(jobs);

  it('saves what the panel sends, reads it back in one narrow query, and clears back to nothing', async () => {
    const id = await add('Acme');
    expect(await saveJobReference(db, id, reference())).toBe(true);
    queries.length = 0;

    expect(await readJobReference(db, id)).toEqual(reference());
    expect(queries).toHaveLength(1);
    // Only what the panel draws; the row's bookkeeping stays out.
    expect(queries[0]).not.toMatch(/updated_at|created_at/);

    // Clearing both halves is a save too, and it leaves no empty row behind.
    expect(await saveJobReference(db, id, reference({ description: '', contacts: [] }))).toBe(true);
    expect(await readJobReference(db, id)).toBeNull();
    expect(await db.$count(schema.jobReferences)).toBe(0);
  });

  it('refuses to save behind a job the owner deleted, and keeps what was saved before', async () => {
    const id = await add('Acme');
    await saveJobReference(db, id, reference());
    await deleteJob(db, id);

    expect(await saveJobReference(db, id, reference({ description: 'Too late' }))).toBe(false);
    // The earlier value waits for the day the job comes back, like the schedule does.
    expect(await readJobReference(db, id)).toEqual(reference());
  });

  it('announces each save to open pages', async ({ onTestFinished }) => {
    const heard: string[] = [];
    const stop = await db.$client.listen('jobfill_changed', () => heard.push('changed'));
    onTestFinished(() => stop());
    const id = await add('Acme');

    await saveJobReference(db, id, reference());
    await vi.waitFor(() => expect(heard.length).toBeGreaterThanOrEqual(1));
  });

  it('never reaches the extension sync, whatever the owner saves', async () => {
    const id = await add('Acme');
    const cursor = (await pullChanges(db, 0)).cursor;
    await saveJobReference(db, id, reference());
    await saveJobReference(db, id, reference({ description: '', contacts: [] }));
    expect((await pullChanges(db, cursor)).changes).toEqual([]);
  });

  it('exports posting details, the schedule and the preparation with each job, and the import takes them back', async () => {
    const kept = (await addJob(db, { ...blank, company: 'Acme', title: 'Dev', url: 'https://acme.io/jobs/1' }, 'applied')).id;
    await saveJobReference(db, kept, reference());
    await addActivity(db, kept, { kind: 'follow-up', day: '2026-12-14', time: null, notes: 'Ask for feedback' });
    await addActivity(db, kept, { kind: 'interview', day: '2026-12-15', time: '10:00', notes: '' });
    const [first] = await listJobActivities(db, kept);
    await completeActivity(db, first.id);
    await addPrepNote(db, kept, { notes: 'Reread the posting', questions: 'Ask about on-call' });
    // A deleted job takes neither its details, its schedule nor its preparation into the file.
    const gone = await add('Gone Co');
    await saveJobReference(db, gone, reference({ description: 'Private posting' }));
    await addActivity(db, gone, { kind: 'deadline', day: '2026-12-13', time: null, notes: '' });
    await addPrepNote(db, gone, { notes: 'Private preparation', questions: '' });
    await deleteJob(db, gone);
    queries.length = 0;

    const exported = await exportJobs(db);
    expect(queries.filter((query) => /^select/i.test(query))).toHaveLength(5);
    expect(exported).toHaveLength(1);
    expect(exported[0]).toMatchObject({
      id: kept,
      reference: reference(),
      activities: [
        expect.objectContaining({ kind: 'follow-up', day: '2026-12-14', completedAt: expect.any(Number) }),
        { kind: 'interview', day: '2026-12-15', time: '10:00', notes: '', completedAt: null },
      ],
      prepNotes: [expect.objectContaining({ notes: 'Reread the posting', questions: 'Ask about on-call', createdAt: expect.any(Number) })],
    });
    expect(JSON.stringify(exported)).not.toMatch(/Private posting|Private preparation|Gone Co|deadline/);

    const json = JSON.parse(exportJson(exported, now));
    expect(json).toMatchObject({ format: 'jobfill-jobs', version: 5 });
    expect(json).not.toHaveProperty('templates');
    await db.delete(schema.statusEvents);
    // eslint-disable-next-line jobfill/no-job-hard-delete -- the test empties the table to prove an import restores it; no device syncs here
    await db.delete(schema.jobs);
    expect(await importJobs(db, file(json.applications))).toEqual({ added: 1, skipped: 0, filled: 0 });
    expect(await readJobReference(db, kept)).toEqual(reference());
    expect((await listJobActivities(db, kept)).map((a) => [a.kind, a.day, !!a.completedAt])).toEqual([
      ['interview', '2026-12-15', false],
      ['follow-up', '2026-12-14', true],
    ]);
    expect((await listPrepNotes(db, kept)).map((note) => [note.notes, note.questions])).toEqual([
      ['Reread the posting', 'Ask about on-call'],
    ]);
    // Re-exporting what the import stored reproduces the same file.
    expect(await exportJobs(db)).toEqual(exported);
  });

  it('fills a job’s posting text and preparation from a file only where nothing is saved', async () => {
    const id = await add('Acme');
    const fromFile = (over: Record<string, unknown> = {}) => ({
      id, company: 'Acme', title: 'Developer', status: 'applied', createdAt: 1, updatedAt: 2,
      postingText: 'Pasted \u0000posting\r\nline', prepNotes: [{ notes: 'First round', questions: 'Ask why', createdAt: Date.parse('2026-12-10T09:00:00Z') }],
      ...over,
    });

    expect(await importJobs(db, backupJobs.parse([fromFile()]))).toEqual({ added: 0, skipped: 1, filled: 1 });
    // The same cleaning as a sync push, so a hand-edited file cannot put a NUL into Postgres.
    expect((await getJob(db, id))!.job.postingText).toBe('Pasted posting\nline');
    expect((await listPrepNotes(db, id)).map((note) => note.notes)).toEqual(['First round']);

    // Importing the same file again changes nothing, and a saved posting text is not overwritten.
    expect(await importJobs(db, backupJobs.parse([fromFile()]))).toEqual({ added: 0, skipped: 1, filled: 0 });
    await db.update(schema.jobs).set({ postingText: 'Typed here' }).where(eq(schema.jobs.id, id));
    expect(await importJobs(db, backupJobs.parse([fromFile({ postingText: 'From the file' })]))).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect((await getJob(db, id))!.job.postingText).toBe('Typed here');
    // A cleared posting text is the owner's clear, not an absent one, so a file does not fill it.
    await db.update(schema.jobs).set({ postingText: '' }).where(eq(schema.jobs.id, id));
    expect(await importJobs(db, backupJobs.parse([fromFile({ postingText: 'From the file' })]))).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect((await getJob(db, id))!.job.postingText).toBe('');
    expect(await listPrepNotes(db, id)).toHaveLength(1);
  });

  it('keeps posting text edited on the web when the extension records the job again', async () => {
    const recorded = {
      id: 'edited-web', company: 'Acme', title: 'Developer', location: '', url: 'https://example.com/jobs/1',
      urlKey: '', source: '', status: 'applied' as const, notes: '', createdAt: 10, updatedAt: 20,
      history: [{ status: 'applied' as const, at: 20 }],
    };
    await mutateJob(db, { kind: 'upsert', job: { ...recorded, postingText: 'Read from the posting' } });
    await saveJobReference(db, 'edited-web', { description: 'Edited on the web', contacts: [] });

    // The extension records the same job again from its page, reading another description.
    await mutateJob(db, {
      kind: 'upsert', job: { ...recorded, postingText: 'Read from the page again', updatedAt: Date.now() + 60_000 },
    });

    expect(postingFor(await readJobReference(db, 'edited-web'), (await getJob(db, 'edited-web'))!.job.postingText))
      .toBe('Edited on the web');
  });

  it('reads the follow-up templates with one narrow query and keeps them when a file has a damaged pair', async () => {
    queries.length = 0;
    expect(await readFollowUpTemplates(db)).toEqual(DEFAULT_FOLLOW_UP_TEMPLATES);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^select "follow_up_templates" from "app_settings"/);
    // An export carries only what was saved, never the starter texts.
    expect(await storedFollowUpTemplates(db)).toBeNull();
    expect(JSON.parse(exportJson([], new Date('2026-12-12T10:00:00Z')))).not.toHaveProperty('templates');

    await saveFollowUpTemplates(db, DEFAULT_FOLLOW_UP_TEMPLATES);
    expect(await storedFollowUpTemplates(db)).toEqual(DEFAULT_FOLLOW_UP_TEMPLATES);
    expect(JSON.parse(exportJson([], new Date('2026-12-12T10:00:00Z'), (await storedFollowUpTemplates(db)) ?? undefined)).templates)
      .toEqual(DEFAULT_FOLLOW_UP_TEMPLATES);

    const good = { de: { subject: 'Hallo', body: 'Text' }, en: { subject: 'Hello', body: 'Text' } };
    expect(await importFollowUpTemplates(db, good)).toBe('kept');
    expect(await readFollowUpTemplates(db)).toEqual(DEFAULT_FOLLOW_UP_TEMPLATES);
    expect(await importFollowUpTemplates(db, { de: { subject: 5 } })).toBe('invalid');
    expect(await readFollowUpTemplates(db)).toEqual(DEFAULT_FOLLOW_UP_TEMPLATES);
  });

  it('does not let an import overwrite templates saved while it runs', async ({ onTestFinished }) => {
    const owner = { de: { subject: 'Meins', body: 'Text' }, en: { subject: 'Mine', body: 'Text' } };
    const file = { de: { subject: 'Aus der Datei', body: 'Text' }, en: { subject: 'From the file', body: 'Text' } };
    // The settings row exists without templates, as it does on a migrated install.
    await chooseJudge(db, 'jev');
    const query = db.$client.query.bind(db.$client);
    let saved = false;
    const spy = vi.spyOn(db.$client, 'query').mockImplementation(async (...args: Parameters<typeof query>) => {
      // The owner's save commits between whatever the import read and its first write.
      if (!saved && /^(insert|update)/i.test(args[0])) {
        saved = true;
        await saveFollowUpTemplates(db, owner);
      }
      return query(...args);
    });
    onTestFinished(() => spy.mockRestore());

    expect(await importFollowUpTemplates(db, file)).toBe('kept');
    expect(saved).toBe(true);
    expect(await storedFollowUpTemplates(db)).toEqual(owner);
  });

  it('imports templates into a settings row that has none', async () => {
    const file = { de: { subject: 'Hallo', body: 'Text' }, en: { subject: 'Hello', body: 'Text' } };
    await chooseJudge(db, 'jev');

    expect(await importFollowUpTemplates(db, file)).toBe('imported');
    expect(await storedFollowUpTemplates(db)).toEqual(file);
    expect(await chosenJudge(db)).toBe('jev');
  });

  it('restores every prep note an export holds, however many, and a second import changes nothing', async () => {
    const id = await add('Acme');
    const at = new Date('2026-12-10T09:00:00Z');
    await db.insert(schema.jobPrepNotes).values([
      ...Array.from({ length: 501 }, (_, i) => ({ jobId: id, notes: `Round ${i}`, questions: '', createdAt: at, updatedAt: at })),
      // Two different entries that read the same when their parts are joined by line breaks.
      { jobId: id, notes: 'a\nb', questions: 'c', createdAt: at, updatedAt: at },
      { jobId: id, notes: 'a', questions: 'b\nc', createdAt: at, updatedAt: at },
    ]);
    const words = async (jobId: string) => (await listPrepNotes(db, jobId)).map((n) => JSON.stringify([n.notes, n.questions])).sort();
    const before = await words(id);
    const exported = JSON.parse(exportJson(await exportJobs(db), at)).applications;

    // Onto the job that lost its notes: every one of them comes back, once.
    await db.delete(schema.jobPrepNotes);
    expect(await importJobs(db, backupJobs.parse(exported))).toEqual({ added: 0, skipped: 1, filled: 1 });
    expect(await words(id)).toEqual(before);
    expect(await importJobs(db, backupJobs.parse(exported))).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect(await words(id)).toEqual(before);

    // Reset the isolated fixture to simulate restoring onto a server that has never seen the job.
    await db.delete(schema.statusEvents);
    // eslint-disable-next-line jobfill/no-job-hard-delete -- test fixture reset before a full restore
    await db.delete(schema.jobs);
    expect(await importJobs(db, backupJobs.parse(exported))).toEqual({ added: 1, skipped: 0, filled: 0 });
    expect(await importJobs(db, backupJobs.parse(exported))).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect(await words(id)).toEqual(before);
  });

  it('refuses a backup with an empty or invisible tag, and cleans the new fields', () => {
    const empty = backupJobs.safeParse([fileJob({ tags: [''] })]);
    expect(empty.success).toBe(false);

    // A control-only tag strips to empty and is refused rather than stored as a blank tag.
    const nul = backupJobs.safeParse([fileJob({ tags: ['a\u0000b'] })]);
    expect(nul.success).toBe(true);
    if (nul.success) expect(nul.data[0].tags).toEqual(['ab']);
    expect(backupJobs.safeParse([fileJob({ tags: ['\u0000'] })]).success).toBe(false);

    const spaced = backupJobs.safeParse([fileJob({ salary: '  90k €  ', tags: [' Frontend '] })]);
    expect(spaced.success).toBe(true);
    if (spaced.success) {
      expect(spaced.data[0]).toMatchObject({ salary: '90k €', tags: ['Frontend'] });
    }
  });

  it('refuses a file whose prep note is empty once cleaned', () => {
    const parsed = backupJobs.safeParse([
      fileJob({ prepNotes: [{ notes: '\u0000\u0007', questions: '  ', createdAt: 1 }] }),
    ]);

    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues[0].message).toBe('Write a note or a question first.');
  });

  it('reads the job page’s job with its posting text in four narrow queries', async () => {
    const id = await add('Acme');
    queries.length = 0;

    expect((await getJob(db, id))!.job.postingText).toBe('');
    expect(queries).toHaveLength(4);
    expect(queries[0]).toMatch(/^select .*"posting_text"/);
    expect(queries[0]).toMatch(/from "jobs"/);
  });

  it('keeps a version 1 file importable, with no details or schedule in it', async () => {
    expect(await importJobs(db, file([fileJob({ company: 'Old Co' })]))).toEqual({ added: 1, skipped: 0, filled: 0 });
    expect(await readJobReference(db, 'file-job')).toBeNull();
    expect(await listJobActivities(db, 'file-job')).toEqual([]);
  });

  it('refuses a file whose schedule breaks the kind and time rule, before anything is written', () => {
    // The same two mistakes the add form refuses, refused by the same rule.
    const noTime = backupJobs.safeParse([{
      ...fileJob(),
      activities: [{ kind: 'interview', day: '2026-12-15', time: null, notes: '' }],
    }]);
    expect(noTime.success).toBe(false);
    if (!noTime.success) expect(noTime.error.issues[0].message).toBe('An interview needs a time of day.');

    const withTime = backupJobs.safeParse([{
      ...fileJob(),
      activities: [{ kind: 'follow-up', day: '2026-12-14', time: '09:00', notes: '' }],
    }]);
    expect(withTime.success).toBe(false);
    if (!withTime.success) expect(withTime.error.issues[0].message).toBe('Follow-up is date-only, so leave the time empty.');

    // One bad item refuses the whole file, good jobs in it included, so no part is written.
    const mixed = backupJobs.safeParse([
      fileJob({ id: 'good-job', company: 'Good Co' }),
      { ...fileJob({ id: 'bad-job' }), activities: [{ kind: 'interview', day: '2026-12-15', time: null, notes: '' }] },
    ]);
    expect(mixed.success).toBe(false);
  });

  it('keeps an imported item open when the file leaves it open', async () => {
    expect(await importJobs(db, file([{
      ...fileJob(),
      activities: [
        { kind: 'follow-up', day: '2026-12-14', time: null, notes: '', completedAt: 5 },
        { kind: 'interview', day: '2026-12-15', time: '10:00', notes: '', completedAt: null },
        { kind: 'deadline', day: '2026-12-16', time: null, notes: '' },
      ],
    }]))).toEqual({ added: 1, skipped: 0, filled: 0 });
    // A done item keeps its moment; an open one stays null, said so or left out entirely.
    expect((await listJobActivities(db, 'file-job')).map((a) => [a.kind, a.completedAt?.getTime() ?? null])).toEqual([
      ['interview', null],
      ['deadline', null],
      ['follow-up', 5],
    ]);
  });

  it('importing the same file twice changes nothing the second time', async () => {
    const withDetails = file([{
      ...fileJob(),
      reference: reference(),
      activities: [{ kind: 'follow-up', day: '2026-12-14', time: null, notes: 'Ask for feedback', completedAt: 5 }],
    }]);
    expect(await importJobs(db, withDetails)).toEqual({ added: 1, skipped: 0, filled: 0 });

    // The owner edits both halves after the first import; the file's copies are now older.
    await saveJobReference(db, 'file-job', reference({ description: 'Edited here.' }));
    await addActivity(db, 'file-job', { kind: 'deadline', day: '2026-12-13', time: null, notes: '' });

    expect(await importJobs(db, withDetails)).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect(await readJobReference(db, 'file-job')).toEqual(reference({ description: 'Edited here.' }));
    expect((await listJobActivities(db, 'file-job')).map((a) => [a.kind, a.day, !!a.completedAt])).toEqual([
      ['deadline', '2026-12-13', false],
      ['follow-up', '2026-12-14', true],
    ]);
  });

  it('brings a backup job’s details and schedule to the live job it lands on, without overwriting', async () => {
    const twin = (await addJob(db, { ...blank, company: 'Other name', url: 'https://twin.example/jobs/1' }, 'applied')).id;
    await addActivity(db, twin, { kind: 'follow-up', day: '2026-12-12', time: null, notes: 'Nudge' });
    const backup = file([{
      ...fileJob({ company: 'Different Co', url: 'https://twin.example/jobs/1' }),
      reference: reference(),
      activities: [
        { kind: 'follow-up', day: '2026-12-12', time: null, notes: 'Nudge' },
        { kind: 'interview', day: '2026-12-16', time: '14:30', notes: 'Panel' },
      ],
    }]);

    expect(await importJobs(db, backup)).toEqual({ added: 0, skipped: 1, filled: 1 });
    expect(await readJobReference(db, twin)).toEqual(reference());
    // The identical item did not double; the new one arrived.
    expect((await listJobActivities(db, twin)).map((a) => [a.kind, a.day, a.notes])).toEqual([
      ['follow-up', '2026-12-12', 'Nudge'],
      ['interview', '2026-12-16', 'Panel'],
    ]);
    // Re-importing still changes nothing.
    expect(await importJobs(db, backup)).toEqual({ added: 0, skipped: 1, filled: 0 });
  });

  it('gives a job already here nothing when its row in the file is empty, and skips deleted jobs', async () => {
    const twin = (await addJob(db, { ...blank, company: 'Twin Co', url: 'https://twin.example/jobs/2' }, 'applied')).id;
    const gone = await add('Gone Co');
    await deleteJob(db, gone);

    expect(await importJobs(db, file([
      fileJob({ company: 'Twin Co', url: 'https://twin.example/jobs/2' }),
      fileJob({ id: gone, company: 'Gone Co', reference: reference({ description: 'Not back' }), activities: [{ kind: 'follow-up', day: '2026-12-14', time: null, notes: '' }] }),
    ]))).toEqual({ added: 0, skipped: 2, filled: 0 });
    expect(await readJobReference(db, twin)).toBeNull();
    expect(await readJobReference(db, gone)).toBeNull();
    expect(await listJobActivities(db, gone)).toEqual([]);
  });

  it('stores no empty reference row, on a new job or one already here', async () => {
    // The value parses but holds nothing: whitespace for text, a contact row nobody typed.
    const empty = reference({ description: '   ', contacts: [{ name: '', role: '', email: '' }] });
    const twin = (await addJob(db, { ...blank, company: 'Twin Co', url: 'https://twin.example/jobs/3' }, 'applied')).id;

    expect(await importJobs(db, file([
      fileJob({ id: 'empty-new', company: 'Empty Co', reference: empty }),
      fileJob({ id: 'file-twin', company: 'Other name', url: 'https://twin.example/jobs/3', reference: empty }),
    ]))).toEqual({ added: 1, skipped: 1, filled: 0 });
    expect(await db.$count(schema.jobReferences)).toBe(0);
    expect(await readJobReference(db, 'empty-new')).toBeNull();
    expect(await readJobReference(db, twin)).toBeNull();

    // The empty value never claimed the row, so a later file with something to say fills in.
    expect(await importJobs(db, file([
      fileJob({ id: 'file-twin', company: 'Other name', url: 'https://twin.example/jobs/3', reference: reference() }),
    ]))).toEqual({ added: 0, skipped: 1, filled: 1 });
    expect(await readJobReference(db, twin)).toEqual(reference());
  });

  it('imports details and a schedule without sending them to the extension sync', async () => {
    await importJobs(db, file([{
      ...fileJob(),
      reference: reference(),
      activities: [{ kind: 'interview', day: '2026-12-15', time: '10:00', notes: '', completedAt: 7 }],
    }]));
    const pulled = await pullChanges(db, 0);
    expect(pulled.changes).toEqual([expect.objectContaining({ kind: 'upsert', job: expect.objectContaining({ id: 'file-job' }) })]);
    // The change carries the job the extension knows, and nothing only the web app keeps.
    expect(JSON.stringify(pulled)).not.toMatch(/reference|activities|anna@example\.de|Anna Weber/);
  });
});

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
      id: zebra.id, company: '', title: '', location: '', url: '', urlKey: '', source: '', status: 'saved', notes: '',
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
    expect(await addActivity(db, id, { kind: 'follow-up', day: '2026-12-20', time: null, notes: '' })).toBe(true);
    expect((await getJob(db, id))!.job.noResponseAt).toEqual(closedAt);
    expect(await addActivity(db, id, { kind: 'interview', day: '2026-12-20', time: '14:30', notes: '' })).toBe(true);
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

describe('export completeness', () => {
  const TABLES_NOT_EXPORTED: Record<string, string> = {
    job_aliases: 'sync bookkeeping: maps an extension-local job id to the server job',
    device_tokens: 'credentials for browsers; a restore must never revive a token',
    calendar_feeds: 'the private calendar subscription link; its token hash is a secret and a restore must never revive a link the owner already turned off',
    superseded_status_events: 'sync merge bookkeeping, rebuilt as the owner corrects history',
    emails: 'mail stays out by design; Gmail is the source and replies are found again',
    gmail_messages: 'cache of mail read from Gmail, refilled by the worker',
    gmail_account: 'the connected Gmail account and its encrypted refresh token',
    app_settings: 'instance settings (the sorters and their word rules, the accent colour, the Home layout) and the sync epoch, which must differ after a restore; follow-up templates travel at the top of the file. The accent follows the server and the extension, and the Home layout stays web-only, never a file',
    waitlist_signups: 'public sign-ups, not the owner’s job data',
    pairing_codes: 'one-time codes that die in ten minutes; a restore must never revive one',
    mcp_proposals: 'agent suggestions waiting for approval; nothing in them is the owner’s data until accepted',
    interview_invitations: 'calendars read from mail, web-only like the schedule; the interview the owner adds is exported with the job, the offer itself is not',
    interview_invitation_decisions: 'the owner’s per-job choices about invitations (linked interview, applied start, dismissal), web-only; the linked interview is exported with the job',
    job_views: 'when the owner last opened each job on the web, display-only for reply markers; never synced or exported',
  };
  const COLUMNS_NOT_EXPORTED: Record<string, string> = {
    'jobs.deleted_at': 'deleted jobs stay out of the file; the column only marks them',
    'jobs.purged_at': 'an erased job is deleted too, so it stays out of the file',
    'jobs.trashed_at': 'the server\'s Trash clock for a deleted job, which stays out of the file with it',
    'jobs.revision': 'sync cursor, assigned by the server on every write',
    'effort_entries.deleted_at': 'deleted effort entries stay out of the file; the column only marks them',
    'job_activities.id': 'regenerated on import',
    'job_activities.job_id': 'the row nests under its job in the file',
    'job_activities.created_at': 'regenerated on import',
    'job_activities.updated_at': 'regenerated on import',
    'job_references.job_id': 'the row nests under its job in the file',
    'job_references.updated_at': 'regenerated on import',
    'job_prep_notes.id': 'regenerated on import',
    'job_prep_notes.job_id': 'the row nests under its job in the file',
    'job_prep_notes.updated_at': 'regenerated on import',
    'status_events.id': 'regenerated on import',
    'status_events.job_id': 'the row nests under its job in the file',
  };
  /** Values the import accepts as they are, where a made-up string would be refused or rewritten. */
  const VALID: Record<string, unknown> = {
    'jobs.status': 'applied',
    'jobs.applied_at': new Date('2026-12-01T12:00:00Z'),
    'jobs.url': 'https://sentinel.example/job',
    'jobs.url_key': 'sentinel.example/job',
    'jobs.company_meta': { website: 'https://sentinel.example/' },
    'jobs.requirements': ['Sentinel requirement'],
    'jobs.tasks': ['Sentinel task'],
    'jobs.arrangement': 'remote',
    'job_activities.kind': 'interview',
    'job_activities.time': '14:30',
    'job_references.contacts': [{ name: 'Sentinel Contact', role: 'Recruiter', email: 'sentinel@example.de' }],
    'calendar_entries.time': '14:30',
    'status_events.at': new Date('2026-12-01T12:00:00Z'),
  };

  const tables = Object.values(schema).filter((value) => is(value, PgTable)) as PgTable[];
  const exported = ['jobs', 'job_activities', 'job_references', 'job_prep_notes', 'status_events', 'calendar_entries', 'effort_entries'];
  const name = (table: PgTable) => getTableConfig(table).name;
  const columnsOf = (table: PgTable) => Object.entries(getTableColumns(table))
    .map(([key, column]) => ({ key, column, id: `${name(table)}.${column.name}` }));

  it('has no table or column that is neither exported nor explained', () => {
    const names = tables.map(name);
    expect(names.filter((table) => !exported.includes(table) && !(table in TABLES_NOT_EXPORTED)),
      'Export these tables in web/lib/export.ts and the import, or list them in TABLES_NOT_EXPORTED with a reason').toEqual([]);
    const ids = new Set(tables.flatMap((table) => columnsOf(table).map(({ id }) => id)));
    expect([...Object.keys(TABLES_NOT_EXPORTED), ...exported].filter((table) => !names.includes(table)),
      'A table named here no longer exists').toEqual([]);
    expect(Object.keys(COLUMNS_NOT_EXPORTED).filter((id) => !ids.has(id)),
      'A column named here no longer exists').toEqual([]);
  });

  it('exports every column of the exported tables, and the import takes each one back', async () => {
    let n = 0;
    const jobId = 'sentinel-jobs-id';
    const sentinel = (table: string, column: PgColumn) => {
      const id = `${table}.${column.name}`;
      if (id in VALID) return VALID[id];
      if (table !== 'jobs' && column.name === 'job_id') return jobId;
      n++;
      if (column.enumValues) return column.enumValues[n % column.enumValues.length];
      if (column.columnType === 'PgUUID') return crypto.randomUUID();
      if (column.columnType === 'PgDateString') return new Date(Date.UTC(2026, 2, 10 + n)).toISOString().slice(0, 10);
      if (column.columnType === 'PgTimestamp') return new Date(1_800_000_000_000 + n * 60_000);
      if (column.dataType === 'array') return [`sentinel-${table}-${column.name}`];
      if (column.dataType === 'boolean') return true;
      return column.dataType === 'string' ? `sentinel-${table}-${column.name}` : n;
    };
    const rows = (table: PgTable) => Object.fromEntries(columnsOf(table)
      .filter(({ id }) => !['jobs.deleted_at', 'jobs.trashed_at', 'jobs.purged_at', 'effort_entries.deleted_at'].includes(id))
      .map(({ key, column }) => [key, sentinel(name(table), column)]));
    const seeded = exported.map((table) => tables.find((candidate) => name(candidate) === table)!);
    const values = new Map(seeded.map((table) => [name(table), rows(table)]));
    for (const table of seeded) await db.insert(table).values(values.get(name(table))!);

    /** An object somewhere in the file holds this key with this value. */
    const present = (node: unknown, key: string, expected: unknown): boolean =>
      !!node && typeof node === 'object' &&
      ((key in node && JSON.stringify((node as Record<string, unknown>)[key]) === JSON.stringify(expected)) ||
        Object.values(node).some((child) => present(child, key, expected)));
    const missing = (file: unknown) => seeded.flatMap((table) => columnsOf(table)
      .filter(({ id }) => !(id in COLUMNS_NOT_EXPORTED))
      .flatMap(({ key, id }) => {
        const value = values.get(name(table))![key];
        return present(file, key, value instanceof Date ? value.getTime() : value) ? [] : [id];
      }));

    const now = new Date('2026-12-12T10:00:00Z');
    const first = JSON.parse(exportJson(
      await exportJobs(db), now, undefined, await exportCalendarEntries(db), await exportEffortEntries(db),
    ));
    expect(missing(first), 'Not in the export: add each to web/lib/export.ts and the import, or to COLUMNS_NOT_EXPORTED with a reason').toEqual([]);

    // eslint-disable-next-line jobfill/no-job-hard-delete -- reset the isolated export fixture before restoring it
    await db.delete(schema.jobs);
    await db.delete(schema.calendarEntries);
    await db.delete(schema.effortEntries);
    await importJobs(db, backupJobs.parse(first.applications));
    await importCalendarEntries(db, first.calendarEntries);
    await importEffortEntries(db, first.effortEntries);
    const second = JSON.parse(exportJson(
      await exportJobs(db), now, undefined, await exportCalendarEntries(db), await exportEffortEntries(db),
    ));
    expect(missing(second), 'Not restored by the import: a backup would lose these').toEqual([]);
  });
});

describe('waiting notifications', () => {
  const mail = (overrides: Partial<typeof schema.emails.$inferInsert> & { id: string }) => ({
    from: 'HR <hr@secret.test>',
    subject: 'Secret subject',
    excerpt: 'private excerpt',
    receivedAt: new Date('2026-12-01T10:00:00Z'),
    kind: 'rejected' as const,
    phrase: '',
    state: 'pending' as const,
    ...overrides,
  });

  it('reads the waiting set in two narrow queries, matches Today, and never exposes mail content', async () => {
    const live = (await addJob(db, { ...blank, company: 'Acme', title: 'Developer' }, 'applied')).id;
    const trashed = await add('Old Co', 'Analyst');
    await deleteJob(db, trashed);
    await db.insert(schema.emails).values([
      mail({ id: 'reply-live', jobId: live, kind: 'rejected', receivedAt: new Date('2026-12-02T10:00:00Z') }),
      mail({ id: 'reply-unlinked', jobId: null, kind: 'interview', company: 'Leak Co', role: 'Leak Role', receivedAt: new Date('2026-12-04T10:00:00Z') }),
      mail({ id: 'reply-trashed', jobId: trashed, kind: 'offer', receivedAt: new Date('2026-12-03T10:00:00Z') }),
      mail({
        id: 'found-1', jobId: null, kind: 'received', state: 'found', company: 'Foundco', role: 'Analyst',
        receivedAt: new Date('2026-12-05T10:00:00Z'),
      }),
      mail({
        id: 'found-2', jobId: null, kind: 'rejected', state: 'found', company: 'Foundco GmbH', role: '',
        receivedAt: new Date('2026-12-06T10:00:00Z'),
      }),
      mail({
        id: 'found-3', jobId: null, kind: 'offer', state: 'found', company: '', role: '',
        receivedAt: new Date('2026-12-07T10:00:00Z'),
      }),
    ]);
    const todayReplies = await pendingEmails(db);
    const todayFound = await foundApplications(db);
    expect(todayReplies.map((email) => email.id)).toContain('reply-trashed');
    queries.length = 0;

    const feed = await waitingNotifications(db);

    expect(queries).toHaveLength(2);
    expect(queries[0]).toMatch(/^select/i);
    expect(queries[0]).toMatch(/"emails"\."id", "emails"\."kind", "emails"\."received_at", "jobs"\."id", "jobs"\."company", "jobs"\."title"/);
    expect(queries[0]).toMatch(/left join "jobs" on .*"jobs"\."deleted_at" is null/);
    expect(queries[1]).toMatch(/^select "id", "company", "role", "kind", "received_at" from "emails"/);
    expect(queries.join('\n')).not.toMatch(/"(subject|excerpt|from|reason|phrase|words_kind|confidence)"/);

    // Newest first: found-3, found-2 (group), reply-unlinked, reply-live. Foundco's two emails are one event.
    expect(feed).toEqual({
      total: 4,
      events: [
        { id: eventKey('found-3'), type: 'found', kind: 'offer', at: new Date('2026-12-07T10:00:00Z').getTime() },
        {
          id: eventKey('found-2'), type: 'found', kind: 'rejected', company: 'Foundco', title: 'Analyst',
          at: new Date('2026-12-06T10:00:00Z').getTime(),
        },
        { id: eventKey('reply-unlinked'), type: 'reply', kind: 'interview', at: new Date('2026-12-04T10:00:00Z').getTime() },
        {
          id: eventKey('reply-live'), type: 'reply', kind: 'rejected', jobId: live, company: 'Acme', title: 'Developer',
          at: new Date('2026-12-02T10:00:00Z').getTime(),
        },
      ],
    });
    // The same found group Today shows, with the deciding (last) email's kind and id.
    const group = todayFound.find((found) => found.company === 'Foundco')!;
    expect(group.ids).toEqual(['found-1', 'found-2']);
    expect(group.role).toBe('Analyst');
    expect(feed.events.find((event) => event.type === 'found' && event.company === 'Foundco')?.id).toBe(eventKey(group.ids.at(-1)!));
    const text = JSON.stringify(feed);
    expect(text).not.toContain('Secret');
    expect(text).not.toContain('private excerpt');
    expect(text).not.toContain('hr@secret.test');
    expect(text).not.toContain('Leak');
    expect(text).not.toContain('reply-live');
    for (const event of feed.events) {
      expect(Object.keys(event).sort()).toEqual(expect.arrayContaining(['at', 'id', 'kind', 'type']));
      for (const key of Object.keys(event)) {
        expect(['at', 'company', 'id', 'jobId', 'kind', 'title', 'type']).toContain(key);
      }
    }
  });

  it('caps the events at 50 newest first and keeps the full total', async () => {
    const start = Date.parse('2026-12-01T10:00:00Z');
    await db.insert(schema.emails).values(Array.from({ length: 55 }, (_, index) => mail({
      id: `many-${index}`,
      jobId: null,
      kind: 'received',
      state: 'pending',
      receivedAt: new Date(start + index * 60_000),
    })));
    queries.length = 0;

    const feed = await waitingNotifications(db);

    expect(queries).toHaveLength(2);
    expect(feed.total).toBe(55);
    expect(feed.events).toHaveLength(50);
    expect(feed.events[0]!.id).toBe(eventKey('many-54'));
    expect(feed.events.at(-1)!.id).toBe(eventKey('many-5'));
    for (let index = 1; index < feed.events.length; index++) {
      expect(feed.events[index - 1]!.at).toBeGreaterThanOrEqual(feed.events[index]!.at);
    }
  });
});

describe('calendar queries', () => {
  it('reads one visible range in six narrow bounded queries without deleted jobs or extra columns', async () => {
    const live = await add('Acme');
    const gone = await add('Gone Co');
    await setStatus(db, live, 'interviewing', new Date('2026-12-03T10:00:00Z'));
    await addActivity(db, live, { kind: 'interview', day: '2026-12-04', time: '14:30', notes: 'Panel' });
    await db.insert(schema.emails).values({
      id: 'calendar-mail', jobId: live, from: 'HR <hr@acme.de>', subject: 'Interview', excerpt: 'Come in',
      receivedAt: new Date('2026-12-02T10:00:00Z'), kind: 'interview', phrase: '', state: 'accepted',
    });
    await addActivity(db, gone, { kind: 'follow-up', day: '2026-12-05', time: null, notes: '' });
    await deleteJob(db, gone);
    await db.insert(schema.calendarEntries).values({ id: '11111111-1111-4111-8111-111111111111', title: 'Career fair', day: '2026-12-06', time: null, notes: '' });
    queries.length = 0;

    const items = await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' });
    expect(items.map((item) => item.type).sort()).toEqual(['applied', 'email', 'interview', 'mine', 'status']);
    expect(queries).toHaveLength(6);
    for (const query of queries) expect(query).toMatch(/^select/i);
    const selected = queries.map((query) => query.slice(0, query.indexOf(' from '))).join('\n');
    expect(selected).not.toMatch(/"(excerpt|from|subject|posting_text|company_meta|requirements|tasks|revision|url_key|location)"/);
    expect(queries.join('\n')).toMatch(/at time zone/);
    expect(queries.join('\n')).not.toMatch(/Gone Co/);
    // Every query over a job table filters to live jobs; calendar entries need no job join.
    expect(queries.filter((query) => /"jobs"/.test(query))).toHaveLength(5);
    expect(queries.join('\n')).toMatch(/"calendar_entries"\."day" >= \$/);
    expect(queries.join('\n')).toMatch(/row_number\(\) over \(partition by "emails"\."job_id", "interview_invitations"\."uid"/);
    expect(queries.join('\n')).toMatch(/"emails"\."state" in/);
    expect(queries.join('\n')).toMatch(/"interview_invitation_decisions"/);

    queries.length = 0;
    const jobs = await listCalendarJobs(db);
    expect(jobs.map((job) => job.id)).toEqual([live]);
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/"(notes|location|url|posting_text|revision)"/);
  });
});

describe('analytics queries', () => {
  it('pins the two aggregate reads behind the analytics page, and the week drill-down', async () => {
    const id = await addJob(db, {
      ...blank, company: 'Acme', url: 'https://www.linkedin.com/jobs/view/1', appliedAt: new Date('2026-12-08T09:00:00Z'),
    }, 'applied');
    await setStatus(db, id.id, 'interviewing', new Date('2026-12-10T09:00:00Z'));
    queries.length = 0;

    const data = await analytics(db, { from: '2026-12-07', to: '2026-12-13' });
    expect(data.sources).toEqual([{ source: 'LinkedIn', sent: 1, heard: 1, interviewing: 1 }]);
    expect(data.stages).toEqual([{ status: 'applied', days: 2, spans: 1 }]);
    // Weeks/totals/sources in one grouped pass, plus completed stage spans. Nothing reads job prose or mail.
    expect(queries).toHaveLength(2);
    expect(queries.join('\n')).not.toMatch(/"(notes|url|url_key|location|excerpt|subject|revision|company|title|posting_text)"/);
    expect(queries[0]).toMatch(/grouping sets \(\(1\), \(2\), \(\)\)/);
    expect(queries[1]).toMatch(/lead\("status_events"\."at"\) over/);

    queries.length = 0;
    expect((await weekJobs(db, { from: '2026-12-07', to: '2026-12-13' }, '2026-12-07')).map((job) => job.id)).toEqual([id.id]);
    expect(queries).toHaveLength(1);
    // Only the columns the drill-down draws, and only the week's live, sent jobs.
    expect(queries[0]).toMatch(/^select "id", "company", "title", "status", "source", "applied_at" from "jobs"/);
    expect(queries[0]).toMatch(/"jobs"\."deleted_at" is null/);
  });

  it('migrates the range and per-job history indexes', async () => {
    const indexes = await db.select({ definition: sql<string>`indexdef` })
      .from(sql`pg_indexes`)
      .where(sql`indexname in ('jobs_applied_at', 'status_events_job_at')`);

    expect(indexes.map(({ definition }) => definition)).toEqual(expect.arrayContaining([
      expect.stringMatching(/INDEX jobs_applied_at .*\(applied_at\).*WHERE.*applied_at IS NOT NULL.*deleted_at IS NULL/),
      expect.stringMatching(/INDEX status_events_job_at .*\(job_id, at, id\)$/),
    ]));
    // The autocomplete's grouped recency query is a fast sequential read at this size; no index
    // that the planner ignores is left behind.
    expect(await db.select({ definition: sql<string>`indexdef` }).from(sql`pg_indexes`)
      .where(sql`indexname = 'jobs_company'`)).toEqual([]);
  });

  it('keeps the board’s single job-card query for the new tag and favourite filters', async () => {
    await addJob(db, {
      ...blank, company: 'Acme', tags: ['Frontend', 'Berlin'], favourite: true, salary: '80–95k €', arrangement: 'remote',
    }, 'saved');
    queries.length = 0;

    const [card] = (await listJobCards(db)).map(jobCard);
    expect(card).toMatchObject({ tags: ['Frontend', 'Berlin'], favourite: true, salary: '80–95k €', arrangement: 'remote' });
    expect(queries).toHaveLength(1);
  });

  it('caps company autocomplete at 500 names and de-duplicates their normalized spelling', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const at = (offset: number) => new Date(now.getTime() - offset * 1000);
    const job = (id: string, company: string, offset: number) => ({
      id, company, title: 'Engineer', location: '', url: '', urlKey: '', source: '', notes: '',
      status: 'saved' as const, salary: '', arrangement: null, tags: [], favourite: false,
      createdAt: at(offset), updatedAt: at(offset),
    });
    await db.insert(schema.jobs).values(
      Array.from({ length: COMPANY_LIMIT + 20 }, (_, index) => job(`company-${index}`, `Company ${String(index).padStart(3, '0')}`, index + 10)),
    );
    // Two spellings of one company, newest first: one option, keeping the newest spelling.
    await db.insert(schema.jobs).values([
      job('company-acme-old', '  acme  ', 2),
      job('company-acme-new', 'ACME', 1),
    ]);
    queries.length = 0;

    const options = await companyOptions(db);
    expect(queries).toHaveLength(1);
    expect(options).toHaveLength(COMPANY_LIMIT);
    expect(options.filter((option) => norm(option.company) === 'acme')).toEqual([{ company: 'ACME' }]);
    expect(new Set(options.map((option) => norm(option.company))).size).toBe(COMPANY_LIMIT);
  });
});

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

describe('home layout and recent events', () => {
  it('drops unknown widgets, keeps the saved order, and adds missing defaults at the end on', () => {
    const parsed = parseHomeLayout({
      widgets: [
        { id: 'events', on: false },
        { id: 'made-up', on: true },
        { id: 'replies', on: false },
        { id: 'events', on: true },
      ],
      range: 7,
    });
    expect(parsed.range).toBe(7);
    expect(parsed.widgets.slice(0, 2)).toEqual([
      { id: 'events', on: false },
      { id: 'replies', on: false },
    ]);
    expect(parsed.widgets.slice(2).map((widget) => widget.id))
      .toEqual(HOME_WIDGET_IDS.filter((id) => id !== 'events' && id !== 'replies'));
    expect(parsed.widgets.slice(2).every((widget) => widget.on)).toBe(true);
    expect(mergeHomeLayout(parsed)).toEqual(parsed);
  });

  it('falls back to the default order, range and switches for empty or damaged values', () => {
    const defaults = { widgets: HOME_WIDGET_IDS.map((id) => ({ id, on: true })), range: 3 };
    expect(parseHomeLayout(null)).toEqual(defaults);
    expect(parseHomeLayout({ widgets: 'nope', range: 2 })).toEqual(defaults);
    expect(parseHomeLayout({ widgets: [], range: 7 })).toEqual({ ...defaults, range: 7 });
  });

  it('reads recent events in one narrow query', async () => {
    const now = new Date('2026-12-17T09:00:00Z');
    await db.insert(schema.jobs).values({
      id: 'recent-query', company: 'Recent Co', title: 'Developer', location: 'Berlin',
      url: 'https://recent.example/1', urlKey: 'recent.example/1', source: 'Company site',
      status: 'interviewing', notes: 'private note', postingText: 'private posting',
      createdAt: new Date('2026-12-16T08:00:00Z'), updatedAt: new Date('2026-12-16T08:00:00Z'),
    });
    await db.insert(schema.statusEvents).values({
      id: 'recent-status', jobId: 'recent-query', status: 'interviewing', at: new Date('2026-12-16T09:00:00Z'),
    });
    queries.length = 0;
    const events = await recentEvents(db, 3, now);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/select 'status' as kind/i);
    expect(queries[0]).not.toMatch(/"(excerpt|subject|text|notes|url|url_key|posting_text|refresh_token|company_meta|requirements|tasks)"/);
    expect(events.map((event) => event.kind).sort()).toEqual(['job', 'status']);
    expect(events.find((event) => event.kind === 'status')).toMatchObject({
      label: 'Moved to Interviewing', detail: 'Recent Co · Developer', href: '/jobs/recent-query', day: '2026-12-16',
    });
  });

  it('starts and ends each range at local midnight in the owner’s time zone and groups by that day', async () => {
    const now = new Date('2026-12-17T09:00:00Z');
    await db.insert(schema.jobs).values({
      id: 'boundary', company: 'Boundary Co', title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'saved', notes: '', createdAt: new Date('2026-12-01T09:00:00Z'), updatedAt: new Date('2026-12-01T09:00:00Z'),
    });
    const at = (id: string, iso: string) => ({ id, jobId: 'boundary', status: 'applied' as const, at: new Date(iso) });
    await db.insert(schema.statusEvents).values([
      at('r7-before', '2026-12-10T22:59:59Z'),
      at('r7-start', '2026-12-10T23:00:00Z'),
      at('r3-before', '2026-12-14T22:59:59Z'),
      at('r3-start', '2026-12-14T23:00:00Z'),
      at('r1-before', '2026-12-16T22:59:59Z'),
      at('r1-start', '2026-12-16T23:00:00Z'),
      at('r1-inside', '2026-12-17T08:00:00Z'),
    ]);
    const ids = (events: { key: string }[]) => events.map((event) => event.key.replace('status:', ''));
    expect(ids(await recentEvents(db, 1, now))).toEqual(['r1-inside', 'r1-start']);
    expect(ids(await recentEvents(db, 3, now))).toEqual(['r1-inside', 'r1-start', 'r1-before', 'r3-start']);
    expect(ids(await recentEvents(db, 7, now))).toEqual([
      'r1-inside', 'r1-start', 'r1-before', 'r3-start', 'r3-before', 'r7-start',
    ]);
    const events = await recentEvents(db, 7, now);
    expect(events.find((event) => event.key === 'status:r1-start')?.day).toBe('2026-12-17');
    expect(events.find((event) => event.key === 'status:r1-before')?.day).toBe('2026-12-16');
    expect(events.find((event) => event.key === 'status:r3-start')?.day).toBe('2026-12-15');
    const groups = groupHomeEvents(events, '2026-12-17');
    expect(groups.map((group) => [group.day, group.label])).toEqual([
      ['2026-12-17', 'Today'],
      ['2026-12-16', 'Yesterday'],
      ['2026-12-15', 'Tue 15 Dec'],
      ['2026-12-14', 'Mon 14 Dec'],
      ['2026-12-11', 'Fri 11 Dec'],
    ]);
  });

  it('lists every event kind from live jobs and efforts and leaves deleted jobs and entries out', async () => {
    const now = new Date('2026-12-17T09:00:00Z');
    const job = (id: string, extra: Partial<typeof schema.jobs.$inferInsert> = {}) => ({
      id, company: `${id} Co`, title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'applied' as const, notes: '', createdAt: new Date('2026-12-16T08:00:00Z'),
      updatedAt: new Date('2026-12-16T08:00:00Z'), ...extra,
    });
    await db.insert(schema.jobs).values([
      job('live'),
      job('deleted', {
        createdAt: new Date('2026-12-16T08:30:00Z'),
        deletedAt: new Date('2026-12-16T20:00:00Z'), trashedAt: new Date('2026-12-16T20:00:00Z'),
      }),
    ]);
    await db.insert(schema.statusEvents).values([
      { id: 'live-status', jobId: 'live', status: 'interviewing', at: new Date('2026-12-16T09:00:00Z') },
      { id: 'deleted-status', jobId: 'deleted', status: 'interviewing', at: new Date('2026-12-16T09:30:00Z') },
    ]);
    const mail = (id: string, jobId: string, state: 'accepted' | 'pending' | 'ignored', filedAt: Date) => ({
      id, jobId, state, kind: 'received' as const, filedAt, receivedAt: filedAt,
      from: 'hr@example.de', subject: 'Private subject', excerpt: 'private excerpt', phrase: '',
    });
    await db.insert(schema.emails).values([
      mail('live-accepted', 'live', 'accepted', new Date('2026-12-16T10:00:00Z')),
      mail('live-pending', 'live', 'pending', new Date('2026-12-16T11:00:00Z')),
      mail('live-ignored', 'live', 'ignored', new Date('2026-12-16T12:00:00Z')),
      mail('deleted-reply', 'deleted', 'accepted', new Date('2026-12-16T11:30:00Z')),
    ]);
    const liveActivity = '11111111-1111-4111-8111-111111111111';
    const deletedActivity = '22222222-2222-4222-8222-222222222222';
    const liveEffort = '33333333-3333-4333-8333-333333333333';
    const goneEffort = '44444444-4444-4444-8444-444444444444';
    await db.insert(schema.jobActivities).values([
      {
        id: liveActivity, jobId: 'live', kind: 'follow-up', day: '2026-12-16', notes: '',
        createdAt: new Date('2026-12-15T10:00:00Z'), completedAt: new Date('2026-12-16T14:00:00Z'),
        updatedAt: new Date('2026-12-16T14:00:00Z'),
      },
      {
        id: deletedActivity, jobId: 'deleted', kind: 'interview', day: '2026-12-16', time: '10:00', notes: '',
        createdAt: new Date('2026-12-16T10:00:00Z'), updatedAt: new Date('2026-12-16T10:00:00Z'),
      },
    ]);
    await db.insert(schema.effortEntries).values([
      {
        id: liveEffort, day: '2026-12-16', employer: 'Effort Co', position: 'Engineer', kind: 'call', result: '',
        createdAt: new Date('2026-12-16T15:00:00Z'), updatedAt: new Date('2026-12-16T15:00:00Z'),
      },
      {
        id: goneEffort, day: '2026-12-16', employer: 'Gone Effort Co', position: 'Engineer', kind: 'call', result: '',
        createdAt: new Date('2026-12-16T16:00:00Z'), updatedAt: new Date('2026-12-16T16:00:00Z'),
        deletedAt: new Date('2026-12-16T17:00:00Z'),
      },
    ]);
    queries.length = 0;
    const events = await recentEvents(db, 3, now);
    expect(queries).toHaveLength(1);
    expect(events.map((event) => event.key)).toEqual([
      `effort:${liveEffort}`,
      `activity-completed:${liveActivity}`,
      'reply:live-pending',
      'reply:live-accepted',
      'status:live-status',
      'job:live',
      `activity-scheduled:${liveActivity}`,
    ]);
    const effort = events.find((event) => event.key === `effort:${liveEffort}`);
    expect(effort).toMatchObject({
      label: 'Effort added', detail: 'Effort Co · Engineer', day: '2026-12-16', time: '16:00',
    });
    expect(effort?.href).toBe('/analytics/efforts?month=2026-12');
    expect(events.find((event) => event.key === `activity-completed:${liveActivity}`)?.label).toBe('Completed Follow-up');
    expect(events.find((event) => event.key === `activity-scheduled:${liveActivity}`)?.label).toBe('Scheduled Follow-up');
    expect(events.find((event) => event.key === 'reply:live-accepted')?.label).toMatch(/^Reply filed/);
    expect(JSON.stringify(events)).not.toMatch(/deleted|ignored|Gone Effort|Private subject|private excerpt/);
  });

  it('saves and resets the Home layout in instance settings', async () => {
    const layout = { widgets: [{ id: 'events' as const, on: false }], range: 7 as const };
    expect(await saveHomeLayout(db, layout)).toMatchObject({ ok: true, layout: { range: 7 } });
    expect((await homeLayout(db)).widgets[0]).toEqual({ id: 'events', on: false });
    expect(await saveHomeLayout(db, null)).toMatchObject({ ok: false });
    expect(await resetHomeLayout(db)).toMatchObject({ ok: true, layout: { range: 3 } });
    expect((await homeLayout(db)).widgets.every((widget) => widget.on)).toBe(true);
  });
});
