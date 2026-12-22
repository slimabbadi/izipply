import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appSettings, emails, gmailAccount } from '@/lib/db/schema';
import { addActivity } from '@/lib/activities';
import { addJob } from '@/lib/jobs';
import { proposeAddJob } from '@/lib/mcp/proposals';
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

  it('says the owner is caught up when nothing waits, with only the board line under it', async () => {
    await connectGmail();
    const { markup, sections } = await renderHome();
    expect(sections).toEqual(['board']);
    expect(markup).toContain('You’re all caught up');
  });

  it('puts what waits in order: replies, dates, quiet applications, suggestions, then found mail', async () => {
    await connectGmail();
    await applied('Quiet Co', 20);
    await addReply(jobId);
    await db.insert(emails).values({
      id: 'found', from: 'Other <jobs@other.example>', subject: 'Received', excerpt: 'Thank you', kind: 'received', state: 'found',
      company: 'Other', role: 'Analyst', receivedAt: new Date(), phrase: '',
    });
    await addActivity(db, jobId, { kind: 'follow-up', day: today, time: '', notes: '' });
    await addSuggestion();
    queries.length = 0;
    const { markup, sections } = await renderHome();
    expect(sections).toEqual(['replies', 'schedule', 'quiet', 'suggestions', 'found', 'board']);
    expect(markup).not.toContain('all caught up');
    // One query for each list, one for the invitations on its replies, and one for the streak.
    expect(queries).toHaveLength(8);
  });

  it('calls an application quiet from two weeks on, but not while a reply or a plan covers it', async () => {
    await connectGmail();
    await applied('Too Early', 13);
    await applied('Quiet Co', 14);
    const planned = await applied('Planned Co', 30);
    const answered = await applied('Answered Co', 30);
    await addActivity(db, planned, { kind: 'follow-up', day: today, time: '', notes: '' });
    await addReply(answered);
    const { markup } = await renderHome();
    const quiet = markup.slice(markup.indexOf('id="quiet"'), markup.indexOf('id="board"'));
    expect(quiet).toContain('Quiet Co');
    for (const other of ['Too Early', 'Planned Co', 'Answered Co', 'Acme']) expect(quiet).not.toContain(other);
  });

  it('mentions a Gmail connection that was never made last, and one that stopped working first', async () => {
    const never = await renderHome();
    expect(never.sections).toEqual(['board', 'gmail']);
    await connectGmail({ needsReauth: true });
    const stopped = await renderHome();
    expect(stopped.sections).toEqual(['gmail', 'board']);
    expect(stopped.markup).toContain('Gmail needs reconnecting');
    expect(stopped.markup).toContain('Reconnect Gmail');
    // Mail may be missing, so the page can't promise there is nothing to do.
    expect(stopped.markup).not.toContain('all caught up');
  });

  it('shows everything that waits whatever a layout saved by an older release says, and leaves that layout alone', async () => {
    await connectGmail();
    await addReply(jobId);
    const homeLayout = { widgets: [{ id: 'replies', on: false }, { id: 'waiting', on: true }], range: 7 };
    await db.insert(appSettings).values({ id: 'app', homeLayout }).onConflictDoUpdate({ target: appSettings.id, set: { homeLayout } });
    expect((await renderHome()).sections).toEqual(['replies', 'board']);
    expect((await db.select({ saved: appSettings.homeLayout }).from(appSettings))[0]!.saved).toEqual(homeLayout);
  });
});
