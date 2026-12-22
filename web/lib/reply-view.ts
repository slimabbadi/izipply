import { suggestedStatus } from '@shared/email-status';
import type { EmailKind } from '@shared/email-status';
import type { Status } from '@shared/types';
import type { InvitationView } from './invitation-view';

/** What a reply row needs to know to say how sure the reading is. */
interface Reading {
  kind: EmailKind;
  /** The reading's confidence was below the bar. */
  unsure: boolean;
  /** What word matching found, when it disagrees with the model. */
  contradicts: { kind: EmailKind; phrase: string } | null;
  invites?: readonly Pick<InvitationView, 'kind'>[];
}

/**
 * How a reply is laid out: `clear` has one suggestion ready to confirm, `unsure` has one that says
 * "probably", and `split` has two that contradict each other, so none is picked for the owner.
 */
export type ReplyState =
  | { state: 'clear' | 'unsure'; status: Status | null }
  | { state: 'split'; options: Status[]; invite: boolean };

/** Layout only: which of the three ways to draw the reading it is given. */
export function replyState({ kind, unsure, contradicts, invites = [] }: Reading): ReplyState {
  const status = suggestedStatus(kind);
  // A calendar invitation is not a rejection, whatever the text reads like. A cancelled one says nothing against it.
  const invite = kind === 'rejected' && invites.some((item) => item.kind !== 'remove');
  const other = invite ? 'interviewing' : contradicts ? suggestedStatus(contradicts.kind) : null;
  if (invite || contradicts) {
    return { state: 'split', invite, options: [...new Set([status, other])].filter((option) => option !== null) };
  }
  return { state: unsure && status ? 'unsure' : 'clear', status };
}

const GREETING = /^\s*(?:sehr geehrte\S*|guten (?:tag|morgen|abend)|hallo|liebe\S*|dear|hi|hello)\b[^,!.:]{0,60}[,!:]\s*/i;

/** German goes on in lower case after "Guten Tag Frau Hoffmann,", which reads as a slip once the greeting is gone. */
const capitalised = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** The email from after its greeting, where it starts to say something. */
export function withoutGreeting(text: string): string {
  const rest = text.replace(GREETING, '').trim();
  return capitalised(rest || text.trim());
}

/**
 * The sentence the reading rests on, so one line is enough to confirm it. Without a phrase, or when
 * the phrase is not in the stored excerpt, the email from after its greeting.
 */
export function keySentence(excerpt: string, phrase: string): string {
  const text = withoutGreeting(excerpt);
  const needle = phrase.split(' * ')[0]!.trim().toLowerCase();
  if (!needle) return text;
  const sentences = text.split(/(?<=[.!?])\s+(?=\p{Lu})/u);
  return capitalised(sentences.find((sentence) => sentence.toLowerCase().includes(needle)) ?? text);
}
