import { describe, expect, it } from 'vitest';
import { sentToday } from '../src/lib/dates';
import type { Application } from '../src/lib/types';

const local = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const app = (id: string, appliedAt: number, patch: Partial<Application> = {}): Application => ({
  id, company: `Company ${id}`, title: 'Engineer', location: '', url: '', urlKey: id, source: '',
  status: 'applied', appliedAt, createdAt: appliedAt, updatedAt: appliedAt, notes: '', history: [], ...patch,
});

describe('sentToday', () => {
  it('keeps only applications applied on the same local day, newest first', () => {
    const now = new Date(2026, 11, 21, 18, 0);
    const apps = [
      app('early', local(21, 7, 33)),
      app('late', local(21, 16, 5)),
      app('yesterday', local(20, 23, 59)),
      app('tomorrow', local(22, 0, 1)),
      app('saved', local(21, 12), { appliedAt: undefined, status: 'saved' }),
      app('mid', local(21, 12, 0)),
    ];
    expect(sentToday(apps, now).map((item) => item.id)).toEqual(['late', 'mid', 'early']);
  });

  it('keeps an applied-time tie in input order', () => {
    const at = local(21, 9);
    const apps = [app('b', at), app('a', at), app('c', at)];
    expect(sentToday(apps, new Date(2026, 11, 21, 20)).map((item) => item.id)).toEqual(['b', 'a', 'c']);
  });
});
