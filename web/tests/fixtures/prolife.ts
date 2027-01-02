import { createHash } from 'node:crypto';
import type { ProlifeConfig } from '@/lib/prolife/config';

/** A made-up private repository. Every number, name and byte here is invented. */
export const config: ProlifeConfig = { repository: 'example/scout', token: 'synthetic-token', authors: ['example'] };
const base = 'https://api.github.com/repos/example/scout';

export const BATCH = 400;
export const SENT_AT = '2026-12-12T09:30:00.123456+00:00';
const id = (text: string) => createHash('sha1').update(text).digest('hex');
export const TIP = id('tip');
export const PINNED = id('pinned');
export const PDF = Buffer.from('%PDF-1.4 the version that was sent');
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export function manifest(issue = 401, change: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1, issue, batch: BATCH, company: 'Paper Kestrel', role: 'Designer',
    sourceUrl: `https://jobs.example/${issue}`, applyUrl: null, sourceId: `example:${issue}`, posted: '2026-12-10',
    jev: 86.5, location: 'Munich', workMode: 'onsite', language: 'English', salary: null,
    fit: { hard: 80, overall: null }, preparation: 'review', artifacts: { resume: 'resume/cv.pdf' },
    submission: { submittedAt: null, resumeCommit: null, resumeSha256: null },
    ...change,
  };
}

export const sent = {
  preparation: 'submitted',
  submission: { submittedAt: SENT_AT, resumeCommit: PINNED, resumeSha256: digest(PDF) },
};

export function issue(number: number, labels: string[], change: Record<string, unknown> = {}) {
  return {
    number, body: null as string | null, repository_url: base, user: { login: 'example' }, state: 'open',
    labels: labels.map((name) => ({ name })), parent_issue_url: `${base}/issues/${BATCH}`, ...change,
  };
}

type File = { bytes: Buffer; mode?: string };

/** GitHub as far as the reader can see it. Change a field, then read. */
export function fakeGitHub() {
  const state = {
    private: true,
    status: 200,
    requests: [] as { url: string; init: RequestInit }[],
    parent: issue(BATCH, ['scout:batch', 'scout:ready'], {
      parent_issue_url: null, body: '```json\n{"schemaVersion":1,"batchKey":"2026-12-12-am","count":1}\n```',
    }),
    children: [issue(401, ['scout:application', 'prep:review'])],
    commits: { [TIP]: {}, [PINNED]: {} } as Record<string, Record<string, File>>,
    put(path: string, bytes: Buffer | object, commit = TIP, mode?: string) {
      state.commits[commit]![path] = { bytes: Buffer.isBuffer(bytes) ? bytes : Buffer.from(JSON.stringify(bytes)), mode };
    },
    fetch: (async (input: string | URL | Request, init: RequestInit = {}) => {
      const url = String(input);
      state.requests.push({ url, init });
      if (state.status !== 200) return new Response('private detail', { status: state.status });
      const path = url.slice(base.length);
      if (path === '') return Response.json({ id: 77, private: state.private });
      if (path === `/issues/${BATCH}`) return Response.json(state.parent);
      if (path.startsWith('/issues?')) return Response.json([state.parent]);
      if (path.startsWith(`/issues/${BATCH}/sub_issues`)) {
        const page = Number(new URL(url).searchParams.get('page'));
        return Response.json(state.children.slice((page - 1) * 100, page * 100));
      }
      if (path === '/git/ref/heads/outputs') return Response.json({ object: { sha: TIP } });
      for (const [commit, files] of Object.entries(state.commits)) {
        if (path === `/git/trees/${commit}`) {
          return Response.json({ truncated: false, tree: [{ path: 'applications', mode: '040000', type: 'tree', sha: id(`folder ${commit}`) }] });
        }
        if (path === `/git/trees/${id(`folder ${commit}`)}?recursive=1`) {
          return Response.json({
            truncated: false,
            tree: Object.entries(files).map(([name, { bytes, mode = '100644' }]) => ({
              path: name, mode, type: 'blob', sha: id(commit + name), size: bytes.byteLength,
            })),
          });
        }
        for (const [name, { bytes }] of Object.entries(files)) {
          if (path === `/git/blobs/${id(commit + name)}`) return new Response(new Uint8Array(bytes));
        }
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch,
  };
  state.put('401-paper-kestrel/application.json', manifest());
  return state;
}
