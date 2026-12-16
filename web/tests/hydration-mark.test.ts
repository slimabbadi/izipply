// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { HydrationMark } from '@/components/hydration-mark';
import { mount } from './fixtures/dom';

let mounted: Awaited<ReturnType<typeof mount>> | undefined;

beforeEach(() => {
  delete document.documentElement.dataset.hydrated;
});
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  delete document.documentElement.dataset.hydrated;
  document.body.querySelectorAll('[hidden][id^="S:"]').forEach((node) => node.remove());
});

describe('the hydration mark', () => {
  it('marks the document as soon as React has hydrated a page with nothing streamed', async () => {
    mounted = await mount(createElement(HydrationMark));
    expect(document.documentElement.dataset.hydrated).toBe('true');
  });

  it('waits for a page streamed under loading.tsx to be revealed before marking hydrated', async () => {
    // React streams a suspended page into a hidden staging div and swaps it in after the load event.
    const staged = document.createElement('div');
    staged.hidden = true;
    staged.id = 'S:1';
    const crumb = document.createElement('a');
    crumb.textContent = 'Jobs';
    staged.append(crumb);
    document.body.append(staged);

    mounted = await mount(createElement(HydrationMark));
    expect(document.documentElement.dataset.hydrated).toBeUndefined();

    // Hydration of the shell did not reveal the staged page; a layout read here saw no client rects.
    await act(async () => { await Promise.resolve(); });
    expect(document.documentElement.dataset.hydrated).toBeUndefined();

    await act(async () => { staged.remove(); });
    expect(document.documentElement.dataset.hydrated).toBe('true');
  });

  it('waits for a page’s own client components to hydrate before marking hydrated', async () => {
    const marker = document.createElement('span');
    marker.hidden = true;
    marker.dataset.pageHydrated = '';
    document.body.append(marker);

    mounted = await mount(createElement(HydrationMark));
    expect(document.documentElement.dataset.hydrated).toBeUndefined();

    await act(async () => { marker.dataset.ready = 'true'; });
    expect(document.documentElement.dataset.hydrated).toBe('true');
    marker.remove();
  });
});
