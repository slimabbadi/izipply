/**
 * The owner's own additions to word matching and the noise filter, edited in Settings. Pure, so the
 * Settings form and the server check the same limits. Phrases are matched as plain words, never as
 * patterns, so "C++", "(m/w/d)" or "[brackets]" are safe to type.
 */
import { z } from 'zod';
import { norm } from '@shared/text';

export const WATCH_KINDS = ['rejection', 'interview', 'offer', 'received'] as const;
export type WatchKind = (typeof WATCH_KINDS)[number];

export interface WordRules {
  watch: Record<WatchKind, string[]>;
  /** Phrases that must not trigger word matching, built-in or the owner's own. */
  excludePhrases: string[];
  /** Extra sender addresses or domains to drop as noise. */
  ignoreSenders: string[];
}

export const RULE_LIMITS = { items: 50, chars: 120 } as const;

export const emptyWordRules = (): WordRules => ({
  watch: { rejection: [], interview: [], offer: [], received: [] },
  excludePhrases: [],
  ignoreSenders: [],
});

/** Control characters separate words; invisible formatting characters, such as soft hyphens, just go. */
const clean = (text: string) => text.replace(/\p{Cc}+/gu, ' ').replace(/\p{Cf}/gu, '').replace(/\s+/g, ' ').trim();

/** One list: cleaned, without blanks or repeats in any case, and within the limits. */
function cleanList(list: unknown, fix: (text: string) => string, usable: (item: string) => boolean): string[] {
  if (!Array.isArray(list)) return [];
  const kept = new Map<string, string>();
  for (const value of list) {
    if (typeof value !== 'string') continue;
    const item = fix(clean(value)).slice(0, RULE_LIMITS.chars).trim();
    if (!item || !usable(item) || kept.has(item.toLowerCase())) continue;
    kept.set(item.toLowerCase(), item);
    if (kept.size === RULE_LIMITS.items) break;
  }
  return [...kept.values()];
}

/**
 * How phrases are compared: like the built-in ones, without case, umlauts or punctuation, plus "+"
 * and "#" kept, so "C++" and "C#" don't turn into the single letter "c". Empty when the phrase has
 * no letter or digit to look for.
 */
export function phraseKey(text: string): string {
  const key = norm(text.replace(/\+/g, ' plus ').replace(/#/g, ' sharp '));
  return norm(text) ? key : '';
}

/** A bare address or domain: "Jobs <News@Example.com>" and "@example.com" lose their wrapping. */
function sender(text: string): string {
  const address = /<([^<>]*)>/.exec(text)?.[1] ?? text;
  return address.trim().toLowerCase().replace(/^@/, '');
}

/** An address, or a domain with at least one dot: a bare "com" would drop most mail. */
const SENDER = /^(?:[^\s@<>,;]+@)?[^\s@<>,;.]+(?:\.[^\s@<>,;.]+)+$/;

/** Whatever was stored or sent, as rules that are safe to use. */
export function sanitizeWordRules(input: unknown): WordRules {
  const rules = (input ?? {}) as Partial<Record<keyof WordRules, unknown>>;
  const watch = (rules.watch ?? {}) as Partial<Record<WatchKind, unknown>>;
  const phrases = (list: unknown) => cleanList(list, (text) => text, (item) => !!phraseKey(item));
  return {
    watch: {
      rejection: phrases(watch.rejection),
      interview: phrases(watch.interview),
      offer: phrases(watch.offer),
      received: phrases(watch.received),
    },
    excludePhrases: phrases(rules.excludePhrases),
    ignoreSenders: cleanList(rules.ignoreSenders, sender, (item) => SENDER.test(item)),
  };
}

export type RuleField = WatchKind | 'excludePhrases' | 'ignoreSenders';
export type WordRuleIssues = Partial<Record<RuleField, string>>;

/**
 * What sanitizing would have to leave out of each list. Settings refuses the save and says so,
 * rather than dropping something the owner typed. Blank lines and repeats are not worth a word.
 */
export function ruleIssues(rules: WordRules): WordRuleIssues {
  const issues: WordRuleIssues = {};
  const lists: [RuleField, string[]][] = [
    ...WATCH_KINDS.map((kind): [RuleField, string[]] => [kind, rules.watch[kind]]),
    ['excludePhrases', rules.excludePhrases],
    ['ignoreSenders', rules.ignoreSenders],
  ];
  for (const [field, list] of lists) {
    const isSender = field === 'ignoreSenders';
    const items = list.map((item) => (isSender ? sender(clean(item)) : clean(item))).filter(Boolean);
    const unusable = items.find((item) => !(isSender ? SENDER.test(item) : phraseKey(item)));
    if (items.some((item) => item.length > RULE_LIMITS.chars)) {
      issues[field] = `Keep each line to ${RULE_LIMITS.chars} characters.`;
    } else if (unusable) {
      issues[field] = isSender
        ? `“${unusable}” isn’t an email address or a domain such as example.com.`
        : `“${unusable}” has no letters or numbers to look for.`;
    } else if (new Set(items.map((item) => item.toLowerCase())).size > RULE_LIMITS.items) {
      issues[field] = `Keep this list to ${RULE_LIMITS.items} lines.`;
    }
  }
  return issues;
}

// Generous bounds on what a form may post; sanitizing applies the real limits.
const posted = z.array(z.string().max(1000)).max(1000);
export const postedWordRules = z.object({
  watch: z.object({ rejection: posted, interview: posted, offer: posted, received: posted }),
  excludePhrases: posted,
  ignoreSenders: posted,
});
