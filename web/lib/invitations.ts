import ICAL from 'ical.js';
import { and, asc, desc, eq, inArray, isNull, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { cleanLine } from '@shared/job-details';
import windowsZones from './windows-zones.json';
import type { Db } from './db';
import {
  emails, interviewInvitationDecisions, interviewInvitations, jobActivities, jobs,
} from './db/schema';
import type { InvitationMethod } from './db/schema';
import { dayOf, dayPlus, timeZone } from './dates';
import { header, type GmailMessage, type GmailPart } from './gmail';
import { dayTimeIn, zonedMoment } from './zone';
import {
  buildInvitationView, compareInvitations, type InvitationActivity, type InvitationDecisionRow, type InvitationRow,
  type InvitationView,
} from './invitation-view';
import { writeJobs } from './jobs';
import { clearNoResponse } from './no-response-db';
import { CLOSED_STATUSES } from './stages';
import { stripUnprintable } from './unprintable';

/** Bounds applied before any untrusted calendar text reaches the parser. */
export const MAX_ICS_BYTES = 256 * 1024;
export const MAX_ICS_LINES = 6_000;
export const MAX_EVENTS = 4;
export const MAX_MIME_PARTS = 100;
export const MAX_CALENDAR_PARTS = 4;
export const MAX_VTIMEZONES = 16;
export const ATTACHMENT_TIMEOUT_MS = 5_000;
export const INVITATION_TITLE_MAX = 300;
export const INVITATION_ORGANIZER_MAX = 200;
export const INVITATION_UID_MAX = 500;

const MAX_SEQUENCE = 2_147_483_647;
const MIN_YEAR = 1900;
const MAX_YEAR = 2199;

/** UTC names some senders write as TZID, including Outlook's Microsoft UTC form. */
const UTC_ZONE_NAMES = new Set([
  'utc', 'gmt', 'z', 'etc/utc', 'etc/gmt', 'etc/universal', 'etc/zulu', 'etc/gmt0', 'etc/gmt+0', 'etc/gmt-0',
  'universal', 'zulu', 'gmt0', 'gmt+0', 'gmt-0', 'coordinated universal time', 'universal time',
  'tzone://microsoft/utc', '(utc) coordinated universal time',
]);

/**
 * Complete CLDR windowsZones default (territory 001) mapping, kept as data in windows-zones.json
 * with its source and license. Lookups are by name only; a calendar's own VTIMEZONE is never read.
 */
const WINDOWS_ZONES: Record<string, string> = windowsZones.zones;

/** Outlook's English display names and legacy aliases that are not Windows zone keys. */
const OUTLOOK_DISPLAY_NAMES: Record<string, string> = {
  '(utc+01:00) amsterdam, berlin, bern, rome, stockholm, vienna': 'Europe/Berlin',
  '(utc+01:00) brussels, copenhagen, madrid, paris': 'Europe/Paris',
  '(utc) greenwich mean time: dublin, edinburgh, lisbon, london': 'Europe/London',
  '(utc-05:00) eastern time (us & canada)': 'America/New_York',
  '(utc-08:00) pacific time (us & canada)': 'America/Los_Angeles',
  // Older Outlook builds spell this one out; CLDR's Windows key is "E. Europe Standard Time".
  'eastern europe standard time': 'Europe/Minsk',
};

const normalZoneName = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase();

const ianaCache = new Map<string, boolean>();
function isValidIana(zone: string): boolean {
  if (!zone || zone.length > 200 || !/^[A-Za-z0-9_+\-/]+$/.test(zone)) return false;
  const cached = ianaCache.get(zone);
  if (cached !== undefined) return cached;
  let valid = true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(0);
  } catch {
    valid = false;
  }
  if (ianaCache.size < 400) ianaCache.set(zone, valid);
  return valid;
}

function resolveIana(tzid: string): string | null {
  const cleaned = stripUnprintable(tzid).trim().replace(/^"(.*)"$/, '$1').trim().slice(0, 200);
  if (!cleaned) return null;
  const lower = cleaned.toLowerCase();
  if (UTC_ZONE_NAMES.has(lower)) return 'Etc/UTC';
  if (/^(?:tzone:\/\/microsoft\/custom|customized time zone)/i.test(cleaned)) return null;
  const name = normalZoneName(cleaned);
  const display = OUTLOOK_DISPLAY_NAMES[name];
  if (display && isValidIana(display)) return display;
  const mapped = WINDOWS_ZONES[name];
  if (mapped && isValidIana(mapped)) return mapped;
  if (isValidIana(cleaned)) return cleaned;
  // Apple and Mozilla wrap an IANA name in their own prefix, such as
  // /mozilla.org/20070129_1/Europe/Berlin. Only that leading slash marks a prefix, and only a full
  // Area/Location name counts: "GMT+02:00/UTC" or "Custom/EST" would otherwise read as the wrong zone.
  if (!cleaned.startsWith('/')) return null;
  for (let slash = 0; slash >= 0; slash = cleaned.indexOf('/', slash + 1)) {
    const suffix = cleaned.slice(slash + 1);
    if (suffix.includes('/') && isValidIana(suffix)) return suffix;
  }
  return null;
}

export interface ParsedInvitation {
  uid: string;
  sequence: number;
  method: InvitationMethod;
  startsAt: Date | null;
  title: string;
  organizer: string;
}

interface WallTime {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const pad = (value: number, width = 2) => String(value).padStart(width, '0');
const dayKey = (t: WallTime) => `${pad(t.year, 4)}-${pad(t.month)}-${pad(t.day)}`;
const timeKey = (t: WallTime) => `${pad(t.hour)}:${pad(t.minute)}`;

function validWall(t: WallTime): boolean {
  if (!Object.values(t).every(Number.isInteger)) return false;
  if (t.year < MIN_YEAR || t.year > MAX_YEAR || t.month < 1 || t.month > 12 || t.day < 1 || t.day > 31) return false;
  if (t.hour < 0 || t.hour > 23 || t.minute < 0 || t.minute > 59 || t.second < 0 || t.second > 59) return false;
  const check = new Date(Date.UTC(t.year, t.month - 1, t.day));
  return check.getUTCFullYear() === t.year && check.getUTCMonth() === t.month - 1 && check.getUTCDate() === t.day;
}

function utcInstant(t: WallTime): Date | null {
  const at = new Date(Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second));
  const back = {
    year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate(),
    hour: at.getUTCHours(), minute: at.getUTCMinutes(), second: at.getUTCSeconds(),
  };
  return back.year === t.year && back.month === t.month && back.day === t.day
    && back.hour === t.hour && back.minute === t.minute && back.second === t.second ? at : null;
}

/** A wall-clock time in an IANA zone, or null when the clock skips it. */
function ianaInstant(t: WallTime, zone: string): Date | null {
  let base: Date | null;
  try {
    base = zonedMoment(dayKey(t), timeKey(t), zone);
  } catch {
    return null;
  }
  return base ? new Date(base.getTime() + t.second * 1000) : null;
}

/** True when the text is within the line and event bounds, scanned before the parser sees it. */
function withinBounds(text: string): boolean {
  let lines = 0;
  let events = 0;
  let logical = '';
  const count = (line: string) => {
    if (++lines > MAX_ICS_LINES) return false;
    if (line.trim().toUpperCase() === 'BEGIN:VEVENT' && ++events > MAX_EVENTS) return false;
    return true;
  };
  const normalised = text.replace(/\r\n?/g, '\n');
  for (const raw of normalised.split('\n')) {
    if (/^[ \t]/.test(raw) && logical) {
      // A folded line continues the property; count events on the unfolded logical line.
      logical += raw.slice(1);
      continue;
    }
    if (logical && !count(logical)) return false;
    logical = raw;
  }
  if (logical && !count(logical)) return false;
  return events > 0;
}

type JCalProperty = [string, Record<string, unknown>?, string?, unknown?, ...unknown[]];
type JCalComponent = [string, JCalProperty[], JCalComponent[]];

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function jcalText(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

function jcalParam(params: unknown, name: string): string {
  if (!isObject(params)) return '';
  const value = params[name.toLowerCase()];
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return '';
}

function propertiesOf(component: JCalComponent): JCalProperty[] {
  return Array.isArray(component[1]) ? component[1] : [];
}

function findProperty(properties: JCalProperty[], name: string): JCalProperty | null {
  for (const property of properties) {
    if (Array.isArray(property) && typeof property[0] === 'string' && property[0].toLowerCase() === name) return property;
  }
  return null;
}

function hasProperty(properties: JCalProperty[], name: string): boolean {
  return findProperty(properties, name) !== null;
}

function parseWall(value: string): { wall: WallTime; utc: boolean } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z)?$/.exec(value);
  if (!match) return null;
  const wall: WallTime = {
    year: Number(match[1]), month: Number(match[2]), day: Number(match[3]),
    hour: Number(match[4]), minute: Number(match[5]), second: Number(match[6]),
  };
  if (!validWall(wall)) return null;
  return { wall, utc: !!match[7] };
}

/**
 * Reads the interview invitations in one iCalendar payload. Only timed, non-recurring events with a
 * zone resolvable by name become offers; all-day, recurring, malformed or unresolvable ones are
 * ignored. VTIMEZONE components are never evaluated, so a message can never make a recurrence
 * expander run. Returns [] on any parse problem: an untrusted invitation can never break the caller.
 */
export function parseInvitations(text: string, options: { ownerZone?: string; sender?: string } = {}): ParsedInvitation[] {
  try {
    if (typeof text !== 'string') return [];
    let body = text;
    if (body.charCodeAt(0) === 0xfeff) body = body.slice(1);
    if (!body || Buffer.byteLength(body, 'utf8') > MAX_ICS_BYTES || !withinBounds(body)) return [];
    let jcal: unknown;
    try {
      jcal = ICAL.parse(body);
    } catch {
      return [];
    }
    if (!Array.isArray(jcal) || jcal[0] !== 'vcalendar') return [];
    const calendar = jcal as unknown as JCalComponent;
    const calendarProperties = propertiesOf(calendar);
    const rawMethod = jcalText(findProperty(calendarProperties, 'method')?.[3]).trim().toUpperCase();
    let baseMethod: InvitationMethod;
    if (rawMethod === '' || rawMethod === 'REQUEST') baseMethod = 'REQUEST';
    else if (rawMethod === 'CANCEL') baseMethod = 'CANCEL';
    else if (rawMethod === 'PUBLISH') baseMethod = 'PUBLISH';
    else return [];

    const components = Array.isArray(calendar[2]) ? calendar[2] : [];
    const events = components.filter((component): component is JCalComponent => (
      Array.isArray(component) && typeof component[0] === 'string' && component[0].toLowerCase() === 'vevent'
    ));
    if (!events.length || events.length > MAX_EVENTS) return [];

    const ownerZone = options.ownerZone ?? timeZone;
    const sender = cleanLine(options.sender ?? '', INVITATION_ORGANIZER_MAX);
    const seen = new Set<string>();
    const out: ParsedInvitation[] = [];

    for (const event of events) {
      const properties = propertiesOf(event);
      if (hasProperty(properties, 'rrule') || hasProperty(properties, 'rdate') || hasProperty(properties, 'recurrence-id')) continue;
      const status = jcalText(findProperty(properties, 'status')?.[3]).trim().toUpperCase();
      const cancelled = baseMethod === 'CANCEL' || status === 'CANCELLED';
      const method: InvitationMethod = cancelled ? 'CANCEL' : baseMethod;

      const uidProp = findProperty(properties, 'uid');
      const uidValue = uidProp ? uidProp[3] : undefined;
      if (typeof uidValue !== 'string') continue;
      const uid = stripUnprintable(uidValue).trim().slice(0, INVITATION_UID_MAX);
      if (!uid || seen.has(uid)) continue;

      let sequence = 0;
      const sequenceProp = findProperty(properties, 'sequence');
      if (sequenceProp) {
        const sequenceValue = sequenceProp[3];
        const numeric = typeof sequenceValue === 'number' ? sequenceValue
          : typeof sequenceValue === 'string' && /^\d+$/.test(sequenceValue.trim()) ? Number(sequenceValue.trim()) : NaN;
        if (!Number.isInteger(numeric) || numeric < 0 || numeric > MAX_SEQUENCE) continue;
        sequence = numeric;
      }

      let startsAt: Date | null = null;
      const dtstart = findProperty(properties, 'dtstart');
      if (!dtstart) {
        if (!cancelled) continue;
      } else {
        const params = dtstart[1];
        const type = typeof dtstart[2] === 'string' ? dtstart[2].toLowerCase() : '';
        const explicitDate = jcalParam(params, 'value').trim().toUpperCase() === 'DATE';
        if (type === 'date' || explicitDate) continue;
        const parsed = parseWall(jcalText(dtstart[3]));
        if (!parsed) continue;
        const { wall, utc } = parsed;
        const tzid = stripUnprintable(jcalParam(params, 'tzid')).trim().replace(/^"(.*)"$/, '$1').trim().slice(0, 200);
        if (utc) {
          startsAt = utcInstant(wall);
          if (!startsAt) continue;
        } else if (tzid) {
          const iana = resolveIana(tzid);
          if (!iana) continue;
          startsAt = ianaInstant(wall, iana);
          if (!startsAt) continue;
        } else {
          // Floating time: the wall clock is the organizer's intended local time. Read it in the
          // owner's own zone, which is where the schedule stores wall-clock times.
          startsAt = ianaInstant(wall, ownerZone);
          if (!startsAt) continue;
        }
      }

      const title = cleanLine(jcalText(findProperty(properties, 'summary')?.[3]), INVITATION_TITLE_MAX);
      const organizerProp = findProperty(properties, 'organizer');
      const organizerName = cleanLine(jcalParam(organizerProp?.[1], 'cn'), INVITATION_ORGANIZER_MAX);
      const organizerValue = cleanLine(jcalText(organizerProp?.[3]).replace(/^mailto:/i, ''), INVITATION_ORGANIZER_MAX);
      const organizer = organizerName || organizerValue || sender;

      seen.add(uid);
      out.push({ uid, sequence, method, startsAt, title, organizer });
    }
    return out;
  } catch {
    return [];
  }
}

const attachmentSchema = z.object({ data: z.string().optional(), size: z.number().optional() });

function charsetOf(part: GmailPart): string {
  const contentType = header(part, 'content-type');
  return /charset="?([\w-]+)/i.exec(contentType)?.[1] ?? 'utf-8';
}

function decodeCalendar(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

function decodeInline(part: GmailPart): string | null {
  const data = part.body?.data;
  if (!data || data.length > Math.ceil(MAX_ICS_BYTES / 3) * 4 + 8) return null;
  const bytes = Buffer.from(data, 'base64url');
  if (bytes.length > MAX_ICS_BYTES) return null;
  return decodeCalendar(bytes, charsetOf(part));
}

function calendarParts(payload: GmailPart): GmailPart[] | null {
  const found: GmailPart[] = [];
  const stack: GmailPart[] = [payload];
  let visited = 0;
  while (stack.length) {
    const part = stack.pop()!;
    if (++visited > MAX_MIME_PARTS) return null;
    if (part.parts?.length) {
      for (let i = part.parts.length - 1; i >= 0; i -= 1) stack.push(part.parts[i]!);
      continue;
    }
    const mime = (part.mimeType ?? header(part, 'content-type').split(';')[0] ?? '').trim().toLowerCase();
    const filename = (part.filename ?? '').trim().toLowerCase();
    if (mime === 'text/calendar' || mime === 'application/ics' || filename.endsWith('.ics')) {
      found.push(part);
      if (found.length > MAX_CALENDAR_PARTS) return null;
    }
  }
  return found;
}

async function fetchAttachment(
  client: { attachment?(messageId: string, attachmentId: string, signal?: AbortSignal): Promise<unknown> },
  messageId: string,
  attachmentId: string,
  timeoutMs: number,
): Promise<{ data?: string; size?: number } | null> {
  if (typeof client.attachment !== 'function') return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = client.attachment(messageId, attachmentId, controller.signal);
    const answer = await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error('attachment timed out'));
        }, timeoutMs);
      }),
    ]);
    const parsed = attachmentSchema.safeParse(answer);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Reads calendar parts from a Gmail message: inline text/calendar parts and fetched .ics
 * attachments. Bounded in part count, size and time; any failing or hostile part is ignored so
 * the message is still filed as before.
 */
export async function extractInvitations(
  message: GmailMessage,
  client: { attachment?(messageId: string, attachmentId: string, signal?: AbortSignal): Promise<unknown> } | null,
  options: { ownerZone?: string; timeoutMs?: number } = {},
): Promise<ParsedInvitation[]> {
  try {
    const parts = calendarParts(message.payload);
    if (!parts?.length) return [];
    const sender = header(message.payload, 'from');
    const ownerZone = options.ownerZone ?? timeZone;
    const timeoutMs = options.timeoutMs ?? ATTACHMENT_TIMEOUT_MS;
    const parsed: ParsedInvitation[] = [];
    for (const part of parts) {
      let text: string | null = null;
      if (part.body?.data) {
        text = decodeInline(part);
      } else if (part.body?.attachmentId && client) {
        const size = part.body.size;
        if (typeof size === 'number' && size > MAX_ICS_BYTES) continue;
        const attachment = await fetchAttachment(client, message.id, part.body.attachmentId, timeoutMs);
        if (!attachment?.data) continue;
        if (typeof attachment.size === 'number' && attachment.size > MAX_ICS_BYTES) continue;
        if (attachment.data.length > Math.ceil(MAX_ICS_BYTES / 3) * 4 + 8) continue;
        const bytes = Buffer.from(attachment.data, 'base64url');
        if (bytes.length > MAX_ICS_BYTES) continue;
        text = decodeCalendar(bytes, charsetOf(part));
      }
      if (text) parsed.push(...parseInvitations(text, { ownerZone, sender }));
    }
    const unique = new Map<string, ParsedInvitation>();
    for (const invitation of parsed) if (!unique.has(invitation.uid)) unique.set(invitation.uid, invitation);
    return [...unique.values()];
  } catch {
    return [];
  }
}

/**
 * Whether a message invites the owner to something, given what extractInvitations read from it. An
 * invitation izipply can't offer (past, all-day, recurring, broken, or not downloaded) still counts,
 * unless its part is declared as a cancellation or an answer.
 */
export function carriesInvitation(message: GmailMessage, invitations: readonly ParsedInvitation[]): boolean {
  if (invitations.length) return invitations.some((invitation) => invitation.method !== 'CANCEL');
  return !!calendarParts(message.payload)?.some((part) => {
    const method = /\bmethod="?([a-z-]+)/i.exec(header(part, 'content-type'))?.[1]?.toUpperCase();
    return !method || method === 'REQUEST' || method === 'PUBLISH';
  });
}

/**
 * Stores the invitation facts parsed from one downloaded message. Rows are keyed by message and
 * UID, so a message never rewrites facts from another; the newest linked invitation is chosen when
 * offers are read. A new time already past is not stored; cancellations still withdraw an offer.
 */
export async function saveInvitations(
  db: Db,
  messageId: string,
  invitations: readonly ParsedInvitation[],
  _receivedAt: Date,
  now = new Date(),
): Promise<void> {
  for (const invitation of invitations) {
    if (invitation.method !== 'CANCEL' && (invitation.startsAt === null || invitation.startsAt.getTime() <= now.getTime())) continue;
    await db.insert(interviewInvitations).values({
      messageId,
      uid: invitation.uid,
      sequence: invitation.sequence,
      method: invitation.method,
      startsAt: invitation.startsAt,
      title: invitation.title,
      organizer: invitation.organizer,
    }).onConflictDoNothing();
  }
}

export interface CurrentInvitationView {
  view: InvitationView;
  jobId: string;
  company: string;
  jobTitle: string;
}

interface CurrentInvitationOptions {
  now?: Date;
  messageIds?: readonly string[];
  from?: string;
  to?: string;
  /** Only offers whose email the owner already confirmed, on a job that is still open. */
  confirmed?: boolean;
}

/**
 * The one selector for current invitations everywhere: the newest linked message (pending or
 * accepted) per job and UID by SEQUENCE, arrival time and message id, joined to the owner's
 * decision and linked activity in one bounded query. Unlinked, found, ignored or other-job mail
 * takes no part.
 */
async function currentInvitationRows(db: Db, options: CurrentInvitationOptions) {
  const zone = timeZone;
  const messageIds = options.messageIds ? [...new Set(options.messageIds)] : null;
  if (messageIds && !messageIds.length) return [];
  const ranked = db.select({
    uid: interviewInvitations.uid,
    messageId: interviewInvitations.messageId,
    sequence: interviewInvitations.sequence,
    method: interviewInvitations.method,
    startsAt: interviewInvitations.startsAt,
    title: sql<string>`${interviewInvitations.title}`.as('invitation_title'),
    organizer: interviewInvitations.organizer,
    receivedAt: emails.receivedAt,
    jobId: sql<string | null>`${emails.jobId}`.as('email_job_id'),
    company: jobs.company,
    jobTitle: sql<string>`${jobs.title}`.as('job_title'),
    decisionJobId: sql<string | null>`${interviewInvitationDecisions.jobId}`.as('decision_job_id'),
    decisionActivityId: interviewInvitationDecisions.activityId,
    appliedStart: interviewInvitationDecisions.appliedStart,
    appliedMessageId: interviewInvitationDecisions.appliedMessageId,
    appliedSequence: interviewInvitationDecisions.appliedSequence,
    appliedReceivedAt: interviewInvitationDecisions.appliedReceivedAt,
    dismissedMessageId: interviewInvitationDecisions.dismissedMessageId,
    dismissedSequence: interviewInvitationDecisions.dismissedSequence,
    dismissedReceivedAt: interviewInvitationDecisions.dismissedReceivedAt,
    linkedOwnEntry: interviewInvitationDecisions.linkedOwnEntry,
    linkedId: sql<string | null>`${jobActivities.id}`.as('linked_id'),
    linkedDay: sql<string | null>`${jobActivities.day}`.as('linked_day'),
    linkedTime: sql<string | null>`${jobActivities.time}`.as('linked_time'),
    linkedJobId: sql<string | null>`${jobActivities.jobId}`.as('linked_job_id'),
    linkedNotes: sql<string | null>`${jobActivities.notes}`.as('linked_notes'),
    offerAt: sql<Date | null>`coalesce(${interviewInvitations.startsAt}, ${interviewInvitationDecisions.appliedStart})`.as('offer_at'),
    emailState: sql<string>`${emails.state}`.as('email_state'),
    jobOpen: sql<boolean>`(${notInArray(jobs.status, CLOSED_STATUSES)} and ${isNull(jobs.noResponseAt)})`.as('job_open'),
    rank: sql<number>`row_number() over (partition by ${emails.jobId}, ${interviewInvitations.uid} order by ${interviewInvitations.sequence} desc, ${emails.receivedAt} desc, ${interviewInvitations.messageId} collate "C" desc)`.as('rank'),
  }).from(interviewInvitations)
    .innerJoin(emails, eq(emails.id, interviewInvitations.messageId))
    .innerJoin(jobs, eq(jobs.id, emails.jobId))
    .leftJoin(interviewInvitationDecisions, and(
      eq(interviewInvitationDecisions.jobId, emails.jobId),
      eq(interviewInvitationDecisions.uid, interviewInvitations.uid),
    ))
    .leftJoin(jobActivities, and(
      eq(jobActivities.id, interviewInvitationDecisions.activityId),
      eq(jobActivities.jobId, emails.jobId),
    ))
    .where(and(
      inArray(emails.state, ['pending', 'accepted']),
      isNull(jobs.deletedAt),
      isNull(jobs.purgedAt),
    )).as('ranked');

  const conditions = [sql`${ranked.rank} = 1`];
  if (messageIds) conditions.push(inArray(ranked.messageId, messageIds));
  // Filtered after ranking, so an older confirmed message never stands in for a newer waiting one.
  if (options.confirmed) conditions.push(sql`${ranked.emailState} = 'accepted'`, sql`${ranked.jobOpen}`);
  if (options.from && options.to) {
    const start = sql`(${options.from}::date::timestamp at time zone ${zone})`;
    const end = sql`((${options.to}::date + 1)::timestamp at time zone ${zone})`;
    conditions.push(sql`${ranked.offerAt} >= ${start}`, sql`${ranked.offerAt} < ${end}`);
  }
  return db.select({
    uid: ranked.uid,
    messageId: ranked.messageId,
    sequence: ranked.sequence,
    method: ranked.method,
    startsAt: ranked.startsAt,
    title: ranked.title,
    organizer: ranked.organizer,
    receivedAt: ranked.receivedAt,
    jobId: ranked.jobId,
    company: ranked.company,
    jobTitle: ranked.jobTitle,
    decisionJobId: ranked.decisionJobId,
    decisionActivityId: ranked.decisionActivityId,
    appliedStart: ranked.appliedStart,
    appliedMessageId: ranked.appliedMessageId,
    appliedSequence: ranked.appliedSequence,
    appliedReceivedAt: ranked.appliedReceivedAt,
    dismissedMessageId: ranked.dismissedMessageId,
    dismissedSequence: ranked.dismissedSequence,
    dismissedReceivedAt: ranked.dismissedReceivedAt,
    linkedOwnEntry: ranked.linkedOwnEntry,
    linkedId: ranked.linkedId,
    linkedDay: ranked.linkedDay,
    linkedTime: ranked.linkedTime,
    linkedJobId: ranked.linkedJobId,
    linkedNotes: ranked.linkedNotes,
  }).from(ranked).where(and(...conditions)).orderBy(asc(ranked.jobId), asc(ranked.uid));
}

async function currentInvitationViews(
  db: Db,
  options: CurrentInvitationOptions,
): Promise<CurrentInvitationView[]> {
  const now = options.now ?? new Date();
  const zone = timeZone;
  const rows = await currentInvitationRows(db, options);
  const out: CurrentInvitationView[] = [];
  for (const row of rows) {
    if (!row.jobId || !row.receivedAt) continue;
    const decision: InvitationDecisionRow | null = row.decisionJobId ? {
      activityId: row.decisionActivityId,
      appliedStart: row.appliedStart,
      appliedMessageId: row.appliedMessageId,
      appliedSequence: row.appliedSequence,
      appliedReceivedAt: row.appliedReceivedAt,
      dismissedMessageId: row.dismissedMessageId,
      dismissedSequence: row.dismissedSequence,
      dismissedReceivedAt: row.dismissedReceivedAt,
      linkedOwnEntry: row.linkedOwnEntry ?? false,
    } : null;
    const activity: InvitationActivity | null = row.linkedId && row.linkedDay && row.linkedTime && row.linkedJobId
      ? {
          id: row.linkedId, day: row.linkedDay, time: row.linkedTime, jobId: row.linkedJobId,
          notes: row.linkedNotes ?? '',
        }
      : null;
    const invitation: InvitationRow = {
      uid: row.uid, messageId: row.messageId, sequence: row.sequence, method: row.method,
      startsAt: row.startsAt, title: row.title, organizer: row.organizer, receivedAt: row.receivedAt,
    };
    const view = buildInvitationView(invitation, decision, activity, now, zone);
    if (!view) continue;
    out.push({ view, jobId: row.jobId, company: row.company, jobTitle: row.jobTitle });
  }
  return out;
}

/** Offers for a set of emails, only while their job is live and the email is still filed or waiting. */
export async function invitationViewsForMessages(
  db: Db,
  messageIds: readonly string[],
  now = new Date(),
): Promise<Map<string, InvitationView[]>> {
  const ids = [...new Set(messageIds)];
  const byMessage = new Map<string, InvitationView[]>();
  if (!ids.length) return byMessage;
  const rows = await currentInvitationViews(db, { messageIds: ids, now });
  for (const { view } of rows) {
    const list = byMessage.get(view.messageId);
    if (list) list.push(view);
    else byMessage.set(view.messageId, [view]);
  }
  for (const list of byMessage.values()) list.sort((a, b) => (a.day + a.time + a.uid).localeCompare(b.day + b.time + b.uid));
  return byMessage;
}

/** Current offers whose invitation falls inside a calendar range, from the same selector as Today and the job page. */
export async function invitationOffersInRange(
  db: Db,
  range: { from: string; to: string },
  now = new Date(),
): Promise<CurrentInvitationView[]> {
  return currentInvitationViews(db, { now, from: range.from, to: range.to });
}

/**
 * Interview offers left over after their email was confirmed: not added, changed since or cancelled.
 * Home keeps them until the owner decides, so confirming a reply never hides its interview.
 */
export async function confirmedInvitationOffers(db: Db, now = new Date()): Promise<CurrentInvitationView[]> {
  const from = dayOf(now);
  const offers = await currentInvitationViews(db, { now, from, to: dayPlus(from, 365), confirmed: true });
  return offers.filter(({ view }) => view.kind !== 'added')
    .sort((a, b) => (a.view.day + a.view.time + a.view.uid).localeCompare(b.view.day + b.view.time + b.view.uid));
}

export type InvitationAction = 'add' | 'update' | 'remove' | 'dismiss';
export type InvitationReason = 'stale' | 'gone' | 'past';
export interface InvitationActionInput {
  uid: string;
  messageId: string;
  sequence: number;
}
export type InvitationActionResult =
  | { ok: true; action: 'added' | 'updated' | 'removed' | 'dismissed' }
  | { ok: false; reason: InvitationReason };

/** What the owner reads when a click was refused; a past update says the interview was kept. */
export function invitationFailureMessage(action: InvitationAction, reason: InvitationReason): string {
  if (reason === 'gone') return 'This job is no longer on your list, so nothing changed.';
  if (reason === 'past') {
    return action === 'update'
      ? 'That new time has already passed, so the interview was not changed.'
      : 'This interview has already passed, so nothing was added.';
  }
  return 'This invitation changed. Check the newer email.';
}

function decisionApplies(row: InvitationRow, decision: typeof interviewInvitationDecisions.$inferSelect | undefined): boolean {
  if (!decision?.dismissedMessageId || decision.dismissedSequence === null) return false;
  return compareInvitations(row, {
    sequence: decision.dismissedSequence,
    receivedAt: decision.dismissedReceivedAt ?? new Date(0),
    messageId: decision.dismissedMessageId,
  }) <= 0;
}

function appliedKey(decision: typeof interviewInvitationDecisions.$inferSelect | undefined) {
  if (!decision || decision.appliedMessageId === null || decision.appliedSequence === null) return null;
  return {
    sequence: decision.appliedSequence,
    receivedAt: decision.appliedReceivedAt ?? new Date(0),
    messageId: decision.appliedMessageId,
  };
}

/**
 * Applies the owner's click to one invitation in one writeJobs transaction: checks the job is
 * live, the invitation is still the current one, and never creates a second interview for a double
 * click or an identical existing one. It changes no job status and leaves the email as it was.
 */
export function respondToInvitation(
  db: Db,
  input: InvitationActionInput,
  action: InvitationAction,
  now = new Date(),
): Promise<InvitationActionResult> {
  return writeJobs(db, async (tx) => {
    const [linked] = await tx.select({ jobId: emails.jobId, state: emails.state })
      .from(interviewInvitations)
      .innerJoin(emails, eq(emails.id, interviewInvitations.messageId))
      .where(and(
        eq(interviewInvitations.uid, input.uid),
        eq(interviewInvitations.messageId, input.messageId),
      )).limit(1);
    if (!linked?.jobId || (linked.state !== 'pending' && linked.state !== 'accepted')) {
      return { ok: false, reason: 'stale' };
    }
    // Lock order: job first, then the invitation, then its decision and schedule item.
    const [job] = await tx.select({ id: jobs.id }).from(jobs)
      .where(and(eq(jobs.id, linked.jobId), isNull(jobs.deletedAt), isNull(jobs.purgedAt))).for('share');
    if (!job) return { ok: false, reason: 'gone' };
    const jobId = job.id;
    const [invite] = await tx.select().from(interviewInvitations)
      .where(and(eq(interviewInvitations.messageId, input.messageId), eq(interviewInvitations.uid, input.uid))).for('update');
    if (!invite || invite.sequence !== input.sequence) return { ok: false, reason: 'stale' };
    const [mail] = await tx.select({ jobId: emails.jobId, state: emails.state, receivedAt: emails.receivedAt })
      .from(emails).where(eq(emails.id, input.messageId));
    if (!mail || mail.jobId !== jobId || (mail.state !== 'pending' && mail.state !== 'accepted')) {
      return { ok: false, reason: 'stale' };
    }
    const [current] = await tx.select({
      messageId: interviewInvitations.messageId,
      sequence: interviewInvitations.sequence,
      method: interviewInvitations.method,
      startsAt: interviewInvitations.startsAt,
      title: interviewInvitations.title,
      organizer: interviewInvitations.organizer,
      receivedAt: emails.receivedAt,
    }).from(interviewInvitations)
      .innerJoin(emails, eq(emails.id, interviewInvitations.messageId))
      .where(and(
        eq(emails.jobId, jobId),
        eq(interviewInvitations.uid, input.uid),
        inArray(emails.state, ['pending', 'accepted']),
      ))
      .orderBy(desc(interviewInvitations.sequence), desc(emails.receivedAt), sql`${interviewInvitations.messageId} collate "C" desc`)
      .limit(1);
    if (!current || current.messageId !== input.messageId || current.sequence !== input.sequence) {
      return { ok: false, reason: 'stale' };
    }
    const row: InvitationRow = {
      uid: input.uid, messageId: current.messageId, sequence: current.sequence, method: current.method,
      startsAt: current.startsAt, title: current.title, organizer: current.organizer, receivedAt: current.receivedAt,
    };
    const [decision] = await tx.select().from(interviewInvitationDecisions)
      .where(and(eq(interviewInvitationDecisions.jobId, jobId), eq(interviewInvitationDecisions.uid, input.uid)))
      .for('update');

    if (action === 'dismiss') {
      const dismissed = {
        dismissedMessageId: row.messageId,
        dismissedSequence: row.sequence,
        dismissedReceivedAt: row.receivedAt,
      };
      if (decision) {
        await tx.update(interviewInvitationDecisions).set(dismissed)
          .where(and(eq(interviewInvitationDecisions.jobId, jobId), eq(interviewInvitationDecisions.uid, row.uid)));
      } else {
        await tx.insert(interviewInvitationDecisions).values({ jobId, uid: row.uid, ...dismissed });
      }
      return { ok: true, action: 'dismissed' };
    }

    let activity: typeof jobActivities.$inferSelect | undefined;
    if (decision?.activityId) {
      [activity] = await tx.select().from(jobActivities)
        .where(and(eq(jobActivities.id, decision.activityId), eq(jobActivities.jobId, jobId))).for('update');
    }
    const applied = appliedKey(decision);
    const sameAsApplied = !!applied && applied.messageId === row.messageId && applied.sequence === row.sequence;
    const newerThanApplied = !applied || compareInvitations(row, applied) > 0;

    if (action === 'add') {
      if (row.method === 'CANCEL' || row.startsAt === null) return { ok: false, reason: 'stale' };
      if (row.startsAt.getTime() <= now.getTime()) return { ok: false, reason: 'past' };
      if (decisionApplies(row, decision)) return { ok: false, reason: 'stale' };
      if (sameAsApplied) {
        // Double click on the same accept changes nothing more, and a deleted interview stays deleted.
        if (activity) {
          await clearNoResponse(tx, jobId);
          return { ok: true, action: 'added' };
        }
        return { ok: false, reason: 'stale' };
      }
      if (decision?.appliedStart !== null && decision?.appliedStart !== undefined && activity && activity.time !== null) {
        // An existing interview changes through Update, never by adding a second one. One the owner turned
        // into a follow-up or deadline has no time and is no longer the interview, as in the view.
        return { ok: false, reason: 'stale' };
      }
      if (applied && !newerThanApplied) return { ok: false, reason: 'stale' };
      const target = dayTimeIn(row.startsAt, timeZone);
      let existing: typeof jobActivities.$inferSelect | undefined;
      [existing] = await tx.select().from(jobActivities)
        .where(and(
          eq(jobActivities.jobId, jobId),
          eq(jobActivities.kind, 'interview'),
          eq(jobActivities.day, target.day),
          eq(jobActivities.time, target.time),
        )).orderBy(asc(jobActivities.createdAt), asc(jobActivities.id)).limit(1).for('update');
      let activityId: string;
      let linkedOwnEntry = false;
      if (existing) {
        activityId = existing.id;
        // Only an interview no other invitation already links counts as the owner's own entry.
        const [linkedElsewhere] = await tx.select({ uid: interviewInvitationDecisions.uid })
          .from(interviewInvitationDecisions)
          .where(and(
            eq(interviewInvitationDecisions.jobId, jobId),
            eq(interviewInvitationDecisions.activityId, existing.id),
          )).limit(1);
        linkedOwnEntry = !linkedElsewhere;
      } else {
        const [created] = await tx.insert(jobActivities).values({
          jobId,
          kind: 'interview',
          day: target.day,
          time: target.time,
          notes: row.title.slice(0, 2_000),
          createdAt: now,
          updatedAt: now,
        }).returning({ id: jobActivities.id });
        activityId = created!.id;
      }
      const fields = {
        activityId,
        appliedStart: row.startsAt,
        appliedMessageId: row.messageId,
        appliedSequence: row.sequence,
        appliedReceivedAt: row.receivedAt,
        linkedOwnEntry,
      };
      if (decision) {
        await tx.update(interviewInvitationDecisions).set(fields)
          .where(and(eq(interviewInvitationDecisions.jobId, jobId), eq(interviewInvitationDecisions.uid, row.uid)));
      } else {
        await tx.insert(interviewInvitationDecisions).values({ jobId, uid: row.uid, ...fields });
      }
      await clearNoResponse(tx, jobId);
      return { ok: true, action: 'added' };
    }

    if (action === 'update') {
      if (row.method === 'CANCEL' || row.startsAt === null) return { ok: false, reason: 'stale' };
      if (row.startsAt.getTime() <= now.getTime()) return { ok: false, reason: 'past' };
      if (decisionApplies(row, decision)) return { ok: false, reason: 'stale' };
      if (!decision || !applied || !newerThanApplied || !activity || decision.appliedStart === null) {
        return { ok: false, reason: 'stale' };
      }
      const target = dayTimeIn(row.startsAt, timeZone);
      if (activity.day === target.day && activity.time === target.time) {
        // Never report success without moving the interview.
        return { ok: false, reason: 'stale' };
      }
      await tx.update(jobActivities).set({ day: target.day, time: target.time, updatedAt: now })
        .where(and(eq(jobActivities.id, activity.id), eq(jobActivities.jobId, jobId)));
      await tx.update(interviewInvitationDecisions).set({
        appliedStart: row.startsAt,
        appliedMessageId: row.messageId,
        appliedSequence: row.sequence,
        appliedReceivedAt: row.receivedAt,
      }).where(and(eq(interviewInvitationDecisions.jobId, jobId), eq(interviewInvitationDecisions.uid, row.uid)));
      return { ok: true, action: 'updated' };
    }

    if (action === 'remove') {
      if (row.method !== 'CANCEL') return { ok: false, reason: 'stale' };
      if (sameAsApplied) return { ok: true, action: 'removed' };
      if (decisionApplies(row, decision)) return { ok: false, reason: 'stale' };
      if (!decision || !activity) return { ok: false, reason: 'stale' };
      if (applied && !newerThanApplied) return { ok: false, reason: 'stale' };
      await tx.delete(jobActivities)
        .where(and(eq(jobActivities.id, activity.id), eq(jobActivities.jobId, jobId)));
      await tx.update(interviewInvitationDecisions).set({
        activityId: null,
        linkedOwnEntry: false,
        appliedMessageId: row.messageId,
        appliedSequence: row.sequence,
        appliedReceivedAt: row.receivedAt,
      }).where(and(eq(interviewInvitationDecisions.jobId, jobId), eq(interviewInvitationDecisions.uid, row.uid)));
      return { ok: true, action: 'removed' };
    }
    return { ok: false, reason: 'stale' };
  });
}
