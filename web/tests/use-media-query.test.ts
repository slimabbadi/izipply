// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useMediaQuery } from '@/lib/use-media-query';
import { mount } from './fixtures/dom';

type Listener = () => void;
interface FakeList {
  matches: boolean;
  listeners: Set<Listener>;
  add: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
}

const matchLists = new Map<string, FakeList>();

function stubMatchMedia() {
  const matchMedia = vi.fn((query: string) => {
    let list = matchLists.get(query);
    if (!list) {
      const listeners = new Set<Listener>();
      list = {
        matches: false,
        listeners,
        add: vi.fn((_type: string, listener: Listener) => { listeners.add(listener); }),
        remove: vi.fn((_type: string, listener: Listener) => { listeners.delete(listener); }),
      };
      matchLists.set(query, list);
    }
    const current = list;
    return {
      get matches() { return current.matches; },
      media: query,
      addEventListener: current.add,
      removeEventListener: current.remove,
    } as unknown as MediaQueryList;
  });
  vi.stubGlobal('matchMedia', matchMedia);
  return matchMedia;
}

function Probe({ query, label }: { query: string; label: string }) {
  const matches = useMediaQuery(query);
  return createElement('p', null, `${label}:${matches}`);
}

const fireChange = async (list: FakeList, matches: boolean) => {
  await act(async () => {
    list.matches = matches;
    for (const listener of [...list.listeners]) listener();
  });
};

afterEach(() => {
  matchLists.clear();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useMediaQuery', () => {
  it('keeps its subscription across unrelated re-renders and resubscribes when the query changes', async () => {
    const matchMedia = stubMatchMedia();
    const phoneQuery = '(max-width: 760px)';
    const deskQuery = '(min-width: 1101px)';
    const view = await mount(createElement(Probe, { query: phoneQuery, label: 'a' }));
    const phone = matchLists.get(phoneQuery)!;
    expect(phone.add).toHaveBeenCalledTimes(1);
    expect(phone.listeners.size).toBe(1);
    expect(view.container.textContent).toBe('a:false');

    await view.rerender(createElement(Probe, { query: phoneQuery, label: 'b' }));
    expect(phone.add).toHaveBeenCalledTimes(1);
    expect(phone.remove).not.toHaveBeenCalled();
    expect(phone.listeners.size).toBe(1);

    await fireChange(phone, true);
    expect(view.container.textContent).toBe('b:true');
    expect(phone.add).toHaveBeenCalledTimes(1);
    expect(phone.remove).not.toHaveBeenCalled();

    await view.rerender(createElement(Probe, { query: deskQuery, label: 'c' }));
    const desk = matchLists.get(deskQuery)!;
    expect(phone.remove).toHaveBeenCalledTimes(1);
    expect(phone.listeners.size).toBe(0);
    expect(desk.add).toHaveBeenCalledTimes(1);
    expect(desk.listeners.size).toBe(1);
    expect(view.container.textContent).toBe('c:false');
    expect(matchMedia).toHaveBeenCalled();

    await fireChange(desk, true);
    expect(view.container.textContent).toBe('c:true');
    await view.unmount();
    expect(desk.remove).toHaveBeenCalledTimes(1);
    expect(desk.listeners.size).toBe(0);
  });
});
