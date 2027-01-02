// @vitest-environment jsdom
// A save the server never answers must leave the Add job form, and what was typed, where they are.
import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

const spies = vi.hoisted(() => ({ addJobAction: vi.fn() }));
vi.mock('@/lib/actions', () => ({ addJobAction: spies.addJobAction, saveJobAction: vi.fn(), findSimilarJobsAction: vi.fn(async () => []) }));
vi.mock('next/navigation', () => ({ unstable_rethrow: () => undefined }));

import { JobForm } from '@/components/job-form';
import { SAVE_FAILED } from '@/lib/keep-draft';
import { mount, settle, submit, type } from './fixtures/dom';

describe('Add job', () => {
  it('keeps what was typed when the save fails, and says so', async () => {
    spies.addJobAction.mockRejectedValue(new Error('offline'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const view = await mount(createElement(JobForm, {}));
    const company = view.container.querySelector<HTMLInputElement>('input[name="company"]')!;
    const notes = view.container.querySelector<HTMLTextAreaElement>('textarea[name="notes"]')!;
    await type(company, 'Acme');
    await type(notes, 'Ask for Anna');
    await submit(view.container.querySelector('form')!);
    await settle();
    expect(view.container.textContent).toContain(SAVE_FAILED);
    expect([company.value, notes.value]).toEqual(['Acme', 'Ask for Anna']);
    logged.mockRestore();
    await view.unmount();
  });
});
