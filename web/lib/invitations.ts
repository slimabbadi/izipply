import ICAL from 'ical.js';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { cleanLine } from '@shared/job-details';
import type { Db } from './db';
import { emails, gmailMessages, interviewInvitations, jobActivities, jobs } from './db/schema';
import type { InvitationMethod } from './db/schema';
import { timeZone } from './dates';
import { header, type GmailMessage, type GmailPart } from './gmail';
import { dayTimeIn, zonedMoment } from './zone';
import { buildInvitationView, type InvitationActivity, type InvitationView } from './invitation-view';
import { writeJobs } from './jobs';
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

/** Common Windows zone ids Outlook sends as TZID, mapped to the IANA zones Node knows. */
const WINDOWS_ZONES: Record<string, string> = {
  'w. europe standard time': 'Europe/Berlin',
  'central europe standard time': 'Europe/Budapest',
  'central european standard time': 'Europe/Warsaw',
  'romance standard time': 'Europe/Paris',
  'gmt standard time': 'Europe/London',
  'greenwich standard time': 'Atlantic/Reykjavik',
  'gtb standard time': 'Europe/Bucharest',
  'fle standard time': 'Europe/Kiev',
  'e. europe standard time': 'Europe/Chisinau',
  'eastern europe standard time': 'Europe/Minsk',
  'kaliningrad standard time': 'Europe/Kaliningrad',
  'russian standard time': 'Europe/Moscow',
  'belarus standard time': 'Europe/Minsk',
  'turkey standard time': 'Europe/Istanbul',
  'israel standard time': 'Asia/Jerusalem',
  'arab standard time': 'Asia/Riyadh',
  'egypt standard time': 'Africa/Cairo',
  'south africa standard time': 'Africa/Johannesburg',
  'morocco standard time': 'Africa/Casablanca',
  'west asia standard time': 'Asia/Tashkent',
  'india standard time': 'Asia/Kolkata',
  'sri lanka standard time': 'Asia/Colombo',
  'bangladesh standard time': 'Asia/Dhaka',
  'se asia standard time': 'Asia/Bangkok',
  'china standard time': 'Asia/Shanghai',
  'taipei standard time': 'Asia/Taipei',
  'tokyo standard time': 'Asia/Tokyo',
  'korea standard time': 'Asia/Seoul',
  'singapore standard time': 'Asia/Singapore',
  'w. australia standard time': 'Australia/Perth',
  'aus eastern standard time': 'Australia/Sydney',
  'aus central standard time': 'Australia/Darwin',
  'new zealand standard time': 'Pacific/Auckland',
  'hawaiian standard time': 'Pacific/Honolulu',
  'alaskan standard time': 'America/Anchorage',
  'pacific standard time': 'America/Los_Angeles',
  'us mountain standard time': 'America/Phoenix',
  'mountain standard time': 'America/Denver',
  'central standard time': 'America/Chicago',
  'central america standard time': 'America/Guatemala',
  'canada central standard time': 'America/Regina',
  'eastern standard time': 'America/New_York',
  'us eastern standard time': 'America/Indianapolis',
  'atlantic standard time': 'America/Halifax',
  'newfoundland standard time': 'America/St_Johns',
  'argentina standard time': 'America/Buenos_Aires',
  'e. south america standard time': 'America/Sao_Paulo',
  'sa pacific standard time': 'America/Bogota',
  'venezuela standard time': 'America/Caracas',
  'central standard time (mexico)': 'America/Mexico_City',
  'mountain standard time (mexico)': 'America/Chihuahua',
  'pacific standard time (mexico)': 'America/Tijuana',
  'eastern standard time (mexico)': 'America/Cancun',
  'cuba standard time': 'America/Havana',
  'haiti standard time': 'America/Port-au-Prince',
  'montevideo standard time': 'America/Montevideo',
  'paraguay standard time': 'America/Asuncion',
  'sa eastern standard time': 'America/Cayenne',
  'pacific sa standard time': 'America/Santiago',
  'azores standard time': 'Atlantic/Azores',
  'cape verde standard time': 'Atlantic/Cape_Verde',
  'utc': 'Etc/UTC',
  'coordinated universal time': 'Etc/UTC',
  'tzone://microsoft/utc': 'Etc/UTC',
  '(utc) coordinated universal time': 'Etc/UTC',
  '(utc+01:00) amsterdam, berlin, bern, rome, stockholm, vienna': 'Europe/Berlin',
  '(utc+01:00) brussels, copenhagen, madrid, paris': 'Europe/Paris',
  '(utc) greenwich mean time: dublin, edinburgh, lisbon, london': 'Europe/London',
  '(utc-05:00) eastern time (us & canada)': 'America/New_York',
  '(utc-08:00) pacific time (us & canada)': 'America/Los_Angeles',
};

const normalZoneName = (value: string) => value.replace(/\s+/g, ' ').trim().toLowerCase();

const ianaCache = new Map<string, boolean>();
function isValidIana(zone: string): boolean {
  const cached = ianaCache.get(zone);
  if (cached !== undefined) return cached;
  let valid = true;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(0);
  } catch {
    valid = false;
  }
  if (ianaCache.size < 200) ianaCache.set(zone, valid);
  return valid;
}

function resolveIana(tzid: string): string | null {
  const cleaned = stripUnprintable(tzid).trim().replace(/^"(.*)"$/, '$1').trim();
  if (!cleaned) return null;
  if (cleaned === 'UTC' || cleaned === 'GMT' || cleaned === 'Etc/UTC' || cleaned === 'Etc/GMT') return 'Etc/UTC';
  if (/^(?:tzone:\/\/microsoft\/custom|customized time zone)/i.test(cleaned)) return null;
  const mapped = WINDOWS_ZONES[normalZoneName(cleaned)];
  if (mapped) return mapped;
  return isValidIana(cleaned) ? cleaned : null;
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

function safeVtimezone(component: InstanceType<typeof ICAL.Component>, tzid: string): InstanceType<typeof ICAL.Timezone> | null {
  const observances = [
    ...component.getAllSubcomponents('standard'),
    ...component.getAllSubcomponents('daylight'),
  ];
  if (!observances.length) return null;
  for (const observance of observances) {
    if (!observance.hasProperty('dtstart') || !observance.hasProperty('tzoffsetto') || !observance.hasProperty('tzoffsetfrom')) return null;
    for (const rule of observance.getAllProperties('rrule')) {
      const parsed = rule.getFirstValue() as { freq?: unknown } | null;
      if (typeof parsed?.freq !== 'string' || parsed.freq.toUpperCase() !== 'YEARLY') return null;
    }
  }
  return new ICAL.Timezone({ component, tzid });
}

function wallAt(t: WallTime): InstanceType<typeof ICAL.Time> {
  return new ICAL.Time({
    year: t.year, month: t.month, day: t.day, hour: t.hour, minute: t.minute, second: t.second, isDate: false,
  }, ICAL.Timezone.localTimezone);
}

function wallFromUtc(at: Date): WallTime {
  return {
    year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate(),
    hour: at.getUTCHours(), minute: at.getUTCMinutes(), second: at.getUTCSeconds(),
  };
}

function vtimezoneInstant(t: WallTime, tz: InstanceType<typeof ICAL.Timezone>): Date | null {
  const offset = tz.utcOffset(wallAt(t));
  if (!Number.isFinite(offset)) return null;
  const wallMs = utcInstant(t);
  if (!wallMs) return null;
  // ical.js maps a wall time inside a spring-forward gap to the new offset, which would silently
  // move it earlier. Detect that gap by looking the jump's width back from the wall time.
  const threeHoursBefore = new Date(wallMs.getTime() - 3 * 3_600_000);
  const earlierOffset = tz.utcOffset(wallAt(wallFromUtc(threeHoursBefore)));
  if (offset > earlierOffset) {
    const probe = new Date(wallMs.getTime() - (offset - earlierOffset) * 1000);
    if (tz.utcOffset(wallAt(wallFromUtc(probe))) < offset) return null;
  }
  const instant = new Date(wallMs.getTime() - offset * 1000);
  return Number.isFinite(instant.getTime()) ? instant : null;
}

function wallFromIcal(time: InstanceType<typeof ICAL.Time>): WallTime {
  return {
    year: Number(time.year), month: Number(time.month), day: Number(time.day),
    hour: Number(time.hour), minute: Number(time.minute), second: Number(time.second),
  };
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

function valueText(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object' && 'val' in value) {
    const inner = (value as { val?: unknown }).val;
    return typeof inner === 'string' ? inner : '';
  }
  return '';
}

/**
 * Reads the interview invitations in one iCalendar payload. Only timed, non-recurring events with a
 * resolvable zone become offers; all-day, recurring, malformed or unresolvable ones are ignored.
 * Returns [] on any parse problem: an untrusted invitation can never break the caller.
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
    const calendar = new ICAL.Component(jcal as never);
    const rawMethod = valueText(calendar.getFirstPropertyValue('method')).trim().toUpperCase();
    let baseMethod: InvitationMethod;
    if (rawMethod === '' || rawMethod === 'REQUEST') baseMethod = 'REQUEST';
    else if (rawMethod === 'CANCEL') baseMethod = 'CANCEL';
    else if (rawMethod === 'PUBLISH') baseMethod = 'PUBLISH';
    else return [];

    const vtimezones = calendar.getAllSubcomponents('vtimezone');
    if (vtimezones.length > MAX_VTIMEZONES) return [];
    const events = calendar.getAllSubcomponents('vevent');
    if (!events.length || events.length > MAX_EVENTS) return [];

    const ownerZone = options.ownerZone ?? timeZone;
    const sender = cleanLine(options.sender ?? '', INVITATION_ORGANIZER_MAX);
    const seen = new Set<string>();
    const out: ParsedInvitation[] = [];

    for (const event of events) {
      if (event.hasProperty('rrule') || event.hasProperty('rdate') || event.hasProperty('recurrence-id')) continue;
      const rawConfigMethod = baseMethod;
      const status = valueText(event.getFirstPropertyValue('status')).trim().toUpperCase();
      const cancelled = rawConfigMethod === 'CANCEL' || status === 'CANCELLED';
      const method: InvitationMethod = cancelled ? 'CANCEL' : rawConfigMethod;

      const uidValue = event.getFirstPropertyValue('uid');
      if (typeof uidValue !== 'string') continue;
      const uid = stripUnprintable(uidValue).trim().slice(0, INVITATION_UID_MAX);
      if (!uid || seen.has(uid)) continue;

      let sequence = 0;
      if (event.hasProperty('sequence')) {
        const sequenceValue = event.getFirstPropertyValue('sequence');
        const numeric = typeof sequenceValue === 'number' ? sequenceValue
          : typeof sequenceValue === 'string' && /^\d+$/.test(sequenceValue.trim()) ? Number(sequenceValue.trim()) : NaN;
        if (!Number.isInteger(numeric) || numeric < 0 || numeric > MAX_SEQUENCE) continue;
        sequence = numeric;
      }

      let startsAt: Date | null = null;
      const dtstart = event.getFirstProperty('dtstart');
      if (!dtstart) {
        if (!cancelled) continue;
      } else {
        const dateValue = dtstart.getFirstValue();
        const explicitDate = valueText(dtstart.getParameter('value')).trim().toUpperCase() === 'DATE';
        if (!(dateValue instanceof ICAL.Time) || dateValue.isDate || explicitDate) continue;
        const wall = wallFromIcal(dateValue);
        if (!validWall(wall)) continue;
        const tzidRaw = dtstart.getParameter('tzid');
        const tzid = typeof tzidRaw === 'string' ? stripUnprintable(tzidRaw).trim().replace(/^"(.*)"$/, '$1').slice(0, 200) : '';
        if (tzid) {
          const vtimezone = vtimezones.find((zone) => {
            const id = valueText(zone.getFirstPropertyValue('tzid')).trim();
            return id === tzid;
          }) ?? vtimezones.find((zone) => valueText(zone.getFirstPropertyValue('tzid')).trim().toLowerCase() === tzid.toLowerCase());
          const timezone = vtimezone ? safeVtimezone(vtimezone, tzid) : null;
          if (timezone) {
            startsAt = vtimezoneInstant(wall, timezone);
            if (!startsAt) continue;
          } else {
            const iana = resolveIana(tzid);
            if (!iana) continue;
            startsAt = ianaInstant(wall, iana);
            if (!startsAt) continue;
          }
        } else if (dateValue.zone === ICAL.Timezone.utcTimezone) {
          // UTC instant.
          startsAt = utcInstant(wall);
          if (!startsAt) continue;
        } else {
          // Floating time: the wall clock is the organizer's intended local time. Read it in the
          // owner's own zone, which is where the schedule stores wall-clock times.
          startsAt = ianaInstant(wall, ownerZone);
          if (!startsAt) continue;
        }
      }

      const summary = valueText(event.getFirstPropertyValue('summary'));
      const title = cleanLine(summary, INVITATION_TITLE_MAX);
      const organizerProperty = event.getFirstProperty('organizer');
      const organizerName = cleanLine(valueText(organizerProperty?.getParameter('cn')), INVITATION_ORGANIZER_MAX);
      const organizerValue = cleanLine(valueText(organizerProperty?.getFirstValue()).replace(/^mailto:/i, ''), INVITATION_ORGANIZER_MAX);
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

function isNewer(
  invitation: ParsedInvitation,
  existing: typeof interviewInvitations.$inferSelect,
  existingReceivedAt: Date | null,
  incomingReceivedAt: Date,
  incomingMessageId: string,
): boolean {
  if (invitation.sequence !== existing.sequence) return invitation.sequence > existing.sequence;
  const incoming = incomingReceivedAt.getTime();
  const current = existingReceivedAt?.getTime() ?? 0;
  if (incoming !== current) return incoming > current;
  return incomingMessageId > existing.messageId;
}

/**
 * Stores parsed invitations for one downloaded message. The newest message for a UID wins by
 * SEQUENCE, then arrival time. A newer invitation after the owner deleted the added interview
 * starts a fresh offer; an older one never overwrites a newer one or a decision the owner made.
 */
export async function saveInvitations(
  db: Db,
  messageId: string,
  invitations: readonly ParsedInvitation[],
  receivedAt: Date,
  now = new Date(),
): Promise<void> {
  for (const invitation of invitations) {
    // A new time already past can never be offered; cancellations still withdraw an existing offer.
    if (invitation.method !== 'CANCEL' && (invitation.startsAt === null || invitation.startsAt.getTime() <= now.getTime())) continue;
    const [existing] = await db.select().from(interviewInvitations)
      .where(eq(interviewInvitations.uid, invitation.uid)).for('update');
    if (existing) {
      const [current] = await db.select({ receivedAt: gmailMessages.receivedAt }).from(gmailMessages)
        .where(eq(gmailMessages.id, existing.messageId));
      if (!isNewer(invitation, existing, current?.receivedAt ?? null, receivedAt, messageId)) continue;
      let activityAlive = false;
      if (existing.activityId) {
        activityAlive = (await db.select({ id: jobActivities.id }).from(jobActivities)
          .where(eq(jobActivities.id, existing.activityId))).length > 0;
      }
      const keepActivity = existing.appliedStart !== null && activityAlive;
      const fields = {
        messageId,
        sequence: invitation.sequence,
        method: invitation.method,
        startsAt: invitation.startsAt ?? (keepActivity ? existing.startsAt : null),
        title: invitation.title || existing.title,
        organizer: invitation.organizer || existing.organizer,
        state: keepActivity ? 'offered' as const : invitation.method === 'CANCEL' ? 'cancelled' as const : 'offered' as const,
        activityId: keepActivity ? existing.activityId : null,
        appliedStart: keepActivity ? existing.appliedStart : null,
      };
      await db.update(interviewInvitations).set(fields).where(eq(interviewInvitations.uid, invitation.uid));
    } else {
      await db.insert(interviewInvitations).values({
        uid: invitation.uid,
        messageId,
        sequence: invitation.sequence,
        method: invitation.method,
        startsAt: invitation.startsAt,
        title: invitation.title,
        organizer: invitation.organizer,
        state: invitation.method === 'CANCEL' ? 'cancelled' : 'offered',
        activityId: null,
        appliedStart: null,
      });
    }
  }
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
  const rows = await db.select({
    uid: interviewInvitations.uid,
    messageId: interviewInvitations.messageId,
    sequence: interviewInvitations.sequence,
    method: interviewInvitations.method,
    startsAt: interviewInvitations.startsAt,
    title: interviewInvitations.title,
    organizer: interviewInvitations.organizer,
    state: interviewInvitations.state,
    activityId: interviewInvitations.activityId,
    appliedStart: interviewInvitations.appliedStart,
    linkedId: jobActivities.id,
    linkedDay: jobActivities.day,
    linkedTime: jobActivities.time,
    linkedJobId: jobActivities.jobId,
  }).from(interviewInvitations)
    .innerJoin(emails, eq(emails.id, interviewInvitations.messageId))
    .innerJoin(jobs, eq(jobs.id, emails.jobId))
    .leftJoin(jobActivities, and(
      eq(jobActivities.id, interviewInvitations.activityId),
      eq(jobActivities.jobId, emails.jobId),
    ))
    .where(and(
      inArray(interviewInvitations.messageId, ids),
      inArray(emails.state, ['pending', 'accepted']),
      isNull(jobs.deletedAt),
      isNull(jobs.purgedAt),
    ));
  for (const row of rows) {
    const activity: InvitationActivity | null = row.linkedId && row.linkedDay && row.linkedTime && row.linkedJobId
      ? { id: row.linkedId, day: row.linkedDay, time: row.linkedTime, jobId: row.linkedJobId }
      : null;
    const view = buildInvitationView(row, activity, now, timeZone);
    if (!view) continue;
    const list = byMessage.get(row.messageId);
    if (list) list.push(view);
    else byMessage.set(row.messageId, [view]);
  }
  for (const list of byMessage.values()) list.sort((a, b) => (a.day + a.time + a.uid).localeCompare(b.day + b.time + b.uid));
  return byMessage;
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

/**
 * Applies the owner's click to one invitation in one writeJobs transaction: checks the job is
 * live, the offer is still the current one, and never creates a second interview for a double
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
    // Lock order: job first, then the invitation, then its schedule item.
    const [job] = await tx.select({ id: jobs.id }).from(jobs)
      .where(and(eq(jobs.id, linked.jobId), isNull(jobs.deletedAt), isNull(jobs.purgedAt))).for('share');
    if (!job) return { ok: false, reason: 'gone' };
    const jobId = job.id;
    const [invite] = await tx.select().from(interviewInvitations)
      .where(eq(interviewInvitations.uid, input.uid)).for('update');
    if (!invite || invite.messageId !== input.messageId || invite.sequence !== input.sequence) {
      return { ok: false, reason: 'stale' };
    }
    const [mail] = await tx.select({ jobId: emails.jobId, state: emails.state }).from(emails)
      .where(eq(emails.id, input.messageId));
    if (!mail || mail.jobId !== jobId || (mail.state !== 'pending' && mail.state !== 'accepted')) {
      return { ok: false, reason: 'stale' };
    }

    if (action === 'dismiss') {
      if (invite.state !== 'dismissed') {
        await tx.update(interviewInvitations).set({ state: 'dismissed' })
          .where(eq(interviewInvitations.uid, invite.uid));
      }
      return { ok: true, action: 'dismissed' };
    }

    let activity: typeof jobActivities.$inferSelect | undefined;
    if (invite.activityId) {
      [activity] = await tx.select().from(jobActivities)
        .where(and(eq(jobActivities.id, invite.activityId), eq(jobActivities.jobId, jobId))).for('update');
    }

    if (action === 'add') {
      if (invite.method === 'CANCEL' || invite.state === 'dismissed' || invite.startsAt === null) {
        return { ok: false, reason: 'stale' };
      }
      if (invite.startsAt.getTime() <= now.getTime()) return { ok: false, reason: 'past' };
      if (invite.appliedStart !== null) {
        if (activity && invite.startsAt.getTime() === invite.appliedStart.getTime()) return { ok: true, action: 'added' };
        return { ok: false, reason: 'stale' };
      }
      if (invite.state !== 'offered') return { ok: false, reason: 'stale' };
      const target = dayTimeIn(invite.startsAt, timeZone);
      let existing: typeof jobActivities.$inferSelect | undefined;
      [existing] = await tx.select().from(jobActivities)
        .where(and(
          eq(jobActivities.jobId, jobId),
          eq(jobActivities.kind, 'interview'),
          eq(jobActivities.day, target.day),
          eq(jobActivities.time, target.time),
        )).orderBy(asc(jobActivities.createdAt), asc(jobActivities.id)).limit(1).for('update');
      let activityId: string;
      if (existing) {
        activityId = existing.id;
      } else {
        const [created] = await tx.insert(jobActivities).values({
          jobId,
          kind: 'interview',
          day: target.day,
          time: target.time,
          notes: invite.title.slice(0, 2_000),
          createdAt: now,
          updatedAt: now,
        }).returning({ id: jobActivities.id });
        activityId = created!.id;
      }
      await tx.update(interviewInvitations).set({
        state: 'added', activityId, appliedStart: invite.startsAt,
      }).where(eq(interviewInvitations.uid, invite.uid));
      return { ok: true, action: 'added' };
    }

    if (action === 'update') {
      if (invite.method === 'CANCEL' || invite.state === 'dismissed' || invite.startsAt === null) {
        return { ok: false, reason: 'stale' };
      }
      if (invite.startsAt.getTime() <= now.getTime()) return { ok: false, reason: 'past' };
      if (invite.appliedStart === null || !activity) return { ok: false, reason: 'stale' };
      if (invite.startsAt.getTime() !== invite.appliedStart.getTime()) {
        const target = dayTimeIn(invite.startsAt, timeZone);
        await tx.update(jobActivities).set({ day: target.day, time: target.time, updatedAt: now })
          .where(and(eq(jobActivities.id, activity.id), eq(jobActivities.jobId, jobId)));
      }
      await tx.update(interviewInvitations).set({
        state: 'added', activityId: activity.id, appliedStart: invite.startsAt,
      }).where(eq(interviewInvitations.uid, invite.uid));
      return { ok: true, action: 'updated' };
    }

    if (action === 'remove') {
      if (invite.method !== 'CANCEL') return { ok: false, reason: 'stale' };
      if (activity) {
        await tx.delete(jobActivities)
          .where(and(eq(jobActivities.id, activity.id), eq(jobActivities.jobId, jobId)));
      }
      // Keep appliedStart non-null so this cancellation is not offered again as a new invitation.
      await tx.update(interviewInvitations).set({ state: 'cancelled', activityId: null })
        .where(eq(interviewInvitations.uid, invite.uid));
      return { ok: true, action: 'removed' };
    }
    return { ok: false, reason: 'stale' };
  });
}
