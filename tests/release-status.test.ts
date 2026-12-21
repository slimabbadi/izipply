// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEMO_CHECKS,
  IMAGE_NAMES,
  REPO,
  WEBSITE_CHECKS,
  parseArgs,
  parsePiSmoke,
  runReleaseStatus,
} from '../scripts/release-status.mjs';

const TAG = 'v1.2.3';
const RELEASE_SHA = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER_SHA = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const DEMO_URL = 'https://demo.izipply.com/jobs/demo-applied-today';
const HOME_HTML = '<div class="ln-actions">'
  + '<a class="btn ln-cta" href="https://demo.izipply.com" target="_blank">Try the demo</a>'
  + '</div>';
const DEMO_HTML = '<div role="group" aria-label="Status">'
  + '<button aria-pressed="true">Applied</button>'
  + '<button aria-pressed="false">Interviewing</button>'
  + '</div>';

type Target = 'web' | 'worker';
type FetchCall = { url: string; init?: RequestInit };
type Deployment = { id: number; environment: string; ref: string; sha: string; statuses: string[]; statusesError?: boolean };

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function extensionDist(manifest?: string | Record<string, unknown>) {
  const dir = mkdtempSync(join(tmpdir(), 'release-status-dist-'));
  dirs.push(dir);
  if (manifest !== undefined) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'manifest.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  }
  return dir;
}

type BackendOptions = {
  defaultBranch?: string;
  branchSha?: string;
  repoError?: number;
  branchCommitStatus?: number;
  releaseError?: number;
  releaseTag?: string;
  releaseSha?: string;
  releaseCommitStatus?: number;
  ghcrTokenStatus?: Partial<Record<Target, number>>;
  ghcrManifestStatus?: Partial<Record<Target, number>>;
  deployments?: Partial<Record<'vercel-site' | 'vercel-demo', Deployment[]>>;
  handle?: (url: string, init?: RequestInit) => Response | undefined;
};

function defaultDeployments(): Record<'vercel-site' | 'vercel-demo', Deployment[]> {
  return {
    'vercel-site': [{ id: 1, environment: 'vercel-site', ref: TAG, sha: RELEASE_SHA, statuses: ['success'] }],
    'vercel-demo': [{ id: 2, environment: 'vercel-demo', ref: TAG, sha: RELEASE_SHA, statuses: ['success'] }],
  };
}

function siteResponse(url: string): Response {
  if (url === 'https://izipply.com/en' || url === 'https://izipply.com/de') {
    return new Response(HOME_HTML, { status: 200 });
  }
  if (url === 'https://izipply.com/board') return new Response('not found', { status: 404 });
  if (url === 'https://izipply.com/en/demo') {
    return new Response(null, { status: 308, headers: { location: 'https://demo.izipply.com/' } });
  }
  if (url === DEMO_URL) return new Response(DEMO_HTML, { status: 200 });
  return new Response('<html>ok</html>', { status: 200 });
}

function backend(options: BackendOptions = {}) {
  const calls: FetchCall[] = [];
  const state = {
    defaultBranch: options.defaultBranch ?? 'master',
    branchSha: options.branchSha ?? RELEASE_SHA,
    repoError: options.repoError,
    branchCommitStatus: options.branchCommitStatus ?? 200,
    releaseError: options.releaseError,
    releaseTag: options.releaseTag ?? TAG,
    releaseSha: options.releaseSha ?? RELEASE_SHA,
    releaseCommitStatus: options.releaseCommitStatus ?? 200,
    ghcrTokenStatus: options.ghcrTokenStatus ?? {},
    ghcrManifestStatus: options.ghcrManifestStatus ?? {},
    deployments: { ...defaultDeployments(), ...options.deployments },
    handle: options.handle,
  };

  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const custom = state.handle?.(url, init);
    if (custom) return custom;

    if (url === `https://api.github.com/repos/${REPO}`) {
      if (state.repoError) return new Response('error', { status: state.repoError });
      return Response.json({ default_branch: state.defaultBranch });
    }
    if (url === `https://api.github.com/repos/${REPO}/releases/latest`) {
      if (state.releaseError) return new Response('error', { status: state.releaseError });
      return Response.json({
        tag_name: state.releaseTag,
        published_at: '2026-12-17T17:06:13Z',
      });
    }
    if (url.startsWith(`https://api.github.com/repos/${REPO}/commits/`)) {
      const ref = decodeURIComponent(url.slice(url.lastIndexOf('/') + 1));
      if (ref === state.defaultBranch) {
        if (state.branchCommitStatus !== 200) return new Response('error', { status: state.branchCommitStatus });
        return Response.json({ sha: state.branchSha });
      }
      if (ref === state.releaseTag) {
        if (state.releaseCommitStatus !== 200) return new Response('error', { status: state.releaseCommitStatus });
        return Response.json({ sha: state.releaseSha });
      }
      throw new Error(`Unexpected commit lookup: ${ref}`);
    }
    if (url.startsWith(`https://api.github.com/repos/${REPO}/deployments?`)) {
      const parsed = new URL(url);
      const environment = parsed.searchParams.get('environment') as 'vercel-site' | 'vercel-demo';
      const list = state.deployments[environment] ?? [];
      return Response.json(list.map(({ statuses: _statuses, statusesError: _statusesError, ...deployment }) => deployment));
    }
    const statusMatch = new RegExp(`^https://api\\.github\\.com/repos/${REPO}/deployments/(\\d+)/statuses`).exec(url);
    if (statusMatch) {
      const id = Number(statusMatch[1]);
      const all = [...state.deployments['vercel-site'], ...state.deployments['vercel-demo']];
      const deployment = all.find((entry) => entry.id === id);
      if (!deployment) throw new Error(`Unexpected deployment status lookup: ${id}`);
      if (deployment.statusesError) return new Response('error', { status: 500 });
      return Response.json(deployment.statuses.map((status) => ({ state: status })));
    }
    if (url.startsWith('https://ghcr.io/token?')) {
      const parsed = new URL(url);
      const scope = parsed.searchParams.get('scope') ?? '';
      const target = (Object.keys(IMAGE_NAMES) as Target[])
        .find((name) => scope.includes(`${REPO.split('/')[0]}/${IMAGE_NAMES[name]}:pull`));
      if (!target) throw new Error(`Unexpected GHCR scope: ${scope}`);
      const status = state.ghcrTokenStatus[target] ?? 200;
      if (status !== 200) return new Response('error', { status });
      return Response.json({ token: `anonymous-token-${target}` });
    }
    if (url.startsWith('https://ghcr.io/v2/')) {
      const parsed = new URL(url);
      const parts = parsed.pathname.split('/');
      const imageName = parts[3];
      const target = (Object.keys(IMAGE_NAMES) as Target[]).find((name) => IMAGE_NAMES[name] === imageName);
      if (!target) throw new Error(`Unexpected GHCR image: ${url}`);
      const status = state.ghcrManifestStatus[target] ?? 200;
      return new Response(status === 200 ? '{}' : 'error', { status });
    }
    if (url.startsWith('https://izipply.com/') || url.startsWith('https://demo.izipply.com/')) {
      return siteResponse(url);
    }
    throw new Error(`Unexpected request: ${url}`);
  };
  return { fetchImpl, calls };
}

const noSleep = async () => {
  throw new Error('Should not wait on a healthy run');
};

function assertUnauthenticated(calls: FetchCall[]) {
  for (const call of calls) {
    const headers = new Headers(call.init?.headers);
    if (call.url.startsWith('https://api.github.com/')
      || call.url.startsWith('https://izipply.com/')
      || call.url.startsWith('https://demo.izipply.com/')
      || call.url.startsWith('https://ghcr.io/token?')) {
      expect(headers.get('authorization'), call.url).toBeNull();
      expect(headers.get('cookie'), call.url).toBeNull();
    }
  }
}

describe('release-status', () => {
  it('reports a matching release, GHCR images, websites, deployments and local extension without touching the demo or Pi', async () => {
    const { fetchImpl, calls } = backend();
    const logs: string[] = [];
    const dist = extensionDist({ version: '1.2.3' });
    const result = await runReleaseStatus({
      fetch: fetchImpl,
      sleep: noSleep,
      log: (line) => logs.push(line),
      extensionDist: dist,
      runCommand: async () => {
        throw new Error('Pi must not run unless --pi is passed');
      },
    });

    expect(result.exitCode).toBe(0);
    expect(result.ok).toBe(true);
    expect(result.release.comparison.state).toBe('ok');
    expect(result.ghcr.web.state).toBe('ok');
    expect(result.ghcr.worker.state).toBe('ok');
    expect(result.website.state).toBe('ok');
    expect(result.demo).toMatchObject({ state: 'unknown', checked: false });
    expect(result.deployed.website.state).toBe('ok');
    expect(result.deployed.demo.state).toBe('ok');
    expect(result.pi.state).toBe('unknown');
    expect(result.extension).toMatchObject({ state: 'ok', version: '1.2.3' });
    expect(result.summary).toEqual({ ok: 7, mismatch: 0, unknown: 2 });

    expect(WEBSITE_CHECKS.some((check) => check.url === DEMO_URL)).toBe(false);
    expect(DEMO_CHECKS.map((check) => check.url)).toEqual([DEMO_URL]);
    expect(IMAGE_NAMES).toEqual({ web: 'jobfill-web', worker: 'jobfill-worker' });
    expect(calls.some((call) => call.url.startsWith('https://demo.izipply.com/'))).toBe(false);
    expect(calls.some((call) => call.url.includes('jobfill-web'))).toBe(true);
    expect(calls.some((call) => call.url.includes('jobfill-worker'))).toBe(true);
    assertUnauthenticated(calls);

    const output = logs.join('\n');
    expect(output).toContain('OK release default branch vs latest release');
    expect(output).toContain('OK ghcr web');
    expect(output).toContain('UNKNOWN demo');
    expect(output).toContain('creates one visitor schema');
    expect(output).toContain('UNKNOWN pi');
    expect(output).toContain('OK extension artifact');
  });

  it('distinguishes a default branch that differs from the latest release', async () => {
    const { fetchImpl, calls } = backend({ branchSha: OTHER_SHA });
    const logs: string[] = [];
    const result = await runReleaseStatus({
      fetch: fetchImpl,
      sleep: noSleep,
      log: (line) => logs.push(line),
      extensionDist: extensionDist({ version: '1.2.3' }),
    });

    expect(result.exitCode).toBe(1);
    expect(result.release.comparison.state).toBe('mismatch');
    expect(logs.some((line) => line.startsWith('MISMATCH release default branch vs latest release'))).toBe(true);
    expect(logs.join('\n')).toContain('master bbbbbbb');
    expect(logs.join('\n')).toContain(`${TAG} aaaaaaa`);
    assertUnauthenticated(calls);
  });

  it('keeps unknown separate from mismatch when GitHub has no release or API is unavailable', async () => {
    const noRelease = backend({ releaseError: 404 });
    const result = await runReleaseStatus({
      fetch: noRelease.fetchImpl,
      sleep: noSleep,
      log: () => {},
      extensionDist: extensionDist({ version: '1.2.3' }),
    });
    expect(result.exitCode).toBe(0);
    expect(result.release.latestRelease.reason).toBe('no published release');
    expect(result.release.comparison.state).toBe('unknown');
    expect(result.ghcr.web.state).toBe('unknown');
    expect(result.ghcr.worker.state).toBe('unknown');
    expect(result.deployed.website.state).toBe('unknown');
    expect(result.extension.state).toBe('unknown');
    expect(noRelease.calls.some((call) => call.url.startsWith('https://ghcr.io/'))).toBe(false);

    const repoDown = backend({ repoError: 503 });
    const downResult = await runReleaseStatus({
      fetch: repoDown.fetchImpl,
      sleep: noSleep,
      log: () => {},
      extensionDist: extensionDist({ version: '1.2.3' }),
    });
    expect(downResult.exitCode).toBe(0);
    expect(downResult.release.defaultBranch.reason).toBe('HTTP 503');
    expect(downResult.release.comparison.state).toBe('unknown');
    expect(downResult.release.latestRelease.state).toBe('ok');
  });

  it('reports a missing GHCR image as mismatch and a registry error as unknown without leaking the token', async () => {
    const { fetchImpl, calls } = backend({
      ghcrTokenStatus: { web: 500 },
      ghcrManifestStatus: { worker: 404 },
    });
    const logs: string[] = [];
    const result = await runReleaseStatus({
      fetch: fetchImpl,
      sleep: noSleep,
      log: (line) => logs.push(line),
      extensionDist: extensionDist({ version: '1.2.3' }),
    });

    expect(result.exitCode).toBe(1);
    expect(result.ghcr.web).toMatchObject({ state: 'unknown', detail: expect.stringContaining('HTTP 500') });
    expect(result.ghcr.worker).toMatchObject({ state: 'mismatch', detail: expect.stringContaining('HTTP 404') });
    expect(logs.join('\n')).not.toContain('anonymous-token');
    expect(logs.some((line) => line.startsWith('MISMATCH ghcr worker'))).toBe(true);
    assertUnauthenticated(calls);
  });

  it('verifies website and demo deployed revisions from successful deployments and reports mismatches', async () => {
    const { fetchImpl, calls } = backend({
      deployments: {
        'vercel-site': [
          { id: 10, environment: 'vercel-site', ref: 'v1.2.2', sha: OTHER_SHA, statuses: ['success'] },
        ],
        'vercel-demo': [
          { id: 11, environment: 'vercel-demo', ref: TAG, sha: OTHER_SHA, statuses: ['failure'] },
          { id: 12, environment: 'vercel-demo', ref: TAG, sha: RELEASE_SHA, statuses: ['success'] },
        ],
      },
    });
    const logs: string[] = [];
    const result = await runReleaseStatus({
      fetch: fetchImpl,
      sleep: noSleep,
      log: (line) => logs.push(line),
      extensionDist: extensionDist({ version: '1.2.3' }),
    });

    expect(result.exitCode).toBe(1);
    expect(result.deployed.website.state).toBe('mismatch');
    expect(result.deployed.website.detail).toContain('v1.2.2 bbbbbbb');
    expect(result.deployed.demo.state).toBe('ok');
    expect(result.deployed.demo.detail).toContain(`${TAG} aaaaaaa`);
    expect(calls.some((call) => call.url.includes('/deployments/11/statuses'))).toBe(true);
    expect(calls.some((call) => call.url.includes('/deployments/12/statuses'))).toBe(true);
    expect(logs.some((line) => line.startsWith('MISMATCH website deployed revision'))).toBe(true);
    expect(logs.some((line) => line.startsWith('OK demo deployed revision'))).toBe(true);
  });

  it('reports a failed deployment status check or latest release tag lookup as unknown', async () => {
    const { fetchImpl } = backend({
      deployments: {
        'vercel-site': [
          { id: 20, environment: 'vercel-site', ref: TAG, sha: RELEASE_SHA, statuses: ['success'], statusesError: true },
        ],
      },
    });
    const result = await runReleaseStatus({
      fetch: fetchImpl,
      sleep: noSleep,
      log: () => {},
      extensionDist: extensionDist({ version: '1.2.3' }),
    });
    expect(result.deployed.website.state).toBe('unknown');
    expect(result.deployed.website.detail).toContain('HTTP 500');
    expect(result.exitCode).toBe(0);

    const tagUnknown = backend({ releaseCommitStatus: 503 });
    const tagResult = await runReleaseStatus({
      fetch: tagUnknown.fetchImpl,
      sleep: noSleep,
      log: () => {},
      extensionDist: extensionDist({ version: '1.2.3' }),
    });
    expect(tagResult.release.latestRelease).toMatchObject({ tag: TAG, sha: null, state: 'unknown' });
    expect(tagResult.release.comparison.state).toBe('unknown');
    expect(tagResult.deployed.website.state).toBe('unknown');
    expect(tagResult.ghcr.web.state).toBe('ok');
    expect(tagResult.exitCode).toBe(0);
  });

  it('runs deploy/pi-smoke.sh read-only over ssh only when a Pi host is passed', async () => {
    const health = [
      'ok web container abcdef123456',
      'ok web version v1.2.3',
      'ok worker container 1234567890ab',
      'ok worker version v1.2.3',
      'ok health 204',
      'ok notifications 401',
      'ok sync 401',
      'ok live jobs 4',
      'ok applied migrations 27',
    ].join('\n');
    const commands: Array<{ file: string; args: string[] }> = [];
    const good = backend();
    const logs: string[] = [];
    const result = await runReleaseStatus({
      fetch: good.fetchImpl,
      sleep: noSleep,
      log: (line) => logs.push(line),
      extensionDist: extensionDist({ version: '1.2.3' }),
      piHost: 'pi@example.test',
      runCommand: async (file: string, args: string[]) => {
        commands.push({ file, args });
        return { code: 0, stdout: health, stderr: '' };
      },
    });

    expect(commands).toEqual([{
      file: 'ssh',
      args: ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', 'pi@example.test', 'bash', '/opt/jobfill/app/deploy/pi-smoke.sh'],
    }]);
    expect(result.pi.state).toBe('ok');
    expect(result.pi.health).toMatchObject({ state: 'ok', detail: 'health 204, notifications 401, sync 401' });
    expect(result.pi.versions).toMatchObject({ state: 'ok', web: 'v1.2.3', worker: 'v1.2.3' });
    expect(logs.some((line) => line.startsWith('OK pi versions'))).toBe(true);
    expect(result.exitCode).toBe(0);

    const mismatch = backend();
    const mismatchResult = await runReleaseStatus({
      fetch: mismatch.fetchImpl,
      sleep: noSleep,
      log: () => {},
      extensionDist: extensionDist({ version: '1.2.3' }),
      piHost: 'pi@example.test',
      runCommand: async () => ({
        code: 1,
        stdout: 'ok web version v1.1.0\nok worker version v1.2.3\nFAIL health returned 503, expected 204\n',
        stderr: '',
      }),
    });
    expect(mismatchResult.exitCode).toBe(1);
    expect(mismatchResult.pi.state).toBe('mismatch');
    expect(mismatchResult.pi.health.state).toBe('mismatch');
    expect(mismatchResult.pi.versions.state).toBe('mismatch');

    const unreachable = backend();
    const unknownResult = await runReleaseStatus({
      fetch: unreachable.fetchImpl,
      sleep: noSleep,
      log: () => {},
      extensionDist: extensionDist({ version: '1.2.3' }),
      piHost: 'pi@example.test',
      runCommand: async () => ({ code: 255, stdout: '', stderr: 'ssh: connect to host failed' }),
    });
    expect(unknownResult.exitCode).toBe(0);
    expect(unknownResult.pi.state).toBe('unknown');
    expect(unknownResult.pi.health.detail).toContain('ssh: connect to host failed');
  });

  it('parses pi-smoke output and reports a missing, malformed or mismatched extension artifact as unknown or mismatch', async () => {
    expect(parsePiSmoke('ok web version v2\nok worker version v2\nFAIL sync returned 500, expected 401\n')).toEqual({
      webVersion: 'v2',
      workerVersion: 'v2',
      health: null,
      notifications: null,
      sync: null,
      failures: ['sync returned 500, expected 401'],
      lineCount: 3,
    });

    const healthy = backend();
    const missing = await runReleaseStatus({
      fetch: healthy.fetchImpl,
      sleep: noSleep,
      log: () => {},
      extensionDist: extensionDist(),
    });
    expect(missing.extension.state).toBe('unknown');
    expect(missing.exitCode).toBe(0);

    const malformed = await runReleaseStatus({
      fetch: backend().fetchImpl,
      sleep: noSleep,
      log: () => {},
      extensionDist: extensionDist('{not json'),
    });
    expect(malformed.extension.state).toBe('unknown');
    expect(malformed.extension.detail).toContain('not valid JSON');

    const logs: string[] = [];
    const mismatch = await runReleaseStatus({
      fetch: backend().fetchImpl,
      sleep: noSleep,
      log: (line) => logs.push(line),
      extensionDist: extensionDist({ version: '1.2.3.4' }),
    });
    expect(mismatch.exitCode).toBe(1);
    expect(mismatch.extension).toMatchObject({ state: 'mismatch', version: '1.2.3.4' });
    expect(logs.some((line) => line.startsWith('MISMATCH extension artifact'))).toBe(true);
  });

  it('checks the demo page only with --check-demo and reports its failure as mismatch after one retry', async () => {
    const demo = backend();
    const demoResult = await runReleaseStatus({
      fetch: demo.fetchImpl,
      sleep: noSleep,
      log: () => {},
      extensionDist: extensionDist({ version: '1.2.3' }),
      checkDemo: true,
    });
    expect(demoResult.demo).toMatchObject({ state: 'ok', checked: true });
    expect(demo.calls.some((call) => call.url === DEMO_URL)).toBe(true);
    expect(demoResult.exitCode).toBe(0);

    const failing = backend({
      handle: (url) => (url === DEMO_URL ? new Response('broken', { status: 500 }) : undefined),
    });
    const sleeps: number[] = [];
    const logs: string[] = [];
    const failed = await runReleaseStatus({
      fetch: failing.fetchImpl,
      sleep: async (ms: number) => { sleeps.push(ms); },
      log: (line) => logs.push(line),
      extensionDist: extensionDist({ version: '1.2.3' }),
      checkDemo: true,
    });
    expect(failed.exitCode).toBe(1);
    expect(failed.website.state).toBe('ok');
    expect(failed.demo.state).toBe('mismatch');
    expect(sleeps).toHaveLength(1);
    expect(failing.calls.filter((call) => call.url === DEMO_URL)).toHaveLength(2);
    expect(logs.some((line) => line.startsWith('MISMATCH demo https://demo.izipply.com/jobs/demo-applied-today'))).toBe(true);
  });

  it('parses CLI arguments and rejects an option-like or missing ssh host', () => {
    expect(parseArgs([])).toEqual({ checkDemo: false, piHost: null, extensionDist: undefined });
    expect(parseArgs(['--check-demo', '--pi', 'pi@example.test', '--extension-dist', '/tmp/dist'])).toEqual({
      checkDemo: true,
      piHost: 'pi@example.test',
      extensionDist: '/tmp/dist',
    });
    expect(parseArgs(['--pi'])).toEqual({ error: expect.stringContaining('--pi') });
    expect(parseArgs(['--pi', '-oProxyCommand=x'])).toEqual({ error: expect.stringContaining('--pi') });
    expect(parseArgs(['--pi', 'host with space'])).toEqual({ error: expect.stringContaining('--pi') });
    expect(parseArgs(['--extension-dist'])).toEqual({ error: expect.stringContaining('--extension-dist') });
    expect(parseArgs(['--unknown'])).toEqual({ error: expect.stringContaining('Unknown argument') });
  });
});
