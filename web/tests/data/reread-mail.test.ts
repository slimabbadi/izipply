import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { foundApplications, ignoreFound, rereadUnfiled } from '@/lib/emails';
import { emptyWordRules } from '@/lib/word-rules';
import { dataSuite } from '../fixtures/data';

const { db, add } = dataSuite();
const now = new Date('2026-12-28T12:00:00Z');
const RECEIPT = 'Vielen Dank für die Zusendung deiner Bewerbungsunterlagen.';

/** Mail as a sync leaves it when nothing in it was recognised: downloaded, read, and in no list. */
async function cached(id: string, company: string, values: Partial<typeof schema.gmailMessages.$inferInsert> = {}) {
  await db.insert(schema.gmailMessages).values({
    id, from: `${company} <jobs@${company.toLowerCase()}.example>`, subject: 'Deine Bewerbung als Developer', text: RECEIPT,
    receivedAt: now, queuedAt: now, fetchedAt: now, judgedAt: now, ...values,
  });
}
const everything = async () => ({
  jobs: await db.select().from(schema.jobs), events: await db.select().from(schema.statusEvents), emails: await db.select().from(schema.emails),
});

describe('reading mail that was never filed once more', () => {
  beforeEach(() => cached('missed', 'Nordwerft'));

  it('writes nothing in a dry run, then adds to Found once', async () => {
    const before = await everything();
    expect(await rereadUnfiled(db, { now })).toEqual({
      dryRun: true, scanned: 1, onBoard: 0, emails: 1, newApplications: 1, stored: 0, refused: false,
    });
    expect(await everything()).toEqual(before);
    expect(await rereadUnfiled(db, { now, apply: true })).toMatchObject({ emails: 1, stored: 1 });
    expect(await foundApplications(db)).toMatchObject([{ company: 'Nordwerft', role: 'Developer', status: 'applied' }]);
    expect(await rereadUnfiled(db, { now, apply: true })).toMatchObject({ scanned: 0, stored: 0 });
  });

  it('leaves mail about a company on the board, its job and its history alone', async () => {
    await add('Nordwerft');
    await cached('no', 'Nordwerft', { text: 'Leider müssen wir dir absagen.' });
    const before = await everything();
    expect(await rereadUnfiled(db, { now, apply: true })).toMatchObject({ scanned: 2, onBoard: 2, emails: 0, stored: 0 });
    expect(await everything()).toEqual(before);
  });

  it('skips noise, erased and expired mail, and mail without a sign of an application', async () => {
    await db.update(schema.appSettings).set({ wordRules: { ...emptyWordRules(), ignoreSenders: ['suedwind.example'] } });
    await cached('ignored-sender', 'Suedwind');
    await cached('alert', 'Board', { from: 'Board <digest@board.example>' });
    await cached('erased', 'Globex', { erasedAt: now });
    await cached('expired', 'Hooli', { receivedAt: new Date('2025-12-01T12:00:00Z') });
    await cached('request', 'Initech', { text: 'Wir bitten um Zusendung Ihrer Bewerbungsunterlagen.' });
    await rereadUnfiled(db, { now, apply: true });
    expect((await foundApplications(db)).map((app) => app.company)).toEqual(['Nordwerft']);
  });

  it('reads mail that says it only in the subject', async () => {
    await cached('subject-only', 'Suedwind', { subject: RECEIPT, text: '' });
    await rereadUnfiled(db, { now, apply: true });
    expect((await foundApplications(db)).map((app) => app.company).sort()).toEqual(['Nordwerft', 'Suedwind']);
  });

  it('never brings back an application the owner ignored', async () => {
    await rereadUnfiled(db, { now, apply: true });
    await ignoreFound(db, ['missed']);
    expect(await rereadUnfiled(db, { now, apply: true })).toMatchObject({ scanned: 0, stored: 0 });
    expect(await foundApplications(db)).toEqual([]);
  });

  it('counts rows, not emails, and refuses the whole run above the limit', async () => {
    await cached('second-mail', 'Nordwerft');
    await cached('other', 'Suedwind');
    expect(await rereadUnfiled(db, { now, apply: true, limit: 1 })).toMatchObject({ emails: 3, newApplications: 2, stored: 0, refused: true });
    expect(await db.$count(schema.emails, eq(schema.emails.state, 'found'))).toBe(0);
    expect(await rereadUnfiled(db, { now, apply: true, limit: 2 })).toMatchObject({ stored: 3, refused: false });
  });
});
