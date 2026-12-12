import { expect, it, vi } from 'vitest';
import { ignoreMissingReceiver, isMissingReceiver, onRequest, sendToExtension } from '../src/lib/messaging';

it('treats only a missing content script as nothing to fill', () => {
  expect(isMissingReceiver(new Error('Could not establish connection. Receiving end does not exist.'))).toBe(true);
  expect(isMissingReceiver(new Error('Receiving end does not exist'))).toBe(true);
  // A content script that got the request and then failed, for example on a storage write.
  expect(isMissingReceiver(new Error('QUOTA_BYTES quota exceeded'))).toBe(false);
  expect(isMissingReceiver(new Error('The message port closed before a response was received.'))).toBe(false);
  expect(isMissingReceiver('Receiving end does not exist')).toBe(false);
});

it('drops the missing-receiver error and rethrows every other', async () => {
  await expect(Promise.reject(new Error('Could not establish connection. Receiving end does not exist.')).catch(ignoreMissingReceiver)).resolves.toBeUndefined();
  const failure = new Error('QUOTA_BYTES quota exceeded');
  await expect(Promise.reject(failure).catch(ignoreMissingReceiver)).rejects.toBe(failure);
});

type Listener = (message: unknown, sender: unknown, respond: (reply: unknown) => void) => unknown;
const runtime = vi.hoisted(() => ({ sendMessage: vi.fn(), onMessage: { addListener: vi.fn<(listener: Listener) => void>() } }));
vi.mock('wxt/browser', () => ({ browser: { runtime } }));

it('keeps the message channel open and reports a handler rejection through the callback', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    onRequest((message) => message === 'known' ? Promise.reject(new Error('write failed')) : undefined);
    const listener = runtime.onMessage.addListener.mock.calls.at(-1)?.[0];
    if (!listener) throw new Error('No message listener was registered');
    expect(listener('unhandled', {}, vi.fn())).toBeUndefined();
    runtime.sendMessage.mockImplementationOnce((message: unknown) => new Promise((resolve) => {
      expect(listener(message, {}, resolve)).toBe(true);
    }));
    await expect(sendToExtension('known')).rejects.toThrow('write failed');
    expect(logged).toHaveBeenCalledOnce();
  } finally {
    logged.mockRestore();
  }
});
