/* eslint-disable jobfill/no-direct-storage -- the test clears this browser's storage between mounts */
// @vitest-environment jsdom
import { createElement } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useDisclosure, type FoldState } from '@/lib/use-disclosure';
import { readStorage, writeStorage } from '@shared/safe-storage';
import { buttons, click, mount } from './fixtures/dom';

const stored = (key: string) => JSON.parse(readStorage('local', key) ?? '{}') as Record<string, unknown>;
const byText = (scope: ParentNode, text: string) => buttons(scope).find((button) => button.textContent?.trim() === text);

beforeEach(() => localStorage.clear());

function Probe({ id, fallback }: { id?: string; fallback?: FoldState }) {
  const disclosure = useDisclosure('probe');
  const target = id ?? 'a';
  const button = (label: string, onClick: () => void) =>
    createElement('button', { type: 'button', onClick }, label);
  return createElement('div', null,
    createElement('output', { 'data-testid': 'state' }, disclosure.stateOf(target, fallback)),
    createElement('output', { 'data-testid': 'open' }, String(disclosure.isOpen(target, false))),
    createElement('output', { 'data-testid': 'b' }, disclosure.stateOf('b')),
    button('set compact', () => disclosure.setState(target, 'compact')),
    button('set collapsed', () => disclosure.setState(target, 'collapsed')),
    button('both compact', () => disclosure.setManyStates(['a', 'b'], 'compact')),
    button('legacy close', () => disclosure.setOpen(target, false)),
    button('legacy open both', () => disclosure.setMany(['a', 'b'], true)),
  );
}
const stateOf = (container: ParentNode, id: 'state' | 'open' | 'b') =>
  container.querySelector(`[data-testid="${id}"]`)!.textContent;

describe('useDisclosure three states', () => {
  it('saves open, compact and collapsed, and bulk states together', async () => {
    const view = await mount(createElement(Probe));
    expect(stateOf(view.container, 'state')).toBe('open');
    await click(byText(view.container, 'set compact')!);
    expect(stateOf(view.container, 'state')).toBe('compact');
    expect(stateOf(view.container, 'open')).toBe('false');
    const probeKey = 'jobfill:fold:probe';
    expect(stored(probeKey)).toEqual({ a: 'compact' });

    await click(byText(view.container, 'set collapsed')!);
    expect(stateOf(view.container, 'state')).toBe('collapsed');
    expect(stored(probeKey)).toEqual({ a: 'collapsed' });

    await click(byText(view.container, 'both compact')!);
    expect(stored(probeKey)).toEqual({ a: 'compact', b: 'compact' });
    expect(stateOf(view.container, 'b')).toBe('compact');

    await click(byText(view.container, 'legacy close')!);
    expect(stateOf(view.container, 'state')).toBe('collapsed');
    expect(stored(probeKey).a).toBe('collapsed');
    await click(byText(view.container, 'legacy open both')!);
    expect(stored(probeKey)).toEqual({ a: 'open', b: 'open' });
    expect(stateOf(view.container, 'open')).toBe('true');
    await view.unmount();
  });

  it('reads older boolean entries and falls back for corrupt or unknown ones', async () => {
    writeStorage('local', 'jobfill:fold:probe', JSON.stringify({ a: true, b: false }));
    const legacy = await mount(createElement(Probe));
    expect(stateOf(legacy.container, 'state')).toBe('open');
    expect(stateOf(legacy.container, 'open')).toBe('true');
    expect(stateOf(legacy.container, 'b')).toBe('collapsed');
    await legacy.unmount();

    writeStorage('local', 'jobfill:fold:probe', JSON.stringify({ a: 'compact', b: true, bad: 'nope', nil: null, n: 3, list: [] }));
    const mixed = await mount(createElement(Probe, { id: 'bad', fallback: 'compact' }));
    expect(stateOf(mixed.container, 'state')).toBe('compact');
    expect(stateOf(mixed.container, 'b')).toBe('open');
    await mixed.unmount();

    for (const raw of ['{not json', '"string"', 'null', '[]']) {
      writeStorage('local', 'jobfill:fold:probe', raw);
      const corrupt = await mount(createElement(Probe, { fallback: 'collapsed' }));
      expect(stateOf(corrupt.container, 'state')).toBe('collapsed');
      expect(stateOf(corrupt.container, 'open')).toBe('false');
      await corrupt.unmount();
    }

    writeStorage('local', 'jobfill:fold:probe', '{"a":"compact"}');
    const repaired = await mount(createElement(Probe, { id: 'missing' }));
    await click(byText(repaired.container, 'set compact')!);
    expect(stored('jobfill:fold:probe').missing).toBe('compact');
    await repaired.unmount();
  });
});
