// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { HomeRange } from '@/components/home-range';
import { mount, submit } from './fixtures/dom';

const saveRange = vi.hoisted(() => vi.fn());

vi.mock('@/lib/actions', () => ({ setHomeRangeFormAction: saveRange }));

beforeEach(() => {
  saveRange.mockReset();
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('the Recent events range control', () => {
  it('shows the failure the server action returned where the owner chose the range', async () => {
    saveRange.mockResolvedValueOnce({ ok: false, message: 'Choose 1, 3 or 7 days.' });
    const { container } = await mount(createElement(HomeRange, { range: 3 }));
    expect(container.querySelector('[role=alert]')).toBeNull();
    expect(container.querySelector('button[value="3"]')?.getAttribute('aria-pressed')).toBe('true');

    await submit(container.querySelector('form')!);
    expect(container.querySelector('[role=alert]')?.textContent).toBe('Choose 1, 3 or 7 days.');
  });

  it('keeps a failed request visible instead of losing it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('connect ECONNREFUSED 10.0.0.5:5432');
    saveRange.mockRejectedValueOnce(failure);
    const { container } = await mount(createElement(HomeRange, { range: 7 }));

    await submit(container.querySelector('form')!);
    expect(container.querySelector('[role=alert]')?.textContent).toBe('That didn’t save. Check your connection and try again.');
    expect(container.textContent).not.toContain('ECONNREFUSED');
    expect(logged).toHaveBeenCalledWith(failure);
  });
});
