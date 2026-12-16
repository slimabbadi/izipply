// @vitest-environment jsdom
// The review card's excerpt: jsdom has no layout, so the test sets the quote's heights itself and checks
// what the card does with them, and where its Gmail link goes for a connected mailbox.
import { act, createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ReviewEmail } from '@/components/review-email';
import type { InvitationView } from '@/lib/invitation-view';
import { buttons, click, mount } from './fixtures/dom';

vi.mock('@/lib/actions', () => ({
  acceptEmailAction: vi.fn(), ignoreEmailAction: vi.fn(),
  addInvitationAction: vi.fn(), updateInvitationAction: vi.fn(), removeInvitationAction: vi.fn(), dismissInvitationAction: vi.fn(),
}));

const email = {
  id: 'mail-1',
  from: 'Recruiter <jobs@example.com>',
  subject: 'Your application',
  excerpt: 'Thank you for your application.',
  kind: 'received' as const,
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
