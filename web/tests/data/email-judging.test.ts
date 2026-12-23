import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { acceptEmail, addFound, contradicts, discoverCached, fileEmail, foundApplications, pendingEmailCount, pendingEmails, rejudgePending, rematchCached } from '@/lib/emails';
import type { Judge, Verdict } from '@/lib/judge';
import { availableJudges, byWords, chooseJudge, chosenJudge, sortingSettings, storeSortingSettings } from '@/lib/judge';
import { emptyWordRules, ruleIssues, sanitizeWordRules, type WordRules } from '@/lib/word-rules';
import { findMeaning, isNoise } from '@/lib/keywords';
import { addJob, getJob, listJobs, markDeleted, setStatus } from '@/lib/jobs';
import { blank, dataSuite, rejection } from '../fixtures/data';

const { queries, db, add } = dataSuite();

describe('incoming email', () => {
  it('counts replies without selecting their contents', async () => {
    const id = await add('Acme');
    await fileEmail(db, rejection);
    await fileEmail(db, { ...rejection, id: 'm2' });
    await acceptEmail(db, 'm2', id, null);
    queries.length = 0;

    expect(await pendingEmailCount(db)).toBe(1);
    expect(queries).toEqual([expect.stringMatching(/^select count\(\*\)/i)]);
  });

  it('marks a reply whose saved excerpt stopped at the cap, and only that one', async () => {
    await add('Acme');
    const interview: Verdict = { kind: 'interview', phrase: '', judgedBy: 'test', confidence: 0.9, reason: '' };
    const judge: Judge = async () => interview;
    // The stored excerpt keeps 600 characters, so anything longer continues only in Gmail.
    await fileEmail(db, { ...rejection, id: 'long', text: 'We would like to invite you to an interview. '.repeat(20) }, judge);
    await fileEmail(db, { ...rejection, id: 'short', text: 'We would like to invite you to an interview.' }, judge);

    const replies = await pendingEmails(db);
    expect(replies.find((reply) => reply.id === 'long')!.excerpt).toHaveLength(600);
    expect(replies.find((reply) => reply.id === 'long')!.partial).toBe(true);
    expect(replies.find((reply) => reply.id === 'short')!.partial).toBe(false);
  });

  it('waits for the user before changing a status', async () => {
    const id = await add('Acme GmbH');
    expect(await fileEmail(db, rejection)).toBe('needs_review');
    expect((await pendingEmails(db))[0]).toMatchObject({ kind: 'rejected', jobId: id, phrase: 'für andere * entschieden' });
    expect((await getJob(db, id))!.job.status).toBe('applied');
    await acceptEmail(db, 'm1', id, 'rejected');
    const after = (await getJob(db, id))!;
    expect(after.job.status).toBe('rejected');
    expect(after.emails).toHaveLength(1);
    expect(await pendingEmails(db)).toEqual([]);
  });

  it('dates a confirmed reply by when it arrived, not when it was confirmed', async () => {
    const id = await add('Acme GmbH');
    await fileEmail(db, rejection);
    await acceptEmail(db, rejection.id, id, 'rejected');
    expect((await getJob(db, id))!.events).toContainEqual(
      expect.objectContaining({ status: 'rejected', at: rejection.receivedAt }),
    );
  });

  it('is stored once even if delivered twice', async () => {
    await add('Acme');
    await fileEmail(db, rejection);
    expect(await fileEmail(db, rejection)).toBe('duplicate');
  });

  it('keeps nothing about companies not on the list', async () => {
    expect(await fileEmail(db, rejection)).toBe('no_match');
    expect(await db.select().from(schema.emails)).toEqual([]);
  });

  it('files a receipt quietly when the job is already marked as applied', async () => {
    await add('Acme');
    expect(await fileEmail(db, { ...rejection, text: 'Vielen Dank für Ihre Bewerbung.' })).toBe('linked');
  });

  it('shows an email with no known phrase only when the company sent it', async () => {
    await add('Acme');
    expect(await fileEmail(db, { ...rejection, id: 'a', text: 'Hallo' })).toBe('needs_review');
    expect(await fileEmail(db, { ...rejection, id: 'b', from: 'news@other.de', text: 'Acme is in the news' })).toBe('no_match');
  });

  it('uses the role to choose between two jobs at one company', async () => {
    await add('Acme', 'Data Analyst');
    const id = await add('Acme', 'Frontend Developer (m/w/d)');
    await fileEmail(db, { ...rejection, id: 'a', subject: 'Frontend Developer' });
    await fileEmail(db, { ...rejection, id: 'b' });
    const byId = new Map((await pendingEmails(db)).map((e) => [e.id, e.jobId]));
    expect(byId.get('a')).toBe(id);
    expect(byId.get('b')).toBeNull();
  });

  it('does not match part of a word, or a job title saved as the company', async () => {
    await add('Acm');
    await add('Senior Engineer', 'Senior Engineer – Backend');
    expect(await fileEmail(db, { ...rejection, subject: 'Senior Engineer' })).toBe('no_match');
  });
});

describe('judging emails with a model', () => {
  const asked: string[] = [];
  const model = (verdict: Partial<Verdict> | Error): Judge => async (email) => {
    asked.push(email.subject);
    if (verdict instanceof Error) throw verdict;
    return { kind: 'rejected', phrase: '', judgedBy: 'test-model', confidence: 0.9, reason: '', ...verdict };
  };
  beforeEach(() => {
    asked.length = 0;
  });

  it('files what the model decided, and how sure it was', async () => {
    await add('Acme');
    const plain = { ...rejection, text: 'Thanks for your time. We went with someone else.' };
    expect(await fileEmail(db, plain, model({ reason: 'Went with someone else.' }))).toBe('needs_review');
    expect(await db.select().from(schema.emails).where(eq(schema.emails.id, rejection.id))).toMatchObject([
      { state: 'pending', kind: 'rejected', judgedBy: 'test-model', confidence: 0.9 },
    ]);
  });

  it('only asks the model about emails that name a company on the list', async () => {
    await add('Globex');
    expect(await fileEmail(db, rejection, model({}))).toBe('no_match');
    expect(asked).toEqual([]);
  });

  it('sets aside emails the model calls unrelated, and does not ask again', async () => {
    await add('Acme');
    const newsletter = { ...rejection, subject: 'Acme news', text: 'Our product update for December.' };
    expect(await fileEmail(db, newsletter, model({ kind: 'unrelated' }))).toBe('dismissed');
    expect(await pendingEmails(db)).toEqual([]);
    expect(await fileEmail(db, newsletter, model({}))).toBe('duplicate');
    expect(asked).toHaveLength(1);
  });

  it('flags a reply when word matching reads it differently, and never files it quietly', async () => {
    await add('Acme');
    expect(await fileEmail(db, rejection, model({ kind: 'received' }))).toBe('needs_review');
    const [email] = await pendingEmails(db);
    expect(email).toMatchObject({ kind: 'received', wordsKind: 'rejected', phrase: 'für andere * entschieden' });
    expect(contradicts(email)).toBe(true);
  });

  it('shows a reply the model calls unrelated when word matching found a meaning in it', async () => {
    await add('Acme');
    expect(await fileEmail(db, rejection, model({ kind: 'unrelated' }))).toBe('needs_review');
    expect(contradicts((await pendingEmails(db))[0])).toBe(true);
  });

  it('does not flag a reply when word matching found nothing', async () => {
    await add('Acme');
    const plain = { ...rejection, text: 'We went with someone else.' };
    await fileEmail(db, plain, model({}));
    expect(contradicts((await pendingEmails(db))[0])).toBe(false);
  });

  it('asks the model again about replies still waiting, without deciding them', async () => {
    await add('Acme');
    await fileEmail(db, rejection);
    const [result] = await rejudgePending(db, model({ kind: 'interview', confidence: 0.8 }));
    expect(result).toMatchObject({ before: 'rejected', verdict: 'interview', wordsKind: 'rejected' });
    const [email] = await db.select().from(schema.emails).where(eq(schema.emails.id, rejection.id));
    expect(email).toMatchObject({ kind: 'interview', judgedBy: 'test-model', confidence: 0.8, state: 'pending' });
    expect(contradicts(email)).toBe(true);
  });

  it('neither files automated mail nor asks the model about it', async () => {
    await add('Acme');
    const nudge = { ...rejection, from: 'notifications@app.instaffo.com', subject: 'Acme is still waiting for your reply' };
    expect(await fileEmail(db, nudge, model({ kind: 'interview' }))).toBe('no_match');
    expect(await fileEmail(db, { ...nudge, id: 'm2' }, model({ kind: 'interview' }), { discover: true })).toBe('no_match');
    expect(asked).toEqual([]);
    expect(await db.select().from(schema.emails)).toEqual([]);
  });

  it('does not file cached or earlier found noise as a reply when its company is added', async () => {
    const noise = { from: 'digest@example.com', subject: 'Your application at Initech', receivedAt: new Date('2026-12-01') };
    await db.insert(schema.gmailMessages).values({ ...noise, id: 'cached', text: 'Thank you for applying.', fetchedAt: noise.receivedAt });
    await db.insert(schema.emails).values({ ...noise, id: 'old', excerpt: '', kind: 'received', phrase: '', company: 'Initech', state: 'found' });
    await add('Initech');
    expect(await rematchCached(db, new Date('2026-12-02'), model({}))).toBe(0);
    expect(asked).toEqual([]);
    expect(await pendingEmails(db)).toEqual([]);
  });

  it('uses word matching when the model cannot be reached', async () => {
    await add('Acme');
    expect(await fileEmail(db, rejection, model(new Error('offline')))).toBe('needs_review');
    expect(await db.select().from(schema.emails).where(eq(schema.emails.id, rejection.id))).toMatchObject([
      { state: 'pending', kind: 'rejected', judgedBy: '', phrase: 'für andere * entschieden' },
    ]);
  });

  it('offers a model only when its key is set', () => {
    expect(availableJudges({}).map((j) => j.name)).toEqual(['words']);
    const withKey = availableJudges({ TYPESAFE_API_KEY: 'k' });
    expect(withKey.map((j) => j.name)).toEqual(['words', 'jev']);
    expect(availableJudges({ OPENCODE_API_KEY: 'k', AI_MODEL: 'some-model' }).map((j) => j.name)).toEqual(['words', 'jev', 'chat']);
  });

  it('remembers the choice made in Settings', async () => {
    expect(await chosenJudge(db)).toBe('words');
    await chooseJudge(db, 'jev');
    expect(await chosenJudge(db)).toBe('jev');
  });

  const keys = { TYPESAFE_API_KEY: 'k' };
  const rules = (change: Partial<Omit<WordRules, 'watch'>> & { watch?: Partial<WordRules['watch']> } = {}): WordRules => {
    const empty = emptyWordRules();
    return { ...empty, ...change, watch: { ...empty.watch, ...change.watch } };
  };
  const save = (change: { judge?: string; wordMatchingEnabled?: boolean; wordRules?: WordRules }) =>
    storeSortingSettings(db, { judge: 'jev', wordMatchingEnabled: true, wordRules: rules(), ...change }, keys);
  const aiOnly = () => save({ wordMatchingEnabled: false });

  it('starts with word matching on and no rules of the owner’s', async () => {
    const defaults = { judge: 'words', wordMatchingEnabled: true, wordRules: emptyWordRules() };
    // The row an earlier migration made, which the new columns were added to.
    expect(await db.$count(schema.appSettings)).toBe(1);
    expect(await sortingSettings(db)).toEqual(defaults);
    await db.delete(schema.appSettings);
    expect(await sortingSettings(db)).toEqual(defaults);
  });

  it('refuses to turn both sorters off, and keeps what was saved', async () => {
    await save({ wordRules: rules({ excludePhrases: ['Zusage'] }) });
    const before = await sortingSettings(db);
    expect(await save({ judge: 'words', wordMatchingEnabled: false })).toMatchObject({ ok: false, message: expect.stringContaining('Keep word matching') });
    expect(await sortingSettings(db)).toEqual(before);
  });

  it('has the database refuse both sorters off too', async () => {
    const violation = { cause: { constraint: 'app_settings_one_sorter' } };
    await expect(db.update(schema.appSettings).set({ wordMatchingEnabled: false })).rejects.toMatchObject(violation);
    await aiOnly();
    await expect(db.update(schema.appSettings).set({ judge: 'words' })).rejects.toMatchObject(violation);
    // Choosing no model turns word matching back on rather than leaving nothing.
    await chooseJudge(db, 'words');
    expect(await sortingSettings(db)).toMatchObject({ judge: 'words', wordMatchingEnabled: true });
  });

  it('refuses a model this server has no key for', async () => {
    const result = await storeSortingSettings(db, { judge: 'chat', wordMatchingEnabled: false, wordRules: rules() }, keys);
    expect(result).toMatchObject({ ok: false });
    expect(await chosenJudge(db)).toBe('words');
  });

  it('lets the model sort alone: no word reading and no dispute', async () => {
    await aiOnly();
    await add('Acme');
    expect(await fileEmail(db, rejection, model({ kind: 'received' }))).toBe('linked');
    const [email] = await db.select().from(schema.emails);
    expect(email).toMatchObject({ kind: 'received', phrase: '', wordsKind: null, state: 'accepted' });
    expect(contradicts(email)).toBe(false);
  });

  it('leaves a reply unsorted when the model sorting alone fails, even one only mentioning the company', async () => {
    await aiOnly();
    await add('Acme Labs');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const viaAts = { ...rejection, from: 'noreply@ats.example', text: `Acme Labs: ${rejection.text}` };
    expect(await fileEmail(db, viaAts, model(new Error('offline')))).toBe('needs_review');
    expect(log).toHaveBeenCalledWith('The AI judge failed, leaving the email unsorted:', 'offline');
    log.mockRestore();
    expect((await pendingEmails(db))[0]).toMatchObject({
      kind: 'unsorted', phrase: '', wordsKind: null, reason: 'The AI model couldn’t be reached, so this wasn’t sorted.',
    });
  });

  it('keeps word matching on when the model chosen to sort alone has lost its key', async () => {
    await aiOnly();
    await add('Acme');
    expect(await fileEmail(db, rejection, byWords)).toBe('needs_review');
    expect((await pendingEmails(db))[0]).toMatchObject({ kind: 'rejected', wordsKind: 'rejected' });
  });

  it('lets the owner’s phrases decide when the model fails', async () => {
    await save({ wordRules: rules({ watch: { offer: ['welcome aboard'] } }) });
    await add('Acme');
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await fileEmail(db, { ...rejection, text: 'Welcome aboard!' }, model(new Error('offline')));
    log.mockRestore();
    expect((await pendingEmails(db))[0]).toMatchObject({ kind: 'offer', phrase: 'welcome aboard' });
  });

  it.each([
    ['C++', 'We picked a C++ expert.', true],
    ['C++', 'We picked a C expert.', false],
    ['C#', 'We need C# here.', true],
    ['C#', 'We need C++ here.', false],
    ['(m/w/d)', 'Entwickler (m/w/d) gesucht', true],
    ['[brackets]', 'see brackets below', true],
    ['.*', 'anything at all', false],
    ['a|b', 'b', false],
    ['(unclosed', 'still unclosed', true],
    ['Zuschlag', 'Du bekommst den ZUSCHLAG!', true],
    ['hire', 'hired yesterday', false],
  ])('matches the watch phrase %s literally in “%s”: %s', (phrase, text, hit) => {
    expect(!!findMeaning(text, '', rules({ watch: { offer: [phrase] } }))).toBe(hit);
  });

  it('checks the owner’s phrases in the same order: rejections first', () => {
    const own = rules({ watch: { offer: ['good news'], rejection: ['position closed'] } });
    expect(findMeaning('Good news: position closed.', '', own)).toEqual({ meaning: 'rejected', phrase: 'position closed' });
    expect(findMeaning('Vertragsangebot. Position closed.', '', own)?.meaning).toBe('rejected');
  });

  it.each([
    ['Zusage', 'Du erhältst deine Zusage.', undefined],
    ['coding challenge', 'Here is your coding challenge.', undefined],
    ['leider * absagen', 'Leider müssen wir dir absagen.', undefined],
    // Only the excluded words are silenced, not a longer phrase that says something else.
    ['Zusage', 'Wir können dir leider keine Zusage geben.', 'rejected'],
    ['schnelle Zusage', 'Bei uns gibt es eine schnelle Zusage.', undefined],
    ['schnelle Zusage', 'Eine schnelle Zusage versprachen wir. Hier ist deine Zusage.', 'offer'],
    ['teams schedule a call', 'Our teams schedule a call.', undefined],
  ])('excluding %s reads “%s” as %s', (phrase, text, meaning) => {
    expect(findMeaning(text, '', rules({ excludePhrases: [phrase] }))?.meaning).toBe(meaning);
  });

  it('excludes the owner’s own watch phrases too', () => {
    const own = rules({ watch: { offer: ['welcome'] }, excludePhrases: ['welcome to our newsletter'] });
    expect(findMeaning('Welcome to our newsletter', '', own)).toBeUndefined();
    expect(findMeaning('Welcome!', '', own)?.meaning).toBe('offer');
  });

  it.each([
    ['news@acme.de', 'Acme <News@ACME.de>', true],
    ['news@acme.de', 'jobs@acme.de', false],
    ['acme.de', 'jobs@acme.de', true],
    ['acme.de', 'jobs@mail.acme.de', true],
    ['acme.de', 'jobs@notacme.de', false],
    ['acme.de', 'jobs@acme.de.evil.example', false],
  ])('ignoring %s drops mail from %s: %s', (entry, from, dropped) => {
    expect(isNoise({ from, subject: 'Ihre Bewerbung' }, rules({ ignoreSenders: [entry] }))).toBe(dropped);
  });

  it('neither files nor asks the model about mail from an ignored sender, on any path', async () => {
    await add('Acme');
    await fileEmail(db, rejection, model({}));
    await save({ wordRules: rules({ ignoreSenders: ['@acme.de'] }) });
    asked.length = 0;
    expect(await fileEmail(db, { ...rejection, id: 'm2' }, model({}), { discover: true })).toBe('no_match');
    expect(await rejudgePending(db, model({ kind: 'offer' }))).toEqual([]);
    const at = new Date('2026-12-01');
    await db.insert(schema.gmailMessages).values({ ...rejection, id: 'm3', fetchedAt: at, receivedAt: at });
    expect(await rematchCached(db, new Date('2026-12-02'), model({}))).toBe(0);
    await discoverCached(db, model({}), 40, new Date('2026-12-02'));
    expect(asked).toEqual([]);
    expect(await db.$count(schema.emails)).toBe(1);
  });

  it('applies the owner’s saved rules to cached mail', async () => {
    await save({ judge: 'words', wordRules: rules({ watch: { interview: ['pick a slot'] } }) });
    const at = new Date('2026-12-01');
    await db.insert(schema.gmailMessages).values({
      id: 'slot', from: 'bot@ats.example', subject: 'Acme', text: 'Please pick a slot.', fetchedAt: at, receivedAt: at,
    });
    await add('Acme');
    expect(await rematchCached(db, new Date('2026-12-02'))).toBe(1);
    expect((await pendingEmails(db))[0]).toMatchObject({ kind: 'interview', phrase: 'pick a slot' });
  });

  it('asks the model alone again about waiting replies, clearing the old word reading', async () => {
    await add('Acme');
    await fileEmail(db, rejection);
    await aiOnly();
    await rejudgePending(db, model({ kind: 'interview' }));
    expect((await pendingEmails(db))[0]).toMatchObject({ kind: 'interview', phrase: '', wordsKind: null });
  });

  it('cleans the rules before storing them', async () => {
    const messy = rules({
      watch: { offer: ['  Welcome\u0000 aboard ', 'welcome ABOARD', '', '+++', 'Zu\u00adsage'] },
      ignoreSenders: ['Jobs <News@Acme.de>', '@Example.ORG', 'com', 'not an address', 'news@acme.de'],
    });
    expect(sanitizeWordRules(messy)).toEqual(rules({
      watch: { offer: ['Welcome aboard', 'Zusage'] },
      ignoreSenders: ['news@acme.de', 'example.org'],
    }));
    const many = Array.from({ length: 60 }, (_, i) => `phrase ${i}`);
    const bounded = sanitizeWordRules({ excludePhrases: [...many, 7], watch: { offer: ['x'.repeat(500)] } });
    expect(bounded.excludePhrases).toHaveLength(50);
    expect(bounded.watch.offer).toEqual(['x'.repeat(120)]);
    for (const damaged of [null, 'text', { watch: 'no', ignoreSenders: {} }]) {
      expect(sanitizeWordRules(damaged)).toEqual(emptyWordRules());
    }
  });

  it('refuses a save that would have to drop something the owner typed', async () => {
    const tooMany = Array.from({ length: 51 }, (_, i) => `phrase ${i}`);
    const bad = rules({ watch: { offer: tooMany, received: ['x'.repeat(121)] }, excludePhrases: ['???'], ignoreSenders: ['com'] });
    expect(Object.keys(ruleIssues(bad)).sort()).toEqual(['excludePhrases', 'ignoreSenders', 'offer', 'received']);
    expect(await save({ wordRules: bad })).toMatchObject({ ok: false, issues: { ignoreSenders: expect.stringContaining('“com”') } });
    expect(await sortingSettings(db)).toMatchObject({ judge: 'words', wordRules: emptyWordRules() });
    // Blank lines and repeats are not worth refusing.
    expect(await save({ wordRules: rules({ excludePhrases: ['', 'Zusage', 'zusage'] }) })).toMatchObject({ ok: true });
    expect((await sortingSettings(db)).wordRules.excludePhrases).toEqual(['Zusage']);
  });
});


describe('mail matching rules', () => {
  // eslint-disable-next-line jobfill/no-day-timestamp-string -- a fixture pinned to 09:00 UTC on that day, not a stored day moment
  const at = (day: string) => new Date(`${day}T09:00:00Z`);
  const interview: Verdict = { kind: 'interview', phrase: '', judgedBy: 'test-model', confidence: 0.9, reason: '' };
  const asked = (model: Judge) => {
    const calls: string[] = [];
    const judge: Judge = async (email) => {
      calls.push(email.from);
      return model(email);
    };
    return { calls, judge };
  };
  const failingJudge: Judge = async () => {
    throw new Error('The model must not be called for unrelated mail.');
  };

  it('does not let a no-reply address, local part or subdomain claim Reply', async () => {
    await add('Reply');
    const email = (id: string, from: string, subject = 'Hello', text = 'Shall we talk on Tuesday?') => ({
      id, from, subject, text, receivedAt: at('2026-11-01'),
    });
    expect(await fileEmail(db, email('noreply', 'no-reply@mail.x.com'), failingJudge)).toBe('no_match');
    expect(await fileEmail(db, email('local', 'do_not_reply@mail.x.com', 'Application update', 'A note.'), failingJudge)).toBe('no_match');
    expect(await fileEmail(db, email('subdomain', 'no-reply@reply.experteer.de', 'Application update', 'A note.'), failingJudge)).toBe('no_match');
    expect(await fileEmail(db, email('platform', 'inmail-hit-reply@linkedin.com', 'Application update', 'A note.'), failingJudge)).toBe('no_match');
    expect(await db.$count(schema.emails)).toBe(0);
  });

  it('matches the registrable domain label with a trailing suffix or two-part public suffix', async () => {
    const adesso = await add('Adesso');
    const acme = await add('Acme');
    expect(await fileEmail(db, {
      id: 'suffix', from: 'Adesso Group <jobs@adesso-group.com>', subject: 'Application update',
      text: 'We would like to invite you to an interview.', receivedAt: at('2026-11-01'),
    }, byWords)).toBe('needs_review');
    expect(await fileEmail(db, {
      id: 'couk', from: 'Acme <jobs@acme.co.uk>', subject: 'Application update',
      text: 'We would like to invite you to an interview.', receivedAt: at('2026-11-02'),
    }, byWords)).toBe('needs_review');
    const rows = Object.fromEntries((await db.select().from(schema.emails)).map((email) => [email.id, email.jobId]));
    expect(rows).toEqual({ suffix: adesso, couk: acme });
  });

  it('takes Personio-hosted mail for Acme, and names Personio only when the application says so', async () => {
    const acme = await add('Acme');
    const personio = await add('Personio');
    expect(await fileEmail(db, {
      id: 'hosted', from: 'Example Person <acme-jobs@m.personio.de>', subject: 'Deine Bewerbung',
      text: 'Vielen Dank für Ihre Bewerbung.', receivedAt: at('2026-11-01'),
    }, byWords)).toBe('linked');
    expect(await fileEmail(db, {
      id: 'personio', from: 'Personio <jobs@personio.de>', subject: 'Ihre Bewerbung bei Personio',
      text: 'Vielen Dank für Ihre Bewerbung.', receivedAt: at('2026-11-02'),
    }, byWords)).toBe('linked');
    const rows = Object.fromEntries((await db.select().from(schema.emails)).map((email) => [email.id, email.jobId]));
    expect(rows).toEqual({ hosted: acme, personio });
  });

  it('reads Concept Reply from the display name, never Reply, and ignores a person from Stepstone', async () => {
    const reply = await add('Reply');
    const concept = await add('Concept Reply');
    expect(await fileEmail(db, {
      id: 'team', from: 'Concept Reply GmbH Recruiting Team <no-reply@news.example>', subject: 'Application update',
      text: 'We would like to invite you to an interview.', receivedAt: at('2026-11-01'),
    }, byWords)).toBe('needs_review');
    expect(await fileEmail(db, {
      id: 'person', from: 'Emma Jacobs from Stepstone <emma@stepstone.de>', subject: 'Ihre Bewerbung',
      text: 'Ein kurzes Update.', receivedAt: at('2026-11-02'),
    }, byWords)).toBe('no_match');
    const rows = Object.fromEntries((await db.select().from(schema.emails)).map((email) => [email.id, email.jobId]));
    expect(rows).toEqual({ team: concept });
    expect(rows.team).not.toBe(reply);
  });

  it('takes the company from an applicant system subdomain slug, not the system', async () => {
    const iqm = await add('IQM');
    await add('Teamtailor');
    expect(await fileEmail(db, {
      id: 'slug', from: 'Example Person <no-reply@iqm.teamtailor-mail.com>', subject: 'Application update',
      text: 'We would like to invite you to an interview.', receivedAt: at('2026-11-01'),
    }, byWords)).toBe('needs_review');
    expect((await db.select().from(schema.emails))[0]).toMatchObject({ id: 'slug', jobId: iqm });
  });

  it('lets a stated employer win over the sender and over another company named in the body', async () => {
    const reply = await add('Reply');
    const annapurna = await add('Annapurna');
    const doctario = await add('Doctario GmbH');
    expect(await fileEmail(db, {
      id: 'stated', from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Alex, your application was sent to Doctario GmbH',
      text: 'Annapurna has more roles too. We would like to invite you to an interview.',
      receivedAt: at('2026-11-01'),
    }, byWords)).toBe('needs_review');
    expect((await db.select().from(schema.emails))[0]).toMatchObject({ id: 'stated', jobId: doctario });
    expect(await db.$count(schema.emails, eq(schema.emails.jobId, reply))).toBe(0);
    expect(await db.$count(schema.emails, eq(schema.emails.jobId, annapurna))).toBe(0);
  });

  it('discovers a stated employer not on the board instead of matching another employer in the body', async () => {
    const annapurna = await add('Annapurna');
    expect(await fileEmail(db, {
      id: 'found', from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Alex, your application was sent to Vinlivt GmbH',
      text: 'Thank you for applying to Vinlivt GmbH! Annapurna has roles too.',
      receivedAt: at('2026-11-01'),
    }, byWords, { discover: true })).toBe('found');
    const [email] = await db.select().from(schema.emails);
    expect(email).toMatchObject({ id: 'found', state: 'found', jobId: null, company: 'Vinlivt GmbH' });
    expect(email!.jobId).not.toBe(annapurna);
    expect(await foundApplications(db)).toMatchObject([{ company: 'Vinlivt GmbH', ids: ['found'] }]);
  });

  it('matches names after legal forms, umlauts and spaces, and leading whole words', async () => {
    const procure = await add('ProcureAI');
    const titanom = await add('Titanom Solutions');
    expect(await fileEmail(db, {
      id: 'procure', from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Your application was sent to Procure Ai',
      text: 'We would like to invite you to an interview.', receivedAt: at('2026-11-01'),
    }, byWords)).toBe('needs_review');
    expect(await fileEmail(db, {
      id: 'titanom', from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Your application was sent to Titanom',
      text: 'We would like to invite you to an interview.', receivedAt: at('2026-11-02'),
    }, byWords)).toBe('needs_review');
    const rows = Object.fromEntries((await db.select().from(schema.emails)).map((email) => [email.id, email.jobId]));
    expect(rows).toEqual({ procure, titanom });
  });

  it('matches two-word companies in the body, but never one-word companies from running text', async () => {
    const multi = await add('Titanom Solutions');
    const acme = await add('Acme');
    const { calls, judge } = asked(async () => interview);
    expect(await fileEmail(db, {
      id: 'multi', from: 'News <news@other.example>', subject: 'Update',
      text: 'We spoke about Titanom Solutions today.', receivedAt: at('2026-11-01'),
    }, judge)).toBe('needs_review');
    expect((await db.select().from(schema.emails))[0]).toMatchObject({ id: 'multi', jobId: multi });
    expect(calls).toHaveLength(1);
    expect(await fileEmail(db, {
      id: 'one', from: 'News <news@other.example>', subject: 'Update',
      text: 'Acme is in the news today.', receivedAt: at('2026-11-02'),
    }, failingJudge)).toBe('no_match');
    expect(await db.$count(schema.emails, eq(schema.emails.jobId, acme))).toBe(0);
  });

  it('matches a one-word company in the subject only as written with a capital, unless it is an ordinary word', async () => {
    const skalar = await add('Skalar');
    await add('Reply');
    const { calls, judge } = asked(async () => interview);
    expect(await fileEmail(db, {
      id: 'exact', from: 'News <news@other.example>', subject: 'Skalar update',
      text: 'A short note.', receivedAt: at('2026-11-01'),
    }, judge)).toBe('needs_review');
    expect((await db.select().from(schema.emails))[0]).toMatchObject({ id: 'exact', jobId: skalar });
    expect(calls).toHaveLength(1);
    expect(await fileEmail(db, {
      id: 'lower', from: 'News <news@other.example>', subject: 'skalar update',
      text: 'A short note.', receivedAt: at('2026-11-02'),
    }, failingJudge)).toBe('no_match');
    expect(await fileEmail(db, {
      id: 'ordinary', from: 'News <news@other.example>', subject: 'Reply update',
      text: 'A short note.', receivedAt: at('2026-11-03'),
    }, failingJudge)).toBe('no_match');
    expect(await db.$count(schema.emails)).toBe(1);
  });

  it('never asks the model about automated mail without job wording, but files a person at the company', async () => {
    const acme = await add('Acme');
    const automated = [
      'no-reply@other.example', 'noreply@other.example', 'do_not_reply@other.example', 'notifications@other.example',
      'mailer-daemon@other.example', 'updates@other.example', 'digest@other.example',
    ];
    for (const [index, address] of automated.entries()) {
      expect(await fileEmail(db, {
        id: `auto-${index}`, from: `Other <${address}>`, subject: 'Hello',
        text: 'Shall we talk on Tuesday?', receivedAt: at('2026-11-01'),
      }, failingJudge)).toBe('no_match');
    }
    expect(await db.$count(schema.emails)).toBe(0);

    const { calls, judge } = asked(async () => interview);
    expect(await fileEmail(db, {
      id: 'person', from: 'Alex Beispiel <alex@acme.de>', subject: 'Hello',
      text: 'Shall we talk on Tuesday?', receivedAt: at('2026-11-02'),
    }, judge)).toBe('needs_review');
    expect(calls).toEqual(['Alex Beispiel <alex@acme.de>']);
    expect((await db.select().from(schema.emails))[0]).toMatchObject({ id: 'person', jobId: acme });
    // Automated mail that does carry job wording is still filed.
    expect(await fileEmail(db, {
      id: 'job-wording', from: 'Acme <no-reply@acme.de>', subject: 'Your interview',
      text: 'Can we schedule a call?', receivedAt: at('2026-11-03'),
    }, byWords)).toBe('needs_review');
  });

  it('never asks a model again about automated pending mail without job wording', async () => {
    const acme = await add('Acme');
    await db.insert(schema.emails).values({
      id: 'robot', jobId: acme, from: 'no-reply@acme.de', subject: 'Hello',
      excerpt: 'Shall we talk on Tuesday?', receivedAt: at('2026-11-01'), kind: 'unsorted', phrase: '', state: 'pending',
    });
    const { calls, judge } = asked(async () => interview);
    expect(await rejudgePending(db, judge)).toEqual([]);
    expect(calls).toEqual([]);
    expect((await db.select().from(schema.emails))[0]).toMatchObject({
      id: 'robot', state: 'pending', kind: 'unsorted',
    });
  });

  it('turns a receipt after an older application into a new found application, not a quiet reply', async () => {
    const old = (await addJob(db, {
      ...blank, company: 'Acme', title: 'Developer', appliedAt: at('2026-09-01'),
    }, 'applied')).id;
    await setStatus(db, old, 'rejected', at('2026-10-01'));
    const before = (await getJob(db, old))!;
    expect(await fileEmail(db, {
      id: 'receipt', from: 'HR <jobs@acme.de>', subject: 'Ihre Bewerbung',
      text: 'Vielen Dank für Ihre Bewerbung.', receivedAt: at('2026-11-01'),
    }, byWords)).toBe('found');
    expect((await db.select().from(schema.emails))[0]).toMatchObject({
      id: 'receipt', state: 'found', jobId: null, company: 'Acme', kind: 'received',
    });
    expect((await getJob(db, old))!.job).toEqual(before.job);
    expect((await getJob(db, old))!.events).toEqual(before.events);
  });

  it.each([
    ['applied 7 days before the receipt', '2026-10-25', 'pending', 'needs_review'],
    ['saved with no applied date', null, 'saved', 'needs_review'],
  ])('keeps a receipt for a job %s under that job', async (_, appliedAt, status, outcome) => {
    const job = (await addJob(db, {
      ...blank, company: 'Beta', title: 'Developer', appliedAt: appliedAt ? at(appliedAt) : null,
    }, status as 'applied' | 'saved')).id;
    expect(await fileEmail(db, {
      id: 'receipt', from: 'HR <jobs@beta.de>', subject: 'Ihre Bewerbung',
      text: 'Vielen Dank für Ihre Bewerbung.', receivedAt: at('2026-11-01'),
    }, byWords)).toBe(outcome);
    expect((await db.select().from(schema.emails))[0]).toMatchObject({ state: 'pending', jobId: job });
  });

  it('turns a found application into a reply once a job at its one-word company is added', async () => {
    await db.insert(schema.emails).values({
      id: 'found-interview', from: 'HR <jobs@example.de>', subject: 'Interview', excerpt: 'Brightmoor',
      receivedAt: at('2026-11-01'), kind: 'interview', phrase: '', company: 'Brightmoor', role: 'Developer', state: 'found',
    });
    const job = await add('Brightmoor');
    expect(await rematchCached(db, at('2026-12-02'))).toBe(1);
    expect((await db.select().from(schema.emails))[0]).toMatchObject({ jobId: job, state: 'pending' });
  });

  it('does not turn a found receipt into a reply to an old job when rematching cached mail', async () => {
    const old = (await addJob(db, {
      ...blank, company: 'Acme', title: 'Developer', appliedAt: at('2026-09-01'),
    }, 'applied')).id;
    await db.insert(schema.emails).values({
      id: 'found-receipt', from: 'HR <jobs@acme.de>', subject: 'Thanks', excerpt: 'Acme',
      receivedAt: at('2026-11-01'), kind: 'received', phrase: '', company: 'Acme', role: 'Developer', state: 'found',
    });
    expect(await rematchCached(db, at('2026-12-02'))).toBe(0);
    expect((await db.select().from(schema.emails))[0]).toMatchObject({ state: 'found', jobId: null });
    expect((await getJob(db, old))!.job.status).toBe('applied');
  });

  it('claims only Reply mail when a job at Reply is added to rematching', async () => {
    const reply = await add('Reply');
    const receivedAt = at('2026-11-20');
    await db.insert(schema.gmailMessages).values([
      {
        id: 'domain', from: 'Jobs <job@reply.de>', subject: 'Ihre Bewerbung',
        text: 'Wir haben uns für andere Kandidaten entschieden.', receivedAt, fetchedAt: receivedAt,
      },
      { id: 'personal', from: 'no-reply@mail.x.com', subject: 'Hello', text: 'Shall we talk on Tuesday?', receivedAt, fetchedAt: receivedAt },
      { id: 'subdomain', from: 'no-reply@reply.experteer.de', subject: 'Application update', text: 'A note.', receivedAt, fetchedAt: receivedAt },
      { id: 'body', from: 'News <news@other.example>', subject: 'Newsletter', text: 'Please reply to this note.', receivedAt, fetchedAt: receivedAt },
    ]);
    const { calls, judge } = asked(async (email) => byWords(email));
    expect(await rematchCached(db, at('2026-12-02'), judge)).toBe(1);
    const rows = await db.select().from(schema.emails);
    expect(rows.map((email) => [email.id, email.jobId])).toEqual([['domain', reply]]);
    expect(calls).toEqual(['Jobs <job@reply.de>']);
  });

  it('groups two receipts for one new application by company instead of offering two', async () => {
    await addJob(db, {
      ...blank, company: 'Doctario', title: 'Developer', appliedAt: at('2026-09-01'),
    }, 'applied');
    expect(await fileEmail(db, {
      id: 'linkedin', from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Your application was sent to Doctario GmbH',
      text: 'Thank you for applying to Doctario GmbH!', receivedAt: at('2026-11-01'),
    }, byWords)).toBe('found');
    expect(await fileEmail(db, {
      id: 'workable', from: 'Doctario <no-reply@workablemail.com>',
      subject: 'Thank you for applying',
      text: 'We received your application for the Developer role.', receivedAt: at('2026-11-02'),
    }, byWords)).toBe('found');
    expect(await foundApplications(db)).toMatchObject([{ company: 'Doctario GmbH', ids: ['linkedin', 'workable'] }]);
  });

  it('adds a found re-application as a second job at the same company and role', async () => {
    const old = (await addJob(db, {
      ...blank, company: 'Acme', title: 'Developer', appliedAt: at('2026-09-01'),
    }, 'applied')).id;
    await db.insert(schema.emails).values({
      id: 'reapp', from: 'HR <jobs@acme.de>', subject: 'Thanks', excerpt: 'Vielen Dank für Ihre Bewerbung.',
      receivedAt: at('2026-11-01'), kind: 'received', phrase: '', company: 'Acme', role: 'Developer', state: 'found',
    });
    const second = await addFound(db, ['reapp'], 'Acme', 'Developer');
    expect(second).toBeTruthy();
    expect(second).not.toBe(old);
    expect((await getJob(db, second!))!.job).toMatchObject({ company: 'Acme', title: 'Developer' });
    expect(await listJobs(db)).toHaveLength(2);
  });

  describe('adding found mail that names no role', () => {
    const found = (id: string, kind: 'received' | 'interview' | 'rejected', receivedAt: Date, role = '') => db.insert(schema.emails).values({
      id, from: 'Instaffo <notifications@app.instaffo.com>', subject: 'Acme GmbH wants to meet you', excerpt: '',
      receivedAt, kind, phrase: '', company: 'Acme GmbH', role, state: 'found',
    });
    const applied = async (title: string, day: string) => (await addJob(db, {
      ...blank, company: 'Acme', title, appliedAt: at(day),
    }, 'applied', undefined, true)).id;

    it('joins the one application at that company, and moves it on', async () => {
      const job = await applied('Developer', '2026-09-19');
      await found('met', 'interview', at('2026-10-20'));
      expect(await addFound(db, ['met'], 'Acme GmbH', ' ')).toBe(job);
      expect(await listJobs(db)).toHaveLength(1);
      expect((await getJob(db, job))!.job).toMatchObject({ title: 'Developer', status: 'interviewing' });
    });

    it('makes one job of two such mails added one after the other', async () => {
      await found('first', 'interview', at('2026-09-29'));
      await found('second', 'interview', at('2026-10-20'));
      const job = await addFound(db, ['first'], 'Acme GmbH', '');
      expect(await addFound(db, ['second'], 'Acme GmbH', '')).toBe(job);
      expect(await listJobs(db)).toHaveLength(1);
    });

    it('stays a new application when it is a receipt sent more than 14 days later', async () => {
      const job = await applied('Developer', '2026-09-01');
      await found('again', 'received', at('2026-11-01'));
      expect(await addFound(db, ['again'], 'Acme GmbH', '')).not.toBe(job);
      expect(await listJobs(db)).toHaveLength(2);
    });

    it('does not guess between two applications, or touch one in Trash', async () => {
      const first = await applied('Developer', '2026-09-19');
      const second = await applied('Designer', '2026-09-20');
      await found('which', 'rejected', at('2026-09-29'));
      const added = await addFound(db, ['which'], 'Acme GmbH', '');
      expect([first, second]).not.toContain(added);
      for (const id of [first, second]) expect((await getJob(db, id))!.job.status).toBe('applied');
      for (const id of [first, second, added!]) await markDeleted(db, id, at('2026-09-30'));
      await found('late', 'interview', at('2026-09-30'));
      expect([first, second, added]).not.toContain(await addFound(db, ['late'], 'Acme GmbH', ''));
    });

    it('keeps mail from well before the application on the board as an application of its own', async () => {
      const job = await applied('Developer', '2026-09-19');
      await found('older', 'interview', at('2026-03-01'));
      expect(await addFound(db, ['older'], 'Acme GmbH', '')).not.toBe(job);
      expect((await getJob(db, job))!.emails).toEqual([]);
    });

    it('joins the same role too when the late mail is an answer, not a receipt', async () => {
      const job = await applied('Developer', '2026-09-01');
      await found('answer', 'interview', at('2026-11-01'), 'Developer');
      expect(await addFound(db, ['answer'], 'Acme', 'Developer')).toBe(job);
    });
  });

  it('accepts lowercase stated employers in explicit phrases, keeps capitals for loose ones, and lets stated ordinary words claim a job', async () => {
    const valuemize = await add('Valuemize');
    const eyeLevel = await add('Eye-Level Consulting GmbH');
    const develop = await add('Develop');
    const reply = await add('Reply');
    expect(await fileEmail(db, {
      id: 'lower-one', from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Slim, your application was sent to valuemize',
      text: 'We would like to invite you to an interview.', receivedAt: at('2026-11-01'),
    }, byWords)).toBe('needs_review');
    expect(await fileEmail(db, {
      id: 'lower-two', from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Slim, your application was sent to eye-level consulting GmbH',
      text: 'We would like to invite you to an interview.', receivedAt: at('2026-11-02'),
    }, byWords)).toBe('needs_review');
    expect(await fileEmail(db, {
      id: 'lower-develop', from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Your application to Full Stack Engineer at develop',
      text: 'Leider haben wir uns für andere Kandidaten entschieden.', receivedAt: at('2026-11-03'),
    }, byWords)).toBe('needs_review');
    expect(await fileEmail(db, {
      id: 'ordinary-stated', from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Slim, your application was sent to reply',
      text: 'We would like to invite you to an interview.', receivedAt: at('2026-11-04'),
    }, byWords)).toBe('needs_review');
    expect(await fileEmail(db, {
      id: 'loose-lower', from: 'News <news@other.example>',
      subject: 'Your interest in develop',
      text: 'A quick update.', receivedAt: at('2026-11-05'),
    }, failingJudge)).toBe('no_match');
    const rows = Object.fromEntries((await db.select().from(schema.emails)).map((email) => [email.id, email.jobId]));
    expect(rows).toEqual({
      'lower-one': valuemize, 'lower-two': eyeLevel, 'lower-develop': develop, 'ordinary-stated': reply,
    });
  });

  it('lets the sender own domain win over a stated employer, and ignores stated names shorter than three characters', async () => {
    const cara = await add('Cara');
    const ca = await add('C & A');
    expect(await fileEmail(db, {
      id: 'own-domain', from: 'Rowan X <rowan.x@cara.care>',
      subject: 'Slim, your application was sent to Vinlivt GmbH',
      text: 'We would like to invite you to an interview.', receivedAt: at('2026-11-01'),
    }, byWords)).toBe('needs_review');
    expect(await fileEmail(db, {
      id: 'short-stated', from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Slim, your application was sent to Ca',
      text: 'We would like to invite you to an interview.', receivedAt: at('2026-11-02'),
    }, byWords)).toBe('no_match');
    const rows = Object.fromEntries((await db.select().from(schema.emails)).map((email) => [email.id, email.jobId]));
    expect(rows).toEqual({ 'own-domain': cara });
    expect(await db.$count(schema.emails, eq(schema.emails.jobId, ca))).toBe(0);
  });

  it('reads the employer after a role with dots, and never takes a link as the employer', async () => {
    const brightmoor = await add('brightmoor');
    const lio = await add('Lumen Io');
    expect(await fileEmail(db, {
      id: 'dotted-role', from: 'LinkedIn <jobs-noreply@linkedin.com>',
      subject: 'Your application to Senior Fullstack Engineer - Node.js/React at brightmoor',
      text: 'Unfortunately, we will not be moving forward with your application.', receivedAt: at('2026-11-01'),
    }, byWords)).toBe('needs_review');
    expect(await fileEmail(db, {
      id: 'link', from: 'Lumen Io Hiring Team <no-reply@ashbyhq.com>',
      subject: 'We have got your application for Lumen Io!',
      text: 'Thanks for applying. Track your application at https://jobs.example.com/lumen-io/status.',
      receivedAt: at('2026-11-02'),
    }, byWords)).not.toBe('no_match');
    const rows = Object.fromEntries((await db.select().from(schema.emails)).map((email) => [email.id, email.jobId]));
    expect(rows).toEqual({ 'dotted-role': brightmoor, link: lio });
  });

  it('files a rejection from a person signing for a lowercase company on the board', async () => {
    const brightmoor = await add('brightmoor GmbH');
    expect(await fileEmail(db, {
      id: 'signed', from: 'Rowan Example - brightmoor GmbH <rowan.example@brightmoorgmbh.de>',
      subject: 'Vielen Dank für deine Bewerbung // brightmoor GmbH',
      text: 'Leider müssen wir dir mitteilen, dass wir uns für andere Kandidaten entschieden haben.',
      receivedAt: at('2026-11-01'),
    }, byWords)).toBe('needs_review');
    expect((await db.select().from(schema.emails).where(eq(schema.emails.id, 'signed')))[0]).toMatchObject(
      { jobId: brightmoor, kind: 'rejected', state: 'pending' },
    );
  });

  it('never drops an automated sender that names a company by its display, and reads beworben and position locally', async () => {
    const titanom = await add('Titanom Solutions GmbH');
    const from = '"Titanom Solutions GmbH" <noreply@candidates.workablemail.com>';
    expect(await fileEmail(db, {
      id: 'quoted', from,
      subject: 'Fullstack Engineer (React/Next.js, Node.js, TypeScript) Real Impact, Real Code - Titanom Solutions GmbH',
      text: 'Hallo Slim vielen Dank, dass du dich für die Position Fullstack Engineer (React/Next.js) beworben hast. '
        + 'Leider haben wir uns für andere Kandidaten entschieden.',
      receivedAt: at('2026-11-01'),
    }, byWords)).toBe('needs_review');
    expect((await db.select().from(schema.emails).where(eq(schema.emails.id, 'quoted')))[0]).toMatchObject(
      { jobId: titanom, state: 'pending' },
    );
    expect(await fileEmail(db, {
      id: 'display-no-words', from,
      subject: 'Kurze Nachricht', text: 'Hallo, bis Dienstag.', receivedAt: at('2026-11-02'),
    }, byWords)).toBe('needs_review');
    expect((await db.select().from(schema.emails).where(eq(schema.emails.id, 'display-no-words')))[0]).toMatchObject(
      { jobId: titanom, state: 'pending' },
    );
  });
});
