import { describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { acceptReplies } from '@/lib/bulk';
import { acceptEmail, addFound, rematchCached } from '@/lib/emails';
import { deleteJob, getJob, jobCard, listJobCards, markJobViewed } from '@/lib/jobs';
import { dataSuite } from '../fixtures/data';

const { queries, db, add } = dataSuite();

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

  it('gives each job the day of its next interview, and none for one that is done or past', async () => {
    const [ahead, past] = [await add('Ahead'), await add('Past')];
    await db.insert(schema.jobActivities).values([
      { jobId: ahead, kind: 'interview', day: '2027-01-09' },
      { jobId: ahead, kind: 'interview', day: '2027-01-05' },
      { jobId: ahead, kind: 'interview', day: '2027-01-03', completedAt: new Date('2027-01-03T12:00:00Z') },
      { jobId: past, kind: 'interview', day: '2026-12-30' },
      { jobId: past, kind: 'follow-up', day: '2027-01-04' },
    ]);
    const cards = await listJobCards(db, '2027-01-01');
    expect(Object.fromEntries(cards.map((card) => [card.id, card.interviewDay]))).toMatchObject({ [ahead]: '2027-01-05', [past]: null });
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
});
