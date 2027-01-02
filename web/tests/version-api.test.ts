import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/version/route';

const auth = vi.hoisted(() => ({ viewer: vi.fn() }));
vi.mock('@/lib/auth', () => auth);

const ask = () => GET(new Request('https://example.com/api/version'));

beforeEach(() => {
  vi.stubEnv('JOBFILL_TAG', 'v0.9.31');
  vi.stubEnv('JOBFILL_DEMO', '');
  auth.viewer.mockResolvedValue('owner');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('names the running and the newest release, and tells GitHub nothing about the owner', async () => {
  const fetched = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ tag_name: 'v0.9.32', body: 'notes' }));
  vi.stubGlobal('fetch', fetched);
  const response = await ask();
  expect(await response.json()).toEqual({ running: 'v0.9.31', latest: 'v0.9.32' });
  const [url, init] = fetched.mock.calls[0]!;
  expect(url).toBe('https://api.github.com/repos/slimabbadi/izipply/releases/latest');
  expect(init.headers).toEqual({ accept: 'application/vnd.github+json' });
  expect(init.body).toBeUndefined();
});

it('asks GitHub nothing for a visitor who isn’t signed in, or in the demo', async () => {
  vi.stubGlobal('fetch', vi.fn());
  auth.viewer.mockResolvedValue(null);
  expect((await ask()).status).toBe(401);
  vi.stubEnv('JOBFILL_DEMO', '1');
  expect((await ask()).status).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
});

it('answers 502 without the details when GitHub fails or sends something that isn’t a release', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const answer of [new Response('no', { status: 403 }), Response.json({ tag_name: 'javascript:alert(1)' })]) {
    vi.stubGlobal('fetch', vi.fn(async () => answer));
    const response = await ask();
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: 'GitHub didn’t answer.' });
  }
});
