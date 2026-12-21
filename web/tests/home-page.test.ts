import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emails, gmailAccount } from '@/lib/db/schema';
import { addActivity } from '@/lib/activities';
import { saveHomeLayout } from '@/lib/home';
import { addJob } from '@/lib/jobs';
import { proposeAddJob } from '@/lib/mcp/proposals';
import { dayOf } from '@/lib/dates';
import { testDatabase } from './fixtures/database';

// The boundaries are mocked (who is signed in, Next's router); the page, its queries and the database are real.
const db = testDatabase();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth', () => ({ requireOwner: vi.fn(), getAuth: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return db; } }));

const { default: Home } = await import('@/app/(app)/(shell)/page');

async function renderHome() {
  const markup = renderToStaticMarkup(await Home());
  return { markup, widgets: [...markup.matchAll(/data-widget="([^"]+)"/g)].map((match) => match[1]) };
}

const connectGmail = (over: { needsReauth?: boolean } = {}) => db.insert(gmailAccount).values({
  id: 'me', email: 'owner@example.com', refreshToken: 'sealed', lastSuccessAt: new Date(), ...over,
});

const addSuggestion = () => proposeAddJob(
  db, { company: 'Suggested', title: 'Designer', location: '', url: '', notes: '', appliedAt: null }, 'saved', { tokenName: 'Agent' },
);

describe('what Home shows', () => {
  let jobId = '';
  beforeEach(async () => {
    jobId = (await addJob(db, { company: 'Acme', title: 'Developer', location: '', url: '', notes: '', appliedAt: null }, 'applied')).id;
  });

  it('shows only the job lists when nothing waits and Gmail works', async () => {
    await connectGmail();
    expect((await renderHome()).widgets).toEqual(['waiting']);
  });

  it('says Gmail was never connected below the job lists, not above them', async () => {
    const { markup, widgets } = await renderHome();
    expect(widgets).toEqual(['waiting']);
    expect(markup.indexOf('Gmail isn’t connected')).toBeGreaterThan(markup.indexOf('data-widget="waiting"'));
  });

  it('puts a Gmail connection that stopped working above the job lists', async () => {
    await connectGmail({ needsReauth: true });
    const { markup, widgets } = await renderHome();
    expect(widgets).toEqual(['replies', 'waiting']);
    expect(markup).toContain('Reconnect Gmail');
    expect(markup).not.toContain('Replies to check');
  });

  it('says nothing about Gmail when Replies is off, and says it once when the Gmail widget is on', async () => {
    await saveHomeLayout(db, { widgets: [{ id: 'replies', on: false }] });
    expect((await renderHome()).markup).not.toContain('aria-label="Gmail connection"');
    await saveHomeLayout(db, { widgets: [{ id: 'gmail', on: true }] });
    expect((await renderHome()).markup.match(/aria-label="Gmail connection"/g)).toHaveLength(1);
  });

  it('puts every waiting queue above the stat strip and the job lists', async () => {
    await connectGmail();
    await db.insert(emails).values([
      { id: 'reply', jobId, from: 'Acme <jobs@acme.example>', subject: 'Interview', excerpt: 'When suits you?', kind: 'interview', state: 'pending', receivedAt: new Date(), phrase: '' },
      { id: 'found', from: 'Other <jobs@other.example>', subject: 'Received', excerpt: 'Thank you', kind: 'received', state: 'found', company: 'Other', role: 'Analyst', receivedAt: new Date(), phrase: '' },
    ]);
    await addActivity(db, jobId, { kind: 'follow-up', day: dayOf(new Date()), time: '', notes: '' });
    await addSuggestion();
    const { markup, widgets } = await renderHome();
    expect(widgets).toEqual(['replies', 'schedule', 'suggestions', 'found', 'waiting']);
    const strip = markup.indexOf('aria-label="This week"');
    expect(strip).toBeGreaterThan(markup.indexOf('data-widget="found"'));
    expect(strip).toBeLessThan(markup.indexOf('data-widget="waiting"'));
  });

  it('gives a waiting agent suggestion its review button', async () => {
    await connectGmail();
    await addSuggestion();
    const { markup, widgets } = await renderHome();
    expect(widgets).toEqual(['suggestions', 'waiting']);
    expect(markup).toContain('1 agent suggestion to review');
    expect(markup).toMatch(/href="#suggestions"[^>]*>Review suggestions/);
  });
});
