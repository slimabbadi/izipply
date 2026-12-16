import { describe, expect, it } from 'vitest';
import { addJob, getJob, jobInput, updateJob } from '@/lib/jobs';
import { blank, dataSuite } from '../fixtures/data';

const { db } = dataSuite();

describe('jobs', () => {
  it('does not add the same posting twice', async () => {
    const first = await addJob(db, { ...blank, company: 'A', url: 'https://x.io/jobs/1' }, 'saved');
    const second = await addJob(db, { ...blank, company: 'B', url: 'https://www.x.io/jobs/1/apply' }, 'saved');
    expect(second).toEqual({ id: first.id, existed: true });
  });

  it('keeps tags, favourite, salary and arrangement when a save leaves them out, and clears them on purpose', async () => {
    const id = (await addJob(db, {
      ...blank, company: 'Kake', title: 'Dev', salary: '90k €', arrangement: 'hybrid',
      tags: ['Frontend', 'Berlin'], favourite: true,
    }, 'saved')).id;

    // An older caller saving only the fields it knows about must not erase the new ones.
    await updateJob(db, id, { ...blank, company: 'Kake', title: 'Dev', notes: 'A note' });
    expect((await getJob(db, id))!.job).toMatchObject({
      notes: 'A note', salary: '90k €', arrangement: 'hybrid', tags: ['Frontend', 'Berlin'], favourite: true,
    });

    // The job page's save always sends every field, so clearing one is still possible.
    await updateJob(db, id, {
      ...blank, company: 'Kake', title: 'Dev', salary: '', arrangement: null, tags: [], favourite: false,
    });
    expect((await getJob(db, id))!.job).toMatchObject({
      salary: '', arrangement: null, tags: [], favourite: false,
    });
  });

  it('refuses links that are not web pages', () => {
    expect(jobInput.safeParse({ ...blank, url: 'javascript:alert(1)' }).success).toBe(false);
  });

  it('cleans the new salary and tag fields and refuses empty or control-only tags', () => {
    const parsed = jobInput.safeParse({
      ...blank, company: 'Acme', title: 'Developer',
      salary: '  90\u0000k €  ', tags: [' Front\u0001end ', ' Berlin '],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data).toMatchObject({ salary: '90k €', tags: ['Frontend', 'Berlin'] });

    expect(jobInput.safeParse({ ...blank, company: 'Acme', title: 'Developer', tags: ['\u0000'] }).success).toBe(false);
  });
});
