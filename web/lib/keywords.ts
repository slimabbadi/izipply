import { norm } from '@shared/text';
import { phraseKey, type WatchKind, type WordRules } from './word-rules';

/**
 * Phrases that give away what an email means, in German and English. Upper case, umlauts and
 * punctuation don't matter. A * stands for up to 8 words in between.
 *
 * Checked from top to bottom, and the first hit wins. Rejections come first because they
 * also thank you for applying and mention interviews. Leave out words like "leider" or
 * "unfortunately" on their own: receipts use them too.
 */
export const KEYWORDS = {
  rejected: [
    // German
    'für andere * entschieden',
    'für einen anderen * entschieden',
    'für eine andere * entschieden',
    'anderen Kandidaten den Vorzug',
    'anderen Bewerbern den Vorzug',
    'nicht berücksichtigen',
    'nicht in die engere Auswahl',
    'nicht in die nähere Auswahl',
    'nicht weiter berücksichtigt',
    'Bewerbung nicht weiter',
    'Bewerbungsprozess nicht fortsetzen',
    'nicht weiterverfolgen',
    'leider * absagen',
    'leider * Absage',
    'leider keine Zusage',
    'leider keine positive',
    'leider * nicht anbieten',
    'leider gegen',
    'bereits besetzt',
    'anderweitig besetzt',
    'für deine weitere Suche',
    'für Ihre weitere Suche',
    'weiteren Jobsuche',
    'weiteren Bewerbungsweg',
    'weiteren beruflichen Weg',
    // English
    'not be moving forward',
    'not moving forward',
    'not move forward',
    'not to move forward',
    'won’t be moving forward',
    'forward with other',
    'forward with another',
    'proceed with other',
    'proceeding with other',
    'not to proceed',
    'not be proceeding',
    'not proceed with your',
    'not be progressing',
    'pursue other candidates',
    'pursuing other candidates',
    'other candidates whose',
    'position has been filled',
    'role has been filled',
    'no longer considering',
    'not been selected',
    'not selected',
    'not been successful',
    'not successful',
    'was unsuccessful',
    'been unsuccessful',
    'unable to offer you',
    'not able to offer you',
    'regret to inform',
    'unfortunately * other candidates',
    'luck * job search',
    'luck * your search',
    'success * job search',
    'success * your search',
  ],
  offer: [
    // German
    'Vertragsangebot',
    'Arbeitsvertrag',
    'Stelle anbieten',
    'Position anbieten',
    'Job anbieten',
    'Zusage',
    // English
    'pleased to offer you',
    'happy to offer you',
    'excited to offer you',
    'delighted to offer you',
    'like to offer you the',
    'like to offer you a position',
    'extend an offer',
    'extend you an offer',
    'offer letter',
    'employment contract',
  ],
  interview: [
    // German
    'laden dich * ein',
    'laden Sie * ein',
    'dich * einladen',
    'Sie * einladen',
    'Einladung zum',
    'Einladung zu einem',
    'Vorstellungsgespräch',
    'Bewerbungsgespräch',
    'Kennenlerngespräch',
    'Erstgespräch',
    'Telefoninterview',
    'Videointerview',
    'persönlich kennenlernen',
    'näher kennenlernen',
    'besser kennenlernen',
    'Terminvorschläge',
    'Termin vereinbaren',
    'Probearbeiten',
    'Probetag',
    // English
    // Not "invite you" alone: receipts end with "we invite you to learn more about us".
    'invite you * interview',
    'invite you * call',
    'invite you * conversation',
    'invite you * meeting',
    'invite you * chat',
    'interview invitation',
    'invitation to interview',
    'schedule a call',
    'schedule an interview',
    'schedule a time',
    'schedule your interview',
    'book a time',
    'book a slot',
    'set up a call',
    'set up an interview',
    'hop on a call',
    'love to chat',
    'love to speak',
    'like to speak with you',
    'get to know you',
    'your availability',
    'calendly.com',
    'phone screen',
    'coding challenge',
    'take-home',
    'technical assessment',
  ],
  received: [
    // German
    'Bewerbung erhalten',
    'Bewerbung * eingegangen',
    'Eingang deiner Bewerbung',
    'Eingang Ihrer Bewerbung',
    'Dank für deine Bewerbung',
    'Dank für Ihre Bewerbung',
    'danke für deine Bewerbung',
    // English
    'received your application',
    'application has been received',
    'application was received',
    'thank you for applying',
    'thanks for applying',
    'thank you for your application',
    'thanks for your application',
  ],
} as const;

export type Meaning = keyof typeof KEYWORDS;

const toPattern = (phrase: string) =>
  new RegExp(`(?:^| )${phrase.split('*').map(norm).join('(?: [a-z0-9]+){0,8} ')}(?= |$)`);

const RULES = (Object.keys(KEYWORDS) as Meaning[]).flatMap((meaning) =>
  KEYWORDS[meaning].map((phrase) => ({ meaning, phrase, pattern: toPattern(phrase) })),
);

/** Copy that lists or recommends jobs: its "Zusage" or "Arbeitsvertrag" is an advert, not an offer. */
const JOB_AD =
  /\b(?:jobagent|job alerts?|jobalert|jobempfehlung(?:en)?|job recommendations?|recommended jobs?|our recommendation|unsere empfehlung|passende[rn]? (?:jobs|stellen)|neue (?:jobs|stellenangebote)|matches your profile|your profile stands out|passt zu (?:deinem|ihrem) profil|weekly digest)\b/;
const AD_PRONE = new Set(['zusage', 'arbeitsvertrag'].map(norm));
/** "Coding challenge" in a practice newsletter isn't a hiring test. */
const PRACTICE = /\b(?:weekly digest|(?:daily|weekly|monthly) coding challenge)\b/;
/** "Teams can invite you to interview" sells a platform. "Our teams would like to invite you" doesn't match. */
const MARKETING_INVITE =
  /\b(?:teams|companies|employers)(?: (?:on|at) [a-z0-9]+| can| will| may| then| directly)* invite you to (?:an )?interview\b/g;
/** Subjects of a candidate survey or a request for documents: their thanks for applying is no receipt. */
const NOT_A_RECEIPT =
  /\b(?:survey|umfrage|meinung zaehlt|feedback|fehlende[n]? (?:unterlagen|dokumente)|weitere[n]? unterlagen|unterlagen (?:[a-z0-9]+ ){0,6}benoetigt|rueckfragen|missing documents?|additional documents?)\b/;

const WATCH_MEANING: Record<WatchKind, Meaning> = {
  rejection: 'rejected',
  offer: 'offer',
  interview: 'interview',
  received: 'received',
};
/** The order meanings are checked in, which is the order of KEYWORDS: rejections first. */
const WATCH_ORDER: WatchKind[] = ['rejection', 'offer', 'interview', 'received'];

const global = (pattern: RegExp) => new RegExp(pattern.source, 'g');
/** The same whole-word pattern for the owner's phrases. A key holds only letters, digits and spaces. */
const keyPattern = (key: string) => new RegExp(`(?:^| )${key}(?= |$)`, 'g');

type Span = [start: number, end: number];

function spans(words: string, pattern: RegExp): Span[] {
  return Array.from(words.matchAll(pattern), (hit) => [
    hit.index + (hit[0].startsWith(' ') ? 1 : 0),
    hit.index + hit[0].length,
  ]);
}

/**
 * Whether the pattern is in the words somewhere the owner didn't exclude. A match is silenced only
 * when it lies wholly inside an excluded phrase: excluding "Zusage" leaves "leider keine Zusage",
 * a rejection, alone.
 */
function found(words: string, pattern: RegExp, hidden: Span[]): boolean {
  return spans(words, pattern).some(([start, end]) => !hidden.some(([from, to]) => from <= start && end <= to));
}

/**
 * What an email means, and the phrase that says so. Undefined when no phrase is in it.
 * Pass the subject too, so a survey or a document request isn't read as a receipt.
 * The owner's `rules` add phrases to watch for and take phrases out.
 */
export function findMeaning(
  text: string,
  subject = '',
  rules?: WordRules,
): { meaning: Meaning; phrase: string } | undefined {
  const words = norm(text).replace(MARKETING_INVITE, ' ');
  const own = phraseKey(text);
  const excluded = (rules?.excludePhrases ?? []).map(phraseKey).filter(Boolean);
  const hiddenWords = (rules?.excludePhrases ?? []).map(norm).filter(Boolean).flatMap((key) => spans(words, keyPattern(key)));
  const hiddenOwn = excluded.flatMap((key) => spans(own, keyPattern(key)));
  const isAd = JOB_AD.test(words);
  const isPractice = PRACTICE.test(words);
  const isNotReceipt = NOT_A_RECEIPT.test(norm(subject));
  // Within a meaning the owner's phrases come first, and skip the built-in guards: they asked for them.
  for (const kind of WATCH_ORDER) {
    const meaning = WATCH_MEANING[kind];
    const custom = rules?.watch[kind].find((phrase) => {
      const key = phraseKey(phrase);
      return !!key && found(own, keyPattern(key), hiddenOwn);
    });
    if (custom) return { meaning, phrase: custom };
    const builtIn = RULES.find((r) => {
      if (r.meaning !== meaning) return false;
      // The owner can name a built-in phrase as it is listed, wildcard and all.
      if (excluded.includes(phraseKey(r.phrase))) return false;
      if (isAd && AD_PRONE.has(norm(r.phrase))) return false;
      if (isPractice && r.phrase === 'coding challenge') return false;
      if (isNotReceipt && r.meaning === 'received') return false;
      return found(words, global(r.pattern), hiddenWords);
    });
    if (builtIn) return { meaning: builtIn.meaning, phrase: builtIn.phrase };
  }
  return undefined;
}

/** Senders that only send job alerts, digests and newsletters. */
const BULK_SENDER =
  /(?:^(?:jobagent|digest|jobalerts?(?:-noreply)?)@|@(?:[a-z0-9-]+\.)*(?:jobagent\.stepstone\.de|leetcode\.com|substack\.com|updates\.whybrilliant\.com)$)/;

/**
 * Subjects of automated mail nobody needs to answer. Matched against the normalized subject, and
 * only the subject: receipts often mention a survey, a password or consent further down.
 */
const NOISE_SUBJECT: RegExp[] = [
  /\bweekly digest\b/,
  /^our recommendation\b/,
  /\byour profile stands out for this popular role\b/,
  // Unfinished applications. Anchored at the start, so a person's "Re: …" is never caught.
  /^(?:(?:reminder|erinnerung) )?(?:youre almost there )?(?:complete your application|submit your application|vervollstaendigen sie ihre bewerbung|schicken sie ihre bewerbung)\b/,
  // Sign-in codes, consent and surveys.
  /\bpasswort erstellen\b/,
  /\bsecurity code for your application\b/,
  /\brequest for consent to process your personal data\b/,
  /\bbitte bestaetige kurz deine e mail adresse\b/,
  /\bcomplete our anonymous survey\b/,
  /\bmeinung zaehlt feedback zu (?:ihrem|deinem) bewerbungsprozess\b/,
];

/** Automated nudges, which only count as noise from the platform that sends them. */
const NUDGES: { domain: string; subject: RegExp }[] = [
  {
    domain: 'instaffo.com',
    subject:
      /\b(?:your chat has gone quiet|your process is currently stuck|dein prozess haengt gerade fest|is still waiting for your reply|one message away from talking to|still pending your reply)\b/,
  },
  { domain: 'indeed.com', subject: /\bheben sie sich mit einer kurzen nachricht\b/ },
  { domain: 'indeedemail.com', subject: /\bheben sie sich mit einer kurzen nachricht\b/ },
];

/** An entry with a name before the @ is one address; otherwise it's a domain, subdomains included. */
function isFrom(address: string, entry: string): boolean {
  if (entry.includes('@')) return address === entry;
  const domain = address.slice(address.lastIndexOf('@') + 1);
  return domain === entry || domain.endsWith(`.${entry}`);
}

/** Asking for documents is a person or employer waiting on the owner, whatever else the subject says. */
const ASKS_FOR_DOCUMENTS = /\b(?:unterlagen|dokumente|documents?|rueckfragen)\b/;

/**
 * Whether an email is automated noise rather than a reply: a job alert or digest, an unfinished
 * application reminder, a sign-in code, consent request, survey or job-board nudge. It errs towards
 * showing: anything not listed here, or in the owner's ignored senders, goes on to the judge.
 */
export function isNoise(email: { from: string; subject: string }, rules?: WordRules): boolean {
  const address = (/<([^<>]+)>[^<>]*$/.exec(email.from)?.[1] ?? email.from).trim().toLowerCase();
  if (BULK_SENDER.test(address)) return true;
  if (rules?.ignoreSenders.some((entry) => isFrom(address, entry))) return true;
  const subject = norm(email.subject);
  const domain = address.slice(address.lastIndexOf('@') + 1);
  const from = (root: string) => domain === root || domain.endsWith(`.${root}`);
  if (NUDGES.some((n) => from(n.domain) && n.subject.test(subject))) return true;
  if (address === 'jobs-noreply@linkedin.com' && /^your application was viewed by\b/.test(subject)) return true;
  return !ASKS_FOR_DOCUMENTS.test(subject) && NOISE_SUBJECT.some((pattern) => pattern.test(subject));
}

export const JOB_WORDS =
  'bewerbung bewerbungsprozess bewerbungsunterlagen vorstellungsgespräch kandidat kandidaten application applying ' +
  'applied interview candidate candidates candidacy hiring recruiting recruiter';
const JOB_WORD_LIST = JOB_WORDS.split(' ').map(norm);

/** Whether an email is about applying for jobs, judged on this machine. */
export function mentionsJob(email: { subject: string; text: string }, rules?: WordRules): boolean {
  const words = ` ${norm(`${email.subject} ${email.text}`)} `;
  return (
    JOB_WORD_LIST.some((word) => words.includes(` ${word} `)) ||
    !!findMeaning(`${email.subject}\n${email.text}`, email.subject, rules)
  );
}
