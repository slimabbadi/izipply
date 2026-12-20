import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, foreignKey, index, integer, jsonb, pgPolicy, pgSequence, pgTable, primaryKey, real, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { ACCENT_IDS } from '@shared/accent';
import { EMAIL_KINDS } from '@shared/email-status';
import type { EmailKind } from '@shared/email-status';
import { ARRANGEMENTS, STATUSES } from '@shared/types';
import type { CompanyMeta } from '@shared/types';
import { ACTIVITY_KINDS } from '../activity-kind';
import { EFFORT_KINDS } from '../effort-kind';
import type { TokenScope } from '../device-tokens';
import type { JobContact } from '../job-reference';
import type { HomeLayout } from '../home-layout';
import type { FollowUpTemplates } from '../templates';
import type { WordRules } from '../word-rules';

export { EMAIL_KINDS };
export type { EmailKind };

/**
 * The email states that belong to a job: filed against it, or waiting there for the owner's
 * check. Counting replies as new and showing them on the job page both read this list, so a
 * marker can never point at a reply the job page does not show.
 */
export const LINKED_EMAIL_STATES = ['accepted', 'pending'] as const;

const at = (name: string) => timestamp(name, { withTimezone: true });
/** Millisecond precision, so the value survives a round trip through a Date and the browser exactly. */
const atMs = (name: string) => timestamp(name, { withTimezone: true, precision: 3 });

export const jobSyncRevision = pgSequence('job_sync_revision');

// Only self-hosted databases use the reserved owner. Cloud requests always set a verified account UUID.
const ownerId = () => uuid('user_id').notNull().default(sql`coalesce(nullif(current_setting('app.user_id', true), '')::uuid, '00000000-0000-0000-0000-000000000000'::uuid)`);
const ownerPolicy = () => pgPolicy('account_data', {
  using: sql`user_id = nullif(current_setting('app.user_id', true), '')::uuid`,
});

export const jobs = pgTable('jobs', {
  userId: ownerId(),
  /** Same id as in the extension, so both sides agree on which job is which. */
  id: text('id').notNull(),
  company: text('company').notNull(),
  title: text('title').notNull(),
  location: text('location').notNull(),
  url: text('url').notNull(),
  urlKey: text('url_key').notNull(),
  source: text('source').notNull(),
  status: text('status', { enum: STATUSES }).notNull(),
  notes: text('notes').notNull(),
  /** Free text the owner typed, such as "80–95k €". Empty when not recorded. */
  salary: text('salary').notNull().default(''),
  /** On-site, hybrid or remote. Null when not recorded. */
  arrangement: text('arrangement', { enum: ARRANGEMENTS }),
  /** Free-form labels, stored as typed and searched and filtered on the board. */
  tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
  favourite: boolean('favourite').notNull().default(false),
  /**
   * The posting's text: pasted or edited by the owner in the extension, or saved from the posting
   * page when a job is recorded or its link is read. It travels by sync so the job page can show it
   * without the posting. Null when no text was ever saved; an empty string is the owner clearing
   * it. The web app's own saved posting text stays in `job_references`.
   */
  postingText: text('posting_text'),
  /**
   * Company details, requirements and tasks, read from the posting when the owner recorded the job.
   * Null when nothing was ever read; an empty value is a deliberate clear.
   */
  companyMeta: jsonb('company_meta').$type<CompanyMeta>(),
  requirements: jsonb('requirements').$type<string[]>(),
  tasks: jsonb('tasks').$type<string[]>(),
  appliedAt: at('applied_at'),
  /**
   * When the owner closed an application that never got an answer. Web-only: the status stays
   * `applied`, so an older extension still reads it, and nothing here is synced. Null for every
   * other job; cleared whenever a real reply, status change or interview arrives.
   */
  noResponseAt: at('no_response_at'),
  createdAt: at('created_at').notNull(),
  updatedAt: at('updated_at').notNull(),
  /** Deleted jobs stay as markers so a later sync can't bring them back. */
  deletedAt: at('deleted_at'),
  /**
   * When the server started counting the 90 days in Trash: the clock the erase and the countdown read. It is
   * set with `deletedAt` and cleared with it on restore, and never comes from a device. Jobs already deleted
   * when it was added started counting at the migration.
   */
  trashedAt: at('trashed_at'),
  /**
   * When the job's content was erased for good (web/lib/purge-jobs.ts). The row stays as a tombstone
   * that no sync push, restore or import can bring back.
   */
  purgedAt: at('purged_at'),
  revision: bigint('revision', { mode: 'number' }).notNull().default(0),
}, (t) => [
  ownerPolicy(),
  primaryKey({ columns: [t.userId, t.id] }),
  index('jobs_revision').on(t.userId, t.revision),
  // The Calendar page reads applied dates inside a visible range; deleted jobs are left out.
  index('jobs_applied_at').on(t.userId, t.appliedAt).where(sql`${t.appliedAt} IS NOT NULL AND ${t.deletedAt} IS NULL`),
  // Every path that deletes or restores a job must also start or stop the retention clock.
  check('jobs_trash_clock', sql`(${t.deletedAt} is null) = (${t.trashedAt} is null)`),
  // Only an applied job can be closed as no response; setting a status clears it on every write path.
  check('jobs_no_response_applied', sql`${t.noResponseAt} is null or ${t.status} = 'applied'`),
]);

export const jobAliases = pgTable('job_aliases', {
  userId: ownerId(),
  id: text('id').notNull(),
  jobId: text('job_id').notNull(),
}, (t) => [
  ownerPolicy(),
  primaryKey({ columns: [t.userId, t.id] }),
  foreignKey({ columns: [t.userId, t.jobId], foreignColumns: [jobs.userId, jobs.id] }),
]);

export const deviceTokens = pgTable('device_tokens', {
  userId: ownerId(),
  id: text('id').notNull(),
  hash: text('hash').notNull().unique(),
  name: text('name').notNull(),
  // The default keeps every token issued before scopes existed working for the extension, and only for it.
  scope: text('scope').$type<TokenScope>().notNull().default('sync'),
  createdAt: at('created_at').notNull().defaultNow(),
  lastUsedAt: at('last_used_at'),
}, (t) => [
  ownerPolicy(),
  primaryKey({ columns: [t.userId, t.id] }),
]);

/**
 * A one-time code the owner shows to the extension instead of copying a token across. Only a keyed hash of the
 * code is stored, and the row dies ten minutes after it was made. `attempts` counts wrong guesses made while the
 * code was live, so a few misses end it. A redeemed row stays a little longer so Settings can say which browser
 * connected, then the worker deletes it.
 */
export const pairingCodes = pgTable('pairing_codes', {
  userId: ownerId(),
  id: uuid('id').notNull().defaultRandom(),
  hash: text('hash').notNull().unique(),
  /** The name the paired browser's device token gets. */
  deviceName: text('device_name').notNull(),
  attempts: integer('attempts').notNull().default(0),
  expiresAt: at('expires_at').notNull(),
  redeemedAt: at('redeemed_at'),
  /** The token this code produced. Revoking the token leaves the used-up row alone. */
  tokenId: text('token_id'),
  createdAt: at('created_at').notNull().defaultNow(),
}, (t) => [
  ownerPolicy(),
  primaryKey({ columns: [t.userId, t.id] }),
  foreignKey({ columns: [t.userId, t.tokenId], foreignColumns: [deviceTokens.userId, deviceTokens.id] }).onDelete('set null'),
  index('pairing_codes_expires').on(t.userId, t.expiresAt),
]);

/**
 * One thing the owner scheduled around a job: a follow-up, the application deadline, or an
 * interview. Web-only, so it is never synced to the extension, and nothing here changes a
 * job's status on its own: it moves only when the owner completes or reopens an item.
 */
export const jobActivities = pgTable(
  'job_activities',
  {
    userId: ownerId(),
    id: uuid('id').notNull().defaultRandom(),
    jobId: text('job_id').notNull(),
    kind: text('kind', { enum: ACTIVITY_KINDS }).notNull(),
    /** Calendar day in the owner's time zone, as 2026-12-14. A day, never a moment in time. */
    day: date('day', { mode: 'string' }).notNull(),
    /** Wall-clock time as entered, 14:30. Interviews only; the other kinds are date-only. */
    time: text('time'),
    notes: text('notes').notNull().default(''),
    /** Set when the owner marks an item done, cleared on reopen. */
    completedAt: at('completed_at'),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    ownerPolicy(),
    primaryKey({ columns: [t.userId, t.id] }),
    foreignKey({ columns: [t.userId, t.jobId], foreignColumns: [jobs.userId, jobs.id] }).onDelete('cascade'),
    index('job_activities_due').on(t.userId, t.day).where(sql`${t.completedAt} IS NULL`),
    index('job_activities_job').on(t.userId, t.jobId),
    // The Calendar page shows done items too, so the partial due index above cannot answer its range.
    index('job_activities_day').on(t.userId, t.day),
  ],
);

/**
 * One of the owner's own calendar entries that is not tied to a job: a career fair, a networking
 * call, anything else on the calendar. Web-only like the schedule, never synced to the extension
 * and never sent to a model or an MCP client. A new table, so no backfill is needed.
 */
export const calendarEntries = pgTable(
  'calendar_entries',
  {
    userId: ownerId(),
    id: uuid('id').notNull().defaultRandom(),
    title: text('title').notNull(),
    /** Calendar day in the owner's time zone, as 2026-12-14. A day, never a moment in time. */
    day: date('day', { mode: 'string' }).notNull(),
    /** Wall-clock time as entered, 14:30, or null for an all-day entry. */
    time: text('time'),
    notes: text('notes').notNull().default(''),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    ownerPolicy(),
    primaryKey({ columns: [t.userId, t.id] }),
    index('calendar_entries_day').on(t.userId, t.day),
  ],
);

/**
 * One job-search effort the owner made outside the board, for the proof of efforts report: a
 * phone call, a job fair, an application by email. Web-only like the schedule, never synced to the
 * extension, and soft-deleted so a later import of an old file cannot bring it back. A new table,
 * so no backfill is needed.
 */
export const effortEntries = pgTable(
  'effort_entries',
  {
    userId: ownerId(),
    id: uuid('id').notNull().defaultRandom(),
    /** Calendar day in the owner's time zone, as 2026-12-14. A day, never a moment in time. */
    day: date('day', { mode: 'string' }).notNull(),
    employer: text('employer').notNull(),
    position: text('position').notNull().default(''),
    kind: text('kind', { enum: EFFORT_KINDS }).notNull(),
    result: text('result').notNull().default(''),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
    /** Deleted entries stay as markers, hidden from the report and the export. */
    deletedAt: at('deleted_at'),
  },
  (t) => [
    ownerPolicy(),
    primaryKey({ columns: [t.userId, t.id] }),
    index('effort_entries_day').on(t.userId, t.day).where(sql`${t.deletedAt} IS NULL`),
  ],
);

/**
 * The one private calendar subscription link the owner can have. Only the SHA-256 hash of its
 * 256-bit token is stored, so a copy of the database or an export can't be used to read the feed.
 * Web-only: never synced to the extension, sent to a model or included in an export. A new table,
 * so no backfill is needed.
 */
export const calendarFeeds = pgTable('calendar_feeds', {
  userId: ownerId(),
  id: uuid('id').notNull().defaultRandom(),
  /** SHA-256 of the token in `/api/calendar/<token>.ics`. */
  hash: text('hash').notNull().unique(),
  createdAt: at('created_at').notNull().defaultNow(),
  /** Written at most once an hour, so repeated fetches don't turn into a write each time. */
  lastFetchedAt: at('last_fetched_at'),
}, (t) => [
  ownerPolicy(),
  primaryKey({ columns: [t.userId, t.id] }),
]);

/**
 * Saved posting text and recruiter contacts for one job, at most one row per job. Web-only like
 * the schedule: never synced to the extension, and never touching a job's status. An empty value
 * is not stored — clearing both halves in the panel removes the row.
 */
/**
 * When the owner last opened one job, so a reply that arrived afterwards can be marked as new
 * on Today and the board. Web-only and display-only: it never touches a job's status or an
 * email's state, and opening a job changes nothing else.
 */
export const jobViews = pgTable('job_views', {
  userId: ownerId(),
  jobId: text('job_id').notNull(),
  viewedAt: atMs('viewed_at').notNull().defaultNow(),
}, (t) => [
  ownerPolicy(),
  primaryKey({ columns: [t.userId, t.jobId] }),
  foreignKey({ columns: [t.userId, t.jobId], foreignColumns: [jobs.userId, jobs.id] }).onDelete('cascade'),
]);

export const jobReferences = pgTable('job_references', {
  userId: ownerId(),
  jobId: text('job_id').notNull(),
  description: text('description').notNull().default(''),
  contacts: jsonb('contacts').$type<JobContact[]>().notNull().default([]),
  updatedAt: at('updated_at').notNull().defaultNow(),
}, (t) => [
  ownerPolicy(),
  primaryKey({ columns: [t.userId, t.jobId] }),
  foreignKey({ columns: [t.userId, t.jobId], foreignColumns: [jobs.userId, jobs.id] }).onDelete('cascade'),
]);

/**
 * One round of interview preparation for a job: what to remember and the questions to ask. Every
 * save adds an entry instead of overwriting the last one, so notes from an earlier interview stay
 * readable. Web-only: never synced, and never touching the job's status.
 */
export const jobPrepNotes = pgTable(
  'job_prep_notes',
  {
    userId: ownerId(),
    id: uuid('id').notNull().defaultRandom(),
    jobId: text('job_id').notNull(),
    notes: text('notes').notNull().default(''),
    questions: text('questions').notNull().default(''),
    createdAt: at('created_at').notNull().defaultNow(),
    updatedAt: at('updated_at').notNull().defaultNow(),
  },
  (t) => [
    ownerPolicy(),
    primaryKey({ columns: [t.userId, t.id] }),
    foreignKey({ columns: [t.userId, t.jobId], foreignColumns: [jobs.userId, jobs.id] }).onDelete('cascade'),
    index('job_prep_notes_job').on(t.userId, t.jobId),
  ],
);

export const statusEvents = pgTable(
  'status_events',
  {
    userId: ownerId(),
    id: text('id').notNull(),
    jobId: text('job_id').notNull(),
    status: text('status', { enum: STATUSES }).notNull(),
    at: at('at').notNull(),
  },
  (t) => [
    ownerPolicy(),
    primaryKey({ columns: [t.userId, t.id] }),
    foreignKey({ columns: [t.userId, t.jobId], foreignColumns: [jobs.userId, jobs.id] }).onDelete('cascade'),
    // Covers per-job history reads and the ordered window behind time-in-stage.
    index('status_events_job_at').on(t.userId, t.jobId, t.at, t.id),
    // Status changes shown on the Calendar page are read by day across every live job.
    index('status_events_at').on(t.userId, t.at)
      .where(sql`${t.status} IN ('interviewing', 'offer', 'rejected', 'withdrawn')`),
  ],
);

/**
 * One status timestamp the server moved or the owner corrected. Sync pushes can still carry the
 * old (status, at) from an extension that has not pulled the correction yet; the merge drops it, so
 * a correction never returns as a second event. Narrow and per job: the primary key is also the
 * lookup index, and the row disappears with its job.
 */
export const supersededStatusEvents = pgTable(
  'superseded_status_events',
  {
    userId: ownerId(),
    jobId: text('job_id').notNull(),
    status: text('status', { enum: STATUSES }).notNull(),
    at: at('at').notNull(),
    /** A date correction blocks the whole applied day; an undone change blocks only that event. */
    reason: text('reason', { enum: ['corrected', 'undone'] }).notNull().default('corrected'),
  },
  (t) => [
    ownerPolicy(),
    foreignKey({ columns: [t.userId, t.jobId], foreignColumns: [jobs.userId, jobs.id] }).onDelete('cascade'),
    primaryKey({ columns: [t.userId, t.jobId, t.status, t.at] }),
  ],
);

export const emails = pgTable(
  'emails',
  {
    userId: ownerId(),
    /** Gmail's message id, which makes delivering the same email twice harmless. */
    id: text('id').notNull(),
    from: text('from').notNull(),
    subject: text('subject').notNull(),
    excerpt: text('excerpt').notNull(),
    receivedAt: at('received_at').notNull(),
    /**
     * When izipply found the email, or first linked it to a job by itself, which is what "since you
     * last looked" counts. A reply can be days old when a job is added or a search reaches it, so
     * receivedAt would hide it.
     */
    filedAt: atMs('filed_at').notNull().defaultNow(),
    kind: text('kind', { enum: EMAIL_KINDS }).notNull(),
    /** The phrase word matching found. Empty when it found none. */
    phrase: text('phrase').notNull(),
    /** What word matching read the email as, when it found a phrase. Differs from kind when it disagrees with the model. */
    wordsKind: text('words_kind', { enum: EMAIL_KINDS }),
    /** The model that judged the kind. Empty for word matching. */
    judgedBy: text('judged_by').notNull().default(''),
    /** How sure the model was, from 0 to 1. */
    confidence: real('confidence'),
    /** The model's one-line reason, when it gives one. */
    reason: text('reason').notNull().default(''),
    jobId: text('job_id'),
    /** For an application found in the mail that isn't on the board yet: the company and role it seems to be for. */
    company: text('company').notNull().default(''),
    role: text('role').notNull().default(''),
    /** found: an application not on the board yet, waiting to be added. */
    state: text('state', { enum: ['pending', 'found', 'accepted', 'ignored'] }).notNull(),
  },
  (t) => [
    ownerPolicy(),
    primaryKey({ columns: [t.userId, t.id] }),
    foreignKey({ columns: [t.userId, t.jobId], foreignColumns: [jobs.userId, jobs.id] }).onDelete('set null'),
    index('emails_state').on(t.userId, t.state), index('emails_job').on(t.userId, t.jobId),
    // Interview emails the Calendar page shows, read by the day they arrived.
    index('emails_interview_received').on(t.userId, t.receivedAt)
      .where(sql`${t.kind} = 'interview' AND ${t.state} <> 'ignored'`),
  ],
);

/**
 * Job emails read from Gmail, kept a year so a job added later still finds its emails.
 * A row without fetchedAt is waiting to be downloaded.
 */
export const gmailMessages = pgTable(
  'gmail_messages',
  {
    userId: ownerId(),
    id: text('id').notNull(),
    from: text('from').notNull().default(''),
    subject: text('subject').notNull().default(''),
    text: text('text').notNull().default(''),
    receivedAt: at('received_at'),
    queuedAt: at('queued_at').notNull().defaultNow(),
    fetchedAt: at('fetched_at'),
    /** When it was checked for an application not on the board, so it is checked once. */
    judgedAt: at('judged_at'),
    /**
     * Set when the email was erased with its job. Only the id and dates are left, so Gmail can list the
     * message again, after a reconnect too, without izipply downloading it and suggesting the job.
     */
    erasedAt: at('erased_at'),
  },
  (t) => [
    ownerPolicy(),
    primaryKey({ columns: [t.userId, t.id] }),
    index('gmail_messages_queue').on(t.userId, t.fetchedAt, t.queuedAt),
    index('gmail_messages_received').on(t.userId, t.receivedAt),
    index('gmail_messages_discovery').on(t.userId, t.receivedAt.desc().nullsFirst())
      .where(sql`${t.fetchedAt} IS NOT NULL AND ${t.judgedAt} IS NULL`),
  ],
);

export const INVITATION_METHODS = ['REQUEST', 'CANCEL', 'PUBLISH'] as const;
export type InvitationMethod = (typeof INVITATION_METHODS)[number];

/**
 * The facts parsed from one interview invitation message. Web-only, like the schedule: never synced
 * to the extension, sent to a model, exposed to MCP or exported. Keyed by message and UID, so one
 * message never rewrites another message's facts; a later message with the same UID is a separate
 * row. Minimum only: no attendees, description or raw calendar data.
 */
export const interviewInvitations = pgTable(
  'interview_invitations',
  {
    userId: ownerId(),
    /** The message carrying this UID. Deleting the downloaded message removes its facts. */
    messageId: text('message_id').notNull(),
    uid: text('uid').notNull(),
    sequence: integer('sequence').notNull().default(0),
    method: text('method', { enum: INVITATION_METHODS }).notNull(),
    /** The invited start as an instant; null for a cancellation that carries none. */
    startsAt: at('starts_at'),
    title: text('title').notNull().default(''),
    /** The organizer, or the sender when the invitation names none, for the card's line. */
    organizer: text('organizer').notNull().default(''),
  },
  (t) => [
    ownerPolicy(),
    foreignKey({ columns: [t.userId, t.messageId], foreignColumns: [gmailMessages.userId, gmailMessages.id] }).onDelete('cascade'),
    primaryKey({ columns: [t.userId, t.messageId, t.uid] }),
    index('interview_invitations_uid').on(t.userId, t.uid),
  ],
);

/**
 * The owner's decisions for one invitation UID on one job: the linked interview, the invitation last
 * applied, and the invitation last dismissed. Web-only and deleted with the job, with the mail on a
 * Gmail disconnect, and when the job is erased from Trash. Keeping decisions per job means refiling
 * a message moves its offer to the new job without touching what the owner already has on the old.
 */
export const interviewInvitationDecisions = pgTable(
  'interview_invitation_decisions',
  {
    userId: ownerId(),
    jobId: text('job_id').notNull(),
    uid: text('uid').notNull(),
    /** The interview added through this offer; null before it was added, once removed, or when it was deleted. */
    activityId: uuid('activity_id'),
    /** The invitation start last applied to the activity, so an owner edit is detected and deferred to them. */
    appliedStart: at('applied_start'),
    /** The invitation whose start added or last updated the activity. */
    appliedMessageId: text('applied_message_id'),
    appliedSequence: integer('applied_sequence'),
    appliedReceivedAt: at('applied_received_at'),
    /** The invitation the owner dismissed; offers up to it stay hidden until a newer one arrives. */
    dismissedMessageId: text('dismissed_message_id'),
    dismissedSequence: integer('dismissed_sequence'),
    dismissedReceivedAt: at('dismissed_received_at'),
    /** True when Add linked an interview the owner had already made instead of creating one. */
    linkedOwnEntry: boolean('linked_own_entry').notNull().default(false),
  },
  (t) => [
    ownerPolicy(),
    foreignKey({ columns: [t.userId, t.jobId], foreignColumns: [jobs.userId, jobs.id] }).onDelete('cascade'),
    foreignKey({ columns: [t.userId, t.activityId], foreignColumns: [jobActivities.userId, jobActivities.id] }).onDelete('set null'),
    primaryKey({ columns: [t.userId, t.jobId, t.uid] }),
    index('interview_invitation_decisions_activity').on(t.userId, t.activityId),
  ],
);

/** The connected Gmail account and how far the sync got. At most one row. */
export const gmailAccount = pgTable('gmail_account', {
  userId: ownerId(),
  id: text('id').notNull(),
  email: text('email').notNull(),
  /** Encrypted with a key derived from BETTER_AUTH_SECRET. */
  refreshToken: text('refresh_token').notNull(),
  /** Every job email received before this has been listed. */
  listedUntil: at('listed_until'),
  /** Every job email received after this has been listed. */
  searchedFrom: at('searched_from'),
  lastRunAt: at('last_run_at'),
  /**
   * The last run that finished a history read or search without an error. Kept apart from
   * lastRunAt, which a failed run also sets, so Settings and Today never claim mail was read
   * when it was not.
   */
  lastSuccessAt: at('last_success_at'),
  /** Set when Gmail asks us to slow down. */
  pausedUntil: at('paused_until'),
  /** Where Gmail's change history was last read up to. Empty until the first search is done. */
  historyId: text('history_id'),
  /** When Gmail stops pushing new mail to the worker, unless the watch is renewed. */
  watchExpiresAt: at('watch_expires_at'),
  problem: text('problem').notNull().default(''),
  /**
   * Google no longer accepts the stored token (it was revoked or expired), so only connecting
   * again can resume reading. Set by the worker, cleared by a successful run or a new connection.
   */
  needsReauth: boolean('needs_reauth').notNull().default(false),
}, (t) => [
  ownerPolicy(),
  primaryKey({ columns: [t.userId, t.id] }),
]);

export const PROPOSAL_KINDS = ['add', 'edit', 'delete'] as const;
export type ProposalKind = (typeof PROPOSAL_KINDS)[number];

/**
 * A write a remote MCP client asked for, waiting for the owner to accept or dismiss it on Today.
 * Web-only: never synced to the extension and not part of an export. A pending row is never
 * rewritten, so what the owner accepts is what they were shown; a newer proposal replaces it.
 */
export const mcpProposals = pgTable(
  'mcp_proposals',
  {
    userId: ownerId(),
    id: text('id').notNull(),
    kind: text('kind', { enum: PROPOSAL_KINDS }).notNull(),
    /** Null for an addition, which has no job yet. */
    jobId: text('job_id'),
    /** The job's revision the agent read. A job that has moved on since refuses the proposal. */
    expectedRevision: bigint('expected_revision', { mode: 'number' }),
    /** The proposed fields and the agent's optional reason; read back through lib/mcp/proposals.ts. */
    payload: jsonb('payload').notNull(),
    /** The values the proposal would replace, as they were when it was made. */
    snapshot: jsonb('snapshot'),
    status: text('status', { enum: ['pending', 'accepted', 'dismissed'] }).notNull().default('pending'),
    tokenName: text('token_name').notNull().default(''),
    createdAt: at('created_at').notNull().defaultNow(),
    resolvedAt: at('resolved_at'),
  },
  (t) => [
    ownerPolicy(),
    primaryKey({ columns: [t.userId, t.id] }),
    foreignKey({ columns: [t.userId, t.jobId], foreignColumns: [jobs.userId, jobs.id] }).onDelete('cascade'),
    index('mcp_proposals_pending').on(t.userId, t.createdAt).where(sql`${t.status} = 'pending'`),
  ],
);

export type Job = typeof jobs.$inferSelect;
export type Email = typeof emails.$inferSelect;
export type Activity = typeof jobActivities.$inferSelect;
export type JobReferenceRow = typeof jobReferences.$inferSelect;

export const JUDGES = ['words', 'jev', 'chat'] as const;
export type JudgeName = (typeof JUDGES)[number];

/** Settings and sync metadata for this instance. One row. */
export const appSettings = pgTable('app_settings', {
  userId: ownerId(),
  id: text('id').notNull(),
  /** What decides whether an email is a rejection, offer, interview or receipt. */
  judge: text('judge', { enum: JUDGES }).notNull().default('words'),
  syncEpoch: uuid('sync_epoch').notNull().defaultRandom(),
  /** The owner's follow-up messages in German and English. Null until Settings saves them. */
  followUpTemplates: jsonb('follow_up_templates').$type<FollowUpTemplates>(),
  /** Whether the phrase lists read replies too. Always on when no model sorts them. Web-only. */
  wordMatchingEnabled: boolean('word_matching_enabled').notNull().default(true),
  /** The owner's watch phrases, excluded phrases and ignored senders. Web-only. */
  wordRules: jsonb('word_rules').$type<WordRules>().notNull()
    .default({ watch: { rejection: [], interview: [], offer: [], received: [] }, excludePhrases: [], ignoreSenders: [] }),
  /**
   * The owner's accent theme, one setting for the web app and the extension. Null until the owner picks one, which
   * every reader shows as teal, so no row needs a backfill. Last write wins by `accentUpdatedAt`.
   */
  accent: text('accent', { enum: ACCENT_IDS }),
  /** When the owner chose it. Null exactly when `accent` is. */
  accentUpdatedAt: at('accent_updated_at'),
  /**
   * The owner's Home layout: which widgets show, their order and the recent-events range. Web-only
   * and never synced; null means the default layout, merged with the widgets this release knows.
   */
  homeLayout: jsonb('home_layout').$type<HomeLayout>(),
}, (t) => [
  ownerPolicy(),
  primaryKey({ columns: [t.userId, t.id] }),
  check('app_settings_accent', sql`(${t.accent} is null and ${t.accentUpdatedAt} is null) or (${t.accentUpdatedAt} is not null and ${t.accent} is not null and ${t.accent} in ('teal', 'yellow', 'indigo', 'orchid', 'rose'))`),
  // Something always sorts replies: with no model, the phrase lists can't be off.
  check('app_settings_one_sorter', sql`${t.judge} <> 'words' or ${t.wordMatchingEnabled}`),
]);

export const WAITLIST_LOCALES = ['de', 'en'] as const;
export type WaitlistLocale = (typeof WAITLIST_LOCALES)[number];

/** People who asked to hear about izipply Cloud. Public sign-ups, unrelated to the owner's data. */
export const waitlistSignups = pgTable(
  'waitlist_signups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Trimmed and lowercased before it is stored, so the unique index catches repeats. */
    email: text('email').notNull(),
    locale: text('locale', { enum: WAITLIST_LOCALES }).notNull(),
    /** Which wording of the data notice the person agreed to. */
    consentVersion: text('consent_version').notNull(),
    createdAt: at('created_at').notNull().defaultNow(),
    /** Set once they confirm the address; double opt-in is not sent yet. */
    confirmedAt: at('confirmed_at'),
    invitedAt: at('invited_at'),
  },
  (t) => [
    uniqueIndex('waitlist_signups_email').on(t.email),
    check('waitlist_signups_email_normalized', sql`${t.email} = lower(btrim(${t.email}))`),
    check('waitlist_signups_locale', sql`${t.locale} in ('de', 'en')`),
  ],
);

export const cloudAccounts = pgTable('cloud_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  googleSubject: text('google_subject').notNull().unique(),
  invitationId: uuid('invitation_id').notNull().unique().references(() => waitlistSignups.id),
  createdAt: at('created_at').notNull().defaultNow(),
});

export const billingRecords = pgTable('billing_records', {
  userId: uuid('user_id').primaryKey().references(() => cloudAccounts.id),
  record: jsonb('record').$type<import('../billing/entitlements').BillingRecord>().notNull(),
}, () => [
  pgPolicy('billing_owner', {
    using: sql`user_id = nullif(current_setting('app.user_id', true), '')::uuid`,
    withCheck: sql`user_id = nullif(current_setting('app.user_id', true), '')::uuid`,
  }),
]);

export const billingReferences = pgTable('billing_references', {
  paddleId: text('paddle_id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => billingRecords.userId),
}, (t) => [index('billing_references_user').on(t.userId)]);
