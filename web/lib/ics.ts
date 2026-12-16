/**
 * One interview as an `.ics` file, written in the browser so the schedule never leaves the web app.
 * RFC 5545 needs CRLF line breaks, escaped text and lines of at most 75 octets; timed events are
 * written as UTC instants, so the file means the same event in every calendar app.
 */
import { addDays } from './zone';
import { stripUnprintable } from './unprintable';

/** YYYYMMDDTHHMMSSZ: the form RFC 5545 wants for a moment in UTC. */
export function icsDateTime(at: Date): string {
  return at.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** YYYYMMDD: the form an all-day event's DTSTART and DTEND use. */
export function icsDate(day: string): string {
  return day.replace(/-/g, '');
}

const SEQUENCE_EPOCH = Date.UTC(2026, 0, 1);
const SEQUENCE_MAX = 2_147_483_647;

/**
 * RFC 5545's revision: the schedule row's last change, as whole seconds since 2026. It comes from
 * the row, so a download from a fresh page after a reschedule carries a higher number and calendars
 * replace the event. It stays a signed 32-bit integer until 2094. Only the schedule is versioned:
 * what the owner overrides in the export form belongs to that download and does not raise it.
 */
export function eventSequence(updatedAt: number): number {
  return Math.min(SEQUENCE_MAX, Math.max(0, Math.floor((updatedAt - SEQUENCE_EPOCH) / 1000)));
}

/**
 * Backslashes, semicolons, commas and line breaks are the characters the format reserves. Control
 * characters would render as nothing or break a calendar's parser, so they are removed; a tab is
 * legal in TEXT and is kept.
 */
export function escapeText(text: string): string {
  return stripUnprintable(text)
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n?/g, '\n')
    .replace(/\n/g, '\\n');
}

const encoder = new TextEncoder();

/**
 * Splits a line at 75 octets, counting UTF-8 bytes so a German character is never cut in half. A
 * continuation line begins with one space, so it carries 74 octets of content.
 */
export function foldLine(line: string): string {
  const pieces: string[] = [];
  let piece = '';
  let bytes = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    const room = pieces.length ? 74 : 75;
    if (bytes + size > room) {
      pieces.push(piece);
      piece = character;
      bytes = size;
    } else {
      piece += character;
      bytes += size;
    }
  }
  pieces.push(piece);
  return pieces.join('\r\n ');
}

/** When the event happens: an instant pair, or a whole calendar day. */
export type IcsTiming =
  | { kind: 'timed'; start: Date; end: Date }
  | { kind: 'all-day'; day: string };

/** RFC 5545 STATUS values an event can carry. */
export type IcsStatus = 'TENTATIVE' | 'CONFIRMED' | 'CANCELLED';

export interface IcsEvent {
  /** Stable for this interview, so importing the same file twice updates rather than duplicates. */
  uid: string;
  title: string;
  timing: IcsTiming;
  location?: string;
  description?: string;
  /** When the file was made, as DTSTAMP. */
  stamp: Date;
  /** The schedule row's revision, from `eventSequence`. */
  sequence?: number;
  /** When the event itself last changed, as LAST-MODIFIED. */
  lastModified?: Date;
  /** Whether the event is confirmed, tentative or cancelled. */
  status?: IcsStatus;
}

/** One complete VEVENT, with every value folded and escaped. */
function eventLines(event: IcsEvent): string[] {
  const line = (name: string, value: string) => foldLine(`${name}:${value}`);
  const timing = event.timing.kind === 'all-day'
    ? [
        `DTSTART;VALUE=DATE:${icsDate(event.timing.day)}`,
        // DTEND is exclusive, so a one-day event ends the next day.
        `DTEND;VALUE=DATE:${icsDate(addDays(event.timing.day, 1))}`,
      ]
    : [
        line('DTSTART', icsDateTime(event.timing.start)),
        line('DTEND', icsDateTime(event.timing.end)),
      ];
  return [
    'BEGIN:VEVENT',
    line('UID', escapeText(event.uid)),
    line('DTSTAMP', icsDateTime(event.stamp)),
    line('SEQUENCE', String(event.sequence ?? 0)),
    ...(event.lastModified ? [line('LAST-MODIFIED', icsDateTime(event.lastModified))] : []),
    ...(event.status ? [line('STATUS', event.status)] : []),
    ...timing,
    line('SUMMARY', escapeText(event.title)),
    ...(event.location?.trim() ? [line('LOCATION', escapeText(event.location))] : []),
    ...(event.description?.trim() ? [line('DESCRIPTION', escapeText(event.description))] : []),
    'END:VEVENT',
  ];
}

/** A complete calendar holding one event. Empty optional fields are left out, not sent blank. */
export function buildEventIcs(event: IcsEvent): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//izipply//izipply//EN',
    'CALSCALE:GREGORIAN',
    ...eventLines(event),
    'END:VCALENDAR',
  ].join('\r\n') + '\r\n';
}

/** A calendar holding any number of events, used for the private subscription feed. */
export function buildCalendarIcs(events: readonly IcsEvent[], name = 'izipply'): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//izipply//izipply//EN',
    'CALSCALE:GREGORIAN',
    ...(name.trim() ? [foldLine(`X-WR-CALNAME:${escapeText(name)}`)] : []),
    ...events.flatMap(eventLines),
    'END:VCALENDAR',
  ].join('\r\n') + '\r\n';
}

/** A file name that survives every file system: company and role are not in it at all. */
export function icsFileName(day: string): string {
  return `jobfill-interview-${day}.ics`;
}
