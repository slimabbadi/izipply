import type { Profile } from './types';
import { norm } from './text';

export interface EnumOption {
  value: string;
  label: string;
  /** Written into free-text fields on German-language forms */
  de?: string;
  /** Tested against the normalised text of a form's option */
  match: RegExp;
}

const DECLINE =
  /decline|dont wish|do not wish|prefer not|rather not|choose not|not (to )?(answer|disclose|say|specify|self identify|identify)|(do not|dont) want to (answer|disclose|say|identify)|keine angabe|ohne angabe|nicht angeben|moechte ich nicht|keine auskunft/;

const opt = (value: string, label: string, match: RegExp, de?: string): EnumOption => ({
  value, label, ...(de ? { de } : {}), match,
});

const decline = opt('decline', "I don't wish to answer", DECLINE, 'Keine Angabe');

const yesNo: EnumOption[] = [
  opt('yes', 'Yes', /^(yes|y|ja)\b/, 'Ja'),
  opt('no', 'No', /^(no|n|nein)\b/, 'Nein'),
];

/** CEFR levels, plus the German words employers use instead of them. */
const languageLevel: EnumOption[] = [
  opt('native', 'Native', /muttersprach|native|mother ?tongue|erstsprache/, 'Muttersprache'),
  opt('c2', 'C2, business fluent', /\bc2\b|verhandlungssicher|business fluent|proficient/, 'C2 (verhandlungssicher)'),
  opt('c1', 'C1, fluent', /\bc1\b|fliessend|\bfluent\b|sehr gut/, 'C1 (fließend)'),
  opt('b2', 'B2, good', /\bb2\b|^gute?\b|upper intermediate|\bgood\b/, 'B2 (gute Kenntnisse)'),
  opt('b1', 'B1, intermediate', /\bb1\b|(?<!upper )intermediate|mittel/, 'B1'),
  opt('a2', 'A2, basic', /\ba2\b|grundkenntnis|grundlagen|\bbasic\b|elementary/, 'A2 (Grundkenntnisse)'),
  opt('a1', 'A1, beginner', /\ba1\b|anfaenger|beginner/, 'A1'),
];

export const ENUMS = {
  yesNo,
  languageLevel,
  salutation: [
    opt('mr', 'Mr (Herr)', /^(mr|herr)\b/, 'Herr'),
    opt('ms', 'Ms (Frau)', /^(ms|mrs|miss|frau)\b/, 'Frau'),
    opt('mx', 'Mx (Divers)', /^(mx|divers)\b|neutral/, 'Divers'),
    decline,
  ],
  gender: [
    opt('male', 'Male', /^(male|man|cis ?male|cisgender (male|man)|maennlich|mann)\b/, 'Männlich'),
    opt('female', 'Female', /^(female|woman|cis ?female|cisgender (female|woman)|weiblich|frau)\b/, 'Weiblich'),
    opt('nonbinary', 'Non-binary', /non ?binary|genderqueer|gender non|divers/, 'Divers'),
    decline,
  ],
  hispanic: [...yesNo, decline],
  race: [
    opt('native', 'American Indian or Alaska Native', /american indian|alaska/),
    opt('asian', 'Asian', /\basian\b/),
    opt('black', 'Black or African American', /\bblack\b|african/),
    opt('pacific', 'Native Hawaiian or Other Pacific Islander', /hawaiian|pacific/),
    opt('white', 'White', /\bwhite\b/),
    opt('hispanic', 'Hispanic or Latino', /hispanic|latin/),
    opt('multi', 'Two or more races', /two or more|multiracial|multiple/),
    decline,
  ],
  veteran: [
    opt('no', 'I am not a protected veteran', /\bnot\b.*veteran|^no\b/),
    opt('yes', 'I identify as a protected veteran', /^(?!.*\bnot\b).*(i am|identify as|identify).*(veteran|classification)|^yes\b/),
    decline,
  ],
  disability: [
    opt('no', "No, I don't have a disability", /^(no|nein)\b/, 'Nein'),
    opt('yes', 'Yes, I have a disability', /^(yes|ja)\b/, 'Ja'),
    decline,
  ],
} satisfies Record<string, EnumOption[]>;

/** The profile keys with pick-list answers, matching PROFILE_FIELDS' options. */
const FIELD_OPTIONS: Record<string, EnumOption[] | undefined> = {
  salutation: ENUMS.salutation,
  germanLevel: languageLevel,
  englishLevel: languageLevel,
  workAuthorized: yesNo,
  needsSponsorship: yesNo,
  willingToRelocate: yesNo,
  gender: ENUMS.gender,
  hispanic: ENUMS.hispanic,
  race: ENUMS.race,
  veteran: ENUMS.veteran,
  disability: ENUMS.disability,
};

type Rule = [key: string, test: RegExp, not?: RegExp];

/** Questions about someone other than the applicant: a referrer, an emergency contact. */
const NOT_YOU =
  /refer|recruiter|emergency|reference|manager|supervisor|hiring|interviewer|empfehl|referenz|notfall|ansprechpartner|vorgesetzt|personalverantwortlich|werber/;

/**
 * Classification rules over normalised label text (umlauts spelled out), tried in
 * order. Order matters: sponsorship questions often also say "authorized", "preferred
 * first name" contains "first name", "email address" contains "address", and
 * "Vor- und Nachname" must win over "Nachname".
 */
const RULES: Rule[] = [
  ['salutation', /\banrede\b|salutation|form of address/],
  ['academicTitle', /akademische[rn]? (titel|grad)|academic (title|degree)|^titel$|^title (dr|prof)/],
  ['gender', /\bgender\b|\bsex\b|geschlecht/, /orientation|transgender/],
  ['hispanic', /hispanic|latin(o|a|x)/],
  ['race', /\brace\b|ethnicity|ethnic/],
  ['veteran', /veteran/],
  ['disability', /disabilit|schwerbehinder|behinderung/],
  ['pronouns', /pronoun|pronomen/],
  ['birthDate', /date of birth|birth ?date|birthday|geburtsdatum|geburtstag|\bdob\b/],
  ['nationality', /nationalit|citizenship|staatsangehoerig|staatsbuergerschaft/],
  ['germanLevel', /deutsch ?(sprach)?(kenntnis|niveau)|sprachkenntnisse deutsch|deutsch sprachkenntnis|german (language )?(level|skills|proficiency|knowledge)|level of german|speak german|^deutsch$|^german$/],
  ['englishLevel', /englisch ?(sprach)?(kenntnis|niveau)|sprachkenntnisse englisch|englisch sprachkenntnis|english (language )?(level|skills|proficiency|knowledge)|level of english|speak english|^englisch$|^english$/],
  // Asked whether you need sponsorship, unless it asks about the right to work *without* it.
  ['needsSponsorship', /sponsor|\bvisa\b|\bvisum\b/, /without ([a-z]+ ){0,2}(sponsor|visa)|ohne ([a-z]+ ){0,2}(visum|sponsor)/],
  ['workAuthorized', /authori[sz]ed to work|work authori[sz]ation|legally (eligible|permitted|able|allowed) to work|eligib(le|ility) to work|right to work|work permit|permitted to work|arbeitserlaubnis|arbeitsgenehmigung|aufenthaltstitel|arbeitsberechtigung|berechtigt.* zu arbeiten/],
  ['willingToRelocate', /relocat|umzug|umzieh|umzuzieh|umsiedl/],
  ['salary', /salary|compensation|pay (range|expectation)|desired (pay|rate)|expected (pay|ctc|rate)|rate expectation|\bctc\b|gehalt|verguetung|einkommensvorstellung/],
  // startDate before noticePeriod: "Earliest starting date (including notice period)" asks for a date.
  ['startDate', /start date|when (can|could) you start|available to start|earliest (possible )?start|availability to (start|join)|soonest|eintrittstermin|eintrittsdatum|fruehestmoeglich|verfuegbar ab|verfuegbarkeit|starttermin|arbeitsbeginn|\beintritt\b/],
  ['noticePeriod', /notice period|kuendigungsfrist/],
  ['yearsExperience', /years (of )?(relevant |professional |work |total |industry )?experience|how many years|jahre (an )?(berufs)?erfahrung|berufserfahrung|jahren erfahrung/],
  ['linkedin', /linked ?in/],
  ['xing', /\bxing\b/],
  ['github', /git ?hub|git ?lab/],
  ['portfolio', /portfolio|personal (web ?)?site|\bwebsite\b|\bweb site\b|\bblog\b|webseite|homepage|internetseite/],
  ['email', /\be ?mail\b/, NOT_YOU],
  ['phone', /\b(phone|mobile|cell|telephone)\b|telefon|\bmobil|handy|rufnummer/, new RegExp(`${NOT_YOU.source}|type|extension|\\bext\\b|country code|device|vorwahl|\\bart\\b`)],
  ['preferredName', /preferred (first )?name|nick ?name|goes by|rufname|bevorzugter (vor)?name|spitzname/],
  ['fullName', /vor ?(und|&)? ?nachname|vor (und|&) zuname|vorname (und|&) (nach|zu|familien)name|vollstaendiger name|name vorname/, NOT_YOU],
  ['firstName', /\b(first|given) ?name\b|^fname$|^first$|vorname/, NOT_YOU],
  ['lastName', /\b(last|family|sur) ?name\b|^lname$|^last$|nachname|familienname|zuname/, NOT_YOU],
  ['fullName', /^((your|full|legal|official|complete|candidate|applicant|ihr|dein) )*name$|\bfull (legal |official )?name\b|\blegal name\b/, NOT_YOU],
  ['gradYear', /graduat(ion|ed)? (year|date)|year (of )?graduat|grad year|expected graduation|abschlussjahr|jahr des abschlusses/],
  ['major', /\bmajor\b|field of study|discipline|concentration|area of study|studiengang|studienfach|fachrichtung/],
  ['degree', /\bdegree\b|abschluss/, /jahr|year|datum/],
  ['school', /school|university|college|institution|hochschule|universitaet|\buni\b|bildungseinrichtung/],
  ['currentCompany', /current (company|employer)|current ?\/ ?most recent (company|employer)|(most )?recent (company|employer)|^employer$|^(current )?company( name)?$|(aktuelle[rs]?|derzeitige[rs]?|letzte[rs]?) (arbeitgeber|unternehmen)|^arbeitgeber$/],
  ['currentTitle', /current (job )?(title|role|position)|current ?\/ ?most recent (job )?(title|role|position)|(most )?recent (job )?(title|position|role)|^(job )?title$|(aktuelle|derzeitige|letzte) (position|stelle|taetigkeit|rolle)|berufsbezeichnung|jobtitel/],
  ['address1', /\baddress\b|street|strasse|anschrift|adresse|hausnummer/, /e ?mail|\bip\b|web|url|line 2|address 2|zusatz/],
  ['postalCode', /\bzip\b|postal|post ?code|\bplz\b|postleitzahl/],
  ['location', /\blocation\b|where are you (currently )?(located|based)|current (city|location)|city (and|&) (state|country)|based in|aktueller standort|wo (wohnst|lebst) du|wo (wohnen|leben) sie/],
  ['city', /\bcity\b|\btown\b|\bort\b|\bstadt\b|wohnort/],
  ['state', /\b(state|province|region|county)\b|bundesland/],
  ['country', /\bcountry\b|\bland\b|wohnland/, /code|citizenship|vorwahl|staatsangehoerig/],
];

/** HTML autocomplete tokens are the most reliable signal when a site bothers to set them. */
const AUTOCOMPLETE: Record<string, string> = {
  'honorific-prefix': 'salutation',
  'given-name': 'firstName',
  'family-name': 'lastName',
  name: 'fullName',
  nickname: 'preferredName',
  email: 'email',
  tel: 'phone',
  'tel-national': 'phone',
  'address-line1': 'address1',
  'street-address': 'address1',
  'address-level2': 'city',
  'address-level1': 'state',
  'postal-code': 'postalCode',
  country: 'country',
  'country-name': 'country',
  bday: 'birthDate',
  organization: 'currentCompany',
  'organization-title': 'currentTitle',
};

export interface FieldSignals {
  /** Visible question/label text */
  question: string;
  /** name/id attributes, used only when the label says nothing useful */
  hints: string;
  autocomplete: string;
  inputType: string;
  /** Dropdown, radio group or similar: the answer is picked, not written */
  choice?: boolean;
}

function byRules(text: string): string | null {
  if (!text) return null;
  for (const [key, test, not] of RULES) {
    if (test.test(text) && !not?.test(text)) return key;
  }
  return null;
}

/** Map a form field to a profile key, or null if it's not something the profile knows. */
export function classify(s: FieldSignals): string | null {
  const q = norm(s.question);
  const key = byRules(q);
  // A label naming the field beats autocomplete, which some sites set wrong
  // (Recruitee marks "Vor- und Nachname" and plain "Name" alike as "name").
  const auto = AUTOCOMPLETE[s.autocomplete.toLowerCase().split(/\s+/).pop() ?? ''];
  if (auto && (!key || key === 'fullName' || auto === key)) return auto;
  // Long free-text questions ("Describe a time you relocated a service...") only share a
  // keyword with a profile field. Long multiple-choice ones ("Will you now or in the
  // future require sponsorship...") are still the yes/no question they look like.
  const long = q.split(' ').length > 14;
  if (key && (!long || (s.choice && FIELD_OPTIONS[key]))) return key;
  if (!q) {
    if (s.inputType === 'email') return 'email';
    if (s.inputType === 'tel') return 'phone';
    return byRules(s.hints);
  }
  return null;
}

/** The string to put into a field for `key`, including derived keys like fullName. */
export function profileValue(profile: Profile, key: string): string {
  const p = (k: string) => (profile[k] ?? '').trim();
  switch (key) {
    case 'fullName':
      return [p('firstName'), p('lastName')].filter(Boolean).join(' ');
    case 'preferredName':
      return p('preferredName') || p('firstName');
    case 'location':
      return p('location') || [p('city'), p('state'), p('country')].filter(Boolean).join(', ');
    default:
      return p(key);
  }
}

/** Human-readable value for enum keys, e.g. "yes" -> "Yes", or "Ja" on a German form. */
export function displayValue(key: string, value: string, german = false): string {
  const option = FIELD_OPTIONS[key]?.find((o) => o.value === value);
  if (!option) return value;
  return german && option.de ? option.de : option.label;
}

export function enumMatcher(key: string, value: string): RegExp | undefined {
  return FIELD_OPTIONS[key]?.find((o) => o.value === value)?.match;
}

/** ISO "1990-04-23" as the field expects it: from its placeholder, else by page language. */
export function formatDate(iso: string, placeholder: string, german: boolean): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return iso;
  const [, y, mo, d] = m;
  const ph = placeholder.toLowerCase();
  const sep = ph.match(/(?:dd|tt)([./-])(?:mm)/)?.[1];
  if (sep) return `${d}${sep}${mo}${sep}${y}`;
  if (/mm[./-]dd/.test(ph)) return `${mo}/${d}/${y}`;
  if (/yyyy[./-]mm|jjjj[./-]mm/.test(ph)) return iso;
  return german ? `${d}.${mo}.${y}` : iso;
}
