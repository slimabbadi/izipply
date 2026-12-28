import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/prolife/resume/route';
import { decideProlifeAction } from '@/lib/prolife-actions';
import { prolifeConfig } from '@/lib/prolife/config';
import { readManifest } from '@/lib/prolife/evidence';
import { prolifeReader } from '@/lib/prolife/github';
import { BATCH, config, fakeGitHub, issue, manifest, PDF, PINNED, sent, TIP } from './fixtures/prolife';

const { viewer, requireOwner } = vi.hoisted(() => ({ viewer: vi.fn(), requireOwner: vi.fn() }));
vi.mock('@/lib/auth', async (original) => ({ ...(await original<typeof import('@/lib/auth')>()), viewer, requireOwner }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

let github: ReturnType<typeof fakeGitHub>;
const reader = () => prolifeReader(config, undefined, github.fetch);
const FILE = '401-paper-kestrel/application.json';
const only = async () => (await reader().batch(BATCH)).records[0]!;

beforeEach(() => { github = fakeGitHub(); });

describe('the connection', () => {
  const env = { PROLIFE_REPOSITORY: 'example/scout', PROLIFE_GITHUB_TOKEN: 'synthetic-token' };

  it('is off until both settings are there, and trusts only the owner by default', () => {
    expect(prolifeConfig({})).toBeNull();
    expect(prolifeConfig({ ...env, PROLIFE_GITHUB_TOKEN: ' ' })).toBeNull();
    expect(prolifeConfig({ ...env, PROLIFE_REPOSITORY: 'example/scout/../other' })).toBeNull();
    expect(prolifeConfig(env)).toEqual(config);
    expect(prolifeConfig({ ...env, PROLIFE_AUTHORS: 'example, helper[bot]' })?.authors).toEqual(['example', 'helper[bot]']);
  });

  it('stays off in the demo and when sign-in is skipped, where anyone counts as the owner', () => {
    expect(prolifeConfig({ ...env, JOBFILL_DEMO: '1' })).toBeNull();
    expect(prolifeConfig({ ...env, DEV_SKIP_SIGN_IN: '1', NODE_ENV: 'development' })).toBeNull();
  });
});

describe('reading a batch', () => {
  it('keys a record by repository and issue number, and sends only GET requests', async () => {
    const batch = await reader().batch(BATCH);
    expect(batch).toMatchObject({ key: '2026-12-12-am', records: [{ source: '77#401', preparation: 'review', recruitment: null, problem: null }] });
    expect(github.requests.every(({ init }) => (init.method ?? 'GET') === 'GET' && init.redirect === 'error')).toBe(true);
  });

  it('never takes a label, a finished PDF or a claimed version as a submission', async () => {
    github.children = [issue(401, ['scout:application', 'prep:submitted', 'recruitment:interview'], { state: 'closed' })];
    github.put(FILE, manifest(401, { preparation: 'submitting', submission: { ...sent.submission, submittedAt: null } }));
    expect(await only()).toMatchObject({ preparation: 'submitted', evidence: { submission: null }, problem: null });
  });

  it('reads a confirmed submission at the instant ProLife recorded', async () => {
    github.put(FILE, manifest(401, sent));
    expect((await only()).evidence!.submission!.submittedAt.toISOString()).toBe('2026-12-12T09:30:00.123Z');
  });

  it.each([
    ['submitted without a digest', { ...sent, submission: { ...sent.submission, resumeSha256: null } }],
    ['a sent date on an unsent application', { ...sent, preparation: 'unconfirmed' }],
    ['a sent date in the future', { ...sent, submission: { ...sent.submission, submittedAt: '2999-01-01T00:00:00Z' } }],
    ['another issue’s manifest', { issue: 402 }],
    ['another batch’s manifest', { batch: 5 }],
    ['a newer version', { schemaVersion: 2 }],
    ['an unexpected field', { answers: 'secret answer' }],
    ['a script link', { sourceUrl: 'javascript:alert(1)' }],
    ['a link holding a login', { sourceUrl: 'https://me:secret@jobs.example/1' }],
  ])('sets aside %s without showing its content', async (_, change) => {
    github.put(FILE, manifest(401, change));
    const record = await only();
    expect(record.evidence).toBeNull();
    expect(record.problem).toBeTruthy();
    expect(record.problem).not.toContain('secret');
  });

  it('sets aside a missing, doubled or symlinked manifest', async () => {
    github.put('401-renamed/application.json', manifest());
    expect((await only()).problem).toMatch(/more than one/);
    github.commits[TIP] = {};
    expect((await only()).problem).toMatch(/hasn’t published/);
    github.put(FILE, manifest(), TIP, '120000');
    expect((await only()).problem).toMatch(/hasn’t published/);
  });

  it.each([
    ['a stranger', { user: { login: 'stranger' } }],
    ['another parent', { parent_issue_url: 'https://api.github.com/repos/example/scout/issues/9' }],
    ['another repository', { repository_url: 'https://api.github.com/repos/other/scout' }],
    ['a pull request', { pull_request: {} }],
  ])('refuses a child from %s', async (_, change) => {
    github.children = [issue(401, ['scout:application'], change)];
    expect((await only()).problem).toMatch(/trusted author/);
  });

  it('reads every page of children and refuses an incomplete batch', async () => {
    const batch = (count: number) => { github.parent.body = `\`\`\`json\n{"schemaVersion":1,"batchKey":"big","count":${count}}\n\`\`\``; };
    github.children = Array.from({ length: 100 }, (_, index) => issue(401 + index, ['scout:application']));
    batch(100);
    expect((await reader().batch(BATCH)).records).toHaveLength(100);
    expect(github.requests.filter(({ url }) => url.includes('/sub_issues'))).toHaveLength(2);
    github.children.pop();
    await expect(reader().batch(BATCH)).rejects.toThrow(/number of applications/);
  });

  it('leaves out history and unfinished batches', async () => {
    expect(await reader().batches()).toHaveLength(1);
    for (const labels of [['scout:batch'], ['scout:batch', 'scout:ready', 'scout:history']]) {
      github.parent = issue(BATCH, labels, { body: github.parent.body });
      expect(await reader().batches()).toEqual([]);
      await expect(reader().batch(BATCH)).rejects.toThrow(/finished ProLife batch/);
    }
  });

  it('refuses a public repository, and words a GitHub failure without private detail', async () => {
    github.private = false;
    await expect(reader().batches()).rejects.toThrow(/isn’t private/);
    github.status = 401;
    await expect(reader().batches()).rejects.toThrow('GitHub no longer accepts the ProLife token. Replace it on the server.');
    github.status = 500;
    await expect(reader().batches()).rejects.not.toThrow(/private detail|example\/scout|synthetic-token/);
  });

  it('keeps the evidence digest while ProLife only moves through its own steps', () => {
    const read = (change = {}) => readManifest(JSON.stringify(manifest(401, change)), 401, BATCH).digest;
    expect(read({ preparation: 'questions', fit: { hard: 90, overall: 91 } })).toBe(read());
    expect(read(sent)).not.toBe(read());
  });
});

describe('the résumé that was sent', () => {
  const RESUME = '401-paper-kestrel/resume/cv.pdf';
  beforeEach(() => {
    github.put(FILE, manifest(401, sent));
    github.put(RESUME, PDF, PINNED);
    github.put(RESUME, Buffer.from('%PDF-1.4 a later edit'));
    viewer.mockResolvedValue('owner');
    vi.stubEnv('PROLIFE_REPOSITORY', config.repository);
    vi.stubEnv('PROLIFE_GITHUB_TOKEN', config.token);
    vi.stubGlobal('fetch', github.fetch);
    return () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); };
  });
  const download = (query = `batch=${BATCH}&issue=401`, headers = {}) =>
    GET(new Request(`https://jobs.example.com/api/prolife/resume?${query}`, { headers }));

  it('serves the pinned bytes and not the later edit, uncached', async () => {
    const response = await download();
    expect(response.status).toBe(200);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(PDF);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-disposition')).toMatch(/^attachment/);
  });

  it.each([
    ['one byte differs', () => github.put(RESUME, Buffer.from(PDF.toString().replace('sent', 'senT')), PINNED)],
    ['it is missing from the pinned commit', () => { github.commits[PINNED] = {}; }],
    ['it is a symlink', () => github.put(RESUME, PDF, PINNED, '120000')],
    ['its path leaves the folder', () => github.put(FILE, manifest(401, { ...sent, artifacts: { resume: '../402-other/resume/cv.pdf' } }))],
    ['nothing was sent', () => github.put(FILE, manifest())],
  ])('serves nothing when %s', async (_, change) => {
    change();
    const response = await download();
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain('%PDF');
  });

  it('turns away anyone but the signed-in owner before asking GitHub', async () => {
    for (const who of ['nobody', 'stranger']) {
      viewer.mockResolvedValue(who);
      expect((await download(undefined, { authorization: 'Bearer mcp-token' })).status).toBe(401);
    }
    viewer.mockResolvedValue('owner');
    vi.stubEnv('PROLIFE_GITHUB_TOKEN', '');
    expect((await download()).status).toBe(404);
    expect(github.requests).toEqual([]);
  });
});

describe('a decision', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', github.fetch);
    return () => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); };
  });
  const dismiss = () => decideProlifeAction({ batch: BATCH, issue: 401, digest: 'a'.repeat(64), decision: { kind: 'dismiss' } });

  it('needs the owner and a live connection before GitHub is asked anything', async () => {
    requireOwner.mockRejectedValueOnce(new Error('to sign-in'));
    await expect(dismiss()).rejects.toThrow('to sign-in');
    // An open page outlives the connection: its next click must do nothing.
    expect(await dismiss()).toEqual({ ok: false, message: 'ProLife isn’t connected on this server.' });
    expect(github.requests).toEqual([]);
  });

  it('stops at a record that can no longer be read', async () => {
    vi.stubEnv('PROLIFE_REPOSITORY', config.repository);
    vi.stubEnv('PROLIFE_GITHUB_TOKEN', config.token);
    github.commits[TIP] = {};
    expect(await dismiss()).toEqual({ ok: false, message: 'ProLife hasn’t published its application.json yet.' });
  });
});
