import { describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { testDatabase } from './fixtures/database';
import * as schema from '@/lib/db/schema';
import { addJob, deleteJob, getJob } from '@/lib/jobs';
import { addActivity, deleteActivity, listJobActivities, updateActivity } from '@/lib/activities';
import { acceptEmail, rematchCached } from '@/lib/emails';
import { forgetAccount, saveAccount } from '@/lib/gmail-account';
import { syncGmail, type GmailClient } from '@/lib/gmail-sync';
import { gmailMessage, readGmail } from '@/lib/gmail';
import { parseInvitations, extractInvitations, saveInvitations, invitationViewsForMessages, respondToInvitation, MAX_ICS_BYTES, MAX_ICS_LINES, MAX_MIME_PARTS, MAX_EVENTS } from '@/lib/invitations';
import { calendarItems } from '@/lib/calendar';
import { exportJobs, exportJson } from '@/lib/export';
import { pullChanges } from '@/lib/sync-jobs';
import { purgeJobs } from '@/lib/purge-jobs';
import { restoreJobs } from '@/lib/bulk';
import { timeZone } from '@/lib/dates';
import type { Judge } from '@/lib/judge';
import type { InvitationView } from '@/lib/invitation-view';

const queries: string[] = [];
const db = testDatabase(queries);

const NOW = new Date('2026-12-01T10:00:00Z');
const RECEIVED = new Date('2026-12-01T09:00:00Z');
const BERLIN_WINTER_1430 = '2026-12-15T13:30:00.000Z';

/** A realistic Google Calendar invitation, with a VTIMEZONE, folded line, escapes and a made-up person. */
const googleIcs = [
  'BEGIN:VCALENDAR',
  'PRODID:-//Google Inc//Google Calendar 70.9054//EN',
  'VERSION:2.0',
  'CALSCALE:GREGORIAN',
  'METHOD:REQUEST',
  'BEGIN:VTIMEZONE',
  'TZID:Europe/Berlin',
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'TZNAME:CEST',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'TZNAME:CET',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'DTSTART;TZID=Europe/Berlin:20261215T143000',
  'DTEND;TZID=Europe/Berlin:20261215T153000',
  'DTSTAMP:20261201T090000Z',
  'ORGANIZER;CN=Anna Weber:mailto:anna.weber@example.test',
  'UID:google-interview-1@example.test',
  'SEQUENCE:0',
  'STATUS:CONFIRMED',
  'SUMMARY:Interview\\, panel\\; Senior Engi',
  ' neer\\nAcme',
  'DESCRIPTION:Join https://meet.example.test/secret-room\\nBring notes',
  'LOCATION:Office Room 4',
  'ATTENDEE;CN=Made-up Person:mailto:person@example.test',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n') + '\r\n';

/** Outlook as Google's MIME sender shapes it: quoted Windows TZID, CRLF folding and escaped text. */
const outlookIcs = [
  'BEGIN:VCALENDAR',
  'PRODID:-//Microsoft Corporation//Outlook 16.0 MIMEDIR//EN',
  'VERSION:2.0',
  'METHOD:REQUEST',
  'BEGIN:VTIMEZONE',
  'TZID:W. Europe Standard Time',
  'BEGIN:STANDARD',
  'DTSTART:16011028T030000',
  'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'END:STANDARD',
  'BEGIN:DAYLIGHT',
  'DTSTART:16010325T020000',
  'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=3',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'END:DAYLIGHT',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'DTSTART;TZID="W. Europe Standard Time":20261216T100000',
  'DTEND;TZID="W. Europe Standard Time":20261216T110000',
  'UID:outlook-interview-1@example.test',
  'SEQUENCE:1',
  'ORGANIZER;CN="Büro Recruiting":mailto:recruiting@example.test',
  'SUMMARY:Interview mit Acme\\, Team\\; Senior',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');

/** Calendly's UTC event, with a made-up host. */
const calendlyIcs = [
  'BEGIN:VCALENDAR',
  'PRODID:-//Calendly//EN',
  'VERSION:2.0',
  'METHOD:REQUEST',
  'BEGIN:VEVENT',
  'UID:calendly-interview-1@example.test',
  'SEQUENCE:0',
  'DTSTART:20261217T160000Z',
  'DTEND:20261217T163000Z',
  'SUMMARY:Interview with Acme',
  'ORGANIZER;CN=Sam Host:mailto:sam.host@example.test',
  'URL:https://calendly.example.test/event',
  'END:VEVENT',
  'END:VCALENDAR',
  '',
].join('\r\n');

const plainEvent = (over: Record<string, string> = {}) => [
  'BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:REQUEST', 'BEGIN:VEVENT',
  'UID:plain-1@example.test', 'SEQUENCE:0', ...('SUMMARY' in over ? [] : ['SUMMARY:Interview']),
  ...Object.entries(over).map(([key, value]) => `${key}:${value}`),
  'END:VEVENT', 'END:VCALENDAR', '',
].join('\r\n');

const b64 = (text: string) => Buffer.from(text).toString('base64url');

function mime(calendar: string, options: { inline?: boolean; attachmentId?: string; size?: number; from?: string } = {}) {
  const from = options.from ?? 'Anna Weber <anna.weber@example.test>';
  const plain = { mimeType: 'text/plain', headers: [{ name: 'Content-Type', value: 'text/plain; charset=utf-8' }], body: { data: b64('Please join the interview.') } };
  const part = options.inline
    ? { mimeType: 'text/calendar', headers: [{ name: 'Content-Type', value: 'text/calendar; charset=utf-8; method=REQUEST' }], body: { data: b64(calendar) } }
    : {
        mimeType: 'text/calendar',
        filename: 'invite.ics',
        headers: [{ name: 'Content-Type', value: 'text/calendar; charset=utf-8; method=REQUEST' }],
        body: { attachmentId: options.attachmentId ?? 'att-1', size: options.size ?? Buffer.byteLength(calendar) },
      };
  return gmailMessage.parse({
    id: 'mime-1',
    internalDate: String(RECEIVED.getTime()),
    payload: {
      mimeType: 'multipart/mixed',
      headers: [{ name: 'From', value: from }, { name: 'Subject', value: 'Interview invitation' }],
      parts: [plain, part],
    },
  });
}

const blank = { company: '', title: '', location: '', url: '', notes: '', appliedAt: null };
const addJobFor = async (company = 'Acme', title = 'Engineer') => (await addJob(db, { ...blank, company, title }, 'applied')).id;

async function seedMessage(id = 'm1', over: Partial<typeof schema.gmailMessages.$inferInsert> = {}) {
  await db.insert(schema.gmailMessages).values({
    id, from: 'Anna Weber <anna.weber@example.test>', subject: 'Interview invitation',
    text: 'Please join the interview.', receivedAt: RECEIVED, fetchedAt: RECEIVED, ...over,
  });
}

async function seedMail(id: string, jobId: string | null, over: Partial<typeof schema.emails.$inferInsert> = {}) {
  await db.insert(schema.emails).values({
    id, from: 'Anna Weber <anna.weber@example.test>', subject: 'Interview invitation', excerpt: 'Please join the interview.',
    receivedAt: RECEIVED, kind: 'interview', phrase: '', state: jobId ? 'pending' : 'found', jobId, ...over,
  });
}

async function storeInvite(messageId: string, text: string, options: { receivedAt?: Date; now?: Date; sender?: string } = {}) {
  const parsed = parseInvitations(text, { ownerZone: timeZone, sender: options.sender ?? 'Anna Weber <anna.weber@example.test>' });
  await saveInvitations(db, messageId, parsed, options.receivedAt ?? RECEIVED, options.now ?? NOW);
  return parsed;
}

async function viewFor(messageId: string): Promise<InvitationView | undefined> {
  return (await invitationViewsForMessages(db, [messageId], NOW)).get(messageId)?.[0];
}

const refFor = (view: InvitationView) => ({ uid: view.uid, messageId: view.messageId, sequence: view.sequence });

describe('reading interview invitations', () => {
  it('reads a Google invitation with a VTIMEZONE, escapes, folded text and no description or attendees kept', () => {
    const [got] = parseInvitations(googleIcs, { ownerZone: timeZone, sender: 'Fallback <fallback@example.test>' });
    expect(got).toEqual({
      uid: 'google-interview-1@example.test',
      sequence: 0,
      method: 'REQUEST',
      startsAt: new Date(BERLIN_WINTER_1430),
      title: 'Interview, panel; Senior Engineer Acme',
      organizer: 'Anna Weber',
    });
    expect(JSON.stringify(got)).not.toMatch(/secret-room|Office Room|person@example/);
  });

  it('reads Outlook’s quoted Windows zone and escaped summary, and a Calendly UTC event', () => {
    const [outlook] = parseInvitations(outlookIcs, { ownerZone: timeZone });
    expect(outlook).toMatchObject({
      uid: 'outlook-interview-1@example.test', sequence: 1, method: 'REQUEST',
      startsAt: new Date('2026-12-16T09:00:00.000Z'), title: 'Interview mit Acme, Team; Senior', organizer: 'Büro Recruiting',
    });
    const [calendly] = parseInvitations(calendlyIcs, { ownerZone: timeZone });
    expect(calendly).toMatchObject({
      uid: 'calendly-interview-1@example.test', sequence: 0, method: 'REQUEST',
      startsAt: new Date('2026-12-17T16:00:00.000Z'), title: 'Interview with Acme', organizer: 'Sam Host',
    });
  });

  it('resolves plain IANA zones, common Windows names without VTIMEZONE, floating time and falls back to the sender', () => {
    const iana = plainEvent({ 'DTSTART;TZID=Europe/Berlin': '20260715T143000' });
    expect(parseInvitations(iana, { ownerZone: timeZone })[0]!.startsAt).toEqual(new Date('2026-07-15T12:30:00.000Z'));

    const windows = plainEvent({ 'DTSTART;TZID=Eastern Standard Time': '20261218T090000' });
    expect(parseInvitations(windows, { ownerZone: timeZone })[0]!.startsAt).toEqual(new Date('2026-12-18T14:00:00.000Z'));

    const floating = plainEvent({ DTSTART: '20261219T090000' });
    expect(parseInvitations(floating, { ownerZone: 'Europe/Berlin' })[0]!.startsAt).toEqual(new Date('2026-12-19T08:00:00.000Z'));
    expect(parseInvitations(floating, { ownerZone: 'America/New_York' })[0]!.startsAt).toEqual(new Date('2026-12-19T14:00:00.000Z'));
    expect(parseInvitations(floating, { ownerZone: timeZone, sender: '  Recruiter\u0007 <r@example.test>  ' })[0]!.organizer)
      .toBe('Recruiter <r@example.test>');
  });

  it('handles DST edges in a VTIMEZONE and refuses a zone or a skipped hour it cannot resolve', () => {
    const at = (value: string) => parseInvitations(googleIcs.replace('20261215T143000', value), { ownerZone: timeZone })[0]?.startsAt;
    expect(at('20261024T143000')).toEqual(new Date('2026-10-24T12:30:00.000Z'));
    expect(at('20261026T143000')).toEqual(new Date('2026-10-26T13:30:00.000Z'));
    // Berlin jumps from 02:00 to 03:00 on 29 March 2026, so 02:30 does not exist there.
    expect(at('20260329T023000')).toBeUndefined();
    expect(at('20260329T033000')).toEqual(new Date('2026-03-29T01:30:00.000Z'));
    expect(parseInvitations(plainEvent({ 'DTSTART;TZID=Not/AZone': '20261215T143000' }), { ownerZone: timeZone })).toEqual([]);
  });

  it('makes no offer for all-day, recurring or recurrence-override events, or a cancellation without a start', () => {
    expect(parseInvitations(plainEvent({ 'DTSTART;VALUE=DATE': '20261215' }), { ownerZone: timeZone })).toEqual([]);
    expect(parseInvitations(plainEvent({ DTSTART: '20261215T143000Z', RRULE: 'FREQ=WEEKLY;COUNT=3' }), { ownerZone: timeZone })).toEqual([]);
    expect(parseInvitations(plainEvent({ DTSTART: '20261215T143000Z', 'RECURRENCE-ID': '20261215T143000Z' }), { ownerZone: timeZone })).toEqual([]);
    const cancel = parseInvitations([
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:CANCEL', 'BEGIN:VEVENT',
      'UID:plain-1@example.test', 'SEQUENCE:2', 'SUMMARY:Cancelled', 'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n'), { ownerZone: timeZone });
    expect(cancel).toEqual([{
      uid: 'plain-1@example.test', sequence: 2, method: 'CANCEL', startsAt: null, title: 'Cancelled', organizer: '',
    }]);
  });

  it('ignores malformed, oversized, over-long and hostile calendars without looping', () => {
    expect(parseInvitations('not a calendar', { ownerZone: timeZone })).toEqual([]);
    expect(parseInvitations('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR', { ownerZone: timeZone })).toEqual([]);
    expect(parseInvitations(plainEvent({ SEQUENCE: '-1' }), { ownerZone: timeZone })).toEqual([]);
    expect(parseInvitations(plainEvent({ SEQUENCE: '99999999999' }), { ownerZone: timeZone })).toEqual([]);
    expect(parseInvitations('BEGIN:VCALENDAR\r\n' + 'x'.repeat(MAX_ICS_BYTES + 1), { ownerZone: timeZone })).toEqual([]);
    expect(parseInvitations(plainEvent().replace('UID:plain-1@example.test\r\n', ''), { ownerZone: timeZone })).toEqual([]);

    const manyEvents = Array.from({ length: MAX_EVENTS + 1 }, (_, i) => [
      'BEGIN:VEVENT', `UID:many-${i}`, 'DTSTART:20261215T143000Z', 'END:VEVENT',
    ].join('\r\n'));
    const crowded = ['BEGIN:VCALENDAR', 'VERSION:2.0', ...manyEvents, 'END:VCALENDAR', ''].join('\r\n');
    expect(parseInvitations(crowded, { ownerZone: timeZone })).toEqual([]);

    const long = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:long', 'DTSTART:20261215T143000Z', 'END:VEVENT',
      ...Array.from({ length: MAX_ICS_LINES }, (_, i) => `X-NOTE-${i}:1`), 'END:VCALENDAR', ''].join('\r\n');
    expect(parseInvitations(long, { ownerZone: timeZone })).toEqual([]);

    const hostileZone = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VTIMEZONE', 'TZID:Custom/Hostile',
      'BEGIN:STANDARD', 'DTSTART:19700101T000000', 'RRULE:FREQ=SECONDLY;COUNT=999999999',
      'TZOFFSETFROM:+0000', 'TZOFFSETTO:+0100', 'END:STANDARD', 'END:VTIMEZONE',
      'BEGIN:VEVENT', 'UID:hostile', 'DTSTART;TZID=Custom/Hostile:20261215T143000', 'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n');
    const started = Date.now();
    expect(parseInvitations(hostileZone, { ownerZone: timeZone })).toEqual([]);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('cleans unprintable text and bounds stored title and organizer', () => {
    const long = 'A'.repeat(400);
    const ics = plainEvent({
      DTSTART: '20261215T143000Z',
      SUMMARY: `${long}\u0007\u0000`,
      [`ORGANIZER;CN="${'B'.repeat(400)}"`]: 'mailto:x@example.test',
    });

    const [got] = parseInvitations(ics, { ownerZone: timeZone });
    expect(got!.title).toHaveLength(300);
    expect(got!.organizer).toHaveLength(200);
    expect(got!.title).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/);
  });
});

describe('calendar attachments from Gmail', () => {
  it('reads inline text/calendar and a fetched .ics attachment, ignoring the plain text', async () => {
    const inline = await extractInvitations(mime(googleIcs, { inline: true }), null, { ownerZone: timeZone });
    expect(inline.map((invite) => invite.uid)).toEqual(['google-interview-1@example.test']);
    const fetched = vi.fn(async () => ({ data: b64(outlookIcs), size: Buffer.byteLength(outlookIcs) }));
    const attachment = await extractInvitations(mime(outlookIcs), { attachment: fetched }, { ownerZone: timeZone });
    expect(attachment.map((invite) => invite.uid)).toEqual(['outlook-interview-1@example.test']);
    expect(fetched).toHaveBeenCalledWith('mime-1', 'att-1', expect.any(AbortSignal));
    // The existing message reader still ignores attachments and reads only the plain text.
    expect(readGmail(mime(googleIcs, { inline: true })).text).toBe('Please join the interview.');
  });

  it('ignores a failing or hanging attachment, an oversized one, and too many parts', async () => {
    const failing = await extractInvitations(mime(outlookIcs), { attachment: async () => { throw new Error('403'); } }, { ownerZone: timeZone });
    expect(failing).toEqual([]);

    const aborted = vi.fn();
    const hang = (_id: string, _aid: string, signal?: AbortSignal) => {
      signal?.addEventListener('abort', aborted);
      return new Promise<unknown>(() => {});
    };
    const started = Date.now();
    expect(await extractInvitations(mime(outlookIcs), { attachment: hang }, { ownerZone: timeZone, timeoutMs: 30 })).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(aborted).toHaveBeenCalled();

    const skipped = vi.fn();
    const oversized = mime(outlookIcs, { size: MAX_ICS_BYTES + 1 });
    expect(await extractInvitations(oversized, { attachment: skipped }, { ownerZone: timeZone })).toEqual([]);
    expect(skipped).not.toHaveBeenCalled();

    const huge = await extractInvitations(mime('x'.repeat(MAX_ICS_BYTES + 1)), { attachment: async () => ({ data: b64('x'.repeat(MAX_ICS_BYTES + 1)) }) }, { ownerZone: timeZone });
    expect(huge).toEqual([]);

    const parts = Array.from({ length: MAX_MIME_PARTS + 1 }, () => ({ mimeType: 'text/plain', body: { data: b64('x') } }));
    const tooMany = gmailMessage.parse({ id: 'mime-1', internalDate: '0', payload: { mimeType: 'multipart/mixed', parts } });
    expect(await extractInvitations(tooMany, null, { ownerZone: timeZone })).toEqual([]);
  });
});

describe('storing and applying invitations', () => {
  it('keeps the parsed invitation with the message, offers it only with a live linked job, and adds once on click', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    await storeInvite('m1', googleIcs);

    expect(await db.$count(schema.jobActivities)).toBe(0);
    const offer = (await viewFor('m1'))!;
    expect(offer).toMatchObject({
      kind: 'add', day: '2026-12-15', time: '14:30', who: 'Anna Weber',
      title: 'Interview, panel; Senior Engineer Acme',
      calendarHref: '/calendar?date=2026-12-15',
    });

    const beforeStatus = (await getJob(db, jobId))!.job.status;
    const beforeEvents = await db.$count(schema.statusEvents);
    expect(await respondToInvitation(db, refFor(offer), 'add', NOW)).toEqual({ ok: true, action: 'added' });
    // Double click is idempotent.
    expect(await respondToInvitation(db, refFor(offer), 'add', NOW)).toEqual({ ok: true, action: 'added' });

    const activities = await listJobActivities(db, jobId);
    expect(activities).toHaveLength(1);
    expect(activities[0]).toMatchObject({
      kind: 'interview', day: '2026-12-15', time: '14:30', notes: 'Interview, panel; Senior Engineer Acme',
    });
    expect((await viewFor('m1'))).toMatchObject({ kind: 'added', day: '2026-12-15', time: '14:30' });
    const after = (await getJob(db, jobId))!;
    expect(after.job.status).toBe(beforeStatus);
    expect(await db.$count(schema.statusEvents)).toBe(beforeEvents);
    expect((await db.select({ state: schema.emails.state }).from(schema.emails).where(eq(schema.emails.id, 'm1')))[0]!.state).toBe('pending');
  });

  it('links an identical existing interview instead of duplicating it', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    await storeInvite('m1', googleIcs);
    await addActivity(db, jobId, { kind: 'interview', day: '2026-12-15', time: '14:30', notes: 'Owner’s own note' });
    const [existing] = await listJobActivities(db, jobId);
    const offer = (await viewFor('m1'))!;

    expect(await respondToInvitation(db, refFor(offer), 'add', NOW)).toEqual({ ok: true, action: 'added' });
    const activities = await listJobActivities(db, jobId);
    expect(activities).toHaveLength(1);
    expect(activities[0]!.id).toBe(existing!.id);
    expect(activities[0]!.notes).toBe('Owner’s own note');
    const [invite] = await db.select().from(schema.interviewInvitations).where(eq(schema.interviewInvitations.uid, offer.uid));
    expect(invite!.activityId).toBe(existing!.id);
  });

  it('shows the offer once a cached or unlinked email is linked to a job later', async () => {
    // A cached job email before its company was on the board: no reply row yet, only the message.
    await seedMessage('cached-rematch', {
      from: 'Acme <jobs@acme.test>', subject: 'Interview at Acme', text: 'We would like to invite you to an interview at Acme.',
    });
    await storeInvite('cached-rematch', googleIcs);
    expect(await viewFor('cached-rematch')).toBeUndefined();

    // Rematching files the cached message as a reply to check under the newly added job.
    const jobId = await addJobFor('Acme');
    expect(await rematchCached(db, NOW)).toBe(1);
    expect(await viewFor('cached-rematch')).toMatchObject({ kind: 'add', day: '2026-12-15', time: '14:30' });

    // An unlinked reply waiting on Today gains the offer when the owner files it under a job.
    await seedMessage('pending-later', { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    await seedMail('pending-later', null, { state: 'pending' });
    await storeInvite('pending-later', googleIcs.replace(/google-interview-1/g, 'pending-invite-1'), { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    expect(await viewFor('pending-later')).toBeUndefined();
    await acceptEmail(db, 'pending-later', jobId, null);
    expect(await viewFor('pending-later')).toMatchObject({ kind: 'add' });
  });

  it('lets the newest SEQUENCE replace the offer, ignores stale updates, withdraws on cancellation and re-offers only on a newer request', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    const newer = googleIcs.replace('20261215T143000', '20261215T160000').replace('SEQUENCE:0', 'SEQUENCE:1');
    const older = googleIcs.replace('20261215T143000', '20261215T110000');
    const cancelled = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:CANCEL', 'BEGIN:VEVENT',
      'UID:google-interview-1@example.test', 'SEQUENCE:2', 'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n');
    const later = googleIcs.replace('20261215T143000', '20261216T090000').replace('SEQUENCE:0', 'SEQUENCE:3');

    await storeInvite('m1', googleIcs);
    expect((await viewFor('m1'))!.time).toBe('14:30');

    await seedMessage('m2', { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    await seedMail('m2', jobId);
    await storeInvite('m2', newer, { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    expect(await viewFor('m1')).toBeUndefined();
    expect(await viewFor('m2')).toMatchObject({ time: '16:00', sequence: 1 });

    // An older sequence arriving later never overrides the newer one.
    await seedMessage('m3', { receivedAt: new Date(RECEIVED.getTime() + 2000) });
    await seedMail('m3', jobId);
    await storeInvite('m3', older.replace('20261215T110000', '20261215T100000'), { receivedAt: new Date(RECEIVED.getTime() + 2000) });
    expect((await viewFor('m2'))!.time).toBe('16:00');
    expect(await viewFor('m3')).toBeUndefined();

    // Cancellation before adding withdraws the offer.
    await seedMessage('m4', { receivedAt: new Date(RECEIVED.getTime() + 3000) });
    await seedMail('m4', jobId);
    await storeInvite('m4', cancelled, { receivedAt: new Date(RECEIVED.getTime() + 3000) });
    expect(await viewFor('m4')).toBeUndefined();
    expect(await db.$count(schema.jobActivities)).toBe(0);

    // A still newer request replaces the withdrawal.
    await seedMessage('m5', { receivedAt: new Date(RECEIVED.getTime() + 4000) });
    await seedMail('m5', jobId);
    await storeInvite('m5', later, { receivedAt: new Date(RECEIVED.getTime() + 4000) });
    expect(await viewFor('m5')).toMatchObject({ kind: 'add', day: '2026-12-16', time: '09:00', sequence: 3 });
  });

  it('offers Update the time after adding, and applies it only on click', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    await storeInvite('m1', googleIcs);
    const first = (await viewFor('m1'))!;
    expect(await respondToInvitation(db, refFor(first), 'add', NOW)).toEqual({ ok: true, action: 'added' });

    const updated = googleIcs.replace('20261215T143000', '20261215T173000').replace('SEQUENCE:0', 'SEQUENCE:1');
    await seedMessage('m2', { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    await seedMail('m2', jobId);
    await storeInvite('m2', updated, { receivedAt: new Date(RECEIVED.getTime() + 1000) });

    const offer = (await viewFor('m2'))!;
    expect(offer).toMatchObject({
      kind: 'update', day: '2026-12-15', time: '17:30',
      scheduledDay: '2026-12-15', scheduledTime: '14:30', edited: false,
    });
    // Still at the old time until the owner clicks.
    expect((await listJobActivities(db, jobId))[0]).toMatchObject({ day: '2026-12-15', time: '14:30' });
    expect(await respondToInvitation(db, refFor(offer), 'update', NOW)).toEqual({ ok: true, action: 'updated' });
    expect((await listJobActivities(db, jobId))[0]).toMatchObject({ day: '2026-12-15', time: '17:30' });
    expect(await viewFor('m2')).toMatchObject({ kind: 'added', time: '17:30' });
  });

  it('offers Remove from calendar for a cancellation after adding and removes only on click', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    await storeInvite('m1', googleIcs);
    const first = (await viewFor('m1'))!;
    await respondToInvitation(db, refFor(first), 'add', NOW);

    const cancelled = [
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'METHOD:CANCEL', 'BEGIN:VEVENT',
      'UID:google-interview-1@example.test', 'SEQUENCE:1', 'END:VEVENT', 'END:VCALENDAR', '',
    ].join('\r\n');
    await seedMessage('m2', { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    await seedMail('m2', jobId);
    await storeInvite('m2', cancelled, { receivedAt: new Date(RECEIVED.getTime() + 1000) });

    const offer = (await viewFor('m2'))!;
    expect(offer).toMatchObject({ kind: 'remove', day: '2026-12-15', time: '14:30', scheduledTime: '14:30' });
    expect(await db.$count(schema.jobActivities)).toBe(1);
    expect(await respondToInvitation(db, refFor(offer), 'remove', NOW)).toEqual({ ok: true, action: 'removed' });
    expect(await db.$count(schema.jobActivities)).toBe(0);
    expect(await viewFor('m2')).toBeUndefined();
    // A double click on Remove changes nothing more.
    expect(await respondToInvitation(db, refFor(offer), 'remove', NOW)).toEqual({ ok: true, action: 'removed' });
  });

  it('shows both times when the owner edited the interview, and never silently overwrites it', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    await storeInvite('m1', googleIcs);
    const first = (await viewFor('m1'))!;
    await respondToInvitation(db, refFor(first), 'add', NOW);
    const [activity] = await listJobActivities(db, jobId);
    await updateActivity(db, activity!.id, { kind: 'interview', day: '2026-12-14', time: '09:00', notes: 'Moved by owner' });

    const updated = googleIcs.replace('20261215T143000', '20261215T173000').replace('SEQUENCE:0', 'SEQUENCE:1');
    await seedMessage('m2', { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    await seedMail('m2', jobId);
    await storeInvite('m2', updated, { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    const offer = (await viewFor('m2'))!;
    expect(offer).toMatchObject({
      kind: 'update', day: '2026-12-15', time: '17:30',
      scheduledDay: '2026-12-14', scheduledTime: '09:00', edited: true,
    });
    expect((await listJobActivities(db, jobId))[0]).toMatchObject({ day: '2026-12-14', time: '09:00', notes: 'Moved by owner' });
  });

  it('never re-offers an interview the owner deleted unless a newer invitation arrives', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    await storeInvite('m1', googleIcs);
    const first = (await viewFor('m1'))!;
    await respondToInvitation(db, refFor(first), 'add', NOW);
    const [activity] = await listJobActivities(db, jobId);
    expect(await deleteActivity(db, activity!.id)).toBe(true);
    expect(await viewFor('m1')).toBeUndefined();
    // Re-storing the same message changes nothing.
    await db.insert(schema.gmailMessages).values({ id: 'm1', receivedAt: RECEIVED, fetchedAt: RECEIVED }).onConflictDoNothing();
    await storeInvite('m1', googleIcs);
    expect(await viewFor('m1')).toBeUndefined();

    const newer = googleIcs.replace('20261215T143000', '20261216T090000').replace('SEQUENCE:0', 'SEQUENCE:1');
    await seedMessage('m2', { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    await seedMail('m2', jobId);
    await storeInvite('m2', newer, { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    expect(await viewFor('m2')).toMatchObject({ kind: 'add', day: '2026-12-16', time: '09:00' });
  });

  it('dismisses an offer without touching the schedule, and a newer invitation offers again', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    await storeInvite('m1', googleIcs);
    const offer = (await viewFor('m1'))!;
    expect(await respondToInvitation(db, refFor(offer), 'dismiss', NOW)).toEqual({ ok: true, action: 'dismissed' });
    expect(await viewFor('m1')).toBeUndefined();
    expect(await db.$count(schema.jobActivities)).toBe(0);

    const newer = googleIcs.replace('SEQUENCE:0', 'SEQUENCE:1');
    await seedMessage('m2', { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    await seedMail('m2', jobId);
    await storeInvite('m2', newer, { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    expect(await viewFor('m2')).toMatchObject({ kind: 'add' });
  });

  it('refuses a stale accept racing an update, a trashed job, and hides while trashed until restored', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    await storeInvite('m1', googleIcs);
    const stale = (await viewFor('m1'))!;

    const updated = googleIcs.replace('20261215T143000', '20261215T160000').replace('SEQUENCE:0', 'SEQUENCE:1');
    await seedMessage('m2', { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    await seedMail('m2', jobId);
    await storeInvite('m2', updated, { receivedAt: new Date(RECEIVED.getTime() + 1000) });

    expect(await respondToInvitation(db, refFor(stale), 'add', NOW)).toEqual({ ok: false, reason: 'stale' });
    expect(await db.$count(schema.jobActivities)).toBe(0);

    const current = (await viewFor('m2'))!;
    await deleteJob(db, jobId);
    expect(await viewFor('m2')).toBeUndefined();
    expect(await respondToInvitation(db, refFor(current), 'add', NOW)).toEqual({ ok: false, reason: 'gone' });
    expect(await db.$count(schema.jobActivities)).toBe(0);
    expect((await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' }, NOW)).filter((item) => item.suggested)).toEqual([]);

    await restoreJobs(db, [jobId]);
    expect(await viewFor('m2')).toMatchObject({ kind: 'add', time: '16:00' });
  });

  it('hides past starts and refuses to add them', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    const past = googleIcs.replace('20261215T143000', '20260115T143000');
    await storeInvite('m1', past, { now: new Date('2026-01-01T10:00:00Z') });
    expect(await viewFor('m1')).toBeUndefined();
    // Even if a stored offer's time passes before the click, the server refuses it.
    await storeInvite('m1', googleIcs, { receivedAt: new Date(RECEIVED.getTime() + 1000), now: NOW });
    await seedMessage('m2', { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    await seedMail('m2', jobId);
    await storeInvite('m2', googleIcs.replace('google-interview-1', 'past-2'), { receivedAt: new Date(RECEIVED.getTime() + 1000) });
    const offer = (await invitationViewsForMessages(db, ['m2'], new Date('2026-12-14T00:00:00Z'))).get('m2')![0]!;
    expect(await respondToInvitation(db, refFor(offer), 'add', new Date('2026-12-16T00:00:00Z'))).toEqual({ ok: false, reason: 'past' });
  });

  it('removes invitations with the mail on disconnect, retention and job erase, and never exports or syncs them', async () => {
    process.env.BETTER_AUTH_SECRET ??= 'test secret';
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId, { state: 'accepted' });
    await storeInvite('m1', googleIcs);
    const offer = (await viewFor('m1'))!;

    // Nothing in the export or sync feed exposes the offer; the interview added through it is exported.
    const cursor = (await pullChanges(db, 0)).cursor;
    const before = JSON.stringify(await exportJobs(db));
    expect(before).not.toMatch(/Anna Weber|google-interview-1|Interview, panel/);
    await respondToInvitation(db, refFor(offer), 'add', NOW);
    expect((await pullChanges(db, cursor)).changes).toEqual([]);
    const exported = JSON.stringify(await exportJobs(db));
    expect(exported).toContain('"kind":"interview"');
    expect(JSON.parse(exportJson(await exportJobs(db), NOW)).applications[0].activities).toEqual([
      expect.objectContaining({ kind: 'interview', day: '2026-12-15', time: '14:30' }),
    ]);

    // Disconnecting removes the downloaded message and its invitation.
    await saveAccount(db, 'owner@example.test', 'refresh');
    await forgetAccount(db);
    expect(await db.$count(schema.interviewInvitations)).toBe(0);

    // A job erased from Trash takes its invitations with it.
    await seedMessage('m2');
    await seedMail('m2', jobId, { state: 'accepted' });
    await storeInvite('m2', googleIcs.replace('google-interview-1', 'erase-me'));
    await deleteJob(db, jobId);
    expect(await db.$count(schema.interviewInvitations)).toBe(1);
    expect(await purgeJobs(db, [jobId], NOW)).toBe(1);
    expect(await db.$count(schema.interviewInvitations)).toBe(0);
    expect(await db.$count(schema.jobActivities)).toBe(0);
  });

  it('cleans old invitations with the retention prune', async () => {
    await addJobFor();
    await seedMessage('old', { receivedAt: new Date('2025-01-01T00:00:00Z'), fetchedAt: new Date('2025-01-01T00:00:00Z') });
    await seedMail('old', null, { state: 'found', receivedAt: new Date('2025-01-01T00:00:00Z') });
    await storeInvite('old', googleIcs, { receivedAt: new Date('2025-01-01T00:00:00Z'), now: new Date('2024-12-01T00:00:00Z') });
    expect(await db.$count(schema.interviewInvitations)).toBe(1);
    await syncGmail(db, () => { throw new Error('no mailbox'); }, { now: new Date('2026-12-15T00:00:00Z') });
    expect(await db.$count(schema.interviewInvitations)).toBe(0);
  });

  it('reads invitations during sync, never sends them to the model, and files the email when an attachment fails', async () => {
    process.env.BETTER_AUTH_SECRET ??= 'test secret';
    const jobId = await addJobFor('Acme');
    await saveAccount(db, 'owner@example.test', 'refresh');
    const start = new Date('2026-12-01T09:00:00Z');
    const plainJob = {
      mimeType: 'text/plain',
      headers: [{ name: 'Content-Type', value: 'text/plain; charset=utf-8' }],
      body: { data: b64('We would like to invite you to an interview at Acme.') },
    };
    const inline = {
      mimeType: 'text/calendar',
      headers: [{ name: 'Content-Type', value: 'text/calendar; charset=utf-8; method=REQUEST' }],
      body: { data: b64(googleIcs) },
    };
    const attachmentPart = {
      mimeType: 'text/calendar', filename: 'invite.ics',
      headers: [{ name: 'Content-Type', value: 'text/calendar; charset=utf-8; method=REQUEST' }],
      body: { attachmentId: 'att-1', size: Buffer.byteLength(outlookIcs) },
    };
    const message = (id: string, parts: object[]) => ({
      id,
      internalDate: String(start.getTime()),
      payload: {
        mimeType: 'multipart/mixed',
        headers: [{ name: 'From', value: 'Acme <jobs@acme.test>' }, { name: 'Subject', value: 'Interview at Acme' }],
        parts,
      },
    });
    const judge = vi.fn<Judge>(async () => ({ kind: 'interview', phrase: '', judgedBy: 'test', confidence: 0.9, reason: '' }));
    const client: GmailClient = {
      async list() { return { ids: ['inline-mail', 'attachment-mail'] }; },
      async get(id) {
        return id === 'inline-mail' ? message(id, [plainJob, inline]) : message(id, [plainJob, attachmentPart]);
      },
      async attachment() { throw new Error('attachment endpoint failed'); },
      async historyId() { return '0'; },
      async history() { return { added: [], historyId: '0' }; },
    };

    const result = await syncGmail(db, () => client, { now: start, pause: async () => {}, judge });
    expect(result).toMatchObject({ state: 'done', downloaded: 2, filed: 2 });
    // The model saw only the plain text, never the calendar part.
    expect(judge).toHaveBeenCalledTimes(2);
    for (const [input] of judge.mock.calls) expect(input.text).not.toMatch(/Interview|Join|secret-room/);
    // Both emails stay filed; the inline invitation is stored, the failed attachment is ignored.
    expect(await db.$count(schema.emails)).toBe(2);
    expect(await db.select({ uid: schema.interviewInvitations.uid, messageId: schema.interviewInvitations.messageId }).from(schema.interviewInvitations))
      .toEqual([{ uid: 'google-interview-1@example.test', messageId: 'inline-mail' }]);
    expect(await viewFor('inline-mail')).toMatchObject({ kind: 'add', day: '2026-12-15', time: '14:30' });
    expect(await db.$count(schema.jobActivities)).toBe(0);
    // Recognise the job id variable as used by the fixture above.
    expect(jobId).toBeTruthy();
  });

  it('pins the narrow invitation lookup and the accept lock order', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    await storeInvite('m1', googleIcs);
    queries.length = 0;
    const offer = (await viewFor('m1'))!;
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/"(text|excerpt|subject|notes|company_meta|requirements|tasks|url_key|location|description|attendees)"/);
    expect(offer.kind).toBe('add');

    queries.length = 0;
    await respondToInvitation(db, refFor(offer), 'add', NOW);
    const at = (pattern: RegExp) => queries.findIndex((query) => pattern.test(query));
    const lock = at(/pg_advisory_xact_lock/);
    const jobLock = at(/from "jobs" where .* for share/);
    const inviteLock = at(/from "interview_invitations" where .* for update/);
    const insert = at(/insert into "job_activities"/);
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(jobLock).toBeGreaterThan(lock);
    expect(inviteLock).toBeGreaterThan(jobLock);
    expect(insert).toBeGreaterThan(inviteLock);
  });

  it('offers pending invitations on the Calendar only in the future and on their day, following the Interviews filter', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId);
    await storeInvite('m1', googleIcs);
    const items = await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' }, NOW);
    const suggested = items.filter((item) => item.suggested);
    expect(suggested).toHaveLength(1);
    expect(suggested[0]).toMatchObject({
      key: 'invitation:google-interview-1@example.test',
      type: 'interview', source: 'invitation', day: '2026-12-15', time: '14:30',
      jobId, title: 'Interview, panel; Senior Engineer Acme',
      invitation: { kind: 'add', when: 'Tue 15 Dec, 14:30', who: 'Anna Weber' },
    });
    expect((await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' }, new Date('2026-12-16T00:00:00Z'))).filter((item) => item.suggested)).toEqual([]);
  });

  it('does not take an invitation from an erased job after the email id is kept in the cache', async () => {
    const jobId = await addJobFor();
    await seedMessage('m1');
    await seedMail('m1', jobId, { state: 'accepted' });
    await storeInvite('m1', googleIcs);
    await deleteJob(db, jobId);
    await purgeJobs(db, [jobId], NOW);
    const cached = await db.select().from(schema.gmailMessages).where(eq(schema.gmailMessages.id, 'm1'));
    expect(cached).toMatchObject([{ id: 'm1', from: '', subject: '', text: '' }]);
    expect(cached[0]!.erasedAt).not.toBeNull();
    expect(await db.select().from(schema.interviewInvitations)).toEqual([]);
    // And another tool asking the database about deleted jobs sees none.
    const rows = await db.select({ count: sql<number>`count(*)::int` }).from(schema.interviewInvitations);
    expect(rows[0]!.count).toBe(0);
  });
});
