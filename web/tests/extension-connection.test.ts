import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ExtensionConnection } from '@/components/extension-connection';
import { BrowserConnected, ExtensionLink } from '@/components/extension-link';
import { canFill, safeJobUrl } from '@/lib/job-fill';
import { CONNECT_PATH, CONNECTION_CONNECT, CONNECTION_EXTENSION, CONNECTION_NEVER } from '@shared/vocab';
import type { Status } from '@shared/types';

// The web half of the connection status: the sidebar and Settings row in each state, the passing mentions of the
// extension, and when the job page offers Fill this application. The query behind the row is pinned in tests/data/connections.test.ts.
const now = new Date('2026-12-14T12:00:00Z');
const ago = (ms: number) => new Date(now.getTime() - ms);
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const row = (lastSync: Date | null, variant: 'side' | 'head' = 'side') =>
  renderToStaticMarkup(createElement(ExtensionConnection, { lastSync, now, variant }));

describe('Browser extension row', () => {
  it('never connected: says so and links to the connect section of Settings', () => {
    const html = row(null);
    expect(html).toContain(CONNECTION_EXTENSION);
    expect(html).toContain(CONNECTION_NEVER);
    expect(html).toContain('data-link="never"');
    expect(html).toContain(`href="${CONNECT_PATH}"`);
    expect(html).toContain(`>${CONNECTION_CONNECT}</a>`);
  });

  it('synced minutes ago: names how long ago, with no connect link', () => {
    const html = row(ago(2 * MINUTE + 5_000));
    expect(html).toContain('Last sync 2 min ago');
    expect(html).toContain('data-link="recent"');
    expect(html).not.toContain(CONNECTION_CONNECT);
    expect(html).not.toContain(CONNECTION_NEVER);
  });

  it('stays recent up to a day, then turns stale and keeps the time', () => {
    expect(row(ago(DAY - MINUTE))).toContain('data-link="recent"');
    const stale = row(ago(3 * DAY));
    expect(stale).toContain('data-link="stale"');
    expect(stale).toContain('Last sync 3 days ago');
    expect(stale).not.toContain(CONNECTION_CONNECT);
  });

  it('is the same row in the Settings header', () => {
    expect(row(ago(MINUTE), 'head')).toContain('ext-conn-head');
    expect(row(null, 'head')).toContain(CONNECTION_NEVER);
  });
});

describe('a passing mention of the extension', () => {
  const mention = (connected: boolean) =>
    renderToStaticMarkup(createElement(BrowserConnected, { value: connected }, createElement(ExtensionLink, null, 'in the extension')));

  it('links to the connect section while no browser has synced', () => {
    expect(mention(false)).toBe(`<a class="ext-link" href="${CONNECT_PATH}">in the extension</a>`);
  });

  it('is plain text once a browser has synced, and when no shell says otherwise', () => {
    expect(mention(true)).toBe('in the extension');
    expect(renderToStaticMarkup(createElement(ExtensionLink, null, 'in the extension'))).toBe('in the extension');
  });

  it('names the connected state and styles the link as an action for onboarding', () => {
    const render = (connected: boolean) => renderToStaticMarkup(createElement(BrowserConnected, { value: connected },
      createElement(ExtensionLink, { className: 'btn', connectedText: 'Extension connected', children: 'Connect extension' })));
    expect(render(false)).toBe(`<a class="btn" href="${CONNECT_PATH}">Connect extension</a>`);
    expect(render(true)).toBe('Extension connected');
  });
});

describe('Fill this application', () => {
  const unsent: Status[] = ['saved', 'filled'];
  const sent: Status[] = ['applied', 'interviewing', 'offer', 'rejected', 'withdrawn'];

  it.each(unsent)('is offered for a %s job with a posting address', (status) => {
    expect(canFill({ url: 'https://jobs.acme.test/1', status })).toBe(true);
  });

  it.each(sent)('is not offered for a %s job', (status) => {
    expect(canFill({ url: 'https://jobs.acme.test/1', status })).toBe(false);
  });

  it.each(['', 'javascript:alert(1)', 'acme.test/jobs', 'ftp://acme.test/1'])('is not offered without a web address: %j', (url) => {
    expect(canFill({ url, status: 'saved' })).toBe(false);
  });
});

describe('safe job URLs', () => {
  it.each([
    ['javascript:alert(1)', null],
    ['JavaScript:alert(1)', null],
    [' javascript:alert(1)', null],
    ['data:text/html,hello', null],
    ['https://', null],
    ['/relative/path', null],
    ['http://jobs.acme.test/1', 'http://jobs.acme.test/1'],
    ['https://jobs.acme.test/1', 'https://jobs.acme.test/1'],
  ])('%j is %s', (url, expected) => {
    expect(safeJobUrl(url)).toBe(expected);
  });

  it.each(['https://', ' javascript:alert(1)'])('is never offered to fill: %j', (url) => {
    expect(canFill({ url, status: 'saved' })).toBe(false);
  });
});

const pageJob = vi.hoisted(() => ({
  id: 'job-js',
  company: 'Acme',
  title: 'Engineer',
  location: '',
  url: 'javascript:alert(1)',
  notes: '',
  salary: '',
  arrangement: null as 'on-site' | 'hybrid' | 'remote' | null,
  tags: [] as string[],
  favourite: false,
  status: 'saved',
  appliedAt: null as Date | null,
  createdAt: new Date('2026-12-14T12:00:00Z'),
  updatedAt: new Date('2026-12-14T12:00:00Z'),
  postingText: '',
  companyMeta: {},
  requirements: [] as string[],
  tasks: [] as string[],
}));

vi.mock('@/lib/auth', () => ({ requireOwner: async () => undefined }));
vi.mock('@/lib/db', () => ({ db: {} }));
vi.mock('@/lib/invitations', () => ({ confirmedInvitationOffers: async () => [], invitationViewsForMessages: async () => new Map() }));
vi.mock('@/lib/activities', () => ({ listJobActivities: async () => [] }));
vi.mock('@/lib/gmail-account', () => ({ connectedMailbox: async () => null }));
vi.mock('@/lib/jobs', () => ({
  getJob: async () => ({ job: { ...pageJob }, events: [], emails: [] }),
  importedAppliedEvent: () => null,
  companyOptions: async () => [],
}));
vi.mock('@/lib/prep', () => ({ listPrepNotes: async () => [] }));
vi.mock('@/lib/references', () => ({ readJobReference: async () => null }));
vi.mock('@/lib/template-store', () => ({ readFollowUpTemplates: async () => ({}) }));
vi.mock('@/lib/actions', () => ({ saveJobReferenceAction: async () => ({}) }));
vi.mock('@/components/gmail-prompt', () => ({ GmailPrompt: () => null }));
vi.mock('@/components/interview-prep', () => ({ InterviewPrep: () => null }));
vi.mock('@/components/job-ats-fit', () => ({ JobAtsFit: () => null }));
vi.mock('@/components/job-company', () => ({ JobCompany: () => null }));
vi.mock('@/components/job-form', () => ({ JobForm: () => null }));
vi.mock('@/components/job-reference', () => ({ JobReferencePanel: () => null }));
vi.mock('@/components/job-requirements', () => ({ JobRequirements: () => null }));
vi.mock('@/components/job-schedule', () => ({ JobSchedule: () => null }));
vi.mock('@/components/job-status', () => ({ DeleteJob: () => null, StatusPicker: () => null }));
vi.mock('@/components/job-timeline', () => ({ JobTimeline: () => null }));

describe('job page posting links', () => {
  it('shows no Open posting or Fill link for a javascript: URL, and uses the safe href otherwise', async () => {
    const { default: JobPage } = await import('@/app/(app)/(shell)/jobs/[id]/page');

    const unsafe = renderToStaticMarkup(await JobPage({
      params: Promise.resolve({ id: pageJob.id }),
      searchParams: Promise.resolve({}),
    } as never));
    expect(unsafe).not.toContain('Open posting');
    expect(unsafe).not.toContain('Fill this application');
    expect(unsafe).not.toContain('javascript:');

    pageJob.id = 'job-safe';
    pageJob.url = 'https://jobs.acme.test/1';
    const safe = renderToStaticMarkup(await JobPage({
      params: Promise.resolve({ id: pageJob.id }),
      searchParams: Promise.resolve({ tab: 'details' }),
    } as never));
    const links = [...safe.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)].map((match) => match[0]);
    for (const label of ['Open posting', 'Fill this application']) {
      const link = links.find((anchor) => anchor.includes(label));
      expect(link, `the ${label} link`).toBeDefined();
      expect(link).toContain('href="https://jobs.acme.test/1"');
      expect(link).toContain('target="_blank"');
      expect(link).toContain('rel="noopener noreferrer"');
    }
  });

  it('makes the job’s next step the one primary action once it is sent', async () => {
    const { default: JobPage } = await import('@/app/(app)/(shell)/jobs/[id]/page');
    pageJob.status = 'interviewing';
    const markup = renderToStaticMarkup(await JobPage({ params: Promise.resolve({ id: pageJob.id }), searchParams: Promise.resolve({}) } as never));
    expect(markup).toMatch(/<a href="#schedule"[^>]*>Add interview date<\/a>/);
    expect(markup).not.toContain('Fill this application');
    pageJob.status = 'saved';
  });
});
