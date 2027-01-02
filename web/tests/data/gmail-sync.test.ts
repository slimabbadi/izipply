import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { purgeJobs } from '@/lib/purge-jobs';
import { restoreJobs } from '@/lib/bulk';
import { addFound, contradicts, discoverCached, fileEmail, foundApplications, foundEmailEvidence, pendingEmailCount, pendingEmails, rematchCached } from '@/lib/emails';
import { forgetAccount, gmailCheck, gmailHealth, gmailHealthRow, gmailSettingsRow, saveAccount, saveWatch, seal, unseal } from '@/lib/gmail-account';
import type { GmailClient } from '@/lib/gmail-sync';
import { DOWNLOADS_PER_RUN, GmailProblem, HistoryGone, MESSAGE_ATTEMPTS, pruneExpired, syncGmail, waitingCount } from '@/lib/gmail-sync';
import type { Judge } from '@/lib/judge';
import { byWords } from '@/lib/judge';
import { emptyWordRules } from '@/lib/word-rules';
import { clockTime, dayMoment } from '@/lib/dates';
import { addJob, deleteJob, getJob, listJobs, setStatus } from '@/lib/jobs';
import { blank, dataSuite, rejection } from '../fixtures/data';

const { queries, db, add } = dataSuite();

describe('syncing Gmail', () => {
  process.env.BETTER_AUTH_SECRET ??= 'test secret';
  const start = new Date('2026-12-11T09:00:00Z');
  const later = (minutes: number) => new Date(start.getTime() + minutes * 60_000);
  const quick = { pause: async () => {} };

  const message = (id: string, from = 'Jobs <jobs@acme.de>', text = rejection.text, subject = 'Ihre Bewerbung', at = start) => ({
    id,
    internalDate: String(at.getTime()),
    payload: {
      mimeType: 'text/plain',
      headers: [{ name: 'From', value: from }, { name: 'Subject', value: subject }],
      body: { data: Buffer.from(text).toString('base64url') },
    },
  });

  /** Search finds `ids`. Mail added later with `arrive` shows up in the history. */
  function fakeGmail(ids: string[]) {
    const queries: string[] = [];
    const downloads: string[] = [];
    const texts: Record<string, { text: string; subject?: string; from?: string }> = {};
    const received: Record<string, Date> = {};
    let failOn = '';
    let historyGone = false;
    let arrived = 0;
    const added: { id: string; labelIds: string[] }[] = [];
    const client: GmailClient = {
      async list(query) {
        queries.push(query);
        return { ids };
      },
      async get(id) {
        if (id === failOn) throw new GmailProblem('slow down', 15 * 60_000);
        downloads.push(id);
        return message(id, texts[id]?.from, texts[id]?.text, texts[id]?.subject, received[id]);
      },
      async historyId() {
        return String(added.length);
      },
      async history(start) {
        if (historyGone) throw new HistoryGone();
        return { added: added.slice(Number(start)), historyId: String(added.length) };
      },
    };
    return {
      client,
      queries,
      downloads,
      failOn: (id: string) => (failOn = id),
      forgetHistory: () => (historyGone = true),
      arrive: (id: string, text = rejection.text, labelIds = ['INBOX'], subject?: string, from?: string) => {
        texts[id] = { text, subject, from };
        // Each new message arrives a moment after the one before, as mail does.
        received[id] = new Date(start.getTime() + ++arrived);
        added.push({ id, labelIds });
      },
    };
  }

  beforeEach(async () => {
    await saveAccount(db, 'me@example.com', 'refresh-token');
  });

  it('sorts with the saved settings: an ignored sender is never asked about', async () => {
    await saveAccount(db, 'me@gmail.com', 'token');
    await add('Acme');
    await db.update(schema.appSettings).set({ wordRules: { ...emptyWordRules(), ignoreSenders: ['acme.de'] } });
    const judge = vi.fn<Judge>();
    await syncGmail(db, () => fakeGmail(['a']).client, { now: start, judge, ...quick });
    expect(judge).not.toHaveBeenCalled();
    expect(await db.$count(schema.emails)).toBe(0);
  });

  it.each([true, false])('asks the model only about mail naming a listed company, word matching on: %s', async (wordMatchingEnabled) => {
    await db.update(schema.appSettings).set({ judge: 'jev', wordMatchingEnabled });
    await add('Acme');
    await deleteJob(db, await add('Globex'));
    const judge = vi.fn<Judge>(async () => ({ kind: 'interview', phrase: '', judgedBy: 'test-model', confidence: 0.9, reason: '' }));
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start, judge });
    const arrive = (id: string, text: string, from: string, subject = 'Your application') =>
      gmail.arrive(id, text, ['INBOX'], subject, from);
    arrive('receipt', 'Thank you for applying to Initech!', 'jobs@initech.example');
    // Job words but no phrase: the kind of mail only a model could make something of.
    arrive('no-phrase', 'We will be in touch about your application.', 'jobs@hooli.example');
    arrive('deleted-job', 'Thank you for applying to Globex!', 'jobs@globex.example');
    arrive('lookalike', 'Thank you for applying to Acmeworks!', 'jobs@acmeworks.example');
    arrive('listed', rejection.text, rejection.from, rejection.subject);
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1), judge });

    expect(judge.mock.calls.map(([email]) => email.from)).toEqual([rejection.from]);
    expect((await foundApplications(db)).map((found) => found.company).sort()).toEqual(['Acmeworks', 'Globex', 'Initech']);
    // Nothing waits for a model to come back: discovery never needs one.
    expect(await db.$count(schema.gmailMessages, sql`${schema.gmailMessages.judgedAt} is null`)).toBe(0);
  });

  it('downloads each email once', async () => {
    await add('Acme');
    const gmail = fakeGmail(['m1']);
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ downloaded: 1, filed: 1 });
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(5) })).toMatchObject({ listed: 0, downloaded: 0 });
    expect(gmail.downloads).toEqual(['m1']);
  });

  it('downloads a few per run, so a backlog clears gradually', async () => {
    const ids = Array.from({ length: DOWNLOADS_PER_RUN + 5 }, (_, i) => `m${i}`);
    const gmail = fakeGmail(ids);
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ downloaded: DOWNLOADS_PER_RUN, waiting: 5 });
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(5) })).toMatchObject({ downloaded: 5, waiting: 0 });
  });

  it('reads new mail from the history, without searching again', async () => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('m2');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1) })).toMatchObject({ listed: 1, filed: 1 });
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(2) })).toMatchObject({ listed: 0, downloaded: 0 });
    expect(gmail.queries).toHaveLength(1);
  });

  it('reads new mail before older mail still waiting', async () => {
    const ids = Array.from({ length: DOWNLOADS_PER_RUN + 5 }, (_, i) => `old${i}`);
    const gmail = fakeGmail(ids);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('new');
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    expect(gmail.downloads[DOWNLOADS_PER_RUN]).toBe('new');
  });

  it('skips sent, promotional and spam mail without downloading it', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('sent', rejection.text, ['SENT']);
    gmail.arrive('ad', rejection.text, ['INBOX', 'CATEGORY_PROMOTIONS']);
    gmail.arrive('spam', rejection.text, ['SPAM']);
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1) })).toMatchObject({ listed: 0 });
    expect(gmail.downloads).toEqual([]);
  });

  it('keeps only the id of mail that is not about a job', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('pizza', 'Your order is on its way.', ['INBOX'], 'Pizza Roma');
    gmail.arrive('job', 'Thank you for your application.');
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    const kept = Object.fromEntries((await db.select().from(schema.gmailMessages)).map((m) => [m.id, m]));
    expect(kept.pizza).toMatchObject({ from: '', subject: '', text: '' });
    expect(kept.pizza.fetchedAt).not.toBeNull();
    expect(kept.job.text).toContain('Thank you');
  });

  it('searches from the last run when Gmail no longer has the history', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.forgetHistory();
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(10 * 24 * 60) })).toMatchObject({ state: 'done' });
    const after = (query: string) => Number(/after:(\d+)/.exec(query)![1]) * 1000;
    expect(after(gmail.queries[0])).toBe(start.getTime() - 365 * 86_400_000);
    expect(after(gmail.queries[1])).toBe(start.getTime() - 60 * 60_000);
  });

  it('moves on when an email was deleted before it was read', async () => {
    const gmail = fakeGmail(['gone', 'm1']);
    gmail.client.get = async (id) => (id === 'gone' ? null : message(id));
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ state: 'done', waiting: 0 });
  });

  it('files an email with a character the database refuses, and the mail behind it', async () => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('behind');
    gmail.arrive('nul', `${rejection.text}\0`, ['INBOX'], 'Ihre\0 Bewerbung');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1) })).toMatchObject({ state: 'done', filed: 2, waiting: 0 });
  });

  it('reads the mail behind a message that keeps failing, and sets that one aside after enough tries', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('behind');
    gmail.arrive('broken');
    const get = gmail.client.get;
    // A date no database column holds: it passes the shape check and fails when stored.
    gmail.client.get = async (id) => ({ ...(await get(id) as object), ...(id === 'broken' && { internalDate: '9'.repeat(30) }) });
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1) })).toMatchObject({ state: 'done', filed: 1, waiting: 1 });
    for (let run = 2; run < MESSAGE_ATTEMPTS; run++) await syncGmail(db, () => gmail.client, { ...quick, now: later(run) });
    expect(await waitingCount(db)).toBe(1);
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(MESSAGE_ATTEMPTS) })).toMatchObject({ state: 'done', waiting: 0 });
    expect(logged).toHaveBeenCalledTimes(MESSAGE_ATTEMPTS);
    logged.mockRestore();
  });

  const listsCompanies = /from "jobs" where .*order by "jobs"\."updated_at"/;
  // No job wording: mail like this is only kept when its sender is on the board.
  const plainReply = 'Hello, could we talk on Tuesday?';

  it('files a reply whose company is added while earlier mail downloads', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('first', plainReply, ['INBOX'], 'Hi', 'Kim <kim@globex.example>');
    gmail.arrive('second', plainReply, ['INBOX'], 'Hi', 'Kim <kim@globex.example>');
    let downloads = 0;
    const get = gmail.client.get;
    gmail.client.get = async (id) => {
      if (++downloads === 2) await add('Globex');
      return get(id);
    };
    const judge: Judge = async () => ({ kind: 'interview', phrase: '', judgedBy: 'test-model', confidence: 0.9, reason: '' });
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1), judge })).toMatchObject({ downloaded: 2, filed: 1 });
  });

  it('reads a message again when its company is added just before it would be let go', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('reply', plainReply, ['INBOX'], 'Hi', 'Kim <kim@globex.example>');
    const transaction = db.transaction.bind(db);
    let added = false;
    queries.length = 0;
    // The job lands after the company list was read for this message and before anything was written about it.
    const spy = vi.spyOn(db, 'transaction').mockImplementation(async (...args) => {
      if (!added && queries.some((query) => listsCompanies.test(query))) {
        added = true;
        await add('Globex');
      }
      return transaction(...args);
    });
    const judge: Judge = async () => ({ kind: 'interview', phrase: '', judgedBy: 'test-model', confidence: 0.9, reason: '' });
    const result = await syncGmail(db, () => gmail.client, { ...quick, now: later(1), judge });
    spy.mockRestore();
    expect(added).toBe(true);
    expect(result).toMatchObject({ downloaded: 1, filed: 1 });
  });

  it('loads the company list once while no job changes', async () => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    for (const id of ['a', 'b', 'c']) gmail.arrive(id, 'Your order is on its way.', ['INBOX'], 'Pizza Roma');
    queries.length = 0;
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    expect(queries.filter((query) => listsCompanies.test(query))).toHaveLength(1);
  });

  it('finds an email again when its company is added later, without asking Gmail', async () => {
    const gmail = fakeGmail(['m1']);
    // About an application, but with no phrase that says what happened.
    gmail.client.get = async (id) => message(id, 'Jobs <jobs@acme.de>', 'Zu Ihrer Bewerbung melden wir uns bald.', 'Hallo');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ downloaded: 1, filed: 0 });
    await add('Acme');
    expect(await rematchCached(db, later(60))).toBe(1);
    expect(await pendingEmails(db)).toHaveLength(1);
  });

  it('finds applications to companies not on the board, and adds them at their latest stage', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('thanks', 'Thank you for applying to Initech! We will review your application.', ['INBOX'], 'Thank you for applying to Initech!');
    gmail.arrive('no', 'Leider haben wir uns für andere Kandidaten entschieden.', ['INBOX'], 'Initech | Ihre Bewerbung');
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    const [found] = await foundApplications(db);
    expect(found).toMatchObject({ company: 'Initech', status: 'rejected', ids: ['thanks', 'no'] });
    expect(await pendingEmails(db)).toEqual([]);

    const jobId = await addFound(db, found.ids, 'Initech', 'Developer');
    const { job, emails } = (await getJob(db, jobId!))!;
    expect(job).toMatchObject({ company: 'Initech', title: 'Developer', status: 'rejected' });
    expect(emails).toHaveLength(2);
    expect(await foundApplications(db)).toEqual([]);
  });

  it('finds an application whose confirmation thanks for the documents and is signed by a recruiter', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive(
      'documents',
      'Lieber Alex,\n\nvielen Dank für dein Interesse an unserer Agentur und die Zusendung deiner Bewerbungsunterlagen. Bitte hab Verständnis, dass die Prüfung deiner Unterlagen etwas Zeit in Anspruch nimmt. Wir werden uns diese ansehen und uns dann umgehend bei dir melden.\n\nRobin Beispiel\nNordwerft Agentur für digitale Medien GmbH',
      ['INBOX'],
      'Deine Bewerbung auf die Position Fullstack Developer (m/w/d) - E-Commerce mit Initech',
      'Robin Beispiel <candidate-7f3k2q@karriere.nordwerft.example>',
    );
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1) })).toMatchObject({ listed: 1, downloaded: 1, filed: 1 });
    expect(await foundApplications(db)).toMatchObject([{ company: 'Nordwerft', role: 'Fullstack Developer', status: 'applied' }]);
  });

  it('finds receipts Personio and JOIN send with their own wording', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('personio', 'Dear Alex,\n\nWe appreciate your interest in our company and the time you invested in this application. We are carefully reviewing applications currently.\n\nSent on behalf of Nordwerft via Personio.',
      ['INBOX'], 'Your application as Senior Software Engineer, Python + React (m/f/d)', 'Nordwerft <jobs@nordwerft.example>');
    gmail.arrive('join', 'Hallo Alex,\n\nwir schauen uns alles in Ruhe an.',
      ['INBOX'], 'Wir haben deine Bewerbung für die Position bei Schöne Dinge Für Alle GmbH erhalten', '"Schöne Dinge Für Alle GmbH" <no-reply@msg.join.com>');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1) })).toMatchObject({ downloaded: 2, filed: 2 });
    expect((await foundApplications(db)).map(({ company, role }) => [company, role]).sort()).toEqual([
      ['Nordwerft', 'Senior Software Engineer, Python + React'], ['Schöne Dinge Für Alle GmbH', ''],
    ]);
  });

  it('leaves newsletters, job alerts and a recruiter asking for documents out of Found', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    const arrive = (id: string, from: string, subject: string, text: string) => gmail.arrive(id, text, ['INBOX'], subject, from);
    arrive('newsletter', 'Nordwerft <news@nordwerft.example>', 'Karriere-News', 'Du erhältst diese Mail, weil du dich einmal bei uns beworben hast. Tipps für deine Bewerbungsunterlagen.');
    arrive('alert', 'Jobbörse <alerts@jobs.example>', 'Neue Jobs für dich', 'Fullstack Developer bei Nordwerft. Jetzt Bewerbungsunterlagen hochladen.');
    arrive('outreach', 'Robin Beispiel <robin@nordwerft.example>', 'Position Fullstack Developer', 'Vielen Dank für Ihr Interesse. Wir bitten um Zusendung Ihrer Bewerbungsunterlagen.');
    arrive('insurer', 'Versicherung <service@versicherung.example>', 'Ihr Antrag', 'Vielen Dank für die Zusendung Ihrer Unterlagen. Wir haben Ihre Unterlagen erhalten.');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1) })).toMatchObject({ downloaded: 4, filed: 0 });
    expect(await foundApplications(db)).toEqual([]);
  });

  it('files a found receipt under its job when its company is added, with nothing left to check', async () => {
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('thanks', 'Thank you for applying to Initech!', ['INBOX'], 'Thank you for applying to Initech!');
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    await add('Initech');
    expect(await rematchCached(db, later(2))).toBe(1);
    expect(await foundApplications(db)).toEqual([]);
    expect(await pendingEmails(db)).toEqual([]);
    expect(await db.select({ state: schema.emails.state }).from(schema.emails)).toEqual([{ state: 'accepted' }]);
  });

  it('rolls back the job and status history when a found email cannot be filed', async () => {
    db.markSchemaMutating();
    await db.insert(schema.emails).values({
      id: 'found-rejection', from: 'jobs@example.com', subject: 'Your application',
      excerpt: '', receivedAt: start, kind: 'rejected', phrase: '', company: 'Example', state: 'found',
    });
    await db.execute(sql`alter table emails add constraint file_failure check (state <> 'accepted')`);

    await expect(addFound(db, ['found-rejection'], 'Example', 'Developer')).rejects.toThrow();
    expect(await listJobs(db)).toEqual([]);
    expect(await db.$count(schema.statusEvents)).toBe(0);
    expect(await foundApplications(db)).toMatchObject([{ ids: ['found-rejection'] }]);
  });

  it('reuses the company list while rematching cached messages', async () => {
    await add('Example');
    await db.insert(schema.gmailMessages).values([
      { id: 'id-only', receivedAt: start, fetchedAt: start },
      ...['first', 'second', 'third'].map((id) => ({
        id, subject: 'Your application at Example', text: 'Thank you for applying.',
        receivedAt: start, fetchedAt: start,
      })),
    ]);
    queries.length = 0;

    expect(await rematchCached(db, start)).toBe(3);
    const fromJobs = queries.filter((query) => query.includes('from "jobs"'));
    // Two loads of the company list, and one lookup by id per stored email: the job may have been erased.
    expect(fromJobs.filter((query) => query.includes('order by "jobs"."updated_at" desc'))).toHaveLength(2);
    expect(fromJobs).toHaveLength(5);
  });

  it('searches back a year once, for an account connected before', async () => {
    const gmail = fakeGmail([]);
    await db.update(schema.gmailAccount).set({ listedUntil: start, historyId: '0' });
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    await syncGmail(db, () => gmail.client, { ...quick, now: later(2) });
    expect(gmail.queries).toHaveLength(1);
    expect(gmail.queries[0]).toMatch(/after:\d+ before:\d+$/);
  });

  it.each([true, false])('checks earlier downloads with the owner’s word rules, never the model, word matching on: %s', async (wordMatchingEnabled) => {
    const rules = emptyWordRules();
    rules.watch.received = ['your profile reached us'];
    await db.update(schema.appSettings).set({ judge: 'jev', wordMatchingEnabled, wordRules: rules });
    const judge = vi.fn<Judge>();
    const cached = { subject: 'Hello', receivedAt: later(-60), fetchedAt: later(-60) };
    await db.insert(schema.gmailMessages).values([
      { ...cached, id: 'built-in', from: 'Careers <jobs@initech.example>', text: 'We received your application.' },
      { ...cached, id: 'own-phrase', from: 'Careers <jobs@hooli.example>', text: 'Your profile reached us.' },
    ]);
    expect(await discoverCached(db, judge, 40, start)).toEqual({ checked: 2, found: 2, left: 0 });
    expect(await discoverCached(db, judge, 40, start)).toEqual({ checked: 0, found: 0, left: 0 });
    expect(judge).not.toHaveBeenCalled();
    expect(await db.select().from(schema.emails).orderBy(schema.emails.id)).toMatchObject([
      { id: 'built-in', state: 'found', company: 'Initech', kind: 'received', wordsKind: 'received', judgedBy: '' },
      { id: 'own-phrase', state: 'found', company: 'Hooli', kind: 'received', phrase: 'your profile reached us', judgedBy: '' },
    ]);
  });

  it('migrates indexes for Gmail discovery order and expiry', async () => {
    const indexes = await db.select({ definition: sql<string>`indexdef` })
      .from(sql`pg_indexes`)
      .where(sql`tablename = 'gmail_messages'`);

    expect(indexes.map(({ definition }) => definition)).toEqual(expect.arrayContaining([
      expect.stringMatching(/gmail_messages_received.*\(received_at\)$/),
      expect.stringMatching(/gmail_messages_discovery.*\(received_at DESC\).*WHERE.*fetched_at IS NOT NULL.*judged_at IS NULL/),
    ]));
  });

  it('loads found applications without their email excerpts or model reasons', async () => {
    await db.insert(schema.emails).values({
      id: 'found-example',
      from: 'jobs@example.com',
      subject: 'Your application',
      excerpt: 'Thanks for applying.',
      receivedAt: start,
      kind: 'received',
      phrase: '',
      reason: 'Receipt',
      company: 'Example',
      state: 'found',
    });
    queries.length = 0;

    expect(await foundApplications(db)).toMatchObject([{ company: 'Example', ids: ['found-example'] }]);
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/\b(excerpt|reason|judged_by)\b/);
  });

  it('shows a found card’s emails newest first, the newer email setting the stage and the older one flagged', async () => {
    // eslint-disable-next-line jobfill/no-day-timestamp-string -- a fixture pinned to 09:00 UTC on that day, not a stored day moment
    const at = (day: string) => new Date(`${day}T09:00:00Z`);
    await db.insert(schema.emails).values([
      {
        id: 'older', from: 'Careers <jobs@initech.example>', subject: 'Your application', excerpt: 'We received your application.',
        receivedAt: at('2026-11-01'), kind: 'received', wordsKind: 'rejected', phrase: 'für andere * entschieden',
        company: 'Initech', role: 'Developer', state: 'found',
      },
      {
        id: 'newer', from: 'Careers <jobs@initech.example>', subject: 'Initech | Your application', excerpt: 'Unfortunately we are not moving forward.',
        receivedAt: at('2026-11-20'), kind: 'rejected', wordsKind: 'rejected', phrase: 'not moving forward',
        company: 'Initech', role: 'Developer', state: 'found',
      },
      // Decided in another tab: it must not show up as stale evidence.
      {
        id: 'filed', from: '', subject: 'Gone', excerpt: '', receivedAt: at('2026-11-25'), kind: 'rejected', wordsKind: null, phrase: '',
        company: 'Initech', state: 'accepted',
      },
    ]);
    queries.length = 0;
    const [found] = await foundApplications(db);
    expect(found).toMatchObject({ company: 'Initech', status: 'rejected', disputed: true, ids: ['older', 'newer'] });
    expect(queries).toHaveLength(1);

    queries.length = 0;
    const evidence = await foundEmailEvidence(db, [...found.ids, 'filed']);
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/\b(reason|judged_by|confidence|job_id)\b/);
    expect(evidence.deciding).toBe('newer');
    expect(evidence.messages.map((email) => email.id)).toEqual(['newer', 'older']);
    expect(evidence.messages[0]).toMatchObject({ kind: 'rejected', when: '20 Nov 2026', partial: false });
    expect(evidence.messages[1]).toMatchObject({ kind: 'received', wordsKind: 'rejected', phrase: 'für andere * entschieden' });
    expect(contradicts(evidence.messages[1])).toBe(true);

    // The Add mutation takes the same newest email as the deciding one.
    const jobId = await addFound(db, found.ids, 'Initech', 'Developer');
    const { job, events } = (await getJob(db, jobId!))!;
    expect(job.status).toBe('rejected');
    // Applied is the first email's day and the rejection the deciding email's, not the day it was added.
    expect(events).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'applied', at: at('2026-11-01') }),
      expect.objectContaining({ status: 'rejected', at: at('2026-11-20') }),
    ]));
  });

  it('dates a found application from its first confirmation, not from the day it was added', async () => {
    // eslint-disable-next-line jobfill/no-day-timestamp-string -- a fixture pinned to 09:00 UTC on that day, not a stored day moment
    const at = (day: string) => new Date(`${day}T09:00:00Z`);
    const confirmation = {
      from: 'LinkedIn <jobs-noreply@linkedin.com>', subject: 'Your application was sent to Kake',
      excerpt: 'Your application was sent to Kake.', kind: 'received' as const, phrase: '',
      company: 'Kake', role: 'Developer', state: 'found' as const,
    };
    await db.insert(schema.emails).values([
      { ...confirmation, id: 'kake-sep', receivedAt: at('2026-09-05') },
      { ...confirmation, id: 'kake-nov', receivedAt: at('2026-11-04') },
    ]);
    const [found] = await foundApplications(db);
    // Two confirmations say the application went out twice, never that it was rejected.
    expect(found).toMatchObject({ status: 'applied', ids: ['kake-sep', 'kake-nov'] });

    const jobId = await addFound(db, found.ids, 'Kake', 'Developer');
    const { job, events, emails } = (await getJob(db, jobId!))!;
    expect(job).toMatchObject({ status: 'applied', appliedAt: at('2026-09-05') });
    expect(events).toEqual([expect.objectContaining({ status: 'applied', at: at('2026-09-05') })]);
    expect(emails.map((email) => email.id).sort()).toEqual(['kake-nov', 'kake-sep']);
  });

  it.each(['rejected', 'interview', 'offer'] as const)(
    'dates a single found %s email after the application, so the history ends where the job stands',
    async (kind) => {
      const receivedAt = new Date('2026-09-05T09:00:00Z');
      await db.insert(schema.emails).values({
        id: 'only', from: 'jobs@tieco.example', subject: 'Re', excerpt: '', receivedAt, kind, phrase: '', company: 'Tieco', state: 'found',
      });

      const jobId = await addFound(db, ['only'], 'Tieco', 'Developer');
      const { job, events } = (await getJob(db, jobId!))!;
      const applied = events.find((event) => event.status === 'applied')!;
      const response = events.find((event) => event.status === job.status)!;
      expect(job.appliedAt).toEqual(receivedAt);
      expect(applied.at).toEqual(receivedAt);
      expect(response.at.getTime()).toBeGreaterThan(applied.at.getTime());
    },
  );

  it.each(['received', 'rejected'] as const)(
    'starts a saved job’s application on the first found email’s day when the latest is %s',
    async (kind) => {
      const first = new Date('2026-09-05T09:00:00Z');
      const last = new Date('2026-09-20T09:00:00Z');
      const saved = (await addJob(db, { ...blank, company: 'Tieco', title: 'Developer' }, 'saved', new Date('2026-09-01T09:00:00Z'))).id;
      const base = { from: 'jobs@tieco.example', excerpt: '', phrase: '', company: 'Tieco', role: 'Developer', state: 'found' as const };
      await db.insert(schema.emails).values([
        { ...base, id: 'a', subject: 'Thanks', kind: 'received', receivedAt: first },
        { ...base, id: 'b', subject: 'Again', kind, receivedAt: last },
      ]);

      expect(await addFound(db, ['a', 'b'], 'Tieco', 'Developer')).toBe(saved);
      const { job, events } = (await getJob(db, saved))!;
      expect(job.appliedAt).toEqual(first);
      expect(job.status).toBe(kind === 'received' ? 'applied' : 'rejected');
      expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'applied', at: first })]));
      if (kind === 'rejected') {
        expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ status: 'rejected', at: last })]));
      }
    },
  );

  it('lets the same email decide a found card when two arrive at once', async () => {
    const receivedAt = new Date('2026-11-10T09:00:00Z');
    const base = { from: 'jobs@tieco.example', excerpt: '', receivedAt, phrase: '', company: 'Tieco', role: '' };
    await db.insert(schema.emails).values([
      { ...base, id: 'a', subject: 'Thanks', kind: 'received', state: 'found' },
      { ...base, id: 'b', subject: 'No', kind: 'rejected', state: 'found' },
    ]);
    const [found] = await foundApplications(db);
    expect(found).toMatchObject({ status: 'rejected', ids: ['a', 'b'] });
    expect((await foundEmailEvidence(db, found.ids)).deciding).toBe('b');

    const jobId = await addFound(db, found.ids, 'Tieco', 'Developer');
    expect((await getJob(db, jobId!))!.job.status).toBe('rejected');
  });

  it('returns a found email without an excerpt, and marks a capped one', async () => {
    const receivedAt = new Date('2026-11-10T09:00:00Z');
    await db.insert(schema.emails).values([
      { id: 'blank', from: '', subject: 'No body', excerpt: '', receivedAt, kind: 'interview', phrase: '', company: 'Blankco', state: 'found' },
      { id: 'long', from: 'Jobs', subject: 'Long', excerpt: 'x'.repeat(600), receivedAt, kind: 'received', phrase: '', company: 'Blankco', state: 'found' },
    ]);
    const { messages } = await foundEmailEvidence(db, ['blank', 'long']);
    expect(messages.find((email) => email.id === 'blank')).toMatchObject({ excerpt: '', partial: false });
    expect(messages.find((email) => email.id === 'long')!.partial).toBe(true);
  });

  it('waits when Gmail asks to slow down, and keeps the queue', async () => {
    const gmail = fakeGmail(['m1', 'm2', 'm3']);
    gmail.failOn('m2');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ state: 'problem', downloaded: 1, waiting: 2 });
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(5) })).toMatchObject({ state: 'paused' });
    gmail.failOn('');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(16) })).toMatchObject({ state: 'done', downloaded: 2 });
    expect(gmail.downloads).toEqual(['m1', 'm2', 'm3']);
  });

  it('forgets cached emails after a year', async () => {
    const gmail = fakeGmail(['m1']);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    await syncGmail(db, () => fakeGmail([]).client, { ...quick, now: later(366 * 24 * 60) });
    expect(await db.select().from(schema.gmailMessages)).toEqual([]);
  });

  /** One email of each kind the retention rules tell apart, all received at `receivedAt`. */
  async function keptMail(jobId: string, receivedAt = start, prefix = '') {
    const base = { from: 'HR <jobs@acme.de>', excerpt: '', receivedAt, kind: 'interview' as const, phrase: '', company: 'Acme' };
    await db.insert(schema.emails).values([
      { ...base, id: `${prefix}pending`, subject: 'Invite', state: 'pending', jobId },
      { ...base, id: `${prefix}found`, subject: 'Thanks', state: 'found' },
      { ...base, id: `${prefix}ignored`, subject: 'News', state: 'ignored', jobId },
      { ...base, id: `${prefix}filed`, subject: 'Receipt', state: 'accepted', jobId },
    ]);
    await db.insert(schema.gmailMessages).values({ id: `${prefix}cached`, receivedAt, fetchedAt: receivedAt });
  }
  const emailIds = async () => (await db.select({ id: schema.emails.id }).from(schema.emails)).map((email) => email.id).sort();
  const cachedIds = async () => (await db.select({ id: schema.gmailMessages.id }).from(schema.gmailMessages)).map((message) => message.id).sort();
  /** Every delete from `emails` fails from here on, until the next test rebuilds the schema. */
  async function refuseEmailDeletes() {
    db.markSchemaMutating();
    await db.execute(sql`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'refused'; end $$`);
    await db.execute(sql`create trigger refuse before delete on emails for each statement execute function refuse()`);
  }

  it('deletes every email not filed under a job on disconnect, and counts none of them', async () => {
    const jobId = await add('Acme');
    await keptMail(jobId);

    await forgetAccount(db);

    expect(await emailIds()).toEqual(['filed']);
    expect((await getJob(db, jobId))!.emails.map((email) => email.id)).toEqual(['filed']);
    expect(await cachedIds()).toEqual([]);
    expect(await pendingEmailCount(db)).toBe(0);
    expect(await pendingEmails(db)).toEqual([]);
    expect(await foundApplications(db)).toEqual([]);
  });

  it('disconnects nothing when deleting the emails fails', async () => {
    await keptMail(await add('Acme'));
    await refuseEmailDeletes();

    await expect(forgetAccount(db)).rejects.toThrow();

    expect(await db.$count(schema.gmailAccount)).toBe(1);
    expect(await cachedIds()).toEqual(['cached']);
    expect(await emailIds()).toEqual(['filed', 'found', 'ignored', 'pending']);
  });

  it('deletes the old mailbox’s unfiled emails when another one is connected', async () => {
    await keptMail(await add('Acme'));
    await saveAccount(db, 'other@example.com', 'token');
    expect(await emailIds()).toEqual(['filed']);
  });

  it('keeps a filed email through deleting its job, disconnecting, a year passing and undoing the delete', async () => {
    const jobId = await add('Acme');
    await keptMail(jobId);

    await deleteJob(db, jobId);
    await forgetAccount(db);
    await syncGmail(db, () => fakeGmail([]).client, { ...quick, now: later(400 * 24 * 60) });
    await restoreJobs(db, [jobId]);

    expect((await getJob(db, jobId))!.emails.map((email) => email.id)).toEqual(['filed']);
  });

  const DAYS_365 = 365 * 86_400_000;

  it('deletes unfiled emails once they are more than 365 days old', async () => {
    const now = dayMoment('2026-12-11');
    const jobId = await add('Acme');
    const cutoff = now.getTime() - DAYS_365;
    await keptMail(jobId, new Date(cutoff - 1), 'over-');
    await keptMail(jobId, new Date(cutoff), 'at-');
    await keptMail(jobId, new Date(cutoff + 1), 'under-');

    await syncGmail(db, () => fakeGmail([]).client, { ...quick, now });

    expect(await emailIds()).toEqual([
      'at-filed', 'at-found', 'at-ignored', 'at-pending',
      'over-filed',
      'under-filed', 'under-found', 'under-ignored', 'under-pending',
    ]);
    expect(await cachedIds()).toEqual(['at-cached', 'under-cached']);
    expect(await pendingEmailCount(db)).toBe(2);
    expect((await pendingEmails(db)).map((email) => email.id).sort()).toEqual(['at-pending', 'under-pending']);
  });

  it('deletes old unfiled emails with no mailbox connected', async () => {
    await forgetAccount(db);
    await keptMail(await add('Acme'));

    expect(await syncGmail(db, () => fakeGmail([]).client, { ...quick, now: later(366 * 24 * 60) }))
      .toMatchObject({ state: 'not_connected' });

    expect(await emailIds()).toEqual(['filed']);
    expect(await cachedIds()).toEqual([]);
  });

  it('keeps the downloaded mail too when pruning the emails fails', async () => {
    await keptMail(await add('Acme'));
    await refuseEmailDeletes();

    await expect(syncGmail(db, () => fakeGmail([]).client, { ...quick, now: later(366 * 24 * 60) })).rejects.toThrow();

    expect(await cachedIds()).toEqual(['cached']);
    expect(await emailIds()).toEqual(['filed', 'found', 'ignored', 'pending']);
  });

  it('stores nothing from an email that was being judged when Gmail was disconnected', async () => {
    await add('Acme');
    let asked = 0;
    const judge: Judge = async (email) => {
      asked++;
      await forgetAccount(db);
      return byWords(email);
    };

    await syncGmail(db, () => fakeGmail(['m1']).client, { ...quick, now: start, judge });

    expect(asked).toBe(1);
    expect(await emailIds()).toEqual([]);
    expect(await cachedIds()).toEqual([]);
  });

  it('stores nothing from a rematch that was judging when Gmail was disconnected', async () => {
    await db.insert(schema.gmailMessages).values({ ...rejection, receivedAt: start, fetchedAt: start });
    await add('Acme');
    let asked = 0;
    const judge: Judge = async (email) => {
      asked++;
      await forgetAccount(db);
      return byWords(email);
    };

    expect(await rematchCached(db, start, judge)).toBe(0);

    expect(asked).toBe(1);
    expect(await emailIds()).toEqual([]);
  });

  /** A receipt that a job marked applied already covers, so filing it needs no confirmation. */
  const receipt = 'vielen Dank für Ihre Bewerbung. Wir haben Ihre Unterlagen erhalten.';
  const changes = {
    disconnected: async () => { await forgetAccount(db); },
    switched: async () => { await saveAccount(db, 'other@example.com', 'other-token'); },
  };
  const spy = () => {
    const judge = vi.fn<Judge>(byWords);
    return { judge, options: { ...quick, now: start, judge } };
  };
  /** A connection no run has written on. */
  const untouched = { listedUntil: null, searchedFrom: null, historyId: null, lastRunAt: null, pausedUntil: null, problem: '' };
  async function expectNothingStored(change: keyof typeof changes) {
    expect(await emailIds()).toEqual([]);
    expect(await cachedIds()).toEqual([]);
    const accounts = await db.select().from(schema.gmailAccount);
    expect(accounts).toEqual(change === 'switched' ? [expect.objectContaining(untouched)] : []);
  }

  it('files the receipt the cases below interrupt', async () => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('m1', receipt);
    await syncGmail(db, () => gmail.client, { ...quick, now: later(1) });
    expect(await db.select().from(schema.emails)).toEqual([expect.objectContaining({ id: 'm1', state: 'accepted' })]);
  });

  it('quietly files mail the job’s status already covers, without advancing the job', async () => {
    const applied = await add('Acme');
    const before = (await getJob(db, applied))!;
    expect(await fileEmail(db, { ...rejection, id: 'covered-receipt', text: receipt })).toBe('linked');
    expect(await db.select().from(schema.emails).where(eq(schema.emails.id, 'covered-receipt'))).toMatchObject([{ state: 'accepted' }]);
    expect((await getJob(db, applied))!.job.status).toBe('applied');
    expect((await getJob(db, applied))!.events).toEqual(before.events);

    const closed = (await addJob(db, { ...blank, company: 'Beta', title: 'Developer', appliedAt: new Date('2026-11-01') }, 'applied')).id;
    await setStatus(db, closed, 'rejected', new Date('2026-12-02'));
    const rejectedAt = new Date('2026-12-03T09:00:00Z');
    expect(await fileEmail(db, {
      ...rejection, id: 'covered-rejection', from: 'HR <jobs@beta.de>', subject: 'Beta Bewerbung', receivedAt: rejectedAt,
    })).toBe('linked');
    const after = (await getJob(db, closed))!;
    expect(after.job.status).toBe('rejected');
    expect(after.events.at(-1)).toMatchObject({ status: 'rejected', at: rejectedAt });
  });

  it('keeps a reply whose reading word matching disputes for the owner, without changing the job', async () => {
    const id = await add('Acme');
    const judge: Judge = async () => ({ kind: 'received', phrase: '', judgedBy: 'test-model', confidence: 0.9, reason: '' });
    expect(await fileEmail(db, rejection, judge)).toBe('needs_review');
    const [email] = await pendingEmails(db);
    expect(email).toMatchObject({ id: 'm1', kind: 'received', wordsKind: 'rejected' });
    expect(contradicts(email)).toBe(true);
    expect((await getJob(db, id))!.job.status).toBe('applied');
    expect((await getJob(db, id))!.events).toHaveLength(1);
  });

  it.each(['disconnected', 'switched'] as const)('stops at the search when Gmail is %s during it', async (change) => {
    await add('Acme');
    const gmail = fakeGmail([]);
    gmail.arrive('m1', receipt);
    let searches = 0;
    gmail.client.list = async () => {
      searches++;
      await changes[change]();
      // One more page, so a run that doesn't stop asks again.
      return { ids: ['m1'], nextPageToken: searches === 1 ? 'more' : undefined };
    };
    const { judge, options } = spy();

    expect(await syncGmail(db, () => gmail.client, options)).toMatchObject({ state: 'superseded', listed: 0 });

    expect(searches).toBe(1);
    expect(gmail.downloads).toEqual([]);
    expect(judge).not.toHaveBeenCalled();
    await expectNothingStored(change);
  });

  it.each(['disconnected', 'switched'] as const)('stops at the history when Gmail is %s during it', async (change) => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    let pages = 0;
    gmail.client.history = async () => {
      pages++;
      await changes[change]();
      return { added: [{ id: 'm1', labelIds: ['INBOX'] }], historyId: '1', nextPageToken: pages === 1 ? 'more' : undefined };
    };
    const { judge, options } = spy();

    expect(await syncGmail(db, () => gmail.client, options)).toMatchObject({ state: 'superseded' });

    expect(pages).toBe(1);
    expect(gmail.downloads).toEqual([]);
    expect(judge).not.toHaveBeenCalled();
    await expectNothingStored(change);
  });

  it.each(['disconnected', 'switched'] as const)('never judges a message when Gmail is %s while it downloads', async (change) => {
    await add('Acme');
    const gmail = fakeGmail(['m1']);
    const get = gmail.client.get;
    gmail.client.get = async (id) => {
      await changes[change]();
      return get(id);
    };
    const { judge, options } = spy();

    expect(await syncGmail(db, () => gmail.client, options)).toMatchObject({ state: 'superseded' });

    expect(judge).not.toHaveBeenCalled();
    await expectNothingStored(change);
  });

  it('downloads no further message once disconnected between two', async () => {
    const gmail = fakeGmail(['m1', 'm2']);

    const result = await syncGmail(db, () => gmail.client, { now: start, pause: changes.disconnected });

    expect(result).toMatchObject({ state: 'superseded', downloaded: 1 });
    expect(gmail.downloads).toEqual(['m1']);
  });

  it('keeps an old run’s email out of a mailbox connected again while it was judged', async () => {
    await add('Acme');
    const judge: Judge = async (email) => {
      await forgetAccount(db);
      await saveAccount(db, 'me@example.com', 'refresh-token');
      // The new connection has listed the same message again.
      await db.insert(schema.gmailMessages).values({ id: 'm1' });
      return byWords(email);
    };

    expect(await syncGmail(db, () => fakeGmail(['m1']).client, { ...quick, now: start, judge })).toMatchObject({ state: 'superseded' });

    expect(await emailIds()).toEqual([]);
    expect(await db.select().from(schema.gmailAccount)).toEqual([expect.objectContaining(untouched)]);
  });

  it('does not put an old mailbox’s failure on the new one', async () => {
    const gmail = fakeGmail(['m1']);
    gmail.client.get = async () => {
      await changes.switched();
      throw new GmailProblem('Google disconnected Gmail.', 15 * 60_000);
    };

    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ state: 'superseded' });

    await expectNothingStored('switched');
  });

  const gate = () => {
    let open!: () => void;
    let reached!: () => void;
    const waiting = new Promise<void>((done) => { open = done; });
    const arrived = new Promise<void>((done) => { reached = done; });
    return { waiting, arrived, open, reached };
  };

  it('leaves a reconnected credential healthy when an old run gets a revoked result last', async () => {
    const run = gate();
    const gmail = fakeGmail([]);
    gmail.client.historyId = async () => {
      run.reached();
      await run.waiting;
      throw new GmailProblem('Google disconnected Gmail. Connect it again below.');
    };
    const running = syncGmail(db, () => gmail.client, { ...quick, now: start });
    await run.arrived;
    await saveAccount(db, 'me@example.com', 'reconnected-token');
    run.open();

    expect(await running).toMatchObject({ state: 'superseded' });

    const [account] = await db.select().from(schema.gmailAccount);
    expect(account).toMatchObject({ ...untouched, email: 'me@example.com' });
    expect(unseal(account.refreshToken)).toBe('reconnected-token');
    expect(await emailIds()).toEqual([]);
    expect(await cachedIds()).toEqual([]);
  });

  it('leaves a reconnected credential healthy when an old run would succeed last', async () => {
    const run = gate();
    const gmail = fakeGmail(['m1']);
    const list = gmail.client.list;
    gmail.client.list = async (query, pageToken) => {
      run.reached();
      await run.waiting;
      return list(query, pageToken);
    };
    const running = syncGmail(db, () => gmail.client, { ...quick, now: start });
    await run.arrived;
    await saveAccount(db, 'me@example.com', 'reconnected-token');
    run.open();

    expect(await running).toMatchObject({ state: 'superseded', listed: 0, downloaded: 0 });

    const [account] = await db.select().from(schema.gmailAccount);
    expect(account).toMatchObject({ ...untouched, email: 'me@example.com' });
    expect(unseal(account.refreshToken)).toBe('reconnected-token');
    expect(await emailIds()).toEqual([]);
    expect(await cachedIds()).toEqual([]);
  });

  it('leaves no account, mail or cursor when a run finishes after a disconnect', async () => {
    const run = gate();
    const gmail = fakeGmail(['m1']);
    const list = gmail.client.list;
    gmail.client.list = async (query, pageToken) => {
      run.reached();
      await run.waiting;
      return list(query, pageToken);
    };
    const running = syncGmail(db, () => gmail.client, { ...quick, now: start });
    await run.arrived;
    await forgetAccount(db);
    run.open();

    expect(await running).toMatchObject({ state: 'superseded', listed: 0, downloaded: 0 });
    expect(await db.select().from(schema.gmailAccount)).toEqual([]);
    expect(await emailIds()).toEqual([]);
    expect(await cachedIds()).toEqual([]);
  });

  it('records a revoked credential on the connection that ran', async () => {
    const gmail = fakeGmail([]);
    gmail.client.historyId = async () => {
      throw new GmailProblem('Google disconnected Gmail. Connect it again below.');
    };

    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ state: 'problem' });

    const [account] = await db.select().from(schema.gmailAccount);
    expect(account).toMatchObject({
      listedUntil: null, searchedFrom: null, historyId: null, lastRunAt: start, pausedUntil: null,
      problem: 'Google disconnected Gmail. Connect it again below.',
    });
    expect(unseal(account.refreshToken)).toBe('refresh-token');
  });

  it('keeps the last successful read apart from a failed run, and flags a revoked token', async () => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    const [afterSuccess] = await db.select().from(schema.gmailAccount);
    expect(afterSuccess).toMatchObject({ lastSuccessAt: start, problem: '', needsReauth: false });

    // Google no longer accepts the token: the run read nothing, so the last success must not move.
    const revoked: GmailClient = {
      ...gmail.client,
      async history() { throw new GmailProblem('Google no longer accepts this connection.', 0, true); },
      async historyId() { throw new GmailProblem('Google no longer accepts this connection.', 0, true); },
    };
    expect(await syncGmail(db, () => revoked, { ...quick, now: later(1) })).toMatchObject({ state: 'problem' });
    const [afterFailure] = await db.select().from(schema.gmailAccount);
    expect(afterFailure).toMatchObject({ lastRunAt: later(1), lastSuccessAt: start, needsReauth: true });
    expect(gmailHealth(afterFailure!, later(2))).toMatchObject({ state: 'reauth', lastSuccessAt: start });

    // Connecting again clears the flag; the next check is what proves mail is being read.
    await saveAccount(db, 'me@example.com', 'new-refresh-token');
    const [reconnected] = await db.select().from(schema.gmailAccount);
    expect(reconnected).toMatchObject({ needsReauth: false, problem: '', lastSuccessAt: start });
  });

  it('records a history read as a successful check even when a download after it fails', async () => {
    await add('Acme');
    const gmail = fakeGmail([]);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    gmail.arrive('m1');
    gmail.failOn('m1');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: later(1) })).toMatchObject({ state: 'problem', downloaded: 0 });
    const [account] = await db.select().from(schema.gmailAccount);
    expect(account).toMatchObject({ listedUntil: later(1), lastSuccessAt: later(1), problem: 'slow down' });
  });

  it('records a search as a successful check even when a download after it fails', async () => {
    await add('Acme');
    const gmail = fakeGmail(['m1']);
    gmail.failOn('m1');
    expect(await syncGmail(db, () => gmail.client, { ...quick, now: start })).toMatchObject({ state: 'problem', downloaded: 0 });
    const [account] = await db.select().from(schema.gmailAccount);
    expect(account).toMatchObject({ listedUntil: start, lastSuccessAt: start, problem: 'slow down' });
  });

  it('makes its Gmail client for the connection it runs on', async () => {
    await changes.switched();
    const connected: string[] = [];
    await syncGmail(db, (account) => {
      connected.push(`${account.email} ${unseal(account.refreshToken)}`);
      return fakeGmail([]).client;
    }, { ...quick, now: start });
    expect(connected).toEqual(['other@example.com other-token']);
  });

  it('records an inbox watch only on the connection that asked for it', async () => {
    const [old] = await db.select().from(schema.gmailAccount);
    await changes.switched();
    await saveWatch(db, old, later(1));
    expect(await db.select().from(schema.gmailAccount)).toEqual([expect.objectContaining({ watchExpiresAt: null })]);

    const [current] = await db.select().from(schema.gmailAccount);
    await saveWatch(db, current, later(2));
    expect(await db.select().from(schema.gmailAccount)).toEqual([expect.objectContaining({ watchExpiresAt: later(2) })]);
  });

  it.each([
    ['a rematch', (judge: Judge) => rematchCached(db, start, judge)],
    ['discovery', (judge: Judge) => discoverCached(db, judge, 40, start)],
  ])('hands the judge no more mail once %s is disconnected', async (_, run) => {
    for (const id of ['m1', 'm2']) {
      await db.insert(schema.gmailMessages).values({ ...rejection, id, receivedAt: start, fetchedAt: start });
    }
    await add('Acme');
    let asked = 0;
    const judge: Judge = async (email) => {
      asked++;
      await forgetAccount(db);
      return byWords(email);
    };

    await run(judge);

    expect(asked).toBe(1);
    expect(await emailIds()).toEqual([]);
  });

  it('stores the refresh token encrypted', async () => {
    const [account] = await db.select().from(schema.gmailAccount);
    expect(account.refreshToken).not.toContain('refresh-token');
    expect(unseal(account.refreshToken)).toBe('refresh-token');
    const [iv, tag, data] = seal('x').split('.');
    expect(() => unseal([iv, tag, `A${data}`].join('.'))).toThrow();
  });

  it('reads only what a health line needs, never the sealed refresh token', async () => {
    queries.length = 0;
    const row = await gmailHealthRow(db);
    expect(row).toMatchObject({ email: 'me@example.com', needsReauth: false, problem: '' });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/"email", "last_success_at", "needs_reauth", "problem"/);
    expect(queries[0]).not.toMatch(/refresh_token/);
  });

  it('gives Settings its two extra columns and still not the token', async () => {
    queries.length = 0;
    expect(await gmailSettingsRow(db)).toMatchObject({ email: 'me@example.com', lastRunAt: null, watchExpiresAt: null });
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^select "email", "last_success_at", "needs_reauth", "problem", "last_run_at", "watch_expires_at" from "gmail_account"/);
    expect(queries[0]).not.toMatch(/refresh_token/);
  });

  it('gives the sidebar when the last check ran and what stands in the way, in one query without the token', async () => {
    queries.length = 0;
    expect(await gmailCheck(db, start)).toEqual({ ranAt: null, ran: '', paused: null, reconnect: false, problem: '' });
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/refresh_token/);

    await db.update(schema.gmailAccount).set({ lastRunAt: start, pausedUntil: later(1), problem: 'Slow down.', needsReauth: true });
    expect(await gmailCheck(db, start)).toEqual({
      ranAt: start.getTime(), ran: clockTime(start), paused: { until: later(1).getTime(), at: clockTime(later(1)) },
      reconnect: true, problem: 'Slow down.',
    });
    expect(await gmailCheck(db, later(24 * 60))).toMatchObject({ paused: null });
    await db.delete(schema.gmailAccount);
    expect(await gmailCheck(db, start)).toBeNull();
  });

  it('never downloads or suggests the mail of an erased job again', async () => {
    const jobId = await add('Acme');
    const gmail = fakeGmail(['m1']);
    await syncGmail(db, () => gmail.client, { ...quick, now: start });
    expect((await getJob(db, jobId))!.events).toHaveLength(1);
    expect(await db.$count(schema.emails, eq(schema.emails.jobId, jobId))).toBe(1);

    await deleteJob(db, jobId);
    expect(await purgeJobs(db, [jobId], later(1))).toBe(1);

    expect(await emailIds()).toEqual([]);
    const kept = { id: 'm1', from: '', subject: '', text: '', erasedAt: later(1) };
    expect(await db.select().from(schema.gmailMessages)).toEqual([expect.objectContaining(kept)]);

    // Gmail lists the message again: after losing its history, and after a reconnect.
    gmail.forgetHistory();
    await syncGmail(db, () => gmail.client, { ...quick, now: later(2) });
    await forgetAccount(db);
    expect(await db.select().from(schema.gmailMessages)).toEqual([expect.objectContaining(kept)]);
    await saveAccount(db, 'me@example.com', 'refresh-token');
    await syncGmail(db, () => gmail.client, { ...quick, now: later(3) });
    await rematchCached(db, later(4));
    await discoverCached(db, byWords, 40, later(4));

    expect(gmail.downloads).toEqual(['m1']);
    expect(await emailIds()).toEqual([]);
    expect(await foundApplications(db)).toEqual([]);

    // The id goes with the rest of the cache, when Gmail is no longer searched that far back.
    await pruneExpired(db, later(366 * 24 * 60));
    expect(await db.select().from(schema.gmailMessages)).toEqual([]);
  });

  it('stores nothing under a job erased while its email was being judged', async () => {
    const jobId = await add('Acme');
    const judge: Judge = async (email) => {
      await deleteJob(db, jobId);
      await purgeJobs(db, [jobId]);
      return byWords(email);
    };

    await fileEmail(db, rejection, judge);

    expect(await emailIds()).toEqual([]);
  });

  it('writes nothing back to the cache for an email erased while the run was storing it', async () => {
    db.markSchemaMutating();
    await add('Acme');
    // Erases the message between the two writes the run makes for it.
    await db.execute(sql`create function erase_on_file() returns trigger language plpgsql as
      $$ begin update gmail_messages set erased_at = now() where id = new.id; return new; end $$`);
    await db.execute(sql`create trigger erase_on_file after insert on emails for each row execute function erase_on_file()`);

    await syncGmail(db, () => fakeGmail(['m1']).client, { ...quick, now: start });

    expect(await db.select().from(schema.gmailMessages)).toEqual([expect.objectContaining({ id: 'm1', from: '', text: '' })]);
  });
});
