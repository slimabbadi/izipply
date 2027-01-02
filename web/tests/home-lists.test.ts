// @vitest-environment jsdom
// The rows on Home: what each one says, what it offers to press, and what a press sends.
import { act, createElement } from 'react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmailKind } from '@/lib/db/schema';
import type { InvitationView } from '@/lib/invitation-view';

const spies = vi.hoisted(() => ({
  loadFoundEvidenceAction: vi.fn(),
  completeActivityAction: vi.fn(),
  reopenActivityAction: vi.fn(),
  addInvitationAction: vi.fn(),
  addActivityAction: vi.fn(),
  markNoResponseAction: vi.fn(),
  reopenNoResponseAction: vi.fn(),
  acceptProposalsAction: vi.fn(),
  dismissProposalsAction: vi.fn(),
  separateReceiptsAction: vi.fn(),
  undoAdditionsAction: vi.fn(),
  markAdditionsSeenAction: vi.fn(),
  bulkAcceptRepliesAction: vi.fn(),
  bulkUndoAcceptedRepliesAction: vi.fn(),
  bulkIgnoreEmailsAction: vi.fn(),
  bulkRestoreIgnoredAction: vi.fn(),
  bulkAddFoundAction: vi.fn(),
  bulkMarkNoResponseAction: vi.fn(),
  bulkUndoNoResponseAction: vi.fn(),
  deleteActivityAction: vi.fn(),
}));

vi.mock('@/lib/actions', () => ({
  loadFoundEvidenceAction: spies.loadFoundEvidenceAction,
  completeActivityAction: spies.completeActivityAction,
  addActivityAction: spies.addActivityAction,
  markNoResponseAction: spies.markNoResponseAction,
  reopenNoResponseAction: spies.reopenNoResponseAction,
  acceptProposalsAction: spies.acceptProposalsAction,
  dismissProposalsAction: spies.dismissProposalsAction,
  separateReceiptsAction: spies.separateReceiptsAction,
  undoAdditionsAction: spies.undoAdditionsAction,
  markAdditionsSeenAction: spies.markAdditionsSeenAction,
  addInvitationAction: spies.addInvitationAction, updateInvitationAction: vi.fn(), removeInvitationAction: vi.fn(), dismissInvitationAction: vi.fn(),
  saveActivityAction: vi.fn(), deleteActivityAction: spies.deleteActivityAction, reopenActivityAction: spies.reopenActivityAction,
}));
vi.mock('@/lib/bulk-actions', () => ({
  bulkAcceptRepliesAction: spies.bulkAcceptRepliesAction,
  bulkUndoAcceptedRepliesAction: spies.bulkUndoAcceptedRepliesAction,
  bulkIgnoreEmailsAction: spies.bulkIgnoreEmailsAction,
  bulkRestoreIgnoredAction: spies.bulkRestoreIgnoredAction,
  bulkAddFoundAction: spies.bulkAddFoundAction,
  bulkMarkNoResponseAction: spies.bulkMarkNoResponseAction,
  bulkUndoNoResponseAction: spies.bulkUndoNoResponseAction,
  bulkUndoAddedFoundAction: vi.fn(), bulkDeleteJobsAction: vi.fn(),
  bulkMoveJobsAction: vi.fn(), bulkReopenNoResponseAction: vi.fn(), bulkRestoreJobsAction: vi.fn(),
  bulkRevertMovesAction: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));

import { FoundApplications } from '@/components/found-applications';
import { InConversation } from '@/components/conversations';
import type { Conversation } from '@/components/conversations';
import { HomeKept, UnlessKept } from '@/components/home-kept';
import { LatestAnswers, SentChart } from '@/components/home-side';
import { nextStep } from '@/lib/next-step';
import { DEFAULT_FOLLOW_UP_TEMPLATES } from '@/lib/templates';
import { McpProposals } from '@/components/mcp-proposals';
import { NoticeProvider } from '@/components/notice';
import { ReplyList } from '@/components/reply-list';
import type { Reply, ReplyJob } from '@/components/reply-list';
import { TodaySchedule } from '@/components/today-schedule';
import { buttonVariants } from '@/components/ui/button';
import { WaitingJobs } from '@/components/waiting-jobs';
import type { WaitingJob } from '@/components/waiting-jobs';
import { buttons, click, mount, settle, type } from './fixtures/dom';

const byText = (scope: ParentNode, text: string) => buttons(scope).find((button) => button.textContent?.trim() === text);
const texts = (scope: ParentNode) => buttons(scope).map((button) => button.textContent?.trim());
const choose = async (select: HTMLSelectElement, value: string) => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
};

beforeEach(() => {
  for (const spy of Object.values(spies)) spy.mockReset();
  document.body.replaceChildren();
});

const reply = (over: Partial<Reply> = {}): Reply => ({
  id: 'mail-1', from: 'Recruiter <jobs@example.com>', subject: 'Your application',
  excerpt: 'Thank you for your application.', phrase: '', kind: 'rejected' as EmailKind, jobId: 'job-1',
  unsure: false, reason: '', contradicts: null, at: 1_000, day: '2026-12-22', when: 'today', company: '', title: '', partial: false, invited: false, invites: [], ...over,
});
const invite = (kind: InvitationView['kind']): InvitationView => ({
  uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 0, kind, title: 'Interview with Acme', who: 'Anna Weber',
  day: '2027-01-07', time: '14:00', when: 'Thu, 7 Jan 2027, 14:00', calendarHref: '/calendar?date=2027-01-07',
} as InvitationView);
const jobs: ReplyJob[] = [
  { id: 'job-1', company: 'Acme', title: 'Engineer', status: 'applied', applied: '2026-12-14' },
  { id: 'job-2', company: 'Nordlicht', title: 'Developer', status: 'offer', applied: '2026-12-01' },
  { id: 'job-3', company: 'Savedco', title: 'Analyst', status: 'saved', applied: null },
];
const page = (emails: Reply[], ...rest: ReactNode[]) => createElement(NoticeProvider, null, createElement(HomeKept, null,
  createElement(ReplyList, { emails, jobs, mailbox: 'owner@example.com' }), ...rest));
const replies = (...emails: Reply[]) => mount(page(emails));
const confirmButton = (scope: ParentNode) => buttons(scope).find((button) => /^Confirm|^Add to job/.test(button.textContent ?? ''))!;
const opener = (scope: ParentNode) => buttons(scope).find((button) => button.getAttribute('aria-label')?.startsWith('Read email'))!;
const openEmail = async (scope: ParentNode) => {
  await click(opener(scope));
  return scope.querySelector<HTMLSelectElement>('select[aria-label^="New status"]')!;
};
const accepted = (emailId = 'mail-1', to = 'rejected') => ({ emailId, jobId: 'job-1', previousJobId: null, moved: { from: 'applied', to } });
const trail = (scope: ParentNode) => scope.querySelector('#replies-list [data-state]');

describe('an answer to confirm', () => {
  const kinds: [EmailKind, string, string][] = [
    ['received', '', 'Add to job'], ['interview', 'interviewing', 'Confirm interview'], ['offer', 'offer', 'Confirm offer'],
    ['rejected', 'rejected', 'Confirm rejection'], ['unsorted', '', 'Add to job'],
  ];
  it.each(kinds)('names what a clear %s email means on its button, and writes nothing by itself', async (kind, status, label) => {
    const view = await replies(reply({ kind }));
    expect(confirmButton(view.container).textContent).toBe(label);
    expect(confirmButton(view.container).classList).toContain('bg-primary');
    expect(view.container.textContent).not.toContain('Probably');
    expect((await openEmail(view.container)).value).toBe(status);
    expect(spies.bulkAcceptRepliesAction).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('draws the days from applied to answered, hollow until it is confirmed', async () => {
    const view = await replies(reply());
    expect(trail(view.container)!.textContent).toBe('Applied14 Dec8 daysRejected22 Dec');
    expect(trail(view.container)!.getAttribute('data-state')).toBe('suggested');
    await view.unmount();
    // A job never marked as sent has no days to count.
    const saved = await replies(reply({ kind: 'received', jobId: 'job-3' }));
    expect(trail(saved.container)!.textContent).toBe('SavedNo dateApplied22 Dec');
    await saved.unmount();
  });

  it('confirms where it stands: filled before the save lands, kept once the server drops it, open again on Undo', async () => {
    let land = (_: unknown) => {};
    spies.bulkAcceptRepliesAction.mockReturnValue(new Promise((resolve) => { land = resolve; }));
    spies.bulkUndoAcceptedRepliesAction.mockResolvedValue({ restored: 1 });
    const view = await replies(reply());
    await click(confirmButton(view.container));
    expect(spies.bulkAcceptRepliesAction).toHaveBeenCalledWith([{ emailId: 'mail-1', jobId: 'job-1', status: 'rejected' }]);
    expect(trail(view.container)!.getAttribute('data-state')).toBe('confirmed');
    expect(view.container.textContent).toContain('Rejection confirmed');
    expect(byText(view.container, 'Undo')).toBeUndefined();

    await act(async () => land({ accepted: [accepted()] }));
    await view.rerender(page([]));
    expect(view.container.textContent).toContain('Moved to Rejected');
    expect(view.container.textContent).toContain('All done. These rows clear on your next visit.');

    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(spies.bulkUndoAcceptedRepliesAction).toHaveBeenCalledWith([accepted()]);
    // Still drawn before the server lists it again, and only once after.
    expect(confirmButton(view.container).textContent).toBe('Confirm rejection');
    await view.rerender(page([reply()]));
    expect(view.container.querySelectorAll('#replies-list > li')).toHaveLength(1);
    // A later refresh can take it away: nothing of this visit holds it any more.
    await view.rerender(page([]));
    expect(view.container.querySelector('#replies-list')).toBeNull();
    await view.unmount();
  });

  it('puts the row back and says so there when the save fails', async () => {
    spies.bulkAcceptRepliesAction.mockRejectedValue(new Error('offline'));
    const view = await replies(reply());
    await click(confirmButton(view.container));
    await settle();
    expect(view.container.querySelector('#replies-list [role="alert"]')!.textContent).toBe('Didn’t save, nothing changed. Try again.');
    expect(confirmButton(view.container).disabled).toBe(false);
    expect(trail(view.container)!.getAttribute('data-state')).toBe('suggested');
    await view.unmount();
  });

  it('drops the row when the reply was handled somewhere else', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [] });
    const view = await replies(reply());
    await click(confirmButton(view.container));
    await view.rerender(page([]));
    await settle();
    expect(view.container.querySelector('#replies-list')).toBeNull();
    expect(view.container.textContent).toContain('already handled');
    await view.unmount();
  });

  it('says nothing about being caught up while an ignored email without a job is still on the page', async () => {
    spies.bulkIgnoreEmailsAction.mockResolvedValue({ ignored: ['mail-1'] });
    const calm = createElement(UnlessKept, { key: 'calm', children: 'You’re all caught up' });
    const view = await mount(page([reply({ jobId: null })]));
    await click(opener(view.container));
    await click(byText(view.container, 'Ignore email')!);
    await settle();
    await view.rerender(page([], calm));
    expect(view.container.textContent).toContain('Email ignored, job unchanged');
    expect(view.container.textContent).not.toContain('You’re all caught up');
    await view.unmount();
  });

  it('gives the keyboard back to the email after Undo', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [accepted()] });
    spies.bulkUndoAcceptedRepliesAction.mockResolvedValue({ restored: 1 });
    const view = await replies(reply());
    await click(confirmButton(view.container));
    await settle();
    byText(view.container, 'Undo')!.focus();
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(document.activeElement).toBe(opener(view.container));
    await view.unmount();
  });

  it('keeps the row confirmed when Undo finds the job changed since', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [accepted()] });
    spies.bulkUndoAcceptedRepliesAction.mockResolvedValue({ restored: 0 });
    const view = await replies(reply());
    await click(confirmButton(view.container));
    await settle();
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(trail(view.container)!.getAttribute('data-state')).toBe('confirmed');
    expect(view.container.textContent).toContain('Nothing moved back: the job changed since.');
    await view.unmount();
  });

  it('goes on with the next answer while one saves, with the keyboard on its email and not its button', async () => {
    const finish: ((value: unknown) => void)[] = [];
    spies.bulkAcceptRepliesAction.mockImplementation(() => new Promise((resolve) => { finish.push(resolve); }));
    const view = await replies(reply({ at: 2_000 }), reply({ id: 'mail-2', jobId: 'job-2' }));
    await click(confirmButton(view.container));
    expect(document.activeElement).toBe(opener(view.container.querySelector('#reply-mail-2')!));
    await click(confirmButton(view.container.querySelector('#reply-mail-2')!));
    expect(spies.bulkAcceptRepliesAction.mock.calls.map(([items]) => items[0].emailId)).toEqual(['mail-1', 'mail-2']);
    expect(document.activeElement?.id).toBe('replies-h');
    await act(async () => finish.forEach((resolve, i) => resolve({ accepted: [accepted(`mail-${i + 1}`)] })));
    await view.unmount();
  });

  it('brings the keyboard back to the button of a reply that did not save', async () => {
    let refuse: (reason: Error) => void = () => undefined;
    spies.bulkAcceptRepliesAction.mockImplementation(() => new Promise((_, reject) => { refuse = reject; }));
    const view = await replies(reply({ at: 2_000 }), reply({ id: 'mail-2', jobId: 'job-2' }));
    confirmButton(view.container).focus();
    await click(confirmButton(view.container));
    await act(async () => refuse(new Error('offline')));
    await settle();
    expect(document.activeElement).toBe(confirmButton(view.container.querySelector('#reply-mail-1')!));
    await view.unmount();
  });

  it('keeps a confirmed job out of the other lists until the next visit, except for an interview date', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [accepted('mail-1', 'interviewing')] });
    const talking = { id: 'job-1', company: 'Acme', title: 'Engineer', status: 'interviewing' as const, applied: '2026-12-14', answered: '2026-12-22', ago: 'today', next: null, step: 'add-date' as const, invite: null };
    const others = (next: Conversation['next']) => [
      createElement(InConversation, { key: 'c', jobs: [stepped({ ...talking, next })] }),
      createElement(LatestAnswers, { key: 'l', answers: [{ ...talking, status: 'rejected' as const }] }),
      createElement(WaitingJobs, { key: 'w', jobs: [waitingJob({ id: 'job-1' })], today: '2026-12-22', remind: '2026-12-29', templates: DEFAULT_FOLLOW_UP_TEMPLATES }),
    ];
    const view = await mount(page([reply({ kind: 'interview' })]));
    await click(confirmButton(view.container));
    await settle();
    await view.rerender(page([], ...others(null)));
    for (const id of ['conversation', 'answers', 'waiting']) expect(view.container.querySelector(`#${id}`), id).toBeNull();
    await view.rerender(page([], ...others({ id: 'a1', kind: 'Interview', text: 'Interview tomorrow, 14:00', notes: '', over: false, now: false })));
    expect(view.container.querySelector('#conversation')).not.toBeNull();
    await view.unmount();
  });

  it('offers the invite’s interview once confirmed, and adds it from the same row', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [accepted('mail-1', 'interviewing')] });
    spies.addInvitationAction.mockResolvedValueOnce({ ok: false, message: 'That invitation changed.' }).mockResolvedValueOnce({ ok: true });
    const view = await replies(reply({ kind: 'interview', invited: true, invites: [invite('add')] }));
    expect(view.container.textContent).toContain('Invite for Thu 7 Jan, 14:00');
    expect(byText(view.container, 'Add to calendar')).toBeUndefined();
    await click(confirmButton(view.container));
    await settle();
    await click(byText(view.container, 'Add to calendar')!);
    await settle();
    expect(view.container.textContent).toContain('That invitation changed.');
    await click(byText(view.container, 'Add to calendar')!);
    await settle();
    expect(spies.addInvitationAction).toHaveBeenLastCalledWith({ uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 0 });
    expect(view.container.textContent).toContain('In your calendar: Thu 7 Jan, 14:00');
    await view.unmount();
  });

  it('never offers the interview of an email confirmed as a rejection', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [accepted()] });
    const view = await replies(reply({ invited: true, invites: [invite('add')] }));
    await click(byText(view.container, 'Rejected')!);
    await settle();
    expect(byText(view.container, 'Add to calendar')).toBeUndefined();
    await view.unmount();
  });

  it('confirms the owner’s correction instead of the suggestion, and can leave the status alone', async () => {
    spies.bulkAcceptRepliesAction.mockRejectedValue(new Error('offline'));
    const view = await replies(reply());
    await choose(await openEmail(view.container), 'interviewing');
    await click(byText(view.container, 'Confirm interview')!);
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenLastCalledWith([{ emailId: 'mail-1', jobId: 'job-1', status: 'interviewing' }]);
    await choose(await openEmail(view.container), '');
    await click(byText(view.container, 'Add to job')!);
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenLastCalledWith([{ emailId: 'mail-1', jobId: 'job-1', status: null }]);
    await view.unmount();
  });

  it('says "probably" and why while the model is unsure, and stops once the owner has chosen', async () => {
    const view = await replies(reply({ unsure: true, reason: 'It never says you are out.' }));
    expect(view.container.textContent).toContain('Probably a rejection.');
    expect(trail(view.container)!.getAttribute('data-state')).toBe('probably');
    expect(confirmButton(view.container).classList).not.toContain('bg-primary');
    const status = await openEmail(view.container);
    expect(view.container.textContent).toContain('Why “probably”: It never says you are out.');
    await choose(status, 'offer');
    expect(view.container.textContent).not.toMatch(/probably/i);
    await view.unmount();
  });

  // The invite counts even when it can no longer be added, so the row depends on the email, not on an offer to add it.
  it.each([
    ['word matching', { unsure: false, invites: [invite('add')] }],
    ['an unsure model', { unsure: true, invites: [invite('add')] }],
    ['word matching, with an invite that has passed', { unsure: false, invites: [] }],
  ])('suggests nothing when %s reads a rejection in an email with an invite, and takes either answer in one press', async (_judge, read) => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [accepted('mail-1', 'interviewing')] });
    const view = await replies(reply({ invited: true, ...read }));
    expect(view.container.textContent).toContain('Reads like a rejection, but has an invite');
    expect(trail(view.container)!.textContent).toContain('Which?');
    expect(confirmButton(view.container)).toBeUndefined();
    const options = view.container.querySelector('[role="group"]')!;
    expect(texts(options)).toEqual(['Rejected', 'Interview']);
    await click(byText(options, 'Interview')!);
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenCalledWith([{ emailId: 'mail-1', jobId: 'job-1', status: 'interviewing' }]);
    await view.unmount();
  });

  it('suggests nothing when word matching disagrees, and quotes the words', async () => {
    const view = await replies(reply({ kind: 'interview', contradicts: { kind: 'rejected', phrase: 'unfortunately' } }));
    expect(view.container.textContent).toContain('“unfortunately” suggests “rejection”');
    expect(confirmButton(view.container)).toBeUndefined();
    expect((await openEmail(view.container)).value).toBe('choose');
    await view.unmount();
  });

  it('offers no change instead of a move back for a receipt that carries an invite', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [] });
    const view = await replies(reply({ kind: 'received', jobId: 'job-2', invited: true }));
    expect(view.container.textContent).toContain('Reads like a receipt, but has an invite');
    const options = view.container.querySelector('[role="group"]')!;
    expect(texts(options)).toEqual(['No change', 'Interview']);
    await click(byText(options, 'No change')!);
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenCalledWith([{ emailId: 'mail-1', jobId: 'job-2', status: null }]);
    await view.unmount();
  });

  it('treats a rejection with a cancelled invite as a rejection', async () => {
    const view = await replies(reply({ invited: false, invites: [invite('remove')] }));
    expect(confirmButton(view.container).textContent).toBe('Confirm rejection');
    await view.unmount();
  });

  it('never suggests moving a job back to Applied because of a receipt, but lets the owner do it', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [] });
    const view = await replies(reply({ kind: 'received', jobId: 'job-2' }));
    const status = await openEmail(view.container);
    expect(status.value).toBe('');
    await choose(status, 'applied');
    await click(confirmButton(view.container));
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenCalledWith([{ emailId: 'mail-1', jobId: 'job-2', status: 'applied' }]);
    await view.unmount();
  });

  it('cannot be confirmed before it has a job', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [] });
    const view = await replies(reply({ jobId: null }));
    expect(confirmButton(view.container).disabled).toBe(true);
    await choose(view.container.querySelector('select')!, 'job-2');
    await click(confirmButton(view.container));
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenCalledWith([{ emailId: 'mail-1', jobId: 'job-2', status: 'rejected' }]);
    await view.unmount();
  });

  it('offers to confirm together from four clear answers, leaving out every doubtful one, with one Undo for all', async () => {
    const ids = ['a', 'b', 'c', 'd'];
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: ids.map((id) => accepted(id)) });
    spies.bulkUndoAcceptedRepliesAction.mockResolvedValue({ restored: 4 });
    const clear = ids.slice(0, 3).map((id) => reply({ id }));
    const doubtful = [reply({ id: 'unsure', unsure: true }), reply({ id: 'split', invited: true }), reply({ id: 'no-job', jobId: null })];
    const three = await replies(...clear, ...doubtful);
    expect(texts(three.container).filter((text) => text?.includes('clear answers'))).toEqual([]);
    await three.unmount();

    const four = await replies(...clear, reply({ id: 'd' }), ...doubtful);
    await click(byText(four.container, 'Confirm 4 clear answers')!);
    await settle();
    expect(spies.bulkAcceptRepliesAction.mock.calls[0]![0].map((item: { emailId: string }) => item.emailId)).toEqual(ids);
    expect(four.container.textContent).toContain('4 answers confirmed.');
    await click(byText(four.container.querySelector('.toast')!, 'Undo')!);
    await settle();
    expect(spies.bulkUndoAcceptedRepliesAction.mock.calls[0]![0]).toHaveLength(4);
    await four.unmount();
  });

  it('opens the whole saved email with its Gmail link, and says when the rest is only there', async () => {
    const view = await replies(reply({ partial: true, excerpt: 'Dear Lena, first sentence. Unfortunately no. Last sentence.', phrase: 'unfortunately' }));
    expect(view.container.textContent).toContain('Unfortunately no.');
    expect(view.container.textContent).not.toContain('Last sentence.');
    await openEmail(view.container);
    expect(view.container.textContent).toContain('Dear Lena, first sentence. Unfortunately no. Last sentence.');
    expect(view.container.textContent).toContain('The rest is in Gmail.');
    expect([...view.container.querySelectorAll('a')].find((a) => a.textContent === 'Open in Gmail')!.href)
      .toBe('https://mail.google.com/mail/?authuser=owner%40example.com#all/mail-1');
    await view.unmount();
  });

  it('ignores one email from inside it and brings it back on Undo', async () => {
    spies.bulkIgnoreEmailsAction.mockResolvedValue({ ignored: ['mail-1'] });
    spies.bulkRestoreIgnoredAction.mockResolvedValue({ restored: 1 });
    const view = await replies(reply());
    await openEmail(view.container);
    await click(byText(view.container, 'Ignore email')!);
    await settle();
    expect(spies.bulkIgnoreEmailsAction).toHaveBeenCalledWith(['mail-1'], 'pending');
    expect(view.container.textContent).toContain('Email ignored, job unchanged');
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(spies.bulkRestoreIgnoredAction).toHaveBeenCalledWith(['mail-1'], 'pending');
    // The email stays closed.
    expect(opener(view.container).getAttribute('aria-expanded')).toBe('false');
    await view.unmount();
  });
});

describe('an application found in the mail', () => {
  const found = {
    key: 'found-1', company: 'Acme', role: 'Engineer', status: 'applied' as const, ids: ['e1'],
    subject: 'Application received', disputed: false, inviteDisagrees: false, last: 'Today',
  };
  const mountFound = (...items: (typeof found)[]) => mount(createElement(FoundApplications, { found: items, mailbox: '' }));

  it('is added or ignored from its row', async () => {
    spies.bulkAddFoundAction.mockResolvedValue({ added: [] });
    spies.bulkIgnoreEmailsAction.mockResolvedValue({ ignored: ['e1'] });
    const view = await mountFound(found);
    await click(byText(view.container, 'Add')!);
    await settle();
    expect(spies.bulkAddFoundAction).toHaveBeenCalledWith([{ ids: ['e1'], company: 'Acme', role: 'Engineer' }]);
    await click(byText(view.container, 'Ignore')!);
    await settle();
    expect(spies.bulkIgnoreEmailsAction).toHaveBeenCalledWith(['e1'], 'found');
    await view.unmount();
  });

  it('puts interviews and offers first, and shows the subject when no role is known', async () => {
    const view = await mountFound(
      { ...found, key: 'a', ids: ['a'], company: 'Acme' }, { ...found, key: 'b', ids: ['b'], company: 'Globex', role: '', subject: 'Your interview', status: 'interviewing' as never },
      { ...found, key: 'c', ids: ['c'], company: 'Hooli' }, { ...found, key: 'd', ids: ['d'], company: 'Initech', status: 'rejected' as never },
      { ...found, key: 'e', ids: ['e'], company: 'Umbrella', status: 'offer' as never },
    );
    const rows = [...view.container.querySelectorAll('li')].map((li) => li.textContent!);
    expect(rows.map((text) => /Acme|Globex|Hooli|Initech|Umbrella/.exec(text)![0])).toEqual(['Globex', 'Umbrella', 'Acme', 'Hooli']);
    expect(rows[0]).toContain('No role found: “Your interview”');
    await view.unmount();
  });

  it('has to be opened first when its emails disagree or no company is known', async () => {
    spies.loadFoundEvidenceAction.mockResolvedValue({ messages: [], deciding: null });
    spies.bulkAddFoundAction.mockResolvedValue({ added: [] });
    for (const item of [{ ...found, disputed: true }, { ...found, company: '' }]) {
      const view = await mountFound(item);
      expect(byText(view.container, 'Add')).toBeUndefined();
      await click(byText(view.container, 'Check')!);
      await settle();
      expect(spies.loadFoundEvidenceAction).toHaveBeenLastCalledWith(['e1']);
      expect(byText(view.container, 'Add')!.disabled).toBe(item.company === '');
      await type(view.container.querySelector('input')!, 'Right GmbH');
      await click(byText(view.container, 'Add')!);
      await settle();
      expect(spies.bulkAddFoundAction).toHaveBeenLastCalledWith([{ ids: ['e1'], company: 'Right GmbH', role: 'Engineer' }]);
      await view.unmount();
    }
  });

  it('says an invite is attached to an email that reads as a rejection, and never labels that email a rejection', async () => {
    spies.loadFoundEvidenceAction.mockResolvedValue({
      messages: [{
        id: 'e1', from: 'jobs@example.com', subject: 'Hello', excerpt: 'The first position has been filled.',
        partial: false, when: 'Today', iso: '2026-12-17T09:00:00Z', kind: 'rejected', wordsKind: 'rejected', phrase: '', invited: true,
      }],
      deciding: null,
    });
    const view = await mountFound({ ...found, disputed: true, inviteDisagrees: true });
    expect(view.container.textContent).toContain('A calendar invite is attached');
    expect(byText(view.container, 'Add')).toBeUndefined();
    await click(byText(view.container, 'Check')!);
    await settle();
    expect(view.container.querySelector('.evidence-item .status')!.textContent).toBe('New email');
    expect(view.container.textContent).toContain('The text reads as rejection, but this email carries a calendar invitation.');
    await view.unmount();
  });

  it('shows an unsorted email behind it with the neutral Saved dot', async () => {
    spies.loadFoundEvidenceAction.mockResolvedValue({
      messages: [{
        id: 'e1', from: 'jobs@example.com', subject: 'Hello', excerpt: 'No clear meaning yet.',
        partial: false, when: 'Today', iso: '2026-12-17T09:00:00Z', kind: 'unsorted', wordsKind: null, phrase: '', invited: false,
      }],
      deciding: null,
    });
    const view = await mountFound(found);
    await click(byText(view.container, 'Read email')!);
    await settle();
    const chip = view.container.querySelector('.evidence-item .status')!;
    expect(chip.className).toContain('s-saved');
    expect(chip.textContent).toBe('New email');
    await view.unmount();
  });
});

describe('an agent suggestion', () => {
  const proposal = {
    id: 'p1', kind: 'edit' as 'edit' | 'delete', jobId: 'job-1', company: 'Acme', title: 'Engineer', reason: 'Title changed',
    tokenName: 'Agent', problem: null as 'changed' | null, when: 'Today', changes: [{ label: 'Notes', before: '', after: 'Call back' }],
  };
  const mountProposals = (...items: (typeof proposal)[]) => mount(createElement(McpProposals, { proposals: items as never, mailbox: 'owner@example.com' }));

  it('shows the whole change, then accepts or dismisses it', async () => {
    spies.acceptProposalsAction.mockResolvedValue([{ ok: true, id: 'p1', kind: 'edit', jobId: 'job-1' }]);
    spies.dismissProposalsAction.mockResolvedValue(['p1']);
    const view = await mountProposals(proposal);
    expect(view.container.querySelector('dd')!.textContent).toBe('empty→Call back');
    await click(byText(view.container, 'Accept')!);
    await settle();
    expect(spies.acceptProposalsAction).toHaveBeenCalledWith(['p1'], {});
    await click(byText(view.container, 'Dismiss')!);
    await settle();
    expect(spies.dismissProposalsAction).toHaveBeenCalledWith(['p1']);
    await view.unmount();
  });

  it('says a role it changes once, and names one agent once', async () => {
    const role = { ...proposal, changes: [{ label: 'Role', before: 'Engineer', after: 'Senior Engineer' }] };
    const count = (text: string | null, word: string) => text!.split(word).length - 1;
    const one = await mountProposals(role, { ...role, id: 'p2' });
    const row = one.container.querySelector('li')!;
    expect(row.textContent).toContain('Engineer→Senior Engineer');
    expect(count(row.textContent, 'Engineer')).toBe(2);
    expect(count(one.container.textContent, 'Agent')).toBe(2);
    expect(one.container.textContent).toContain('From Agent');
    await one.unmount();
    const two = await mountProposals(role, { ...role, id: 'p2', tokenName: 'Laptop', reason: '' });
    expect(two.container.textContent).not.toContain('From');
    expect([...two.container.querySelectorAll('li')].map((li) => li.querySelector('p')!.textContent)).toEqual(['Agent: Title changed', 'Laptop']);
    await two.unmount();
  });

  it('folds to why it no longer applies, and can only be dismissed', async () => {
    const view = await mountProposals({ ...proposal, problem: 'changed' });
    expect(texts(view.container)).toEqual(['Details', 'Dismiss']);
    expect(view.container.textContent).toContain('The job changed after this was suggested');
    expect(view.container.textContent).not.toContain('Call back');
    await click(byText(view.container, 'Details')!);
    expect(view.container.textContent).toContain('Title changed');
    expect(view.container.textContent).toContain('Call back');
    await view.unmount();
  });

  describe('that adds an application', () => {
    const details = [{ label: 'Location', before: null, after: 'Munich' }, { label: 'Link', before: null, after: 'https://jobs.example/1' }];
    const addition = (id: string, over: object = {}) => ({
      ...proposal, id, kind: 'add', jobId: null, company: `New ${id}`, reason: 'Sent and confirmed', status: 'applied', changes: details, when: 'Sent today', ...over,
    }) as unknown as typeof proposal;
    const withNotice = (...items: (typeof proposal)[]) => mount(createElement(NoticeProvider, null, createElement(McpProposals, { proposals: items as never, mailbox: 'owner@example.com' })));

    it('is one line with its details behind a button, and says a shared reason once', async () => {
      const view = await mountProposals(addition('a'), addition('b', { changes: [...details, { label: 'Notes', before: null, after: 'Ask about travel' }] }));
      const [plain, noted] = [...view.container.querySelectorAll('li')];
      expect(view.container.textContent!.split('Sent and confirmed')).toHaveLength(2);
      expect(plain!.textContent).toContain('No receipt yet');
      expect(plain!.textContent).not.toContain('Munich');
      // The agent's own words are read before adding.
      expect(noted!.textContent).toContain('Ask about travel');
      await click(byText(plain!, 'Details')!);
      expect(plain!.textContent).toContain('https://jobs.example/1');
      await view.unmount();
    });

    it('files the receipt it shows, or gives it back its own row', async () => {
      spies.loadFoundEvidenceAction.mockResolvedValue({ messages: [], deciding: null });
      spies.acceptProposalsAction.mockResolvedValue([{ ok: true, id: 'a', kind: 'add', jobId: 'job-1', joined: false }]);
      const view = await withNotice(addition('a', { receipt: { ids: ['m1', 'm2'] } }));
      expect(view.container.querySelector('li')!.textContent).toContain('Receipt');
      await click(byText(view.container, 'Details')!);
      await settle();
      expect(spies.loadFoundEvidenceAction).toHaveBeenCalledWith(['m1', 'm2']);
      await click(byText(view.container, 'Not this application')!);
      await settle();
      expect(spies.separateReceiptsAction).toHaveBeenCalledWith('a', ['m1', 'm2']);
      await click(byText(view.container, 'Add')!);
      await settle();
      expect(spies.acceptProposalsAction).toHaveBeenCalledWith(['a'], { a: ['m1', 'm2'] });
      await view.unmount();
    });

    it('is added with all the others in one press, with Undo', async () => {
      const ids = ['a', 'b', 'c', 'd', 'e'];
      spies.acceptProposalsAction.mockResolvedValue(ids.map((id) => ({ ok: true, id, kind: 'add', jobId: id, joined: false })));
      spies.undoAdditionsAction.mockResolvedValue({ undone: ids.slice(1) });
      const view = await withNotice(...ids.map((id) => addition(id, id === 'a' ? { receipt: { ids: ['m1'] } } : {})));
      await click(byText(view.container, 'Add all 5')!);
      await settle();
      expect(spies.acceptProposalsAction).toHaveBeenCalledWith(ids, { a: ['m1'] });
      expect(document.body.textContent).toContain('5 applications added to the board.');
      await click(byText(document.body, 'Undo')!);
      await settle();
      expect(spies.undoAdditionsAction).toHaveBeenCalledWith(ids, 'pending');
      expect(document.body.textContent).toContain('Took 4 applications off the board again. 1 changed since, so it stays.');
      await view.unmount();
    });

    it('offers no Undo when it completed a job that was already there', async () => {
      spies.acceptProposalsAction.mockResolvedValue([{ ok: true, id: 'a', kind: 'add', jobId: 'job-1', joined: true }]);
      const view = await withNotice(addition('a'));
      await click(byText(view.container, 'Add')!);
      await settle();
      expect(byText(document.body, 'Undo')).toBeUndefined();
      await view.unmount();
    });
  });

  it('that the owner let through is listed until they have seen it, each with Undo', async () => {
    spies.undoAdditionsAction.mockResolvedValue({ undone: ['x'] });
    const item = (id: string) => ({ id, jobId: `job-${id}`, company: `Auto ${id}`, title: 'Engineer', tokenName: 'Agent', when: 'Today', receipt: id === 'x' });
    const view = await mount(createElement(NoticeProvider, null, createElement(McpProposals, { proposals: [], mailbox: '', added: [item('x'), item('y')] })));
    expect(view.container.querySelector('h2')!.textContent).toBe('Added for you 2');
    expect(view.container.querySelector('li')).toBeNull();
    await click(byText(view.container, 'Review')!);
    expect(view.container.querySelector('li a')!.getAttribute('href')).toBe('/jobs/job-x');
    await click(byText(view.container.querySelector('li')!, 'Undo')!);
    await settle();
    expect(spies.undoAdditionsAction).toHaveBeenCalledWith(['x'], 'dismissed');
    await click(byText(view.container, 'Got it')!);
    await settle();
    expect(spies.markAdditionsSeenAction).toHaveBeenCalledWith(['x', 'y']);
    await view.unmount();
  });

  describe('accepting all', () => {
    const edits = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ ...proposal, id, company: `Edit ${id}` }));
    const gone = { ...proposal, id: 'gone', kind: 'delete' as const, company: 'Hooli', changes: [] };
    beforeEach(() => {
      Object.assign(HTMLDialogElement.prototype, {
        showModal(this: HTMLDialogElement) { this.open = true; },
        close(this: HTMLDialogElement) { this.open = false; },
      });
    });

    it('lists every change first, the hidden rows and what goes to Trash included, and changes nothing until confirmed', async () => {
      spies.acceptProposalsAction.mockResolvedValue([
        ...edits.map(({ id }) => ({ ok: true, id, kind: 'edit', jobId: id })), { ok: true, id: 'gone', kind: 'delete', jobId: 'job-9' },
      ]);
      const view = await mountProposals(...edits, gone, { ...proposal, id: 'old', company: 'Stale', problem: 'changed' });
      const dialog = view.container.querySelector('dialog')!;
      await click(byText(view.container, 'Accept all')!);
      expect(dialog.open).toBe(true);
      expect(dialog.querySelector('h2')!.textContent).toBe('Accept all 6 suggestions?');
      expect([...dialog.querySelectorAll('h3')].map((h) => h.textContent)).toEqual(['Move to Trash 1', 'Change 5']);
      expect(dialog.textContent).toContain('Hooli');
      expect(dialog.textContent).toContain('Edit e');
      expect(dialog.textContent).toContain('1 more can’t be accepted and stays on Home.');
      expect(dialog.textContent).not.toContain('Stale');
      await click(byText(dialog, 'Cancel')!);
      expect(dialog.open).toBe(false);
      expect(spies.acceptProposalsAction).not.toHaveBeenCalled();

      await click(byText(view.container, 'Accept all')!);
      await click(byText(dialog, 'Accept 6')!);
      await settle();
      expect(spies.acceptProposalsAction.mock.calls).toEqual([[['a', 'b', 'c', 'd', 'e', 'gone'], {}]]);
      expect(dialog.open).toBe(false);
      await view.unmount();
    });

    it('accepts only what it listed when another suggestion arrives meanwhile', async () => {
      spies.acceptProposalsAction.mockResolvedValue([]);
      const view = await mountProposals(...edits);
      await click(byText(view.container, 'Accept all')!);
      await view.rerender(createElement(McpProposals, { proposals: [...edits.slice(1), { ...edits[0]!, problem: 'changed' }, gone] as never, mailbox: 'owner@example.com' }));
      expect(view.container.querySelector('dialog')!.textContent).not.toContain('more can’t be accepted');
      await click(byText(view.container.querySelector('dialog')!, 'Accept 5')!);
      await settle();
      expect(spies.acceptProposalsAction).toHaveBeenCalledWith(['a', 'b', 'c', 'd', 'e'], {});
      await view.unmount();
    });

    it('opens again after the browser closed it by itself', async () => {
      const view = await mountProposals(...edits);
      const dialog = view.container.querySelector('dialog')!;
      await click(byText(view.container, 'Accept all')!);
      await act(async () => { dialog.close(); dialog.dispatchEvent(new Event('close')); });
      await click(byText(view.container, 'Accept all')!);
      expect(dialog.open).toBe(true);
      await view.unmount();
    });

    it('is offered from four suggestions that can be accepted', async () => {
      const view = await mountProposals(...edits.slice(0, 3), { ...proposal, id: 'old', problem: 'changed' });
      expect(texts(view.container)).not.toContain('Accept all');
      await view.unmount();
    });
  });
});

describe('Due soon', () => {
  const rows = [
    { id: 'a1', jobId: 'job-1', kind: 'Follow-up', company: 'Acme', title: 'Engineer', at: '2026-12-21 ~', when: 'Yesterday', over: true, now: true },
    { id: 'a2', jobId: 'job-2', kind: 'Interview', company: 'Nordlicht', title: 'Developer', at: '2026-12-25 14:30', when: 'Friday, 14:30', over: false, now: false },
  ];
  const schedule = (list = rows) => createElement(NoticeProvider, null, createElement(TodaySchedule, { rows: list }));

  it('offers Done only for what is due, and keeps the finished row with an Undo that reopens it', async () => {
    spies.completeActivityAction.mockResolvedValue(true);
    spies.reopenActivityAction.mockResolvedValue(true);
    const view = await mount(schedule());
    expect(texts(view.container)).toEqual(['Done']);
    await click(byText(view.container, 'Done')!);
    await view.rerender(schedule(rows.slice(1)));
    await settle();
    expect(spies.completeActivityAction).toHaveBeenCalledWith('a1');
    expect(view.container.querySelector('li')!.textContent).toBe('DoneAcmeFollow-upUndo');
    expect(view.container.querySelector('#schedule-h')!.textContent).toBe('Due soon 1');
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(spies.reopenActivityAction).toHaveBeenCalledWith('a1');
    await view.rerender(schedule());
    expect(texts(view.container)).toEqual(['Done']);
    expect(view.container.querySelectorAll('li')).toHaveLength(2);
    await view.unmount();
  });

  it('lets go of a reopened row when the server lists it before Undo has finished', async () => {
    let land = (_: unknown) => {};
    spies.completeActivityAction.mockResolvedValue(true);
    spies.reopenActivityAction.mockReturnValue(new Promise((resolve) => { land = resolve; }));
    const offers = [{ jobId: 'job-1', company: 'Acme', title: 'Engineer', invite: invite('add') }];
    const home = (list: typeof rows) => createElement(NoticeProvider, null, createElement(HomeKept, null, createElement(TodaySchedule, { rows: list, offers })));
    const view = await mount(home(rows));
    await click(byText(view.container, 'Done')!);
    await settle();
    await view.rerender(home(rows.slice(1)));
    expect(view.container.textContent).not.toContain('Not in your calendar yet');
    await click(byText(view.container, 'Undo')!);
    await view.rerender(home(rows));
    await act(async () => land(true));
    await settle();
    expect(view.container.textContent).toContain('Not in your calendar yet');
    await view.rerender(home(rows.slice(1)));
    expect(view.container.textContent).not.toContain('Yesterday');
    await view.unmount();
  });

  it('keeps an interview offer from a confirmed reply, and says what adding it did', async () => {
    spies.addInvitationAction.mockResolvedValue({ ok: true });
    const offers = [{ jobId: 'job-1', company: 'Acme', title: 'Engineer', invite: invite('add') }];
    const view = await mount(createElement(NoticeProvider, null, createElement(TodaySchedule, { rows: [], offers })));
    expect(view.container.textContent).toContain('Not in your calendar yet');
    expect(spies.addInvitationAction).not.toHaveBeenCalled();
    await click(byText(view.container, 'Add to calendar')!);
    await settle();
    expect(spies.addInvitationAction).toHaveBeenCalledWith({ uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 0 });
    expect(view.container.textContent).toContain('Interview added to your calendar.');
    await view.unmount();
  });

  it('keeps the row open and says so when Done did not save', async () => {
    spies.completeActivityAction.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(false);
    const view = await mount(schedule());
    for (const said of ['That didn’t save', 'changed since']) {
      await click(byText(view.container, 'Done')!);
      await settle();
      expect(view.container.textContent).toContain(said);
      expect(view.container.querySelectorAll('li')).toHaveLength(2);
      expect(byText(view.container, 'Done')).toBeDefined();
    }
    await view.unmount();
  });
});

describe('In conversation', () => {
  const job: Conversation = { id: 'job-1', company: 'Acme', title: 'Engineer', status: 'interviewing', applied: '2026-12-14', answered: '2026-12-22', ago: 'yesterday', next: null, step: 'add-date', invite: null };
  const mountJobs = (...list: Conversation[]) => mount(createElement(NoticeProvider, null, createElement(InConversation, { jobs: list.map(stepped) })));

  it('says what comes next and links to where it is done', async () => {
    const next = { id: 'a1', kind: 'Interview', text: 'Interview tomorrow, 14:00', notes: 'Video call', over: false, now: false };
    const view = await mountJobs(job, { ...job, id: 'job-2', next }, { ...job, id: 'job-3', status: 'offer' });
    const said = [...view.container.querySelectorAll('li')].map((row) => [row.querySelector('p')!.textContent, [...row.querySelectorAll('a')].at(-1)!.getAttribute('href')]);
    expect(said).toEqual([
      ['No interview date yet', '/jobs/job-1#schedule'],
      ['Interview tomorrow, 14:00', '/jobs/job-2?tab=prep'],
      ['Offer to decide on', '/jobs/job-3'],
    ]);
    await view.unmount();
  });

  it('opens the job for an offer with a deadline, but prepares for an interview that comes before it', async () => {
    const next = { id: 'a1', kind: 'Deadline', text: 'Offer to decide on by Thu 31 Dec', notes: '', over: false, now: false };
    const view = await mountJobs(
      { ...job, status: 'offer', next },
      { ...job, id: 'job-2', status: 'offer', next: { ...next, kind: 'Interview', text: 'Interview tomorrow, 14:00' } },
      { ...job, id: 'job-3', status: 'offer', next: { ...next, text: 'Offer deadline was yesterday', over: true, now: true } },
    );
    expect([...view.container.querySelectorAll('li')].map((row) => [...row.querySelectorAll('a, button')].slice(1).map((press) => press.textContent))).toEqual([['Open job'], ['Prepare'], ['Open job', 'Done']]);
    await view.unmount();
  });

  it('offers the invite instead of asking for a date the job already has', async () => {
    spies.addInvitationAction.mockResolvedValue({ ok: true, action: 'added' });
    const offered = { uid: 'u1', messageId: 'mail-1', sequence: 0, when: 'Wed, 30 Dec 2026, 14:00' };
    const view = await mountJobs({ ...job, invite: offered });
    expect(view.container.textContent).toContain('Interview Wed, 30 Dec 2026, 14:00');
    expect(view.container.textContent).not.toContain('No interview date yet');
    expect(byText(view.container, 'Dismiss')).toBeDefined();
    await click(byText(view.container, 'Add to calendar')!);
    await settle();
    expect(spies.addInvitationAction).toHaveBeenCalledWith({ uid: 'u1', messageId: 'mail-1', sequence: 0 });
    await view.unmount();
  });

  it('offers no Done for a past interview the invite has taken the line of', async () => {
    const next = { id: 'a1', kind: 'Interview', text: 'Interview was yesterday', notes: '', over: true, now: true };
    const view = await mountJobs({ ...job, next, invite: { uid: 'u1', messageId: 'mail-1', sequence: 0, when: 'Wed, 30 Dec 2026, 14:00' } });
    expect(byText(view.container, 'Add to calendar')).toBeDefined();
    expect(byText(view.container, 'Done')).toBeUndefined();
    await view.unmount();
  });

  it('ticks off an interview that has been, with Undo', async () => {
    spies.completeActivityAction.mockResolvedValue(true);
    spies.reopenActivityAction.mockResolvedValue(true);
    const view = await mountJobs({ ...job, next: { id: 'a1', kind: 'Interview', text: 'Interview was yesterday', notes: '', over: true, now: true } });
    await click(byText(view.container, 'Done')!);
    await settle();
    expect(spies.completeActivityAction).toHaveBeenCalledWith('a1');
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(spies.reopenActivityAction).toHaveBeenCalledWith('a1');
    await view.unmount();
  });
});

/** The row as Home's server draws it: the step follows from the status and the date. */
function stepped(row: Conversation): Conversation {
  const interview = row.next?.kind === 'Interview' ? (row.next.over ? 'past' as const : 'coming' as const) : null;
  return { ...row, step: nextStep({ status: row.status, interview, invite: !!row.invite }) };
}

function waitingJob(over: Partial<WaitingJob> = {}): WaitingJob {
  return { id: 'job-1', company: 'Acme', title: 'Engineer', days: 3, followedUp: false, planned: null, ...over };
}

describe('Waiting to hear', () => {
  const list = [
    waitingJob({ id: 'new', company: 'Zeta', days: 0 }), waitingJob({ id: 'last-fresh', company: 'Alpha', days: 13 }),
    waitingJob({ id: 'first-quiet', company: 'Quiet', days: 14 }), waitingJob({ id: 'last-quiet', company: 'Later', days: 30 }),
    waitingJob({ id: 'first-old', company: 'Older', days: 31 }), waitingJob({ id: 'oldest', company: 'Oldest', days: 80 }),
    waitingJob({ id: 'planned', company: 'Planned', days: 60, planned: 'Follow-up Tue 12 Jan' }),
  ];
  const waiting = (jobs = list) => createElement(NoticeProvider, null, createElement(WaitingJobs, { jobs, today: '2026-12-22', remind: '2026-12-29', templates: DEFAULT_FOLLOW_UP_TEMPLATES }));
  const names = (scope: ParentNode, id: string) => [...scope.querySelectorAll(`#${id} > li`)].map((row) => row.querySelector('a, strong')!.textContent);
  beforeEach(() => {
    // eslint-disable-next-line jobfill/no-direct-storage -- each case starts without a remembered search
    sessionStorage.clear();
    history.replaceState(null, '', '/');
  });

  it('puts fresh applications first, then the ones worth a follow-up, and folds the unlikely ones', async () => {
    const view = await mount(waiting());
    expect(names(view.container, 'fresh-list')).toEqual(['Zeta', 'Alpha']);
    // Something planned keeps an old job in sight.
    expect(names(view.container, 'quiet-list')).toEqual(['Quiet', 'Later', 'Planned']);
    expect(texts(view.container.querySelector('#quiet-list')!)).toEqual(['Follow up', 'Follow up']);
    expect(view.container.querySelector('#unlikely-h')!.textContent).toBe('Probably no answer 2');
    expect(view.container.textContent).toContain('Waiting 31 to 80 days');
    expect(view.container.querySelector('#unlikely-list')).toBeNull();
    await view.unmount();
  });

  it('sorts inside the groups and keeps the choice in the address', async () => {
    const view = await mount(waiting());
    const sort = view.container.querySelector<HTMLSelectElement>('select')!;
    await choose(sort, 'applied-oldest');
    expect(names(view.container, 'fresh-list')).toEqual(['Alpha', 'Zeta']);
    expect(names(view.container, 'quiet-list')).toEqual(['Planned', 'Later', 'Quiet']);
    expect(location.search).toBe('?home-sort=applied-oldest');
    await choose(sort, 'company');
    expect(names(view.container, 'quiet-list')).toEqual(['Later', 'Planned', 'Quiet']);
    await view.unmount();
  });

  it('searches every group, the folded one too, and offers a way out of no match', async () => {
    const view = await mount(waiting());
    const search = view.container.querySelector<HTMLInputElement>('input[type="search"]')!;
    await type(search, 'old');
    expect(names(view.container, 'unlikely-list')).toEqual(['Older', 'Oldest']);
    expect(view.container.querySelector('#fresh-list')).toBeNull();
    await type(search, 'nothing like this');
    expect(view.container.textContent).toContain('No waiting job matches.');
    await click(byText(view.container, 'Clear search')!);
    expect(names(view.container, 'fresh-list')).toEqual(['Zeta', 'Alpha']);
    await view.unmount();
  });

  it('adds a follow-up from the row, and Undo takes back exactly that one', async () => {
    spies.addActivityAction.mockResolvedValueOnce({ message: 'Pick a date.' }).mockResolvedValueOnce({ message: 'Scheduled.', ok: true, activityId: 'a9' });
    spies.deleteActivityAction.mockResolvedValue(true);
    const view = await mount(waiting([waitingJob({ days: 20 })]));
    await click(byText(view.container, 'Follow up')!);
    // The message comes first, filled in, so following up is one Copy away.
    expect(view.container.querySelector('textarea')!.value).toContain('Engineer');
    expect(byText(view.container, 'Copy message')).toBeDefined();
    expect(view.container.querySelector<HTMLInputElement>('input[type="date"]')!.value).toBe('2026-12-29');
    await click(byText(view.container, 'Add follow-up')!);
    await settle();
    expect(view.container.querySelector('[role="alert"]')!.textContent).toBe('Pick a date.');
    await click(byText(view.container, 'Add follow-up')!);
    await settle();
    const [jobId, , form] = spies.addActivityAction.mock.calls[1]!;
    expect([jobId, form.get('kind'), form.get('day')]).toEqual(['job-1', 'follow-up', '2026-12-29']);
    expect(view.container.querySelector('form')).toBeNull();
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(spies.deleteActivityAction).toHaveBeenCalledWith('a9');
    await view.unmount();
  });

  it('opens the next message in the language used last', async () => {
    // eslint-disable-next-line jobfill/no-direct-storage -- the case sets what an earlier message remembered
    localStorage.setItem('jobfill-follow-up-language', 'en');
    const view = await mount(waiting([waitingJob({ days: 20 })]));
    await click(byText(view.container, 'Follow up')!);
    expect(view.container.querySelector('textarea')!.value).toContain('I am following up');
    await click(byText(view.container, 'Deutsch')!);
    // eslint-disable-next-line jobfill/no-direct-storage -- reads back what the pick stored
    expect(localStorage.getItem('jobfill-follow-up-language')).toBe('de');
    // eslint-disable-next-line jobfill/no-direct-storage -- later cases start without it
    localStorage.clear();
    await view.unmount();
  });

  it('closes only the ticked jobs as no response, and Undo sends back what was closed', async () => {
    const changed = [{ id: 'oldest', at: 5 }];
    spies.bulkMarkNoResponseAction.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ changed });
    spies.bulkUndoNoResponseAction.mockResolvedValue({ reverted: 1 });
    const view = await mount(waiting());
    await click(buttons(view.container).find((button) => button.textContent === 'Review')!);
    const boxes = view.container.querySelectorAll<HTMLInputElement>('#unlikely-list input');
    expect([...boxes].map((box) => box.checked)).toEqual([false, false]);
    expect(byText(view.container, 'Close as no response')!.disabled).toBe(true);
    await act(async () => boxes[1]!.click());
    // A save that fails brings the row back, still ticked.
    await click(byText(view.container, 'Close 1 as no response')!);
    await settle();
    expect(view.container.textContent).toContain('That didn’t save');
    await click(byText(view.container, 'Close 1 as no response')!);
    await settle();
    expect(spies.bulkMarkNoResponseAction.mock.calls).toEqual([[['oldest']], [['oldest']]]);
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(spies.bulkUndoNoResponseAction).toHaveBeenCalledWith(changed);
    await view.unmount();
  });

  it('follows Back after a search instead of typing it again', async () => {
    const view = await mount(waiting());
    const search = view.container.querySelector<HTMLInputElement>('input[type="search"]')!;
    const later = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    await type(search, 'old');
    await later();
    expect(location.search).toBe('?home-q=old');
    await act(async () => {
      history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(search.value).toBe('');
    await later();
    expect([search.value, location.search]).toEqual(['', '']);
    await view.unmount();
  });

  it('says what was closed when a later batch fails, with Undo for those and the rest still ticked', async () => {
    const many = Array.from({ length: 501 }, (_, i) => waitingJob({ id: `old-${i}`, days: 40 }));
    const changed = many.slice(0, 500).map(({ id }) => ({ id, at: 5 }));
    spies.bulkMarkNoResponseAction.mockResolvedValueOnce({ changed }).mockRejectedValueOnce(new Error('offline'));
    spies.bulkUndoNoResponseAction.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ reverted: 500 });
    const view = await mount(waiting(many));
    await click(buttons(view.container).find((button) => button.textContent === 'Review')!);
    await click(byText(view.container, 'Tick all 501')!);
    await click(byText(view.container, 'Close 501 as no response')!);
    await settle();
    expect(view.container.textContent).toContain('500 jobs closed as no response. The other 1 didn’t save. Try again.');
    expect(byText(view.container, 'Close 1 as no response')).toBeDefined();
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(view.container.textContent).toContain('500 jobs didn’t reopen. Try again.');
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(spies.bulkUndoNoResponseAction.mock.calls).toEqual([[changed], [changed]]);
    expect(view.container.textContent).toContain('500 jobs are waiting to hear again.');
    await view.unmount();
  });

  it('shows every job before Tick all can close it', async () => {
    const view = await mount(waiting(Array.from({ length: 12 }, (_, i) => waitingJob({ id: `old-${i}`, days: 40 + i }))));
    await click(buttons(view.container).find((button) => button.textContent === 'Review')!);
    expect(view.container.querySelectorAll('#unlikely-list li')).toHaveLength(8);
    await click(byText(view.container, 'Tick all 12')!);
    expect(view.container.querySelectorAll('#unlikely-list input:checked')).toHaveLength(12);
    await view.unmount();
  });
});

it('says the chart of sent applications in words, and leaves it out when nothing was sent', async () => {
  const view = await mount(createElement(SentChart, { days: [{ day: '2026-12-21', count: 1 }, { day: '2026-12-22', count: 3 }] }));
  expect(view.container.querySelector('[role="img"]')!.getAttribute('aria-label')).toBe('Applications sent per day since 21 Dec: 4 in total, most on 22 Dec with 3.');
  await view.rerender(createElement(SentChart, { days: [{ day: '2026-12-22', count: 0 }] }));
  expect(view.container.textContent).toBe('');
  await view.unmount();
});

it('keeps the shared button in the app’s typeface, which a bare <button> does not inherit', () => {
  expect(buttonVariants().split(' ')).toContain('font-sans');
});
