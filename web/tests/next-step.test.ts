import { describe, expect, it } from 'vitest';
import { STATUSES } from '@shared/types';
import { nextStep } from '@/lib/next-step';

describe('the next step for a job', () => {
  it('offers filling only before the job is sent', () => {
    expect(STATUSES.filter((status) => nextStep({ status }) === 'fill')).toEqual(['saved', 'filled']);
  });

  it('asks for a follow-up only once the wait is long', () => {
    expect(nextStep({ status: 'applied' })).toBeNull();
    expect(nextStep({ status: 'applied', quiet: true })).toBe('follow-up');
  });

  it('never asks for a date while an invite holds one', () => {
    expect(nextStep({ status: 'interviewing', invite: true })).toBe('add-invite');
    expect(nextStep({ status: 'interviewing', invite: true, interview: 'past' })).toBe('add-invite');
  });

  it('prepares for the interview that is coming, even with another invite waiting', () => {
    expect(nextStep({ status: 'interviewing', interview: 'coming', invite: true })).toBe('prepare');
  });

  it('asks for a date only when there is none', () => {
    expect(nextStep({ status: 'interviewing' })).toBe('add-date');
    expect(nextStep({ status: 'interviewing', interview: 'past' })).toBeNull();
  });

  it('asks nothing of a closed job', () => {
    expect(nextStep({ status: 'rejected', quiet: true, invite: true })).toBeNull();
    expect(nextStep({ status: 'withdrawn' })).toBeNull();
    expect(nextStep({ status: 'applied', quiet: true, noResponse: true })).toBeNull();
  });
});
