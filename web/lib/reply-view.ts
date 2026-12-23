import { inviteDisagrees, suggestedStatus } from '@shared/email-status';
import type { EmailKind } from '@shared/email-status';
import type { Status } from '@shared/types';

/** What a reply row needs to know to say how sure the reading is. */
interface Reading {
  kind: EmailKind;
  /** The reading's confidence was below the bar. */
  unsure: boolean;
  /** What word matching found, when it disagrees with the model. */
  contradicts: { kind: EmailKind; phrase: string } | null;
  /** The email carries a calendar invitation, whether or not it can still be added. */
  invited: boolean;
}

/**
 * How a reply is laid out: `clear` has one suggestion ready to confirm, `unsure` has one that says
 * "probably", and `split` has two that contradict each other, so none is picked for the owner.
 */
export type ReplyState =
  | { state: 'clear' | 'unsure'; status: Status | null }
  | { state: 'split'; options: Status[]; invite: boolean };

/** Layout only: which of the three ways to draw the reading it is given. */
export function replyState({ kind, unsure, contradicts, invited }: Reading): ReplyState {
  const invite = inviteDisagrees({ kind, invited });
  if (invite || contradicts) {
    // What each sign says on its own, for the owner to choose from. None of them is a suggestion.
    const says = [
      suggestedStatus({ kind, invited: false }),
      contradicts && suggestedStatus({ kind: contradicts.kind, invited: false }),
      invite ? 'interviewing' as const : null,
    ];
    return { state: 'split', invite, options: [...new Set(says)].filter((option) => option !== null) };
  }
  const status = suggestedStatus({ kind, invited });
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

const THANKS = /^(?:vielen dank|herzlichen dank|danke|wir danken|thank you|thanks|many thanks)\b[^.!?]*[.!?]\s+(?=\S)/i;

/** One line of an email for a list: every answer opens by thanking for the application, so that sentence gives way. */
export const headline = (text: string) => capitalised(text.replace(THANKS, ''));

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
