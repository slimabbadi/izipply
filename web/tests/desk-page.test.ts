// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writeStorage } from '@shared/safe-storage';
import { ReviewDesk } from '@/components/desk/review-desk';
import { NoticeProvider } from '@/components/notice';
import type { DeskResult } from '@/lib/desk-actions';
import { deskAnswers } from '@/lib/prolife/desk-contract';
import { buttons, click, mount, settle, submit, type } from './fixtures/dom';
import { rawDetail, rawJob, rawReview } from './fixtures/desk';

const { decideDeskAction } = vi.hoisted(() => ({ decideDeskAction: vi.fn() }));
vi.mock('@/lib/desk-actions', () => ({ decideDeskAction }));

type Raw = ReturnType<typeof rawJob>;
let jobs: Raw[];
let details: Record<number, Record<string, unknown>>;
let away: string | null;
let pageFails: boolean;
let bank: string;
let reviewAway: boolean;
/** What the list of ready applications holds, when it isn't simply the ones in the queue. */
let rows: unknown[] | null;
let view: Awaited<ReturnType<typeof mount>>;

const answer = (body: unknown, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status });
const reply = (path: string): Response => {
  if (away) return answer({ error: away, kind: 'away' }, 503);
  if (path === 'queue') return answer(deskAnswers.queue.parse({ jobs }));
  if (path === 'review') return reviewAway ? answer({ error: 'Not there.', kind: 'gone' }, 404) : answer(deskAnswers.review.parse(rows ?? jobs.filter((job) => job.state === 'review').map((job) => rawReview(job))));
  if (path === 'memory') return answer({ digest: bank, floor: 70000, target: 85000, answers: [['Work permit', 'EU']] });
  const id = Number(path.split('/')[1]);
  if (path.startsWith('job/')) return answer(deskAnswers.job.parse({ ...rawDetail(jobs.find((job) => job.id === id)), ...details[id] }));
  if (/\/0(\/dark)?$/.test(path)) return new Response('page');
  return pageFails ? answer({ error: 'Your computer isn’t reachable.', kind: 'away' }, 503) : answer(null, 204);
};
const ok = (change: Partial<Extract<DeskResult, { ok: true }>> = {}): DeskResult => ({ ok: true, message: 'Saved.', reload: false, ...change });

const text = () => view.container.textContent ?? '';
const button = (name: string | RegExp) => {
  const found = buttons(view.container).find((one) => {
    const label = one.getAttribute('aria-label') ?? one.textContent ?? '';
    return typeof name === 'string' ? label === name : name.test(label);
  });
  if (!found) throw new Error(`no button ${String(name)} among: ${buttons(view.container).map((one) => one.textContent).join(' | ')}`);
  return found;
};
const press = async (name: string | RegExp) => {
  await click(button(name));
  await settle();
};
const open = async () => {
  view = await mount(createElement(NoticeProvider, null, createElement(ReviewDesk)));
  await settle();
  await settle();
};

beforeEach(() => {
  jobs = [rawJob({ id: 1, state: 'submitted', title: 'Harbor Lab: Engineer' }), rawJob({ id: 2, title: 'Blue Ferry: Engineer' }), rawJob({ id: 4 })] as Raw[];
  details = {};
  away = null;
  pageFails = false;
  bank = 'bank-1';
  reviewAway = false;
  rows = null;
  decideDeskAction.mockReset().mockResolvedValue(ok());
  vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(reply(url.replace('/api/prolife/desk/', '')))));
  URL.createObjectURL = vi.fn(() => 'blob:page');
  URL.revokeObjectURL = vi.fn();
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
  // Two are ready, which would open the list of them.
  window.history.replaceState(null, '', '/desk#4');
});
afterEach(async () => {
  await view.unmount();
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('opening the desk', () => {
  it('opens the first application that needs the owner, with counts and a state in words', async () => {
    window.history.replaceState(null, '', '/desk');
    jobs[1] = rawJob({ id: 2, title: 'Blue Ferry: Engineer', state: 'held' }) as Raw;
    await open();
    expect(text()).toContain('Needs you 2');
    expect(text()).toContain('Done 1');
    expect(window.location.hash).toBe('#4');
    expect(view.container.querySelector('[aria-current]')?.textContent).toBe('#4 Paper KestrelReady, 1 question');
  });

  it('says that the computer is away instead of showing an empty queue, and tries again', async () => {
    away = 'Your computer isn’t reachable.';
    await open();
    expect(text()).toContain('isn’t reachable');
    expect(text()).not.toMatch(/Nothing needs you|Needs you 0/);
    away = null;
    await press('Try again');
    await settle();
    expect(text()).toContain('Needs you 2');
  });

  it('keeps what it had when the computer goes away later', async () => {
    await open();
    away = 'Your computer isn’t reachable.';
    await press('Refresh');
    expect(text()).toContain('may be out of date');
    expect(text()).toContain('Needs you 2');
  });

  it('shows a posting’s HTML as text', async () => {
    details[4] = { posting: '<img src=x onerror="alert(1)">\n- <script>alert(1)</script> [go](javascript:alert(1))' };
    await open();
    expect(text()).toContain('<img src=x onerror="alert(1)">');
    expect(view.container.querySelectorAll('script, img[src="x"], a[href^="javascript"]')).toHaveLength(0);
  });

  it('says in its place when a page of the résumé fails to load', async () => {
    pageFails = true;
    await open();
    expect(view.container.querySelectorAll('img')).toHaveLength(1);
    expect(text()).toContain('Page 2 couldn’t be loaded');
    pageFails = false;
    await press('Load again');
    expect(text()).not.toContain('couldn’t be loaded');
  });
});

describe('moving around', () => {
  it('stays on an application opened while a view was still loading', async () => {
    await open();
    let release = () => {};
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve(reply('queue')); }));
    await click(button('Done 1'));
    await press(/^#2 Blue Ferry/);
    await act(async () => release());
    await settle();
    expect(window.location.hash).toBe('#2');
  });

  it('shows the view that was clicked last', async () => {
    await open();
    let release = () => {};
    vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { release = () => resolve(reply('queue')); }));
    await click(button('Done 1'));
    await press('Processing 0');
    await act(async () => release());
    await settle();
    expect(window.location.hash).toBe('#processing');
  });
});

describe('the Done list', () => {
  beforeEach(() => {
    writeStorage('local', 'izipply:desk-done', 'list');
    window.history.replaceState(null, '', '/desk#done');
    jobs = [
      rawJob({ id: 1, state: 'submitted', title: 'Harbor Lab: Engineer', location: 'Munich · hybrid', vacancy: { workMode: 'hybrid', language: 'German C1', salary: null }, submittedAt: '2026-12-24T09:00:00+00:00' }),
      rawJob({ id: 2, state: 'skipped', title: 'Blue Ferry: Designer', notes: '', submittedAt: '2026-12-20T09:00:00+00:00' }),
      rawJob({ id: 3, state: 'ineligible', title: 'Developer', scores: null }),
    ] as Raw[];
  });
  const entries = () => [...view.container.querySelectorAll('li button')].map((one) => [...one.children].map((part) => part.textContent));
  const chips = () => [...view.container.querySelectorAll('li .status')].map((one) => one.className.split(' ')[1]);

  it('shows each application’s initials, facts, state and sent date, without the strip', async () => {
    await open();
    expect(view.container.querySelector('nav[aria-label="Applications"]')).toBeNull();
    expect(entries()).toEqual([
      ['D', 'DeveloperMunich · Asked €80kLanguage: English, German B2', 'Ineligible', ''],
      ['BF', 'Blue FerryDesignerMunich · Asked €80k', 'Skipped', 'Fit 77%'],
      ['HL', 'Harbor LabEngineerMunich · hybrid · Asked €80kLanguage: German C1', 'Submitted', 'Sent 24 Dec 2026 · Fit 77%'],
    ]);
    expect(chips()).toEqual(['s-rejected', 's-saved', 's-applied']);
  });

  it('keeps the chosen view in this browser', async () => {
    await open();
    await press('Grid');
    await view.unmount();
    document.body.innerHTML = '';
    await open();
    expect(button('Grid').getAttribute('aria-pressed')).toBe('true');
    expect(entries()).toHaveLength(3);
  });

  it('opens an application from its entry, and the strip comes back with it', async () => {
    await open();
    await press(/Blue Ferry/);
    expect(window.location.hash).toBe('#2');
    expect(view.container.querySelector('nav[aria-label="Applications"]')).not.toBeNull();
  });
});

describe('deciding', () => {
  it('approves the version on screen from the dialog’s button only, then opens the next one', async () => {
    await open();
    await press('Approve and apply');
    expect(decideDeskAction).not.toHaveBeenCalled();
    expect(text()).toContain('Scout sends the clean résumé, Cover letter to apply.example as soon as you answer the last 1 question.');
    decideDeskAction.mockImplementation(() => {
      jobs = jobs.map((job) => job.id === 4 ? { ...job, state: 'discovery', version: 4 } : job);
      return Promise.resolve(ok());
    });
    await press('Like the stack');
    await submit(view.container.querySelector('#desk-decision')!);
    await settle();
    expect(decideDeskAction.mock.calls).toEqual([[{ event: 'approve', id: 4, version: 3, reason: 'Like the stack' }]]);
    expect(text()).toContain('Paper Kestrel moved to Processing. Saved.');
    expect(window.location.hash).toBe('#2');
  });

  it('approves one for later without submitting it, then opens the next one', async () => {
    await open();
    await press('Approve, submit later');
    expect(text()).toContain('Nothing is sent now. It waits under Needs you until you choose Submit approved.');
    decideDeskAction.mockImplementation(() => {
      jobs = jobs.map((job) => job.id === 4 ? { ...job, state: 'approved', version: 4 } : job);
      return Promise.resolve(ok());
    });
    await submit(view.container.querySelector('#desk-decision')!);
    await settle();
    expect(decideDeskAction.mock.calls).toEqual([[{ event: 'approve-later', id: 4, version: 3, reason: '' }]]);
    expect(window.location.hash).toBe('#2');
  });

  it('stays on an approved application that still has questions, and shows them', async () => {
    await open();
    await press('Approve and apply');
    decideDeskAction.mockImplementation(() => {
      jobs = jobs.map((job) => job.id === 4 ? { ...job, state: 'questions', version: 4 } : job);
      details[4] = { approved: true };
      return Promise.resolve(ok());
    });
    await submit(view.container.querySelector('#desk-decision')!);
    await settle();
    expect(window.location.hash).toBe('#4');
    expect(text()).toContain('Scout applies as soon as the last question is answered.');
  });

  it('keeps the dialog and what was typed when the desk refuses', async () => {
    decideDeskAction.mockResolvedValue({ ok: false, kind: 'refused', message: 'Stale decision. Reload the page.' });
    await open();
    await press('Request changes');
    await type(view.container.querySelector('#desk-decision textarea')!, 'Shorter profile');
    await submit(view.container.querySelector('#desk-decision')!);
    expect(text()).toContain('Stale decision.');
    await press('Cancel');
    await press('Request changes');
    expect(view.container.querySelector<HTMLTextAreaElement>('#desk-decision textarea')!.value).toBe('Shorter profile');
  });

  it('reloads the application after an unknown result and does not send it again', async () => {
    decideDeskAction.mockResolvedValue({ ok: false, kind: 'unknown', message: 'It may or may not have been saved.' });
    await open();
    await press('Skip');
    const before = vi.mocked(fetch).mock.calls.length;
    await submit(view.container.querySelector('#desk-decision')!);
    await settle();
    expect(decideDeskAction).toHaveBeenCalledTimes(1);
    expect(text()).toContain('may or may not have been saved');
    expect(vi.mocked(fetch).mock.calls.slice(before).map(([url]) => url)).toEqual(expect.arrayContaining(['/api/prolife/desk/queue', '/api/prolife/desk/job/4']));
    expect(view.container.querySelector('#desk-decision')).toBeNull();
  });

  it('announces a newer version instead of swapping it under the owner', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await open();
    details[4] = { version: 9, title: 'Paper Kestrel: Another role' };
    jobs = jobs.map((job) => job.id === 4 ? { ...job, version: 9 } : job);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    await settle();
    expect(text()).toContain('This application changed on your computer.');
    expect(text()).not.toContain('Another role');
    await press('Show the latest');
    expect(text()).toContain('Another role');
  });
});

describe('questions', () => {
  const answered = () => decideDeskAction.mock.calls.map(([decision]) => decision as unknown);

  it('saves a clicked choice and keeps it visible and editable, salary first among the answered', async () => {
    await open();
    await press('Questions (1)');
    expect([...view.container.querySelectorAll('[data-question]')].map((one) => one.getAttribute('data-question'))).toEqual(['Source', 'Salary', 'constructor']);
    expect(view.container.querySelector('[data-question="Salary"] [aria-pressed="true"]')?.textContent).toBe('€80k Suggested');
    expect(view.container.querySelector('[data-question="Salary"]')?.textContent).toContain('Filled in for you');
    await press('LinkedIn Suggested');
    expect(answered()).toEqual([{ event: 'answer', id: 4, version: 3, question: 'Source', answer: 'LinkedIn' }]);
    expect(view.container.querySelector('[data-question="Source"]')?.textContent).toContain('Saved');
    expect(text()).toContain('All questions answered');
  });

  it('does not count a failed answer as saved', async () => {
    decideDeskAction.mockResolvedValue({ ok: false, kind: 'refused', message: 'Stale question. Reload the page.' });
    await open();
    await press('Questions (1)');
    await press('LinkedIn Suggested');
    expect(view.container.querySelector('[data-question="Source"]')?.textContent).toContain('Stale question.');
    expect(text()).toContain('1 question left');
  });

  it('won’t approve over an answer that was typed but not saved', async () => {
    await open();
    await press('Questions (1)');
    await type(view.container.querySelector('[data-question="Salary"] textarea')!, '95000');
    expect(view.container.querySelector('[data-question="Salary"]')?.textContent).toContain('Not saved yet');
    await press('Approve and apply');
    expect(text()).toContain('Save or clear the answer you typed for “Salary” first.');
    expect(view.container.querySelector<HTMLButtonElement>('button[form="desk-decision"]')!.disabled).toBe(true);
  });

  it('won’t approve when an answer given just before fails to save', async () => {
    let fail = (_: DeskResult) => {};
    decideDeskAction.mockImplementationOnce(() => new Promise<DeskResult>((resolve) => { fail = resolve; }));
    await open();
    await press('Questions (1)');
    await press('€90k');
    await press('Approve and apply');
    await submit(view.container.querySelector('#desk-decision')!);
    await act(async () => fail({ ok: false, kind: 'away', message: 'Nothing was sent.' }));
    await settle();
    expect(answered()).toEqual([{ event: 'answer', id: 4, version: 3, question: 'Salary', answer: '90000' }]);
    expect(text()).toContain('An answer you gave wasn’t saved, so nothing was sent.');
    await press('Cancel');
    await press('Approve and apply');
    await submit(view.container.querySelector('#desk-decision')!);
    expect(answered().at(-1)).toMatchObject({ event: 'approve' });
  });

  it('says that an answer wasn’t saved even after its question left the screen', async () => {
    let fail = (_: DeskResult) => {};
    decideDeskAction.mockImplementationOnce(() => new Promise<DeskResult>((resolve) => { fail = resolve; }));
    await open();
    await press('Questions (1)');
    await press('€90k');
    await press('Vacancy');
    await act(async () => fail({ ok: false, kind: 'away', message: 'Nothing was sent.' }));
    await settle();
    expect(text()).toContain('Your answer to “Salary” wasn’t saved. Nothing was sent.');
  });

  it('settles a typed answer that is the saved one already', async () => {
    await open();
    await press('Questions (1)');
    await type(view.container.querySelector('[data-question="Salary"] textarea')!, '80000');
    await submit(view.container.querySelector('[data-question="Salary"] form')!);
    expect(view.container.querySelector('[data-question="Salary"]')?.textContent).not.toContain('Not saved yet');
    expect(answered()).toEqual([]);
  });

  it('offers to skip after an answer that rules the job out, and leaves that to the owner', async () => {
    await open();
    await press('Questions (1)');
    await press('A friend');
    expect(text()).toContain('Skip this application');
    expect(view.container.querySelector<HTMLTextAreaElement>('#desk-decision textarea')!.value).toBe('Source: A friend');
    expect(answered()).toHaveLength(1);
  });
});

describe('the answer bank', () => {
  it('names the bank it read when it opened, and keeps what was typed when that one is outdated', async () => {
    decideDeskAction.mockResolvedValue({ ok: false, kind: 'refused', message: 'The answer bank changed since you opened it.' });
    await open();
    await press('Answer bank');
    bank = 'bank-2';
    const minimum = () => view.container.querySelector<HTMLInputElement>('#desk-bank input')!;
    await type(minimum(), '72000');
    await submit(view.container.querySelector('#desk-bank')!);
    expect(decideDeskAction.mock.calls).toEqual([[{ event: 'settings', digest: 'bank-1', floor: 72000, target: 85000, answers: [['Work permit', 'EU']] }]]);
    expect(text()).toContain('The answer bank changed since you opened it.');
    expect(minimum().value).toBe('72000');
  });
});

describe('pushing back on a rating', () => {
  const pushback = (result: string, reply = '') => ({ pushbacks: [{ id: 1, job: 4, requirement: 'GraphQL', note: null, rating: 'GAP', result, reply }] });

  it('sends the picked ratings together, shows them as being checked, and then the reply as text', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    await open();
    await press('Push back on: GraphQL');
    expect(text()).toContain('1 point selected');
    await type(view.container.querySelector('input[aria-label="Why the rating is wrong"]')!, 'I used it for a year');
    details[4] = pushback('checking');
    await submit(view.container.querySelector('form[aria-label="Push back"]')!);
    await settle();
    expect(decideDeskAction.mock.calls).toEqual([[{ event: 'pushback', id: 4, requirements: ['GraphQL'], note: 'I used it for a year' }]]);
    expect(text()).toContain('Scout is checking this');
    expect(text()).not.toMatch(/Push back(?!:)|selected/);

    details[4] = pushback('kept', '<b>Still a gap</b>');
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    await settle();
    expect(text()).toContain('Rating kept: <b>Still a gap</b>');
    expect(button('Push back on: GraphQL')).toBeTruthy();
  });

  it('is offered in the evidence too, but never on a match', async () => {
    await open();
    await press('Fit and evidence');
    expect(buttons(view.container).filter((one) => one.textContent === 'Push back').map((one) => one.getAttribute('aria-label'))).toEqual(['Push back on: GraphQL']);
  });

  it('forgets the selection when another application opens', async () => {
    await open();
    await press('Push back on: GraphQL');
    await press(/^#2 Blue Ferry/);
    expect(text()).not.toContain('selected');
    await press(/^#4 Paper Kestrel/);
    expect(text()).not.toContain('selected');
  });
});

describe('approving several at once', () => {
  const boxes = () => [...view.container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
  const dialog = () => view.container.querySelector('dialog')!;
  const approve = () => buttons(dialog()).find((one) => one.textContent === 'Approve and apply')!;
  const list = async () => {
    window.history.replaceState(null, '', '/desk');
    await open();
    await settle();
  };
  const batch = (approved: number[], refused: { id: number; error: string }[] = []) => ok({ message: 'Sent to Scout', batch: { approved, refused } });

  it('lists the ready ones with nothing ticked, and says what each would send', async () => {
    rows = [rawReview({ id: 4 }), rawReview({ id: 2, title: 'Blue Ferry: Engineer', warnings: ['Has a blocker'], changes: null, salary: null })];
    await list();
    expect(window.location.hash).toBe('#needs');
    expect(boxes().map((box) => box.checked)).toEqual([false, false]);
    expect(button('Approve and apply').disabled).toBe(true);
    expect(text()).toContain('0 of 2 ticked');
    for (const shown of ['No warnings', 'Has a blocker', 'Salary€80k from their range', 'SalaryNot asked', 'Résumé1 change', 'Résumé, Cover letter to apply.example', 'Source: LinkedIn', 'This résumé has no list of changes']) {
      expect(text()).toContain(shown);
    }
  });

  it('sends only the ticked versions, after a confirmation that names each job and its salary', async () => {
    rows = [rawReview({ id: 4 }), rawReview({ id: 2, title: 'Blue Ferry: Engineer', version: 7, warnings: ['Has a blocker'] }), rawReview({ id: 9, title: 'Third: Role' })];
    await list();
    await press('Tick all 2 without warnings');
    expect(boxes().map((box) => box.checked)).toEqual([true, false, true]);
    await click(boxes()[2]!);
    await click(boxes()[1]!);
    await press('Approve and apply to 2');
    expect(decideDeskAction).not.toHaveBeenCalled();
    expect(dialog().textContent).toMatch(/Paper Kestrel: Frontend DeveloperSalary: €80k.*Blue Ferry: EngineerSalary: €80kHas a blocker/);
    expect(dialog().textContent).not.toContain('Third');
    decideDeskAction.mockImplementation(() => {
      jobs = jobs.map((job) => job.id === 4 ? { ...job, state: 'authorized' } : job);
      rows = [rawReview({ id: 2, title: 'Blue Ferry: Engineer', version: 8 })];
      return Promise.resolve(batch([4], [{ id: 2, error: 'Stale decision.' }]));
    });
    await click(approve());
    await settle();
    await settle();
    expect(decideDeskAction.mock.calls).toEqual([[{ event: 'approve-batch', jobs: [{ id: 4, version: 3 }, { id: 2, version: 7 }] }]]);
    expect(text()).toContain('1 approved. Sent to Scout');
    expect(text()).toContain('Blue Ferry: Engineer: Stale decision.');
    expect(boxes().map((box) => box.checked)).toEqual([false]);
  });

  it('approves the ticked ones for later, and says that nothing is sent', async () => {
    await list();
    await click(boxes()[0]!);
    await press('Approve, submit later');
    expect(dialog().textContent).toContain('Nothing is sent now.');
    decideDeskAction.mockImplementation(() => {
      jobs = jobs.map((job) => job.id === 2 ? { ...job, state: 'approved', version: 4 } : job);
      return Promise.resolve(batch([2]));
    });
    await click(buttons(dialog()).find((one) => one.textContent === 'Approve')!);
    await settle();
    await settle();
    expect(decideDeskAction.mock.calls).toEqual([[{ event: 'approve-later-batch', jobs: [{ id: 2, version: 3 }] }]]);
    expect(text()).toContain('Approved, not submitted');
    expect(button('Submit approved (1)')).toBeTruthy();
  });

  it('submits every approved one and nothing else, after naming them with their salary', async () => {
    jobs = [
      rawJob({ id: 1, state: 'questions', hold: true, title: 'Open Question: Role' }), rawJob({ id: 2, title: 'Blue Ferry: Engineer' }),
      rawJob({ id: 3, state: 'approved', hold: true, version: 6, title: 'Third: Role' }), rawJob({ id: 4, state: 'approved', hold: true }),
    ] as unknown as Raw[];
    await list();
    expect(window.location.hash).toBe('#needs');
    expect(text()).toContain('1 more approved one isn’t complete yet and won’t be sent now.');
    await press('Submit approved (2)');
    expect(decideDeskAction).not.toHaveBeenCalled();
    expect(dialog().textContent).toMatch(/Submit these 2 jobs\?.*Paper Kestrel: Frontend DeveloperSalary: €80k.*Third: RoleSalary: €80k/);
    expect(dialog().textContent).not.toMatch(/Blue Ferry|Open Question/);
    decideDeskAction.mockImplementation(() => {
      jobs = jobs.map((job) => job.id === 4 ? { ...job, state: 'authorized' } : job);
      return Promise.resolve(batch([4], [{ id: 3, error: 'Documents changed.' }]));
    });
    await click(buttons(dialog()).find((one) => one.textContent === 'Submit approved')!);
    await settle();
    await settle();
    expect(decideDeskAction.mock.calls).toEqual([[{ event: 'submit-batch', jobs: [{ id: 4, version: 3 }, { id: 3, version: 6 }] }]]);
    expect(text()).toContain('1 submitted. Sent to Scout');
    expect(text()).toContain('Not submitted. Open it and check what changed:Third: Role: Documents changed.');
  });

  it('drops the tick of a version that changed, and keeps the others while one is opened', async () => {
    await list();
    for (const box of boxes()) await click(box);
    await press('Open Paper Kestrel: Frontend Developer');
    expect(window.location.hash).toBe('#4');
    jobs = jobs.map((job) => job.id === 4 ? { ...job, version: 4 } : job);
    await press('Needs you 2');
    await settle();
    expect(boxes()).toHaveLength(2);
    expect(boxes().filter((box) => box.checked)).toHaveLength(1);
    expect(text()).toContain('1 of 2 ticked');
  });

  it('reloads after an unknown result, unticked, and does not send it again', async () => {
    await list();
    await click(boxes()[0]!);
    await press('Approve and apply');
    decideDeskAction.mockResolvedValue({ ok: false, kind: 'unknown', message: 'It may or may not have been saved.' });
    vi.mocked(fetch).mockClear();
    await click(approve());
    await settle();
    await settle();
    expect(decideDeskAction).toHaveBeenCalledTimes(1);
    expect(text()).toContain('It may or may not have been saved.');
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(['/api/prolife/desk/queue', '/api/prolife/desk/review']);
    expect(boxes().some((box) => box.checked)).toBe(false);
  });

  it('won’t approve over an answer that was typed but not saved', async () => {
    details[4] = { form: { url: 'https://apply.example', fields: { Motivation: '' } } };
    await open();
    await press('Questions (1)');
    await type(view.container.querySelector('fieldset textarea')!, 'Because');
    await press('Needs you 2');
    await settle();
    for (const box of boxes()) await click(box);
    await press('Approve and apply to 2');
    expect(text()).toContain('Save or clear the answer you typed for Paper Kestrel: Frontend Developer first.');
    expect(dialog()).toBeNull();
  });

  it('comes back to the list after a decision on one that was opened from it', async () => {
    await list();
    await press('Open Blue Ferry: Engineer');
    await press('Skip');
    decideDeskAction.mockImplementation(() => {
      jobs = jobs.map((job) => job.id === 2 ? { ...job, state: 'skipped' } : job);
      return Promise.resolve(ok());
    });
    await submit(view.container.querySelector('#desk-decision')!);
    await settle();
    expect(window.location.hash).toBe('#needs');
    expect(boxes()).toHaveLength(1);
  });

  it('says so when the list can’t be loaded, and still opens each application', async () => {
    reviewAway = true;
    await list();
    expect(text()).toContain('This list couldn’t be loaded. Not there.');
    await press(/^#2 Blue Ferry/);
    expect(window.location.hash).toBe('#2');
  });

  it('approves nothing from an old list after the computer went away', async () => {
    await list();
    await click(boxes()[0]!);
    await press('Approve and apply');
    decideDeskAction.mockImplementation(() => {
      away = 'Your computer isn’t reachable.';
      return Promise.resolve({ ok: false, kind: 'unknown', message: 'It may or may not have been saved.' });
    });
    await click(approve());
    await settle();
    await settle();
    await click(boxes()[0]!);
    expect(text()).toContain('may be out of date');
    expect(button('Approve and apply').disabled).toBe(true);
  });

  it('opens one that became ready after the queue was read, and drops the refused ones then', async () => {
    rows = [rawReview({ id: 4 }), rawReview({ id: 9, title: 'Late: Role' })];
    await list();
    await click(boxes()[0]!);
    await press('Approve and apply');
    decideDeskAction.mockResolvedValue(batch([], [{ id: 4, error: 'Stale decision.' }]));
    await click(approve());
    await settle();
    expect(text()).toContain('Not approved.');
    jobs = [...jobs, rawJob({ id: 9, title: 'Late: Role' }) as Raw];
    await press('Open Late: Role');
    await settle();
    expect(window.location.hash).toBe('#9');
    expect(text()).not.toContain('Not approved.');
  });
});
