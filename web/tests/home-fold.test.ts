/* eslint-disable jobfill/no-direct-storage -- the test clears this browser's storage between mounts */
// @vitest-environment jsdom
import { act, createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const spies = vi.hoisted(() => ({
  acceptEmailAction: vi.fn(),
  ignoreEmailAction: vi.fn(),
  markNoResponseAction: vi.fn(),
  reopenNoResponseAction: vi.fn(),
  addActivityAction: vi.fn(),
  saveActivityAction: vi.fn(),
  completeActivityAction: vi.fn(),
  deleteActivityAction: vi.fn(),
  reopenActivityAction: vi.fn(),
  loadFoundEvidenceAction: vi.fn(),
  addFoundAction: vi.fn(),
  acceptProposalsAction: vi.fn(),
  dismissProposalsAction: vi.fn(),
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
  ignoreEmailAction: spies.ignoreEmailAction,
  markNoResponseAction: spies.markNoResponseAction,
  reopenNoResponseAction: spies.reopenNoResponseAction,
  addActivityAction: spies.addActivityAction,
  saveActivityAction: spies.saveActivityAction,
  completeActivityAction: spies.completeActivityAction,
  deleteActivityAction: spies.deleteActivityAction,
  reopenActivityAction: spies.reopenActivityAction,
  loadFoundEvidenceAction: spies.loadFoundEvidenceAction,
  addFoundAction: spies.addFoundAction,
  acceptProposalsAction: spies.acceptProposalsAction,
  dismissProposalsAction: spies.dismissProposalsAction,
  addInvitationAction: spies.addInvitationAction,
  updateInvitationAction: spies.updateInvitationAction,
  removeInvitationAction: spies.removeInvitationAction,
  dismissInvitationAction: spies.dismissInvitationAction,
  setStatusAction: vi.fn(),
  undoStatusAction: vi.fn(),
  deleteJobAction: vi.fn(),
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

vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));

import { Fold, FoldAll } from '@/components/bulk';
import { ReplyList } from '@/components/reply-list';
import { FoundApplications } from '@/components/found-applications';
import { McpProposals } from '@/components/mcp-proposals';
import { TodaySchedule } from '@/components/today-schedule';
import { TodayJobs } from '@/components/today-jobs';
import { useDisclosure, type FoldState } from '@/lib/use-disclosure';
import { readStorage, writeStorage } from '@shared/safe-storage';
import { buttons, click, mount, settle } from './fixtures/dom';

const KEY = 'jobfill:fold:today';
const stored = (key = KEY) => JSON.parse(readStorage('local', key) ?? '{}') as Record<string, unknown>;
const byText = (scope: ParentNode, text: string) => buttons(scope).find((button) => button.textContent?.trim() === text);
const section = (container: ParentNode, id: string) => container.querySelector<HTMLElement>(`#${id}`)!;
const compactControl = (container: ParentNode, title: string, state: string) =>
  container.querySelector<HTMLButtonElement>(`[aria-label="${title} view"] button:nth-child(${state === 'open' ? 1 : state === 'compact' ? 2 : 3})`)!;
const switchTo = async (container: ParentNode, title: string, state: 'open' | 'compact' | 'collapsed') =>
  click(compactControl(container, title, state));

class StubObserver {
  observe() {}
  disconnect() {}
}
const fonts = new EventTarget();

beforeEach(() => {
  for (const spy of Object.values(spies)) spy.mockReset();
  localStorage.clear();
  window.history.replaceState(null, '', '/');
  document.body.replaceChildren();
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
  vi.stubGlobal('ResizeObserver', StubObserver);
});

function Probe({ id, fallback }: { id?: string; fallback?: FoldState }) {
  const disclosure = useDisclosure('probe');
  const target = id ?? 'a';
  const button = (label: string, onClick: () => void) =>
    createElement('button', { type: 'button', onClick }, label);
  return createElement('div', null,
    createElement('output', { 'data-testid': 'state' }, disclosure.stateOf(target, fallback)),
    createElement('output', { 'data-testid': 'open' }, String(disclosure.isOpen(target, false))),
    createElement('output', { 'data-testid': 'b' }, disclosure.stateOf('b')),
    button('set compact', () => disclosure.setState(target, 'compact')),
    button('set collapsed', () => disclosure.setState(target, 'collapsed')),
    button('both compact', () => disclosure.setManyStates(['a', 'b'], 'compact')),
    button('legacy close', () => disclosure.setOpen(target, false)),
    button('legacy open both', () => disclosure.setMany(['a', 'b'], true)),
  );
}
const stateOf = (container: ParentNode, id: 'state' | 'open' | 'b') =>
  container.querySelector(`[data-testid="${id}"]`)!.textContent;

describe('useDisclosure three states', () => {
  it('saves open, compact and collapsed, and bulk states together', async () => {
    const view = await mount(createElement(Probe));
    expect(stateOf(view.container, 'state')).toBe('open');
    await click(byText(view.container, 'set compact')!);
    expect(stateOf(view.container, 'state')).toBe('compact');
    expect(stateOf(view.container, 'open')).toBe('false');
    const probeKey = 'jobfill:fold:probe';
    expect(stored(probeKey)).toEqual({ a: 'compact' });

    await click(byText(view.container, 'set collapsed')!);
    expect(stateOf(view.container, 'state')).toBe('collapsed');
    expect(stored(probeKey)).toEqual({ a: 'collapsed' });

    await click(byText(view.container, 'both compact')!);
    expect(stored(probeKey)).toEqual({ a: 'compact', b: 'compact' });
    expect(stateOf(view.container, 'b')).toBe('compact');

    await click(byText(view.container, 'legacy close')!);
    expect(stateOf(view.container, 'state')).toBe('collapsed');
    expect(stored(probeKey).a).toBe('collapsed');
    await click(byText(view.container, 'legacy open both')!);
    expect(stored(probeKey)).toEqual({ a: 'open', b: 'open' });
    expect(stateOf(view.container, 'open')).toBe('true');
    await view.unmount();
  });

  it('reads older boolean entries and falls back for corrupt or unknown ones', async () => {
    writeStorage('local', 'jobfill:fold:probe', JSON.stringify({ a: true, b: false }));
    const legacy = await mount(createElement(Probe));
    expect(stateOf(legacy.container, 'state')).toBe('open');
    expect(stateOf(legacy.container, 'open')).toBe('true');
    expect(stateOf(legacy.container, 'b')).toBe('collapsed');
    await legacy.unmount();

    writeStorage('local', 'jobfill:fold:probe', JSON.stringify({ a: 'compact', b: true, bad: 'nope', nil: null, n: 3, list: [] }));
    const mixed = await mount(createElement(Probe, { id: 'bad', fallback: 'compact' }));
    expect(stateOf(mixed.container, 'state')).toBe('compact');
    expect(stateOf(mixed.container, 'b')).toBe('open');
    await mixed.unmount();

    for (const raw of ['{not json', '"string"', 'null', '[]']) {
      writeStorage('local', 'jobfill:fold:probe', raw);
      const corrupt = await mount(createElement(Probe, { fallback: 'collapsed' }));
      expect(stateOf(corrupt.container, 'state')).toBe('collapsed');
      expect(stateOf(corrupt.container, 'open')).toBe('false');
      await corrupt.unmount();
    }

    writeStorage('local', 'jobfill:fold:probe', '{"a":"compact"}');
    const repaired = await mount(createElement(Probe, { id: 'missing' }));
    await click(byText(repaired.container, 'set compact')!);
    expect(stored('jobfill:fold:probe').missing).toBe('compact');
    await repaired.unmount();
  });
});

describe('Fold three states and FoldAll', () => {
  const fold = (overrides: Record<string, unknown> = {}) => createElement(Fold, {
    scope: 'today', id: 'replies', title: 'Replies', count: 2,
    compact: createElement('p', null, 'Compact summary'),
    children: createElement('p', null, 'Full body'),
    ...overrides,
  });

  it('switches open, compact and collapsed, remembers the choice, and toggles open and compact from the heading', async () => {
    const view = await mount(fold());
    const sectionEl = section(view.container, 'replies');
    expect(sectionEl.getAttribute('data-state')).toBe('open');
    expect(view.container.querySelector('.fold-compact')!.hasAttribute('hidden')).toBe(true);
    expect(view.container.querySelector('.fold-full')!.hasAttribute('hidden')).toBe(false);
    expect(view.container.querySelector('.fold')!.getAttribute('aria-expanded')).toBe('true');
    expect(compactControl(view.container, 'Replies', 'open').getAttribute('aria-pressed')).toBe('true');

    const heading = view.container.querySelector<HTMLButtonElement>('.fold')!;
    await click(heading);
    expect(sectionEl.getAttribute('data-state')).toBe('compact');
    expect(view.container.querySelector('.fold-compact')!.hasAttribute('hidden')).toBe(false);
    expect(view.container.querySelector('.fold-full')!.hasAttribute('hidden')).toBe(true);
    expect(heading.getAttribute('aria-expanded')).toBe('true');
    expect(stored()).toEqual({ replies: 'compact' });

    await click(heading);
    expect(sectionEl.getAttribute('data-state')).toBe('open');

    await switchTo(view.container, 'Replies', 'collapsed');
    expect(sectionEl.getAttribute('data-state')).toBe('collapsed');
    expect(document.querySelector('#replies-body')!.hasAttribute('hidden')).toBe(true);
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    expect(stored()).toEqual({ replies: 'collapsed' });

    await click(heading);
    expect(sectionEl.getAttribute('data-state')).toBe('open');
    await view.unmount();

    writeStorage('local', KEY, JSON.stringify({ replies: 'compact' }));
    const reopened = await mount(fold());
    expect(section(reopened.container, 'replies').getAttribute('data-state')).toBe('compact');
    expect(reopened.container.querySelector('.fold-compact')!.hasAttribute('hidden')).toBe(false);
    await switchTo(reopened.container, 'Replies', 'collapsed');
    await reopened.unmount();

    const folded = await mount(fold());
    expect(section(folded.container, 'replies').getAttribute('data-state')).toBe('collapsed');
    expect(folded.container.querySelector('#replies-body')!.hasAttribute('hidden')).toBe(true);
    await folded.unmount();
  });

  it('opens a compact or collapsed section fully when its hash is followed', async () => {
    writeStorage('local', KEY, JSON.stringify({ replies: 'compact' }));
    window.history.replaceState(null, '', '/#replies');
    const direct = await mount(fold());
    expect(section(direct.container, 'replies').getAttribute('data-state')).toBe('open');
    expect(direct.container.querySelector('.fold-full')!.hasAttribute('hidden')).toBe(false);
    expect(stored()).toEqual({ replies: 'open' });
    await direct.unmount();

    window.history.replaceState(null, '', '/');
    writeStorage('local', KEY, JSON.stringify({ replies: 'collapsed' }));
    const live = await mount(fold());
    expect(section(live.container, 'replies').getAttribute('data-state')).toBe('collapsed');
    await act(async () => {
      window.history.replaceState(null, '', '/#replies');
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(section(live.container, 'replies').getAttribute('data-state')).toBe('open');
    expect(stored()).toEqual({ replies: 'open' });
    await live.unmount();
  });

  it('keeps the two-state fold when no compact view is given', async () => {
    const view = await mount(fold({ compact: undefined }));
    expect(view.container.querySelector('[aria-label="Replies view"]')).toBeNull();
    expect(buttons(view.container).map((button) => button.textContent?.trim())).toEqual(['Replies 2']);
    const heading = view.container.querySelector<HTMLButtonElement>('.fold')!;
    expect(section(view.container, 'replies').getAttribute('data-state')).toBe('open');
    await click(heading);
    expect(section(view.container, 'replies').getAttribute('data-state')).toBe('collapsed');
    expect(stored()).toEqual({ replies: 'collapsed' });
    await click(heading);
    expect(section(view.container, 'replies').getAttribute('data-state')).toBe('open');
    await view.unmount();

    writeStorage('local', KEY, JSON.stringify({ replies: false }));
    const legacy = await mount(fold({ compact: undefined }));
    expect(section(legacy.container, 'replies').getAttribute('data-state')).toBe('collapsed');
    expect(legacy.container.querySelector('#replies-body')!.hasAttribute('hidden')).toBe(true);
    await legacy.unmount();

    writeStorage('local', KEY, JSON.stringify({ replies: 'compact' }));
    const compactOnly = await mount(fold({ compact: undefined }));
    expect(section(compactOnly.container, 'replies').getAttribute('data-state')).toBe('open');
    expect(compactOnly.container.querySelector('#replies-body')!.hasAttribute('hidden')).toBe(false);
    await compactOnly.unmount();
  });

  it('switches every section together and reads the shared state on FoldAll', async () => {
    const view = await mount(createElement('div', null,
      createElement(FoldAll, { scope: 'today', ids: ['a', 'b'] }),
      createElement(Fold, { scope: 'today', id: 'a', title: 'Alpha', count: 1, compact: createElement('p', null, 'A compact'), children: createElement('p', null, 'A full') }),
      createElement(Fold, { scope: 'today', id: 'b', title: 'Beta', count: 1, compact: createElement('p', null, 'B compact'), children: createElement('p', null, 'B full') }),
    ));
    const all = view.container.querySelector('[aria-label="All sections"]')!;
    expect(byText(all, 'Open')!.getAttribute('aria-pressed')).toBe('true');

    await click(byText(all, 'Compact')!);
    expect(section(view.container, 'a').getAttribute('data-state')).toBe('compact');
    expect(section(view.container, 'b').getAttribute('data-state')).toBe('compact');
    expect(stored()).toEqual({ a: 'compact', b: 'compact' });
    expect(byText(all, 'Compact')!.getAttribute('aria-pressed')).toBe('true');

    await switchTo(view.container, 'Alpha', 'open');
    expect(byText(all, 'Open')!.getAttribute('aria-pressed')).toBe('false');
    expect(byText(all, 'Compact')!.getAttribute('aria-pressed')).toBe('false');

    await click(byText(all, 'Collapsed')!);
    expect(section(view.container, 'a').getAttribute('data-state')).toBe('collapsed');
    expect(section(view.container, 'b').getAttribute('data-state')).toBe('collapsed');
    expect(view.container.querySelector('#a-body')!.hasAttribute('hidden')).toBe(true);
    expect(stored()).toEqual({ a: 'collapsed', b: 'collapsed' });

    await click(byText(all, 'Open')!);
    expect(section(view.container, 'a').getAttribute('data-state')).toBe('open');
    expect(section(view.container, 'b').getAttribute('data-state')).toBe('open');
    expect(stored()).toEqual({ a: 'open', b: 'open' });
    await view.unmount();
  });
});

const mail = {
  id: 'mail-1',
  from: 'Recruiter <jobs@example.com>',
  subject: 'Your application',
  excerpt: 'Thank you for your application.',
  kind: 'received' as const,
  invited: false,
  jobId: 'job-1' as string | null,
  unsure: false,
  reason: '',
  contradicts: null as { kind: 'rejected'; phrase: string } | null,
  when: 'Today',
  company: '',
  title: '',
  receivedAt: 0,
  partial: false,
  invites: [],
};
const listJobs = [{
  id: 'job-1', label: 'Acme, Engineer', status: 'applied' as const,
  company: 'Acme', title: 'Engineer', location: '', notes: '',
  basics: { company: 'Acme', title: 'Engineer', status: 'applied' as const, applied: null, reply: null },
}];

describe('ReplyList compact view', () => {
  const mountReplies = (overrides: Partial<typeof mail> = {}) => mount(createElement(ReplyList, {
    emails: [{ ...mail, ...overrides }],
    jobs: listJobs,
    timeZone: 'UTC',
    mailbox: '',
  }));

  it('shows the suggested status, name and direct actions without the email chrome', async () => {
    spies.bulkAcceptRepliesAction.mockResolvedValue({
      accepted: [{ emailId: 'mail-1', jobId: 'job-1', previousJobId: null, moved: null }],
    });
    spies.bulkIgnoreEmailsAction.mockResolvedValue({ ignored: ['mail-1'] });
    const view = await mountReplies();
    await switchTo(view.container, 'Replies to check', 'compact');
    const compact = view.container.querySelector('.fold-compact')!;
    expect(compact.hasAttribute('hidden')).toBe(false);
    expect(compact.querySelector('.list-tools')).toBeNull();
    expect(compact.querySelector('blockquote')).toBeNull();
    expect(compact.querySelector('.reply')).toBeNull();
    expect(compact.querySelector('.status')!.className).toContain('s-applied');
    expect(compact.querySelector('.status')!.textContent).toBe('Applied');
    expect(compact.querySelector('.compact-name')!.textContent).toBe('Acme, Engineer');
    expect(compact.textContent).not.toContain('Recruiter');
    expect(compact.textContent).not.toContain('Thank you for your application.');

    await click(byText(compact, 'Accept')!);
    await settle();
    expect(spies.bulkAcceptRepliesAction).toHaveBeenCalledWith([
      { emailId: 'mail-1', jobId: 'job-1', status: 'applied' },
    ]);
    expect(spies.acceptEmailAction).not.toHaveBeenCalled();

    await click(byText(compact, 'Ignore')!);
    await settle();
    expect(spies.bulkIgnoreEmailsAction).toHaveBeenCalledWith(['mail-1'], 'pending');
    await view.unmount();
  });

  it('never accepts a disputed or unmatched reply blindly and reviews it in the full view', async () => {
    const disputed = await mountReplies({ contradicts: { kind: 'rejected', phrase: 'not moving forward' } });
    await switchTo(disputed.container, 'Replies to check', 'compact');
    let compact = disputed.container.querySelector('.fold-compact')!;
    expect(compact.querySelector('li')!.hasAttribute('data-flagged')).toBe(true);
    expect(byText(compact, 'Accept')).toBeUndefined();
    expect(byText(compact, 'Review')).toBeDefined();
    await click(byText(compact, 'Review')!);
    expect(section(disputed.container, 'replies').getAttribute('data-state')).toBe('open');
    expect(disputed.container.querySelector('.fold-full')!.textContent).toContain('Word matching reads this as rejection');
    expect(spies.bulkAcceptRepliesAction).not.toHaveBeenCalled();
    await disputed.unmount();

    const unmatched = await mountReplies({ jobId: null, company: 'Nordlicht', title: 'Developer' });
    await switchTo(unmatched.container, 'Replies to check', 'compact');
    compact = unmatched.container.querySelector('.fold-compact')!;
    expect(byText(compact, 'Accept')).toBeUndefined();
    expect(compact.querySelector('.compact-name')!.textContent).toBe('Nordlicht, Developer');
    expect(spies.bulkAcceptRepliesAction).not.toHaveBeenCalled();
    await click(byText(compact, 'Review')!);
    expect(section(unmatched.container, 'replies').getAttribute('data-state')).toBe('open');
    await unmatched.unmount();

    const unnamed = await mountReplies({ jobId: null, company: '', title: '' });
    await switchTo(unnamed.container, 'Replies to check', 'compact');
    compact = unnamed.container.querySelector('.fold-compact')!;
    expect(compact.querySelector('.compact-name')!.textContent).toBe('Your application');
    expect(compact.querySelector('.status')!.className).toContain('s-applied');
    expect(spies.bulkAcceptRepliesAction).not.toHaveBeenCalled();
    await unnamed.unmount();
  });
});

describe('FoundApplications compact view', () => {
  const found = [{
    key: 'found-1', company: 'Acme', role: 'Engineer', status: 'applied' as const, ids: ['e1'],
    subject: 'Application received', text: [], receivedAt: 0, disputed: false, inviteDisagrees: false, last: 'Today',
  }];

  it('adds or ignores directly and stays out of the full form', async () => {
    spies.bulkAddFoundAction.mockResolvedValue({ added: [{ ids: ['e1'], jobId: 'job-1', created: true }] });
    spies.bulkIgnoreEmailsAction.mockResolvedValue({ ignored: ['e1'] });
    const view = await mount(createElement(FoundApplications, { found, timeZone: 'UTC', mailbox: '' }));
    await switchTo(view.container, 'Found in your email', 'compact');
    const compact = view.container.querySelector('.fold-compact')!;
    expect(compact.querySelector('form')).toBeNull();
    expect(compact.querySelector('.evidence')).toBeNull();
    expect(compact.querySelector('.status')!.textContent).toBe('Applied');
    expect(compact.querySelector('.compact-name')!.textContent).toBe('Acme, Engineer');

    await click(byText(compact, 'Add')!);
    await settle();
    expect(spies.bulkAddFoundAction).toHaveBeenCalledWith([{ ids: ['e1'], company: 'Acme', role: 'Engineer' }]);
    expect(spies.addFoundAction).not.toHaveBeenCalled();

    await click(byText(compact, 'Ignore')!);
    await settle();
    expect(spies.bulkIgnoreEmailsAction).toHaveBeenCalledWith(['e1'], 'found');
    await view.unmount();
  });

  it('asks for review instead of adding a disputed or unnamed application', async () => {
    for (const item of [
      { ...found[0]!, disputed: true },
      { ...found[0]!, key: 'found-2', company: '' },
    ]) {
      const view = await mount(createElement(FoundApplications, { found: [item], timeZone: 'UTC', mailbox: '' }));
      await switchTo(view.container, 'Found in your email', 'compact');
      const compact = view.container.querySelector('.fold-compact')!;
      expect(byText(compact, 'Add')).toBeUndefined();
      await click(byText(compact, 'Review')!);
      expect(section(view.container, 'found').getAttribute('data-state')).toBe('open');
      expect(spies.bulkAddFoundAction).not.toHaveBeenCalled();
      await view.unmount();
    }
  });
});

describe('McpProposals compact view', () => {
  const proposal = {
    id: 'p1', kind: 'edit' as const, jobId: 'job-1', company: 'Acme', title: 'Engineer',
    reason: 'Title changed', tokenName: 'Agent', status: 'applied' as const, appliedAt: null,
    problem: null, when: 'Today',
    changes: [{ label: 'Role', before: 'Dev', after: 'Engineer' }],
    basics: { company: 'Acme', title: 'Engineer', status: 'applied' as const, applied: null, reply: null },
  };

  it('accepts and dismisses directly from a summary row', async () => {
    spies.acceptProposalsAction.mockResolvedValue([{ ok: true, id: 'p1', kind: 'edit', jobId: 'job-1' }]);
    spies.dismissProposalsAction.mockResolvedValue(['p1']);
    const view = await mount(createElement(McpProposals, { proposals: [proposal] }));
    await switchTo(view.container, 'Agent suggestions', 'compact');
    const compact = view.container.querySelector('.fold-compact')!;
    expect(compact.querySelector('.compact-name')!.textContent).toBe('Edit: Acme, Engineer');

    await click(byText(compact, 'Accept')!);
    await settle();
    expect(spies.acceptProposalsAction).toHaveBeenCalledWith(['p1']);
    await click(byText(compact, 'Dismiss')!);
    await settle();
    expect(spies.dismissProposalsAction).toHaveBeenCalledWith(['p1']);
    await view.unmount();
  });

  it('disables accept for a proposal that cannot be applied', async () => {
    const view = await mount(createElement(McpProposals, { proposals: [{ ...proposal, problem: 'changed' as const }] }));
    await switchTo(view.container, 'Agent suggestions', 'compact');
    const accept = byText(view.container.querySelector('.fold-compact')!, 'Accept')!;
    expect(accept.disabled).toBe(true);
    await click(accept);
    await settle();
    expect(spies.acceptProposalsAction).not.toHaveBeenCalled();
    await view.unmount();
  });
});

describe('TodaySchedule compact view', () => {
  const rows = [
    { id: 'a1', jobId: 'job-1', day: '2026-12-18', label: 'Follow-up', job: 'Acme, Engineer', notes: '', when: 'Yesterday', over: true },
    { id: 'a2', jobId: 'job-2', day: '2026-12-19', label: 'Interview at 14:30', job: 'Nordlicht, Developer', notes: '', when: 'Today', over: false },
  ];

  it('shows label, job and when with a direct Done action that removes the row', async () => {
    spies.completeActivityAction.mockResolvedValue(true);
    const view = await mount(createElement(TodaySchedule, { today: '2026-12-19', rows }));
    await switchTo(view.container, 'Schedule', 'compact');
    const compact = view.container.querySelector('.fold-compact')!;
    expect(compact.querySelectorAll('li')).toHaveLength(2);
    expect(compact.textContent).toContain('Follow-up · Acme, Engineer');
    expect(compact.textContent).toContain('Interview at 14:30 · Nordlicht, Developer');
    expect(compact.textContent).toContain('Yesterday');
    expect(compact.textContent).toContain('Today');

    await click(compact.querySelectorAll('li')[0]!.querySelector('button')!);
    await settle();
    expect(spies.completeActivityAction).toHaveBeenCalledWith('a1');
    expect(view.container.querySelector('.fold-compact')!.querySelectorAll('li')).toHaveLength(1);
    expect(view.container.querySelector('.fold-compact')!.textContent).not.toContain('Acme, Engineer');
    await view.unmount();
  });

  it('reports a failed Done where the owner pressed it and keeps the row', async () => {
    spies.completeActivityAction.mockRejectedValueOnce(new Error('offline'));
    const view = await mount(createElement(TodaySchedule, { today: '2026-12-19', rows }));
    await switchTo(view.container, 'Schedule', 'compact');
    const compact = view.container.querySelector('.fold-compact')!;
    await click(compact.querySelector('li button')!);
    await settle();
    expect(compact.querySelector('[role="alert"]')!.textContent).toContain('That didn’t save');
    expect(compact.querySelectorAll('li')).toHaveLength(2);
    spies.completeActivityAction.mockResolvedValueOnce(false);
    await click(compact.querySelector('li button')!);
    await settle();
    expect(compact.querySelectorAll('li')).toHaveLength(2);
    await view.unmount();
  });
});

describe('TodayJobs two-state folds', () => {
  const day = 86_400_000;
  const now = Date.now();
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = Date.parse(format.format(new Date(now)));
  const job = (id: string, status: 'applied' | 'interviewing', company: string) => ({
    id, company, title: 'Engineer', location: '', source: '', status, notes: '',
    salary: '', arrangement: '' as 'remote' | 'hybrid' | 'on-site' | null, tags: [] as string[], favourite: false,
    appliedAt: today - 2 * day, noResponseAt: null as number | null,
    createdAt: now, updatedAt: now, receivedAt: now,
    text: [] as string[], hasReplies: false, disputed: false, newReplies: 0,
  });
  const jobs = [job('j1', 'applied', 'Acme'), job('j2', 'applied', 'Nordlicht'), job('j3', 'interviewing', 'Kestrel')];
  const render = () => mount(createElement(TodayJobs, {
    jobs, timeZone: 'UTC', replySuggestions: { j1: { emailId: 'mail-1', status: 'rejected' } },
  }));

  it('keeps Waiting to hear open or collapsed with no Compact state, and marks no response directly', async () => {
    spies.markNoResponseAction.mockResolvedValue(Date.now());
    const view = await render();
    expect(view.container.querySelector('[data-fold] .segmented')).toBeNull();
    expect(view.container.querySelector('[aria-label$=" view"]')).toBeNull();

    const waiting = section(view.container, 'waiting');
    const heading = waiting.querySelector<HTMLButtonElement>('.fold')!;
    expect(waiting.getAttribute('data-state')).toBe('open');
    expect(heading.getAttribute('aria-expanded')).toBe('true');
    expect(waiting.querySelector('#waiting-body')!.hasAttribute('hidden')).toBe(false);
    expect(waiting.querySelector('.fold-compact')).toBeNull();
    expect(waiting.querySelector('.compact-list')).toBeNull();
    expect(waiting.querySelector('#today-waiting-jobs')!.textContent).toContain('2 days');
    expect(waiting.querySelector('.today-item')!.textContent).toContain('Acme');
    const suggested = waiting.querySelector<HTMLButtonElement>('button.s-rejected')!;
    expect(suggested.textContent).toBe('Mark as rejected');
    expect(buttons(waiting).map((button) => button.textContent?.trim())).not.toContain('Compact');
    await click(byText(waiting, 'No response')!);
    await settle();
    expect(spies.markNoResponseAction).toHaveBeenCalledWith('j2');

    await click(heading);
    expect(waiting.getAttribute('data-state')).toBe('collapsed');
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    expect(waiting.querySelector('#waiting-body')!.hasAttribute('hidden')).toBe(true);
    expect(stored()).toEqual({ waiting: 'collapsed' });
    await click(heading);
    expect(waiting.getAttribute('data-state')).toBe('open');
    expect(waiting.querySelector('#waiting-body')!.hasAttribute('hidden')).toBe(false);
    expect(stored()).toEqual({ waiting: 'open' });

    const talking = section(view.container, 'talking');
    expect(talking.querySelector('[aria-label="In conversation view"]')).toBeNull();
    await click(talking.querySelector<HTMLButtonElement>('.fold')!);
    expect(talking.getAttribute('data-state')).toBe('collapsed');
    await view.unmount();

    // An older saved Compact choice reads as open instead of reviving the removed state.
    writeStorage('local', KEY, JSON.stringify({ waiting: 'compact' }));
    const compactOnly = await render();
    const waitingAgain = section(compactOnly.container, 'waiting');
    expect(waitingAgain.getAttribute('data-state')).toBe('open');
    expect(waitingAgain.querySelector('#waiting-body')!.hasAttribute('hidden')).toBe(false);
    expect(compactOnly.container.querySelector('.fold-compact')).toBeNull();
    await compactOnly.unmount();
  });
});
