// @vitest-environment jsdom
// The job page's detail panels. job-reference.test.ts covers the posting panel; these need the actions
// and the toast mocked, which that file does not.
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JobAtsFit } from '@/components/job-ats-fit';
import { JobCompany } from '@/components/job-company';
import { JobPanel } from '@/components/job-panel';
import { JobRequirements } from '@/components/job-requirements';
import { JobSchedule } from '@/components/job-schedule';
import { StatusPicker } from '@/components/job-status';
import { JobTimeline } from '@/components/job-timeline';
import { postingFor } from '@/lib/job-reference';
import { readStorage, writeStorage } from '@shared/safe-storage';
import { buttons, click, mount, settle, submit, type } from './fixtures/dom';

const save = vi.hoisted(() => vi.fn());
const show = vi.hoisted(() => vi.fn());
const scheduleAction = vi.hoisted(() => vi.fn());
const removeActivity = vi.hoisted(() => vi.fn());
const setStatus = vi.hoisted(() => vi.fn());
const undoStatus = vi.hoisted(() => vi.fn());
vi.mock('@/lib/actions', () => ({
  saveJobDetailsAction: save,
  addActivityAction: scheduleAction,
  saveActivityAction: scheduleAction,
  completeActivityAction: scheduleAction,
  reopenActivityAction: scheduleAction,
  deleteActivityAction: removeActivity,
  setStatusAction: setStatus, undoStatusAction: undoStatus,
  deleteJobAction: vi.fn(), markNoResponseAction: vi.fn(), reopenNoResponseAction: vi.fn(),
  addInvitationAction: vi.fn(), updateInvitationAction: vi.fn(), removeInvitationAction: vi.fn(), dismissInvitationAction: vi.fn(),
}));
vi.mock('@/components/notice', () => ({ useNotice: () => show }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn() }), unstable_rethrow: () => {},
}));

const RESUME_KEY = 'jobfill:resume-text';
const fetched = vi.fn();
let mounted: Awaited<ReturnType<typeof mount>>[] = [];

const open = async (element: Parameters<typeof mount>[0]) => {
  const view = await mount(element);
  mounted.push(view);
  return view;
};
const button = (container: ParentNode, name: string) => {
  const found = buttons(container).find((item) => (item.getAttribute('aria-label') ?? item.textContent?.trim()) === name);
  if (!found) throw new Error(`No button named ${name}.`);
  return found;
};
const field = (container: ParentNode, label: string) =>
  container.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;

beforeEach(() => {
  writeStorage('local', RESUME_KEY, '');
  save.mockReset();
  save.mockImplementation((_: string, change: object) => Promise.resolve({ ok: true, value: change }));
  show.mockReset();
  scheduleAction.mockReset();
  removeActivity.mockReset();
  fetched.mockReset();
  vi.stubGlobal('fetch', fetched);
});

afterEach(async () => {
  for (const view of mounted) await view.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('resume fit', () => {
  const job = {
    title: 'Engineer', posting: '',
    requirements: ['Strong experience with TypeScript and React', '---', 'Kubernetes in production'],
    tasks: ['Maintain our Terraform setup'],
  };
  const paste = async (container: ParentNode, text: string) => {
    await click(button(container, 'Add resume text'));
    await type(container.querySelector('textarea')!, text);
  };
  const choose = async (container: ParentNode, file: File) => {
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await settle();
  };

  it('shows what to do rather than a zero before there is a resume', async () => {
    const { container } = await open(createElement(JobAtsFit, job));
    expect(container.textContent).toContain('Add your resume text to see how well it fits this job.');
    expect(container.textContent).not.toContain('%');
    expect(container.textContent).toContain('Stored only in this browser, never sent to the server.');
  });

  it('gives no score from a title alone', async () => {
    writeStorage('local', RESUME_KEY, 'Engineer with TypeScript');
    const { container } = await open(createElement(JobAtsFit, { title: 'Engineer', requirements: [], tasks: [], posting: '' }));
    expect(container.textContent).toContain('Add the posting text or requirements to score the fit.');
    expect(container.textContent).not.toContain('%');
  });

  it('scores in the browser, keeps the text there, and sends it nowhere', async () => {
    const beacon = vi.fn();
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
    const xhr = vi.spyOn(XMLHttpRequest.prototype, 'send');
    const view = await open(createElement(JobAtsFit, job));
    await paste(view.container, 'Built React apps in TypeScript. PRIVATE-MARKER');

    expect(view.container.querySelector('[role="meter"]')!.getAttribute('aria-valuenow')).not.toBe('0');
    expect(readStorage('local', RESUME_KEY)).toContain('PRIVATE-MARKER');
    for (const spy of [save, fetched, beacon, xhr]) expect(spy).not.toHaveBeenCalled();
    expect(view.container.querySelector('form')).toBeNull();

    // Another job's page reads the same text back.
    const again = await open(createElement(JobAtsFit, job));
    await click(button(again.container, 'Edit resume text'));
    expect(again.container.querySelector('textarea')!.value).toContain('PRIVATE-MARKER');
  });

  it('labels each covered line with its own text when a line has nothing to match', async () => {
    writeStorage('local', RESUME_KEY, 'Kubernetes');
    const { container } = await open(createElement(JobAtsFit, job));
    const lines = [...container.querySelectorAll('li p:first-child')].map((line) => [line.textContent, line.parentElement!.hasAttribute('data-matched')]);
    expect(lines).toEqual([
      ['Strong experience with TypeScript and React', false],
      ['Kubernetes in production', true],
      ['Maintain our Terraform setup', false],
    ]);
  });

  it('says so when this browser will not store the text', async () => {
    const { container } = await open(createElement(JobAtsFit, job));
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    await paste(container, 'TypeScript');
    expect(container.textContent).toContain('This browser is blocking storage');
    expect(container.querySelector('textarea')!.value).toBe('TypeScript');
  });

  it('reads a text file, and replaces typed text only with a yes', async () => {
    const confirmed = vi.fn(() => false);
    vi.stubGlobal('confirm', confirmed);
    const { container } = await open(createElement(JobAtsFit, job));
    await click(button(container, 'Add resume text'));

    await choose(container, new File(['From the file: React'], 'cv.txt', { type: 'text/plain' }));
    expect(container.querySelector('textarea')!.value).toBe('From the file: React');
    expect(confirmed).not.toHaveBeenCalled();

    await type(container.querySelector('textarea')!, 'Typed by hand');
    await choose(container, new File(['Another file'], 'cv.txt', { type: 'text/plain' }));
    expect(container.querySelector('textarea')!.value).toBe('Typed by hand');
    expect(readStorage('local', RESUME_KEY)).toBe('Typed by hand');
    expect(fetched).not.toHaveBeenCalled();
  });

  it('keeps the text and asks for a paste when a PDF has nothing to read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    writeStorage('local', RESUME_KEY, 'Typed by hand');
    const { container } = await open(createElement(JobAtsFit, job));
    await click(button(container, 'Edit resume text'));
    await choose(container, new File(['%PDF-1.4\n%%EOF'], 'cv.pdf', { type: 'application/pdf' }));
    expect(container.textContent).toContain('This PDF has little readable text. Paste your resume text for the most accurate resume fit.');
    expect(container.querySelector('textarea')!.value).toBe('Typed by hand');
    expect(document.activeElement).toBe(container.querySelector('textarea'));
  });
});

describe('requirements and tasks', () => {
  const posting = 'Requirements:\n- TypeScript\n- SQL\n\nWhat we offer:\n- Lunch';
  const render = (over: Partial<{ requirements: string[]; tasks: string[]; posting: string }> = {}) =>
    open(createElement(JobRequirements, { jobId: 'job-1', requirements: [], tasks: [], posting, ...over }));

  it('fills empty lists from the posting in one click, leaving a list it found nothing for unsaved', async () => {
    const { container } = await render();
    await click(button(container, 'Parse from posting text'));
    await settle();
    expect(save).toHaveBeenCalledExactlyOnceWith('job-1', { requirements: ['TypeScript', 'SQL'] }, { requirements: [] });
  });

  it('shows what it found before touching a list the owner has, then adds only what is new', async () => {
    const { container } = await render({ requirements: ['Licence', 'sql'] });
    await click(button(container, 'Parse from posting text'));
    expect(save).not.toHaveBeenCalled();
    await click(button(container, 'Add new ones'));
    await settle();
    expect(save).toHaveBeenCalledExactlyOnceWith(
      'job-1', { requirements: ['Licence', 'sql', 'TypeScript'] }, { requirements: ['Licence', 'sql'] },
    );
  });

  it('replaces only the lists it found, and can put them back', async () => {
    const { container } = await render({ requirements: ['Licence'], tasks: ['Deliver'] });
    await click(button(container, 'Parse from posting text'));
    await click(button(container, 'Replace lists'));
    await settle();
    expect(save).toHaveBeenCalledExactlyOnceWith('job-1', { requirements: ['TypeScript', 'SQL'] }, { requirements: ['Licence'] });

    const undo = show.mock.calls[0][1] as () => void;
    await act(async () => undo());
    await settle();
    expect(save).toHaveBeenLastCalledWith('job-1', { requirements: ['Licence'] }, { requirements: ['TypeScript', 'SQL'] });
  });

  it('says when the posting has no such headings, and offers no parse without a posting', async () => {
    const { container } = await render({ posting: 'We make things.' });
    await click(button(container, 'Parse from posting text'));
    expect(container.textContent).toContain('No requirements or tasks headings were found');
    expect(save).not.toHaveBeenCalled();
    const bare = await render({ posting: '  ' });
    expect(bare.container.textContent).not.toContain('Parse from posting text');
  });

  it('adds, edits and removes one item, each against what the page showed', async () => {
    const { container } = await render({ tasks: ['Deliver', 'Review'] });
    await type(field(container, 'New task'), 'Ship');
    await submit(field(container, 'New task').closest('form')!);
    expect(save).toHaveBeenLastCalledWith('job-1', { tasks: ['Deliver', 'Review', 'Ship'] }, { tasks: ['Deliver', 'Review'] });
    expect(field(container, 'New task').value).toBe('');

    await click(button(container, 'Edit task 2'));
    await type(container.querySelector('textarea')!, 'Review code');
    await click(button(container, 'Save task'));
    await settle();
    expect(save).toHaveBeenLastCalledWith('job-1', { tasks: ['Deliver', 'Review code'] }, { tasks: ['Deliver', 'Review'] });

    await click(button(container, 'Remove task 1'));
    await settle();
    expect(save).toHaveBeenLastCalledWith('job-1', { tasks: ['Review'] }, { tasks: ['Deliver', 'Review'] });
    expect(show).toHaveBeenLastCalledWith('Removed a task.', expect.any(Function));
  });

  it('gives focus back to the item after an edit is cancelled or a line is removed', async () => {
    const { container } = await render({ tasks: ['Deliver', 'Review'] });
    await click(button(container, 'Edit task 2'));
    expect(document.activeElement).toBe(container.querySelector('textarea'));
    await click(button(container, 'Cancel'));
    expect(document.activeElement).toBe(button(container, 'Edit task 2'));
    await click(button(container, 'Remove task 1'));
    await settle();
    expect(document.activeElement).toBe(button(container, 'Edit task 1'));
  });

  it('refuses an edit or addition the cleaning would silently drop', async () => {
    const { container } = await render({ tasks: ['Deliver', 'Review'] });
    await type(field(container, 'New task'), 'deliver.');
    await submit(field(container, 'New task').closest('form')!);
    await click(button(container, 'Edit task 2'));
    await type(container.querySelector('textarea')!, 'Deliver');
    await click(button(container, 'Save task'));
    expect(container.textContent).toContain('That task is already listed, or has no words in it.');
    expect(save).not.toHaveBeenCalled();
  });

  it('keeps what was typed when a save fails, and says why', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    save.mockRejectedValue(new Error('secret database detail'));
    const { container } = await render({ tasks: ['Deliver'] });
    await type(field(container, 'New task'), 'Ship');
    await submit(field(container, 'New task').closest('form')!);
    await settle();
    expect(field(container, 'New task').value).toBe('Ship');
    expect(container.querySelector('[role="alert"]')!.textContent).toBe('That didn’t save. Check your connection and try again.');
  });
});

describe('company and role', () => {
  const meta = { website: 'https://www.acme.example/about', industry: 'Logistics' };

  it('links the website and offers to add details when there are none', async () => {
    const { container } = await open(createElement(JobCompany, { jobId: 'job-1', companyMeta: meta }));
    expect(container.querySelector('a')!.textContent).toBe('acme.example');
    const bare = await open(createElement(JobCompany, { jobId: 'job-1', companyMeta: {} }));
    expect(button(bare.container, 'Add company info')).toBeTruthy();
  });

  it('never links an address that is not a web page', async () => {
    const { container } = await open(createElement(JobCompany, { jobId: 'job-1', companyMeta: { website: 'javascript:alert(1)', industry: 'Logistics' } }));
    expect(container.querySelector('a')).toBeNull();
    expect(container.textContent).toContain('Logistics');
  });

  it('saves against what the form was opened on, and stays open with the text when refused', async () => {
    save.mockResolvedValue({ ok: false, message: 'These details changed somewhere else.' });
    const view = await open(createElement(JobCompany, { jobId: 'job-1', companyMeta: meta }));
    await click(button(view.container, 'Edit company info'));
    const industry = view.container.querySelectorAll('input')[1];
    await type(industry, 'Freight');
    // A sync lands while the form is open: the save still says what the owner was looking at.
    await view.rerender(createElement(JobCompany, { jobId: 'job-1', companyMeta: { ...meta, size: '10' } }));
    await submit(view.container.querySelector('form')!);
    await settle();
    expect(save).toHaveBeenCalledExactlyOnceWith('job-1', { companyMeta: { ...meta, industry: 'Freight' } }, { companyMeta: meta });
    expect(industry.value).toBe('Freight');
    expect(view.container.querySelector('[role="alert"]')!.textContent).toBe('These details changed somewhere else.');
  });
});

describe('the rest of the job page', () => {
  it('reads the posting saved on the web, and the synced one when the web has none', () => {
    expect(postingFor({ description: 'Web', contacts: [] }, 'Synced')).toBe('Web');
    expect(postingFor({ description: '  ', contacts: [] }, 'Synced')).toBe('Synced');
    expect(postingFor(null, 'Synced')).toBe('Synced');
  });

  it('shows the failure message when a schedule delete is refused or fails', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const item = {
      id: 'activity-1', kind: 'follow-up' as const, day: '2026-12-14', time: null, notes: '',
      done: false, label: 'Follow-up', when: 'Mon 14 Dec', over: false,
    };
    removeActivity.mockResolvedValueOnce(false);
    const view = await open(createElement(JobSchedule, { jobId: 'job-1', closed: false, today: '2026-12-14', items: [item] }));
    await click(button(view.container, 'Delete'));
    await settle();
    expect(view.container.querySelector('[role="alert"]')?.textContent).toBe('That didn’t save. Check your connection and try again.');
    removeActivity.mockRejectedValueOnce(new Error('offline'));
    await click(button(view.container, 'Delete'));
    await settle();
    expect(view.container.querySelector('[role="alert"]')?.textContent).toBe('That didn’t save. Check your connection and try again.');
    expect(confirm).toHaveBeenCalledTimes(2);
  });

  it('shows an email’s interview invitation inside its timeline entry', async () => {
    const view = await open(createElement(JobTimeline, {
      jobId: 'job-1',
      unseenThrough: null,
      basics: { company: 'Acme', title: 'Engineer', status: 'applied', applied: null, reply: null },
      timeline: [{
        id: 'mail-1', when: '1 Dec 2026', updatedAt: 1, subject: 'Interview invitation',
        status: null, source: 'Email',
        email: {
          from: 'Anna Weber <anna@example.test>', excerpt: 'Please join us.', open: 'https://mail.example.test', search: null,
          invites: [{
            uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 0, kind: 'add',
            title: 'Interview with Acme', who: 'Anna Weber', day: '2026-12-15', time: '14:30',
            when: 'Tue 15 Dec, 14:30', calendarHref: '/calendar?date=2026-12-15',
          }],
        },
      }],
      added: '1 Dec 2026',
      timeZone: 'Europe/Berlin',
    }));
    expect(view.container.textContent).toContain('Interview invitation: Tue 15 Dec, 14:30');
    expect(view.container.textContent).toContain('Anna Weber');
    expect(buttons(view.container).map((button) => button.textContent?.trim())).toEqual(
      expect.arrayContaining(['Add to calendar', 'Dismiss']),
    );
  });

  it('shows an undated status with no date and still offers the date control', async () => {
    const view = await open(createElement(JobTimeline, {
      jobId: 'job-1',
      unseenThrough: null,
      basics: { company: 'Acme', title: 'Engineer', status: 'rejected', applied: null, reply: null },
      timeline: [{
        id: 'event-1', when: '', undated: true, updatedAt: Date.UTC(2026, 11, 11, 20, 51),
        status: 'rejected', source: 'Status change', email: null,
      }],
      added: '1 Dec 2026',
      timeZone: 'Europe/Berlin',
    }));
    expect(view.container.querySelector('.timeline')!.textContent).toContain('Rejected');
    expect(view.container.querySelector('.timeline')!.textContent).toContain('no date');
    expect(view.container.querySelector('.timeline time')).toBeNull();
    await click(button(view.container, 'Change date'));
    const input = view.container.querySelector<HTMLInputElement>('input[aria-label="Date of Rejected"]')!;
    expect(input.value).toBe('');
  });

  it('keeps secondary sections closed until asked and opens them when their action starts an edit', async () => {
    const { container } = await open(createElement(JobPanel, {
      name: 'secondary-test',
      title: 'Secondary',
      defaultOpen: false,
      actions: (openPanel: () => void) => createElement('button', { type: 'button', className: 'btn quiet', onClick: openPanel }, 'Edit it'),
      children: createElement('input', { 'aria-label': 'Draft' }),
    }));
    const toggle = button(container, 'Secondary');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('input')!.closest('[hidden]')).not.toBeNull();
    await click(button(container, 'Edit it'));
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('input')!.closest('[hidden]')).toBeNull();
  });

  it('keeps an empty company section folded while a filled one opens by default', async () => {
    writeStorage('local', 'jobfill:fold:job', '');
    const empty = await open(createElement(JobCompany, { jobId: 'job-1', companyMeta: {} }));
    expect(button(empty.container, 'Company and role').getAttribute('aria-expanded')).toBe('false');
    const filled = await open(createElement(JobCompany, { jobId: 'job-1', companyMeta: { industry: 'Logistics' } }));
    expect(button(filled.container, 'Company and role').getAttribute('aria-expanded')).toBe('true');
  });

  it('can open and close a section while browser storage is unavailable', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage unavailable'); });
    const { container } = await open(createElement(JobPanel, {
      name: 'unavailable-storage',
      title: 'Secondary',
      defaultOpen: false,
      children: createElement('input', { 'aria-label': 'Draft' }),
    }));
    const toggle = button(container, 'Secondary');
    const draft = field(container, 'Draft');
    expect(draft.closest('[hidden]')).not.toBeNull();
    await click(toggle);
    await type(draft, 'Keep this draft');
    expect(draft.closest('[hidden]')).toBeNull();
    await click(toggle);
    expect(draft.closest('[hidden]')).not.toBeNull();
    await click(toggle);
    expect(draft.closest('[hidden]')).toBeNull();
    expect(draft.value).toBe('Keep this draft');
  });
});

describe('the status picker', () => {
  const picker = (status: 'applied' | 'interviewing' | 'rejected', undo?: { from: 'applied'; to: 'interviewing' }) =>
    createElement(StatusPicker, { jobId: 'job-1', status, undo });
  const likely = (scope: ParentNode) => [...scope.querySelectorAll('[data-likely]')].map((button) => button.textContent);
  const press = async (scope: ParentNode, label: string) => {
    await click(buttons(scope).find((button) => button.textContent === label)!);
    await settle();
  };

  it('keeps every status in its place and marks only the usual next ones', async () => {
    const view = await open(picker('applied'));
    const order = () => [...view.container.querySelectorAll('.status-pill')].map((button) => button.textContent);
    const before = order();
    expect(before).toHaveLength(7);
    expect(likely(view.container)).toEqual(['Interviewing', 'Rejected']);
    await view.rerender(picker('interviewing'));
    expect(likely(view.container)).toEqual(['Offer', 'Rejected']);
    await view.rerender(picker('rejected'));
    expect(likely(view.container)).toEqual([]);
    expect(order()).toEqual(before);
  });

  it('offers Undo for a change made here, not for one made before the page opened', async () => {
    const undo = { from: 'applied', to: 'interviewing' } as const;
    const later = await open(picker('interviewing', undo));
    expect(later.container.textContent).not.toContain('Undo');

    setStatus.mockResolvedValue(undefined);
    undoStatus.mockResolvedValue('applied');
    const view = await open(picker('applied'));
    await press(view.container, 'Interviewing');
    await view.rerender(picker('interviewing', undo));
    expect(view.container.textContent).toContain('Moved to Interviewing. Undo back to Applied.');
    await press(view.container, 'Undo');
    expect(undoStatus).toHaveBeenCalledWith('job-1', 'interviewing');
  });

  it('brings no old Undo back when the current status is pressed again', async () => {
    setStatus.mockResolvedValue(undefined);
    const view = await open(picker('interviewing', { from: 'applied', to: 'interviewing' }));
    await press(view.container, 'Interviewing');
    expect(view.container.textContent).not.toContain('Undo');
  });

  it('offers no Undo when the change did not save', async () => {
    setStatus.mockRejectedValue(new Error('offline'));
    const view = await open(picker('interviewing', { from: 'applied', to: 'interviewing' }));
    await press(view.container, 'Interviewing');
    expect(view.container.textContent).toContain('The status didn’t save.');
    expect(view.container.textContent).not.toContain('Undo');
  });
});
