// @vitest-environment jsdom
// The rows on Home: what each one says, what it offers to press, and what a press sends.
import { act, createElement } from 'react';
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
  bulkAcceptRepliesAction: vi.fn(),
  bulkUndoAcceptedRepliesAction: vi.fn(),
  bulkIgnoreEmailsAction: vi.fn(),
  bulkRestoreIgnoredAction: vi.fn(),
  bulkAddFoundAction: vi.fn(),
}));

vi.mock('@/lib/actions', () => ({
  loadFoundEvidenceAction: spies.loadFoundEvidenceAction,
  completeActivityAction: spies.completeActivityAction,
  addActivityAction: spies.addActivityAction,
  markNoResponseAction: spies.markNoResponseAction,
  reopenNoResponseAction: spies.reopenNoResponseAction,
  acceptProposalsAction: spies.acceptProposalsAction,
  dismissProposalsAction: spies.dismissProposalsAction,
  addInvitationAction: spies.addInvitationAction, updateInvitationAction: vi.fn(), removeInvitationAction: vi.fn(), dismissInvitationAction: vi.fn(),
  saveActivityAction: vi.fn(), deleteActivityAction: vi.fn(), reopenActivityAction: spies.reopenActivityAction,
}));
vi.mock('@/lib/bulk-actions', () => ({
  bulkAcceptRepliesAction: spies.bulkAcceptRepliesAction,
  bulkUndoAcceptedRepliesAction: spies.bulkUndoAcceptedRepliesAction,
  bulkIgnoreEmailsAction: spies.bulkIgnoreEmailsAction,
  bulkRestoreIgnoredAction: spies.bulkRestoreIgnoredAction,
  bulkAddFoundAction: spies.bulkAddFoundAction,
  bulkUndoAddedFoundAction: vi.fn(), bulkDeleteJobsAction: vi.fn(), bulkMarkNoResponseAction: vi.fn(),
  bulkMoveJobsAction: vi.fn(), bulkReopenNoResponseAction: vi.fn(), bulkRestoreJobsAction: vi.fn(),
  bulkRevertMovesAction: vi.fn(), bulkUndoNoResponseAction: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));

import { FoundApplications } from '@/components/found-applications';
import { McpProposals } from '@/components/mcp-proposals';
import { NoticeProvider } from '@/components/notice';
import { QuietJobs } from '@/components/quiet-jobs';
import { ReplyList } from '@/components/reply-list';
import type { Reply, ReplyJob } from '@/components/reply-list';
import { TodaySchedule } from '@/components/today-schedule';
import { buttonVariants } from '@/components/ui/button';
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
  unsure: false, reason: '', contradicts: null, when: 'Today', company: '', title: '', partial: false, invited: false, invites: [], ...over,
});
const invite = (kind: InvitationView['kind']): InvitationView => ({
  uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 0, kind, title: 'Interview with Acme', who: 'Anna Weber',
  day: '2027-01-07', time: '14:00', when: 'Thu, 7 Jan 2027, 14:00', calendarHref: '/calendar?date=2027-01-07',
} as InvitationView);
const jobs: ReplyJob[] = [
  { id: 'job-1', company: 'Acme', title: 'Engineer', status: 'applied', noResponse: false },
  { id: 'job-2', company: 'Nordlicht', title: 'Developer', status: 'offer', noResponse: false },
];
const replies = (...emails: Reply[]) => mount(createElement(NoticeProvider, null, createElement(ReplyList, { emails, jobs, mailbox: 'owner@example.com' })));
const status = (scope: ParentNode) => scope.querySelector<HTMLSelectElement>('select[aria-label^="New status"]');
const confirmButton = (scope: ParentNode) => byText(scope, 'Confirm')!;

describe('a reply to check', () => {
  const kinds: [EmailKind, string][] = [['received', ''], ['interview', 'interviewing'], ['offer', 'offer'], ['rejected', 'rejected'], ['unsorted', '']];
  it.each(kinds)('suggests what a clear %s email means for an applied job, and writes nothing by itself', async (kind, expected) => {
    const view = await replies(reply({ kind }));
    expect(status(view.container)!.value).toBe(expected);
    expect(view.container.textContent).not.toContain('probably');
    expect(confirmButton(view.container).classList).toContain('bg-primary');
    expect(spies.bulkAcceptRepliesAction).not.toHaveBeenCalled();
    await view.unmount();
  });

  it('confirms the suggestion, and Undo sends back exactly what was accepted', async () => {
    const accepted = [{ emailId: 'mail-1', jobId: 'job-1', previousJobId: null, moved: { from: 'applied', to: 'rejected' } }];
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted });
    spies.bulkUndoAcceptedRepliesAction.mockResolvedValue({ restored: 1 });
    const view = await replies(reply());
    await click(confirmButton(view.container));
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenCalledWith([{ emailId: 'mail-1', jobId: 'job-1', status: 'rejected' }]);
    expect(view.container.textContent).toContain('Acme is now Rejected.');
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(spies.bulkUndoAcceptedRepliesAction).toHaveBeenCalledWith(accepted);
    await view.unmount();
  });

  it('locks only the reply being saved, so the next one can be confirmed meanwhile', async () => {
    const finish: ((value: { accepted: [] }) => void)[] = [];
    spies.bulkAcceptRepliesAction.mockImplementation(() => new Promise((resolve) => { finish.push(resolve); }));
    const view = await replies(reply(), reply({ id: 'mail-2', jobId: 'job-2' }));
    const [first, second] = buttons(view.container).filter((button) => button.textContent === 'Confirm');
    await click(first!);
    expect(first!.disabled).toBe(true);
    expect(second!.disabled).toBe(false);
    // A second press on the row being saved sends nothing.
    await click(first!);
    await click(second!);
    expect(spies.bulkAcceptRepliesAction.mock.calls.map(([items]) => items[0].emailId)).toEqual(['mail-1', 'mail-2']);
    await act(async () => finish.forEach((resolve) => resolve({ accepted: [] })));
    await settle();
    expect(first!.disabled).toBe(false);
    await view.unmount();
  });

  it('confirms the owner’s correction instead of the suggestion, and can leave the status alone', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [] });
    const view = await replies(reply());
    await choose(status(view.container)!, 'interviewing');
    await click(confirmButton(view.container));
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenLastCalledWith([{ emailId: 'mail-1', jobId: 'job-1', status: 'interviewing' }]);
    await choose(status(view.container)!, '');
    await click(confirmButton(view.container));
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenLastCalledWith([{ emailId: 'mail-1', jobId: 'job-1', status: null }]);
    await view.unmount();
  });

  it('says "probably" and why while the model is unsure, and stops once the owner has chosen', async () => {
    const view = await replies(reply({ unsure: true, reason: 'It never says you are out.' }));
    expect(status(view.container)!.selectedOptions[0]!.textContent).toBe('Rejected, probably');
    expect(view.container.textContent).toContain('Why “probably”: It never says you are out.');
    expect(confirmButton(view.container).classList).not.toContain('bg-primary');
    await choose(status(view.container)!, 'offer');
    expect(view.container.textContent).not.toContain('probably');
    await view.unmount();
  });

  // The invite counts even when it can no longer be added, so the row depends on the email, not on an offer to add it.
  it.each([
    ['word matching', { unsure: false, invites: [invite('add')] }],
    ['an unsure model', { unsure: true, invites: [invite('add')] }],
    ['word matching, with an invite that has passed', { unsure: false, invites: [] }],
  ])('picks no status when %s reads a rejection in an email with an invite, until the owner does', async (_judge, read) => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [] });
    const view = await replies(reply({ invited: true, ...read }));
    expect(view.container.textContent).toContain('It reads like a rejection, but a calendar invite is attached. You choose.');
    expect(status(view.container)).toBeNull();
    const options = view.container.querySelector('[role="group"][aria-label^="New status"]')!;
    expect(texts(options)).toEqual(['Rejected', 'Interviewing']);
    expect(confirmButton(view.container).disabled).toBe(true);
    await click(confirmButton(view.container));
    expect(spies.bulkAcceptRepliesAction).not.toHaveBeenCalled();

    await click(byText(options, 'Interviewing')!);
    expect(confirmButton(view.container).disabled).toBe(false);
    await click(confirmButton(view.container));
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenCalledWith([{ emailId: 'mail-1', jobId: 'job-1', status: 'interviewing' }]);
    await view.unmount();
  });

  it('picks no status when word matching disagrees, and quotes the words', async () => {
    const view = await replies(reply({ kind: 'interview', contradicts: { kind: 'rejected', phrase: 'unfortunately' } }));
    expect(view.container.textContent).toContain('“unfortunately” suggests “rejection”');
    expect(status(view.container)).toBeNull();
    expect(confirmButton(view.container).disabled).toBe(true);
    await view.unmount();
  });

  it('offers no change instead of a move back for a receipt that carries an invite', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [] });
    const view = await replies(reply({ kind: 'received', jobId: 'job-2', invited: true }));
    expect(view.container.textContent).toContain('It reads like a receipt, but a calendar invite is attached. You choose.');
    const options = view.container.querySelector('[role="group"][aria-label^="New status"]')!;
    expect(texts(options)).toEqual(['No change', 'Interviewing']);
    await click(byText(options, 'No change')!);
    await click(confirmButton(view.container));
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenCalledWith([{ emailId: 'mail-1', jobId: 'job-2', status: null }]);
    await view.unmount();
  });

  it('treats a rejection with a cancelled invite as a rejection', async () => {
    const view = await replies(reply({ invited: false, invites: [invite('remove')] }));
    expect(status(view.container)!.value).toBe('rejected');
    await view.unmount();
  });

  it('never suggests moving a job back to Applied because of a receipt, but lets the owner do it', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [] });
    const view = await replies(reply({ kind: 'received', jobId: 'job-2' }));
    expect(status(view.container)!.value).toBe('');
    await choose(status(view.container)!, 'applied');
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

  it('offers to confirm together from four clear replies, leaving out every doubtful one', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({ accepted: [] });
    const clear = ['a', 'b', 'c'].map((id) => reply({ id }));
    const doubtful = [reply({ id: 'unsure', unsure: true }), reply({ id: 'split', invited: true }), reply({ id: 'no-job', jobId: null })];
    const three = await replies(...clear, ...doubtful);
    expect(texts(three.container).filter((text) => text?.includes('clear replies'))).toEqual([]);
    await three.unmount();

    const four = await replies(...clear, reply({ id: 'd' }), ...doubtful);
    await click(byText(four.container, 'Confirm 4 clear replies')!);
    await settle();
    expect(spies.bulkAcceptRepliesAction.mock.calls[0]![0].map((item: { emailId: string }) => item.emailId)).toEqual(['a', 'b', 'c', 'd']);
    await four.unmount();
  });

  it('opens the whole saved email with its Gmail link, and says when the rest is only there', async () => {
    const view = await replies(reply({ partial: true, excerpt: 'Dear Lena, first sentence. Unfortunately no. Last sentence.', phrase: 'unfortunately' }));
    expect(view.container.textContent).toContain('Unfortunately no.');
    expect(view.container.textContent).not.toContain('Last sentence.');
    await click(byText(view.container, 'Read email')!);
    expect(view.container.textContent).toContain('Dear Lena, first sentence. Unfortunately no. Last sentence.');
    expect(view.container.textContent).toContain('The rest is in Gmail.');
    expect([...view.container.querySelectorAll('a')].find((a) => a.textContent === 'Open in Gmail')!.href)
      .toBe('https://mail.google.com/mail/?authuser=owner%40example.com#all/mail-1');
    await view.unmount();
  });

  it('ignores one reply and brings it back on Undo', async () => {
    spies.bulkIgnoreEmailsAction.mockResolvedValue({ ignored: ['mail-1'] });
    spies.bulkRestoreIgnoredAction.mockResolvedValue({ restored: 1 });
    const view = await replies(reply());
    await click(byText(view.container, 'Ignore')!);
    await settle();
    expect(spies.bulkIgnoreEmailsAction).toHaveBeenCalledWith(['mail-1'], 'pending');
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(spies.bulkRestoreIgnoredAction).toHaveBeenCalledWith(['mail-1'], 'pending');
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
  const mountProposals = (...items: (typeof proposal)[]) => mount(createElement(McpProposals, { proposals: items as never }));

  it('shows the whole change, then accepts or dismisses it', async () => {
    spies.acceptProposalsAction.mockResolvedValue([{ ok: true, id: 'p1', kind: 'edit', jobId: 'job-1' }]);
    spies.dismissProposalsAction.mockResolvedValue(['p1']);
    const view = await mountProposals(proposal);
    expect(view.container.querySelector('dd')!.textContent).toBe('Call backwas empty');
    await click(byText(view.container, 'Accept')!);
    await settle();
    expect(spies.acceptProposalsAction).toHaveBeenCalledWith(['p1']);
    await click(byText(view.container, 'Dismiss')!);
    await settle();
    expect(spies.dismissProposalsAction).toHaveBeenCalledWith(['p1']);
    await view.unmount();
  });

  it('can only be dismissed when it no longer applies', async () => {
    const view = await mountProposals({ ...proposal, problem: 'changed' });
    expect(texts(view.container)).toEqual(['Dismiss']);
    await view.unmount();
  });

  it('never deletes a job as part of accepting several', async () => {
    spies.acceptProposalsAction.mockResolvedValue([]);
    const edits = ['a', 'b', 'c', 'd'].map((id) => ({ ...proposal, id }));
    const view = await mountProposals(...edits, { ...proposal, id: 'gone', kind: 'delete' });
    await click(byText(view.container, 'Accept 4 suggestions')!);
    await settle();
    expect(spies.acceptProposalsAction).toHaveBeenCalledWith(['a', 'b', 'c', 'd']);
    await view.unmount();
  });
});

describe('Coming up', () => {
  const rows = [
    { id: 'a1', jobId: 'job-1', kind: 'Follow-up', company: 'Acme', title: 'Engineer', when: 'Yesterday', over: true, now: true },
    { id: 'a2', jobId: 'job-2', kind: 'Interview', company: 'Nordlicht', title: 'Developer', when: 'Friday, 14:30', over: false, now: false },
  ];

  it('offers Done only for what is due, and drops the finished row', async () => {
    spies.completeActivityAction.mockResolvedValue(true);
    const view = await mount(createElement(TodaySchedule, { rows }));
    expect(texts(view.container)).toEqual(['Done']);
    await click(byText(view.container, 'Done')!);
    await settle();
    expect(spies.completeActivityAction).toHaveBeenCalledWith('a1');
    expect(view.container.querySelectorAll('li')).toHaveLength(1);
    expect(view.container.textContent).not.toContain('Acme');
    await view.unmount();
  });

  it('offers Undo after Done, which reopens the item and brings its row back', async () => {
    spies.completeActivityAction.mockResolvedValue(true);
    spies.reopenActivityAction.mockResolvedValue(true);
    const view = await mount(createElement(NoticeProvider, null, createElement(TodaySchedule, { rows })));
    await click(byText(view.container, 'Done')!);
    await settle();
    await click(byText(view.container, 'Undo')!);
    await settle();
    expect(spies.reopenActivityAction).toHaveBeenCalledWith('a1');
    expect(view.container.querySelectorAll('li')).toHaveLength(2);
    expect(view.container.textContent).toContain('Follow-up for Acme is open again.');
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

  it('gives the keyboard focus to the row that took the finished one’s place, not to its button', async () => {
    spies.completeActivityAction.mockResolvedValue(true);
    const view = await mount(createElement(TodaySchedule, { rows }));
    const done = byText(view.container, 'Done')!;
    done.focus();
    await click(done);
    // Browsers drop focus from a disabled button; jsdom leaves it there.
    done.blur();
    await settle();
    await settle();
    expect(document.activeElement?.tagName).toBe('LI');
    expect(document.activeElement?.textContent).toContain('Nordlicht');
    await view.unmount();
  });

  it('leaves the focus where the owner moved it while the row was being saved', async () => {
    let finish = (_done: boolean) => {};
    spies.completeActivityAction.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
    const elsewhere = document.createElement('input');
    document.body.append(elsewhere);
    const view = await mount(createElement(TodaySchedule, { rows }));
    await click(byText(view.container, 'Done')!);
    elsewhere.focus();
    finish(true);
    await settle();
    await settle();
    expect(document.activeElement).toBe(elsewhere);
    await view.unmount();
  });

  it('keeps the row and says so when Done did not save', async () => {
    spies.completeActivityAction.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(false);
    const view = await mount(createElement(NoticeProvider, null, createElement(TodaySchedule, { rows })));
    for (const said of ['That didn’t save', 'changed since']) {
      await click(byText(view.container, 'Done')!);
      await settle();
      expect(view.container.textContent).toContain(said);
      expect(view.container.querySelectorAll('li')).toHaveLength(2);
    }
    await view.unmount();
  });
});

it('closes a quiet application as no response, and brings it back when that fails', async () => {
  const quiet = [{ id: 'job-1', company: 'Acme', title: 'Engineer', days: 25, followedUp: false }];
  spies.markNoResponseAction.mockRejectedValue(new Error('offline'));
  const view = await mount(createElement(NoticeProvider, null, createElement(QuietJobs, { jobs: quiet, today: '2026-12-22' })));
  await click(byText(view.container, 'No response')!);
  await settle();
  expect(spies.markNoResponseAction).toHaveBeenCalledWith('job-1');
  expect(view.container.textContent).toContain('That didn’t save');
  expect(view.container.textContent).toContain('25 days');
  await view.unmount();
});

it('keeps the shared button in the app’s typeface, which a bare <button> does not inherit', () => {
  expect(buttonVariants().split(' ')).toContain('font-sans');
});
