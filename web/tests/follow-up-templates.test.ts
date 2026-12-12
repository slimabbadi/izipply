// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { redirect } from 'next/navigation';
import { FollowUpTemplatesForm } from '@/components/follow-up-templates';
import { keepDraft } from '@/lib/keep-draft';
import { DEFAULT_FOLLOW_UP_TEMPLATES } from '@/lib/templates';
import type { TemplatesSaveResult } from '@/lib/templates';
import { mount, submit, type } from './fixtures/dom';

const saveAction = vi.hoisted(() => vi.fn());

vi.mock('@/lib/actions', () => ({ saveTemplatesAction: saveAction }));

const languages = (container: HTMLElement) => [...container.querySelectorAll('fieldset')];

beforeEach(() => {
  saveAction.mockReset();
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('editing the follow-up templates', () => {
  it('keeps what the owner typed when the save is refused, and shows what to fix', async () => {
    saveAction.mockResolvedValueOnce({
      ok: false,
      message: 'Check the highlighted template fields.',
      issues: { 'de.subject': 'Keep this line to 200 characters or fewer.' },
    });
    const { container } = await mount(createElement(FollowUpTemplatesForm, { initial: DEFAULT_FOLLOW_UP_TEMPLATES }));
    const [german] = languages(container);

    await type(german!.querySelector('input')!, 'Rückfrage, neu formuliert');
    await submit(container.querySelector('form')!);

    expect(german!.querySelector('input')!.value).toBe('Rückfrage, neu formuliert');
    expect(container.textContent).toContain('Check the highlighted template fields.');
    expect(container.textContent).toContain('Keep this line to 200 characters or fewer.');
    expect(german!.querySelector('input')!.getAttribute('aria-invalid')).toBe('true');
  });

  it('shows exactly what was stored after a save', async () => {
    const stored = {
      de: { subject: 'Rückfrage', body: 'Guten Tag.' },
      en: { subject: 'Following up', body: 'Hello.' },
    };
    saveAction.mockResolvedValueOnce({ ok: true, value: stored });
    const { container } = await mount(createElement(FollowUpTemplatesForm, { initial: DEFAULT_FOLLOW_UP_TEMPLATES }));

    await submit(container.querySelector('form')!);

    const [german, english] = languages(container);
    expect(container.textContent).toContain('Saved.');
    expect(german!.querySelector('input')!.value).toBe('Rückfrage');
    expect(german!.querySelector('textarea')!.value).toBe('Guten Tag.');
    expect(english!.querySelector('input')!.value).toBe('Following up');
  });

  it('keeps the draft and its Save button when the save itself fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('connect ECONNREFUSED 10.0.0.5:5432');
    saveAction.mockRejectedValueOnce(failure);
    const { container } = await mount(createElement(FollowUpTemplatesForm, { initial: DEFAULT_FOLLOW_UP_TEMPLATES }));
    const subject = languages(container)[0]!.querySelector('input')!;

    await type(subject, 'Do not lose this');
    await submit(container.querySelector('form')!);

    expect(subject.isConnected).toBe(true);
    expect(subject.value).toBe('Do not lose this');
    expect(container.textContent).toContain('That didn’t save. Check your connection and try again.');
    expect(container.textContent).not.toContain('ECONNREFUSED');
    expect(logged).toHaveBeenCalledWith(failure);
    expect(container.querySelector('button[type="submit"]')).toHaveProperty('disabled', false);
  });

  it('lets the redirect to sign-in through instead of calling it a failed save', async () => {
    const signedOut = await (async () => {
      try {
        redirect('/sign-in');
      } catch (error) {
        return error;
      }
    })();

    await expect(keepDraft(Promise.reject(signedOut), 'failed')).rejects.toBe(signedOut);
  });

  it('saves imported templates for the fields the owner did not touch', async () => {
    const imported = {
      de: { subject: 'Importierter Betreff', body: 'Importierter Text.' },
      en: { subject: 'Imported subject', body: 'Imported text.' },
    };
    saveAction.mockResolvedValue({ ok: true, value: imported });
    const { container, rerender } = await mount(createElement(FollowUpTemplatesForm, { initial: DEFAULT_FOLLOW_UP_TEMPLATES }));
    const [german, english] = languages(container);
    await type(english!.querySelector('input')!, 'Typed before the import');

    // The import refreshes the page, which hands the form what is stored now.
    await rerender(createElement(FollowUpTemplatesForm, { initial: imported }));
    expect(german!.querySelector('textarea')!.value).toBe('Importierter Text.');
    expect(english!.querySelector('input')!.value).toBe('Typed before the import');

    await type(german!.querySelector('input')!, 'Mein Betreff');
    await submit(container.querySelector('form')!);

    const sent = saveAction.mock.calls[0]![1] as FormData;
    expect(Object.fromEntries([...sent].filter(([name]) => !name.startsWith('$')))).toEqual({
      'de.subject': 'Mein Betreff',
      'de.body': 'Importierter Text.',
      'en.subject': 'Typed before the import',
      'en.body': 'Imported text.',
    });
  });

  it('does not overwrite text typed while the save is still pending', async () => {
    let finishSave!: (value: TemplatesSaveResult) => void;
    saveAction.mockReturnValueOnce(new Promise((resolve) => { finishSave = resolve; }));
    const { container } = await mount(createElement(FollowUpTemplatesForm, { initial: DEFAULT_FOLLOW_UP_TEMPLATES }));
    const german = languages(container)[0]!;
    const subject = german.querySelector('input')!;

    await type(subject, 'Sent with the save');
    await submit(container.querySelector('form')!);
    expect(saveAction).toHaveBeenCalledTimes(1);

    await type(subject, 'Typed while it was saving');
    await act(async () => {
      finishSave({
        ok: true,
        value: { de: { subject: 'Sent with the save', body: 'Stored body.' }, en: DEFAULT_FOLLOW_UP_TEMPLATES.en },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(german.querySelector('input')!.value).toBe('Typed while it was saving');
  });
});
