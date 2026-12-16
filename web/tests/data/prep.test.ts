import { describe, expect, it } from 'vitest';
import * as schema from '@/lib/db/schema';
import { deleteJob } from '@/lib/jobs';
import { addPrepNote, deletePrepNote, listPrepNotes, prepNoteInput, updatePrepNote } from '@/lib/prep';
import { mutateJob } from '@/lib/sync-jobs';
import { calendarDay } from '@shared/calendar-day';
import { dataSuite } from '../fixtures/data';

const { queries, db, add } = dataSuite();

describe('jobs', () => {
  it('keeps every round of interview preparation instead of overwriting the last one', async () => {
    const id = await add('Acme');

    expect(await addPrepNote(db, id, { notes: 'First round: reread the posting', questions: 'Ask about on-call' })).toBe(true);
    expect(await addPrepNote(db, id, { notes: 'Second round: salary', questions: '' })).toBe(true);
    let notes = await listPrepNotes(db, id);
    expect(notes.map((note) => note.notes).sort()).toEqual(['First round: reread the posting', 'Second round: salary']);

    const first = notes.find((note) => note.notes.startsWith('First'))!;
    expect(await updatePrepNote(db, id, first.id, { notes: 'First round, corrected', questions: 'Ask about on-call' })).toBe(true);
    notes = await listPrepNotes(db, id);
    expect(notes).toHaveLength(2);
    expect(notes.find((note) => note.id === first.id)?.notes).toBe('First round, corrected');

    expect(await deletePrepNote(db, id, first.id)).toBe(true);
    expect((await listPrepNotes(db, id)).map((note) => note.notes)).toEqual(['Second round: salary']);
  });

  it('lists one job’s prep notes newest first with one narrow query', async () => {
    const id = await add('Acme');
    const other = await add('Other');
    const at = calendarDay;
    await db.insert(schema.jobPrepNotes).values([
      { jobId: id, notes: 'Oldest', questions: '', createdAt: at('2026-12-01'), updatedAt: at('2026-12-01') },
      { jobId: id, notes: 'Newest', questions: 'One question', createdAt: at('2026-12-03'), updatedAt: at('2026-12-03') },
      { jobId: other, notes: 'Another job', questions: '', createdAt: at('2026-12-02'), updatedAt: at('2026-12-02') },
    ]);
    queries.length = 0;

    const notes = await listPrepNotes(db, id);
    expect(notes.map((note) => note.notes)).toEqual(['Newest', 'Oldest']);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/^select "job_prep_notes"\."id", "job_prep_notes"\."notes", "job_prep_notes"\."questions", "job_prep_notes"\."created_at", "job_prep_notes"\."updated_at" from "job_prep_notes"/);
    // One join, only for whether the job is still on the board.
    expect(queries[0]).toMatch(/inner join "jobs" on "jobs"\."id" = "job_prep_notes"\."job_id"/);
    expect(queries[0]).not.toMatch(/"jobs"\."(company|title|notes|status)"/);
  });

  it('refuses an empty prep note and keeps typed text as it is', () => {
    expect(prepNoteInput.safeParse({ notes: '  \n', questions: '' }).success).toBe(false);
    expect(prepNoteInput.parse({ notes: 'Ask about on-call\r\nand the team', questions: '' })).toEqual({
      notes: 'Ask about on-call\nand the team',
      questions: '',
    });
    expect(prepNoteInput.safeParse({ notes: '', questions: 'Where is the team?' }).success).toBe(true);
  });

  it('hides a deleted job’s preparation and refuses to change it through the old page', async () => {
    const id = await add('Acme');
    await addPrepNote(db, id, { notes: 'Remember this', questions: 'Ask about on-call' });
    const [note] = await listPrepNotes(db, id);

    await deleteJob(db, id);

    // Deleting is the app's own soft delete; the rows stay for the day the job comes back but the
    // job page reads as having nothing, like its schedule.
    expect(await listPrepNotes(db, id)).toEqual([]);
    expect(await addPrepNote(db, id, { notes: 'Too late', questions: '' })).toBe(false);
    expect(await updatePrepNote(db, id, note.id, { notes: 'Too late', questions: '' })).toBe(false);
    expect(await deletePrepNote(db, id, note.id)).toBe(false);
    expect(await db.select().from(schema.jobPrepNotes)).toHaveLength(1);

    // A sync that revives the job brings its preparation back with it, like the schedule.
    const now = Date.now();
    await mutateJob(db, { kind: 'upsert', job: {
      id, company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'applied', notes: '', createdAt: now - 1_000, updatedAt: now + 60_000,
      history: [{ status: 'applied', at: now - 1_000 }],
    } });
    expect((await listPrepNotes(db, id)).map((entry) => entry.notes)).toEqual(['Remember this']);
  });
});
