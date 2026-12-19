// @vitest-environment jsdom
// The Trash list: what a job with neither a company nor a role is called, on screen and in what it says after an action.
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Trash, type TrashRow } from '@/components/trash';
import { buttons, click, mount, settle } from './fixtures/dom';

const restore = vi.hoisted(() => vi.fn());
vi.mock('@/lib/actions', () => ({ restoreTrashAction: restore, purgeTrashAction: vi.fn(), emptyTrashAction: vi.fn() }));

const row = (over: Partial<TrashRow> = {}): TrashRow => ({
  id: 'a', company: '', title: '', status: 'saved', when: '14 Dec 2026', daysLeft: 90, ...over,
});
let view: Awaited<ReturnType<typeof mount>> | undefined;
afterEach(async () => {
  await view?.unmount();
  view = undefined;
  restore.mockReset();
});

describe('Trash', () => {
  it('names a job saved with a link only, in its card and in what the page says after a restore', async () => {
    restore.mockResolvedValue(true);
    view = await mount(createElement(Trash, { description: 'Deleted jobs stay here.', rows: [row()] }));

    const card = view.container.querySelector('[data-trash-row]')!;
    expect(card.getAttribute('aria-label')).toBe('Untitled job');
    expect(card.querySelector('h2')!.textContent).toBe('Untitled job');

    await click(buttons(view.container).find((button) => button.textContent === 'Restore')!);
    await settle();
    expect(view.container.querySelector('[role="status"]')!.textContent).toBe('Untitled job is back on the board.');
  });

  it('shows the company and the role of a job that has both, and the role alone when it has no company', async () => {
    view = await mount(createElement(Trash, { description: 'Deleted jobs stay here.', rows: [row({ id: 'b', company: 'Acme', title: 'Developer' }), row({ id: 'c', title: 'Designer' })] }));

    const cards = [...view.container.querySelectorAll('[data-trash-row]')];
    expect(cards.map((card) => card.getAttribute('aria-label'))).toEqual(['Acme', 'Designer']);
    expect(cards.map((card) => card.querySelector('h2')!.textContent)).toEqual(['Acme', 'Designer']);
    expect(cards.map((card) => card.querySelector('[data-role]')?.textContent ?? null)).toEqual(['Developer', null]);
  });
});
