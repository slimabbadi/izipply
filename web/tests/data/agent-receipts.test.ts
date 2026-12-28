// One application reaches Home twice: an agent suggests it and the employer's receipt is found in the mail.
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from '@/lib/db/schema';
import { dayMoment, dayOf, dayPlus } from '@/lib/dates';
import { createDeviceToken, revokeDeviceToken, setAutoAdd } from '@/lib/device-tokens';
import { addFound, foundApplications, rematchCached } from '@/lib/emails';
import { homeWaitingCount } from '@/lib/home';
import { deleteJob, updateJob } from '@/lib/jobs';
import { addAutomatically, automaticAdditions, markAdditionsSeen, MAX_AUTOMATIC_A_DAY } from '@/lib/mcp/automatic';
import { acceptProposals, dismissProposals, pendingProposals, proposeAddJob, separateReceipts, undoAdditions } from '@/lib/mcp/proposals';
import { pairReceipts } from '@/lib/mcp/receipts';
import { blank, dataSuite } from '../fixtures/data';

const { db } = dataSuite();
const now = new Date();
const today = dayOf(now);
const day = (offset: number) => dayMoment(dayPlus(today, offset));

type Mail = Partial<typeof schema.emails.$inferInsert> & { id: string };
const mail = (over: Mail) => db.insert(schema.emails).values({
  from: `Jobs <no-reply@${over.id}.example>`, subject: 'Ihre Bewerbung', excerpt: 'Vielen Dank.', receivedAt: now,
  kind: 'received', wordsKind: 'received', phrase: 'bewerbung erhalten', company: '', role: '', state: 'found', ...over,
});
const suggest = async (company: string, title: string, over: { url?: string; location?: string; appliedAt?: Date; tokenId?: string } = {}) => {
  const { tokenId, ...fields } = over;
  const url = `https://jobs.example/${encodeURIComponent(company + title)}`;
  const outcome = await proposeAddJob(db, { ...blank, company, title, url, appliedAt: now, ...fields }, 'applied', { tokenName: 'Scout', tokenId });
  if (!outcome.ok) throw new Error(outcome.reason);
  return outcome.proposalId;
};
const pairs = async () => pairReceipts(await pendingProposals(db), await foundApplications(db));
const receipts = async () => Object.fromEntries([...await pairs()].map(([id, app]) => [id, app.ids]));
const board = async () => (await db.select().from(schema.jobs)).filter((job) => !job.deletedAt)
  .map(({ company, title, url }) => ({ company, title, url })).sort((a, b) => a.company.localeCompare(b.company));
const email = async (id: string) => (await db.select().from(schema.emails).where(eq(schema.emails.id, id)))[0]!;

/** Three ways a receipt names an application: no role, the same role, and a shorter one. */
const run = async () => {
  await mail({ id: 'm1', company: 'Nordlicht Leasing GmbH' });
  await mail({ id: 'm2', company: 'Blaufeld', role: 'Software Engineer' });
  await mail({ id: 'm3', company: 'Westerkamp AG', role: 'React Senior Developer' });
  return [
    await suggest('Nordlicht Leasing', 'Product Architect (m/w/d)', { location: 'Munich' }),
    await suggest('Blaufeld', 'Software Engineer'),
    await suggest('Westerkamp AG', 'React Senior Developer (Full-Stack, Inhouse)'),
  ];
};

describe('an application an agent suggested, with its receipt in the mail', () => {
  it('is one thing to decide, on Home and in its badge', async () => {
    const ids = await run();
    expect(await receipts()).toEqual({ [ids[0]!]: ['m1'], [ids[1]!]: ['m2'], [ids[2]!]: ['m3'] });
    expect(await homeWaitingCount(db)).toBe(3);
  });

  it('becomes one job with the agent’s details and the receipt filed under it', async () => {
    const ids = await run();
    expect(await acceptProposals(db, ids, await receipts())).toMatchObject(ids.map((id) => ({ ok: true, id, joined: false })));
    await rematchCached(db);
    expect((await board()).map((job) => job.title)).toEqual(['Software Engineer', 'Product Architect (m/w/d)', 'React Senior Developer (Full-Stack, Inhouse)']);
    for (const id of ['m1', 'm2', 'm3']) expect(await email(id)).toMatchObject({ state: 'accepted', jobId: expect.any(String) });
    expect(await homeWaitingCount(db)).toBe(0);
  });

  it('stays one job when the mail is added first, which the suggestion then completes', async () => {
    const ids = await run();
    for (const app of await foundApplications(db)) await addFound(db, app.ids, app.company, app.role);
    const [own] = await db.select().from(schema.jobs).where(eq(schema.jobs.company, 'Westerkamp AG'));
    await updateJob(db, own!.id, { ...blank, company: own!.company, title: own!.title, notes: 'Mine', appliedAt: own!.appliedAt });
    expect(await acceptProposals(db, ids)).toMatchObject(ids.map((id) => ({ ok: true, id, joined: true })));
    const jobs = await db.select().from(schema.jobs);
    expect(jobs).toHaveLength(3);
    expect(jobs.every((job) => job.url.startsWith('https://jobs.example/'))).toBe(true);
    expect(jobs.find((job) => job.company.startsWith('Nordlicht'))).toMatchObject({ company: 'Nordlicht Leasing GmbH', title: 'Product Architect (m/w/d)', location: 'Munich' });
    // What the job already says is the owner's.
    expect(jobs.find((job) => job.company === 'Westerkamp AG')).toMatchObject({ title: 'React Senior Developer', notes: 'Mine' });
  });

  it('files a receipt found earlier without asking, once its job is on the board', async () => {
    const ids = await run();
    await acceptProposals(db, ids);
    await rematchCached(db);
    for (const id of ['m1', 'm2', 'm3']) expect((await email(id)).state).toBe('accepted');
  });
});

describe('mail that may be about something else', () => {
  const alone: [string, Partial<Mail>, () => Promise<unknown>][] = [
    ['another role', { role: 'Data Analyst' }, async () => {}],
    ['a rejection', { kind: 'rejected', wordsKind: 'rejected' }, async () => {}],
    ['a receipt with an invitation', { invited: true }, async () => {}],
    ['a receipt that reads two ways', { wordsKind: 'rejected' }, async () => {}],
    ['mail from before it was sent', { receivedAt: day(-3) }, async () => {}],
    ['two suggestions at one company', {}, () => suggest('Blaufeld', 'Engineering Manager')],
  ];
  it.each(alone)('keeps its own row: %s', async (_, over, also) => {
    await suggest('Blaufeld', 'Software Engineer');
    await mail({ id: 'm1', company: 'Blaufeld', ...over });
    await also();
    expect((await pairs()).size).toBe(0);
  });

  it('asks the owner about a rejection or another role after the job is added', async () => {
    const id = await suggest('Blaufeld', 'Software Engineer');
    await mail({ id: 'no', company: 'Blaufeld', kind: 'rejected', wordsKind: 'rejected' });
    await mail({ id: 'other', company: 'Blaufeld', role: 'Data Analyst' });
    // A page out of date can't file them either: only a plain receipt goes along.
    await acceptProposals(db, [id], { [id]: ['no'] });
    await rematchCached(db);
    expect([(await email('no')).state, (await email('other')).state]).toEqual(['pending', 'pending']);
  });

  it('stays apart once the owner said so: from a reworded suggestion, after adding it, and in the other order', async () => {
    const first = await suggest('Blaufeld', 'Software Engineer');
    await mail({ id: 'm1', company: 'Blaufeld' });
    await separateReceipts(db, first, ['m1']);
    const reworded = await suggest('Blaufeld', 'Software Engineer', { location: 'Berlin' });
    expect(reworded).not.toBe(first);
    expect((await pairs()).size).toBe(0);
    await addFound(db, ['m1'], 'Blaufeld', '');
    expect(await acceptProposals(db, [reworded])).toMatchObject([{ ok: true, joined: false }]);
    expect(await board()).toHaveLength(2);

    const next = await suggest('Westerkamp', 'Engineer');
    await mail({ id: 'm2', company: 'Westerkamp' });
    await separateReceipts(db, next, ['m2']);
    await acceptProposals(db, [next]);
    await rematchCached(db);
    expect((await email('m2')).state).toBe('pending');
  });

  it('is a second application when the job made from mail was sent weeks before', async () => {
    await mail({ id: 'old', company: 'Blaufeld', receivedAt: day(-40) });
    await addFound(db, ['old'], 'Blaufeld', '');
    const id = await suggest('Blaufeld', 'Software Engineer');
    expect(await acceptProposals(db, [id])).toMatchObject([{ ok: true, joined: false }]);
    expect(await board()).toHaveLength(2);
  });
});

describe('undoing additions', () => {
  it('puts everything back: the job in Trash, the receipt in the mail, the suggestion waiting', async () => {
    const ids = await run();
    await acceptProposals(db, ids, await receipts());
    expect((await undoAdditions(db, ids, 'pending')).undone.sort()).toEqual([...ids].sort());
    expect(await board()).toEqual([]);
    expect(Object.keys(await receipts()).sort()).toEqual([...ids].sort());
    expect((await undoAdditions(db, ids, 'pending')).undone).toEqual([]);
  });

  it('leaves a job alone that was edited or answered since', async () => {
    const ids = await run();
    await acceptProposals(db, ids, await receipts());
    const jobs = await db.select().from(schema.jobs);
    const [edited, answered] = [jobs.find((job) => job.company === 'Blaufeld')!, jobs.find((job) => job.company === 'Westerkamp AG')!];
    await updateJob(db, edited.id, { ...blank, company: edited.company, title: edited.title, url: edited.url, notes: 'Call them', appliedAt: edited.appliedAt });
    await mail({ id: 'answer', kind: 'interview', wordsKind: 'interview', state: 'pending', jobId: answered.id });
    expect((await undoAdditions(db, ids, 'pending')).undone).toEqual([ids[0]]);
    expect((await board()).map((job) => job.company)).toEqual(['Blaufeld', 'Westerkamp AG']);
    expect((await email('m2')).state).toBe('accepted');
  });
});

describe('what the owner did meanwhile', () => {
  const plans: [string, (jobId: string) => Promise<unknown>][] = [
    ['an interview', (jobId) => db.insert(schema.jobActivities).values({ jobId, kind: 'interview', day: today })],
    ['a saved posting', (jobId) => db.insert(schema.jobReferences).values({ jobId })],
    ['notes to prepare', (jobId) => db.insert(schema.jobPrepNotes).values({ jobId, notes: 'Ask about travel' })],
  ];
  it.each(plans)('keeps a job from being undone: %s', async (_, plan) => {
    const id = await suggest('Blaufeld', 'Software Engineer');
    const [outcome] = await acceptProposals(db, [id]);
    await plan(outcome!.ok ? outcome!.jobId : '');
    expect((await undoAdditions(db, [id], 'dismissed')).undone).toEqual([]);
    expect(await board()).toHaveLength(1);
  });

  it('keeps an email apart when an older page still sends it along', async () => {
    const id = await suggest('Blaufeld', 'Software Engineer');
    await mail({ id: 'm1', company: 'Blaufeld' });
    await separateReceipts(db, id, ['m1']);
    await acceptProposals(db, [id], { [id]: ['m1'] });
    expect((await email('m1')).state).toBe('found');
  });
});

describe('an agent the owner lets add by itself', () => {
  const token = async (autoAdd: schema.AutoAdd) => {
    await createDeviceToken(db, 'Scout', 'mcp');
    const [row] = await db.select().from(schema.deviceTokens);
    if (autoAdd !== 'ask') expect(await setAutoAdd(db, row!.id, autoAdd)).toBe(true);
    return row!.id;
  };

  it('asks by default, and again once its token is revoked', async () => {
    const tokenId = await token('ask');
    await suggest('Blaufeld', 'Software Engineer', { tokenId });
    expect((await addAutomatically(db)).size).toBe(0);
    await setAutoAdd(db, tokenId, 'sent');
    await revokeDeviceToken(db, tokenId);
    expect((await addAutomatically(db)).size).toBe(0);
    expect(await pendingProposals(db)).toHaveLength(1);
  });

  it('is never a browser’s token', async () => {
    await createDeviceToken(db, 'Laptop', 'sync');
    const [row] = await db.select().from(schema.deviceTokens);
    expect(await setAutoAdd(db, row!.id, 'sent')).toBe(false);
  });

  it('waits for the receipt when the owner chose that, whichever comes first', async () => {
    const tokenId = await token('receipt');
    const id = await suggest('Blaufeld', 'Software Engineer', { tokenId });
    expect((await addAutomatically(db)).size).toBe(0);
    await mail({ id: 'm1', company: 'Blaufeld' });
    expect([...(await addAutomatically(db)).keys()]).toEqual([id]);
    expect(await email('m1')).toMatchObject({ state: 'accepted' });
    expect(await automaticAdditions(db)).toMatchObject([{ id, company: 'Blaufeld', tokenName: 'Scout', receipt: true }]);
    await markAdditionsSeen(db, [id]);
    expect(await automaticAdditions(db)).toEqual([]);
    expect(await board()).toHaveLength(1);
  });

  it('adds only what was sent, never a saved job, a future date, an edit or a job made from mail', async () => {
    const tokenId = await token('sent');
    await proposeAddJob(db, { ...blank, company: 'Savedco', title: 'Dev' }, 'saved', { tokenName: 'Scout', tokenId });
    await suggest('Futureco', 'Dev', { tokenId, appliedAt: day(2) });
    await mail({ id: 'm1', company: 'Mailco' });
    await addFound(db, ['m1'], 'Mailco', '');
    await suggest('Mailco', 'Dev', { tokenId });
    const sent = await suggest('Blaufeld', 'Software Engineer', { tokenId });
    expect([...(await addAutomatically(db)).keys()]).toEqual([sent]);
    expect((await pendingProposals(db)).map((p) => p.company).sort()).toEqual(['Futureco', 'Mailco', 'Savedco']);
  });

  it('asks about anything the owner undid, dismissed or deleted before', async () => {
    const tokenId = await token('sent');
    const undone = await suggest('Undone', 'Dev', { tokenId });
    await addAutomatically(db);
    await undoAdditions(db, [undone], 'dismissed');
    await dismissProposals(db, [await suggest('Dismissed', 'Dev', { tokenId })]);
    await suggest('Deleted', 'Dev', { tokenId });
    await addAutomatically(db);
    const [job] = await db.select().from(schema.jobs).where(eq(schema.jobs.company, 'Deleted'));
    await deleteJob(db, job!.id);
    for (const company of ['Undone', 'Dismissed', 'Deleted']) await suggest(company, 'Dev', { tokenId });
    expect((await addAutomatically(db)).size).toBe(0);
    expect(await pendingProposals(db)).toHaveLength(3);
  });

  it('is back to asking after a day’s worth of additions', async () => {
    const tokenId = await token('sent');
    for (let i = 0; i <= MAX_AUTOMATIC_A_DAY; i++) await suggest(`Firma${i} Werk`, 'Dev', { tokenId });
    expect((await addAutomatically(db)).size).toBe(MAX_AUTOMATIC_A_DAY);
    expect((await addAutomatically(db)).size).toBe(0);
    expect(await pendingProposals(db)).toHaveLength(1);
  });
});
