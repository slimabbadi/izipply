// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readStorage, writeStorage } from '@shared/safe-storage';
import { JOB_LAYOUT_KEY, parseJobLayout, readJobLayout, writeJobLayout } from '@/lib/job-layout';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the jobs layout kept in this browser', () => {
  it('starts on the board and remembers a choice', () => {
    expect(readJobLayout()).toBe('board');
    expect(writeJobLayout('list')).toBe(true);
    expect(readStorage('local', JOB_LAYOUT_KEY)).toBe('list');
    expect(readJobLayout()).toBe('list');
    expect(writeJobLayout('board')).toBe(true);
    expect(readJobLayout()).toBe('board');
  });

  it('reads any stored value that is not a layout as the board', () => {
    for (const bad of ['', 'LIST', 'kanban', ' list', 'list ', '{"layout":"list"}', 'null', 'undefined', '__proto__', 'constructor']) {
      writeStorage('local', JOB_LAYOUT_KEY, bad);
      expect(readJobLayout(), JSON.stringify(bad)).toBe('board');
    }
    for (const bad of [null, undefined, 7, {}, ['list'], true]) expect(parseJobLayout(bad)).toBe('board');
  });

  it('survives storage that is blocked, and says the choice did not stick', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(readJobLayout()).toBe('board');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    expect(writeJobLayout('list')).toBe(false);
  });
});
