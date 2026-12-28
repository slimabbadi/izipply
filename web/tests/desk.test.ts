import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/prolife/desk/[...path]/route';
import { decideDeskAction } from '@/lib/desk-actions';
import { deskConfig } from '@/lib/prolife/desk-config';
import type { DeskDecision, DeskJob, DeskQueueJob } from '@/lib/prolife/desk-contract';
import {
  canPushBack, canSkip, FORWARD, highlight, money, nextUp, opensList, readPosting, stateLabel, strip, toneOf, viewOf,
} from '@/lib/prolife/desk-view';
import { fakeDesk, rawDetail, rawJob, TOKEN } from './fixtures/desk';

const { viewer, requireOwner } = vi.hoisted(() => ({ viewer: vi.fn(), requireOwner: vi.fn() }));
vi.mock('@/lib/auth', async (original) => ({ ...(await original<typeof import('@/lib/auth')>()), viewer, requireOwner }));

let desk: Awaited<ReturnType<typeof fakeDesk>>;
const logged = vi.spyOn(console, 'error');
const open = (path: string) => GET(new Request(`https://izipply.example/api/prolife/desk/${path}`), { params: Promise.resolve({ path: path.split('/') }) });
const skip = { event: 'skip', id: 4, version: 3, reason: 'Pay' } satisfies DeskDecision;

beforeEach(async () => {
  desk = await fakeDesk();
  vi.stubEnv('PROLIFE_DESK_URL', desk.origin);
  vi.stubEnv('PROLIFE_DESK_TOKEN', TOKEN);
  viewer.mockResolvedValue('owner');
  requireOwner.mockResolvedValue(undefined);
  logged.mockClear();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await desk.close();
});

describe('the connection', () => {
  const env = { PROLIFE_DESK_URL: 'https://desk.example.ts.net', PROLIFE_DESK_TOKEN: TOKEN };

  it('is off until both settings are there', () => {
    expect(deskConfig({})).toBeNull();
    expect(deskConfig({ ...env, PROLIFE_DESK_TOKEN: ' ' })).toBeNull();
    expect(deskConfig({ ...env, PROLIFE_DESK_URL: '' })).toBeNull();
    expect(deskConfig(env)).toEqual({ origin: 'https://desk.example.ts.net', token: TOKEN });
  });

  it('stays off in the demo, on the landing-only site and when sign-in is skipped', () => {
    expect(deskConfig({ ...env, JOBFILL_DEMO: '1' })).toBeNull();
    expect(deskConfig({ ...env, SITE_LANDING_ONLY: '1' })).toBeNull();
    expect(deskConfig({ ...env, DEV_SKIP_SIGN_IN: '1', NODE_ENV: 'development' })).toBeNull();
  });

  it.each([
    ['http://127.0.0.1:8765', true], ['http://100.101.102.103:8765/', true], ['http://desk.example.ts.net:8765', true],
    ['http://desk.example', false], ['http://100.128.0.1', false], ['http://192.168.1.4:8765', false], ['http://100.64.0.1.example', false],
    ['ftp://127.0.0.1', false], ['https://me:pw@desk.example', false], ['https://desk.example/path', false], ['https://desk.example/?a=1', false],
  ])('takes %s: %s, so the token never travels unencrypted or to a longer address', (url, on) => {
    expect(deskConfig({ ...env, PROLIFE_DESK_URL: url }) !== null).toBe(on);
  });
});

describe('reading', () => {
  it('refuses everyone but the owner before the desk hears anything', async () => {
    for (const who of ['none', 'stranger']) {
      viewer.mockResolvedValue(who);
      for (const path of ['queue', 'review', 'job/4', 'clean/4']) expect((await open(path)).status).toBe(401);
    }
    requireOwner.mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(decideDeskAction(skip)).rejects.toThrow('NEXT_REDIRECT');
    expect(desk.received).toEqual([]);
  });

  it('answers that it isn’t connected while it is off', async () => {
    vi.stubEnv('PROLIFE_DESK_TOKEN', '');
    expect((await open('queue')).status).toBe(404);
    expect(await decideDeskAction(skip)).toMatchObject({ ok: false, kind: 'refused' });
    expect(desk.received).toEqual([]);
  });

  it.each([
    'decision', 'desk.js', '', 'queue/1', 'review/4', 'job', 'job/0', 'job/x', 'job/4/0', 'job/-4', 'job/4%2F..', 'clean/4/0/light', 'clean/4/0/dark/1',
    'attachment/4', 'attachment10/4', '../queue', 'clean/../queue', 'clean/99999999999', 'changes/4/1000',
  ])('refuses the unlisted address “%s” itself', async (path) => {
    expect((await open(path)).status).toBe(404);
    expect(desk.received).toEqual([]);
  });

  it('sends the token and hands the browser only what the page shows', async () => {
    const queue = await open('queue');
    expect(queue.headers.get('cache-control')).toBe('private, no-store');
    expect(await queue.json()).toEqual([{ id: 4, version: 3, title: 'Paper Kestrel: Frontend Developer', location: 'Munich', state: 'review', hold: false, salary: { value: '80000' }, open: 1, workMode: '', language: 'English, German B2', listed: '', fit: 77, sentAt: null }]);
    const text = await (await open('job/4')).text();
    expect(text).not.toMatch(/secret|synthetic|127\.0\.0\.1/);
    expect((JSON.parse(text) as DeskJob).form!.questions).toMatchObject([
      { name: 'Salary', value: '80000', pay: true, filled: true, free: true },
      { name: 'Source', value: '', stop: 'A friend', free: false },
      { name: 'constructor', value: 'Robin', options: [], filled: true, free: true },
    ]);
    expect(await (await open('memory')).json()).toEqual({ digest: 'bank-1', floor: 70000, target: 85000, answers: [['Work permit', 'EU citizen']] });
    expect(await (await open('decisions')).json()).toMatchObject([{ subject: 'skip', reason: 'Pay', title: 'A: B' }]);
    const review = await (await open('review')).text();
    expect(review).not.toContain('secret');
    expect(JSON.parse(review)).toMatchObject([{ id: 4, version: 3, chosen: [['Source', 'LinkedIn']], salary: { value: '80000', scout: true } }]);
    expect(desk.received.every(({ method, headers }) => method === 'GET' && headers.authorization === `Bearer ${TOKEN}`)).toBe(true);
  });

  it('passes on PDFs and pages with its own content types, and 204 after the last page', async () => {
    const pdf = await open('clean/4');
    expect([pdf.status, pdf.headers.get('content-type'), pdf.headers.get('x-content-type-options')]).toEqual([200, 'application/pdf', 'nosniff']);
    expect((await open('changes/4/0/dark')).headers.get('content-type')).toBe('image/png');
    expect((await open('changes/4/1/dark')).status).toBe(204);
    desk.answer = (_, response) => response.writeHead(200, { 'content-type': 'application/pdf' }).end('<script>alert(1)</script>');
    expect((await open('clean/4')).status).toBe(502);
    expect((await open('clean/4/0')).status).toBe(502);
  });

  it('drops links that aren’t web links', async () => {
    for (const url of ['javascript:alert(1)', 'data:text/html,x', 'https://me:pw@jobs.example']) {
      desk.detail = rawDetail({ url, form: { url, fields: {} } });
      expect(await (await open('job/4')).json()).toMatchObject({ url: null, form: { url: null } });
    }
  });

  it('says the computer is away, and never answers with an empty queue', async () => {
    await desk.close();
    const response = await open('queue');
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ kind: 'away', error: expect.stringContaining('isn’t reachable') as string });
  });

  it.each([
    ['a redirect', 302, '', 502, 'broken'], ['a refused key', 403, '', 502, 'refused'], ['a proxy without the desk', 502, '', 503, 'away'],
    ['a page that isn’t JSON', 200, '<html>', 502, 'broken'], ['its own failure', 500, '{"error":"private-title"}', 502, 'broken'], ['another shape', 200, '{"jobs":{}}', 502, 'broken'],
    ['an application it can’t read', 200, '{"jobs":[{"id":"4","title":"private-title"}]}', 502, 'broken'],
  ])('tells %s apart, without quoting it', async (_, status, body, shown, kind) => {
    desk.answer = (__, response) => response.writeHead(status, { location: `${desk.origin}/elsewhere` }).end(body);
    const response = await open('queue');
    const text = await response.text();
    expect([response.status, (JSON.parse(text) as { kind: string }).kind]).toEqual([shown, kind]);
    expect(text).not.toContain('private-title');
    expect(desk.received).toHaveLength(1);
    expect(logged).not.toHaveBeenCalled();
  });

  it('stops reading an answer that is too large, or that never ends', async () => {
    desk.answer = (_, response) => response.writeHead(200).end(Buffer.alloc(9 * 1024 * 1024, ' '));
    expect(await (await open('queue')).json()).toMatchObject({ kind: 'broken' });
    const real = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => real(60));
    desk.answer = (_, response) => { response.writeHead(200).write('{'); };
    expect(await (await open('queue')).json()).toMatchObject({ kind: 'away' });
  });
});

describe('deciding', () => {
  const sent = () => desk.received.map(({ method, path, body }) => ({ method, path, body: JSON.parse(body) as unknown }));

  it('sends exactly the version the owner saw, once', async () => {
    expect(await decideDeskAction(skip)).toEqual({ ok: true, message: 'Saved and sent', reload: false });
    expect(sent()).toEqual([{ method: 'POST', path: '/decision', body: skip }]);
    expect(desk.received[0]!.headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' });
  });

  it('sends each kind of decision in the desk’s own shape', async () => {
    await decideDeskAction({ event: 'revise', id: 4, version: 3, reason: ' Too long ' });
    await decideDeskAction({ event: 'answer', id: 4, version: 3, question: 'Source', answer: 'LinkedIn' });
    await decideDeskAction({ event: 'settings', digest: 'bank-1', floor: 70000, target: 80000, answers: [['Work permit', 'EU']] });
    await decideDeskAction({ event: 'pushback', id: 4, requirements: [' GraphQL '], note: '' });
    expect(sent().map(({ body }) => body)).toEqual([
      { event: 'revise', id: 4, version: 3, reason: 'Too long', feedback: 'Too long' },
      { event: 'answer', id: 4, version: 3, question: 'Source', answer: 'LinkedIn' },
      { event: 'settings', digest: 'bank-1', floor: 70000, target: 80000, answers: { 'Work permit': 'EU' } },
      { event: 'pushback', id: 4, requirements: [' GraphQL '], note: '' },
    ]);
  });

  const batch = { event: 'approve-batch', jobs: [{ id: 4, version: 3 }, { id: 5, version: 1 }] } satisfies DeskDecision;

  it('sends a batch once and passes on which were approved and which refused', async () => {
    desk.answer = (_, response) => response.writeHead(200).end(JSON.stringify({ approved: [5], refused: [{ id: 4, error: 'Stale\n decision' }], message: 'Sent to Scout' }));
    expect(await decideDeskAction(batch)).toEqual({
      ok: true, message: 'Sent to Scout', reload: false, batch: { approved: [5], refused: [{ id: 4, error: 'Stale decision' }] },
    });
    expect(sent()).toEqual([{ method: 'POST', path: '/decision', body: batch }]);
  });

  it.each(['approve-later-batch', 'submit-batch'] as const)('sends %s under its own name, so a desk that doesn’t know it refuses instead of submitting', async (event) => {
    desk.answer = (_, response) => response.writeHead(200).end(JSON.stringify({ approved: [4, 5], refused: [], message: 'Saved' }));
    expect(await decideDeskAction({ ...batch, event })).toMatchObject({ ok: true, batch: { approved: [4, 5] } });
    expect(sent().map(({ body }) => body)).toEqual([{ ...batch, event }]);
    desk.answer = (_, response) => response.writeHead(200).end(JSON.stringify({ message: 'Saved' }));
    expect(await decideDeskAction({ ...batch, event })).toMatchObject({ ok: false, kind: 'unknown' });
  });

  it.each([
    ['leaves one out', { approved: [5], refused: [], message: '' }], ['counts one twice', { approved: [4, 5], refused: [{ id: 5, error: '' }], message: '' }],
    ['names another', { approved: [4, 6], refused: [], message: '' }], ['says only that it saved', { message: 'Saved and sent' }],
  ])('calls a batch unknown when the answer %s', async (_, body) => {
    desk.answer = (__, response) => response.writeHead(200).end(JSON.stringify(body));
    expect(await decideDeskAction(batch)).toMatchObject({ ok: false, kind: 'unknown' });
    expect(desk.received).toHaveLength(1);
  });

  it.each([
    ['one of Scout’s own events', { event: 'claim', id: 4, version: 3, reason: '' }], ['no version', { event: 'approve', id: 4, reason: '' }],
    ['an extra field', { ...skip, state: 'submitted' }], ['no feedback', { event: 'revise', id: 4, version: 3, reason: ' ' }],
    ['several applications', { ...skip, id: [4, 5] }], ['an empty batch', { ...batch, jobs: [] }], ['the same application twice', { ...batch, jobs: [{ id: 4, version: 3 }, { id: 4, version: 2 }] }], ['a long pushback note', { event: 'pushback', id: 4, requirements: ['A'], note: 'x'.repeat(2001) }],
    ['settings without the bank they came from', { event: 'settings', floor: null, target: null, answers: [] }], ['a pushback on nothing', { event: 'pushback', id: 4, requirements: [], note: '' }],
  ])('refuses %s before the desk hears it', async (_, decision) => {
    expect(await decideDeskAction(decision as DeskDecision)).toMatchObject({ ok: false, kind: 'refused' });
    expect(desk.received).toEqual([]);
  });

  it('refuses more than the desk takes', async () => {
    const answers = Array.from({ length: 8 }, (_, i): [string, string] => [`Question ${i}`, 'x'.repeat(15_000)]);
    expect(await decideDeskAction({ event: 'settings', digest: 'bank-1', floor: null, target: null, answers })).toMatchObject({ ok: false, kind: 'refused' });
    expect(desk.received).toEqual([]);
  });

  it('shows why the desk refused a stale version', async () => {
    desk.answer = (_, response) => response.writeHead(409).end(JSON.stringify({ error: 'Stale decision.\n Reload the page.' }));
    expect(await decideDeskAction(skip)).toEqual({ ok: false, kind: 'refused', message: 'Stale decision. Reload the page.' });
  });

  it('knows that nothing was sent when the computer is off', async () => {
    await desk.close();
    expect(await decideDeskAction(skip)).toMatchObject({ ok: false, kind: 'away', message: expect.stringContaining('Nothing was sent') as string });
  });

  it.each([
    ['times out', null], ['drops the connection', 'drop'], ['redirects', 307], ['fails', 500], ['is a proxy without the desk', 502],
    ['answers with something unreadable', 200], ['reports its own failure', 'error'],
  ])('says the result is unknown and never sends it again when the desk %s', async (_, how) => {
    const real = AbortSignal.timeout.bind(AbortSignal);
    if (how === null) vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => real(60));
    desk.answer = (request, response) => {
      if (how === 'drop') request.socket.destroy();
      else if (how === 'error') response.writeHead(500, { 'content-type': 'application/json' }).end('{"error":"private-detail"}');
      else if (typeof how === 'number') response.writeHead(how, { location: `${desk.origin}/decision` }).end('<html>');
    };
    expect(await decideDeskAction(skip)).toMatchObject({ ok: false, kind: 'unknown' });
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(desk.received).toHaveLength(1);
    expect(logged).not.toHaveBeenCalled();
  });

  it('can be reached only from the review desk’s own components', () => {
    const web = join(__dirname, '..');
    const importers = ['app', 'components', 'lib', 'mcp', 'worker'].flatMap((folder) =>
      readdirSync(join(web, folder), { recursive: true, encoding: 'utf8' }).filter((file) => /\.tsx?$/.test(file)).map((file) => join(web, folder, file)))
      .filter((file) => /desk-actions'|\.decide\(/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(web, file).split(sep).join('/')).sort();
    expect(importers).toEqual(['components/desk/review-desk.tsx', 'lib/desk-actions.ts']);
  });
});

describe('what the page makes of it', () => {
  const queue = (...states: string[]): DeskQueueJob[] => states.map((state, i) => ({ id: i + 1, version: 1, title: `Company ${i + 1}: Role`, location: '', state, hold: false, salary: null, open: 0, workMode: '', language: '', listed: '', fit: null, sentAt: null }));

  it('sorts every state into a view, and an unknown one into Processing', () => {
    expect(['held', 'review', 'questions', 'unconfirmed'].map(viewOf)).toEqual(['needs', 'needs', 'needs', 'needs']);
    expect(['queued', 'authorized', 'a new state'].map(viewOf)).toEqual(['processing', 'processing', 'processing']);
    expect(['submitted', 'skipped', 'ineligible', 'borderline'].map(viewOf)).toEqual(['done', 'done', 'done', 'done']);
    expect(['review', 'questions', 'queued', 'skipped'].map(toneOf)).toEqual(['ready', 'waiting', 'processing', 'done']);
    expect(stateLabel({ state: 'review', open: 2 })).toBe('Ready, 2 questions');
  });

  it('opens the ones only the owner can finish first, after this one and around', () => {
    expect(nextUp(queue('review', 'held', 'review', 'prepared'), 3)?.id).toBe(1);
    expect(nextUp(queue('held', 'review', 'prepared', 'queued'), 2)?.id).toBe(3);
    expect(nextUp(queue('review', 'queued'), 1)).toBeUndefined();
  });

  it('keeps an approved one under Needs you, but never opens it by itself', () => {
    expect(viewOf('approved')).toBe('needs');
    expect(nextUp(queue('approved', 'held'), null)?.id).toBe(2);
    expect(nextUp(queue('approved', 'queued'), null)).toBeUndefined();
    expect([queue('review'), queue('review', 'review'), queue('review', 'approved')].map(opensList)).toEqual([false, true, true]);
  });

  it('keeps the strip to the latest finished ones and the open one', () => {
    const jobs = queue('review', ...Array.from({ length: 12 }, () => 'submitted'), 'held');
    expect(strip(jobs, 13).map((job) => job.id)).toEqual([1, 14, 2, 3, 4, 5, 6, 7, 8, 9, 13]);
  });

  it('leaves a borderline one set aside: gray, never opened by itself, and still there to bring back', () => {
    const jobs = queue('borderline', 'submitted', 'held', 'queued', 'review');
    expect(toneOf('borderline')).toBe('waiting');
    expect(stateLabel({ state: 'borderline', open: 0 })).toBe('Set aside');
    expect(strip(jobs, null).map((job) => job.id)).toEqual([5, 3, 1, 4, 2]);
    expect(strip(queue(...Array.from({ length: 10 }, () => 'borderline')), null)).toHaveLength(10);
    expect(nextUp(queue('borderline', 'queued'), null)).toBeUndefined();
    expect(nextUp(queue('borderline', 'held'), 1)?.id).toBe(2);
    expect(FORWARD.borderline).toEqual({ event: 'allow', label: 'Allow tailoring' });
    expect(canSkip('borderline')).toBe(true);
  });

  it('reads a hostile posting as plain text', () => {
    const posting = readPosting('# Title\nURL: https://jobs.example\n## About\n<img src=x onerror=alert(1)>\n- [x](javascript:alert(1))\n- **Fluent English**\n### More\nTwo');
    expect(posting.blocks).toEqual([
      { kind: 'heading', lines: ['About'] }, { kind: 'text', lines: ['<img src=x onerror=alert(1)>'] },
      { kind: 'list', lines: ['[x](javascript:alert(1))', 'Fluent English'] }, { kind: 'subheading', lines: ['More'] }, { kind: 'text', lines: ['Two'] },
    ]);
    expect(posting).toMatchObject({ meta: ['URL: https://jobs.example'], limits: ['Fluent English'] });
  });

  it('marks wording without losing or repeating any text, and stays quick on a posting built to be slow', () => {
    const text = 'Fluent English, 3+ years of React, hybrid.';
    expect(highlight(text, 'posting').map((part) => part.text).join('')).toBe(text);
    expect(highlight(text, 'posting').filter((part) => part.mark).map((part) => part.text)).toEqual(['Fluent English', '3+ years', 'React', 'hybrid']);
    const began = performance.now();
    readPosting(Array.from({ length: 200 }, () => '1 year '.repeat(700)).join('\n')).blocks.forEach((block) => highlight(block.lines[0]!, 'posting'));
    highlight('no a '.repeat(200_000), 'evidence');
    expect(performance.now() - began).toBeLessThan(5_000);
  });

  it('shows money in short, and leaves words alone', () => {
    expect(['95000', '92500', '800', 'As agreed'].map(money)).toEqual(['€95k', '€92,500', '€800', 'As agreed']);
  });

  it('allows a pushback on anything but a match or a point under review', () => {
    const row = { requirement: 'GraphQL', status: 'GAP' as const, category: 'hard', blocking: false, evidence: '' };
    const job = (result?: 'checking' | 'kept') => ({ pushbacks: result ? [{ id: 1, requirement: 'GraphQL', note: '', result, reply: '' }] : [] }) as unknown as DeskJob;
    expect([job(), job('kept'), job('checking')].map((one) => canPushBack(one, row))).toEqual([true, true, false]);
    expect(canPushBack(job(), { ...row, status: 'MATCH' })).toBe(false);
  });

  it('takes the language and salary from the posting, then from the notes, and leaves odd values out', async () => {
    const read = { workMode: 'remote', language: 'German C1', salary: '€70,000/year' };
    desk.jobs = [
      rawJob({ id: 1, notes: 'German (good); €61,000–€82,000/year', vacancy: null }),
      rawJob({ id: 2, notes: 'not stated; salary not listed', vacancy: { language: 'not stated', salary: null } }),
      rawJob({ id: 3, vacancy: read, submittedAt: '2026-12-24T09:00:00.123456+00:00' }),
      rawJob({ id: 5, notes: '', vacancy: { workMode: 'remote', language: 'German C1', salary: 75000 } }),
      rawJob({ id: 6, notes: '', vacancy: { salary: ' salary not listed ' } }),
      rawJob({ id: 4, notes: 7, vacancy: 'gone', scores: { overall_score: 'high' }, submittedAt: 'yesterday' }),
    ];
    const rows = (await (await open('queue')).json()) as DeskQueueJob[];
    expect(rows.map(({ language, listed, workMode, fit, sentAt }) => [language, listed, workMode, fit, sentAt])).toEqual([
      ['', '', '', null, null],
      ['', '', '', 77, null],
      ['German C1', '', 'remote', 77, null],
      ['German C1', '€70,000/year', 'remote', 77, '2026-12-24T09:00:00.123456+00:00'],
      ['', '', '', 77, null],
      ['German (good)', '€61,000–€82,000/year', '', 77, null],
    ]);
  });

  it('counts open questions only while the desk takes answers', async () => {
    desk.jobs = [rawJob({ id: 1, state: 'submitted' }), rawJob({ id: 2, state: 'questions' })];
    expect(((await (await open('queue')).json()) as DeskQueueJob[]).map(({ id, open: left }) => [id, left])).toEqual([[2, 1], [1, 0]]);
  });
});
