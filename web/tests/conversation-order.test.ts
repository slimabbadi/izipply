import { describe, expect, it } from 'vitest';
import type { Status } from '@shared/types';
import { nextFirst } from '@/lib/conversation-order';

// The owner is in Europe/Berlin, an hour ahead of UTC in winter.
const at = (utc: string) => new Date(`${utc}Z`);
type Plan = { jobId: string; kind: string; day: string; time: string | null };
const interview = (jobId: string, day: string, time: string | null = '14:00'): Plan => ({ jobId, kind: 'interview', day, time });
const deadline = (jobId: string, day: string): Plan => ({ jobId, kind: 'deadline', day, time: null });
const order = (now: Date, jobs: Record<string, Status>, ...plans: Plan[]) =>
  nextFirst(Object.entries(jobs).map(([id, status]) => ({ id, status })), plans, now);
const ids = (...args: Parameters<typeof order>) => order(...args).map((row) => row.job.id);

describe('the order of In conversation', () => {
  it('runs from today over New Year, then offers, past interviews and jobs without a date', () => {
    expect(ids(at('2026-12-28T09:00'), {
      undated: 'interviewing', longPast: 'interviewing', offer: 'offer', past: 'interviewing', january: 'interviewing',
      decide: 'offer', tomorrow: 'interviewing', today: 'interviewing',
    }, interview('longPast', '2026-12-01'), interview('past', '2026-12-27'), interview('january', '2027-01-02'), deadline('decide', '2026-12-31'),
    interview('tomorrow', '2026-12-29'), interview('today', '2026-12-28'),
    )).toEqual(['today', 'tomorrow', 'decide', 'january', 'offer', 'past', 'longPast', 'undated']);
  });

  it('sorts one day by the clock, with a deadline at the end of it', () => {
    expect(ids(at('2026-12-28T07:00'), { late: 'interviewing', decide: 'offer', early: 'interviewing' },
      interview('late', '2026-12-28', '16:00'), deadline('decide', '2026-12-28'), interview('early', '2026-12-28', '09:30'),
    )).toEqual(['early', 'late', 'decide']);
  });

  it('keeps an interview on top for an hour after it starts, then lets the next one up', () => {
    const jobs = { now: 'interviewing', next: 'interviewing' } as const;
    const plans = [interview('now', '2026-12-28', '14:00'), interview('next', '2026-12-29')];
    // 14:59 and 15:01 in Berlin.
    expect(ids(at('2026-12-28T13:59'), jobs, ...plans)).toEqual(['now', 'next']);
    expect(ids(at('2026-12-28T14:01'), jobs, ...plans)).toEqual(['next', 'now']);
  });

  it('takes the day from the owner’s time zone, not UTC', () => {
    // 00:30 on the 29th in Berlin, still the 28th in UTC.
    const [row] = order(at('2026-12-28T23:30'), { decide: 'offer' }, deadline('decide', '2026-12-28'));
    expect(row!.over).toBe(true);
    // 00:30 on the 1st: an interview that began at 23:45 last year is still running.
    expect(order(at('2026-12-31T23:30'), { late: 'interviewing' }, interview('late', '2026-12-31', '23:45'))[0]!.over).toBe(false);
  });

  it('lets a coming interview speak for a job that also has one behind it', () => {
    const [row] = order(at('2026-12-28T09:00'), { job: 'interviewing' }, interview('job', '2026-12-10'), interview('job', '2027-01-05'));
    expect([row!.next?.day, row!.over]).toEqual(['2027-01-05', false]);
  });

  it('puts an offer whose deadline has passed at the top of the offers without a date, never above what is coming', () => {
    expect(ids(at('2026-12-28T09:00'), { plain: 'offer', missed: 'offer', tomorrow: 'interviewing' },
      deadline('missed', '2026-12-27'), interview('tomorrow', '2026-12-29'),
    )).toEqual(['tomorrow', 'missed', 'plain']);
  });

  it('ignores a deadline on a job without an offer, and an old interview once the offer is there', () => {
    const rows = order(at('2026-12-28T09:00'), { talking: 'interviewing', offer: 'offer' }, deadline('talking', '2026-12-29'), interview('offer', '2026-12-10'));
    expect(rows.map((row) => [row.job.id, row.next])).toEqual([['offer', undefined], ['talking', undefined]]);
  });
});
