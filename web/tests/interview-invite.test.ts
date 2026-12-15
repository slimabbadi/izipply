// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InterviewInvite } from '@/components/interview-invite';
import type { InvitationView } from '@/lib/invitation-view';
import { buttons, click, mount, settle } from './fixtures/dom';

const actions = vi.hoisted(() => ({
  addInvitationAction: vi.fn(),
  updateInvitationAction: vi.fn(),
  removeInvitationAction: vi.fn(),
  dismissInvitationAction: vi.fn(),
}));
vi.mock('@/lib/actions', () => actions);

const base: InvitationView = {
  uid: 'uid-1@example.test',
  messageId: 'mail-1',
  sequence: 2,
  kind: 'add',
  title: 'Interview with Acme',
  who: 'Anna Weber',
  day: '2026-12-15',
  time: '14:30',
  when: 'Tue 15 Dec, 14:30',
  calendarHref: '/calendar?date=2026-12-15',
};

let mounted: Awaited<ReturnType<typeof mount>>[] = [];
const open = async (over: Partial<InvitationView> = {}, onDone?: () => void) => {
  const view = await mount(createElement(InterviewInvite, { invite: { ...base, ...over }, onDone }));
  mounted.push(view);
  return view;
};
const button = (container: ParentNode, name: string) => {
  const found = buttons(container).find((item) => item.textContent?.trim() === name);
  if (!found) throw new Error(`No button named ${name}.`);
  return found;
};

beforeEach(() => {
  for (const action of Object.values(actions)) action.mockReset();
});
afterEach(async () => {
  for (const view of mounted) await view.unmount();
  mounted = [];
  document.body.innerHTML = '';
});

describe('the interview invitation line', () => {
  it('shows the day, time and sender, and adds only when clicked', async () => {
    actions.addInvitationAction.mockResolvedValue({ ok: true });
    const done = vi.fn();
    const { container } = await open({}, done);
    expect(container.textContent).toContain('Tue 15 Dec, 14:30');
    expect(container.textContent).toContain('Anna Weber');
    expect(container.textContent).toContain('Interview with Acme');
    expect(actions.addInvitationAction).not.toHaveBeenCalled();

    await click(button(container, 'Add to calendar'));
    await settle();
    expect(actions.addInvitationAction).toHaveBeenCalledWith({ uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 2 });
    expect(done).toHaveBeenCalled();
  });

  it('shows the error beside the buttons and keeps them usable after a failure', async () => {
    actions.addInvitationAction.mockResolvedValueOnce({ ok: false, message: 'This invitation changed. Check the newer email.' });
    const { container } = await open();
    await click(button(container, 'Add to calendar'));
    await settle();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('This invitation changed. Check the newer email.');
    expect(button(container, 'Add to calendar').disabled).toBe(false);

    actions.addInvitationAction.mockRejectedValueOnce(new Error('offline'));
    await click(button(container, 'Add to calendar'));
    await settle();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('That didn’t save. Check your connection and try again.');
  });

  it('sends one request for a fast double click', async () => {
    let answer: (value: { ok: true }) => void = () => {};
    actions.addInvitationAction.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const { container } = await open();
    const add = button(container, 'Add to calendar');
    await click(add);
    await click(add);
    expect(actions.addInvitationAction).toHaveBeenCalledTimes(1);
    answer({ ok: true });
    await settle();
  });

  it('dismisses without touching the schedule', async () => {
    actions.dismissInvitationAction.mockResolvedValue({ ok: true });
    const { container } = await open();
    await click(button(container, 'Dismiss'));
    await settle();
    expect(actions.dismissInvitationAction).toHaveBeenCalledWith({ uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 2 });
    expect(actions.addInvitationAction).not.toHaveBeenCalled();
  });

  it('offers Update the time with both times, and Remove from calendar for a cancellation', async () => {
    actions.updateInvitationAction.mockResolvedValue({ ok: true });
    const update = await open({
      kind: 'update', day: '2026-12-15', time: '17:30', when: 'Tue 15 Dec, 17:30',
      scheduledDay: '2026-12-14', scheduledTime: '09:00', scheduledWhen: 'Mon 14 Dec, 09:00', edited: true,
    });
    expect(update.container.textContent).toContain('New interview time: Tue 15 Dec, 17:30');
    expect(update.container.textContent).toContain('You changed this on your calendar: Mon 14 Dec, 09:00');
    await click(button(update.container, 'Update the time'));
    await settle();
    expect(actions.updateInvitationAction).toHaveBeenCalledWith({ uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 2 });

    actions.removeInvitationAction.mockResolvedValue({ ok: true });
    const remove = await open({
      kind: 'remove', when: 'Tue 15 Dec, 14:30', scheduledWhen: 'Tue 15 Dec, 14:30',
    });
    expect(remove.container.textContent).toContain('Cancelled interview: Tue 15 Dec, 14:30');
    await click(button(remove.container, 'Remove from calendar'));
    await settle();
    expect(actions.removeInvitationAction).toHaveBeenCalledWith({ uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 2 });
  });

  it('says a cancellation would remove an entry the owner made, and shows its notes first', async () => {
    actions.removeInvitationAction.mockResolvedValue({ ok: true });
    const remove = await open({
      kind: 'remove', when: 'Tue 15 Dec, 14:30', scheduledWhen: 'Tue 15 Dec, 14:30',
      ownEntry: true, notes: 'Bring portfolio and references',
    });
    expect(remove.container.textContent).toContain('Cancelled interview: Tue 15 Dec, 14:30');
    expect(remove.container.textContent).toContain('This is an entry you made yourself on your calendar: Tue 15 Dec, 14:30');
    expect(remove.container.textContent).toContain('Bring portfolio and references');
    await click(button(remove.container, 'Remove from calendar'));
    await settle();
    expect(actions.removeInvitationAction).toHaveBeenCalledWith({ uid: 'uid-1@example.test', messageId: 'mail-1', sequence: 2 });
  });

  it('says when it is added and links to that day in Calendar, with no action buttons', async () => {
    const { container } = await open({ kind: 'added', scheduledWhen: undefined });
    expect(container.textContent).toContain('Added to your calendar');
    expect(container.textContent).toContain('Tue 15 Dec, 14:30');
    const link = container.querySelector<HTMLAnchorElement>('a');
    expect(link?.textContent).toBe('Open in Calendar');
    expect(link?.getAttribute('href')).toBe('/calendar?date=2026-12-15');
    expect(buttons(container)).toEqual([]);
  });
});
