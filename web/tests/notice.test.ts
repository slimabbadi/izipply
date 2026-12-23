// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NoticeProvider, useNotice } from '@/components/notice';
import { buttons, click, mount } from './fixtures/dom';

let mounted: Awaited<ReturnType<typeof mount>> | undefined;

function Trigger({ undo, failed }: { undo?: () => void; failed?: boolean }) {
  const show = useNotice();
  return createElement('button', { type: 'button', id: 'go', onClick: () => show('Saved.', undo, { failed }) }, 'go');
}

async function toast(props: Parameters<typeof Trigger>[0]) {
  mounted = await mount(createElement(NoticeProvider, null, createElement(Trigger, props)));
  await click(mounted.container.querySelector('#go')!);
  return mounted.container;
}

const elapse = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const names = (container: ParentNode) => buttons(container).map((b) => b.textContent);

beforeEach(() => vi.useFakeTimers());
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  vi.useRealTimers();
});

describe('the toast', () => {
  it('keeps an Undo up past 10 seconds, with a way to dismiss it (WCAG 2.2.1)', async () => {
    const container = await toast({ undo: vi.fn() });
    await elapse(60_000);
    expect(container.querySelector('.toast')?.textContent).toContain('Saved.');
    expect(names(container)).toEqual(expect.arrayContaining(['Undo', 'Dismiss']));
    await click(buttons(container).find((b) => b.textContent === 'Dismiss')!);
    expect(container.querySelector('.toast')).toBeNull();
  });

  it('runs the Undo and closes', async () => {
    const undo = vi.fn();
    const container = await toast({ undo });
    await click(buttons(container).find((b) => b.textContent === 'Undo')!);
    expect(undo).toHaveBeenCalledOnce();
    expect(container.querySelector('.toast')).toBeNull();
  });

  it.each(['Undo', 'Dismiss'])('returns the keyboard focus to where it came from after %s', async (name) => {
    const container = await toast({ undo: vi.fn() });
    const go = container.querySelector<HTMLElement>('#go')!;
    go.focus();
    const button = buttons(container).find((b) => b.textContent === name)!;
    button.focus();
    await click(button);
    expect(container.querySelector('.toast')).toBeNull();
    expect(document.activeElement).toBe(go);
  });

  it('keeps a failure up until it is dismissed', async () => {
    const container = await toast({ failed: true });
    await elapse(60_000);
    expect(container.querySelector('.toast')).not.toBeNull();
  });

  it('clears a plain confirmation after 10 seconds', async () => {
    const container = await toast({});
    await elapse(9_000);
    expect(container.querySelector('.toast')).not.toBeNull();
    await elapse(1_500);
    expect(container.querySelector('.toast')).toBeNull();
  });
});
