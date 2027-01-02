import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { STATUSES, type Status } from '@shared/types';
import type { Db } from '../lib/db';
import { jobInput } from '../lib/jobs';
import { calendarDay, dayMoment, dayOf } from '../lib/dates';
import {
  MAX_SEARCH_LIMIT,
  addDuplicates,
  createJob,
  editJob,
  readJob,
  searchJobs,
  softDeleteJob,
  type JobDetail,
  type JobPatch,
} from '../lib/mcp/jobs';
import { addAutomatically } from '../lib/mcp/automatic';
import { errorLabel } from '../lib/mcp/errors';
import {
  MAX_PENDING_PROPOSALS,
  MAX_REASON,
  proposeAddJob,
  proposeDeleteJob,
  proposeEditJob,
  type ProposeChangeOutcome,
} from '../lib/mcp/proposals';
import { confirmWithOwner } from './confirm';

const VERSION = '0.1.0';
const DEFAULT_CONFIRM_TIMEOUT_MS = 5 * 60_000;

/** `elicit` asks the owner in the client and writes at once; `queue` leaves the write for izipply to approve. */
export type WriteMode = 'elicit' | 'queue';

const instructions = (writes: string[]) => [
  'izipply is a single-owner job board. This server reads and writes that owner’s jobs.',
  'Reads return job fields, a short status history and checks for missing data, date inconsistencies and duplicate jobs.',
  'They never return Gmail messages, posting text, recruiter contacts, credentials, profile or resume data.',
  ...writes,
].join(' ');

const WRITE_RULES: Record<WriteMode, string[]> = {
  elicit: [
    'Every write requires a fresh confirmation from the owner through MCP elicitation and the job’s current revision.',
    'A client that cannot show the confirmation, or any answer other than an explicit yes, leaves the database untouched.',
    'After a write, read the job again to get its new revision.',
  ],
  queue: [
    'No write changes a job here. It is queued as a suggestion that the owner accepts or dismisses in izipply, on Home. '
      + 'The owner can let a client add applications that were sent without asking; the result then says added.',
    'Edits and deletes need the job’s current revision, and are refused at approval if the job has changed by then.',
    'A queued result is not a completed change: tell the owner it is waiting for them, and read the job later to see whether it happened.',
  ],
};

const id = z.string().min(1).max(200);
const company = z.string().trim().max(200);
const title = z.string().trim().max(300);
const location = z.string().trim().max(200);
const url = z.union([z.literal(''), z.url({ protocol: /^https?$/ })]);
const notes = z.string().max(20_000);
const status = z.enum(STATUSES);
const revision = z.number().int().nonnegative();
const reason = z.string().trim().max(MAX_REASON).optional()
  .describe('Why you propose this change. Shown to the owner with a queued suggestion.');

const appliedOn = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a calendar date as YYYY-MM-DD.')
  .refine((value) => {
    const date = calendarDay(value);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }, 'That calendar date does not exist.');

/** The day's moment in the owner's time zone, the same rule the web form uses, so the day never slips across time zones. */
const dayToDate = (value: string) => dayMoment(value);

function ok(payload: Record<string, unknown>): CallToolResult {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

function failure(code: string, message: string, extra: Record<string, unknown> = {}): CallToolResult {
  return {
    content: [{ type: 'text', text: message }],
    structuredContent: { error: { code, message, ...extra } },
    isError: true,
  };
}

function invalid(errors: z.ZodError): CallToolResult {
  const message = errors.issues.map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`).join('; ');
  return failure('invalid_input', message);
}

/** A failed read or rolled-back write never returns database detail to the model. */
async function safely(run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run();
  } catch (error) {
    // The error's message can carry the query, its parameters or connection detail; log only its
    // class and SQLSTATE, never the text.
    console.error('izipply MCP tool failed:', errorLabel(error));
    return failure('failed', 'The request could not be completed, so nothing was changed.');
  }
}

const label = (value: string, empty = 'none') => (value.trim() ? value : empty);
const sent = (status: Status) => status !== 'saved' && status !== 'filled';
/**
 * Job text is untrusted: a company or note can contain a line break or a sentence that reads like
 * part of the prompt. JSON-quoting keeps every value on one line and shows the owner it is data.
 */
const quoted = (value: string) => JSON.stringify(value);
const jobName = (job: JobDetail) =>
  `${quoted(label(job.company, 'No company'))} — ${quoted(label(job.title, 'No role'))}`;

function addSummary(input: { company: string; title: string; location: string; url: string; notes: string; appliedAt: Date | null }, status: Status) {
  const lines = [
    'Add this job to izipply?',
    '',
    `Company: ${quoted(label(input.company))}`,
    `Role: ${quoted(label(input.title))}`,
  ];
  if (input.location.trim()) lines.push(`Location: ${quoted(input.location)}`);
  if (input.url.trim()) lines.push(`Link: ${quoted(input.url)}`);
  lines.push(`Status: ${status}`);
  lines.push(`Date sent: ${input.appliedAt ? dayOf(input.appliedAt) : 'none'}`);
  // Notes are shown whole: a clipped tail is text the owner was never asked to approve.
  if (input.notes.trim()) lines.push(`Notes: ${quoted(input.notes)}`);
  lines.push('', 'This writes a new job to your izipply database.');
  return lines.join('\n');
}

function editSummary(current: JobDetail, changes: string[]) {
  return [
    `Edit ${jobName(current)}?`,
    '',
    ...changes,
    '',
    'Only these fields change. The status and every other detail stay as they are.',
  ].join('\n');
}

function editChanges(current: JobDetail, patch: JobPatch): string[] {
  const changes: string[] = [];
  if (patch.company !== undefined && patch.company !== current.company) {
    changes.push(`Company: ${quoted(current.company)} → ${quoted(patch.company)}`);
  }
  if (patch.title !== undefined && patch.title !== current.title) {
    changes.push(`Role: ${quoted(current.title)} → ${quoted(patch.title)}`);
  }
  if (patch.location !== undefined && patch.location !== current.location) {
    changes.push(`Location: ${quoted(current.location)} → ${quoted(patch.location)}`);
  }
  if (patch.url !== undefined && patch.url !== current.url) {
    changes.push(`Link: ${quoted(current.url)} → ${quoted(patch.url)}`);
  }
  // The whole old and new notes, not a clipped version of either.
  if (patch.notes !== undefined && patch.notes !== current.notes) {
    changes.push(`Notes: ${quoted(current.notes)} → ${quoted(patch.notes)}`);
  }
  if (patch.appliedAt !== undefined) {
    const before = current.appliedOn;
    const after = patch.appliedAt ? dayOf(patch.appliedAt) : null;
    if (before !== after) changes.push(`Date sent: ${before ?? 'none'} → ${after ?? 'none'}`);
  }
  return changes;
}

const queueFull = () => failure(
  'queue_full',
  `${MAX_PENDING_PROPOSALS} suggestions are already waiting for the owner, so this one was not queued.`,
);

const queued = (proposalId: string) => ok({
  queued: true,
  proposalId,
  status: 'pending',
  message: 'Queued for the owner to approve in izipply, on Today. Nothing has changed yet.',
});

const addedForOwner = (proposalId: string, jobId: string) => ok({
  queued: false,
  proposalId,
  status: 'accepted',
  jobId,
  message: 'Added to the board: the owner lets this client add sent applications. They see it on Home and can undo it.',
});

const notFound = (jobId: string) => failure('not_found', `No job with id ${jobId} is on the board.`);
const stale = (jobId: string, expected: number, current: number) => failure(
  'stale',
  `Job ${jobId} changed since revision ${expected} (now ${current}). Read it again.`,
  { currentRevision: current },
);
const noChanges = () => failure('no_changes', 'Those values already match the job.');
const duplicate = (duplicates: { id: string }[]) => failure(
  'duplicate',
  `This job is already on the board as ${duplicates[0].id}. Edit that job instead of adding a second one.`,
  { duplicateCandidates: duplicates },
);

function queuedChange(outcome: ProposeChangeOutcome, jobId: string, expectedRevision: number): CallToolResult {
  if (outcome.ok) return queued(outcome.proposalId);
  if (outcome.reason === 'not_found') return notFound(jobId);
  if (outcome.reason === 'stale') return stale(jobId, expectedRevision, outcome.currentRevision);
  return outcome.reason === 'no_changes' ? noChanges() : queueFull();
}

export interface JobfillMcpOptions {
  db: Db;
  writeMode?: WriteMode;
  /** Name and id of the token behind this session, recorded on each queued suggestion. */
  tokenName?: string;
  tokenId?: string;
  /** How long the owner has to answer a confirmation prompt. */
  confirmationTimeoutMs?: number;
}

/** The izipply MCP server, with the database injected so tests can use an isolated one. */
export function createJobfillMcpServer({
  db,
  writeMode = 'elicit',
  tokenName = '',
  tokenId,
  confirmationTimeoutMs = DEFAULT_CONFIRM_TIMEOUT_MS,
}: JobfillMcpOptions): McpServer {
  const server = new McpServer({ name: 'jobfill', version: VERSION }, { instructions: instructions(WRITE_RULES[writeMode]) });
  const queue = writeMode === 'queue';
  const cancelled = () => failure('cancelled', 'The request was cancelled, so nothing was changed.');

  server.registerTool(
    'search_jobs',
    {
      title: 'Search jobs',
      description:
        'Search live izipply jobs by company, role or location, and optionally by status. ' +
        `Returns at most ${MAX_SEARCH_LIMIT} compact rows, newest first. Deleted jobs are left out.`,
      inputSchema: {
        query: z.string().trim().max(200).optional().describe('Text to find in the company, role or location.'),
        status: status.optional().describe('Only jobs at this status.'),
        limit: z.number().int().min(1).max(MAX_SEARCH_LIMIT).default(20).describe('How many rows to return, 1 to 50.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, status: wanted, limit }) =>
      safely(async () => ok({ ...(await searchJobs(db, { query, status: wanted, limit })) })),
  );

  server.registerTool(
    'get_job',
    {
      title: 'Get a job',
      description:
        'Read one live job with its status history, its current revision, and checks for missing data, ' +
        'date inconsistencies and duplicate jobs. Gmail messages and posting text are not included.',
      inputSchema: { id: id.describe('The job id.') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id: jobId }) =>
      safely(async () => {
        const job = await readJob(db, jobId);
        if (!job) return notFound(jobId);
        return ok({ job });
      }),
  );

  server.registerTool(
    'add_job',
    {
      title: 'Add a job',
      description: queue
        ? 'Suggest a new job. It is added when the owner accepts the suggestion in izipply, or at once when they let ' +
          'this client add applications that were sent. A duplicate ' +
          'link or company and role is refused.'
        : 'Add a job after the owner confirms it. The input is checked against the app’s rules and ' +
          'existing jobs; a duplicate link or company and role is refused. The owner answers a ' +
          'confirmation prompt from the client; no tool argument can confirm it.',
      inputSchema: {
        company: company.default('').describe('Company name.'),
        title: title.default('').describe('Role title.'),
        location: location.default('').describe('Location, if known.'),
        url: url.default('').describe('Posting link, http or https.'),
        notes: notes.default('').describe('Notes about the job.'),
        appliedOn: appliedOn.nullable().optional().describe('Date the application was sent, as YYYY-MM-DD.'),
        status: status.default('saved').describe('Starting status.'),
        reason,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args, extra) =>
      safely(async () => {
        const parsed = jobInput.safeParse({
          company: args.company,
          title: args.title,
          location: args.location,
          url: args.url,
          notes: args.notes,
          appliedAt: args.appliedOn ? dayToDate(args.appliedOn) : null,
        });
        if (!parsed.success) return invalid(parsed.error);
        const input = parsed.data;
        if (!input.company && !input.title) return failure('invalid_input', 'Add a company or a role.');
        if (input.appliedAt && !sent(args.status)) {
          return failure(
            'invalid_input',
            'A date sent only belongs to a status that means the application was sent. ' +
              'Leave it out, or start the job as applied.',
          );
        }
        // A sent job without a date gets today, and the owner sees that date before confirming.
        const appliedAt = input.appliedAt ?? (sent(args.status) ? new Date() : null);
        const stored = { ...input, appliedAt };

        if (queue) {
          if (extra.signal.aborted) return cancelled();
          const outcome = await proposeAddJob(db, stored, args.status, { tokenName, tokenId, reason: args.reason });
          if (outcome.ok) {
            // The suggestion is stored, so a failure here only means it waits for the owner.
            const jobId = await addAutomatically(db).then((added) => added.get(outcome.proposalId))
              .catch((error) => console.error('izipply could not add a suggestion by itself:', errorLabel(error)));
            return jobId ? addedForOwner(outcome.proposalId, jobId) : queued(outcome.proposalId);
          }
          return outcome.reason === 'duplicate' ? duplicate(outcome.duplicates) : queueFull();
        }

        // A twin would make addJob a no-op, so the owner is never asked to confirm one.
        const duplicates = await addDuplicates(db, stored);
        if (duplicates.length) return duplicate(duplicates);

        const confirmation = await confirmWithOwner(server, addSummary(stored, args.status), confirmationTimeoutMs, extra.signal, extra.requestId);
        if (!confirmation.ok) return failure(confirmation.reason, confirmation.message);
        // A cancellation that lands between the answer and the write still leaves nothing behind.
        if (extra.signal.aborted) return cancelled();

        const added = await createJob(db, stored, args.status);
        if (added.existed) {
          return failure('already_tracked', `This job is already tracked as ${added.id}; nothing was added.`, {
            jobId: added.id,
          });
        }
        const job = await readJob(db, added.id);
        if (!job) throw new Error('The added job could not be read back.');
        return ok({ job });
      }),
  );

  server.registerTool(
    'edit_job',
    {
      title: 'Edit a job',
      description:
        (queue
          ? 'Suggest a change to one live job. It applies only when the owner accepts the suggestion in izipply. '
          : 'Change details of one live job after the owner confirms them. ') +
        'Supply the revision from get_job; if the job changed since then, the edit is refused. Only the ' +
        'fields you supply change, and the status is not edited here.',
      inputSchema: {
        id: id.describe('The job id.'),
        expectedRevision: revision.describe('The revision returned by get_job; refused when the job has moved on.'),
        company: company.optional().describe('New company name.'),
        title: title.optional().describe('New role title.'),
        location: location.optional().describe('New location.'),
        url: url.optional().describe('New posting link, http or https, or an empty string to clear it.'),
        notes: notes.optional().describe('New notes.'),
        appliedOn: appliedOn
          .nullable()
          .optional()
          .describe('New date the application was sent, as YYYY-MM-DD; null clears it.'),
        reason,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (args, extra) =>
      safely(async () => {
        const patch: JobPatch = {};
        if (args.company !== undefined) patch.company = args.company;
        if (args.title !== undefined) patch.title = args.title;
        if (args.location !== undefined) patch.location = args.location;
        if (args.url !== undefined) patch.url = args.url;
        if (args.notes !== undefined) patch.notes = args.notes;
        if (args.appliedOn !== undefined) patch.appliedAt = args.appliedOn === null ? null : dayToDate(args.appliedOn);
        if (!Object.keys(patch).length) return failure('no_changes', 'Supply at least one field to edit.');

        if (queue) {
          if (extra.signal.aborted) return cancelled();
          const outcome = await proposeEditJob(db, args.id, args.expectedRevision, patch, { tokenName, tokenId, reason: args.reason });
          return queuedChange(outcome, args.id, args.expectedRevision);
        }

        const current = await readJob(db, args.id);
        if (!current) return notFound(args.id);
        if (current.revision !== args.expectedRevision) return stale(args.id, args.expectedRevision, current.revision);

        const changes = editChanges(current, patch);
        if (!changes.length) return noChanges();

        const confirmation = await confirmWithOwner(server, editSummary(current, changes), confirmationTimeoutMs, extra.signal, extra.requestId);
        if (!confirmation.ok) return failure(confirmation.reason, confirmation.message);
        if (extra.signal.aborted) return cancelled();

        const outcome = await editJob(db, args.id, args.expectedRevision, patch);
        if (!outcome.ok && outcome.reason === 'stale') {
          return failure(
            'stale',
            `Job ${args.id} changed while you were confirming (now ${outcome.currentRevision}). Read it again.`,
            { currentRevision: outcome.currentRevision },
          );
        }
        if (!outcome.ok) return notFound(args.id);
        return ok({ job: outcome.job });
      }),
  );

  server.registerTool(
    'delete_job',
    {
      title: 'Delete a job',
      description:
        (queue
          ? 'Suggest soft-deleting one live job. It is deleted only when the owner accepts the suggestion in izipply. '
          : 'Soft-delete one live job after the owner confirms it. ') +
        'Supply the revision from get_job; if the job changed since then, the deletion is refused. The row ' +
        'and its history stay in the database and the deletion syncs to the extension.',
      inputSchema: {
        id: id.describe('The job id.'),
        expectedRevision: revision.describe('The revision returned by get_job; refused when the job has moved on.'),
        reason,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    },
    async ({ id: jobId, expectedRevision, reason: why }, extra) =>
      safely(async () => {
        if (queue) {
          if (extra.signal.aborted) return cancelled();
          const outcome = await proposeDeleteJob(db, jobId, expectedRevision, { tokenName, tokenId, reason: why });
          return queuedChange(outcome, jobId, expectedRevision);
        }

        const current = await readJob(db, jobId);
        if (!current) return notFound(jobId);
        if (current.revision !== expectedRevision) return stale(jobId, expectedRevision, current.revision);

        const confirmation = await confirmWithOwner(
          server,
          [
            `Delete ${jobName(current)} from the board?`,
            '',
            'It leaves the board and the deletion syncs to the extension.',
            'Its history and matched emails stay in the database.',
          ].join('\n'),
          confirmationTimeoutMs,
          extra.signal,
          extra.requestId,
        );
        if (!confirmation.ok) return failure(confirmation.reason, confirmation.message);
        if (extra.signal.aborted) return cancelled();

        const outcome = await softDeleteJob(db, jobId, expectedRevision);
        if (!outcome.ok && outcome.reason === 'stale') {
          return failure(
            'stale',
            `Job ${jobId} changed while you were confirming (now ${outcome.currentRevision}). Read it again.`,
            { currentRevision: outcome.currentRevision },
          );
        }
        if (!outcome.ok) return notFound(jobId);
        return ok({ deleted: true, id: jobId, deletedAt: outcome.deletedAt });
      }),
  );

  return server;
}
