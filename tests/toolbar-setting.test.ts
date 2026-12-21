import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, cleanSettings } from '../src/lib/types';

describe('settings sanitizer', () => {
  it('defaults a fresh install to the side panel', () => {
    expect(DEFAULT_SETTINGS.toolbarOpens).toBe('sidepanel');
    expect(cleanSettings(undefined).toolbarOpens).toBe('sidepanel');
  });

  it('ignores the removed openSidePanelOnClick key, even when stored false or true', () => {
    for (const old of [false, true]) {
      const cleaned = cleanSettings({ ...DEFAULT_SETTINGS, openSidePanelOnClick: old });
      expect(cleaned.toolbarOpens).toBe('sidepanel');
      expect(cleaned).not.toHaveProperty('openSidePanelOnClick');
    }
  });

  it('keeps an explicit popup choice and falls back to the side panel for an unknown value', () => {
    expect(cleanSettings({ ...DEFAULT_SETTINGS, toolbarOpens: 'popup' }).toolbarOpens).toBe('popup');
    expect(cleanSettings({ ...DEFAULT_SETTINGS, toolbarOpens: 'sidepanel' }).toolbarOpens).toBe('sidepanel');
    expect(cleanSettings({ ...DEFAULT_SETTINGS, toolbarOpens: 'something' }).toolbarOpens).toBe('sidepanel');
  });

  it('drops the removed goal prompt keys and keeps the other settings', () => {
    const cleaned = cleanSettings({
      ...DEFAULT_SETTINGS,
      dailyGoal: 9,
      dailyGoalPrompt: true,
      lastGoalSeen: 123,
      toolbarOpens: 'popup',
    });
    expect(cleaned).toMatchObject({ dailyGoal: 9, toolbarOpens: 'popup' });
    expect(cleaned).not.toHaveProperty('dailyGoalPrompt');
    expect(cleaned).not.toHaveProperty('lastGoalSeen');
  });
});
