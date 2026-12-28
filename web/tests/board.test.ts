// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { viewStorageKey } from '@shared/list-view';
import { removeStorage } from '@shared/safe-storage';
import { Board } from '@/components/board';
import { mount, settle, type } from './fixtures/dom';

const setStatusAction = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) =>
    createElement('a', { href, ...rest }, children),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/actions', () => ({ addFoundAction: vi.fn(), ignoreFoundAction: vi.fn(), setStatusAction, undoStatusAction: vi.fn() }));
vi.mock('@/lib/bulk-actions', () => Object.fromEntries([
  'bulkAddFoundAction', 'bulkDeleteJobsAction', 'bulkIgnoreEmailsAction', 'bulkMarkNoResponseAction',
  'bulkMoveJobsAction', 'bulkReopenNoResponseAction', 'bulkRestoreIgnoredAction', 'bulkRestoreJobsAction',
  'bulkRevertMovesAction', 'bulkUndoAddedFoundAction', 'bulkUndoNoResponseAction',
].map((name) => [name, vi.fn()])));

type Props = ComponentProps<typeof Board>;
type Job = Props['jobs'][number];
const job = (over: Partial<Job>): Job => ({
  id: 'job-1', company: 'Alpine Eagle', title: 'Engineer', location: '', source: '', status: 'applied', arrangement: null, salary: '',
  tags: [], favourite: false, newReplies: 0, hasReplies: false, disputed: false, noResponseAt: null, text: [],
  createdAt: 1, updatedAt: 1, appliedAt: 1, when: '2 days ago', quiet: false, appliedWhen: '2 days ago', activityWhen: 'Today',
  ...over,
} as unknown as Job);
const rejection = {
  key: 'mail-1', ids: ['mail-1'], company: 'Kastanienhof', role: 'Clerk', title: 'Clerk', subject: 'Your application', text: [],
  status: 'rejected', source: 'Email', receivedAt: 1, updatedAt: 1, hasReplies: true, disputed: false, when: 'Today',
} as Props['rejections'][number];

let view: Awaited<ReturnType<typeof mount>> | undefined;
const render = async (jobs: Job[], rejections: Props['rejections'] = []) => {
  view = await mount(createElement(Board, { jobs, rejections, timeZone: 'UTC' }));
  return view.container;
};
const statusOf = (container: ParentNode, company: string) =>
  container.querySelector<HTMLSelectElement>(`select[aria-label="Status of ${company}"]`)!;

beforeEach(() => {
  history.replaceState(null, '', '/board');
  Object.defineProperty(window, 'matchMedia', {
    writable: true, configurable: true,
    value: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  });
});
afterEach(async () => {
  await view?.unmount();
  view = undefined;
  document.body.innerHTML = '';
  // The search one test leaves would come back in the next.
  removeStorage('session', viewStorageKey());
  vi.clearAllMocks();
});

describe('a board card', () => {
  it('writes the status out only in the column that holds two statuses', async () => {
    const container = await render([
      job({ id: 'a', company: 'Saved Co', status: 'saved' }), job({ id: 'b', company: 'Filled Co', status: 'filled' }),
      job({ id: 'c', company: 'Applied Co' }),
    ]);
    const named = (company: string) => statusOf(container, company).parentElement!.hasAttribute('data-named');
    expect([named('Saved Co'), named('Filled Co'), named('Applied Co')]).toEqual([true, true, false]);
    // The dot alone still says its status to a screen reader, and offers every other one.
    const select = statusOf(container, 'Applied Co');
    expect(select.selectedOptions[0]!.textContent).toBe('Applied');
    expect(select.options).toHaveLength(7);
  });

  it('saves a status chosen on the dot', async () => {
    const container = await render([job({ id: 'c', company: 'Applied Co' })]);
    const select = statusOf(container, 'Applied Co');
    await act(async () => {
      select.value = 'interviewing';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
    expect(setStatusAction).toHaveBeenCalledExactlyOnceWith('c', 'interviewing');
  });

  it('keeps every fact, each whole, and draws nothing for a missing one', async () => {
    const container = await render([
      job({ id: 'a', location: 'Berlin', arrangement: 'remote', salary: '78.000–92.000 €', tags: ['design systems', 'react'] }),
      job({ id: 'b', company: 'Bare Co' }),
    ]);
    const [full, bare] = container.querySelectorAll('.card');
    expect([...full!.querySelector('.card-meta')!.children].map((fact) => fact.textContent))
      .toEqual(['Berlin', 'Remote', '78.000–92.000 €', 'design systems', 'react']);
    expect(bare!.querySelector('.card-meta')).toBeNull();
  });
});

describe('the count above the board', () => {
  it('names what it counts once, and shows a second count only while a filter is on', async () => {
    const container = await render([job({ id: 'a' }), job({ id: 'b', company: 'Birch' })], [rejection]);
    const count = container.querySelector('.list-count')!;
    expect(container.querySelector('.page-meta')!.textContent).toBe('2 jobs · 2 waiting to hear · 1 found in email');
    expect(count.textContent).toBe('');
    expect(count.getAttribute('role')).toBe('status');
    await type(container.querySelector<HTMLInputElement>('input[type="search"]')!, 'Birch');
    await vi.waitFor(async () => {
      await settle();
      expect(count.textContent).toBe('1 of 3 jobs');
    });
  });

  it('leaves the mail out when there is none', async () => {
    const container = await render([job({ id: 'a' })]);
    expect(container.querySelector('.page-meta')!.textContent).toBe('1 job · 1 waiting to hear');
  });
});
