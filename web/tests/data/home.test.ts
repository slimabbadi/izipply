import { describe, expect, it } from 'vitest';
import { NOTIFICATION_KINDS } from '@shared/notifications';
import * as schema from '@/lib/db/schema';
import { dayMoment } from '@/lib/dates';
import { addJob, deleteJob } from '@/lib/jobs';
import { applicationStreak } from '@/lib/home';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db } = dataSuite();

it('keeps the web email kinds and the shared notification kinds the same list', () => {
  expect(schema.EMAIL_KINDS).toEqual(NOTIFICATION_KINDS);
});

describe('application streak', () => {
  const now = new Date('2026-12-16T09:00:00Z');
  const sent = async (company: string, at: Date, status: 'applied' | 'interviewing' | 'saved' = 'applied') =>
    (await addJob(db, { ...blank, company, title: 'Developer', appliedAt: at }, status, now)).id;

  it('is empty with no applications, in one query, and says nothing', async () => {
    queries.length = 0;
    expect(await applicationStreak(db, now)).toEqual({ days: 0, extendedToday: false });
    expect(queries).toHaveLength(1);
  });

  it('counts today only as one day and ignores unsent statuses', async () => {
    await sent('Today Co', dayMoment('2026-12-16', now));
    await db.insert(schema.jobs).values({
      id: 'unsent-with-date', company: 'Unsent Co', title: 'Developer', location: '', url: '', urlKey: '', source: '',
      status: 'saved', notes: '', appliedAt: dayMoment('2026-12-16', now),
      createdAt: now, updatedAt: now,
    });
    queries.length = 0;
    expect(await applicationStreak(db, now)).toEqual({ days: 1, extendedToday: true });
    expect(queries).toHaveLength(1);
  });

  it('stops at a gap', async () => {
    await sent('Today Co', dayMoment('2026-12-16', now));
    await sent('Yesterday Co', dayMoment('2026-12-15', now));
    await sent('Gap Co', dayMoment('2026-12-13', now));
    await sent('Older Co', dayMoment('2026-12-12', now));
    expect(await applicationStreak(db, now)).toEqual({ days: 2, extendedToday: true });
  });

  it('counts up to yesterday before today has an application', async () => {
    const morning = new Date('2026-12-16T07:00:00Z');
    await sent('Yesterday Co', dayMoment('2026-12-15', morning));
    await sent('Two days Co', dayMoment('2026-12-14', morning));
    await sent('Three days Co', dayMoment('2026-12-13', morning));
    await sent('Four days Co', dayMoment('2026-12-12', morning));
    expect(await applicationStreak(db, morning)).toEqual({ days: 4, extendedToday: false });
  });

  it('ignores deleted jobs', async () => {
    await sent('Today Co', dayMoment('2026-12-16', now));
    const deleted = await sent('Deleted Co', dayMoment('2026-12-15', now));
    await deleteJob(db, deleted);
    expect(await applicationStreak(db, now)).toEqual({ days: 1, extendedToday: true });
  });

  it('counts consecutive days across a daylight-saving change', async () => {
    const spring = new Date('2026-03-30T12:00:00Z');
    await sent('Friday Co', dayMoment('2026-03-27', spring));
    await sent('Saturday Co', dayMoment('2026-03-28', spring));
    // 00:30 in Berlin on the spring-forward day, and 00:30 the morning after it.
    await sent('Sunday Co', new Date('2026-03-28T23:30:00Z'));
    await sent('Monday Co', new Date('2026-03-29T22:30:00Z'));
    expect(await applicationStreak(db, spring)).toEqual({ days: 4, extendedToday: true });
  });
});
