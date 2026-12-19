// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Status } from '@shared/types';
import { NoticeProvider } from '@/components/notice';
import { TodayJobs } from '@/components/today-jobs';
import type { AcceptedReply } from '@/lib/bulk';
import { buttons, click, mount, settle } from './fixtures/dom';

const spies = vi.hoisted(() => ({
  addActivityAction: vi.fn(),
  completeActivityAction: vi.fn(),
  deleteActivityAction: vi.fn(),
  reopenActivityAction: vi.fn(),
  saveActivityAction: vi.fn(),
  markNoResponseAction: vi.fn(),
  reopenNoResponseAction: vi.fn(),
  bulkAcceptRepliesAction: vi.fn(),
  bulkUndoAcceptedRepliesAction: vi.fn(),
  bulkAddFoundAction: vi.fn(),
  bulkDeleteJobsAction: vi.fn(),
  bulkIgnoreEmailsAction: vi.fn(),
  bulkMarkNoResponseAction: vi.fn(),
  bulkMoveJobsAction: vi.fn(),
  bulkReopenNoResponseAction: vi.fn(),
  bulkRestoreIgnoredAction: vi.fn(),
  bulkRestoreJobsAction: vi.fn(),
  bulkRevertMovesAction: vi.fn(),
  bulkUndoAddedFoundAction: vi.fn(),
  bulkUndoNoResponseAction: vi.fn(),
}));

vi.mock('@/lib/actions', () => ({
  addActivityAction: spies.addActivityAction,
  completeActivityAction: spies.completeActivityAction,
  deleteActivityAction: spies.deleteActivityAction,
  reopenActivityAction: spies.reopenActivityAction,
  saveActivityAction: spies.saveActivityAction,
  markNoResponseAction: spies.markNoResponseAction,
  reopenNoResponseAction: spies.reopenNoResponseAction,
}));
vi.mock('@/lib/bulk-actions', () => ({
  bulkAcceptRepliesAction: spies.bulkAcceptRepliesAction,
  bulkUndoAcceptedRepliesAction: spies.bulkUndoAcceptedRepliesAction,
  bulkAddFoundAction: spies.bulkAddFoundAction,
  bulkDeleteJobsAction: spies.bulkDeleteJobsAction,
  bulkIgnoreEmailsAction: spies.bulkIgnoreEmailsAction,
  bulkMarkNoResponseAction: spies.bulkMarkNoResponseAction,
  bulkMoveJobsAction: spies.bulkMoveJobsAction,
  bulkReopenNoResponseAction: spies.bulkReopenNoResponseAction,
  bulkRestoreIgnoredAction: spies.bulkRestoreIgnoredAction,
  bulkRestoreJobsAction: spies.bulkRestoreJobsAction,
  bulkRevertMovesAction: spies.bulkRevertMovesAction,
  bulkUndoAddedFoundAction: spies.bulkUndoAddedFoundAction,
  bulkUndoNoResponseAction: spies.bulkUndoNoResponseAction,
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) =>
    createElement('a', { href, ...rest }, children),
}));

type Props = Parameters<typeof TodayJobs>[0];
type Job = Props['jobs'][number];
type Suggestions = Props['replySuggestions'];

const job = (over: Partial<Job> = {}): Job => ({
  id: 'job-1',
  company: 'Alpine Eagle',
  title: 'Full Stack Engineer',
  location: 'Berlin',
  source: 'personio',
  status: 'applied',
  notes: '',
  salary: '',
  arrangement: null,
  tags: [],
  favourite: false,
  appliedAt: Date.parse('2026-12-01T00:00:00Z'),
  noResponseAt: null,
  createdAt: 0,
  updatedAt: 0,
  receivedAt: 0,
  text: [],
  hasReplies: false,
  disputed: false,
  newReplies: 0,
  ...over,
});

const acceptedReply: AcceptedReply = {
  emailId: 'mail-1',
  jobId: 'job-1',
  previousJobId: 'job-1',
  moved: {
    id: 'job-1',
    from: 'applied',
    to: 'rejected',
    appliedAt: Date.parse('2026-12-01T00:00:00Z'),
    eventId: 'event-1',
    updatedAt: 1,
  },
};

const byText = (scope: ParentNode, text: string) => buttons(scope).find((button) => button.textContent?.trim() === text);
const row = (container: ParentNode, company: string) =>
  [...container.querySelectorAll('.today-item')].find((item) => item.textContent?.includes(company));

let mounted: Awaited<ReturnType<typeof mount>>[] = [];
beforeEach(() => {
  for (const spy of Object.values(spies)) spy.mockReset();
});
afterEach(async () => {
  for (const view of mounted) await view.unmount();
  mounted = [];
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const render = async (jobs: Job[], replySuggestions: Suggestions = {}) => {
  const element = (nextJobs: Job[], nextSuggestions: Suggestions) => createElement(
    NoticeProvider,
    null,
    createElement(TodayJobs, { jobs: nextJobs, timeZone: 'UTC', replySuggestions: nextSuggestions }),
  );
  const view = await mount(element(jobs, replySuggestions));
  mounted.push(view);
  return {
    ...view,
    update: (nextJobs: Job[], nextSuggestions: Suggestions) => view.rerender(element(nextJobs, nextSuggestions)),
  };
};

describe('waiting rows with a pending reply suggestion', () => {
  it.each([
    ['interviewing', 'Mark as interviewing'],
    ['offer', 'Mark as offer'],
    ['rejected', 'Mark as rejected'],
  ] as [Status, string][])('replaces No response with %s only when a pending reply suggests it', async (status, label) => {
    const view = await render(
      [job({ id: 'job-1', company: 'Alpine Eagle' }), job({ id: 'job-2', company: 'Birch Labs' })],
      { 'job-1': { emailId: 'mail-1', status } },
    );
    const suggested = row(view.container, 'Alpine Eagle')!;
    const button = byText(suggested, label);
    expect(button).toBeDefined();
    expect(button?.classList.contains(`s-${status}`)).toBe(true);
    expect(byText(suggested, 'No response')).toBeUndefined();

    const plain = row(view.container, 'Birch Labs')!;
    const plainButton = byText(plain, 'No response');
    expect(plainButton).toBeDefined();
    expect(plainButton?.className).toBe('btn');
    expect(byText(plain, label)).toBeUndefined();
  });

  it('optimistically leaves Waiting to hear, accepts the reply and status together, and offers Undo', async () => {
    let finish!: (value: { accepted: AcceptedReply[]; skipped: number }) => void;
    spies.bulkAcceptRepliesAction.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const view = await render([job()], { 'job-1': { emailId: 'mail-1', status: 'rejected' } });

    await click(byText(view.container, 'Mark as rejected')!);
    expect(spies.bulkAcceptRepliesAction).toHaveBeenCalledWith([
      { emailId: 'mail-1', jobId: 'job-1', status: 'rejected' },
    ]);
    expect(row(view.container, 'Alpine Eagle')).toBeUndefined();

    await act(async () => {
      finish({ accepted: [acceptedReply], skipped: 0 });
      await Promise.resolve();
    });
    await settle();
    const toast = view.container.querySelector('.toast')!;
    expect(toast.textContent).toContain('Alpine Eagle marked as rejected.');
    expect(byText(toast, 'Undo')).toBeDefined();
  });

  it('keeps the row waiting and reports a failed accept', async () => {
    spies.bulkAcceptRepliesAction.mockRejectedValue(new Error('offline'));
    const view = await render([job()], { 'job-1': { emailId: 'mail-1', status: 'rejected' } });

    await click(byText(view.container, 'Mark as rejected')!);
    await settle();
    const toast = view.container.querySelector('.toast')!;
    expect(toast.textContent).toContain('That didn’t save. Check your connection and try again.');
    expect(byText(toast, 'Dismiss')).toBeDefined();
    const waiting = row(view.container, 'Alpine Eagle')!;
    expect(waiting).toBeDefined();
    expect(byText(waiting, 'Mark as rejected')).toBeDefined();
  });

  it('puts the waiting row and its suggestion back from the toast Undo and reports a failed Undo', async () => {
    let finishUndo!: (value: { restored: number }) => void;
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [acceptedReply], skipped: 0 });
    spies.bulkUndoAcceptedRepliesAction.mockReturnValue(new Promise((resolve) => { finishUndo = resolve; }));
    const suggestion = { 'job-1': { emailId: 'mail-1', status: 'rejected' as const } };
    const view = await render([job()], suggestion);

    await click(byText(view.container, 'Mark as rejected')!);
    await settle();
    await view.update([job({ status: 'rejected' })], {});
    expect(row(view.container, 'Alpine Eagle')).toBeUndefined();

    await click(byText(view.container.querySelector('.toast')!, 'Undo')!);
    expect(spies.bulkUndoAcceptedRepliesAction).toHaveBeenCalledWith([acceptedReply]);
    expect(row(view.container, 'Alpine Eagle')).toBeDefined();
    expect(byText(row(view.container, 'Alpine Eagle')!, 'No response')).toBeDefined();

    await act(async () => {
      finishUndo({ restored: 1 });
      await Promise.resolve();
    });
    await settle();
    expect(view.container.querySelector('.toast')?.textContent).toContain('Reply back in Replies to check.');

    await view.update([job()], suggestion);
    expect(byText(row(view.container, 'Alpine Eagle')!, 'Mark as rejected')).toBeDefined();
  });

  it('reports a failed Undo without leaving the job in the wrong stage', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [acceptedReply], skipped: 0 });
    spies.bulkUndoAcceptedRepliesAction.mockRejectedValue(new Error('offline'));
    const suggestion = { 'job-1': { emailId: 'mail-1', status: 'rejected' as const } };
    const view = await render([job()], suggestion);

    await click(byText(view.container, 'Mark as rejected')!);
    await settle();
    await view.update([job({ status: 'rejected' })], {});
    await click(byText(view.container.querySelector('.toast')!, 'Undo')!);
    await settle();
    expect(view.container.querySelector('.toast')?.textContent)
      .toContain('That didn’t save. Check your connection and try again.');
    expect(row(view.container, 'Alpine Eagle')).toBeUndefined();
  });
});
