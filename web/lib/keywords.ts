import { norm } from '@shared/text';
import { parseSender } from './mail-match';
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
    // Thanks for the documents, or for the interest and the application together. A request ("wir bitten um
    // Zusendung Ihrer Bewerbungsunterlagen") names the same things, so the thanks is part of each phrase.
    'Dank für deine Bewerbungsunterlagen',
    'Dank für Ihre Bewerbungsunterlagen',
    'Dank für die Zusendung deiner Bewerbung',
    'Dank für die Zusendung Ihrer Bewerbung',
    'Dank für die Zusendung deiner Bewerbungsunterlagen',
    'Dank für die Zusendung Ihrer Bewerbungsunterlagen',
    'Dank für die Übersendung deiner Bewerbungsunterlagen',
    'Dank für die Übersendung Ihrer Bewerbungsunterlagen',
    'Dank für * und die Zusendung deiner Bewerbung',
    'Dank für * und die Zusendung Ihrer Bewerbung',
    'Dank für * und die Zusendung deiner Bewerbungsunterlagen',
    'Dank für * und die Zusendung Ihrer Bewerbungsunterlagen',
    'Dank für dein Interesse * und deine Bewerbung',
    'Dank für Ihr Interesse * und Ihre Bewerbung',
    'Dank dass du dich * beworben hast',
    'Dank dass Sie sich * beworben haben',
    'danke dass du dich * beworben hast',
    'danke dass Sie sich * beworben haben',
    // "haben … erhalten", never "sobald wir Ihre Bewerbungsunterlagen erhalten".
    'haben deine Bewerbungsunterlagen erhalten',
    'haben Ihre Bewerbungsunterlagen erhalten',
    'bestätigen * den Eingang deiner Bewerbungsunterlagen',
    'bestätigen * den Eingang Ihrer Bewerbungsunterlagen',
    'den Eingang deiner Bewerbungsunterlagen * bestätigen',
    'den Eingang Ihrer Bewerbungsunterlagen * bestätigen',
    'haben deine Bewerbung für die Position * erhalten',
    'haben Ihre Bewerbung für die Position * erhalten',
    'Bewerbungsunterlagen sind eingegangen',
    'Bewerbungsunterlagen sind bei uns eingegangen',
    // A job board or applicant system says it passed the application on.
    'Bewerbung * wurde erfolgreich übermittelt',
    'Bewerbung * wurde erfolgreich versendet',
    'Bewerbung * wurde erfolgreich gesendet',
    'Bewerbung * wurde erfolgreich eingereicht',
    'Bewerbung wurde erfolgreich an',
    'Bewerbung * wurde übermittelt',
    'Bewerbung * wurde versendet',
    'Bewerbung * wurde abgeschickt',
    'Bewerbung wurde an * gesendet',
    'Bewerbung wurde an * übermittelt',
    // English
    'received your application',
    'application has been received',
    'application was received',
    'application was sent to',
    'application was submitted',
    'application * was submitted successfully',
    'application * was successfully submitted',
    'application * has been successfully submitted',
    // Personio's own English receipt says neither "thank you" nor "received".
    // Both sentences together: "we are reviewing applications" alone also invites people to apply.
    'time you invested in this application we are carefully reviewing applications',
    'thank you for submitting your application',
    'thanks for submitting your application',
    'thank you for applying',
    'thanks for applying',
    'thank you for your application',
    'thanks for your application',
  ],
} as const;

export type Meaning = keyof typeof KEYWORDS;

/** The words a * stands for. In a receipt none of them may say "not": "wurde an Acme nicht übermittelt". */
const GAP = '(?: [a-z0-9]+){0,8} ';
const GAP_WITHOUT_NOT = '(?: (?!(?:nicht|not) )[a-z0-9]+){0,8} ';
const toPattern = (phrase: string, meaning: Meaning) =>
  new RegExp(`(?:^| )${phrase.split('*').map(norm).join(meaning === 'received' ? GAP_WITHOUT_NOT : GAP)}(?= |$)`, 'g');

/** Copy that lists or recommends jobs: its "Zusage" or "Arbeitsvertrag" is an advert, not an offer. */
const JOB_AD =
  /\b(?:jobagent|job alerts?|jobalert|jobempfehlung(?:en)?|job recommendations?|recommended jobs?|our recommendation|unsere empfehlung|passende[rn]? (?:jobs|stellen)|neue (?:jobs|stellenangebote)|matches your profile|your profile stands out|passt zu (?:deinem|ihrem) profil|weekly digest)\b/;
const AD_PRONE = new Set(['zusage', 'arbeitsvertrag'].map(norm));

/** Built-in phrases, normalized and compiled once at module load, partitioned by meaning. */
const RULES = (Object.keys(KEYWORDS) as Meaning[]).flatMap((meaning) =>
  KEYWORDS[meaning].map((phrase) => ({
    meaning,
    phrase,
    key: phraseKey(phrase),
    adProne: AD_PRONE.has(norm(phrase)),
    literal: phrase.includes('*') ? null : norm(phrase),
    pattern: toPattern(phrase, meaning),
  })),
);
type Rule = (typeof RULES)[number];

const RULES_BY_MEANING: Record<Meaning, Rule[]> = {
  rejected: RULES.filter((rule) => rule.meaning === 'rejected'),
  offer: RULES.filter((rule) => rule.meaning === 'offer'),
  interview: RULES.filter((rule) => rule.meaning === 'interview'),
  received: RULES.filter((rule) => rule.meaning === 'received'),
};

/**
 * Combined literal pre-filter per meaning. When a meaning's literal pre-filter doesn't match, all
 * non-wildcard rules for that meaning are skipped in one pass; when it does match, individual
 * rules still run in exact priority order so precedence and exclusions stay unchanged.
 */
const literalPrefilter = (meaning: Meaning): RegExp | null => {
  const literals = RULES_BY_MEANING[meaning].flatMap((rule) => (rule.literal !== null ? [rule.literal] : []));
  return literals.length ? new RegExp(`(?:^| )(?:${literals.join('|')})(?= |$)`) : null;
};

const LITERAL_PREFILTER: Record<Meaning, RegExp | null> = {
  rejected: literalPrefilter('rejected'),
  offer: literalPrefilter('offer'),
  interview: literalPrefilter('interview'),
  received: literalPrefilter('received'),
};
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

/** The same whole-word pattern for the owner's phrases. A key holds only letters, digits and spaces. */
const keyPattern = (key: string) => new RegExp(`(?:^| )${key}(?= |$)`, 'g');

interface WatchRule {
  phrase: string;
  pattern: RegExp;
}
interface ExcludeRule {
  words: RegExp | null;
  own: RegExp | null;
}
interface CompiledRules {
  watch: Record<WatchKind, WatchRule[]>;
  excludeKeys: Set<string>;
  excludes: ExcludeRule[];
  hasWatch: boolean;
  hasExcludes: boolean;
}
/** The owner's lists are constant during a sync batch, so compile each WordRules instance once. */
const COMPILED_RULES = new WeakMap<WordRules, CompiledRules>();

function compileRules(rules: WordRules): CompiledRules {
  const existing = COMPILED_RULES.get(rules);
  if (existing) return existing;
  let hasWatch = false;
  const watch = {} as Record<WatchKind, WatchRule[]>;
  for (const kind of WATCH_ORDER) {
    const compiled: WatchRule[] = [];
    for (const phrase of rules.watch[kind]) {
      const key = phraseKey(phrase);
      if (!key) continue;
      compiled.push({ phrase, pattern: keyPattern(key) });
      hasWatch = true;
    }
    watch[kind] = compiled;
  }
  const excludeKeys = new Set<string>();
  const excludes: ExcludeRule[] = [];
  for (const phrase of rules.excludePhrases) {
    const key = phraseKey(phrase);
    if (key) excludeKeys.add(key);
    const normalized = norm(phrase);
    excludes.push({
      words: normalized ? keyPattern(normalized) : null,
      own: key ? keyPattern(key) : null,
    });
  }
  const compiled = {
    watch,
    excludeKeys,
    excludes,
    hasWatch,
    hasExcludes: excludes.some((rule) => rule.words || rule.own),
  };
  COMPILED_RULES.set(rules, compiled);
  return compiled;
}

type Span = [start: number, end: number];

function spans(words: string, pattern: RegExp): Span[] {
  const hits: Span[] = [];
  pattern.lastIndex = 0;
  for (let hit = pattern.exec(words); hit; hit = pattern.exec(words)) {
    hits.push([
      hit.index + (hit[0].startsWith(' ') ? 1 : 0),
      hit.index + hit[0].length,
    ]);
    if (hit[0].length === 0) pattern.lastIndex++;
  }
  pattern.lastIndex = 0;
  return hits;
}

/** Literal phrases are plain whole-word substring hits; only phrases with * need a regex. */
function literalSpans(words: string, phrase: string): Span[] {
  const hits: Span[] = [];
  for (let from = 0; ;) {
    const at = words.indexOf(phrase, from);
    if (at < 0) return hits;
    const end = at + phrase.length;
    if ((at === 0 || words[at - 1] === ' ') && (end === words.length || words[end] === ' ')) {
      hits.push([at, end]);
      from = end;
    } else {
      from = at + 1;
    }
  }
}

function unhidden(hits: Span[], hidden: Span[]): boolean {
  return hits.some(([start, end]) => !hidden.some(([from, to]) => from <= start && end <= to));
}

/**
 * Whether the pattern is in the words somewhere the owner didn't exclude. A match is silenced only
 * when it lies wholly inside an excluded phrase: excluding "Zusage" leaves "leider keine Zusage",
 * a rejection, alone.
 */
function found(words: string, pattern: RegExp, hidden: Span[]): boolean {
  return unhidden(spans(words, pattern), hidden);
}

function ruleSpans(words: string, rule: Rule): Span[] {
  return rule.literal !== null ? literalSpans(words, rule.literal) : spans(words, rule.pattern);
}

function findMeaningIn(
  normalized: string,
  text: string,
  subject: string,
  rules?: WordRules,
): { meaning: Meaning; phrase: string } | undefined {
  const words = normalized.replace(MARKETING_INVITE, ' ');
  const compiled = rules ? compileRules(rules) : undefined;
  const own = compiled?.hasWatch ? phraseKey(text) : '';
  const hiddenWords = compiled?.hasExcludes
    ? compiled.excludes.flatMap((rule) => (rule.words ? spans(words, rule.words) : []))
    : [];
  const hiddenOwn = compiled?.hasWatch && compiled.hasExcludes
    ? compiled.excludes.flatMap((rule) => (rule.own ? spans(own, rule.own) : []))
    : [];
  const isAd = JOB_AD.test(words);
  const isPractice = PRACTICE.test(words);
  const isNotReceipt = NOT_A_RECEIPT.test(norm(subject));
  // Within a meaning the owner's phrases come first, and skip the built-in guards: they asked for them.
  for (const kind of WATCH_ORDER) {
    const meaning = WATCH_MEANING[kind];
    const custom = compiled?.watch[kind].find((rule) => found(own, rule.pattern, hiddenOwn));
    if (custom) return { meaning, phrase: custom.phrase };
    if (isNotReceipt && meaning === 'received') continue;
    const prefilter = LITERAL_PREFILTER[meaning];
    const hasLiteralHit = prefilter ? prefilter.test(words) : false;
    const builtIn = RULES_BY_MEANING[meaning].find((r) => {
      if (r.literal !== null && !hasLiteralHit) return false;
      // The owner can name a built-in phrase as it is listed, wildcard and all.
      if (compiled?.excludeKeys.has(r.key)) return false;
      if (isAd && r.adProne) return false;
      if (isPractice && r.phrase === 'coding challenge') return false;
      return unhidden(ruleSpans(words, r), hiddenWords);
    });
    if (builtIn) return { meaning: builtIn.meaning, phrase: builtIn.phrase };
  }
  return undefined;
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
  return findMeaningIn(norm(text), text, subject, rules);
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
      /\b(?:your chat has gone quiet|your process is currently stuck|dein prozess haengt gerade fest|is (?:still )?waiting for (?:your reply|you)|one message away from talking to|how to move forward at|your interview invitation is waiting|still pending your reply|noch offen deine antwort auf die nachricht)\b/,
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
/** Extra words mentionsJob reads locally without widening the Gmail search query. */
const LOCAL_JOB_WORD_LIST = [...JOB_WORD_LIST, norm('beworben'), norm('position')];

/** Automated mailbox local parts: replies from these without job words are never shown or judged. */
const AUTOMATED_LOCAL =
  /^(?:no-?reply|noreply|do-?not-?reply|donotreply|notifications?|notify|mailer(?:-daemon)?|updates?|digest)$/;

/** Whether an email address is an automated mailbox rather than a person writing. */
export function isAutomatedSender(from: string): boolean {
  const { local } = parseSender(from);
  const tokens = local.split(/[^a-z0-9]+/).filter(Boolean);
  if (!tokens.length) return false;
  if (tokens.some((token) => AUTOMATED_LOCAL.test(token))) return true;
  const compact = tokens.join('');
  return compact.includes('noreply') || compact.includes('donotreply')
    || (tokens.includes('no') && tokens.includes('reply'))
    || (tokens.includes('do') && tokens.includes('not') && tokens.includes('reply'));
}

/** Whether an email is about applying for jobs, judged on this machine. */
export function mentionsJob(email: { subject: string; text: string }, rules?: WordRules): boolean {
  const text = `${email.subject}\n${email.text}`;
  const normalized = norm(text);
  const words = ` ${normalized} `;
  return (
    LOCAL_JOB_WORD_LIST.some((word) => words.includes(` ${word} `)) ||
    !!findMeaningIn(normalized, text, email.subject, rules)
  );
}
