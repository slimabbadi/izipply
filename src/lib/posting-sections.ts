/** Splits a posting's plain text into requirements and tasks by its English or German headings. */
import { sanitizeCompanyMeta, sanitizeItems } from './job-details';
import { norm } from './text';
import type { CompanyMeta } from './types';

export interface PostingSections {
  requirements: string[];
  tasks: string[];
  companyMeta?: Partial<CompanyMeta>;
}

type Section = 'requirements' | 'tasks' | 'other';

/** Matched against a whole heading in `norm` form, so umlauts are spelled out and punctuation is gone. */
const HEADINGS: [Section, RegExp][] = [
  ['requirements', /^((the |your |our |job |key |minimum |basic |preferred |required )?(requirements?|qualifications?|skills|experience|must haves?|nice to haves?|bonus points)(( and)? (requirements?|qualifications?|skills|experience))*|what (you(ll| will)? (bring|need)( to the (table|role|team))?|we(re| are)? looking for)|who you are|about you|your profile|you (have|bring|are|should have|might be a (good )?fit if( you)?)|(dein|ihr) profil|(deine |ihre )?qualifikationen|anforderungen|anforderungsprofil|(deine |ihre )?voraussetzungen|das bringst du( mit)?|das bringen sie( mit)?|(was )?(du|sie) (mitbringst|mitbringen)|was (du mitbringst|sie mitbringen)|(du bringst|sie bringen)( das)? mit|damit (ueberzeugst du|ueberzeugen sie)( uns)?|das zeichnet (dich|sie) aus|wen wir suchen)$/],
  ['tasks', /^((your |the |job |key |main )?(responsibilities|tasks|duties|mission|day to day)( and (responsibilities|duties|tasks))?|your (role|impact)|what (you(ll| will) (do|be doing|work on|own|be responsible for)|you do)|you will|your day to day|a day in the life|in this role( you(ll| will))?|(deine |ihre )?(aufgaben|aufgabengebiet|taetigkeiten)|(deine|ihre) (rolle|mission|verantwortung)|so sieht (dein|ihr) (arbeits)?alltag aus|das machst du|das machen sie)$/],
  ['other', /^((our |the )?(benefits|perks)( and (benefits|perks))?|what we offer( you)?|whats in it for you|we offer( you)?|(das|was) (bieten )?wir (dir |ihnen )?(bieten)?|wir bieten( dir| ihnen)?|unser angebot|(deine |ihre )?(vorteile|benefits)|compensation( and benefits)?|salary( and benefits)?|gehalt|about (us|the (company|team|role|job|position)|.{2,30})|ueber (uns|das unternehmen)|who we are|wer wir sind|how to apply|so bewirbst du dich|bewerbung|kontakt|contact( us)?|equal (opportunity|employment).*|our (values|culture|team|tech stack)|(our )?(interview|hiring|application) process|why (join( us)?|work (here|with us))|warum (wir|zu uns).*|location|standort|unternehmen|die stelle)$/],
];

function headingOf(text: string): Section | undefined {
  if (text.length > 80) return undefined;
  const label = norm(text.replace(/\([^)]*\)/g, ' '));
  // "About you" is a requirements heading, so it is tried before the catch-all "about …".
  return HEADINGS.find(([, pattern]) => pattern.test(label))?.[0];
}

const BULLET = /^(?:[•▪●◦‣∙■►▶✓✔☑➤→»·]\s*|(?:[-–—*]|\d{1,2}[.)])\s+)/;
/** Bullets glued into one line, as copying a list often leaves them. */
const INLINE_BULLET = /(?=[•▪●◦‣∙■])/;

const lines = (text: string) =>
  text.slice(0, 100_000).split(/\r\n?|\n/).flatMap((line) => line.split(INLINE_BULLET)).map((line) => line.trim()).filter(Boolean);

function parseLine(line: string) {
  const bullet = BULLET.test(line);
  const marked = /^#{1,6}(\s|$)/.test(line);
  const body = line.replace(BULLET, '').replace(/^#{1,6}\s*/, '').replace(/^\*\*(.*?)\*\*(:?)$/, '$1$2').trim();
  return { bullet, marked, body };
}

/** The items of a field that is already one list, such as JSON-LD `responsibilities`. */
export function listItems(text: string): string[] {
  return sanitizeItems(lines(text).flatMap((line) => {
    const { marked, body } = parseLine(line);
    return marked || body.endsWith(':') || headingOf(body) ? [] : [body];
  }));
}

const PLACE = '(?:work ?mode|arbeitsmodell|location|standort)\\s*:\\s*';
const HYBRID = new RegExp(`\\bhybrid(?:es|er|e)? (?:work(?:ing)?|arbeiten|arbeitsmodell|role|position|model|setup|schedule)\\b|\\(hybrid\\)|${PLACE}hybrid\\b`, 'i');
const REMOTE = new RegExp(`(?:\\b(?:fully|completely)|\\b100 ?%) remote\\b|\\bremote[- ]first\\b|\\(remote\\)|\\bremote (?:position|role|job)\\b|${PLACE}remote\\b`, 'i');
const NOT_REMOTE = /\b(?:not|no|kein(?:e)?)\s+(?:a\s+)?(?:(?:fully|100 ?%)\s+)?remote\b/i;
const ONSITE = new RegExp(`\\bon-?site (?:position|role|job)\\b|\\(on-?site\\)|${PLACE}(?:on-?site|vor ort)\\b`, 'i');
const AMOUNT = '(?:(?:[€$£]|EUR|USD|GBP|CHF)\\s?)?\\d[\\d.,]*(?:\\s?k\\b)?(?:\\s?(?:€|EUR|USD|GBP|CHF))?';
const SALARY = new RegExp(`\\b(?:salary|compensation|pay range|gehalt|jahresgehalt|vergütung)\\b[^\\n\\d€$£]{0,30}?(${AMOUNT}(?:\\s?(?:-|–|—|to|bis)\\s?${AMOUNT})?)`, 'i');

/** Only explicit wording counts; a guess would be shown to the owner as fact. */
export function textCues(text: string): CompanyMeta {
  const sample = text.slice(0, 100_000);
  const salary = SALARY.exec(sample)?.[1];
  const types = [
    /\b(?:full[- ]time|vollzeit)\b/i.test(sample) && 'Full-time',
    /\b(?:part[- ]time|teilzeit)\b/i.test(sample) && 'Part-time',
  ].filter(Boolean);
  const workMode = HYBRID.test(sample) ? 'Hybrid'
    : REMOTE.test(sample) && !NOT_REMOTE.test(sample) ? 'Remote'
      : ONSITE.test(sample) ? 'On-site' : '';
  return sanitizeCompanyMeta({
    workMode,
    employmentType: types.join(', '),
    // A bare number after "salary" may be anything, so it needs a currency or a "k".
    salary: salary && /[€$£]|EUR|USD|GBP|CHF|\dk|\d k\b/i.test(salary) ? salary.replace(/[.,]+$/, '') : '',
  });
}

export function parsePostingSections(text: string): PostingSections {
  const found: Record<'requirements' | 'tasks', string[]> = { requirements: [], tasks: [] };
  let section: Section | undefined;
  let bulleted = false;
  const open = (next: Section | undefined) => {
    section = next;
    bulleted = false;
  };
  for (const line of lines(text)) {
    const { bullet, marked, body } = parseLine(line);
    if (!bullet || body.endsWith(':')) {
      const heading = headingOf(body);
      if (heading) {
        open(heading);
        continue;
      }
      const inline = /^([^:]{3,50}):\s+(\S.*)$/.exec(body);
      const named = inline && headingOf(inline[1]!);
      if (named && named !== 'other') {
        open(named);
        found[named].push(inline![2]!);
        continue;
      }
      // A heading we don't know still ends the list above it.
      if (marked || (body.endsWith(':') && body.length <= 80)) {
        open(undefined);
        continue;
      }
    }
    if (section !== 'requirements' && section !== 'tasks') continue;
    const items = found[section];
    if (bullet) {
      bulleted = true;
      items.push(body);
    } else if (!bulleted) {
      items.push(body);
    } else if (/^\p{Ll}/u.test(body) && items.length) {
      // A wrapped bullet continues on the next line.
      items[items.length - 1] += ` ${body}`;
    } else {
      // Prose after a bulleted list is no longer part of it.
      open(undefined);
    }
  }
  const companyMeta = textCues(text);
  return {
    requirements: sanitizeItems(found.requirements),
    tasks: sanitizeItems(found.tasks),
    ...(Object.keys(companyMeta).length && { companyMeta }),
  };
}
