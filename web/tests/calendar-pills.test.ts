// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Calendar } from '@/components/calendar';
import { ALL_CALENDAR_FILTERS } from '@/lib/calendar-view';
import type { CalendarFilter, CalendarItem } from '@/lib/calendar-view';
import { buttons, click, mount, settle } from './fixtures/dom';

const inviteActions = vi.hoisted(() => ({
  addInvitationAction: vi.fn(), updateInvitationAction: vi.fn(), removeInvitationAction: vi.fn(), dismissInvitationAction: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/lib/actions', () => ({
  addActivityAction: vi.fn(), addCalendarEntryAction: vi.fn(), completeActivityAction: vi.fn(),
  deleteActivityAction: vi.fn(), deleteCalendarEntryAction: vi.fn(), reopenActivityAction: vi.fn(),
  saveActivityAction: vi.fn(), saveCalendarEntryAction: vi.fn(),
  ...inviteActions,
}));

let mounted: Awaited<ReturnType<typeof mount>>[] = [];

const job = {
  jobId: 'job-1', jobName: 'Acme · Developer', jobCompany: 'Acme', jobRole: 'Developer',
};

const item = (over: Partial<CalendarItem> & Pick<CalendarItem, 'key' | 'type' | 'title'>): CalendarItem => ({
  day: '2026-12-15', time: null, source: 'derived', ...over,
});

const status = (next: 'interviewing' | 'offer' | 'rejected' | 'withdrawn', title: string): CalendarItem =>
  item({ key: `status:${next}`, type: 'status', title, status: next, ...job });

const items: CalendarItem[] = [
  item({ key: 'applied:1', type: 'applied', title: 'Applied', status: 'applied', ...job }),
  item({ key: 'activity:1', type: 'interview', title: 'Interview', time: '14:30', source: 'activity', ...job }),
  status('interviewing', 'Interviewing'),
  status('offer', 'Offer'),
  status('rejected', 'Rejected'),
  status('withdrawn', 'Withdrawn'),
  item({ key: 'email:1', type: 'email', title: 'Interview email', ...job }),
  item({ key: 'activity:2', type: 'follow-up', title: 'Follow-up', done: true, source: 'activity', ...job }),
  item({ key: 'entry:1', type: 'mine', title: 'Career fair', time: '09:00', source: 'entry' }),
];

const render = async (view: 'week' | 'list', shown: CalendarItem[] = items, filters: CalendarFilter[] = [...ALL_CALENDAR_FILTERS]) => {
  const mountedView = await mount(createElement(Calendar, {
    today: '2026-12-15',
    view,
    date: '2026-12-15',
    filters,
    items: shown,
    jobs: [{ id: 'job-1', label: 'Acme · Developer' }],
  }));
  mounted.push(mountedView);
  return mountedView;
};

const iconPath = (element: Element) => element.querySelector('svg path')?.getAttribute('d');
const pillNamed = (container: ParentNode, name: string) => {
  const pill = container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
  if (!pill) throw new Error(`No pill named ${name}`);
  return pill;
};
const chipNamed = (container: ParentNode, name: string) => {
  const chip = [...container.querySelectorAll<HTMLButtonElement>('[aria-label="Filter entries"] button')]
    .find((button) => button.textContent?.trim() === name);
  if (!chip) throw new Error(`No filter chip named ${name}`);
  return chip;
};

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  });
});

afterEach(async () => {
  for (const view of mounted) await view.unmount();
  mounted = [];
  document.body.innerHTML = '';
});

describe('calendar pills and filter legend', () => {
  it('leads with the company, shows a full name and tooltip, and uses the filter chips as the icon legend', async () => {
    const { container } = await render('week');
    const interview = pillNamed(container, 'Interview · Acme · Developer · 14:30');
    expect(interview.getAttribute('title')).toBe('Interview · Acme · Developer · 14:30');
    expect(interview.textContent).toBe('AcmeDeveloper14:30');
    const text = interview.textContent ?? '';
    expect(text.indexOf('Acme')).toBeLessThan(text.indexOf('Developer'));
    expect(text.indexOf('Developer')).toBeLessThan(text.indexOf('14:30'));
    expect(iconPath(interview)).toBe(iconPath(chipNamed(container, 'Interviews')));
    expect(iconPath(pillNamed(container, 'Applied · Acme · Developer'))).toBe(iconPath(chipNamed(container, 'Applied')));
    expect(iconPath(pillNamed(container, 'Interview email · Acme · Developer'))).toBe(iconPath(chipNamed(container, 'Emails')));

    const done = pillNamed(container, 'Follow-up · Acme · Developer · Done');
    expect(done.getAttribute('title')).toBe('Follow-up · Acme · Developer · Done');
    const own = pillNamed(container, 'My entry · Career fair · 09:00');
    expect(own.getAttribute('title')).toBe('My entry · Career fair · 09:00');
    expect(own.textContent).toContain('Career fair');
  });

  it('gives interviewing, offer, rejected and withdrawn status changes distinct icons without colour', async () => {
    const { container } = await render('week');
    const names = [
      ['Interviewing', 'Interviewing · Acme · Developer'],
      ['Offer', 'Offer · Acme · Developer'],
      ['Rejected', 'Rejected · Acme · Developer'],
      ['Withdrawn', 'Withdrawn · Acme · Developer'],
    ] as const;
    const paths = names.map(([, name]) => iconPath(pillNamed(container, name)));
    expect(paths.every(Boolean)).toBe(true);
    expect(new Set(paths).size).toBe(4);
    expect(iconPath(chipNamed(container, 'Status changes'))).toBeTruthy();
  });

  it('keeps the text type label in list view and calls the email item Interview email', async () => {
    const { container } = await render('list');
    expect(container.textContent).toContain('Interview email');
    expect(container.textContent).toContain('Status changes');
    const emailRow = [...container.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Interview email'));
    expect(emailRow?.textContent).toContain('Emails');
  });

  it('opens the email detail with the Interview email name and keeps the text type label', async () => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function showModal(this: HTMLDialogElement) { this.open = true; } });
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function close(this: HTMLDialogElement) { this.open = false; } });
    const { container } = await render('week');
    await click(pillNamed(container, 'Interview email · Acme · Developer'));
    const dialog = container.querySelector('dialog');
    expect(dialog?.querySelector('h2')?.textContent).toBe('Interview email');
    expect(dialog?.textContent).toContain('Emails');
  });

  it('shows a pending invitation as Suggested, follows the Interviews filter, and offers its actions in the detail dialog', async () => {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function showModal(this: HTMLDialogElement) { this.open = true; } });
    Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function close(this: HTMLDialogElement) { this.open = false; } });
    inviteActions.addInvitationAction.mockResolvedValue({ ok: true });
    const invitation = {
      uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 0, kind: 'add' as const,
      title: 'Interview with Acme', who: 'Anna Weber', day: '2026-12-15', time: '14:30',
      when: 'Tue 15 Dec, 14:30', calendarHref: '/calendar?date=2026-12-15',
    };
    const suggested = item({
      key: 'invitation:uid-1@example.test', type: 'interview', title: 'Interview with Acme', time: '14:30',
      source: 'invitation', suggested: true, invitation, ...job,
    });

    // Hidden when the Interviews filter is off, shown when it is on.
    const filtered = await render('week', [suggested], ['applied']);
    expect(filtered.container.querySelector('[data-suggested]')).toBeNull();
    const { container } = await render('week', [suggested]);
    const pill = container.querySelector<HTMLButtonElement>('button[data-suggested]')!;
    const full = 'Suggested · Interview with Acme · Acme · Developer · 14:30';
    expect(pill.getAttribute('aria-label')).toBe(full);
    expect(pill.getAttribute('title')).toBe(full);
    expect(pill.textContent).toContain('Acme');
    expect(pill.textContent).toContain('14:30');
    expect(pill.textContent).not.toContain('Suggested');
    expect([...pill.querySelectorAll('[aria-hidden="true"]')].some((node) => node.textContent === '?')).toBe(true);

    // List view keeps the full Suggested wording beside the company.
    const list = await render('list', [suggested]);
    const row = [...list.container.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Suggested · Interview with Acme'));
    expect(row?.textContent).toContain('Acme');

    await click(pill);
    const dialog = container.querySelector('dialog')!;
    expect(dialog.textContent).toContain('Suggested');
    expect(dialog.textContent).toContain('Tue 15 Dec, 14:30');
    expect(buttons(dialog).map((button) => button.textContent?.trim())).toEqual(
      expect.arrayContaining(['Add to calendar', 'Dismiss']),
    );
    await click(buttons(dialog).find((button) => button.textContent?.trim() === 'Add to calendar')!);
    await settle();
    expect(inviteActions.addInvitationAction).toHaveBeenCalledWith({ uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 0 });
    expect(container.querySelector('dialog')).toBeNull();
  });
});
