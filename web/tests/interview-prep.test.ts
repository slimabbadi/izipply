// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { InterviewPrep } from '@/components/interview-prep';
import type { PrepInterview, PrepNoteView } from '@/components/interview-prep';
import { DEFAULT_FOLLOW_UP_TEMPLATES } from '@/lib/templates';
import { buttons, click, maybeByText, mount, settle, submit, type } from './fixtures/dom';

const addAction = vi.hoisted(() => vi.fn());
const saveAction = vi.hoisted(() => vi.fn());
const deleteAction = vi.hoisted(() => vi.fn());
const buildEventIcs = vi.hoisted(() => vi.fn());

vi.mock('@/lib/actions', () => ({
  addPrepNoteAction: addAction,
  savePrepNoteAction: saveAction,
  deletePrepNoteAction: deleteAction,
}));

vi.mock('@/lib/ics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ics')>();
  buildEventIcs.mockImplementation(actual.buildEventIcs);
  return { ...actual, buildEventIcs };
});

const interview: PrepInterview = {
  id: 'interview-1',
  day: '2026-12-15',
  time: '14:30',
  notes: '',
  done: false,
  label: 'Interview at 14:30',
  when: 'Tue 15 Dec',
  updatedAt: Date.parse('2026-12-10T09:00:00Z'),
};
const note = (id: string, notes: string): PrepNoteView => ({ id, notes, questions: '', when: '12 Dec 2026, 10:00' });

const props = {
  jobId: 'job-1',
  company: 'Acme GmbH',
  role: 'Senior Engineer',
  link: 'https://acme.de/jobs/1',
  location: 'Berlin',
  posting: 'We are hiring a senior engineer.',
  templates: DEFAULT_FOLLOW_UP_TEMPLATES,
  timeZone: 'Europe/Berlin',
};

const render = (over: Partial<Parameters<typeof InterviewPrep>[0]> = {}) =>
  mount(createElement(InterviewPrep, { ...props, interviews: [], notes: [], ...over }));

const fieldFor = (container: HTMLElement, label: string) => {
  const wrapper = [...container.querySelectorAll('label')].find((element) => {
    const first = element.firstElementChild;
    return first?.tagName === 'SPAN' && first.textContent?.trim() === label;
  });
  const element = wrapper?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  if (!element) throw new Error(`No field under “${label}”.`);
  return element;
};

const buttonNamed = (container: HTMLElement, name: string) => buttons(container).find((button) => button.textContent === name)!;

/** jsdom has no object URLs, and a real anchor click would try to navigate. */
function stubDownload() {
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:interview') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
}

/** The file the last download was built from. */
const downloaded = () => buildEventIcs.mock.results.at(-1)!.value as string;

beforeEach(() => {
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  addAction.mockReset();
  saveAction.mockReset();
  deleteAction.mockReset();
  buildEventIcs.mockClear();
});

/** A save whose promise rejects, as a lost connection or a server error does. */
const failure = new Error('connect ECONNREFUSED 10.0.0.5:5432');

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the prep view’s calendar export', () => {
  it('is not offered at all for a job with no scheduled interview', async () => {
    const { container } = await render();

    expect(container.textContent).toContain('No interview is scheduled');
    expect(buttons(container).filter((button) => button.textContent === 'Export .ics')).toEqual([]);
    // The rest of the preparation still works without one.
    expect(maybeByText(container, 'Your notes')).toBeTruthy();
    expect(fieldFor(container, 'Notes')).toBeTruthy();
  });

  it('carries the row’s revision into the file, not a number that resets on reload', async () => {
    const edited = { ...interview, updatedAt: Date.parse('2026-01-01T00:00:42Z') };
    stubDownload();
    const { container } = await render({ interviews: [edited] });

    await click(buttonNamed(container, 'Export .ics'));
    await click(buttonNamed(container, 'Download .ics'));

    expect(buildEventIcs).toHaveBeenCalledWith(expect.objectContaining({ sequence: 42 }));
  });

  const moved: PrepInterview = {
    ...interview,
    day: '2026-12-18',
    time: '16:00',
    notes: 'Ask for Sam at reception.',
    label: 'Interview at 16:00',
    when: 'Fri 18 Dec',
    updatedAt: interview.updatedAt + 3_600_000,
  };

  it('keeps the owner’s title and description when a refresh brings a reschedule', async () => {
    stubDownload();
    const { container, rerender } = await render({ interviews: [interview] });
    await click(buttonNamed(container, 'Export .ics'));
    await type(fieldFor(container, 'Event title'), 'Acme: second round');
    await type(fieldFor(container, 'Description'), 'Bring the portfolio.');

    await rerender(createElement(InterviewPrep, { ...props, interviews: [moved], notes: [] }));

    expect(fieldFor(container, 'Event title')).toHaveProperty('value', 'Acme: second round');
    expect(fieldFor(container, 'Description')).toHaveProperty('value', 'Bring the portfolio.');
    expect(fieldFor(container, 'Date')).toHaveProperty('value', '2026-12-18');
    expect(fieldFor(container, 'Starts')).toHaveProperty('value', '16:00');
    expect(fieldFor(container, 'Ends')).toHaveProperty('value', '17:00');
    await click(buttonNamed(container, 'Download .ics'));
    expect(downloaded()).toContain('DTSTART:20261218T150000Z\r\n');
    expect(downloaded()).toContain('SUMMARY:Acme: second round\r\n');
    expect(downloaded()).toContain('DESCRIPTION:Bring the portfolio.\r\n');
  });

  it('shows new schedule notes in a description the owner has not touched', async () => {
    stubDownload();
    const before = { ...interview, notes: 'Room 2.' };
    const { container, rerender } = await render({ interviews: [before] });
    await click(buttonNamed(container, 'Export .ics'));
    expect(fieldFor(container, 'Description')).toHaveProperty('value', 'Room 2.');

    await rerender(createElement(InterviewPrep, { ...props, interviews: [{ ...before, notes: 'Room 5 instead.' }], notes: [] }));

    expect(fieldFor(container, 'Description')).toHaveProperty('value', 'Room 5 instead.');
    await click(buttonNamed(container, 'Download .ics'));
    expect(downloaded()).toContain('DESCRIPTION:Room 5 instead.\r\n');
  });

  it('offers the editable event form once an interview exists', async () => {
    const { container } = await render({ interviews: [interview] });
    const exportButton = buttons(container).find((button) => button.textContent === 'Export .ics')!;
    expect(exportButton).toBeTruthy();
    expect(maybeByText(container, 'Download .ics')).toBeUndefined();

    await click(exportButton);

    expect(maybeByText(container, 'Download .ics')).toBeTruthy();
    expect(fieldFor(container, 'Event title')).toHaveProperty('value', 'Interview for Senior Engineer at Acme GmbH');
    expect(fieldFor(container, 'Location')).toHaveProperty('value', 'Berlin');
  });
});

describe('the prep view’s notes', () => {
  it('keeps a typed note when the server refuses it, and clears it after a save', async () => {
    addAction.mockResolvedValueOnce({ message: 'Write a note or a question first.' });
    const { container } = await render();
    const form = container.querySelector('form')!;
    const notes = fieldFor(container, 'Notes');

    await type(notes, 'Ask about on-call');
    await submit(form);

    expect(container.textContent).toContain('Write a note or a question first.');
    expect(fieldFor(container, 'Notes')).toHaveProperty('value', 'Ask about on-call');

    addAction.mockResolvedValueOnce({ message: 'Saved.' });
    await submit(form);
    expect(fieldFor(container, 'Notes')).toHaveProperty('value', '');
  });

  it('keeps notes typed while a save is still pending', async () => {
    let finishSave!: (value: { message: string }) => void;
    addAction.mockReturnValueOnce(new Promise((resolve) => { finishSave = resolve; }));
    const { container } = await render();
    const form = container.querySelector('form')!;

    await type(fieldFor(container, 'Notes'), 'Sent with the save');
    await submit(form);
    expect(addAction).toHaveBeenCalledTimes(1);

    await type(fieldFor(container, 'Notes'), 'Typed while it was saving');
    await act(async () => {
      finishSave({ message: 'Saved.' });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(fieldFor(container, 'Notes')).toHaveProperty('value', 'Typed while it was saving');
  });

  it('keeps an edited note open when it changes while its save is pending', async () => {
    let finishSave!: (value: { message: string }) => void;
    saveAction.mockReturnValueOnce(new Promise((resolve) => { finishSave = resolve; }));
    const { container } = await render({ notes: [note('n1', 'First round')] });

    await click(buttons(container).find((button) => button.textContent === 'Edit')!);
    const editForm = [...container.querySelectorAll('form')].find((form) => form.textContent?.includes('Save changes'))!;
    const notes = editForm.querySelector('textarea')!;
    await type(notes, 'Sent with the save');
    await submit(editForm);
    await type(notes, 'Typed while it was saving');

    await act(async () => {
      finishSave({ message: 'Updated.' });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const stillEditing = [...container.querySelectorAll('form')].find((form) => form.textContent?.includes('Save changes'));
    expect(stillEditing).toBeTruthy();
    expect(stillEditing!.querySelector('textarea')).toHaveProperty('value', 'Typed while it was saving');
  });

  it('does not clear an unsaved draft when another note is deleted', async () => {
    deleteAction.mockResolvedValue(undefined);
    const { container, rerender } = await render({ notes: [note('n1', 'First round'), note('n2', 'Second round')] });

    await type(fieldFor(container, 'Notes'), 'Draft for the next interview');
    const deletes = buttons(container).filter((button) => button.textContent === 'Delete');
    expect(deletes).toHaveLength(2);
    await click(deletes[1]!);
    await settle();

    // The server page comes back with one note fewer, as it would after the delete.
    await rerender(createElement(InterviewPrep, { ...props, interviews: [], notes: [note('n1', 'First round')] }));

    expect(fieldFor(container, 'Notes')).toHaveProperty('value', 'Draft for the next interview');
    expect(document.body.textContent).not.toContain('Second round');
  });

  it('asks before an edited draft is replaced by another language', async () => {
    const { container } = await render();
    const confirm = vi.mocked(window.confirm);

    await click(buttons(container).find((button) => button.textContent === 'Deutsch')!);
    const message = fieldFor(container, 'Message');
    const germanSubject = fieldFor(container, 'Subject');
    expect(germanSubject).toHaveProperty('value', 'Rückfrage zu meiner Bewerbung als Senior Engineer bei Acme GmbH');

    await type(message, 'Edited by me');
    confirm.mockReturnValueOnce(false);
    await click(buttons(container).find((button) => button.textContent === 'English')!);

    expect(confirm).toHaveBeenCalledWith('Replace the message you edited with the English template?');
    expect(fieldFor(container, 'Message')).toHaveProperty('value', 'Edited by me');
    expect(fieldFor(container, 'Subject')).toHaveProperty('value', germanSubject.value);

    confirm.mockReturnValueOnce(true);
    await click(buttons(container).find((button) => button.textContent === 'English')!);
    expect(fieldFor(container, 'Subject')).toHaveProperty('value', 'Following up on my application for Senior Engineer at Acme GmbH');
    expect(fieldFor(container, 'Message')).toHaveProperty('value', expect.stringContaining('Hello,'));
  });

  it('keeps a new note and its Save button when the save itself fails, and can send it again', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    addAction.mockRejectedValueOnce(failure);
    const { container } = await render();
    const form = container.querySelector('form')!;

    await type(fieldFor(container, 'Notes'), 'Do not lose this');
    await submit(form);

    expect(container.textContent).toContain('That didn’t save. Check your connection and try again.');
    expect(container.textContent).not.toContain('ECONNREFUSED');
    expect(logged).toHaveBeenCalledWith(failure);
    expect(fieldFor(container, 'Notes')).toHaveProperty('value', 'Do not lose this');
    expect(buttonNamed(container, 'Save notes')).toHaveProperty('disabled', false);

    addAction.mockResolvedValueOnce({ message: 'Saved.' });
    await submit(form);
    expect(addAction).toHaveBeenCalledTimes(2);
    expect(fieldFor(container, 'Notes')).toHaveProperty('value', '');
  });

  it('keeps an edited note and its Save button when the save itself fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    saveAction.mockRejectedValueOnce(failure);
    const { container } = await render({ notes: [note('n1', 'First round')] });

    await click(buttonNamed(container, 'Edit'));
    const editForm = [...container.querySelectorAll('form')].find((form) => form.textContent?.includes('Save changes'))!;
    await type(editForm.querySelector('textarea')!, 'Rewritten round');
    await submit(editForm);

    expect(editForm.isConnected).toBe(true);
    expect(editForm.querySelector('textarea')).toHaveProperty('value', 'Rewritten round');
    expect(editForm.textContent).toContain('That didn’t save. Check your connection and try again.');
    expect(container.textContent).not.toContain('ECONNREFUSED');
    expect(logged).toHaveBeenCalledWith(failure);
    expect(buttonNamed(container, 'Save changes')).toHaveProperty('disabled', false);
  });

  it('keeps an edited note when its save is refused', async () => {
    saveAction.mockResolvedValueOnce({ message: 'Write a note or a question first.' });
    const { container } = await render({ notes: [note('n1', 'First round')] });

    await click(buttons(container).find((button) => button.textContent === 'Edit')!);
    const editForm = [...container.querySelectorAll('form')].find((form) => form.textContent?.includes('Save changes'))!;
    const notes = editForm.querySelector('textarea')!;
    await type(notes, 'Edited round');
    await submit(editForm);

    expect(container.textContent).toContain('Write a note or a question first.');
    expect(editForm.querySelector('textarea')).toHaveProperty('value', 'Edited round');
  });
});
