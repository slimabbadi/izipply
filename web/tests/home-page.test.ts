import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { appSettings, emails, gmailAccount, gmailMessages, jobActivities, jobs, statusEvents } from '@/lib/db/schema';
import { addActivity, completeActivity, listJobActivities } from '@/lib/activities';
import { fileReply } from '@/lib/emails';
import { homeLayout, homeWaitingCount, saveHomeLayout } from '@/lib/home';
import { DEFAULT_HOME_LAYOUT } from '@/lib/home-layout';
import { respondToInvitation, saveInvitations } from '@/lib/invitations';
import { addJob, deleteJob, setStatus } from '@/lib/jobs';
import { proposeAddJob, proposeDeleteJob } from '@/lib/mcp/proposals';
import { dayMoment, dayOf, dayPlus } from '@/lib/dates';
import { testDatabase } from './fixtures/database';

// The boundaries are mocked (who is signed in, Next's router); the page, its queries and the database are real.
const queries: string[] = [];
const db = testDatabase(queries);
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireOwner: vi.fn(), getAuth: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return db; } }));

const { default: Home } = await import('@/app/(app)/(shell)/page');

const today = dayOf(new Date());
const blank = { title: 'Developer', location: '', url: '', notes: '' };
const applied = async (company: string, daysAgo: number) =>
  (await addJob(db, { ...blank, company, appliedAt: dayMoment(dayPlus(today, -daysAgo), new Date()) }, 'applied')).id;

/** The page as text, and the sections it holds in the order they are read. */
async function renderHome() {
  const markup = renderToStaticMarkup(await Home());
  return { markup, sections: [...markup.matchAll(/<section[^>]* id="([^"]+)"/g)].map((match) => match[1]) };
}

const connectGmail = (over: { needsReauth?: boolean } = {}) => db.insert(gmailAccount).values({
  id: 'me', email: 'owner@example.com', refreshToken: 'sealed', lastSuccessAt: new Date(), ...over,
});

const addSuggestion = () => proposeAddJob(
  db, { ...blank, company: 'Suggested', title: 'Designer', appliedAt: null }, 'saved', { tokenName: 'Agent' },
);
const addReply = (jobId: string) => db.insert(emails).values({
  id: 'reply', jobId, from: 'Acme <jobs@acme.example>', subject: 'Interview', excerpt: 'When suits you?', kind: 'interview',
  state: 'pending', receivedAt: new Date(), phrase: '',
});

describe('what Home shows', () => {
  let jobId = '';
  beforeEach(async () => {
    jobId = await applied('Acme', 2);
  });

  it('says the owner is caught up when nothing needs them, with the waiting applications under it', async () => {
    await connectGmail();
    const { markup, sections } = await renderHome();
    expect(sections).toEqual(['waiting', 'sent']);
    expect(markup).toContain('You’re all caught up');
    expect(markup).toContain('Nothing needs you right now.');
  });

  it('puts live jobs in order: answers, conversations, found mail, suggestions, dates, then everything waiting', async () => {
    await connectGmail();
    await applied('Quiet Co', 20);
    await setStatus(db, await applied('Talking Co', 5), 'interviewing');
    await setStatus(db, await applied('Refused Co', 5), 'rejected');
    await addReply(jobId);
    await db.insert(emails).values({
      id: 'found', from: 'Other <jobs@other.example>', subject: 'Received', excerpt: 'Thank you', kind: 'received', state: 'found',
      company: 'Other', role: 'Analyst', receivedAt: new Date(), phrase: '',
    });
    await addActivity(db, jobId, { kind: 'follow-up', day: today, time: '', notes: '' });
    await addSuggestion();
    queries.length = 0;
    const { markup, sections } = await renderHome();
    expect(sections).toEqual(['replies', 'conversation', 'found', 'suggestions', 'schedule', 'waiting', 'sent', 'answers']);
    expect(markup).not.toContain('all caught up');
    // One query for each list, one for the invitations on its replies, one for offers left after confirming, the streak,
    // the settings row, what an agent added by itself and the posting addresses of the quiet rows.
    expect(queries).toHaveLength(14);
  });

  /** The waiting rows of one group, by company. */
  const group = (markup: string, id: string) => {
    const start = markup.indexOf(`id="${id}-list"`);
    return start < 0 ? [] : [...markup.slice(start, markup.indexOf('</ul>', start)).matchAll(/href="\/jobs\/[^"]+">([^<]+)</g)].map((match) => match[1]);
  };

  it('groups waiting applications by how long, newest first, and lists none that something else covers', async () => {
    await connectGmail();
    for (const [company, days] of [['Fresh Co', 13], ['Quiet Co', 14], ['Last Call Co', 30], ['Old Co', 31]] as const) await applied(company, days);
    const planned = await applied('Planned Co', 20);
    const answered = await applied('Answered Co', 20);
    const later = await applied('Later Co', 45);
    await addActivity(db, planned, { kind: 'follow-up', day: today, time: '', notes: '' });
    await addActivity(db, later, { kind: 'follow-up', day: dayPlus(today, 12), time: '', notes: '' });
    await addReply(answered);
    const { markup } = await renderHome();
    expect(group(markup, 'fresh')).toEqual(['Acme', 'Fresh Co']);
    // A follow-up further ahead than Due soon looks is named on the row, so the job isn't given up on.
    expect(group(markup, 'quiet')).toEqual(['Quiet Co', 'Last Call Co', 'Later Co']);
    expect(markup.match(/>Follow up</g)).toHaveLength(2);
    expect(markup).toContain('Follow-up ');
    expect(markup).toContain('id="unlikely-h"');
    expect(markup).not.toContain('Old Co');
    // Answered, due today, and the two worth a follow-up. The folded job and the planned one don't call.
    expect(await homeWaitingCount(db)).toBe(4);
  });

  it('draws each conversation from applied to answered with its next interview, which Due soon leaves out', async () => {
    await connectGmail();
    const talking = await applied('Talking Co', 10);
    await addReply(talking);
    await fileReply(db, 'reply', talking, 'interviewing');
    await addActivity(db, talking, { kind: 'interview', day: dayPlus(today, 1), time: '14:00', notes: 'Video call' });
    const { markup, sections } = await renderHome();
    expect(sections).toEqual(['conversation', 'waiting', 'sent']);
    const row = markup.slice(markup.indexOf('id="conversation"'), markup.indexOf('id="waiting"'));
    expect(row).toContain('10 days');
    expect(row).toContain('Interview tomorrow, 14:00');
    expect(row).toContain('Video call');
  });

  it('puts what comes next on top, and leaves in Due soon only the dates no row says', async () => {
    await connectGmail();
    const talking = async (company: string, status: 'interviewing' | 'offer', ...plans: ['interview' | 'deadline', number][]) => {
      const id = await applied(company, 10);
      await setStatus(db, id, status);
      for (const [kind, days] of plans) await addActivity(db, id, { kind, day: dayPlus(today, days), time: kind === 'interview' ? '14:00' : '', notes: '' });
    };
    await talking('Later Co', 'interviewing', ['interview', 5], ['interview', -4]);
    await talking('Past Co', 'interviewing', ['interview', -2]);
    await talking('Open Co', 'interviewing');
    await talking('Offer Co', 'offer', ['deadline', 3]);
    await talking('Plain Offer Co', 'offer');
    await talking('Tomorrow Co', 'interviewing', ['interview', 1]);
    const { markup } = await renderHome();
    const start = markup.indexOf('id="conversation-list"');
    const rows = markup.slice(start, markup.indexOf('</ul>', start)).split('<li').slice(1);
    expect(rows.map((row) => />([^<]+)<\/a>/.exec(row)![1])).toEqual(['Tomorrow Co', 'Offer Co', 'Later Co', 'Plain Offer Co', 'Past Co', 'Open Co']);
    expect(markup).toContain('Offer to decide on by ');
    const due = markup.slice(markup.indexOf('id="schedule"'), markup.indexOf('id="waiting"'));
    // The interview Later Co had before is still unticked, so it stays among the dates.
    expect(due).toContain('Later Co');
    for (const company of ['Offer Co', 'Past Co', 'Tomorrow Co']) expect(due).not.toContain(company);
  });

  it('shows how long the latest rejections took, but not old ones, undated ones or a deleted job', async () => {
    await connectGmail();
    const refuse = async (company: string, answeredDaysAgo: number, undated = false) => {
      const id = await applied(company, 50);
      await setStatus(db, id, 'rejected');
      await db.update(statusEvents).set({ at: dayMoment(dayPlus(today, -answeredDaysAgo), new Date()), undated })
        .where(and(eq(statusEvents.jobId, id), eq(statusEvents.status, 'rejected')));
      return id;
    };
    await refuse('Recent Co', 2);
    await refuse('Long Ago Co', 40);
    await refuse('Undated Co', 2, true);
    await deleteJob(db, await refuse('Deleted Co', 1));
    // A second email about a refused job is an answer to confirm, and only that.
    await addReply(await refuse('Again Co', 1));
    const { markup } = await renderHome();
    const answers = markup.slice(markup.indexOf('id="answers"'));
    expect(answers).toContain('Recent Co');
    expect(answers).toContain('48 days');
    for (const other of ['Long Ago Co', 'Undated Co', 'Deleted Co', 'Again Co']) expect(answers).not.toContain(other);
  });

  it('starts the two weeks over once a follow-up is done, on Home and in the badge', async () => {
    await connectGmail();
    const chased = await applied('Chased Co', 30);
    await addActivity(db, chased, { kind: 'follow-up', day: today, time: null, notes: '' });
    const [item] = await listJobActivities(db, chased);
    await completeActivity(db, item!.id);
    expect(group((await renderHome()).markup, 'fresh')).toEqual(['Chased Co', 'Acme']);
    expect(await homeWaitingCount(db)).toBe(0);

    // Two weeks after the follow-up it waits again, and says what it counts from.
    const long = dayMoment(dayPlus(today, -14), new Date());
    await db.update(jobActivities).set({ completedAt: long }).where(eq(jobActivities.id, item!.id));
    const { markup } = await renderHome();
    expect(markup).toContain('14 days');
    expect(markup).toContain('since you followed up');
    expect(await homeWaitingCount(db)).toBe(1);
  });

  it('keeps the interview offer after its reply is confirmed, until it is dismissed or the job closes', async () => {
    await connectGmail();
    await addReply(jobId);
    const start = new Date(Date.now() + 3 * 86_400_000);
    await db.insert(gmailMessages).values({ id: 'reply', receivedAt: new Date(), fetchedAt: new Date() });
    await saveInvitations(db, 'reply', [{ uid: 'u1', sequence: 0, method: 'REQUEST', startsAt: start, title: 'Interview', organizer: '' }], new Date());
    // While the reply waits, its own row carries the offer.
    expect((await renderHome()).sections).toEqual(['replies', 'sent']);

    await fileReply(db, 'reply', jobId, 'interviewing');
    const confirmed = await renderHome();
    // The job's row in conversation carries the offer, so it is said once and not as a missing date too.
    expect(confirmed.sections).toEqual(['conversation', 'sent']);
    expect(confirmed.markup).toContain('Add to calendar');
    expect(confirmed.markup).toContain('Not in your calendar yet');
    expect(confirmed.markup).not.toContain('No interview date yet');
    expect(confirmed.markup).not.toContain('all caught up');
    expect(await homeWaitingCount(db)).toBe(1);

    await setStatus(db, jobId, 'withdrawn');
    expect((await renderHome()).markup).not.toContain('Add to calendar');
    expect(await homeWaitingCount(db)).toBe(0);
    await setStatus(db, jobId, 'interviewing');
    expect(await respondToInvitation(db, { uid: 'u1', messageId: 'reply', sequence: 0 }, 'dismiss')).toMatchObject({ ok: true });
    expect((await renderHome()).sections).toEqual(['conversation', 'sent']);
  });

  it('puts the number of waiting rows in the badge, and leaves out dates still to come', async () => {
    await connectGmail();
    await applied('Quiet Co', 14);
    await applied('Too Early', 13);
    await addReply(jobId);
    await db.insert(emails).values(['one', 'two'].map((id) => ({
      id, from: 'Other <jobs@other.example>', subject: 'Received', excerpt: 'Thank you', kind: 'received' as const, state: 'found' as const,
      company: 'Other', role: 'Analyst', receivedAt: new Date(), phrase: '',
    })));
    await addActivity(db, jobId, { kind: 'follow-up', day: today, time: null, notes: '' });
    await addActivity(db, jobId, { kind: 'deadline', day: dayPlus(today, 3), time: null, notes: '' });
    await addSuggestion();
    // A reply, one found application from two emails, a suggestion, the follow-up due today and the quiet job.
    queries.length = 0;
    expect(await homeWaitingCount(db)).toBe(5);
    // Seven counts, and the two lists it takes to see that none of them are the same application.
    expect(queries).toHaveLength(9);
    const { markup } = await renderHome();
    const acts = ['>Confirm interview<', '>Add<', '>Done<', '>Follow up<'].map((label) => markup.split(label).length - 1);
    // Found mail and the suggested job are both added.
    expect(acts).toEqual([1, 2, 1, 1]);
  });

  it('mentions a Gmail connection that was never made last, and one that stopped working first', async () => {
    const never = await renderHome();
    expect(never.sections).toEqual(['waiting', 'sent', 'gmail']);
    await connectGmail({ needsReauth: true });
    const stopped = await renderHome();
    expect(stopped.sections).toEqual(['gmail', 'waiting', 'sent']);
    expect(stopped.markup).toContain('Gmail needs reconnecting');
    expect(stopped.markup).toContain('Reconnect Gmail');
    // Mail may be missing, so the page can't promise there is nothing to do.
    expect(stopped.markup).not.toContain('all caught up');
  });

  it('reads a layout saved by the old optional widgets as the default', async () => {
    await connectGmail();
    await addReply(jobId);
    const old = { widgets: [{ id: 'replies', on: false }, { id: 'waiting', on: true }], range: 7 };
    await db.insert(appSettings).values({ id: 'app', homeLayout: old }).onConflictDoUpdate({ target: appSettings.id, set: { homeLayout: old } });
    expect((await renderHome()).sections).toEqual(['replies', 'sent']);
    expect(await homeLayout(db)).toEqual(DEFAULT_HOME_LAYOUT);
  });

  it('follows the order the owner saved, in the page and beside the waiting list', async () => {
    await connectGmail();
    await setStatus(db, await applied('Talking Co', 5), 'interviewing');
    await addSuggestion();
    await addActivity(db, jobId, { kind: 'follow-up', day: today, time: null, notes: '' });
    await applied('Fresh Co', 1);
    await saveHomeLayout(db, {
      main: [{ id: 'waiting' }, { id: 'suggestions' }, { id: 'nonsense' }, { id: 'waiting', on: false }, { id: 'due' }],
      side: [{ id: 'sent' }, { id: 'due' }],
    });
    // What the saved order leaves out follows at the end, and each section appears once.
    expect((await renderHome()).sections).toEqual(['waiting', 'sent', 'schedule', 'suggestions', 'conversation']);
  });

  it('shows a suggested application and its receipt as one row, and as two when suggestions are hidden', async () => {
    await connectGmail();
    await proposeAddJob(db, { ...blank, company: 'Blaufeld', title: 'Engineer', appliedAt: new Date() }, 'applied', { tokenName: 'Agent' });
    await db.insert(emails).values({
      id: 'found', from: 'Blaufeld <jobs@blaufeld.example>', subject: 'Received', excerpt: 'Thank you', kind: 'received', state: 'found',
      company: 'Blaufeld GmbH', role: '', receivedAt: new Date(), phrase: '',
    });
    const { markup, sections } = await renderHome();
    expect(sections).toEqual(['suggestions', 'waiting', 'sent']);
    expect(markup).toContain('Sent today');
    expect(markup).not.toContain('No receipt yet');
    expect(await homeWaitingCount(db)).toBe(1);
    await saveHomeLayout(db, { main: [{ id: 'suggestions', on: false }], side: [] });
    expect((await renderHome()).sections).toContain('found');
    expect(await homeWaitingCount(db)).toBe(1);
  });

  it('leaves hidden sections out of the page and the badge, but says what waits in them', async () => {
    await connectGmail();
    await applied('Quiet Co', 20);
    await addSuggestion();
    expect(await homeWaitingCount(db)).toBe(2);
    await saveHomeLayout(db, { main: [{ id: 'suggestions', on: false }, { id: 'waiting', on: false }], side: [{ id: 'answers', on: false }] });
    const { markup, sections } = await renderHome();
    expect(sections).toEqual(['sent']);
    expect(markup).toContain('Agent suggestions (1), Waiting to hear (1)');
    expect(markup).not.toContain('all caught up');
    expect(await homeWaitingCount(db)).toBe(0);
  });

  it('does not count a suggestion that can no longer be accepted', async () => {
    await connectGmail();
    const [{ revision }] = await db.select({ revision: jobs.revision }).from(jobs).where(eq(jobs.id, jobId));
    await proposeDeleteJob(db, jobId, revision, { tokenName: 'Agent' });
    expect(await homeWaitingCount(db)).toBe(1);
    await setStatus(db, jobId, 'interviewing');
    expect(await homeWaitingCount(db)).toBe(0);
    const { markup, sections } = await renderHome();
    expect(sections).toContain('suggestions');
    expect(markup).toContain('all caught up');
  });

  it('never hides an answer, a date or an interview, whatever is saved', async () => {
    await connectGmail();
    await addReply(jobId);
    const talking = await applied('Talking Co', 5);
    await setStatus(db, talking, 'interviewing');
    await addActivity(db, talking, { kind: 'interview', day: dayPlus(today, 1), time: '14:00', notes: '' });
    await saveHomeLayout(db, { main: ['replies', 'conversation', 'waiting'].map((id) => ({ id, on: false })), side: [{ id: 'due', on: false }] });
    const { markup, sections } = await renderHome();
    expect(sections).toEqual(['replies', 'schedule', 'sent']);
    // Its own row is hidden with In conversation, so the interview is back among the dates.
    expect(markup.slice(markup.indexOf('id="schedule"'))).toContain('Talking Co');
  });
});
