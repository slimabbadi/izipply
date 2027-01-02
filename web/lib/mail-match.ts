import { cleanTitle, norm } from '@shared/text';

/**
 * Pure rules for deciding which company an email is from, and which job it can claim.
 *
 * The sender counts only through its registrable domain, a company display name, or an applicant
 * system's company slug. A stated employer (an application phrase) wins over all of them. Running
 * text only names a company of two or more words; a one-word company needs its exact capitalised
 * spelling in the subject, unless it is an ordinary word. Applicant-system hosts and platforms are
 * never an employer by domain.
 */

export interface Mail {
  from: string;
  subject: string;
  text: string;
}

export interface Sender {
  address: string;
  local: string;
  domain: string;
  display: string;
}

export interface MatchableJob {
  id: string;
  company: string;
  title: string;
  status?: string;
  appliedAt?: Date | null;
}

export interface MatchCompany<T extends MatchableJob> {
  job: T;
  key: string;
}

export interface MailMatch<T extends MatchableJob> {
  found: T[];
  isSender: boolean;
  sender: Sender;
  /** The stated employer when it applies; empty when a non-platform sender matched its own company. */
  statedEmployer: string;
  matchedBy: 'stated' | 'sender' | 'subject' | 'body' | '';
  statedNotOnBoard: boolean;
  /** Any domain, display or slug sender match against a board company. */
  senderMatched: boolean;
}

/** Mail services, job boards and applicant tracking systems: their domain says nothing about the employer. */
export const NOT_EMPLOYERS = new Set([
  'gmail', 'googlemail', 'outlook', 'hotmail', 'live', 'yahoo', 'icloud', 'gmx', 'web', 't-online', 'posteo', 'proton', 'protonmail',
  'linkedin', 'stepstone', 'xing', 'indeed', 'glassdoor', 'monster', 'instaffo', 'join', 'wellfound', 'otta', 'welcometothejungle',
  'personio', 'greenhouse', 'greenhouse-mail', 'lever', 'ashbyhq', 'myworkday', 'myworkdayjobs', 'workday', 'smartrecruiters',
  'recruitee', 'recruitee-mail', 'recruitee-mailbox', 'softgarden', 'successfactors', 'jobs2web', 'onlyfy', 'teamtailor',
  'teamtailor-mail', 'workable', 'workablemail', 'bamboohr', 'jobvite', 'icims', 'rexx-systems', 'dvinci', 'concludis',
  'umantis', 'taleo', 'avature', 'pinpointhq', 'homerun', 'breezy', 'jazzhr', 'substack', 'mailchimp', 'sendgrid', 'mailgun',
  'amazonses', 'hubspot', 'revolut', 'experteer',
]);

const PLATFORM_KEYS = new Set([...NOT_EMPLOYERS].map((name) => name.replace(/[^a-z0-9]/g, '')));

const SUBDOMAIN_SLUG_PLATFORMS = new Set([
  'teamtailor-mail', 'teamtailor', 'workablemail', 'workable', 'ashbyhq', 'greenhouse-mail', 'greenhouse', 'lever',
  'smartrecruiters', 'recruitee-mail', 'recruitee-mailbox', 'recruitee', 'personio', 'revolut',
]);
const GENERIC_SUBDOMAIN = new Set([
  'www', 'm', 'mail', 'email', 'em', 'mg', 'news', 'info', 'jobs', 'job', 'careers', 'career', 'recruiting', 'recruitment',
  'hiring', 'talent', 'hr', 'no-reply', 'noreply', 'do-not-reply', 'notifications', 'notification', 'updates', 'digest', 'app',
  'apps', 'ats', 'apply', 'applications', 'applicant', 'applicants', 'candidate', 'candidates', 'reply', 'eu', 'us', 'uk', 'de', 'api', 'smtp', 'bounce', 'bounces', 'mailer', 'messaging',
]);
const SECOND_LEVEL_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au',
  'co.nz', 'net.nz', 'org.nz', 'co.jp', 'ne.jp', 'or.jp', 'com.br', 'com.mx', 'co.in', 'net.in', 'org.in', 'com.sg',
  'com.hk', 'com.tw', 'co.kr', 'co.za', 'com.tr', 'com.ar', 'com.co', 'com.pe', 'com.cn', 'com.my', 'co.id', 'co.th',
  'com.ph', 'com.vn', 'co.il', 'com.ua', 'com.pl', 'co.ae', 'com.sa', 'com.eg', 'com.ng', 'co.ke',
]);

export const LEGAL_WORDS = new Set([
  'gmbh', 'mbh', 'kgaa', 'ag', 'se', 'kg', 'ug', 'ev', 'inc', 'ltd', 'llc', 'corp', 'corporation', 'co', 'group', 'gruppe',
  'holding', 'holdings', 'bv', 'nv', 'sa', 'sas', 'sarl', 'plc', 'limited',
]);

const LEGAL_FORM = /\b(?:gmbh|mbh|kgaa|ag|se|kg|ug|ev|inc|ltd|llc|corp|corporation|group|gruppe|holding|holdings|bv|nv|s\.?a\.?|sas|sarl|plc|limited)\b\.?/i;

/** Mail pads words with invisible characters, non-breaking hyphens and narrow or non-breaking spaces, which no pattern expects. */
export const plainText = (text: string) => text
  .replace(/[\u00ad\u200b\u200c\u2060\ufeff]/g, '')
  .replace(/[\u2010\u2011]/g, '-')
  .replace(/[\u00a0\u202f]/g, ' ');

/** An arrow from a redirect or a job board: "-> indeed". */
export const ARROW = /(?:->|=>|[→➔])/;
/**
 * A job board or applicant tracking system by its bare name, a scrap of a German sentence ("bei Dir melden", "bei uns
 * entdecken", "bei der Stellensuche"), or the confirmation's own headline ("Application Received").
 */
const NOT_A_COMPANY =
  /^(?:(?:indeed|stepstone|linkedin|xing|glassdoor|monster|personio|workday|greenhouse|lever|ashby|smartrecruiters|recruitee|workable|teamtailor|revolut|experteer)(?:[- ]?mail(?:box)?)?|(?:dir|euch|ihnen)(?:\s+melden)?|uns(?:\s.*)?|(?:stellen|job)suche(?:\s.*)?|(?:application|bewerbung)\s+(?:received|eingegangen|erhalten))$/i;
/** "Deine Bewerbung mgm technology …", "… AG erhalten" and "… GmbH beworben hast" wrap the name in the mail's own words. */
export const CONFIRMATION_LEAD = /^(?:deine|ihre|your)\s+(?:bewerbung|application)\b\s*(?:(?:bei|an|at|to|with)\b)?\s*/i;
export const CONFIRMATION_END = /(?:\s+(?:wurde|erfolgreich|erhalten|eingegangen|übermittelt|gesendet|versendet|beworben|hast|haben))+$/i;
const PROSE_TAIL = new RegExp(
  `(?:${[
    String.raw`\s+(?:(?:job|position|role|application)\s+)?(?:has been|have been|was)\s+(?:successfully\s+)?(?:received|submitted|sent)\b`,
    String.raw`\s+(?:and\s+)?(?:(?:we\s+)?will|we['’]ll)\s+(?:get back|be in touch)\b`,
    String.raw`\s+and\s+(?:for\s+)?your\s+interest\b`,
  ].join('|')}).*$`,
  'i',
);

export const isNotCompany = (name: string) => NOT_A_COMPANY.test(name.trim());

export function tidy(name: string): string {
  return name
    .replace(/["“”]/g, '')
    .replace(/\s*[(\[].*$/, '')
    .replace(/[\s!.,:;|–-]+$/, '')
    .replace(/^the\s+/i, '')
    // "bei der Acme GmbH"; a capital article belongs to the name ("Die Zeit").
    .replace(/^(?:der|die|das|dem|den)\s+(?=\S)/, '')
    .trim();
}

/** The company in a captured name, or nothing when only a board, a system or a fragment is left. */
export function cleanCompany(raw: string, options: { allowPlatform?: boolean } = {}): string {
  const hadArrow = ARROW.test(raw);
  const parts = raw.split(ARROW).map((part) =>
    tidy(tidy(part).replace(CONFIRMATION_LEAD, '').replace(PROSE_TAIL, '').replace(CONFIRMATION_END, '')),
  );
  return parts.find((part) => part && (
    !isNotCompany(part) || (!!options.allowPlatform && !hadArrow && isPlatformName(part))
  )) ?? '';
}

/** "buying-labs-gmbh" -> "Buying Labs GmbH" */
export function fromSlug(slug: string): string {
  return slug
    .split('-')
    .filter(Boolean)
    .map((word) => (LEGAL_FORM.test(word) && word.length <= 5
      ? word.replace(/^gmbh$/i, 'GmbH').replace(/^(ag|se|kg|ug)$/i, (match) => match.toUpperCase())
      : word[0]!.toUpperCase() + word.slice(1)))
    .join(' ');
}

/** Longer than any real sender name, and the longest address mail allows (RFC 5321). A stranger chooses both. */
const DISPLAY_CHARS = 300;
const ADDRESS_CHARS = 320;

export function parseSender(from: string): Sender {
  const raw = plainText(from).trim();
  const bracketed = /<([^<>]+)>[^<>]*$/.exec(raw);
  const written = (bracketed?.[1] ?? raw).trim().replace(/^"|"$/g, '').toLowerCase();
  const address = written.length <= ADDRESS_CHARS ? written : '';
  const at = address.lastIndexOf('@');
  const local = at >= 0 ? address.slice(0, at) : '';
  const domain = at >= 0 ? address.slice(at + 1).replace(/\.$/, '') : '';
  const shown = bracketed ? raw.slice(0, bracketed.index) : '';
  const display = shown.trim().replace(/^"(.*)"$/, '$1').trim().slice(0, DISPLAY_CHARS);
  return { address, local, domain, display };
}

/** The one label before the public suffix, with a short list for two-part suffixes such as co.uk. */
export function registrableLabel(domain: string): string {
  const labels = domain.toLowerCase().split('.').filter(Boolean);
  if (labels.length < 2) return '';
  const lastTwo = labels.slice(-2).join('.');
  if (SECOND_LEVEL_SUFFIXES.has(lastTwo) && labels.length >= 3) return labels[labels.length - 3]!;
  return labels[labels.length - 2]!;
}

export function isPlatformDomain(domain: string): boolean {
  return NOT_EMPLOYERS.has(registrableLabel(domain));
}

/** After removing legal forms, umlaut spelling is in `norm`, and whole words keep their order. */
export function companyWords(name: string): string[] {
  return norm(name).split(' ').filter((word) => word && !LEGAL_WORDS.has(word));
}

export function companyKey(name: string): string {
  return companyWords(name).join(' ');
}

/** Grouping spelling: legal forms, umlauts, punctuation and spaces all drop. */
export function companyGroupKey(name: string): string {
  return companyWords(name).join('');
}

const leadingWords = (short: readonly string[], long: readonly string[]) =>
  short.length > 0 && short.length <= long.length && short.every((word, index) => long[index] === word);

/** Equal after legal forms, umlauts and spaces; or one is the other's leading whole words. */
export function namesAgree(one: string, other: string): boolean {
  const left = companyWords(one);
  const right = companyWords(other);
  if (!left.length || !right.length) return false;
  if (left.join('') === right.join('')) return true;
  return leadingWords(left, right) || leadingWords(right, left);
}

const displayLeadsWithCompany = (display: string, company: string) => {
  const shown = companyWords(display);
  const wanted = companyWords(company);
  if (!shown.length || !wanted.length) return false;
  if (shown.join('') === wanted.join('')) return true;
  return leadingWords(wanted, shown);
};

/** Empty when the name is too vague to search for, such as a job title saved as the company. */
export function searchableCompany(company: string, title = ''): string {
  const key = companyKey(company);
  return key.length > 2 && !` ${norm(title)} `.includes(` ${key} `) ? key : '';
}

const DOMAIN_SUFFIXES = new Set([
  'group', 'gruppe', 'careers', 'career', 'jobs', 'job', 'recruiting', 'recruitment', 'recruit', 'mail', 'email',
  'gmbh', 'mbh', 'kgaa', 'ag', 'se', 'kg', 'ug', 'holding', 'holdings', 'team', 'hr', 'talent',
]);

function domainLabelMatches(label: string, company: string): boolean {
  const words = norm(label).split(' ').filter(Boolean);
  const key = companyKey(company).replace(/ /g, '');
  if (!words.length || !key) return false;
  if (words.join('') === key) return true;
  for (let end = words.length; end > 1; end--) {
    if (!DOMAIN_SUFFIXES.has(words[end - 1]!)) break;
    if (words.slice(0, end - 1).join('') === key) return true;
  }
  return false;
}

/** Team and automation words a sender display wraps around the company. */
const SENDER_NOISE =
  /\b(hiring|recruiting|recruitment|recruiter|recruiters|talent(?:\s+acquisition)?|careers?|jobs?|people(?:\s+team)?|hr|human\s+resources|team|karriere|personalabteilung|bewerbermanagement|notifications?|no-?reply|noreply|do-?not-?reply|mailer|updates?|digest|germany|deutschland)\b/gi;
const SENDER_NOISE_TEST =
  /\b(hiring|recruiting|recruitment|recruiter|recruiters|talent(?:\s+acquisition)?|careers?|jobs?|people(?:\s+team)?|hr|human\s+resources|team|karriere|personalabteilung|bewerbermanagement|notifications?|no-?reply|noreply|do-?not-?reply|mailer|updates?|digest|germany|deutschland)\b/i;
const COMPANY_WORDS =
  /^(?:group|gruppe|labs?|solutions?|technologies|technology|tech|systems?|software|digital|consulting|services?|partners?|studios?|media|health|care|bank|capital|ventures|industries|logistics|energy|mobility|works|motors|global|international|ai|data|cloud|security|networks|analytics|robotics|finance|company)$/i;
/** Words that make a display read as a person rather than a company. */
const PERSON_WORDS = /^(?:person|user|someone|unknown|candidate|applicant|mr|mrs|ms|dr)$/i;
const GIVEN_NAMES = new Set([
  'alex', 'alice', 'alina', 'amira', 'andreas', 'anna', 'anton', 'ben', 'birgit', 'bob', 'carol', 'charlotte',
  'chris', 'christina', 'clara', 'daniel', 'david', 'elias', 'emil', 'emilia', 'emma', 'eva', 'evelyn', 'felix',
  'finn', 'frida', 'fritz', 'grace', 'greta', 'hannah', 'hans', 'helena', 'ingrid', 'irene', 'jakob', 'james', 'jane',
  'jan', 'jens', 'jonas', 'john', 'julia', 'julian', 'katharina', 'kathrin', 'karl', 'klara', 'lara', 'laura', 'lea',
  'leon', 'lena', 'lilly', 'lina', 'lisa', 'lukas', 'mara', 'maria', 'marie', 'martin', 'matteo', 'max', 'maximilian',
  'mia', 'michael', 'mila', 'monika', 'moritz', 'nadia', 'nina', 'noah', 'noor', 'oliver', 'omar', 'oscar', 'oskar',
  'paul', 'petra', 'philipp', 'peter', 'robert', 'sabine', 'sam', 'sara', 'sarah', 'sebastian', 'simon', 'sofia',
  'sophie', 'stefan', 'susanne', 'thomas', 'tobias', 'tom', 'wolfgang', 'yusuf', 'zara',
]);

function isPlatformName(name: string): boolean {
  const compact = norm(name).replace(/ /g, '');
  return !!compact && PLATFORM_KEYS.has(compact);
}

function localLooksLikeName(local: string, name: string): boolean {
  const localKey = norm(local).replace(/ /g, '');
  const nameKey = norm(name).replace(/ /g, '');
  return !!nameKey && localKey.length > 0 && (localKey === nameKey || localKey.startsWith(nameKey) || localKey.endsWith(nameKey));
}

/**
 * The employer a sender display name names, with team and automation words removed. A person's
 * name, a platform's own name, or anything too uncertain returns ''.
 */
export function companyFromDisplay(display: string, sender?: Sender): string {
  if (!display.trim()) return '';
  // One space between words first: the patterns below then never search a long run of them.
  let text = plainText(display).replace(/\s+/g, ' ').trim();
  text = text.replace(/ (?:via|from|through|durch) .*$/i, '');
  // Recruitee signs as "Acme/Backend Developer": what stands before a role is a company, not a person.
  const beforeRole = sender && registrableLabel(sender.domain).startsWith('recruitee')
    ? /^([^/]{2,})\/[^/]*\b(?:engineer|developer|entwickler|manager|designer|consultant|architect|analyst)\b/i.exec(text)?.[1]
    : undefined;
  text = beforeRole ?? text;
  // "Sahar Example - Acme GmbH": a person signing for a company names it in the part with a legal form.
  const signed = text.split(/\s+[-–|]\s+/);
  if (signed.length > 1) text = signed.find((part) => LEGAL_FORM.test(part)) ?? text;
  const hadTeamWords = beforeRole !== undefined || SENDER_NOISE_TEST.test(text);
  text = text.replace(SENDER_NOISE, ' ');
  const name = cleanCompany(text);
  if (!name || isNotCompany(name) || isPlatformName(name)) return '';
  const hasLegal = LEGAL_FORM.test(name);
  if (sender && localLooksLikeName(sender.local, name) && !hasLegal && !hadTeamWords) return '';
  const words = name.split(/\s+/).filter(Boolean);
  const givenName = GIVEN_NAMES.has(words[0]!.toLowerCase());
  const personWord = words.some((word) => PERSON_WORDS.test(word));
  if (words.length === 1) {
    if ((givenName || personWord) && !hasLegal && !hadTeamWords) return '';
    return name;
  }
  if (hasLegal || hadTeamWords || words.some((word) => COMPANY_WORDS.test(word))) return name;
  if (givenName || personWord) return '';
  return name;
}

/**
 * A company's own domain names the employer when the display is only a few plain words that share nothing with it:
 * "Robin Beispiel <candidate-7f3k@karriere.nordwerft.example>" is a recruiter, whatever the mailbox is called.
 * A legal form, a team word, a word such as "Labs" or a domain made of its initials ("Blaue Laterne" at bl.example)
 * makes the display a company, and then it stands.
 */
export function displayIsStranger(sender: Sender): boolean {
  const label = registrableLabel(sender.domain);
  if (!label || NOT_EMPLOYERS.has(label)) return false;
  const words = plainText(sender.display).split(/\s+/).filter(Boolean);
  if (words.length < 2 || !words.every((word) => /^\p{L}[\p{L}.'’-]*$/u.test(word))) return false;
  const isCompany = LEGAL_FORM.test(sender.display) || SENDER_NOISE_TEST.test(sender.display)
    || words.some((word) => COMPANY_WORDS.test(word));
  const domain = norm(label).replace(/ /g, '');
  const initials = companyWords(sender.display).map((word) => word[0]).join('');
  return !isCompany && norm(label).split(' ')[0] !== initials && !companyWords(sender.display).some((word) => word.length > 2 && domain.includes(word));
}

/** The company slug an applicant system uses: Personio's local part or a known subdomain. */
export function systemSlugCompany(sender: Sender): string {
  const label = registrableLabel(sender.domain);
  if (label === 'personio') {
    const slug = /^(.+?)(?:-\d+)?-jobs$/.exec(sender.local)?.[1];
    if (slug) {
      const name = cleanCompany(fromSlug(slug));
      if (name && !isNotCompany(name) && !isPlatformName(name)) return name;
    }
  }
  if (!SUBDOMAIN_SLUG_PLATFORMS.has(label)) return '';
  const labels = sender.domain.toLowerCase().split('.').filter(Boolean);
  const lastTwo = labels.slice(-2).join('.');
  const suffixLabels = SECOND_LEVEL_SUFFIXES.has(lastTwo) ? 2 : 1;
  const baseIndex = labels.length - 1 - suffixLabels;
  const subdomains = labels.slice(0, Math.max(baseIndex, 0));
  const slug = subdomains.find((part) => !GENERIC_SUBDOMAIN.has(part));
  if (!slug) return '';
  const name = cleanCompany(fromSlug(slug));
  return name && !isNotCompany(name) && !isPlatformName(name) ? name : '';
}

/** A sender display or slug names the company as its equal or leading whole words. */
function displayMatchesCompany(display: string, company: string): boolean {
  return displayLeadsWithCompany(display, company);
}

/** Rule 1a: a non-platform registrable domain label names the company. */
export function senderDomainMatchesCompany(sender: Sender, company: string): boolean {
  const key = companyKey(company);
  const label = registrableLabel(sender.domain);
  if (!key || !label || NOT_EMPLOYERS.has(label)) return false;
  return domainLabelMatches(label, company);
}

export function senderMatchesCompany(sender: Sender, company: string): boolean {
  const key = companyKey(company);
  if (!key) return false;
  if (senderDomainMatchesCompany(sender, company)) return true;
  const slug = systemSlugCompany(sender);
  if (slug && namesAgree(slug, company)) return true;
  const display = companyFromDisplay(sender.display, sender);
  return !!display && displayMatchesCompany(display, company);
}

/** Ordinary words a one-word company must not be recognised by from running text or a subject. */
export const ORDINARY_COMPANY_WORDS = new Set([
  'reply', 'hero', 'staff', 'range', 'monday', 'develop', 'google', 'apple', 'join', 'indeed', 'personio', 'linkedin',
  'xing', 'cal', 'hawk', 'kake', 'notion', 'linear', 'stripe',
].map(norm));

function exactCompanyToken(company: string, key: string): string {
  const withoutLegal = plainText(company).replace(LEGAL_FORM, ' ');
  const token = (withoutLegal.match(/[\p{L}\p{N}]+/gu) ?? []).find((word) => norm(word) === key);
  return token ?? '';
}

/** A one-word company matches the subject only in the company's exact spelling with a capital. */
export function subjectMatchesCompany(company: string, subject: string): boolean {
  const key = companyKey(company);
  if (!key) return false;
  if (key.includes(' ')) return ` ${norm(subject)} `.includes(` ${key} `);
  if (ORDINARY_COMPANY_WORDS.has(key)) return false;
  const token = exactCompanyToken(company, key);
  if (!token || !/^\p{Lu}/u.test(token)) return false;
  return (plainText(subject).match(/[\p{L}\p{N}]+/gu) ?? ([] as string[])).includes(token);
}

/** Two or more words still match anywhere in the body; a one-word name never does. */
export function bodyMatchesCompany(company: string, text: string): boolean {
  const key = companyKey(company);
  return key.includes(' ') && ` ${norm(text)} `.includes(` ${key} `);
}

interface PreparedCompany<T extends MatchableJob> {
  job: T;
  key: string;
  words: string[];
  compact: string;
  multiWord: boolean;
  subjectToken: string;
}

interface PreparedIndex<T extends MatchableJob> {
  entries: PreparedCompany<T>[];
  multiWord: PreparedCompany<T>[];
  bySubjectToken: Map<string, PreparedCompany<T>[]>;
}

const PREPARED_CACHE = new WeakMap<readonly MatchCompany<MatchableJob>[], PreparedIndex<MatchableJob>>();

function prepareCompanies<T extends MatchableJob>(companies: readonly MatchCompany<T>[]): PreparedIndex<T> {
  const cached = PREPARED_CACHE.get(companies as readonly MatchCompany<MatchableJob>[]);
  if (cached) return cached as PreparedIndex<T>;
  const entries: PreparedCompany<T>[] = [];
  const multiWord: PreparedCompany<T>[] = [];
  const bySubjectToken = new Map<string, PreparedCompany<T>[]>();
  for (const entry of companies) {
    if (!entry.key) continue;
    const words = companyWords(entry.job.company);
    if (!words.length) continue;
    const key = words.join(' ');
    const compact = words.join('');
    const isMulti = key.includes(' ');
    let subjectToken = '';
    if (!isMulti && !ORDINARY_COMPANY_WORDS.has(key)) {
      const token = exactCompanyToken(entry.job.company, key);
      if (token && /^\p{Lu}/u.test(token)) subjectToken = token;
    }
    const prepared: PreparedCompany<T> = { job: entry.job, key, words, compact, multiWord: isMulti, subjectToken };
    entries.push(prepared);
    if (isMulti) {
      multiWord.push(prepared);
    } else if (subjectToken) {
      const bucket = bySubjectToken.get(subjectToken);
      if (bucket) bucket.push(prepared);
      else bySubjectToken.set(subjectToken, [prepared]);
    }
  }
  const index: PreparedIndex<T> = { entries, multiWord, bySubjectToken };
  PREPARED_CACHE.set(companies as readonly MatchCompany<MatchableJob>[], index as PreparedIndex<MatchableJob>);
  return index;
}

/** Precomputed domain keys for a non-platform registrable label, stripping trailing domain suffixes. */
function domainKeys(label: string): Set<string> {
  const keys = new Set<string>();
  if (!label || NOT_EMPLOYERS.has(label)) return keys;
  const words = norm(label).split(' ').filter(Boolean);
  if (!words.length) return keys;
  keys.add(words.join(''));
  for (let end = words.length; end > 1; end--) {
    if (!DOMAIN_SUFFIXES.has(words[end - 1]!)) break;
    keys.add(words.slice(0, end - 1).join(''));
  }
  return keys;
}

function wordsAgree(left: readonly string[], leftCompact: string, right: readonly string[], rightCompact: string): boolean {
  if (!left.length || !right.length) return false;
  if (leftCompact === rightCompact) return true;
  return leadingWords(left, right) || leadingWords(right, left);
}

export function matchMail<T extends MatchableJob>(
  companies: readonly MatchCompany<T>[],
  mail: Mail,
  statedEmployer: string,
): MailMatch<T> {
  const sender = parseSender(mail.from);
  const index = prepareCompanies(companies);
  const label = registrableLabel(sender.domain);
  const platformSender = !!label && NOT_EMPLOYERS.has(label);

  // Precompute sender matching attributes once per email instead of once per tracked job.
  const domKeys = domainKeys(label);
  const slug = systemSlugCompany(sender);
  const slugWords = slug ? companyWords(slug) : [];
  const slugCompact = slugWords.join('');
  const display = companyFromDisplay(sender.display, sender);
  const displayWords = display ? companyWords(display) : [];
  const displayCompact = displayWords.join('');

  const matchesSender = (entry: PreparedCompany<T>): boolean => {
    if (domKeys.size > 0 && domKeys.has(entry.compact)) return true;
    if (slugWords.length > 0 && wordsAgree(slugWords, slugCompact, entry.words, entry.compact)) return true;
    if (displayWords.length > 0) {
      if (displayCompact === entry.compact || leadingWords(entry.words, displayWords)) return true;
    }
    return false;
  };

  const senderMatches: PreparedCompany<T>[] = [];
  const senderMatchIds = new Set<string>();
  for (const entry of index.entries) {
    if (matchesSender(entry)) {
      senderMatches.push(entry);
      senderMatchIds.add(entry.job.id);
    }
  }
  const senderMatched = senderMatches.length > 0;
  const stated = statedEmployer.trim().length >= 3 ? statedEmployer.trim() : '';

  let found: T[] = [];
  let matchedBy: MailMatch<T>['matchedBy'] = '';
  let statedNotOnBoard = false;
  let effectiveStated = '';

  if (stated && (platformSender || !senderMatched)) {
    effectiveStated = stated;
    const statedWords = companyWords(stated);
    const statedCompact = statedWords.join('');
    if (statedWords.length > 0) {
      for (const entry of index.entries) {
        if (wordsAgree(entry.words, entry.compact, statedWords, statedCompact)) found.push(entry.job);
      }
    }
    matchedBy = 'stated';
    if (!found.length) statedNotOnBoard = true;
  } else if (senderMatched) {
    found = senderMatches.map((entry) => entry.job);
    matchedBy = 'sender';
  } else {
    // Subject pass: normalize and tokenize once per email.
    const subjectPadded = ` ${norm(mail.subject)} `;
    const subjectTokens = new Set(plainText(mail.subject).match(/[\p{L}\p{N}]+/gu) ?? []);
    const subjectHits = new Set<T>();
    for (const token of subjectTokens) {
      const bucket = index.bySubjectToken.get(token);
      if (bucket) for (const entry of bucket) subjectHits.add(entry.job);
    }
    for (const entry of index.multiWord) {
      if (subjectPadded.includes(` ${entry.key} `)) subjectHits.add(entry.job);
    }
    if (subjectHits.size > 0) {
      // Preserve input order of `companies` for deterministic pickJob tie-breaking.
      found = index.entries.filter((entry) => subjectHits.has(entry.job)).map((entry) => entry.job);
      matchedBy = 'subject';
    } else if (index.multiWord.length > 0) {
      // Body pass: normalize the body once per email and check only multi-word companies.
      const bodyPadded = ` ${norm(mail.text)} `;
      for (const entry of index.multiWord) {
        if (bodyPadded.includes(` ${entry.key} `)) found.push(entry.job);
      }
      if (found.length) matchedBy = 'body';
    }
  }
  const isSender = found.length > 0 && found.some((job) => senderMatchIds.has(job.id));
  return { found, isSender, sender, statedEmployer: effectiveStated, matchedBy, statedNotOnBoard, senderMatched };
}

/** One role worded shorter than the other, or not known at all: every word of the shorter one is in the longer one. */
export function rolesAgree(one: string, other: string): boolean {
  const words = (role: string) => norm(cleanTitle(role)).split(' ').filter(Boolean);
  const [left, right] = [words(one), words(other)];
  return left.every((word) => right.includes(word)) || right.every((word) => left.includes(word));
}

export const REAPPLICATION_DAYS = 14;
const DAY_MS = 86_400_000;

/**
 * A receipt for a company already on the board is a new application when every matching job was
 * applied to more than 14 days before the receipt arrived. Unsent jobs keep the old behaviour.
 */
export function isNewApplication(
  kind: string,
  receivedAt: Date,
  matchingJobs: readonly { appliedAt?: Date | null }[],
): boolean {
  if (kind !== 'received' || !matchingJobs.length) return false;
  const cutoff = receivedAt.getTime() - REAPPLICATION_DAYS * DAY_MS;
  return matchingJobs.every((job) => !!job.appliedAt && job.appliedAt.getTime() < cutoff);
}
