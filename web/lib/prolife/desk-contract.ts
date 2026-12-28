import { z } from 'zod';
import { listedIn } from './desk-view';

/**
 * What the review desk sends, reduced to what the page shows. Unknown fields are dropped here, so file paths,
 * digests and the desk's own bookkeeping never reach the browser. Every string is untrusted text.
 */

const id = z.int().positive();
const version = z.int().nonnegative();
const words = z.string().nullish().transform((value) => value ?? '');
const list = z.array(z.string()).nullish().transform((value) => value ?? []);
const score = z.number().nullish().transform((value) => value ?? null);

/** A web link, or null: a posting's address comes from other people's pages. */
const link = z.string().nullish().transform((value) => {
  const url = URL.parse(value ?? '');
  return url && ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
});

const ask = z.object({ options: list, why: words, suggest: words, stop: words, other: z.boolean().nullish(), past: words });
const form = z.object({
  url: link,
  fields: z.record(z.string(), z.string()),
  ask: z.record(z.string(), ask).nullish(),
  picked: list,
  salary: z.object({ field: words }).nullish(),
  attachments: z.array(z.object({ label: z.string() })).max(10).nullish(),
  missing: words,
});

/** The states in which the desk accepts an answer. */
const ANSWERING = ['queued', 'revision', 'review', 'questions', 'approved', 'authorized'];

const job = z.object({ id, version, title: z.string(), location: words, state: z.string().min(1), form: form.nullish(),
  /** Approved for later: the desk sends nothing until the owner submits it. */
  hold: z.boolean().nullish().transform(Boolean),
});
const isOpen = (value: string) => !value.trim();

/** A queue entry also carries what the Done list shows. An odd value there is left out, never a reason to refuse the queue. */
const listed = job.extend({
  notes: words.catch(''),
  scores: z.object({ overall_score: score }).nullish().catch(null),
  /** What Scout read from the posting. Older applications have none, only notes. */
  vacancy: z.object({ workMode: words.catch(''), language: words.catch(''), salary: words.catch('') }).nullish().catch(null),
  submittedAt: z.iso.datetime({ offset: true }).nullish().catch(null),
});
const stated = (value = '') => /^(salary )?not (stated|listed)$/i.test(value.trim()) ? '' : value;

const queue = z.object({ jobs: z.array(listed) }).transform(({ jobs }) => jobs.map((one) => ({
  id: one.id, version: one.version, title: one.title, location: one.location, state: one.state, hold: one.hold,
  workMode: stated(one.vacancy?.workMode),
  language: stated(one.vacancy?.language) || listedIn(one.notes).language,
  /** The salary the posting names. */
  listed: stated(one.vacancy?.salary) || listedIn(one.notes).salary,
  fit: one.scores?.overall_score ?? null,
  sentAt: one.submittedAt ?? null,
  /** The salary this application names, or null when the employer doesn't ask. */
  salary: one.form?.salary ? { value: one.form.fields[one.form.salary.field] ?? '' } : null,
  /** How many of the employer's questions still have no answer. */
  open: ANSWERING.includes(one.state) ? Object.values(one.form?.fields ?? {}).filter(isOpen).length : 0,
})).reverse());

const requirement = z.object({
  requirement: z.string(), status: z.enum(['MATCH', 'PARTIAL', 'MITIGABLE', 'GAP']), category: words,
  blocking: z.boolean().nullish().transform(Boolean), evidence: words,
});

/** The owner's latest objection to one rating, and Scout's answer once there is one. */
const pushback = z.object({
  id: z.int(), requirement: z.string(), note: words, result: z.enum(['checking', 'accepted', 'kept', 'ask']), reply: words,
});

const detail = job.extend({
  url: link,
  notes: words,
  scores: z.object({
    verdict: words, hard_score: score, overall_score: score, blocking_constraints: list, review_reason: words,
  }).nullish(),
  review: words,
  answers: z.record(z.string(), z.string()).nullish(),
  posting: words,
  requirements: z.array(requirement).nullish(),
  pushbacks: z.array(pushback).nullish().transform((value) => value ?? []),
  resumeVersion: words,
  pdf: z.boolean(),
  approved: z.boolean(),
  visits: z.object({
    kind: z.enum(['interest', 'brief', 'scanner', 'none', 'waiting']), visits: z.number().nullish(), pages: list, seconds: score,
  }).nullish(),
}).transform(({ form: asked, answers, scores, requirements, visits, ...one }) => ({
  id: one.id, version: one.version, title: one.title, location: one.location, state: one.state,
  url: one.url, notes: one.notes, review: one.review || scores?.review_reason || '', posting: one.posting,
  resumeVersion: one.resumeVersion, pdf: one.pdf, approved: one.approved, hold: one.hold,
  verdict: scores?.verdict ?? '', hard: scores?.hard_score ?? null, overall: scores?.overall_score ?? null,
  constraints: scores?.blocking_constraints ?? [],
  requirements: requirements ?? [],
  pushbacks: one.pushbacks,
  visits: visits ?? null,
  form: asked ? {
    url: asked.url,
    missing: asked.missing,
    attachments: (asked.attachments ?? []).map(({ label }) => label),
    /** Whether the desk takes answers now. Otherwise the questions show what was sent. */
    answering: ANSWERING.includes(one.state),
    questions: Object.entries(ANSWERING.includes(one.state) ? asked.fields : answers ?? asked.fields).map(([name, value]) => {
      // A form can name a field anything, `constructor` included.
      const about = asked.ask && Object.hasOwn(asked.ask, name) ? asked.ask[name] : undefined;
      return {
        name, value,
        why: about?.why ?? '', suggest: about?.suggest ?? '', past: about?.past ?? '', stop: about?.stop ?? '',
        options: about?.options.length ? about.options : [],
        /** Whether an answer outside the choices is allowed. */
        free: !about?.options.length || !!about.other,
        pay: asked.salary?.field === name,
        /** Filled in from earlier answers, not chosen by the owner for this form. */
        filled: !about || asked.picked.includes(name),
      };
    }),
  } : null,
}));

const memory = z.object({
  /** `digest` names the bank as it was read. The desk refuses to replace any other. */
  memory: z.object({ digest: z.string().min(1).max(200), floor: score, target: score, answers: z.record(z.string(), z.string()).nullish() }),
}).transform(({ memory: { digest, floor, target, answers } }) => ({ digest, floor, target, answers: Object.entries(answers ?? {}) }));

const decisions = z.array(z.object({
  id: z.int(), at: z.string(), kind: z.string(), subject: z.string(), choice: words, reason: words,
  context: z.object({ title: words }).nullish(),
})).transform((rows) => rows.map(({ context, ...row }) => ({ ...row, title: context?.title ?? '' })));

/** One row per résumé waiting for approval: what will be sent, what changed and what deserves a look. */
const review = z.array(z.object({
  id, version, title: z.string(), location: words, warnings: list, hard: score, review: words,
  changes: z.array(z.object({ where: words, before: words, after: words })).nullish().transform((value) => value ?? null),
  points: z.array(z.object({ requirement: z.string(), status: z.enum(['MATCH', 'PARTIAL', 'MITIGABLE', 'GAP']) })).nullish().transform((value) => value ?? []),
  salary: z.object({ value: words, listed: z.boolean().nullish().transform(Boolean), scout: z.boolean().nullish().transform(Boolean) })
    .nullish().transform((value) => value ?? null),
  chosen: z.record(z.string(), z.string()).nullish().transform((value) => Object.entries(value ?? {})),
  site: words,
  documents: list,
}));

export const deskAnswers = { queue, job: detail, memory, decisions, review };
export type DeskReviewRow = z.output<typeof review>[number];
export type DeskQueueJob = z.output<typeof queue>[number];
export type DeskJob = z.output<typeof detail>;
export type DeskPushback = z.output<typeof pushback>;
export type DeskQuestion = NonNullable<DeskJob['form']>['questions'][number];
export type DeskMemory = z.output<typeof memory>;
export type DeskLogEntry = z.output<typeof decisions>[number];

const said = z.string().trim().min(1).max(20_000);
const seen = { id, version };
const reason = z.string().trim().max(5_000);
const euros = z.int().positive().nullable();

/** Everything the owner can send to the desk. Nothing else is forwarded. */
export const deskDecision = z.discriminatedUnion('event', [
  z.strictObject({ event: z.enum(['start', 'allow', 'approve', 'approve-later', 'skip']), ...seen, reason }),
  z.strictObject({ event: z.literal('revise'), ...seen, reason: reason.min(1) }),
  z.strictObject({ event: z.literal('answer'), ...seen, question: z.string().min(1).max(5_000), answer: said }),
  // No version: it changes nothing about the application. Each requirement is matched as written, so it isn't trimmed.
  z.strictObject({
    event: z.literal('pushback'), id, requirements: z.array(z.string().min(1).max(5_000)).min(1).max(100),
    note: z.string().trim().max(2_000),
  }),
  z.strictObject({
    event: z.literal('settings'), digest: z.string().min(1).max(200), floor: euros, target: euros,
    answers: z.array(z.tuple([said, said])).max(200),
  }),
  // Each application stands alone: the desk takes the versions named here and refuses any that changed. Approving for
  // later has its own name, so a desk that doesn't know it refuses. A flag it ignored would send the application.
  z.strictObject({
    event: z.enum(['approve-batch', 'approve-later-batch', 'submit-batch']),
    jobs: z.array(z.strictObject(seen)).min(1).max(100).refine((jobs) => new Set(jobs.map((job) => job.id)).size === jobs.length),
  }),
]);
export type DeskDecision = z.input<typeof deskDecision>;
export const deskDone = z.object({ message: z.string().max(500), reload: z.boolean().nullish().transform(Boolean) });
/** What became of each application in a batch. `approved` holds the ones that went through, submitted ones included. */
export const deskBatchDone = deskDone.extend({ approved: z.array(id), refused: z.array(z.object({ id, error: words })) });
export type DeskBatchResult = Pick<z.output<typeof deskBatchDone>, 'approved' | 'refused'>;
