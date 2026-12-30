'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import type { Status } from '@shared/types';
import { STATUSES } from '@shared/types';
import type { PostingDetails } from '@shared/types';
import { tagList } from '@shared/text';
import { getAuth, requireOwner } from './auth';
import { isDemoMode } from './demo/mode';
import { addActivity, completeActivity, deleteActivity, reopenActivity, updateActivity, readActivity } from './activities';
import { addCalendarEntry, deleteCalendarEntry, readCalendarEntry, updateCalendarEntry } from './calendar';
import { csvImportInput, importCsv, previewCsvImport, type CsvImportResult, type CsvPreview } from './csv-import';
import {
  addEffortEntry, deleteEffortEntry, effortCsv, effortCsvInput, readEffortEntry, updateEffortEntry,
} from './efforts';
import { effortsCsvFileName } from './efforts-report';
import { dayMoment, shortDate } from './dates';
import { db } from './db';
import { calendarFeedBaseUrl, createCalendarFeed, removeCalendarFeed } from './calendar-feed';
import { createDeviceToken, revokeDeviceToken, setAutoAdd, type TokenScope } from './device-tokens';
import { restoreIgnoredFound, restoreJobs } from './bulk';
import { addFound, foundEmailEvidence, ignoreFound, rematchAfterRestore, rematchCached } from './emails';
import { forgetAccount, getAccount, gmailClient, revoke, unseal } from './gmail-account';
import { createPairingCode, DEVICE_NAME_MAX, pairingStatus } from './pairing';
import { saveHomeLayout } from './home';
import { currentJudge, storeSortingSettings, type SortingSaveResult } from './judge';
import { CHANNEL, notify } from './live';
import { parseJobReference, type JobReferenceSaveResult } from './job-reference';
import { saveJobReference } from './references';
import { addPrepNote, deletePrepNote, readPrepNote, updatePrepNote } from './prep';
import { storeFollowUpTemplates } from './template-store';
import { writeAccent } from './accent-store';
import { invitationFailureMessage, INVITATION_UID_MAX, respondToInvitation, type InvitationAction } from './invitations';
import type { TemplatesSaveResult } from './templates';
import * as store from './jobs';
import { purgeJobs } from './purge-jobs';
import { errorLabel } from './mcp/errors';
import { AUTO_ADD, type AutoAdd } from './db/schema';
import { addAutomatically, markAdditionsSeen } from './mcp/automatic';
import { MAX_PENDING_PROPOSALS, acceptProposals, dismissProposals, separateReceipts, undoAdditions, type Receipts } from './mcp/proposals';

// Actions are public endpoints: check who is calling, and what they sent, in each one.
const id = z.string().min(1).max(200);
const status = z.enum(STATUSES);
const refresh = () => revalidatePath('/', 'layout');

export interface FormResult {
  message: string;
  jobId?: string;
  /** Set only when the write landed, so callers close a form on the outcome, not on its wording. */
  ok?: boolean;
  /** The item a schedule form added, so it can be taken back. */
  activityId?: string;
}

function readJob(form: FormData) {
  const day = String(form.get('appliedOn') ?? '');
  const arrangement = String(form.get('arrangement') ?? '');
  return store.jobInput.safeParse({
    company: form.get('company') ?? '',
    title: form.get('title') ?? '',
    location: form.get('location') ?? '',
    url: String(form.get('url') ?? '').trim(),
    notes: form.get('notes') ?? '',
    salary: form.get('salary') ?? '',
    arrangement: arrangement || null,
    tags: tagList(String(form.get('tags') ?? '')),
    favourite: form.get('favourite') === 'on',
    // A day, stored inside the owner's own calendar day so it can never slip to tomorrow.
    appliedAt: day ? dayMoment(day) : null,
  });
}

const BAD_FIELDS = 'Check the link. It should start with https://';

export async function addJobAction(_: FormResult | null, form: FormData): Promise<FormResult> {
  await requireOwner();
  const input = readJob(form);
  if (!input.success) return { message: BAD_FIELDS };
  if (!input.data.company && !input.data.title) return { message: 'Add a company or a role.' };
  // The similar-jobs notice names the job already tracked; Add anyway keeps the second application.
  const duplicate = form.get('duplicate') === 'ok';
  const result = await store.addJob(db, input.data, status.parse(form.get('status')), new Date(), duplicate);
  if (result.existed) return { message: 'You already track this job.', jobId: result.id };
  await rematchCached(db, undefined, await currentJudge(db));
  refresh();
  redirect(`/jobs/${result.id}`);
}

/** The live jobs one company and role already match, for the Add job form's notice. */
export async function findSimilarJobsAction(company: string, title: string) {
  await requireOwner();
  return store.similarJobs(db, z.string().max(200).parse(company), z.string().max(300).parse(title));
}

export async function saveJobAction(jobId: string, _: FormResult | null, form: FormData): Promise<FormResult> {
  await requireOwner();
  const input = readJob(form);
  if (!input.success) return { message: BAD_FIELDS };
  const { identityChanged } = await store.updateJob(db, id.parse(jobId), input.data);
  // Only re-scan cached mail when the company or role changed; editing notes, salary or tags cannot match new mail.
  if (identityChanged) await rematchCached(db, undefined, await currentJudge(db));
  refresh();
  return { message: 'Saved.' };
}

export async function setStatusAction(jobId: string, next: Status): Promise<void> {
  await requireOwner();
  await store.setStatus(db, id.parse(jobId), status.parse(next));
  refresh();
}

/** Takes back the job's latest status change, on the surface where it was made. */
export async function undoStatusAction(jobId: string, expected: Status): Promise<boolean> {
  await requireOwner();
  const reverted = await store.undoStatusChange(db, id.parse(jobId), status.parse(expected));
  // A refused undo still refreshes, so the page shows the status that moved on.
  refresh();
  return !!reverted;
}

/** Closes an applied job that never got an answer. Returns the moment it was closed, or null when it didn't change. */
export async function markNoResponseAction(jobId: string): Promise<number | null> {
  await requireOwner();
  const [marked] = await store.markNoResponses(db, [id.parse(jobId)]);
  if (marked) refresh();
  return marked?.at ?? null;
}

/** Returns a no-response job to waiting. With `expected` (Undo), only if it is still closed at that moment. */
export async function reopenNoResponseAction(jobId: string, expected?: number | null): Promise<boolean> {
  await requireOwner();
  const jobId_ = id.parse(jobId);
  if (expected !== undefined && expected !== null) {
    const at = z.number().int().nonnegative().parse(expected);
    const reverted = await store.undoNoResponses(db, [{ id: jobId_, at }]);
    if (reverted) refresh();
    return reverted > 0;
  }
  const reopened = await store.reopenNoResponses(db, [jobId_]);
  if (reopened.length) refresh();
  return reopened.length > 0;
}

export async function deleteJobAction(jobId: string): Promise<void> {
  await requireOwner();
  await store.deleteJob(db, id.parse(jobId));
  refresh();
  redirect('/trash');
}

/** Brings one job back from Trash, unless it was erased or the same job was added again. */
export async function restoreTrashAction(jobId: string): Promise<boolean> {
  await requireOwner();
  const { restored } = await restoreJobs(db, [id.parse(jobId)]);
  await rematchAfterRestore(db, restored);
  refresh();
  return restored.length > 0;
}

/** Delete forever, with the confirmation taken on the page. */
export async function purgeTrashAction(jobId: string): Promise<boolean> {
  await requireOwner();
  const erased = await purgeJobs(db, [id.parse(jobId)]);
  refresh();
  return erased > 0;
}

/** Empty Trash: erases the jobs the page showed. Returns how many this call erased. */
export async function emptyTrashAction(jobIds: string[]): Promise<number> {
  await requireOwner();
  const erased = await purgeJobs(db, z.array(id).min(1).max(10_000).parse(jobIds));
  refresh();
  return erased;
}

/** Puts an application an older add dated with its own run back on the job's own application date. */
export async function correctAppliedDateAction(jobId: string): Promise<boolean> {
  await requireOwner();
  const corrected = await store.correctImportedAppliedDate(db, id.parse(jobId));
  refresh();
  return corrected;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Puts one interview, offer or rejection on the day the owner says it happened. */
export async function setEventDateAction(jobId: string, eventId: string, expected: string, day: string): Promise<boolean> {
  await requireOwner();
  if (!DAY.test(day)) return false;
  const from = new Date(expected);
  if (Number.isNaN(from.getTime())) return false;
  // The store places the event inside that day, between its neighbours in the history.
  const saved = await store.retimeResponseEvent(db, id.parse(jobId), id.parse(eventId), from, dayMoment(day));
  if (saved) refresh();
  return saved;
}

export async function addActivityAction(jobId: string, _: FormResult | null, form: FormData): Promise<FormResult> {
  await requireOwner();
  const job = id.safeParse(jobId);
  if (!job.success) return { message: 'Choose a job.' };
  const input = readActivity(form);
  if ('message' in input) return { message: input.message };
  const activityId = await addActivity(db, job.data, input.data);
  if (!activityId) return { message: 'This job is no longer on your list, so nothing was scheduled.' };
  refresh();
  return { message: 'Scheduled.', ok: true, activityId };
}

export async function saveActivityAction(activityId: string, _: FormResult | null, form: FormData): Promise<FormResult> {
  await requireOwner();
  const input = readActivity(form);
  if ('message' in input) return { message: input.message };
  const item = id.safeParse(activityId);
  if (!item.success) return { message: 'This scheduled item is no longer on your list.' };
  const saved = await updateActivity(db, item.data, input.data);
  if (!saved) return { message: 'This scheduled item is no longer on your list.' };
  refresh();
  return { message: 'Rescheduled.', ok: true };
}

export async function completeActivityAction(activityId: string): Promise<boolean> {
  await requireOwner();
  const item = id.safeParse(activityId);
  if (!item.success) return false;
  const done = await completeActivity(db, item.data);
  refresh();
  return done;
}

export async function reopenActivityAction(activityId: string): Promise<boolean> {
  await requireOwner();
  const item = id.safeParse(activityId);
  if (!item.success) return false;
  const reopened = await reopenActivity(db, item.data);
  refresh();
  return reopened;
}

export async function deleteActivityAction(activityId: string): Promise<boolean> {
  await requireOwner();
  const item = id.safeParse(activityId);
  if (!item.success) return false;
  const deleted = await deleteActivity(db, item.data);
  refresh();
  return deleted;
}

export async function addCalendarEntryAction(_: FormResult | null, form: FormData): Promise<FormResult> {
  await requireOwner();
  const input = readCalendarEntry(form);
  if ('message' in input) return { message: input.message };
  await addCalendarEntry(db, input.data);
  refresh();
  return { message: 'Added.' };
}

export async function saveCalendarEntryAction(entryId: string, _: FormResult | null, form: FormData): Promise<FormResult> {
  await requireOwner();
  const input = readCalendarEntry(form);
  if ('message' in input) return { message: input.message };
  const entry = z.uuid().safeParse(entryId);
  if (!entry.success) return { message: 'This entry is no longer on your calendar.' };
  const saved = await updateCalendarEntry(db, entry.data, input.data);
  if (!saved) return { message: 'This entry is no longer on your calendar.' };
  refresh();
  return { message: 'Saved.' };
}

export async function deleteCalendarEntryAction(entryId: string): Promise<boolean> {
  await requireOwner();
  const entry = z.uuid().safeParse(entryId);
  if (!entry.success) return false;
  const deleted = await deleteCalendarEntry(db, entry.data);
  refresh();
  return deleted;
}

export async function addEffortEntryAction(_: FormResult | null, form: FormData): Promise<FormResult> {
  await requireOwner();
  const input = readEffortEntry(form);
  if ('message' in input) return { message: input.message };
  await addEffortEntry(db, input.data);
  refresh();
  return { message: 'Added.' };
}

export async function saveEffortEntryAction(entryId: string, _: FormResult | null, form: FormData): Promise<FormResult> {
  await requireOwner();
  const input = readEffortEntry(form);
  if ('message' in input) return { message: input.message };
  const entry = z.uuid().safeParse(entryId);
  if (!entry.success) return { message: 'This effort entry is no longer in your report.' };
  const saved = await updateEffortEntry(db, entry.data, input.data);
  if (!saved) return { message: 'This effort entry is no longer in your report.' };
  refresh();
  return { message: 'Saved.' };
}

export async function deleteEffortEntryAction(entryId: string): Promise<boolean> {
  await requireOwner();
  const entry = z.uuid().safeParse(entryId);
  if (!entry.success) return false;
  const deleted = await deleteEffortEntry(db, entry.data);
  refresh();
  return deleted;
}

export type EffortCsvResult = { csv: string; fileName: string } | { message: string };

/** The current report as CSV, for the Download CSV button. Validated again here, like every action. */
export async function downloadEffortsCsvAction(value: unknown): Promise<EffortCsvResult> {
  await requireOwner();
  const parsed = effortCsvInput.safeParse(value);
  if (!parsed.success) return { message: 'Choose a valid date range.' };
  return { csv: await effortCsv(db, parsed.data), fileName: effortsCsvFileName(parsed.data) };
}

export type InvitationActionResult = { ok: true } | { ok: false; message: string };

const invitationRef = z.object({
  uid: z.string().min(1).max(INVITATION_UID_MAX),
  messageId: id,
  sequence: z.number().int().min(0).max(2_147_483_647),
});

async function respondInvitation(value: unknown, action: InvitationAction): Promise<InvitationActionResult> {
  await requireOwner();
  const ref = invitationRef.safeParse(value);
  if (!ref.success) return { ok: false, message: 'That invitation couldn’t be read.' };
  const result = await respondToInvitation(db, ref.data, action);
  if (!result.ok) return { ok: false, message: invitationFailureMessage(action, result.reason) };
  refresh();
  return { ok: true };
}

/** Adds the invitation's interview to the job's schedule. Never changes status or settles the reply. */
export async function addInvitationAction(value: unknown): Promise<InvitationActionResult> {
  return respondInvitation(value, 'add');
}

/** Moves the interview already added from this offer to the new invited time. */
export async function updateInvitationAction(value: unknown): Promise<InvitationActionResult> {
  return respondInvitation(value, 'update');
}

/** Removes the interview added from this offer when a cancellation is confirmed. */
export async function removeInvitationAction(value: unknown): Promise<InvitationActionResult> {
  return respondInvitation(value, 'remove');
}

/** Hides this offer without changing the schedule. A newer invitation can offer again. */
export async function dismissInvitationAction(value: unknown): Promise<InvitationActionResult> {
  return respondInvitation(value, 'dismiss');
}

/** Saves the posting text and contacts for one job, exactly as the panel sends them. */
export async function saveJobReferenceAction(jobId: string, value: unknown): Promise<JobReferenceSaveResult> {
  await requireOwner();
  // The panel validated before sending, but an action is a public endpoint: parse again.
  const parsed = parseJobReference(value);
  if (!parsed.ok) return { ok: false, message: parsed.message, issues: parsed.issues };
  const saved = await saveJobReference(db, id.parse(jobId), parsed.value);
  if (!saved) return { ok: false, message: 'This job is no longer on your list, so the details weren’t saved.' };
  refresh();
  return { ok: true, value: parsed.value };
}

export type JobDetailsResult =
  /** `value` is what was stored, after cleaning. */
  | { ok: true; value: PostingDetails }
  | { ok: false; message: string };

/** Saves company details, requirements or tasks the owner edited on the job page. */
export async function saveJobDetailsAction(jobId: string, change: unknown, seen: unknown): Promise<JobDetailsResult> {
  await requireOwner();
  const next = store.jobDetailsInput.safeParse(change);
  const before = store.jobDetailsInput.safeParse(seen);
  if (!next.success || !before.success) return { ok: false, message: 'Those details couldn’t be read, so nothing was saved.' };
  // Cleaning drops an address it can't keep. Say so rather than saving the rest without it.
  const typed = z.object({ companyMeta: z.object({ website: z.string() }) }).safeParse(change);
  if (typed.success && typed.data.companyMeta.website.trim() && !next.data.companyMeta?.website) {
    return { ok: false, message: 'Check the website. It should start with https://' };
  }
  const saved = await store.updateJobDetails(db, id.parse(jobId), next.data, before.data);
  if (saved === 'gone') return { ok: false, message: 'This job is no longer on your list, so nothing was saved.' };
  refresh();
  if (saved === 'stale') {
    return { ok: false, message: 'These details changed somewhere else, so nothing was saved. Check them and try again.' };
  }
  return { ok: true, value: next.data };
}

/** Adds one round of interview preparation. Earlier rounds stay as they were. */
export async function addPrepNoteAction(jobId: string, _: FormResult | null, form: FormData): Promise<FormResult> {
  await requireOwner();
  const input = readPrepNote(form);
  if ('message' in input) return { message: input.message };
  const added = await addPrepNote(db, id.parse(jobId), input.data);
  if (!added) return { message: 'This job is no longer on your list, so nothing was saved.' };
  refresh();
  return { message: 'Saved.' };
}

/** Rewrites one prep entry the owner already saved. */
export async function savePrepNoteAction(jobId: string, noteId: string, _: FormResult | null, form: FormData): Promise<FormResult> {
  await requireOwner();
  const input = readPrepNote(form);
  if ('message' in input) return { message: input.message };
  const saved = await updatePrepNote(db, id.parse(jobId), z.uuid().parse(noteId), input.data);
  if (!saved) return { message: 'That prep note is no longer on this job.' };
  refresh();
  return { message: 'Updated.' };
}

export async function deletePrepNoteAction(jobId: string, noteId: string): Promise<void> {
  await requireOwner();
  await deletePrepNote(db, id.parse(jobId), z.uuid().parse(noteId));
  refresh();
}

/** Saves both language variants of the follow-up templates from Settings. */
export async function saveTemplatesAction(_: TemplatesSaveResult | null, form: FormData): Promise<TemplatesSaveResult> {
  await requireOwner();
  const result = await storeFollowUpTemplates(db, {
    de: { subject: String(form.get('de.subject') ?? ''), body: String(form.get('de.body') ?? '') },
    en: { subject: String(form.get('en.subject') ?? ''), body: String(form.get('en.body') ?? '') },
  });
  if (result.ok) refresh();
  return result;
}

/** The owner's accent theme. True once it is stored, or when a newer choice from the extension already is. False for any other value. */
export async function saveAccentAction(value: unknown): Promise<boolean> {
  await requireOwner();
  const stored = await writeAccent(db, value, Date.now());
  if (!stored) return false;
  refresh();
  return true;
}

export type CsvPreviewResult = { ok: true; preview: CsvPreview } | { ok: false; message: string };
export type CsvImportResultMessage = { ok: true; result: CsvImportResult } | { ok: false; message: string };

/** The mapping is the owner's own choice; every other failure gets a plain message, not internals. */
const mapped = (input: ReturnType<typeof csvImportInput.parse>) =>
  typeof input.mapping.company === 'number' || typeof input.mapping.title === 'number';

/** The dry run for a spreadsheet: validates and finds duplicates without writing anything. */
export async function previewCsvImportAction(input: unknown): Promise<CsvPreviewResult> {
  await requireOwner();
  if (isDemoMode()) return { ok: false, message: 'Importing isn’t available in the demo.' };
  const parsed = csvImportInput.safeParse(input);
  if (!parsed.success) return { ok: false, message: 'That file is too large or not a spreadsheet.' };
  if (!mapped(parsed.data)) return { ok: false, message: 'Map a Company or Role column before importing.' };
  try {
    return { ok: true, preview: await previewCsvImport(db, parsed.data) };
  } catch (error) {
    console.error('CSV preview failed', error);
    return { ok: false, message: 'The spreadsheet couldn’t be checked, so nothing was written.' };
  }
}

/** Writes a validated spreadsheet in one transaction, after the owner has seen the dry run. */
export async function importCsvAction(input: unknown): Promise<CsvImportResultMessage> {
  await requireOwner();
  if (isDemoMode()) return { ok: false, message: 'Importing isn’t available in the demo.' };
  const parsed = csvImportInput.safeParse(input);
  if (!parsed.success) return { ok: false, message: 'That file is too large or not a spreadsheet.' };
  if (!mapped(parsed.data)) return { ok: false, message: 'Map a Company or Role column before importing.' };
  let result: CsvImportResult;
  try {
    result = await importCsv(db, parsed.data);
  } catch (error) {
    console.error('CSV import failed', error);
    return { ok: false, message: 'Nothing was imported. Check your connection and try again.' };
  }
  await rematchCached(db, undefined, await currentJudge(db));
  refresh();
  return { ok: true, result };
}

export async function createDeviceTokenAction(
  _: { token: string; scope: TokenScope } | { message: string } | null,
  form: FormData,
) {
  await requireOwner();
  if (isDemoMode()) return { message: 'Device tokens aren’t available in the demo.' };
  const name = z.string().trim().min(1).max(80).safeParse(form.get('name'));
  if (!name.success) return { message: 'Enter a device name of up to 80 characters.' };
  const scope = z.enum(['sync', 'mcp']).safeParse(form.get('scope'));
  if (!scope.success) return { message: 'Choose a token type.' };
  const token = await createDeviceToken(db, name.data, scope.data);
  revalidatePath('/settings');
  return { token, scope: scope.data };
}

/** The address the owner is looking at, which is the one the extension must reach. */
async function ownAddress(): Promise<string> {
  const origin = (await headers()).get('origin');
  const configured = process.env.BETTER_AUTH_URL;
  return URL.parse(origin ?? '')?.origin ?? (configured && URL.parse(configured)?.origin) ?? '';
}

export type PairingResult =
  | { id: string; code: string; expiresAt: number; address: string; deviceName: string }
  | { message: string }
  | null;

/** Makes a one-time code for the extension. A code made earlier and not used stops working. */
export async function createPairingCodeAction(_: PairingResult, form: FormData): Promise<PairingResult> {
  await requireOwner();
  if (isDemoMode()) return { message: 'Connecting a browser isn’t available in the demo.' };
  const name = z.string().trim().min(1).max(DEVICE_NAME_MAX).safeParse(form.get('name'));
  if (!name.success) return { message: `Enter a device name of up to ${DEVICE_NAME_MAX} characters.` };
  const { id, code, expiresAt } = await createPairingCode(db, name.data);
  return { id, code, expiresAt: expiresAt.getTime(), address: await ownAddress(), deviceName: name.data };
}

export type PairingView = { state: 'waiting' | 'expired' | 'locked' } | { state: 'connected'; deviceName: string };

/** Whether the browser has used the code yet. Polled while the code is on screen. */
export async function pairingStatusAction(id: string): Promise<PairingView> {
  await requireOwner();
  if (isDemoMode()) return { state: 'expired' };
  const parsed = z.uuid().safeParse(id);
  if (!parsed.success) return { state: 'expired' };
  const status = await pairingStatus(db, parsed.data);
  return status.state === 'connected' ? status : { state: status.state };
}

export async function revokeDeviceTokenAction(form: FormData): Promise<void> {
  await requireOwner();
  if (isDemoMode()) return;
  await revokeDeviceToken(db, z.uuid().parse(form.get('id')));
  revalidatePath('/settings');
}

export type CalendarFeedActionResult = { url: string; createdAt: string } | { message: string };

/** Makes a new private calendar link, replacing any earlier one; the raw token is returned only here. */
export async function createCalendarFeedAction(): Promise<CalendarFeedActionResult> {
  await requireOwner();
  if (isDemoMode()) return { message: 'The calendar subscription isn’t available in the demo.' };
  const base = calendarFeedBaseUrl();
  if (!base) return { message: 'Set BETTER_AUTH_URL to this server’s public address, then create the link.' };
  const now = new Date();
  const token = await createCalendarFeed(db, now);
  revalidatePath('/settings');
  return { url: `${base}/api/calendar/${token}.ics`, createdAt: shortDate(now) };
}

/** Turns the calendar subscription off; the old link stops working right away. */
export async function turnOffCalendarFeedAction(): Promise<boolean> {
  await requireOwner();
  if (isDemoMode()) return false;
  await removeCalendarFeed(db);
  revalidatePath('/settings');
  return true;
}

/** The worker checks and the page refreshes when it's done. */
export async function syncGmailAction(): Promise<void> {
  await requireOwner();
  if (isDemoMode()) return;
  await notify(db, CHANNEL.sync);
}

const foundIds = (form: FormData) => z.array(id).min(1).max(500).parse(form.getAll('id'));

/** The emails behind one found application card, loaded only when the owner opens it. */
export async function loadFoundEvidenceAction(ids: string[]) {
  await requireOwner();
  return foundEmailEvidence(db, z.array(id).min(1).max(500).parse(ids));
}

/** Adds an application found in the mail to the board. */
export async function addFoundAction(form: FormData): Promise<void> {
  await requireOwner();
  const company = z.string().trim().min(1).max(200).parse(form.get('company'));
  const role = z.string().trim().max(300).parse(form.get('role') ?? '');
  await addFound(db, foundIds(form), company, role);
  refresh();
}

export async function ignoreFoundAction(form: FormData): Promise<void> {
  await requireOwner();
  await ignoreFound(db, foundIds(form));
  refresh();
}

/** Wakes ignored mail again. Files it under the job already tracked, or back in Found to review. */
export async function restoreIgnoredFoundAction(form: FormData): Promise<void> {
  await requireOwner();
  await restoreIgnoredFound(db, foundIds(form));
  refresh();
}

const proposalIds = z.array(id).min(1).max(MAX_PENDING_PROPOSALS).transform((ids) => [...new Set(ids)]);

const receiptIds = z.array(id).min(1).max(500);
/** What was added by itself can pile up past the queue's limit while the owner is away. */
const additionIds = z.array(id).min(1).max(5000);

/** Applies the agent suggestions the owner approved, with the receipts they saw on them. Each result says whether it was applied. */
export async function acceptProposalsAction(ids: string[], receipts: Receipts = {}) {
  await requireOwner();
  const outcomes = await acceptProposals(db, proposalIds.parse(ids), z.record(id, receiptIds).parse(receipts));
  if (outcomes.some((outcome) => outcome.ok && outcome.kind !== 'delete')) {
    // The jobs are already saved, so a failed mail match must not be reported as a lost change.
    await currentJudge(db)
      .then((judge) => rematchCached(db, undefined, judge))
      .catch((error) => console.error('Could not match cached mail after accepting suggestions:', errorLabel(error)));
  }
  refresh();
  return outcomes;
}

/** Turns suggestions down. No job changes. */
export async function dismissProposalsAction(ids: string[]) {
  await requireOwner();
  const dismissed = await dismissProposals(db, proposalIds.parse(ids));
  refresh();
  return dismissed;
}

/** Takes accepted additions back, to wait again or to be turned down. Returns the ones nobody had changed since. */
export async function undoAdditionsAction(ids: string[], to: 'pending' | 'dismissed') {
  await requireOwner();
  const result = await undoAdditions(db, additionIds.parse(ids), z.enum(['pending', 'dismissed']).parse(to));
  refresh();
  return result;
}

/** These emails are not this suggestion's receipt, so they get a row of their own again. */
export async function separateReceiptsAction(proposalId: string, emailIds: string[]): Promise<void> {
  await requireOwner();
  await separateReceipts(db, id.parse(proposalId), receiptIds.parse(emailIds));
  refresh();
}

/** The owner has seen what was added without a click. */
export async function markAdditionsSeenAction(ids: string[]): Promise<void> {
  await requireOwner();
  await markAdditionsSeen(db, additionIds.parse(ids));
  refresh();
}

/** Whether one MCP client's sent applications wait for the owner. What already waits follows the new choice at once. */
export async function setAutoAddAction(tokenId: string, autoAdd: AutoAdd): Promise<{ added: number }> {
  await requireOwner();
  if (isDemoMode()) return { added: 0 };
  if (!(await setAutoAdd(db, z.uuid().parse(tokenId), z.enum(AUTO_ADD).parse(autoAdd)))) return { added: 0 };
  const added = await addAutomatically(db);
  refresh();
  return { added: added.size };
}

export async function saveSortingSettingsAction(input: unknown): Promise<SortingSaveResult> {
  await requireOwner();
  const result = await storeSortingSettings(db, input);
  if (result.ok) refresh();
  return result;
}

/** Saves the order of Home's sections and which of them show. */
export async function saveHomeLayoutAction(input: unknown): Promise<void> {
  await requireOwner();
  await saveHomeLayout(db, input);
  refresh();
}

export async function disconnectGmailAction(): Promise<void> {
  await requireOwner();
  if (isDemoMode()) return;
  const account = await getAccount(db);
  if (account) {
    await gmailClient(unseal(account.refreshToken))
      .stop()
      // Disconnecting must still forget the account when Google can't be reached.
      .catch((error) => console.error('Could not stop Gmail notifications while disconnecting:', error));
  }
  const token = await forgetAccount(db);
  if (token) await revoke(token);
  refresh();
}

export async function signInAction(): Promise<void> {
  if (isDemoMode()) redirect('/');
  const { url } = await getAuth().api.signInSocial({ body: { provider: 'google', callbackURL: '/' } });
  if (url) redirect(url);
}

export async function signOutAction(): Promise<void> {
  if (isDemoMode()) redirect('/');
  await getAuth().api.signOut({ headers: await headers() });
  redirect('/sign-in');
}
