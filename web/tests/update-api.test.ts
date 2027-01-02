import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/update/route';
import { readUpdateStatus, requestUpdate } from '@/lib/self-update';

const auth = vi.hoisted(() => ({ viewer: vi.fn() }));
vi.mock('@/lib/auth', () => auth);

let dir = '';

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'izipply-update-test-'));
  vi.stubEnv('JOBFILL_TAG', 'v0.9.38');
  vi.stubEnv('JOBFILL_DEMO', '');
  vi.stubEnv('JOBFILL_UPDATE_TRIGGER_DIR', dir);
  auth.viewer.mockResolvedValue('owner');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const post = (ip = '198.51.100.1') =>
  POST(new Request('https://example.com/api/update', { method: 'POST', headers: { 'cf-connecting-ip': ip } }));

describe('/api/update', () => {
  it('refuses unauthenticated visitors, demo mode, and unconfigured servers', async () => {
    auth.viewer.mockResolvedValue('nobody');
    expect((await GET()).status).toBe(401);
    expect((await post()).status).toBe(401);

    auth.viewer.mockResolvedValue('owner');
    vi.stubEnv('JOBFILL_DEMO', '1');
    expect((await GET()).status).toBe(404);
    expect((await post()).status).toBe(404);

    vi.stubEnv('JOBFILL_DEMO', '');
    vi.stubEnv('JOBFILL_UPDATE_TRIGGER_DIR', '');
    const statusRes = await GET();
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({ running: 'v0.9.38', enabled: false, status: { state: 'idle' } });
    expect((await post('198.51.100.2')).status).toBe(400);
  });

  it('writes the validated release tag to the trigger directory and reports queued status', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ tag_name: 'v0.9.39' })));

    const res = await post('198.51.100.3');
    expect(res.status).toBe(202);
    const body = await res.json();
    expect(body).toMatchObject({ running: 'v0.9.38', latest: 'v0.9.39', status: { state: 'queued', target: 'v0.9.39' } });
    expect(readFileSync(path.join(dir, 'request'), 'utf8').trim()).toBe('v0.9.39');

    const poll = await GET();
    expect(poll.status).toBe(200);
    expect(await poll.json()).toMatchObject({ running: 'v0.9.38', enabled: true, status: { state: 'queued', target: 'v0.9.39' } });
  });

  it('returns 200 without writing a trigger when already on the latest release', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ tag_name: 'v0.9.38' })));

    const res = await post('198.51.100.4');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ running: 'v0.9.38', latest: 'v0.9.38', status: { state: 'done', target: 'v0.9.38' } });
    expect(readUpdateStatus()).toEqual({ state: 'idle' });
  });

  it('rejects invalid tags and recovers from stale running status', () => {
    expect(() => requestUpdate('v0.9.39; rm -rf /')).toThrow('Invalid release tag.');

    const stale = new Date(Date.now() - 20 * 60_000).toISOString();
    writeFileSync(path.join(dir, 'status.json'), JSON.stringify({ state: 'running', target: 'v0.9.39', startedAt: stale }));
    expect(readUpdateStatus()).toMatchObject({ state: 'failed', target: 'v0.9.39' });
  });

  it('returns 502 when GitHub fails and rate-limits repeated triggers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    expect((await post('198.51.100.5')).status).toBe(502);

    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ tag_name: 'v0.9.39' })));
    for (let i = 0; i < 4; i++) expect((await post('198.51.100.5')).status).toBe(202);
    expect((await post('198.51.100.5')).status).toBe(429);
  });
});
