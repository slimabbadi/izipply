import { beforeEach, describe, expect, it, vi } from 'vitest';
import { testDatabase } from './fixtures/database';
import { sortingSettings } from '@/lib/judge';
import { emptyWordRules } from '@/lib/word-rules';

// The boundaries are mocked (who is signed in, Next's cache); the database and the action are real.
const requireOwner = vi.hoisted(() => vi.fn());
const revalidatePath = vi.hoisted(() => vi.fn());
const db = testDatabase();
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/auth', () => ({ requireOwner, getAuth: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return db; } }));

const { saveSortingSettingsAction } = await import('@/lib/actions');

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
