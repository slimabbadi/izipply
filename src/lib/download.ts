/**
 * Downloads a generated text file through the extension downloads API. Firefox's background event page has
 * `URL.createObjectURL`, so the weekly backup becomes a Blob URL. Chrome's MV3 service worker has no
 * `URL.createObjectURL`; it keeps the data: URL fallback. An object URL is revoked when the download ends.
 */

export interface DownloadUrls {
  createObjectURL?: (blob: Blob) => string;
  revokeObjectURL?: (url: string) => void;
}

export interface DownloadChange {
  id: number;
  state?: { current?: string };
}

export interface DownloadApi {
  download(options: {
    url: string;
    filename: string;
    conflictAction?: 'uniquify';
    saveAs?: boolean;
  }): Promise<number>;
  onChanged: {
    addListener(listener: (delta: DownloadChange) => void): void;
    removeListener(listener: (delta: DownloadChange) => void): void;
  };
}

export interface DownloadOptions {
  filename: string;
  conflictAction?: 'uniquify';
  saveAs?: boolean;
}

export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Both Blob URL methods must exist, otherwise a created URL could never be revoked. */
export function hasObjectUrls(urls: DownloadUrls): urls is Required<DownloadUrls> {
  return typeof urls.createObjectURL === 'function' && typeof urls.revokeObjectURL === 'function';
}

/** Starts a download and returns its id. */
export async function downloadFile(
  downloads: DownloadApi,
  content: { text: string; type: string },
  options: DownloadOptions,
  urls: DownloadUrls = globalThis.URL,
): Promise<number> {
  if (!hasObjectUrls(urls)) {
    const url = `data:${content.type};base64,${toBase64(content.text)}`;
    return downloads.download({ url, ...options });
  }
  const url = urls.createObjectURL(new Blob([content.text], { type: content.type }));
  const cleanup = () => {
    downloads.onChanged.removeListener(onChanged);
    urls.revokeObjectURL(url);
  };
  const onChanged = (delta: DownloadChange) => {
    if (delta.id !== id) return;
    const state = delta.state?.current;
    if (state === 'complete' || state === 'interrupted') cleanup();
  };
  let id: number | undefined;
  downloads.onChanged.addListener(onChanged);
  try {
    id = await downloads.download({ url, ...options });
  } catch (error) {
    cleanup();
    throw error;
  }
  return id;
}
