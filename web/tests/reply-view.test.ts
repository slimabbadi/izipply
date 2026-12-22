import { describe, expect, it } from 'vitest';
import { keySentence, replyState, withoutGreeting } from '@/lib/reply-view';

const reading = { kind: 'rejected' as const, unsure: false, contradicts: null, invited: false };

describe('how a reply is laid out', () => {
  it('never carries a status when two signs disagree, even if the model was sure or unsure', () => {
    const words = { kind: 'interview' as const, phrase: 'Einladung' };
    for (const unsure of [true, false]) {
      expect(replyState({ ...reading, unsure, contradicts: words })).toEqual({ state: 'split', invite: false, options: ['rejected', 'interviewing'] });
      expect(replyState({ ...reading, unsure, invited: true })).toEqual({ state: 'split', invite: true, options: ['rejected', 'interviewing'] });
    }
  });

  it('sees a conflict in a receipt that carries an invite, and none in an interview email with one', () => {
    expect(replyState({ ...reading, kind: 'received', invited: true })).toEqual({ state: 'split', invite: true, options: ['applied', 'interviewing'] });
    expect(replyState({ ...reading, kind: 'interview', invited: true })).toEqual({ state: 'clear', status: 'interviewing' });
  });

  it('is unsure only about a status', () => {
    expect(replyState({ ...reading, unsure: true })).toEqual({ state: 'unsure', status: 'rejected' });
    expect(replyState({ ...reading, kind: 'unsorted', unsure: true })).toEqual({ state: 'clear', status: null });
  });
});

describe('the sentence shown for a reply', () => {
  it('skips the greeting and keeps the sentence the reading rests on', () => {
    const text = 'Sehr geehrte Frau Hoffmann, vielen Dank. Leider müssen wir Ihnen absagen. Alles Gute!';
    expect(withoutGreeting(text)).toBe('Vielen Dank. Leider müssen wir Ihnen absagen. Alles Gute!');
    expect(keySentence(text, 'leider * absagen')).toBe('Leider müssen wir Ihnen absagen.');
  });

  it('shows the text rather than nothing when the phrase is missing or the email is only a greeting', () => {
    expect(keySentence('We chose someone else.', 'not in here')).toBe('We chose someone else.');
    expect(keySentence('We chose someone else.', '')).toBe('We chose someone else.');
    expect(withoutGreeting('Hallo Lena,')).toBe('Hallo Lena,');
  });
});
