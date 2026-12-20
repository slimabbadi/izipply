// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkViewed } from '@/components/mark-viewed';
import { mount, settle } from './fixtures/dom';

const fetchMock = vi.fn();
const refresh = vi.fn();

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  refresh.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('MarkViewed', () => {
  it('posts the viewed reply time once and refreshes the cached route so Back shows the cleared marker', async () => {
    const view = await mount(createElement(MarkViewed, { jobId: 'job 1', through: '2026-12-15T10:00:00.000Z' }));
    await settle();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledWith('/api/jobs/job%201/viewed', {
      method: 'POST', keepalive: true,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ through: '2026-12-15T10:00:00.000Z' }),
    });
    expect(refresh).toHaveBeenCalledOnce();
    await view.unmount();
  });

  it('writes nothing for a quiet job or a hidden search and does not refresh on a failed write', async () => {
    const quiet = await mount(createElement(MarkViewed, { jobId: 'job-1', through: null }));
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
    await quiet.unmount();

    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    const failed = await mount(createElement(MarkViewed, { jobId: 'job-1', through: '2026-12-15T10:00:00.000Z' }));
    await settle();
    expect(refresh).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalled();
    await failed.unmount();
  });
});
