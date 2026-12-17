import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testDatabase } from './fixtures/database';
import { sortingSettings } from '@/lib/judge';
import { homeLayout } from '@/lib/home';
import { DEFAULT_HOME_WIDGETS, HOME_WIDGET_IDS, defaultHomeLayout } from '@/lib/home-layout';
import { emptyWordRules } from '@/lib/word-rules';

// The boundaries are mocked (who is signed in, Next's cache); the database and the action are real.
const requireOwner = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());
const db = testDatabase();
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/auth', () => ({ requireOwner, getAuth: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return db; } }));

const { saveSortingSettingsAction, saveHomeLayoutAction, resetHomeLayoutAction, setHomeRangeAction, setHomeRangeFormAction } = await import('@/lib/actions');

const input = (over: Record<string, unknown> = {}) => ({
  judge: 'words',
  wordMatchingEnabled: true,
  wordRules: { ...emptyWordRules(), excludePhrases: ['Zusage'] },
  ...over,
});

describe('saving the sorting settings', () => {
  beforeEach(() => {
    requireOwner.mockReset().mockResolvedValue(undefined);
    revalidatePath.mockReset();
  });

  it('stops a stranger before anything changes', async () => {
    requireOwner.mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(saveSortingSettingsAction(input())).rejects.toThrow('NEXT_REDIRECT');
    expect((await sortingSettings(db)).wordRules.excludePhrases).toEqual([]);
  });

  it('refuses no model and no word matching, without writing or refreshing', async () => {
    expect(await saveSortingSettingsAction(input({ wordMatchingEnabled: false }))).toMatchObject({ ok: false });
    expect(await sortingSettings(db)).toMatchObject({ wordMatchingEnabled: true, wordRules: emptyWordRules() });
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('refuses a request that isn’t the form’s', async () => {
    for (const bad of [null, {}, input({ judge: 'gpt' }), input({ wordRules: { excludePhrases: 'Zusage' } })]) {
      expect(await saveSortingSettingsAction(bad)).toMatchObject({ ok: false });
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('saves and refreshes the pages', async () => {
    expect(await saveSortingSettingsAction(input())).toMatchObject({ ok: true });
    expect((await sortingSettings(db)).wordRules.excludePhrases).toEqual(['Zusage']);
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout');
  });
});

describe('saving the Home layout', () => {
  const layout = {
    widgets: [
      { id: 'events', on: false },
      { id: 'replies', on: true },
    ],
    range: 7,
  };

  beforeEach(() => {
    requireOwner.mockReset().mockResolvedValue(undefined);
    revalidatePath.mockReset();
  });

  it('stops a stranger before anything changes', async () => {
    requireOwner.mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(saveHomeLayoutAction(layout)).rejects.toThrow('NEXT_REDIRECT');
    await expect(resetHomeLayoutAction()).rejects.toThrow('NEXT_REDIRECT');
    await expect(setHomeRangeAction(1)).rejects.toThrow('NEXT_REDIRECT');
    const form = new FormData();
    form.set('range', '7');
    await expect(setHomeRangeFormAction(null, form)).rejects.toThrow('NEXT_REDIRECT');
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('saves hidden widgets and order, appends missing widgets, and refreshes', async () => {
    const result = await saveHomeLayoutAction(layout);
    expect(result).toMatchObject({ ok: true, layout: { range: 7 } });
    const saved = await homeLayout(db);
    expect(saved.widgets[0]).toEqual({ id: 'events', on: false });
    expect(saved.widgets[1]).toEqual({ id: 'replies', on: true });
    const missing = HOME_WIDGET_IDS.filter((id) => id !== 'events' && id !== 'replies');
    expect(saved.widgets.slice(2).map((widget) => widget.id)).toEqual(missing);
    expect(saved.widgets.slice(2).map((widget) => widget.on)).toEqual(missing.map((id) => DEFAULT_HOME_WIDGETS[id]));
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout');
  });

  it('refuses a request that is not a layout and refreshes nothing', async () => {
    for (const bad of [null, {}, { widgets: 'nope' }]) {
      expect(await saveHomeLayoutAction(bad)).toMatchObject({ ok: false });
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('changes only the recent-events range and resets to defaults', async () => {
    await saveHomeLayoutAction(layout);
    expect(await setHomeRangeAction(1)).toMatchObject({ ok: true, layout: { range: 1 } });
    expect((await homeLayout(db)).widgets[0]).toEqual({ id: 'events', on: false });
    expect(await setHomeRangeAction(2)).toMatchObject({ ok: false });
    const form = new FormData();
    form.set('range', '7');
    expect(await setHomeRangeFormAction(null, form)).toMatchObject({ ok: true, layout: { range: 7 } });
    expect((await homeLayout(db)).range).toBe(7);
    const bad = new FormData();
    bad.set('range', '2');
    expect(await setHomeRangeFormAction(null, bad)).toEqual({ ok: false, message: 'Choose 1, 3 or 7 days.' });
    expect((await homeLayout(db)).range).toBe(7);

    const reset = await resetHomeLayoutAction();
    expect(reset).toMatchObject({ ok: true, layout: { range: 3 } });
    const restored = await homeLayout(db);
    expect(restored.widgets).toEqual(defaultHomeLayout().widgets);
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout');
  });
});
