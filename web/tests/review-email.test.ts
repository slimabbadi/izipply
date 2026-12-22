// @vitest-environment jsdom
// The review card's excerpt: jsdom has no layout, so the test sets the quote's heights itself and checks
// what the card does with them, and where its Gmail link goes for a connected mailbox.
import { act, createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FoundApplications } from '@/components/found-applications';
import { ReplyList } from '@/components/reply-list';
import { ReviewEmail } from '@/components/review-email';
import type { EmailKind } from '@/lib/db/schema';
import type { InvitationView } from '@/lib/invitation-view';
import { buttons, click, mount, settle } from './fixtures/dom';

const spies = vi.hoisted(() => ({
  acceptEmailAction: vi.fn(),
  loadFoundEvidenceAction: vi.fn(),
  bulkAcceptRepliesAction: vi.fn(),
  bulkUndoAcceptedRepliesAction: vi.fn(),
  bulkIgnoreEmailsAction: vi.fn(),
  bulkRestoreIgnoredAction: vi.fn(),
}));

vi.mock('@/lib/actions', () => ({
  acceptEmailAction: spies.acceptEmailAction,
  ignoreEmailAction: vi.fn(),
  loadFoundEvidenceAction: spies.loadFoundEvidenceAction,
  addFoundAction: vi.fn(),
  addInvitationAction: vi.fn(), updateInvitationAction: vi.fn(), removeInvitationAction: vi.fn(), dismissInvitationAction: vi.fn(),
  markNoResponseAction: vi.fn(), reopenNoResponseAction: vi.fn(),
}));
vi.mock('@/lib/bulk-actions', () => ({
  bulkAcceptRepliesAction: spies.bulkAcceptRepliesAction,
  bulkUndoAcceptedRepliesAction: spies.bulkUndoAcceptedRepliesAction,
  bulkIgnoreEmailsAction: spies.bulkIgnoreEmailsAction,
  bulkRestoreIgnoredAction: spies.bulkRestoreIgnoredAction,
  bulkAddFoundAction: vi.fn(), bulkUndoAddedFoundAction: vi.fn(), bulkDeleteJobsAction: vi.fn(),
  bulkMarkNoResponseAction: vi.fn(), bulkMoveJobsAction: vi.fn(), bulkReopenNoResponseAction: vi.fn(),
  bulkRestoreJobsAction: vi.fn(), bulkRevertMovesAction: vi.fn(), bulkUndoNoResponseAction: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));

const email = {
  id: 'mail-1',
  from: 'Recruiter <jobs@example.com>',
  subject: 'Your application',
  excerpt: 'Thank you for your application.',
  kind: 'received' as const,
  invited: false,
  jobId: null as string | null,
  unsure: false,
  reason: '',
  contradicts: null,
  when: 'Today',
  company: '',
  title: '',
  receivedAt: 0,
  partial: false,
  invites: [] as InvitationView[],
};

type Props = Parameters<typeof ReviewEmail>[0];
type Job = Props['jobs'][number];
type Choice = Props['pick']['choice'];
const onPick = vi.fn<(range: boolean) => void>();
const onChoice = vi.fn<(choice: Choice) => void>();
const pick: Props['pick'] = { selected: false, choice: { jobId: '', status: '' }, onPick, onChoice };

/** jsdom has neither: the card measures an element it is told about and listens for a webfont. */
class StubObserver {
  observe() {}
  disconnect() {}
}
const fonts = new EventTarget();

beforeEach(() => {
  for (const spy of Object.values(spies)) spy.mockReset();
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
  vi.stubGlobal('ResizeObserver', StubObserver);
});
const open = (overrides: Partial<typeof email> = {}, mailbox = '', jobs: Job[] = [], choice: Choice = { jobId: '', status: '' }) => {
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
  vi.stubGlobal('ResizeObserver', StubObserver);
  onPick.mockReset();
  pick.choice = choice;
  const view = mount(createElement(ReviewEmail, {
    email: { ...email, ...overrides }, jobs, query: '', mailbox, pick,
  }));
  return view;
};

/** The two lines the clamp allows end above the whole text, as a browser would report it. */
const overflow = async (container: ParentNode, hidden: number) => {
  const quote = container.querySelector('blockquote')!;
  Object.defineProperty(quote, 'scrollHeight', { value: hidden, configurable: true });
  await act(async () => {
    fonts.dispatchEvent(new Event('loadingdone'));
  });
};

const excerptButtons = (container: ParentNode) =>
  buttons(container).filter((item) => item.closest('.reply-excerpt'));

describe('review email excerpt', () => {
  it('offers the rest only when the clamp hides some of it', async () => {
    const { container, unmount } = await open();
    await act(async () => {});
    expect(excerptButtons(container)).toEqual([]);
    expect(container.querySelector('.reply-excerpt blockquote')!.textContent).toBe(email.excerpt);

    // The webfont arrives and the text now runs past two lines: the way to read it appears.
    await overflow(container, 63);
    const [toggle] = excerptButtons(container);
    expect(toggle!.textContent).toBe('Show more');
    expect(toggle!.getAttribute('aria-expanded')).toBe('false');
    expect(toggle!.getAttribute('aria-controls')).toBe(container.querySelector('blockquote')!.id);

    await click(toggle!);
    expect(toggle!.textContent).toBe('Show less');
    expect(toggle!.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('blockquote')!.hasAttribute('data-open')).toBe(true);

    // Reading it is not picking it.
    expect(onPick).not.toHaveBeenCalled();
    await click(toggle!);
    expect(toggle!.textContent).toBe('Show more');
    expect(container.querySelector('blockquote')!.hasAttribute('data-open')).toBe(false);

    await unmount();
  });

  it('links to the message in the connected mailbox and says when the rest is only in Gmail', async () => {
    const { container, unmount } = await open({ partial: true }, 'owner@example.com');
    const link = container.querySelector<HTMLAnchorElement>('.reply-excerpt a')!;
    expect(link.getAttribute('href')).toBe('https://mail.google.com/mail/?authuser=owner%40example.com#all/mail-1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(container.querySelector('.reply-excerpt .hint')!.textContent)
      .toBe('The saved excerpt is shortened. Open in Gmail for the full message.');
    await unmount();
  });

  it('leaves the account to Gmail, and the note out, when nothing was shortened', async () => {
    const { container, unmount } = await open();
    expect(container.querySelector<HTMLAnchorElement>('.reply-excerpt a')!.getAttribute('href'))
      .toBe('https://mail.google.com/mail/#all/mail-1');
    expect(container.querySelector('.reply-excerpt .hint')).toBeNull();
    await unmount();
  });

  it('says why a reply’s classification is uncertain, and falls back when there is no reason', async () => {
    const { container, unmount } = await open({ unsure: true, reason: 'The wording could be a conversation or an interview.' });
    expect(container.textContent).toContain('The model wasn’t sure: The wording could be a conversation or an interview.');
    await unmount();

    const fallback = await open({ unsure: true, reason: '' });
    expect(fallback.container.textContent).toContain('The model wasn’t sure what this is. Check the email before deciding.');
    await fallback.unmount();
  });

  it('shows the invitation line and its actions on the reply card', async () => {
    const { container, unmount } = await open({
      invites: [{
        uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 0, kind: 'add',
        title: 'Interview with Acme', who: 'Anna Weber', day: '2026-12-15', time: '14:30',
        when: 'Tue 15 Dec, 14:30', calendarHref: '/calendar?date=2026-12-15',
      }],
    });
    expect(container.textContent).toContain('Interview invitation: Tue 15 Dec, 14:30');
    expect(container.textContent).toContain('Anna Weber');
    expect(buttons(container).map((button) => button.textContent?.trim())).toEqual(
      expect.arrayContaining(['Add to calendar', 'Dismiss']),
    );
    await unmount();
  });
});

describe('review email job basics', () => {
  const jobs: Job[] = [{
    id: 'job-1', label: 'Acme, Engineer', status: 'applied',
    basics: {
      company: 'Acme', title: 'Engineer', status: 'applied',
      applied: 'Applied 12 Nov · 4 weeks ago', reply: 'Last reply 13 days ago',
    },
  }];

  it('shows the linked job’s status and applied date next to its reply', async () => {
    const { container, unmount } = await open({ jobId: 'job-1' }, '', jobs, { jobId: 'job-1', status: '' });
    const basics = container.querySelector('[data-job-basics]')!;
    expect(basics.textContent).toContain('Acme, Engineer');
    expect(basics.querySelector('.status')!.textContent).toBe('Applied');
    expect(basics.textContent).toContain('Applied 12 Nov · 4 weeks ago');
    expect(basics.textContent).toContain('Last reply 13 days ago');
    await unmount();
  });

  it('shows no applied date for an unlinked email, and only the known name if it has one', async () => {
    const unnamed = await open();
    expect(unnamed.container.querySelector('[data-job-basics]')).toBeNull();
    await unnamed.unmount();

    const known = await open({ company: 'Acme', title: 'Engineer' });
    const nameOnly = known.container.querySelector('[data-job-basics]')!;
    expect(nameOnly.textContent).toBe('Acme, Engineer');
    expect(nameOnly.querySelector('.status')).toBeNull();
    expect(nameOnly.textContent).not.toContain('Applied');
    await known.unmount();
  });
});


describe('reply suggestions', () => {
  type ListProps = Parameters<typeof ReplyList>[0];
  type ListReply = ListProps['emails'][number];
  const listJobs: ListProps['jobs'] = [{
    id: 'job-1', label: 'Acme, Engineer', status: 'applied',
    company: 'Acme', title: 'Engineer', location: '', notes: '',
    basics: { company: 'Acme', title: 'Engineer', status: 'applied', applied: null, reply: null },
  }];
  const reply = (kind: EmailKind, overrides: Partial<ListReply> = {}): ListReply => ({
    ...email, id: `mail-${kind}`, kind, jobId: 'job-1', ...overrides,
  });
  const selectNamed = (container: ParentNode, name: string) => {
    const label = [...container.querySelectorAll('label')].find((item) => item.querySelector('span')?.textContent === name);
    return label?.querySelector<HTMLSelectElement>('select') ?? null;
  };
  const choose = async (select: HTMLSelectElement, value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const byText = (scope: ParentNode, text: string) => buttons(scope).find((button) => button.textContent?.trim() === text);

  const kinds: [EmailKind, string][] = [
    ['received', 'applied'],
    ['interview', 'interviewing'],
    ['offer', 'offer'],
    ['rejected', 'rejected'],
    ['unsorted', ''],
  ];

  it.each(kinds)('defaults a %s reply to the expected status %s, with matching styling and no write', async (kind, expected) => {
    const view = await mount(createElement(ReplyList, {
      emails: [reply(kind)],
      jobs: listJobs,
      timeZone: 'UTC',
      mailbox: '',
    }));
    expect(view.container.querySelector('.reply header .status')?.className).toContain(expected ? `s-${expected}` : 's-saved');
    expect(selectNamed(view.container, 'Change status to')?.value).toBe(expected);
    expect(spies.acceptEmailAction).not.toHaveBeenCalled();
    expect(spies.bulkAcceptRepliesAction).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('lets the owner override the suggestion with a status or keep the job as it is', async () => {
    spies.acceptEmailAction.mockResolvedValue(undefined);
    const override = await mount(createElement(ReplyList, {
      emails: [reply('received')], jobs: listJobs, timeZone: 'UTC', mailbox: '',
    }));
    const status = selectNamed(override.container, 'Change status to')!;
    expect(status.value).toBe('applied');
    await choose(status, 'offer');
    await click(byText(override.container, 'Mark as offer')!);
    await settle();
    expect(spies.acceptEmailAction).toHaveBeenCalledWith('mail-received', 'job-1', 'offer');
    await override.unmount();

    spies.acceptEmailAction.mockClear();
    const keep = await mount(createElement(ReplyList, {
      emails: [reply('received', { id: 'keep' })], jobs: listJobs, timeZone: 'UTC', mailbox: '',
    }));
    await choose(selectNamed(keep.container, 'Change status to')!, '');
    await click(byText(keep.container, 'Add to job')!);
    await settle();
    expect(spies.acceptEmailAction).toHaveBeenCalledWith('keep', 'job-1', null);
    await keep.unmount();
  });

  it('leaves a disputed reply out of bulk accept and files it only by the owner’s single-card choice', async () => {
    spies.acceptEmailAction.mockResolvedValue(undefined);
    const disputed = reply('received', {
      id: 'disputed',
      contradicts: { kind: 'rejected', phrase: 'not moving forward' },
    });
    const view = await mount(createElement(ReplyList, {
      emails: [disputed], jobs: listJobs, timeZone: 'UTC', mailbox: '',
    }));
    expect(view.container.querySelector('.reply')?.hasAttribute('data-flagged')).toBe(true);
    expect(view.container.textContent).toContain('Word matching reads this as rejection');
    await click(view.container.querySelector('input.pick')!);
    const accept = buttons(view.container).find((button) => button.textContent?.trim().startsWith('Accept'))!;
    expect(accept.disabled).toBe(true);
    expect(view.container.textContent).toContain('won’t be accepted');
    expect(spies.acceptEmailAction).not.toHaveBeenCalled();
    expect(spies.bulkAcceptRepliesAction).not.toHaveBeenCalled();

    await choose(selectNamed(view.container, 'Change status to')!, 'rejected');
    await click(byText(view.container, 'Mark as rejected')!);
    await settle();
    expect(spies.acceptEmailAction).toHaveBeenCalledWith('disputed', 'job-1', 'rejected');
    await view.unmount();

    spies.acceptEmailAction.mockClear();
    const noStatus = await mount(createElement(ReplyList, {
      emails: [reply('received', { id: 'disputed-keep', contradicts: { kind: 'rejected', phrase: 'not moving forward' } })],
      jobs: listJobs, timeZone: 'UTC', mailbox: '',
    }));
    await choose(selectNamed(noStatus.container, 'Change status to')!, '');
    await click(byText(noStatus.container, 'Add to job')!);
    await settle();
    expect(spies.acceptEmailAction).toHaveBeenCalledWith('disputed-keep', 'job-1', null);
    await noStatus.unmount();
  });

  it.each([
    ['word matching', { unsure: false }],
    ['an unsure model', { unsure: true }],
  ])('leaves the choice to the owner when %s reads a rejection in an email that carries an invitation', async (_judge, read) => {
    spies.acceptEmailAction.mockResolvedValue(undefined);
    const view = await mount(createElement(ReplyList, {
      emails: [reply('rejected', { id: 'mixed', invited: true, ...read })], jobs: listJobs, timeZone: 'UTC', mailbox: '',
    }));
    const card = view.container.querySelector('.reply')!;
    expect(card.querySelector('header .status')!.textContent).toBe('New email');
    expect(card.querySelector('header .status')!.className).toContain('s-saved');
    expect(card.textContent).toContain('The text reads as rejection, but this email carries a calendar invitation.');
    expect(selectNamed(view.container, 'Change status to')!.value).toBe('');
    expect(byText(view.container, 'Mark as rejected')).toBeUndefined();

    // Selected with others, it stays behind for a look of its own.
    await click(view.container.querySelector('input.pick')!);
    expect(buttons(view.container).find((button) => button.textContent?.trim().startsWith('Accept'))!.disabled).toBe(true);
    expect(view.container.textContent).toContain('won’t be accepted');

    await choose(selectNamed(view.container, 'Change status to')!, 'interviewing');
    await click(byText(view.container, 'Mark as interviewing')!);
    await settle();
    expect(spies.acceptEmailAction).toHaveBeenCalledWith('mixed', 'job-1', 'interviewing');
    expect(spies.bulkAcceptRepliesAction).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('shows an unsorted found email with the neutral Saved dot', async () => {
    spies.loadFoundEvidenceAction.mockResolvedValue({
      messages: [{
        id: 'unsorted-email', from: 'jobs@example.com', subject: 'Hello', excerpt: 'No clear meaning yet.',
        partial: false, when: 'Today', iso: '2026-12-17T09:00:00Z', kind: 'unsorted', wordsKind: null, phrase: '', invited: false,
      }],
      deciding: null,
    });
    const view = await mount(createElement(FoundApplications, {
      found: [{
        key: 'found-1', company: 'Acme', role: 'Engineer', status: 'applied', ids: ['unsorted-email'],
        subject: 'Hello', text: [], receivedAt: 0, disputed: false, inviteDisagrees: false, last: 'Today',
      }],
      timeZone: 'UTC',
      mailbox: '',
    }));
    await click(byText(view.container, 'Review email')!);
    await settle();
    const chip = view.container.querySelector('.evidence-item .status');
    expect(chip?.className).toContain('s-saved');
    expect(chip?.textContent).toBe('New email');
    await view.unmount();
  });
});
