import { createServer, type IncomingMessage, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';

/** Every company, answer and number here is invented. */
export const TOKEN = 'synthetic-desk-token';

export const rawJob = (change: Record<string, unknown> = {}) => ({
  id: 4, issue: 5, version: 3, state: 'review', title: 'Paper Kestrel: Frontend Developer', url: 'https://jobs.example/kestrel',
  location: 'Munich', notes: 'English, German B2; hybrid', slug: 'secret-slug', digest: 'secret-digest', evidence: 'secret-evidence',
  scores: { verdict: 'GREENLIT', hard_score: 82.5, overall_score: 77, blocking_constraints: [] },
  form: {
    url: 'https://apply.example/kestrel',
    fields: { Salary: '80000', Source: '', constructor: 'Robin' },
    ask: { Salary: { options: ['80000', '90000'], suggest: '80000', other: true }, Source: { options: ['LinkedIn', 'A friend'], suggest: 'LinkedIn', stop: 'A friend' } },
    picked: ['Salary'], salary: { field: 'Salary', min: 70000 },
    attachments: [{ label: 'Cover letter', path: 'output/secret-path.pdf', sha256: 'secret-sha' }],
  },
  ...change,
});

export const rawDetail = (change: Record<string, unknown> = {}) => ({
  ...rawJob(), posting: '## Role\n- Fluent English', resumeVersion: 'default', pdf: true, approved: false, visits: null, pushbacks: [],
  requirements: [
    { requirement: 'React', status: 'MATCH', category: 'hard', evidence: 'Three years.' },
    { requirement: 'GraphQL', status: 'GAP', category: 'hard', evidence: 'No GraphQL experience.' },
  ],
  ...change,
});

export const rawReview = (change: Record<string, unknown> = {}) => {
  const { id, version, title, location } = { ...rawJob(), ...change } as ReturnType<typeof rawJob>;
  return {
    id, version, title, location, warnings: [] as string[], hard: 82.5, review: 'Strong on React.',
    changes: [{ where: 'Profile', before: 'Builds web apps', after: 'Builds React apps' }], points: [{ requirement: 'GraphQL', status: 'GAP' }],
    salary: { value: '80000', listed: true, scout: true }, chosen: { Source: 'LinkedIn' }, site: 'apply.example', documents: ['Cover letter'],
    ...Object.fromEntries(Object.entries(change).filter(([key]) => ['warnings', 'changes', 'salary', 'path'].includes(key))),
  };
};

export interface Received { method: string; path: string; headers: IncomingMessage['headers']; body: string }

/** A review desk over real HTTP. `answer` replaces what it does with a request; every request is recorded. */
export async function fakeDesk() {
  const received: Received[] = [];
  const desk = {
    origin: '', received,
    jobs: [rawJob()] as unknown[],
    detail: rawDetail() as unknown,
    answer: null as RequestListener | null,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const path = request.url ?? '';
      received.push({ method: request.method ?? '', path, headers: request.headers, body: Buffer.concat(chunks).toString('utf8') });
      if (desk.answer) return desk.answer(request, response);
      if (request.headers.authorization !== `Bearer ${TOKEN}`) return response.writeHead(403).end();
      const json = (value: unknown, status = 200) => response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
      if (request.method === 'POST') return json({ message: 'Saved and sent' });
      if (path === '/queue') return json({ jobs: desk.jobs, memory: { digest: 'bank-1', floor: 70000, target: 85000, answers: { 'Work permit': 'EU citizen' } } });
      if (path === '/decisions') return json([{ id: 1, at: '2026-12-28 09:00:00', job: 4, kind: 'decision', subject: 'skip', choice: null, reason: 'Pay', context: { title: 'A: B' } }]);
      if (path === '/review') return json([rawReview({ path: '/secret/path' })]);
      if (path === '/job/4') return json(desk.detail);
      if (path === '/clean/4') return response.writeHead(200).end('%PDF-1.4 invented');
      if (path === '/changes/4/0/dark') return response.writeHead(200).end(Buffer.from('\x89PNG invented', 'latin1'));
      if (path === '/changes/4/1/dark') return response.writeHead(204).end();
      return response.writeHead(404).end('<h1>404</h1>');
    });
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  desk.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return desk;
}
