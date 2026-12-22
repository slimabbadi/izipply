import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { refileMail } from '@/scripts/refile-mail';
import { addJob, deleteJob, getJob } from '@/lib/jobs';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db } = dataSuite();

// eslint-disable-next-line jobfill/no-day-timestamp-string -- a fixture pinned to 09:00 UTC on that day, not a stored day moment
const at = (day: string) => new Date(`${day}T09:00:00Z`);

async function seedReply() {
  return (await addJob(db, { ...blank, company: 'Reply', title: 'Developer' }, 'applied')).id;
}

async function seedMail(over: Partial<typeof schema.emails.$inferInsert> & { id: string }) {
  await db.insert(schema.emails).values({
    from: 'HR <jobs@acme.de>',
    subject: 'Ihre Bewerbung',
    excerpt: '',
    receivedAt: at('2026-11-01'),
    kind: 'received',
    phrase: '',
    company: '',
    role: '',
    state: 'accepted',
    ...over,
  });
}

const row = async (id: string) => (await db.select().from(schema.emails).where(eq(schema.emails.id, id)))[0];

describe('refiling mail under the new matching rules', () => {
  it('reports a model-dismissed mail under Reply, clears only its job on --apply, and changes nothing twice', async () => {
    const reply = await seedReply();
    const before = (await getJob(db, reply))!;
    await seedMail({
      id: 'newsletter',
      from: 'Acme <no-reply@mail.x.com>',
      subject: 'Private subject line',
      excerpt: 'Private excerpt that must never be printed',
      kind: 'unsorted',
      judgedBy: 'test-model',
      confidence: 0.3,
      reason: 'Looks unrelated',
      jobId: reply,
      state: 'ignored',
    });

    const dry = await refileMail(db);
    expect(dry).toMatchObject({ dryRun: true, scanned: 1, planned: 1, changed: 0 });
    expect(dry.actions.clear).toEqual({ count: 1, ids: ['newsletter'] });
    expect(dry.jobs[reply]).toMatchObject({ company: 'Reply', actions: { clear: ['newsletter'] } });
    expect(JSON.stringify(dry)).not.toContain('Private');
    expect(JSON.stringify(dry)).not.toContain('subject');
    expect(await row('newsletter')).toMatchObject({ jobId: reply, state: 'ignored' });

    const applied = await refileMail(db, { apply: true });
    expect(applied).toMatchObject({ dryRun: false, planned: 1, changed: 1 });
    expect(await row('newsletter')).toMatchObject({ jobId: null, state: 'ignored', kind: 'unsorted', judgedBy: 'test-model' });
    expect((await getJob(db, reply))!.job).toEqual(before.job);
    expect((await getJob(db, reply))!.events).toEqual(before.events);

    const again = await refileMail(db, { apply: true });
    expect(again).toMatchObject({ planned: 0, changed: 0 });
    expect(again.actions.clear).toEqual({ count: 0, ids: [] });
  });

  it('turns dismissed clear mail for an employer not on the board into Found with company and role', async () => {
    const reply = await seedReply();
    await seedMail({
      id: 'receipt',
      from: 'no-reply@mail.x.com',
      subject: 'Thank you for applying to Vinlivt',
      excerpt: 'Thank you for applying for the Developer role at Vinlivt.',
      kind: 'unsorted',
      judgedBy: 'test-model',
      jobId: reply,
      state: 'ignored',
    });

    expect(await refileMail(db, { apply: true })).toMatchObject({ planned: 1, changed: 1 });
    expect(await row('receipt')).toMatchObject({
      state: 'found', jobId: null, company: 'Vinlivt', role: 'Developer', kind: 'received', wordsKind: 'received', judgedBy: '',
    });
    expect(await refileMail(db, { apply: true })).toMatchObject({ planned: 0, changed: 0 });
  });

  it('files dismissed clear mail under the employer already on the board, without touching the job', async () => {
    const reply = await seedReply();
    const vinlivt = (await addJob(db, { ...blank, company: 'Vinlivt', title: 'Developer' }, 'applied')).id;
    const before = (await getJob(db, vinlivt))!;
    await seedMail({
      id: 'receipt',
      from: 'no-reply@mail.x.com',
      subject: 'Thank you for applying to Vinlivt',
      excerpt: 'Thank you for applying for the Developer role at Vinlivt.',
      kind: 'unsorted',
      judgedBy: 'test-model',
      jobId: reply,
      state: 'ignored',
    });

    await refileMail(db, { apply: true });
    expect(await row('receipt')).toMatchObject({
      state: 'accepted', jobId: vinlivt, kind: 'received', wordsKind: 'received', judgedBy: '',
    });
    expect((await getJob(db, vinlivt))!.job).toEqual(before.job);
    expect((await getJob(db, vinlivt))!.events).toEqual(before.events);
  });

  it('releases an accepted receipt whose stated employer differs, and files it as Found when that employer is not on the board', async () => {
    const reply = await seedReply();
    const before = (await getJob(db, reply))!;
    await seedMail({
      id: 'differs',
      from: 'no-reply@mail.x.com',
      subject: 'Your application was sent to Doctario GmbH',
      excerpt: 'Thank you for applying for the Developer role at Doctario GmbH.',
      kind: 'received',
      jobId: reply,
      state: 'accepted',
    });

    expect(await refileMail(db, { apply: true })).toMatchObject({ planned: 1, changed: 1 });
    expect(await row('differs')).toMatchObject({
      state: 'found', jobId: null, company: 'Doctario GmbH', role: 'Developer', kind: 'received',
    });
    expect((await getJob(db, reply))!.job).toEqual(before.job);
    expect((await getJob(db, reply))!.events).toEqual(before.events);
  });

  it('re-files an accepted receipt whose stated employer is on the board under that job', async () => {
    const reply = await seedReply();
    const doctario = (await addJob(db, { ...blank, company: 'Doctario GmbH', title: 'Developer' }, 'applied')).id;
    const before = (await getJob(db, doctario))!;
    await seedMail({
      id: 'differs',
      from: 'no-reply@mail.x.com',
      subject: 'Your application was sent to Doctario GmbH',
      excerpt: 'Thank you for applying to Doctario GmbH.',
      kind: 'received',
      jobId: reply,
      state: 'accepted',
    });

    await refileMail(db, { apply: true });
    expect(await row('differs')).toMatchObject({
      state: 'accepted', jobId: doctario, kind: 'received', wordsKind: 'received',
    });
    expect((await getJob(db, doctario))!.job).toEqual(before.job);
    expect((await getJob(db, doctario))!.events).toEqual(before.events);
  });

  it('leaves a re-filed receipt waiting for the owner when the email carries an invitation', async () => {
    const reply = await seedReply();
    const doctario = (await addJob(db, { ...blank, company: 'Doctario GmbH', title: 'Developer' }, 'applied')).id;
    await seedMail({
      id: 'invited',
      from: 'no-reply@mail.x.com',
      subject: 'Your application was sent to Doctario GmbH',
      excerpt: 'Thank you for applying to Doctario GmbH.',
      kind: 'received',
      invited: true,
      jobId: reply,
    });
    await refileMail(db, { apply: true });
    expect(await row('invited')).toMatchObject({ state: 'pending', jobId: doctario, invited: true });
  });

  it('applies the 14-day re-application rule to accepted receipts, and leaves recent or unsent jobs alone', async () => {
    const old = (await addJob(db, {
      ...blank, company: 'Acme', title: 'Developer', appliedAt: at('2026-09-01'),
    }, 'applied')).id;
    const oldBefore = (await getJob(db, old))!;
    await seedMail({
      id: 'old-receipt',
      from: 'HR <jobs@acme.de>',
      subject: 'Ihre Bewerbung',
      excerpt: 'Vielen Dank für Ihre Bewerbung.',
      receivedAt: at('2026-11-01'),
      kind: 'received',
      jobId: old,
      state: 'accepted',
    });
    const recent = (await addJob(db, {
      ...blank, company: 'Beta', title: 'Developer', appliedAt: at('2026-10-25'),
    }, 'applied')).id;
    await seedMail({
      id: 'recent-receipt',
      from: 'HR <jobs@beta.de>',
      subject: 'Ihre Bewerbung',
      excerpt: 'Vielen Dank für Ihre Bewerbung.',
      receivedAt: at('2026-11-01'),
      kind: 'received',
      jobId: recent,
      state: 'accepted',
    });
    const saved = (await addJob(db, { ...blank, company: 'Gamma', title: 'Developer' }, 'saved')).id;
    await seedMail({
      id: 'saved-receipt',
      from: 'HR <jobs@gamma.de>',
      subject: 'Ihre Bewerbung',
      excerpt: 'Vielen Dank für Ihre Bewerbung.',
      receivedAt: at('2026-11-01'),
      kind: 'received',
      jobId: saved,
      state: 'accepted',
    });

    const now = at('2026-11-20');
    await refileMail(db, { apply: true, now });
    expect(await row('old-receipt')).toMatchObject({
      state: 'found', jobId: null, company: 'Acme', kind: 'received',
    });
    expect((await getJob(db, old))!.job).toEqual(oldBefore.job);
    expect((await getJob(db, old))!.events).toEqual(oldBefore.events);
    expect(await row('recent-receipt')).toMatchObject({ state: 'accepted', jobId: recent });
    expect(await row('saved-receipt')).toMatchObject({ state: 'accepted', jobId: saved });
    expect(await refileMail(db, { apply: true, now })).toMatchObject({ planned: 0, changed: 0 });
  });

  it.each([
    [29, 'found'],
    [31, 'check'],
  ] as const)('limits the receipt re-application rule to the last 30 days (%i days → %s)', async (days, action) => {
    const now = at('2026-12-20');
    const old = (await addJob(db, {
      ...blank, company: 'Cycle', title: 'Developer', appliedAt: at('2026-08-01'),
    }, 'applied')).id;
    await seedMail({
      id: 'receipt',
      from: 'HR <jobs@cycle.example>',
      subject: 'Ihre Bewerbung',
      excerpt: 'Vielen Dank für Ihre Bewerbung.',
      receivedAt: new Date(now.getTime() - days * 86_400_000),
      kind: 'received',
      jobId: old,
      state: 'accepted',
    });

    const report = await refileMail(db, { apply: true, now });
    if (action === 'found') {
      expect(report).toMatchObject({ planned: 1, changed: 1 });
      expect(report.actions.found.ids).toEqual(['receipt']);
      expect(await row('receipt')).toMatchObject({ state: 'found', jobId: null, company: 'Cycle' });
    } else {
      expect(report).toMatchObject({ planned: 0, changed: 0 });
      expect(report.actions.check.ids).toEqual(['receipt']);
      expect(await row('receipt')).toMatchObject({ state: 'accepted', jobId: old, kind: 'received' });
    }
  });

  it('only lists anything else as check by hand and never changes it', async () => {
    const reply = await seedReply();
    const before = (await getJob(db, reply))!;
    const kinds = ['interview', 'offer', 'rejected'] as const;
    await seedMail({
      id: 'accepted-received-no-stated',
      from: 'no-reply@mail.x.com', subject: 'Hello', excerpt: 'Just checking in.', kind: 'received', jobId: reply, state: 'accepted',
    });
    for (const kind of kinds) {
      await seedMail({
        id: kind, from: 'no-reply@mail.x.com', subject: 'Hello', excerpt: 'See you soon.', kind, jobId: reply, state: 'accepted',
      });
    }
    await seedMail({
      id: 'pending-reply',
      from: 'no-reply@mail.x.com', subject: 'Hello', excerpt: 'Just checking in.', kind: 'interview', jobId: reply, state: 'pending',
    });

    const dry = await refileMail(db);
    expect(dry.actions.check.ids.sort()).toEqual([
      'accepted-received-no-stated', 'interview', 'offer', 'pending-reply', 'rejected',
    ]);
    expect(dry.planned).toBe(0);
    expect(await refileMail(db, { apply: true })).toMatchObject({ planned: 0, changed: 0 });
    for (const id of ['accepted-received-no-stated', ...kinds, 'pending-reply']) {
      expect(await row(id)).toMatchObject({ jobId: reply });
    }
    expect(await row('interview')).toMatchObject({ state: 'accepted', kind: 'interview' });
    expect(await row('pending-reply')).toMatchObject({ state: 'pending', kind: 'interview' });
    expect((await getJob(db, reply))!.job).toEqual(before.job);
    expect((await getJob(db, reply))!.events).toEqual(before.events);
  });

  it('skips mail whose job is in Trash and leaves cached unclaimed mail for rematchCached', async () => {
    const reply = await seedReply();
    await seedMail({
      id: 'filed', from: 'no-reply@mail.x.com', subject: 'Hello', excerpt: 'Newsletter.', kind: 'unsorted',
      judgedBy: 'test-model', jobId: reply, state: 'ignored',
    });
    await deleteJob(db, reply);
    await db.insert(schema.gmailMessages).values({
      id: 'cached-only', from: 'no-reply@mail.x.com', subject: 'Your application was sent to Lostwerk',
      text: 'Thank you for applying to Lostwerk!', receivedAt: at('2026-11-01'), fetchedAt: at('2026-11-01'),
    });
    const cachedBefore = await db.select().from(schema.gmailMessages);

    const report = await refileMail(db, { apply: true });
    expect(report).toMatchObject({ scanned: 0, planned: 0, changed: 0 });
    expect(await row('filed')).toMatchObject({ jobId: reply, state: 'ignored' });
    expect(await db.select().from(schema.gmailMessages)).toEqual(cachedBefore);
  });

  it('runs each apply batch under writeJobs in the documented lock order', async () => {
    const reply = await seedReply();
    await seedMail({
      id: 'one', from: 'no-reply@mail.x.com', subject: 'Hello', excerpt: 'Newsletter.',
      kind: 'unsorted', judgedBy: 'test-model', jobId: reply, state: 'ignored',
    });
    await seedMail({
      id: 'two', from: 'no-reply@mail.x.com', subject: 'Hello', excerpt: 'Newsletter.',
      kind: 'unsorted', judgedBy: 'test-model', jobId: reply, state: 'ignored',
    });
    queries.length = 0;

    const report = await refileMail(db, { apply: true, batchSize: 1 });
    expect(report.changed).toBe(2);
    const first = (pattern: RegExp) => queries.findIndex((query) => pattern.test(query));
    const order = [
      first(/pg_advisory_xact_lock/),
      first(/from "jobs" where .* for share/),
      first(/from "gmail_messages" where .* for share/),
      first(/from "emails" where .* for update/),
      first(/update "emails"/),
    ];
    expect(order.every((index) => index >= 0), queries.join('\n')).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});
