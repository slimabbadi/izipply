import { createHash } from 'node:crypto';
import { z } from 'zod';
import { stripUnprintable } from '../unprintable';

const line = (max: number) => z.string().transform(stripUnprintable).transform((value) => value.trim())
  .pipe(z.string().min(1).max(max));
/** Shown as a link and never fetched. A login inside the address is refused. */
const link = z.url({ protocol: /^https?$/ }).max(2000).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password;
});
const score = z.number().min(0).max(100).nullable();

/** ProLife's `application.json`, schema version 1. Unknown fields are refused, so nothing private slips in unnoticed. */
const manifestSchema = z.strictObject({
  schemaVersion: z.literal(1),
  issue: z.int().positive(),
  batch: z.int().positive(),
  company: line(200),
  role: line(300),
  sourceUrl: link,
  applyUrl: link.nullable(),
  sourceId: line(300),
  posted: z.iso.date(),
  jev: score,
  location: line(200),
  workMode: z.enum(['remote', 'hybrid', 'onsite', 'unknown']),
  language: line(300),
  salary: line(120).nullable(),
  fit: z.strictObject({ hard: score, overall: score }),
  preparation: z.enum([
    'assessing', 'duplicate', 'borderline', 'review', 'revision', 'discovery', 'questions', 'authorized',
    'submitting', 'submitted', 'unconfirmed', 'skipped', 'ineligible',
  ]),
  artifacts: z.record(z.string().max(40), z.string().max(300)),
  submission: z.strictObject({
    submittedAt: z.iso.datetime({ offset: true }).nullable(),
    resumeCommit: z.string().regex(/^[0-9a-f]{40}$/).nullable(),
    resumeSha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  }),
});
type Manifest = z.output<typeof manifestSchema>;

export interface Submission {
  submittedAt: Date;
  resumeCommit: string;
  resumeSha256: string;
}

export interface Evidence {
  manifest: Manifest;
  /** Set only for a submission ProLife confirmed, with all three facts. Nothing else means applied. */
  submission: Submission | null;
  /** Digest of what an acceptance would write or rely on. Progress in ProLife's own steps leaves it alone. */
  digest: string;
}

/** The record can't be used as it is. The message is written for the owner and holds no private value. */
export class UnusableRecord extends Error {}

const CLOCK_SKEW_MS = 5 * 60 * 1000;

/** Reads one manifest and checks it is about this child of this parent. */
export function readManifest(raw: string, issue: number, batch: number, now = new Date()): Evidence {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new UnusableRecord('Its application.json isn’t valid JSON.');
  }
  const parsed = manifestSchema.safeParse(json);
  if (!parsed.success) {
    const { path, code } = parsed.error.issues[0]!;
    if (path[0] === 'schemaVersion') throw new UnusableRecord('Its application.json uses a version izipply can’t read.');
    throw new UnusableRecord(code === 'unrecognized_keys'
      ? 'Its application.json has fields izipply doesn’t expect.'
      : `Its application.json has a missing or invalid value for ${path.join('.') || 'the record'}.`);
  }
  const manifest = parsed.data;
  if (manifest.issue !== issue || manifest.batch !== batch) {
    throw new UnusableRecord('Its application.json belongs to another issue or batch.');
  }
  const { submittedAt, resumeCommit, resumeSha256 } = manifest.submission;
  const submitted = manifest.preparation === 'submitted';
  // The claim fixes the commit and digest before anything is sent, so those two alone prove nothing.
  if (submitted !== (submittedAt !== null) || (submitted && !(resumeCommit && resumeSha256))) {
    throw new UnusableRecord('Its application.json contradicts itself about whether it was sent.');
  }
  const submission = submittedAt && resumeCommit && resumeSha256
    ? { submittedAt: new Date(submittedAt), resumeCommit, resumeSha256 }
    : null;
  if (submission && submission.submittedAt.getTime() > now.getTime() + CLOCK_SKEW_MS) {
    throw new UnusableRecord('Its application.json says it was sent in the future.');
  }
  const { company, role, sourceUrl, location, workMode, salary } = manifest;
  const digest = createHash('sha256').update(JSON.stringify([
    company, role, sourceUrl, location, workMode, salary, submission,
  ])).digest('hex');
  return { manifest, submission, digest };
}

const batchBody = z.object({
  schemaVersion: z.literal(1),
  batchKey: z.string().regex(/^[a-z0-9-]{1,64}$/),
  count: z.int().min(1).max(100),
});

/** The one fenced JSON block a batch issue holds, or null when it is anything else. */
export function readBatchBody(body: string | null) {
  const block = /^```json\r?\n([\s\S]*)\r?\n```$/.exec(body?.trim() ?? '')?.[1];
  if (!block) return null;
  try {
    return batchBody.safeParse(JSON.parse(block)).data ?? null;
  } catch {
    return null;
  }
}
