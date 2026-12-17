// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const spies = vi.hoisted(() => ({
  acceptEmailAction: vi.fn(),
  markNoResponseAction: vi.fn(),
  reopenNoResponseAction: vi.fn(),
  addInvitationAction: vi.fn(),
  updateInvitationAction: vi.fn(),
  removeInvitationAction: vi.fn(),
  dismissInvitationAction: vi.fn(),
  bulkAcceptRepliesAction: vi.fn(),
  bulkUndoAcceptedRepliesAction: vi.fn(),
  bulkIgnoreEmailsAction: vi.fn(),
  bulkRestoreIgnoredAction: vi.fn(),
  bulkMarkNoResponseAction: vi.fn(),
  bulkReopenNoResponseAction: vi.fn(),
  bulkUndoNoResponseAction: vi.fn(),
  bulkMoveJobsAction: vi.fn(),
  bulkRevertMovesAction: vi.fn(),
  bulkDeleteJobsAction: vi.fn(),
  bulkRestoreJobsAction: vi.fn(),
  bulkAddFoundAction: vi.fn(),
  bulkUndoAddedFoundAction: vi.fn(),
}));

vi.mock('@/lib/actions', () => ({
  acceptEmailAction: spies.acceptEmailAction,
  markNoResponseAction: spies.markNoResponseAction,
  reopenNoResponseAction: spies.reopenNoResponseAction,
  addInvitationAction: spies.addInvitationAction,
  updateInvitationAction: spies.updateInvitationAction,
  removeInvitationAction: spies.removeInvitationAction,
  dismissInvitationAction: spies.dismissInvitationAction,
}));
vi.mock('@/lib/bulk-actions', () => ({
  bulkAcceptRepliesAction: spies.bulkAcceptRepliesAction,
  bulkUndoAcceptedRepliesAction: spies.bulkUndoAcceptedRepliesAction,
  bulkIgnoreEmailsAction: spies.bulkIgnoreEmailsAction,
  bulkRestoreIgnoredAction: spies.bulkRestoreIgnoredAction,
  bulkMarkNoResponseAction: spies.bulkMarkNoResponseAction,
  bulkReopenNoResponseAction: spies.bulkReopenNoResponseAction,
  bulkUndoNoResponseAction: spies.bulkUndoNoResponseAction,
  bulkMoveJobsAction: spies.bulkMoveJobsAction,
  bulkRevertMovesAction: spies.bulkRevertMovesAction,
  bulkDeleteJobsAction: spies.bulkDeleteJobsAction,
  bulkRestoreJobsAction: spies.bulkRestoreJobsAction,
  bulkAddFoundAction: spies.bulkAddFoundAction,
  bulkUndoAddedFoundAction: spies.bulkUndoAddedFoundAction,
}));
vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>();
  return {
    ...actual,
    useSearchParams: () => new URLSearchParams(),
    usePathname: () => '/en',
    useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
  };
});

import { NoticeProvider } from '@/components/notice';
import { ReplyList } from '@/components/reply-list';
import { HeroHome } from '@/app/(site)/[locale]/hero-home';
import { HERO_FIXTURES } from '@/app/(site)/[locale]/hero-fixtures';
import { buttons, click, mount, settle } from './fixtures/dom';

class StubObserver {
  observe() {}
  disconnect() {}
}
const fonts = new EventTarget();
let fetchSpy: ReturnType<typeof vi.fn>;
let beaconSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
  vi.stubGlobal('ResizeObserver', StubObserver);
  fetchSpy = vi.fn();
  beaconSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  Object.defineProperty(navigator, 'sendBeacon', { value: beaconSpy, configurable: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const byText = (scope: ParentNode, text: string) => buttons(scope).find((button) => button.textContent?.trim() === text);
const replyFor = (container: ParentNode, company: string) =>
  [...container.querySelectorAll('.reply')].find((reply) => reply.querySelector('.job-basics-name')?.textContent?.includes(company));

describe('reply actions', () => {
  it('keeps the app path on the real server actions by default', async () => {
    const fixtures = HERO_FIXTURES.en;
    spies.acceptEmailAction.mockResolvedValue(undefined);
    const view = await mount(createElement(NoticeProvider, null, createElement(ReplyList, {
      emails: fixtures.emails,
      jobs: fixtures.jobs,
      timeZone: 'UTC',
      mailbox: '',
    })));
    const nordlicht = replyFor(view.container, 'Nordlicht Software')!;
    await click(byText(nordlicht, 'Mark as interviewing')!);
    await settle();
    expect(spies.acceptEmailAction).toHaveBeenCalledWith('founder-reply-1', 'job-nordlicht', 'interviewing');
    await view.unmount();

    spies.bulkIgnoreEmailsAction.mockResolvedValue({ ignored: ['founder-reply-1'] });
    const second = await mount(createElement(NoticeProvider, null, createElement(ReplyList, {
      emails: fixtures.emails,
      jobs: fixtures.jobs,
      timeZone: 'UTC',
      mailbox: '',
    })));
    await click(byText(replyFor(second.container, 'Nordlicht Software')!, 'Ignore')!);
    await settle();
    expect(spies.bulkIgnoreEmailsAction).toHaveBeenCalledWith(['founder-reply-1'], 'pending');
    await second.unmount();
  });

  it('runs the hero’s Mark as interviewing locally, removes the reply and shows the notice', async () => {
    const view = await mount(createElement(HeroHome, { locale: 'en' }));
    expect(view.container.querySelectorAll('.reply')).toHaveLength(2);
    await click(byText(replyFor(view.container, 'Nordlicht Software')!, 'Mark as interviewing')!);
    await settle();
    expect(replyFor(view.container, 'Nordlicht Software')).toBeUndefined();
    expect(view.container.querySelectorAll('.reply')).toHaveLength(1);
    expect(view.container.querySelector('.toast')?.textContent).toContain('1 reply accepted, 1 status changed.');
    expect(spies.acceptEmailAction).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beaconSpy).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
    await view.unmount();
  });

  it('runs Ignore, Undo and bulk Accept locally without calling fetch or any server action', async () => {
    const view = await mount(createElement(HeroHome, { locale: 'en' }));
    await click(byText(replyFor(view.container, 'Nordlicht Software')!, 'Ignore')!);
    await settle();
    expect(replyFor(view.container, 'Nordlicht Software')).toBeUndefined();
    expect(view.container.querySelector('.toast')?.textContent).toContain('1 reply ignored.');
    expect(spies.bulkIgnoreEmailsAction).not.toHaveBeenCalled();

    // Undo puts the ignored reply back, still without a server call.
    await click(byText(view.container.querySelector('.toast')!, 'Undo')!);
    await settle();
    expect(replyFor(view.container, 'Nordlicht Software')).toBeDefined();
    expect(spies.bulkRestoreIgnoredAction).not.toHaveBeenCalled();
    await view.unmount();

    const bulk = await mount(createElement(HeroHome, { locale: 'en' }));
    await click(byText(bulk.container, 'Select all')!);
    await click(byText(bulk.container, 'Accept 2')!);
    await settle();
    expect(bulk.container.querySelectorAll('.reply')).toHaveLength(0);
    expect(bulk.container.querySelector('.toast')?.textContent).toContain('2 replies accepted, 2 statuses changed.');
    for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beaconSpy).not.toHaveBeenCalled();
    await bulk.unmount();
  });

  it('keeps external links inside the mini-demo while site CTAs and internal routes still navigate', async () => {
    const view = await mount(createElement('div', null,
      createElement('a', { id: 'github', href: 'https://github.com/slimabbadi/izipply' }, 'GitHub'),
      createElement('a', { id: 'demo', href: 'https://demo.izipply.com' }, 'Try the demo'),
      createElement('a', { id: 'how', href: '/en/how-it-works' }, 'How it works'),
      createElement('a', { id: 'board', href: '/board' }, 'Board'),
      createElement(HeroHome, { locale: 'en' }),
    ));
    const fire = async (element: Element, init: MouseEventInit = {}) => {
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, ...init });
      await act(async () => { element.dispatchEvent(event); });
      return event;
    };

    for (const id of ['github', 'demo', 'how', 'board']) {
      const event = await fire(view.container.querySelector(`#${id}`)!);
      expect(event.defaultPrevented, id).toBe(false);
    }
    const status = () => view.container.querySelector('[role="status"][aria-atomic="true"]');
    expect(status()?.textContent).toBe('');

    const gmail = view.container.querySelector<HTMLAnchorElement>('.lp-real-home a[href^="https://mail.google.com"]')!;
    const event = await fire(gmail, { clientX: 120, clientY: 80 });
    expect(event.defaultPrevented).toBe(true);
    expect(status()?.textContent).toContain('mail.google.com');
    expect(status()?.textContent).toContain('(demo)');
    await view.unmount();
  });
});
