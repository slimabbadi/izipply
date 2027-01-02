import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { ProlifeConfig } from './config';
import { readBatchBody, readManifest, UnusableRecord, type Evidence } from './evidence';

/** Something the owner can act on. */
export class ProlifeProblem extends Error {
  /** `shown` is written here for the owner. It never names the repository, a path or a token. */
  constructor(readonly shown: string, options?: ErrorOptions) {
    super(shown, options);
  }
}

const API = 'https://api.github.com';
const TIMEOUT_MS = 20_000;
const JSON_LIMIT = 8 * 1024 * 1024;
const MANIFEST_LIMIT = 64 * 1024;
const RESUME_LIMIT = 10 * 1024 * 1024;
const PAGE = 100;
const MAX_PAGES = 5;
const PARALLEL = 6;

const CHANGED = 'ProLife changed while izipply was reading it. Refresh and try again.';

const sha = z.string().regex(/^[0-9a-f]{40}$/);
const issueSchema = z.object({
  number: z.int().positive(),
  body: z.string().nullable(),
  repository_url: z.string(),
  user: z.object({ login: z.string() }).nullable(),
  labels: z.array(z.object({ name: z.string() })),
  state: z.enum(['open', 'closed']),
  parent_issue_url: z.string().nullish(),
  pull_request: z.unknown().optional(),
});
type Issue = z.output<typeof issueSchema>;
const treeSchema = z.object({
  truncated: z.boolean(),
  tree: z.array(z.object({ path: z.string(), mode: z.string(), type: z.string(), sha, size: z.number().optional() })),
});
type TreeEntry = z.output<typeof treeSchema>['tree'][number];

export interface BatchSummary {
  number: number;
  key: string;
  count: number;
  open: boolean;
}

export interface SourceRecord {
  /** The stable identity: GitHub's own repository number and the child issue number. */
  source: string;
  issue: number;
  title: string;
  /** ProLife's own labels, shown as they are. Neither one proves a submission. */
  preparation: string | null;
  recruitment: string | null;
  evidence: Evidence | null;
  /** Why there is no usable evidence. */
  problem: string | null;
}

export interface Batch extends BatchSummary {
  records: SourceRecord[];
}

async function readLimited(response: Response, limit: number): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > limit) throw new ProlifeProblem('GitHub sent more data than izipply accepts for one file.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Reads one private repository. It only ever sends GET requests. */
export function prolifeReader(config: ProlifeConfig, signal?: AbortSignal, fetcher: typeof fetch = fetch) {
  const repositoryUrl = `${API}/repos/${config.repository}`;

  async function get(path: string, limit: number, accept = 'application/vnd.github+json'): Promise<Buffer> {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
      const response = await fetcher(`${repositoryUrl}${path}`, {
        headers: { accept, authorization: `Bearer ${config.token}`, 'user-agent': 'izipply', 'x-github-api-version': '2022-11-28' },
        cache: 'no-store',
        // A redirect means the repository moved; the token must not follow it.
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      if (response.ok) return await readLimited(response, limit);
      await response.body?.cancel();
      if (response.status === 401) throw new ProlifeProblem('GitHub no longer accepts the ProLife token. Replace it on the server.');
      if (response.status === 429 || (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0')) {
        throw new ProlifeProblem('GitHub asked to slow down. Try again in a few minutes.');
      }
      if (response.status === 403 || response.status === 404) {
        throw new ProlifeProblem('GitHub couldn’t find that, or the ProLife token may not read it.');
      }
      throw new ProlifeProblem(`GitHub answered with an error (${response.status}). Try again later.`);
    } catch (error) {
      if (error instanceof ProlifeProblem) throw error;
      signal?.throwIfAborted();
      throw new ProlifeProblem('GitHub couldn’t be reached. Try again.', { cause: error });
    }
  }

  async function json<T>(path: string, schema: z.ZodType<T>): Promise<T> {
    const raw = await get(path, JSON_LIMIT);
    try {
      return schema.parse(JSON.parse(raw.toString('utf8')));
    } catch {
      throw new ProlifeProblem('GitHub sent an answer izipply can’t read.');
    }
  }

  async function issues(path: string): Promise<Issue[]> {
    const found: Issue[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const rows = await json(`${path}${path.includes('?') ? '&' : '?'}per_page=${PAGE}&page=${page}`, z.array(issueSchema));
      found.push(...rows);
      if (rows.length < PAGE) return found;
    }
    throw new ProlifeProblem('There are more ProLife issues than izipply can read at once.');
  }

  const repositoryId = async () => {
    const repository = await json('', z.object({ id: z.int(), private: z.boolean() }));
    if (!repository.private) throw new ProlifeProblem('The ProLife repository isn’t private, so izipply won’t read it.');
    return repository.id;
  };

  const names = (issue: Issue) => issue.labels.map((label) => label.name);
  const labelled = (issue: Issue, prefix: string) => {
    const found = names(issue).filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length));
    return found.length ? found.join(', ') : null;
  };
  const trusted = (issue: Issue) => !issue.pull_request
    && issue.repository_url.toLowerCase() === repositoryUrl.toLowerCase()
    && !!issue.user && config.authors.includes(issue.user.login);

  /** A batch ProLife finished publishing. Its history issues have another shape and no proof of what was sent. */
  function summary(issue: Issue): BatchSummary | null {
    const tags = names(issue);
    if (!trusted(issue) || !tags.includes('scout:batch') || !tags.includes('scout:ready') || tags.includes('scout:history')) return null;
    const body = readBatchBody(issue.body);
    return body && { number: issue.number, key: body.batchKey, count: body.count, open: issue.state === 'open' };
  }

  /** Every file under `applications/` at one commit, by its path below that folder. */
  async function applicationFiles(commit: string): Promise<Map<string, TreeEntry>> {
    const root = await json(`/git/trees/${commit}`, treeSchema);
    const folder = root.tree.find((entry) => entry.path === 'applications' && entry.type === 'tree');
    if (!folder) return new Map();
    const all = await json(`/git/trees/${folder.sha}?recursive=1`, treeSchema);
    if (root.truncated || all.truncated) throw new ProlifeProblem('The ProLife archive is too large to read at once.');
    // Plain files only: a symlink or submodule could point somewhere else.
    return new Map(all.tree.filter((entry) => entry.type === 'blob' && entry.mode.startsWith('100')).map((entry) => [entry.path, entry]));
  }

  const blob = (entry: TreeEntry, limit: number) => {
    if ((entry.size ?? 0) > limit) throw new UnusableRecord('One of its files is too large.');
    return get(`/git/blobs/${entry.sha}`, limit, 'application/vnd.github.raw+json');
  };

  const manifestsOf = (files: Map<string, TreeEntry>, issue: number) =>
    [...files.values()].filter((entry) => new RegExp(`^${issue}-[a-z0-9-]+/application\\.json$`).test(entry.path));

  async function evidenceOf(files: Map<string, TreeEntry>, child: Issue, batch: number) {
    if (!trusted(child) || !names(child).includes('scout:application')
      || child.parent_issue_url?.toLowerCase() !== `${repositoryUrl}/issues/${batch}`.toLowerCase()) {
      throw new UnusableRecord('It isn’t a ProLife application from a trusted author.');
    }
    const manifests = manifestsOf(files, child.number);
    if (!manifests.length) throw new UnusableRecord('ProLife hasn’t published its application.json yet.');
    if (manifests.length > 1) throw new UnusableRecord('ProLife has more than one application.json for it.');
    const entry = manifests[0]!;
    const evidence = readManifest((await blob(entry, MANIFEST_LIMIT)).toString('utf8'), child.number, batch);
    return { evidence, folder: entry.path.slice(0, -'/application.json'.length) };
  }

  async function open(batch: number) {
    const id = await repositoryId();
    const parent = summary(await json(`/issues/${batch}`, issueSchema));
    if (!parent) throw new ProlifeProblem('That isn’t a finished ProLife batch.');
    const children = await issues(`/issues/${batch}/sub_issues`);
    if (children.length !== parent.count || new Set(children.map((child) => child.number)).size !== parent.count) {
      throw new ProlifeProblem('This batch doesn’t have the number of applications it says it has. Check it in ProLife.');
    }
    const ref = await json('/git/ref/heads/outputs', z.object({ object: z.object({ sha }) }));
    return { id, parent, children, files: await applicationFiles(ref.object.sha) };
  }

  return {
    /** The batches ready to review, newest first. */
    async batches(): Promise<BatchSummary[]> {
      await repositoryId();
      return (await issues('/issues?state=all&labels=scout%3Abatch,scout%3Aready'))
        .map(summary).filter((batch) => batch !== null).sort((a, b) => b.number - a.number);
    },

    /** One batch at one commit of the archive. `only` reads the evidence of a single application. */
    async batch(number: number, only?: number): Promise<Batch> {
      const { id, parent, children, files } = await open(number);
      const wanted = children.filter((child) => only === undefined || child.number === only);
      const records: SourceRecord[] = [];
      const read = async (child: Issue): Promise<SourceRecord> => {
        const base = {
          source: `${id}#${child.number}`, issue: child.number,
          title: `Application ${child.number}`,
          preparation: labelled(child, 'prep:'), recruitment: labelled(child, 'recruitment:'),
        };
        try {
          const { evidence } = await evidenceOf(files, child, number);
          return { ...base, title: `${evidence.manifest.company}, ${evidence.manifest.role}`, evidence, problem: null };
        } catch (error) {
          if (error instanceof UnusableRecord) return { ...base, evidence: null, problem: error.message };
          throw error;
        }
      };
      for (let start = 0; start < wanted.length; start += PARALLEL) {
        records.push(...await Promise.all(wanted.slice(start, start + PARALLEL).map(read)));
      }
      return { ...parent, records };
    },

    /**
     * The exact PDF that was sent: read at the commit the submission names and returned only when its bytes
     * match the recorded digest. A later version is never offered in its place.
     */
    async resume(batch: number, issue: number): Promise<Buffer> {
      const { children, files } = await open(batch);
      const child = children.find((candidate) => candidate.number === issue);
      if (!child) throw new ProlifeProblem('That application isn’t in this batch.');
      try {
        const { evidence: { manifest, submission }, folder } = await evidenceOf(files, child, batch);
        if (!submission) throw new UnusableRecord('It hasn’t been confirmed as sent.');
        const path = manifest.artifacts.resume;
        // Matched against the commit's own file list, so a path can only ever name a file in this folder.
        if (!path || path.split('/').some((part) => !/^[\w-][\w.-]*$/.test(part)) || !path.endsWith('.pdf')) {
          throw new UnusableRecord('Its résumé path isn’t valid.');
        }
        const entry = (await applicationFiles(submission.resumeCommit)).get(`${folder}/${path}`);
        if (!entry) throw new UnusableRecord('The résumé isn’t in the version that was sent.');
        const bytes = await blob(entry, RESUME_LIMIT);
        if (createHash('sha256').update(bytes).digest('hex') !== submission.resumeSha256
          || bytes.subarray(0, 5).toString('latin1') !== '%PDF-') {
          throw new UnusableRecord('The stored résumé doesn’t match the one that was sent.');
        }
        return bytes;
      } catch (error) {
        if (error instanceof UnusableRecord) throw new ProlifeProblem(error.message, { cause: error });
        throw error;
      }
    },

    /** Reads one application again, right before the owner's decision is stored. */
    async record(batch: number, issue: number): Promise<SourceRecord> {
      const [record] = (await this.batch(batch, issue)).records;
      if (!record) throw new ProlifeProblem(CHANGED);
      return record;
    },
  };
}
