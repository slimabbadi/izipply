/**
 * Guesses which company and role an application email is about, from the subject, the text and
 * the sender. Only a suggestion: the owner checks it before a job is added.
 */
import {
  ARROW, cleanCompany, companyFromDisplay, CONFIRMATION_END, CONFIRMATION_LEAD, displayIsStranger, isNotCompany, NOT_EMPLOYERS, parseSender,
  plainText, registrableLabel, systemSlugCompany, tidy, fromSlug,
} from './mail-match';
import { cleanTitle } from '@shared/text';

export { ARROW, CONFIRMATION_END, CONFIRMATION_LEAD, isNotCompany, plainText };

interface Mail {
  from: string;
  subject: string;
  text: string;
}

/** Any character that doesn't end a sentence; a dot inside a word or number ("Node.js", "85.000 €") doesn't. */
const IN_SENTENCE = String.raw`(?:[^.!?\n]|\.(?=\S))`;

/** The first character after a gap. Kept apart from the gap, or a long run of spaces is tried at every split. */
const PHRASE_START = String.raw`(?:[^\s.!?]|\.(?=\S))`;

/** "AW: Bewerbung …" is a reply to the owner's own mail, and "AW" isn't a company. */
const withoutReplyPrefix = (subject: string) => subject.replace(/^(?:(?:re|aw|wg|fwd?|antw)\s*:\s*)+/i, '');

const PHRASES: { pattern: RegExp; lowercaseOk: boolean; subjectOnly?: boolean; platform?: string }[] = [
  // "Recruiter | Gespräch bestätigt: Developer bei Acme": the employer, not the recruiter who booked it.
  {
    pattern: /(?:gespräch|\binterview)\b[^.!?\n]{0,100}?\bbei\s+(\S.*?)(?:[.!?\n|/]|:\s| - | – |$)/i,
    lowercaseOk: false,
    subjectOnly: true,
  },
  // "Acme | Your application", "Acme: Thank you", "Acme − Bewerbung als …"
  {
    pattern: /^([^:|]{2,40}?)\s*(?:[:|]| l | - | − | – )\s*(?:your application|deine bewerbung|ihre bewerbung|thank you|thanks|application|bewerbung)/i,
    lowercaseOk: false,
  },
  { pattern: /your application was sent to (.+)$/i, lowercaseOk: true },
  // Instaffo's news that an employer accepted the application. From anyone else it is a person's name.
  { pattern: /^(.+?) wants to meet you\b/i, lowercaseOk: true, subjectOnly: true, platform: 'instaffo' },
  { pattern: /deine bewerbung (?:wurde )?an (.+?) (?:gesendet|übermittelt)/i, lowercaseOk: true },
  // "applying to the UI/UX Engineer role at Acme", "Your application to Engineer (m/w/d) | Remote at Acme"
  {
    pattern: new RegExp(String.raw`\b(?:applying|applied|application)\s+(?:to|for)\s+(?:the\s+)?${PHRASE_START}${IN_SENTENCE}{1,119}?\sat\s+(\S.*?)(?:[.!?\n,|/]| - | – |$)`, 'i'),
    lowercaseOk: true,
  },
  {
    pattern: /\b(?:applying|applied|application|apply)\b[^.!?\n]{0,40}?\b(?:to|at|with)\s+(\S.*?)(?:[.!?\n|/]| - | – |$)/i,
    lowercaseOk: false,
  },
  {
    pattern: /\b(?:interest in|interest in joining|interesse an)\s+(\S.*?)(?:[.!?\n,|/]| - | und (?:dein|ihr|für|dass)|$)/i,
    lowercaseOk: false,
  },
  {
    pattern: /\b(?:bewerbung|stelle)\b[^.!?\n]{0,80}?\bbei\s+(\S.*?)(?:[.!?\n|/]|:\s| - | – | als | wurde | und (?:dein|ihr|für|dass)|$)/i,
    lowercaseOk: true,
  },
  // Last, for a name written in lowercase: "Thanks for applying to acme", never "… to Data Scientist at Acme".
  {
    pattern: /^(?:thanks|thank you) for applying (?:to|at|with) (?!(?:our|us|this|the|join|be|a|an)\b|.*\s(?:at|bei)\s)([^.!?|:]+?)[.!]*$/i,
    lowercaseOk: true,
    subjectOnly: true,
  },
];

const ROLE_WORDS =
  /\b(engineers?|developers?|entwickler|managers?|designers?|consultants?|position|role|stelle|job|werkstudent|praktikum|intern|(?:senior|junior|lead|staff|principal)\s+(?:full|front|back|software|web|data|product|devops|cloud)\S*)\b/i;

/** Company names start with a capital or a digit unless the phrase is one of the explicit ones, and aren't job titles or sentences. */
const looksLikeName = (name: string, lowercaseOk = false) =>
  name.length >= 3 && name.length <= 50 && !/^(?:https?|www)\b|:\/\//i.test(name)
  && (lowercaseOk ? /^[\p{L}\d]/u : /^[\p{Lu}\d]/u).test(name)
  && name.split(/\s+/).length <= 5 && !ROLE_WORDS.test(name);

function fromPhrases(mail: Mail): string {
  const platform = registrableLabel(parseSender(mail.from).domain);
  for (const [index, place] of [withoutReplyPrefix(mail.subject), mail.text.slice(0, 1500)].entries()) {
    for (const phrase of PHRASES) {
      if (phrase.subjectOnly && index > 0) continue;
      if (phrase.platform && phrase.platform !== platform) continue;
      const found = phrase.pattern.exec(place)?.[1];
      const name = found ? cleanCompany(found, { allowPlatform: true }) : '';
      if (looksLikeName(name, phrase.lowercaseOk)) return name;
    }
  }
  return '';
}

/**
 * The employer an application phrase names, from the subject or, failing that, the opening of
 * the body. Shared with mail matching so a stated employer claims only its own jobs.
 */
export function statedEmployer(mail: Mail): string {
  const plain = plainMail(mail);
  return fromPhrases(plain);
}

function fromSender(from: string): string {
  const sender = parseSender(from);
  // A LinkedIn InMail is signed by the person who wrote it, never by their employer.
  if (registrableLabel(sender.domain) === 'linkedin' && sender.local.startsWith('inmail')) return '';
  const slug = systemSlugCompany(sender);
  if (slug) return slug;
  const display = displayIsStranger(sender) ? '' : companyFromDisplay(sender.display, sender);
  if (display) return display;
  const label = registrableLabel(sender.domain);
  // A platform or applicant system's own domain never names the employer.
  if (label && !NOT_EMPLOYERS.has(label)) return cleanCompany(fromSlug(label));
  return '';
}

/** Longer than any real subject. The patterns here backtrack, so a sender must not choose how much they read. */
const SUBJECT_CHARS = 500;

const plainMail = ({ from, subject, text }: Mail): Mail => ({
  from: plainText(from), subject: plainText(subject).replace(/\s+/g, ' ').slice(0, SUBJECT_CHARS), text: plainText(text),
});

export function guessCompany(mail: Mail): string {
  const plain = plainMail(mail);
  return fromPhrases(plain) || fromSender(plain.from);
}

const ROLE: RegExp[] = [
  /\b(?:bewerbung|application)\s+(?:als|as|for(?: the)?)\s+(\S.*?)(?:\s(?:bei|at|position|role)\b|[|!.(]| - | – |$)/i,
  /\bfor the (.+?) (?:position|role)\b/i,
  /\bals (.+?) bei\b/i,
  /\bfür die (?:stelle|position)\s+(?:als\s+)?(\S.{0,118}?\S)\s+(?:wurde|bei|ist)\b/i,
  new RegExp(String.raw`\b(?:applying|applied|application)\s+(?:to|for)\s+(?:the\s+)?(${PHRASE_START}${IN_SENTENCE}*?)\s(?:(?:role|position)\s+)?at\b`, 'i'),
  // The role stands on the same line: the next one may start with any capital word.
  // "Deine Bewerbung auf die Position X (m/w/d)", "Interesse an der Stelle als X". Last: the ones above know where X ends.
  /\b(?:auf|für|um|an)\s(?:die|der)\s(?:(?:offene|ausgeschriebene)n?\s)?(?:stelle|position)[ \t](?:als[ \t])?["„“]?([^\s"„“].{0,118}?)(?:\s(?:bei|beworben|erhalten|eingegangen)\b|["“”|!(\n]|\.(?:\s|$)| - | – |$)/i,
];

const JOB_TITLE =
  /engineer|developer|entwickler|manager|designer|consultant|analyst|scientist|architect|specialist|executive|assistant|officer|director|owner|berater|ingenieur|werkstudent|praktik|trainee|devops|\b(?:lead|intern)\b/i;
const PROSE_TAIL = new RegExp(
  `(?:${[
    String.raw`\s+(?:(?:job|position|role|application)\s+)?(?:has been|have been|was)\s+(?:successfully\s+)?(?:received|submitted|sent)\b`,
    String.raw`\s+(?:and\s+)?(?:(?:we\s+)?will|we['’]ll)\s+(?:get back|be in touch)\b`,
    String.raw`\s+and\s+(?:for\s+)?your\s+interest\b`,
  ].join('|')}).*$`,
  'i',
);

/** "… als Developer wurde erfolgreich versendet", "… als Developer und dein Interesse": the sentence goes on after the role. */
const GERMAN_TAIL = /\s(?:(?:wurde|ist)|und\s(?:[Dd]eine?|[Ii]hre?|für|dass))\b.*$/;

function cleanRole(sentence: string): string {
  const raw = sentence.replace(GERMAN_TAIL, '');
  const role = raw.replace(PROSE_TAIL, '');
  return tidy(role === raw || JOB_TITLE.test(role) ? role : '');
}

/** Words of a sentence or a notice, which a job title in front of the company doesn't have. */
const NOT_A_TITLE = /\b(?:your|you|our|we|from|for|update|new|jobs|interview|application|survey|reminder|invitation|bewerbung|ihre?|deine?|unsere?)\b/i;

/** "Product Engineer (Web) - Acme": how applicant systems such as Workable title their mail. */
function roleBeforeCompany(subject: string, company: string): string {
  const line = withoutReplyPrefix(subject).trim();
  const tail = [' - ', ' – ', ' | '].map((dash) => dash + company).find((end) => line.toLowerCase().endsWith(end.toLowerCase()));
  if (!company || !tail) return '';
  // Only the (m/w/d) goes: the rest of the title stands as the employer wrote it.
  const title = cleanTitle(line.slice(0, -tail.length)).trim();
  return JOB_TITLE.test(title) && !NOT_A_TITLE.test(title) && title.length <= 80 ? title : '';
}

export function guessRole(mail: Mail, company = ''): string {
  const { subject, text } = plainMail(mail);
  const titled = roleBeforeCompany(subject, company);
  if (titled) return titled;
  for (const place of [subject, text.slice(0, 1500)]) {
    for (const pattern of ROLE) {
      const found = pattern.exec(place)?.[1];
      const role = found ? cleanRole(found) : '';
      if (role.length >= 2 && role.length <= 80 && /^[\p{Lu}\d(]/u.test(role) && role !== company) return role;
    }
  }
  return '';
}
