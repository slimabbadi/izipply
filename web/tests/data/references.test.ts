import { describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { chooseJudge, chosenJudge } from '@/lib/judge';
import { addJob, backupJobs, deleteJob, getJob, importJobs } from '@/lib/jobs';
import { addActivity, completeActivity, listJobActivities } from '@/lib/activities';
import { readJobReference, saveJobReference } from '@/lib/references';
import { addPrepNote, listPrepNotes } from '@/lib/prep';
import { parseJobReference, postingFor } from '@/lib/job-reference';
import type { JobReference } from '@/lib/job-reference';
import { exportJobs, exportJson } from '@/lib/export';
import { mutateJob, pullChanges } from '@/lib/sync-jobs';
import { readFollowUpTemplates, importFollowUpTemplates, saveFollowUpTemplates, storedFollowUpTemplates } from '@/lib/template-store';
import { DEFAULT_FOLLOW_UP_TEMPLATES } from '@/lib/templates';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db, add } = dataSuite();

describe('saved posting text and contacts', () => {
  const now = new Date('2026-12-12T10:00:00Z');
  /** The panel's value, parsed the way the action parses it. */
  const reference = (over: Partial<JobReference> = {}): JobReference => {
    const parsed = parseJobReference({
      description: 'We are hiring a senior engineer.',
      contacts: [{ name: 'Anna Weber', role: 'Recruiter', email: 'anna@example.de' }],
      ...over,
    });
    if (!parsed.ok) throw new Error('The test value did not parse.');
    return parsed.value;
  };
  /** One job as it appears in an export or backup file. */
  const fileJob = (over: Record<string, unknown> = {}) => ({
    id: 'file-job', company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '',
    status: 'applied' as const, notes: '', appliedAt: 1, createdAt: 1, updatedAt: 1,
    history: [{ status: 'applied' as const, at: 1 }], ...over,
  });
  const file = (jobs: object[]) => backupJobs.parse(jobs);

  it('saves what the panel sends, reads it back in one narrow query, and clears back to nothing', async () => {
    const id = await add('Acme');
    expect(await saveJobReference(db, id, reference())).toBe(true);
    queries.length = 0;

    expect(await readJobReference(db, id)).toEqual(reference());
    expect(queries).toHaveLength(1);
    // Only what the panel draws; the row's bookkeeping stays out.
    expect(queries[0]).not.toMatch(/updated_at|created_at/);

    // Clearing both halves is a save too, and it leaves no empty row behind.
    expect(await saveJobReference(db, id, reference({ description: '', contacts: [] }))).toBe(true);
    expect(await readJobReference(db, id)).toBeNull();
    expect(await db.$count(schema.jobReferences)).toBe(0);
  });

  it('refuses to save behind a job the owner deleted, and keeps what was saved before', async () => {
    const id = await add('Acme');
    await saveJobReference(db, id, reference());
    await deleteJob(db, id);

    expect(await saveJobReference(db, id, reference({ description: 'Too late' }))).toBe(false);
    // The earlier value waits for the day the job comes back, like the schedule does.
    expect(await readJobReference(db, id)).toEqual(reference());
  });

  it('announces each save to open pages', async ({ onTestFinished }) => {
    const heard: string[] = [];
    const stop = await db.$client.listen('jobfill_changed', () => heard.push('changed'));
    onTestFinished(() => stop());
    const id = await add('Acme');

    await saveJobReference(db, id, reference());
    await vi.waitFor(() => expect(heard.length).toBeGreaterThanOrEqual(1));
  });

  it('never reaches the extension sync, whatever the owner saves', async () => {
    const id = await add('Acme');
    const cursor = (await pullChanges(db, 0)).cursor;
    await saveJobReference(db, id, reference());
    await saveJobReference(db, id, reference({ description: '', contacts: [] }));
    expect((await pullChanges(db, cursor)).changes).toEqual([]);
  });

  it('exports posting details, the schedule and the preparation with each job, and the import takes them back', async () => {
    const kept = (await addJob(db, { ...blank, company: 'Acme', title: 'Dev', url: 'https://acme.io/jobs/1' }, 'applied')).id;
    await saveJobReference(db, kept, reference());
    await addActivity(db, kept, { kind: 'follow-up', day: '2026-12-14', time: null, notes: 'Ask for feedback' });
    await addActivity(db, kept, { kind: 'interview', day: '2026-12-15', time: '10:00', notes: '' });
    const [first] = await listJobActivities(db, kept);
    await completeActivity(db, first.id);
    await addPrepNote(db, kept, { notes: 'Reread the posting', questions: 'Ask about on-call' });
    // A deleted job takes neither its details, its schedule nor its preparation into the file.
    const gone = await add('Gone Co');
    await saveJobReference(db, gone, reference({ description: 'Private posting' }));
    await addActivity(db, gone, { kind: 'deadline', day: '2026-12-13', time: null, notes: '' });
    await addPrepNote(db, gone, { notes: 'Private preparation', questions: '' });
    await deleteJob(db, gone);
    queries.length = 0;

    const exported = await exportJobs(db);
    expect(queries.filter((query) => /^select/i.test(query))).toHaveLength(5);
    expect(exported).toHaveLength(1);
    expect(exported[0]).toMatchObject({
      id: kept,
      reference: reference(),
      activities: [
        expect.objectContaining({ kind: 'follow-up', day: '2026-12-14', completedAt: expect.any(Number) }),
        { kind: 'interview', day: '2026-12-15', time: '10:00', notes: '', completedAt: null },
      ],
      prepNotes: [expect.objectContaining({ notes: 'Reread the posting', questions: 'Ask about on-call', createdAt: expect.any(Number) })],
    });
    expect(JSON.stringify(exported)).not.toMatch(/Private posting|Private preparation|Gone Co|deadline/);

    const json = JSON.parse(exportJson(exported, now));
    expect(json).toMatchObject({ format: 'jobfill-jobs', version: 5 });
    expect(json).not.toHaveProperty('templates');
    await db.delete(schema.statusEvents);
    // eslint-disable-next-line jobfill/no-job-hard-delete -- the test empties the table to prove an import restores it; no device syncs here
    await db.delete(schema.jobs);
    expect(await importJobs(db, file(json.applications))).toEqual({ added: 1, skipped: 0, filled: 0 });
    expect(await readJobReference(db, kept)).toEqual(reference());
    expect((await listJobActivities(db, kept)).map((a) => [a.kind, a.day, !!a.completedAt])).toEqual([
      ['interview', '2026-12-15', false],
      ['follow-up', '2026-12-14', true],
    ]);
    expect((await listPrepNotes(db, kept)).map((note) => [note.notes, note.questions])).toEqual([
      ['Reread the posting', 'Ask about on-call'],
    ]);
    // Re-exporting what the import stored reproduces the same file.
    expect(await exportJobs(db)).toEqual(exported);
  });

  it('fills a job’s posting text and preparation from a file only where nothing is saved', async () => {
    const id = await add('Acme');
    const fromFile = (over: Record<string, unknown> = {}) => ({
      id, company: 'Acme', title: 'Developer', status: 'applied', createdAt: 1, updatedAt: 2,
      postingText: 'Pasted \u0000posting\r\nline', prepNotes: [{ notes: 'First round', questions: 'Ask why', createdAt: Date.parse('2026-12-10T09:00:00Z') }],
      ...over,
    });

    expect(await importJobs(db, backupJobs.parse([fromFile()]))).toEqual({ added: 0, skipped: 1, filled: 1 });
    // The same cleaning as a sync push, so a hand-edited file cannot put a NUL into Postgres.
    expect((await getJob(db, id))!.job.postingText).toBe('Pasted posting\nline');
    expect((await listPrepNotes(db, id)).map((note) => note.notes)).toEqual(['First round']);

    // Importing the same file again changes nothing, and a saved posting text is not overwritten.
    expect(await importJobs(db, backupJobs.parse([fromFile()]))).toEqual({ added: 0, skipped: 1, filled: 0 });
    await db.update(schema.jobs).set({ postingText: 'Typed here' }).where(eq(schema.jobs.id, id));
    expect(await importJobs(db, backupJobs.parse([fromFile({ postingText: 'From the file' })]))).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect((await getJob(db, id))!.job.postingText).toBe('Typed here');
    // A cleared posting text is the owner's clear, not an absent one, so a file does not fill it.
    await db.update(schema.jobs).set({ postingText: '' }).where(eq(schema.jobs.id, id));
    expect(await importJobs(db, backupJobs.parse([fromFile({ postingText: 'From the file' })]))).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect((await getJob(db, id))!.job.postingText).toBe('');
    expect(await listPrepNotes(db, id)).toHaveLength(1);
  });

  it('keeps posting text edited on the web when the extension records the job again', async () => {
    const recorded = {
      id: 'edited-web', company: 'Acme', title: 'Developer', location: '', url: 'https://example.com/jobs/1',
      urlKey: '', source: '', status: 'applied' as const, notes: '', createdAt: 10, updatedAt: 20,
      history: [{ status: 'applied' as const, at: 20 }],
    };
    await mutateJob(db, { kind: 'upsert', job: { ...recorded, postingText: 'Read from the posting' } });
    await saveJobReference(db, 'edited-web', { description: 'Edited on the web', contacts: [] });

    // The extension records the same job again from its page, reading another description.
    await mutateJob(db, {
      kind: 'upsert', job: { ...recorded, postingText: 'Read from the page again', updatedAt: Date.now() + 60_000 },
    });

    expect(postingFor(await readJobReference(db, 'edited-web'), (await getJob(db, 'edited-web'))!.job.postingText))
      .toBe('Edited on the web');
  });

  it('reads the follow-up templates with one narrow query and keeps them when a file has a damaged pair', async () => {
    queries.length = 0;
    expect(await readFollowUpTemplates(db)).toEqual(DEFAULT_FOLLOW_UP_TEMPLATES);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^select "follow_up_templates" from "app_settings"/);
    // An export carries only what was saved, never the starter texts.
    expect(await storedFollowUpTemplates(db)).toBeNull();
    expect(JSON.parse(exportJson([], new Date('2026-12-12T10:00:00Z')))).not.toHaveProperty('templates');

    await saveFollowUpTemplates(db, DEFAULT_FOLLOW_UP_TEMPLATES);
    expect(await storedFollowUpTemplates(db)).toEqual(DEFAULT_FOLLOW_UP_TEMPLATES);
    expect(JSON.parse(exportJson([], new Date('2026-12-12T10:00:00Z'), (await storedFollowUpTemplates(db)) ?? undefined)).templates)
      .toEqual(DEFAULT_FOLLOW_UP_TEMPLATES);

    const good = { de: { subject: 'Hallo', body: 'Text' }, en: { subject: 'Hello', body: 'Text' } };
    expect(await importFollowUpTemplates(db, good)).toBe('kept');
    expect(await readFollowUpTemplates(db)).toEqual(DEFAULT_FOLLOW_UP_TEMPLATES);
    expect(await importFollowUpTemplates(db, { de: { subject: 5 } })).toBe('invalid');
    expect(await readFollowUpTemplates(db)).toEqual(DEFAULT_FOLLOW_UP_TEMPLATES);
  });

  it('does not let an import overwrite templates saved while it runs', async ({ onTestFinished }) => {
    const owner = { de: { subject: 'Meins', body: 'Text' }, en: { subject: 'Mine', body: 'Text' } };
    const file = { de: { subject: 'Aus der Datei', body: 'Text' }, en: { subject: 'From the file', body: 'Text' } };
    // The settings row exists without templates, as it does on a migrated install.
    await chooseJudge(db, 'jev');
    const query = db.$client.query.bind(db.$client);
    let saved = false;
    const spy = vi.spyOn(db.$client, 'query').mockImplementation(async (...args: Parameters<typeof query>) => {
      // The owner's save commits between whatever the import read and its first write.
      if (!saved && /^(insert|update)/i.test(args[0])) {
        saved = true;
        await saveFollowUpTemplates(db, owner);
      }
      return query(...args);
    });
    onTestFinished(() => spy.mockRestore());

    expect(await importFollowUpTemplates(db, file)).toBe('kept');
    expect(saved).toBe(true);
    expect(await storedFollowUpTemplates(db)).toEqual(owner);
  });

  it('imports templates into a settings row that has none', async () => {
    const file = { de: { subject: 'Hallo', body: 'Text' }, en: { subject: 'Hello', body: 'Text' } };
    await chooseJudge(db, 'jev');

    expect(await importFollowUpTemplates(db, file)).toBe('imported');
    expect(await storedFollowUpTemplates(db)).toEqual(file);
    expect(await chosenJudge(db)).toBe('jev');
  });

  it('restores every prep note an export holds, however many, and a second import changes nothing', async () => {
    const id = await add('Acme');
    const at = new Date('2026-12-10T09:00:00Z');
    await db.insert(schema.jobPrepNotes).values([
      ...Array.from({ length: 501 }, (_, i) => ({ jobId: id, notes: `Round ${i}`, questions: '', createdAt: at, updatedAt: at })),
      // Two different entries that read the same when their parts are joined by line breaks.
      { jobId: id, notes: 'a\nb', questions: 'c', createdAt: at, updatedAt: at },
      { jobId: id, notes: 'a', questions: 'b\nc', createdAt: at, updatedAt: at },
    ]);
    const words = async (jobId: string) => (await listPrepNotes(db, jobId)).map((n) => JSON.stringify([n.notes, n.questions])).sort();
    const before = await words(id);
    const exported = JSON.parse(exportJson(await exportJobs(db), at)).applications;

    // Onto the job that lost its notes: every one of them comes back, once.
    await db.delete(schema.jobPrepNotes);
    expect(await importJobs(db, backupJobs.parse(exported))).toEqual({ added: 0, skipped: 1, filled: 1 });
    expect(await words(id)).toEqual(before);
    expect(await importJobs(db, backupJobs.parse(exported))).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect(await words(id)).toEqual(before);

    // Reset the isolated fixture to simulate restoring onto a server that has never seen the job.
    await db.delete(schema.statusEvents);
    // eslint-disable-next-line jobfill/no-job-hard-delete -- test fixture reset before a full restore
    await db.delete(schema.jobs);
    expect(await importJobs(db, backupJobs.parse(exported))).toEqual({ added: 1, skipped: 0, filled: 0 });
    expect(await importJobs(db, backupJobs.parse(exported))).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect(await words(id)).toEqual(before);
  });

  it('refuses a backup with an empty or invisible tag, and cleans the new fields', () => {
    const empty = backupJobs.safeParse([fileJob({ tags: [''] })]);
    expect(empty.success).toBe(false);

    // A control-only tag strips to empty and is refused rather than stored as a blank tag.
    const nul = backupJobs.safeParse([fileJob({ tags: ['a\u0000b'] })]);
    expect(nul.success).toBe(true);
    if (nul.success) expect(nul.data[0].tags).toEqual(['ab']);
    expect(backupJobs.safeParse([fileJob({ tags: ['\u0000'] })]).success).toBe(false);

    const spaced = backupJobs.safeParse([fileJob({ salary: '  90k €  ', tags: [' Frontend '] })]);
    expect(spaced.success).toBe(true);
    if (spaced.success) {
      expect(spaced.data[0]).toMatchObject({ salary: '90k €', tags: ['Frontend'] });
    }
  });

  it('refuses a file whose prep note is empty once cleaned', () => {
    const parsed = backupJobs.safeParse([
      fileJob({ prepNotes: [{ notes: '\u0000\u0007', questions: '  ', createdAt: 1 }] }),
    ]);

    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues[0].message).toBe('Write a note or a question first.');
  });

  it('reads the job page’s job with its posting text in four narrow queries', async () => {
    const id = await add('Acme');
    queries.length = 0;

    expect((await getJob(db, id))!.job.postingText).toBe('');
    expect(queries).toHaveLength(4);
    expect(queries[0]).toMatch(/^select .*"posting_text"/);
    expect(queries[0]).toMatch(/from "jobs"/);
  });

  it('keeps a version 1 file importable, with no details or schedule in it', async () => {
    expect(await importJobs(db, file([fileJob({ company: 'Old Co' })]))).toEqual({ added: 1, skipped: 0, filled: 0 });
    expect(await readJobReference(db, 'file-job')).toBeNull();
    expect(await listJobActivities(db, 'file-job')).toEqual([]);
  });

  it('refuses a file whose schedule breaks the kind and time rule, before anything is written', () => {
    // The same two mistakes the add form refuses, refused by the same rule.
    const noTime = backupJobs.safeParse([{
      ...fileJob(),
      activities: [{ kind: 'interview', day: '2026-12-15', time: null, notes: '' }],
    }]);
    expect(noTime.success).toBe(false);
    if (!noTime.success) expect(noTime.error.issues[0].message).toBe('An interview needs a time of day.');

    const withTime = backupJobs.safeParse([{
      ...fileJob(),
      activities: [{ kind: 'follow-up', day: '2026-12-14', time: '09:00', notes: '' }],
    }]);
    expect(withTime.success).toBe(false);
    if (!withTime.success) expect(withTime.error.issues[0].message).toBe('Follow-up is date-only, so leave the time empty.');

    // One bad item refuses the whole file, good jobs in it included, so no part is written.
    const mixed = backupJobs.safeParse([
      fileJob({ id: 'good-job', company: 'Good Co' }),
      { ...fileJob({ id: 'bad-job' }), activities: [{ kind: 'interview', day: '2026-12-15', time: null, notes: '' }] },
    ]);
    expect(mixed.success).toBe(false);
  });

  it('keeps an imported item open when the file leaves it open', async () => {
    expect(await importJobs(db, file([{
      ...fileJob(),
      activities: [
        { kind: 'follow-up', day: '2026-12-14', time: null, notes: '', completedAt: 5 },
        { kind: 'interview', day: '2026-12-15', time: '10:00', notes: '', completedAt: null },
        { kind: 'deadline', day: '2026-12-16', time: null, notes: '' },
      ],
    }]))).toEqual({ added: 1, skipped: 0, filled: 0 });
    // A done item keeps its moment; an open one stays null, said so or left out entirely.
    expect((await listJobActivities(db, 'file-job')).map((a) => [a.kind, a.completedAt?.getTime() ?? null])).toEqual([
      ['interview', null],
      ['deadline', null],
      ['follow-up', 5],
    ]);
  });

  it('importing the same file twice changes nothing the second time', async () => {
    const withDetails = file([{
      ...fileJob(),
      reference: reference(),
      activities: [{ kind: 'follow-up', day: '2026-12-14', time: null, notes: 'Ask for feedback', completedAt: 5 }],
    }]);
    expect(await importJobs(db, withDetails)).toEqual({ added: 1, skipped: 0, filled: 0 });

    // The owner edits both halves after the first import; the file's copies are now older.
    await saveJobReference(db, 'file-job', reference({ description: 'Edited here.' }));
    await addActivity(db, 'file-job', { kind: 'deadline', day: '2026-12-13', time: null, notes: '' });

    expect(await importJobs(db, withDetails)).toEqual({ added: 0, skipped: 1, filled: 0 });
    expect(await readJobReference(db, 'file-job')).toEqual(reference({ description: 'Edited here.' }));
    expect((await listJobActivities(db, 'file-job')).map((a) => [a.kind, a.day, !!a.completedAt])).toEqual([
      ['deadline', '2026-12-13', false],
      ['follow-up', '2026-12-14', true],
    ]);
  });

  it('brings a backup job’s details and schedule to the live job it lands on, without overwriting', async () => {
    const twin = (await addJob(db, { ...blank, company: 'Other name', url: 'https://twin.example/jobs/1' }, 'applied')).id;
    await addActivity(db, twin, { kind: 'follow-up', day: '2026-12-12', time: null, notes: 'Nudge' });
    const backup = file([{
      ...fileJob({ company: 'Different Co', url: 'https://twin.example/jobs/1' }),
      reference: reference(),
      activities: [
        { kind: 'follow-up', day: '2026-12-12', time: null, notes: 'Nudge' },
        { kind: 'interview', day: '2026-12-16', time: '14:30', notes: 'Panel' },
      ],
    }]);

    expect(await importJobs(db, backup)).toEqual({ added: 0, skipped: 1, filled: 1 });
    expect(await readJobReference(db, twin)).toEqual(reference());
    // The identical item did not double; the new one arrived.
    expect((await listJobActivities(db, twin)).map((a) => [a.kind, a.day, a.notes])).toEqual([
      ['follow-up', '2026-12-12', 'Nudge'],
      ['interview', '2026-12-16', 'Panel'],
    ]);
    // Re-importing still changes nothing.
    expect(await importJobs(db, backup)).toEqual({ added: 0, skipped: 1, filled: 0 });
  });

  it('gives a job already here nothing when its row in the file is empty, and skips deleted jobs', async () => {
    const twin = (await addJob(db, { ...blank, company: 'Twin Co', url: 'https://twin.example/jobs/2' }, 'applied')).id;
    const gone = await add('Gone Co');
    await deleteJob(db, gone);

    expect(await importJobs(db, file([
      fileJob({ company: 'Twin Co', url: 'https://twin.example/jobs/2' }),
      fileJob({ id: gone, company: 'Gone Co', reference: reference({ description: 'Not back' }), activities: [{ kind: 'follow-up', day: '2026-12-14', time: null, notes: '' }] }),
    ]))).toEqual({ added: 0, skipped: 2, filled: 0 });
    expect(await readJobReference(db, twin)).toBeNull();
    expect(await readJobReference(db, gone)).toBeNull();
    expect(await listJobActivities(db, gone)).toEqual([]);
  });

  it('stores no empty reference row, on a new job or one already here', async () => {
    // The value parses but holds nothing: whitespace for text, a contact row nobody typed.
    const empty = reference({ description: '   ', contacts: [{ name: '', role: '', email: '' }] });
    const twin = (await addJob(db, { ...blank, company: 'Twin Co', url: 'https://twin.example/jobs/3' }, 'applied')).id;

    expect(await importJobs(db, file([
      fileJob({ id: 'empty-new', company: 'Empty Co', reference: empty }),
      fileJob({ id: 'file-twin', company: 'Other name', url: 'https://twin.example/jobs/3', reference: empty }),
    ]))).toEqual({ added: 1, skipped: 1, filled: 0 });
    expect(await db.$count(schema.jobReferences)).toBe(0);
    expect(await readJobReference(db, 'empty-new')).toBeNull();
    expect(await readJobReference(db, twin)).toBeNull();

    // The empty value never claimed the row, so a later file with something to say fills in.
    expect(await importJobs(db, file([
      fileJob({ id: 'file-twin', company: 'Other name', url: 'https://twin.example/jobs/3', reference: reference() }),
    ]))).toEqual({ added: 0, skipped: 1, filled: 1 });
    expect(await readJobReference(db, twin)).toEqual(reference());
  });

  it('imports details and a schedule without sending them to the extension sync', async () => {
    await importJobs(db, file([{
      ...fileJob(),
      reference: reference(),
      activities: [{ kind: 'interview', day: '2026-12-15', time: '10:00', notes: '', completedAt: 7 }],
    }]));
    const pulled = await pullChanges(db, 0);
    expect(pulled.changes).toEqual([expect.objectContaining({ kind: 'upsert', job: expect.objectContaining({ id: 'file-job' }) })]);
    // The change carries the job the extension knows, and nothing only the web app keeps.
    expect(JSON.stringify(pulled)).not.toMatch(/reference|activities|anna@example\.de|Anna Weber/);
  });
});
