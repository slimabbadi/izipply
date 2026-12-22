import { describe, expect, it } from 'vitest';
import type { EmailKind } from '@/lib/db/schema';
import { replyStatusSuggestions } from '@/lib/emails';

const mail = (id: string, over: Partial<{
  jobId: string | null;
  kind: EmailKind;
  wordsKind: EmailKind | null;
  invited: boolean;
  receivedAt: Date;
}> = {}) => ({
  id,
  jobId: 'job-1',
  kind: 'rejected' as EmailKind,
  wordsKind: null as EmailKind | null,
  invited: false,
  receivedAt: new Date('2026-12-01T10:00:00Z'),
  ...over,
});

describe('waiting reply status suggestions', () => {
  it('suggests each waiting job’s newest status-changing pending reply', () => {
    const suggestions = replyStatusSuggestions([
      mail('older-rejected', { receivedAt: new Date('2026-12-01T10:00:00Z') }),
      mail('newer-interview', { kind: 'interview', receivedAt: new Date('2026-12-03T10:00:00Z') }),
      mail('other-offer', { jobId: 'job-2', kind: 'offer', receivedAt: new Date('2026-12-02T10:00:00Z') }),
      mail('unlinked', { jobId: null, kind: 'offer' }),
    ]);
    expect(suggestions).toEqual({
      'job-1': { emailId: 'newer-interview', status: 'interviewing' },
      'job-2': { emailId: 'other-offer', status: 'offer' },
    });
  });

  it('leaves receipts, unsorted mail and contradicted mail to Replies to check', () => {
    const suggestions = replyStatusSuggestions([
      mail('receipt', { jobId: 'job-receipt', kind: 'received' }),
      mail('unsorted', { jobId: 'job-unsorted', kind: 'unsorted' }),
      mail('disputed', { jobId: 'job-disputed', kind: 'rejected', wordsKind: 'interview' }),
    ]);
    expect(suggestions).toEqual({});
  });

  it('never suggests closing a job over an email that carries an invitation, and still suggests an agreeing one', () => {
    expect(replyStatusSuggestions([
      mail('closed-but-invited', { jobId: 'job-mixed', kind: 'rejected', invited: true }),
      mail('interview-invited', { jobId: 'job-interview', kind: 'interview', invited: true }),
    ])).toEqual({ 'job-interview': { emailId: 'interview-invited', status: 'interviewing' } });
  });

  it('picks the newest qualifying reply even when a newer receipt or contradicted reply exists', () => {
    const suggestions = replyStatusSuggestions([
      mail('receipt', { receivedAt: new Date('2026-12-05T10:00:00Z'), kind: 'received' }),
      mail('disputed', { receivedAt: new Date('2026-12-04T10:00:00Z'), kind: 'interview', wordsKind: 'rejected' }),
      mail('qualifying', { receivedAt: new Date('2026-12-02T10:00:00Z'), kind: 'offer' }),
      mail('older', { receivedAt: new Date('2026-12-01T10:00:00Z'), kind: 'rejected' }),
    ]);
    expect(suggestions).toEqual({ 'job-1': { emailId: 'qualifying', status: 'offer' } });
  });

  it('picks the newest qualifying reply regardless of the order given', () => {
    const suggestions = replyStatusSuggestions([
      mail('oldest', { receivedAt: new Date('2026-12-01T10:00:00Z'), kind: 'rejected' }),
      mail('newest', { receivedAt: new Date('2026-12-03T10:00:00Z'), kind: 'interview' }),
      mail('middle', { receivedAt: new Date('2026-12-02T10:00:00Z'), kind: 'offer' }),
    ]);
    expect(suggestions).toEqual({ 'job-1': { emailId: 'newest', status: 'interviewing' } });
  });
});
