import { describe, expect, it, vi } from 'vitest';
import { downloadFile, hasObjectUrls } from '../src/lib/download';
import type { DownloadApi, DownloadChange } from '../src/lib/download';

function fakeDownloads(id = 7) {
  let listener: ((delta: DownloadChange) => void) | undefined;
  const addListener = vi.fn((fn: (delta: DownloadChange) => void) => { listener = fn; });
  const removeListener = vi.fn((fn: (delta: DownloadChange) => void) => {
    if (listener === fn) listener = undefined;
  });
  const download = vi.fn(async (_options: {
    url: string;
    filename: string;
    conflictAction?: 'uniquify';
    saveAs?: boolean;
  }) => id);
  const api: DownloadApi = { download, onChanged: { addListener, removeListener } };
  return {
    api,
    download,
    addListener,
    removeListener,
    emit: (delta: DownloadChange) => listener?.(delta),
    listening: () => listener !== undefined,
  };
}

function fakeUrls() {
  let next = 0;
  const blobs = new Map<string, Blob>();
  const createObjectURL = vi.fn((blob: Blob) => {
    const url = `blob:test/${++next}`;
    blobs.set(url, blob);
    return url;
  });
  const revokeObjectURL = vi.fn();
  return {
    urls: { createObjectURL, revokeObjectURL },
    createObjectURL,
    revokeObjectURL,
    blob: (url: string) => blobs.get(url)!,
  };
}

const backup = { text: '{"company":"Müller GmbH"}', type: 'application/json' };
const options = { filename: 'jobfill-backups/izipply-backup.json', conflictAction: 'uniquify' as const, saveAs: false };

describe('extension downloads', () => {
  it('uses a Blob URL when the context can create and revoke one', async () => {
    const fake = fakeDownloads();
    const urls = fakeUrls();
    await expect(downloadFile(fake.api, backup, options, urls.urls)).resolves.toBe(7);

    expect(urls.createObjectURL).toHaveBeenCalledTimes(1);
    expect(fake.download).toHaveBeenCalledWith({ url: 'blob:test/1', ...options });
    const blob = urls.blob('blob:test/1');
    expect(blob.type).toBe('application/json');
    await expect(blob.text()).resolves.toBe(backup.text);
  });

  it('falls back to a data URL in a service worker or when an object URL could not be revoked', async () => {
    const fake = fakeDownloads();
    const createObjectURL = vi.fn(() => 'blob:leaked');
    const revokeObjectURL = vi.fn();
    expect(hasObjectUrls({})).toBe(false);
    expect(hasObjectUrls({ createObjectURL })).toBe(false);
    expect(hasObjectUrls({ createObjectURL, revokeObjectURL })).toBe(true);

    for (const urls of [{}, { createObjectURL }]) {
      fake.download.mockClear();
      fake.addListener.mockClear();
      await downloadFile(fake.api, backup, options, urls);
      const sent = fake.download.mock.calls[0]![0];
      expect(sent.url.startsWith('data:application/json;base64,')).toBe(true);
      expect(Buffer.from(sent.url.split(',')[1]!, 'base64').toString('utf8')).toBe(backup.text);
      expect(fake.addListener).not.toHaveBeenCalled();
    }
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(revokeObjectURL).not.toHaveBeenCalled();
  });

  it.each([
    ['complete', { id: 7, state: { current: 'complete' } }],
    ['interrupted', { id: 7, state: { current: 'interrupted' } }],
  ] as [string, DownloadChange][])(
    'revokes the object URL and removes its listener when the download is %s',
    async (_name, terminal) => {
      const fake = fakeDownloads();
      const urls = fakeUrls();
      await downloadFile(fake.api, backup, options, urls.urls);
      expect(fake.listening()).toBe(true);
      expect(urls.revokeObjectURL).not.toHaveBeenCalled();

      fake.emit({ id: 7, state: { current: 'in_progress' } });
      fake.emit({ id: 8, state: { current: 'complete' } });
      expect(urls.revokeObjectURL).not.toHaveBeenCalled();
      expect(fake.removeListener).not.toHaveBeenCalled();

      fake.emit(terminal);
      expect(urls.revokeObjectURL).toHaveBeenCalledTimes(1);
      expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:test/1');
      expect(fake.removeListener).toHaveBeenCalledTimes(1);
      expect(fake.removeListener).toHaveBeenCalledWith(fake.addListener.mock.calls[0]![0]);
      expect(fake.listening()).toBe(false);
      fake.emit(terminal);
      expect(urls.revokeObjectURL).toHaveBeenCalledTimes(1);
    },
  );

  it('revokes the object URL and removes its listener when starting the download rejects', async () => {
    const fake = fakeDownloads();
    fake.download.mockRejectedValue(new Error('blocked'));
    const urls = fakeUrls();
    await expect(downloadFile(fake.api, backup, options, urls.urls)).rejects.toThrow('blocked');
    expect(urls.revokeObjectURL).toHaveBeenCalledWith('blob:test/1');
    expect(fake.removeListener).toHaveBeenCalledTimes(1);
    expect(fake.listening()).toBe(false);
  });
});
