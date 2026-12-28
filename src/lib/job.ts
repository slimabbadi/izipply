import type { CompanyMeta, JobInfo, PostingDetails } from './types';
import { sanitizeCompanyMeta, sanitizeItems } from './job-details';
import { listItems, parsePostingSections, textCues } from './posting-sections';
import { CAREERS_SUFFIX, cleanLabel, cleanTitle, norm } from './text';
import { isLinkedInJobsPage, linkedInJobId } from './linkedin-match';

export { parsePostingSections } from './posting-sections';

interface Ats {
  name: string;
  host: RegExp;
  assets?: RegExp;
  company?: (url: URL) => string;
}

type AtsRow = [name: string, host: RegExp, assets?: RegExp | 0, company?: (url: URL) => string];

const firstSegment = (url: URL) => url.pathname.split('/').filter(Boolean)[0] ?? '';
const subdomain = (url: URL) => url.hostname.split('.')[0] ?? '';

const toAts = (row: AtsRow): Ats => ({
  name: row[0],
  host: row[1],
  ...(row[2] ? { assets: row[2] } : {}),
  ...(row[3] ? { company: row[3] } : {}),
});

const ATS: AtsRow[] = [
  ['Greenhouse', /(^|\.)greenhouse\.io$/, /greenhouse\.io$/, (u) => u.searchParams.get('for') ?? (firstSegment(u) === 'embed' ? '' : firstSegment(u))],
  ['Lever', /(^|\.)lever\.co$/, /lever\.co$/, firstSegment],
  ['Ashby', /(^|\.)ashbyhq\.com$/, /ashbyhq\.com$/, firstSegment],
  ['Workday', /myworkdayjobs\.com$|myworkdaysite\.com$/, 0, subdomain],
  ['Workable', /(^|\.)workable\.com$/, /workable\.com$/, firstSegment],
  ['SmartRecruiters', /smartrecruiters\.com$/, /smartrecruiters\.com$/, firstSegment],
  ['iCIMS', /icims\.com$/, 0, (u) => subdomain(u).replace(/^careers-/, '')],
  ['Jobvite', /jobvite\.com$/, 0, firstSegment],
  ['BambooHR', /bamboohr\.com$/, 0, subdomain],
  ['Taleo', /taleo\.net$/],
  ['Oracle', /oraclecloud\.com$/],
  ['LinkedIn', /(^|\.)linkedin\.com$/],
  ['Eightfold', /eightfold\.ai$/, 0, subdomain],
  // Common in Germany and the DACH region
  ['Personio', /jobs\.personio\.(de|com)$/, /personio\.(de|com)$/, subdomain],
  ['softgarden', /softgarden\.(io|de)$/, /softgarden\.(io|de)$/, subdomain],
  ['JOIN', /(^|\.)join\.com$/, /(^|\.)join\.com$/, (u) => u.pathname.split('/').filter(Boolean)[1] ?? ''],
  ['Recruitee', /recruitee\.com$/, /recruitee(cdn)?\.com$/, subdomain],
  ['Teamtailor', /teamtailor\.com$/, /teamtailor(-cdn)?\.com$/, subdomain],
  ['Revolut People', /(^|\.)revolutpeople\.com$/, 0, firstSegment],
  ['onlyfy', /onlyfy\.(jobs|com)$|prescreenapp\.io$/, /onlyfy|prescreen/, subdomain],
  ['d.vinci', /dvinci(-hr)?\.(com|de)$|dvinci-easy\.com$/, /dvinci/],
  ['rexx', /rexx-systems\.com$|rexx-recruitment\./, /rexx/],
  ['SuccessFactors', /successfactors\.(com|eu)$|jobs\.sap\.com$|sapsf\.(com|eu)$/, /successfactors|sapsf/],
  ['BITE', /b-ite\.(com|de|net)$/, /b-ite\./],
  ['concludis', /concludis\.de$/, /concludis/],
  ['Haufe Umantis', /umantis\.com$/, /umantis/],
  ['HR4YOU', /hr4you\.org$/, /hr4you/],
  ['Coveto', /coveto\.de$/, /coveto/],
  ['Talention', /talention\.(com|de)$/, /talention/],
  ['Kenjo', /kenjo\.io$/, /kenjo/],
  ['MHM eRecruiting', /mhm-hr\.(com|de)$|mhm-erecruiting/, /mhm-hr|mhm-erecruiting/],
  ['Breezy', /breezy\.hr$/, /breezy\.hr$/, subdomain],
  ['StepStone', /(^|\.)stepstone\.(de|at|com)$/],
  ['XING', /(^|\.)xing\.com$/],
  ['Indeed', /(^|\.)indeed\.(com|de)$/],
  ['Workwise', /(^|\.)workwise\.io$/],
  ['Arbeitsagentur', /arbeitsagentur\.de$/],
];

/** Each ATS or job board as a source name and its host pattern, for grouping stored sources in SQL. */
export const ATS_HOSTS = ATS.map(([name, host]) => ({ name, pattern: host.source }));

/** The ATS behind a page: by its address, or by what the page loads from where. */
export function detectAts(url: URL, doc?: Document): { ats: Ats; byHost: boolean } | undefined {
  const byHost = ATS.find((a) => a[1].test(url.hostname));
  if (byHost) return { ats: toAts(byHost), byHost: true };
  if (!doc) return undefined;
  const hosts = new Set<string>();
  for (const el of Array.from(doc.querySelectorAll('script[src], link[href], iframe[src], form[action]'))) {
    const raw = el.getAttribute('src') ?? el.getAttribute('href') ?? el.getAttribute('action') ?? '';
    try { hosts.add(new URL(raw, url).hostname); } catch { /* Ignore unparseable URLs. */ }
  }
  hosts.delete(url.hostname);
  const byAsset = ATS.find((a) => {
    const assets = a[2];
    return !!assets && [...hosts].some((h) => assets.test(h));
  });
  return byAsset ? { ats: toAts(byAsset), byHost: false } : undefined;
}

/** Path suffixes for the apply or confirmation step of a posting, not a different posting. */
const APPLY_SUFFIX =
  /\/(apply|application|applymanually|autofillwithresume|usemylastapplication|login|form|confirmation|thank-?you|thanks|submitted|success)(\/.*)?$/i;

/** A path that lists postings rather than naming one, so an ID after its "apply" step is the posting's. */
const POSTINGS_PATH = /(?:^|\/)(?:careers?|jobs?|karriere|applications?|positions?|public)?$/i;
// Two linear checks: one pattern for both backtracks for seconds on a long run of digits.
const isPostingId = (part: string) => /^[\w-]+$/.test(part) && /\d{4}|^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(part);

/** The posting's own path, without the step of applying: "/careers/apply/<id>/form" keeps the ID. */
export function postingPathname(pathname: string, steps = APPLY_SUFFIX): string {
  const step = steps.exec(pathname);
  if (!step) return pathname;
  const before = pathname.slice(0, step.index);
  const id = step[2]?.split('/')[1] ?? '';
  return POSTINGS_PATH.test(before) && isPostingId(id) ? `${before}/${step[1]}/${id}` : before;
}

/** Same posting, same key: whether you're on the description or the form, embed or not. */
export function urlKey(href: string): string {
  try {
    const url = new URL(href);
    const keep = ['gh_jid', 'token', 'for', 'jobId', 'job', 'id', 'jk', 'currentJobId'];
    const params = keep
      .filter((k) => url.searchParams.has(k))
      .map((k) => `${k}=${url.searchParams.get(k)}`)
      .join('&');
    const path = postingPathname(url.pathname).replace(/\/+$/, '').toLowerCase();
    return `${url.hostname.replace(/^www\./, '')}${path}${params ? '?' + params : ''}`;
  } catch {
    return href;
  }
}

type Json = Record<string, unknown>;

function findJobPosting(node: unknown): Json | undefined {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findJobPosting(item);
      if (hit) return hit;
    }
    return undefined;
  }
  const obj = node as Json;
  const type = obj['@type'];
  if (type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'))) return obj;
  return findJobPosting(obj['@graph']);
}

function str(v: unknown): string {
  return typeof v === 'string' ? cleanLabel(v) : '';
}

function jsonLdLocation(job: Json): string {
  const address = (list(job.jobLocation)[0] as Json | undefined)?.address as Json | string | undefined;
  if (typeof address === 'string') return cleanLabel(address);
  const parts = [address?.addressLocality, address?.addressRegion, address?.addressCountry].map(str).filter(Boolean);
  if (parts.length) return parts.join(', ');
  if (job.jobLocationType === 'TELECOMMUTE') return 'Remote';
  return str((list(job.applicantLocationRequirements)[0] as Json | undefined)?.name);
}

/** The page's first JSON-LD JobPosting. */
function jsonLdPosting(doc: Document): Json | undefined {
  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    try {
      const job = findJobPosting(JSON.parse(script.textContent ?? ''));
      if (job) return job;
    } catch {
      // Malformed JSON-LD is common; fall through to other signals.
    }
  }
  return undefined;
}

function fromJsonLd(job: Json | undefined): Partial<JobInfo> {
  if (!job) return {};
  const org = job.hiringOrganization as Json | string | undefined;
  return {
    title: str(job.title),
    company: typeof org === 'string' ? cleanLabel(org) : str(org?.name),
    location: jsonLdLocation(job),
  };
}

/** Never posting text: scripts, controls, form labels and site chrome. */
const SKIPPED = new Set('script style noscript template svg iframe nav footer button input select textarea label fieldset'.split(' '));
const BLOCKS = new Set('address article aside blockquote br dd div dl dt header main ol p section table td th tr ul'.split(' '));

/** The element's text with one line per block, "- " before list items and "# " before headings. */
function htmlToText(root: Element, posting?: boolean): string {
  const out: string[] = [];
  let length = 0;
  const push = (text: string) => {
    out.push(text);
    length += text.length;
  };
  const walk = (node: Node, inItem: boolean, depth: number) => {
    if (length > 100_000 || depth > 100) return;
    if (node.nodeType === 3) {
      push((node.textContent ?? '').replace(/\s+/g, ' '));
      return;
    }
    if (node.nodeType !== 1) return;
    const tag = (node as Element).localName;
    if (SKIPPED.has(tag) || (posting && (/header|aside|form/.test(tag) || (node as Element).hasAttribute('contenteditable')))) return;
    const item = tag === 'li';
    const heading = /^h[1-6]$/.test(tag);
    // Paragraphs inside a list item stay on its line; a nested list still breaks.
    const block = BLOCKS.has(tag) && (!inItem || tag === 'ul' || tag === 'ol' || tag === 'br');
    if (item) push('\n- ');
    else if (heading) push('\n# ');
    else if (block) push('\n');
    for (const child of Array.from(node.childNodes)) walk(child, inItem || item, depth + 1);
    if (item || heading || block) push('\n');
  };
  walk(root, false, 0);
  return out.join('');
}

/** A JSON-LD string as plain text. It is often HTML, sometimes escaped twice, and always untrusted. */
function plainText(value: string): string {
  let text = value.slice(0, 100_000);
  for (let pass = 0; pass < 2 && /(<|&lt;)\/?(p|br|ul|ol|li|div|h[1-6]|strong|b|em|span|a|img|script)\b/i.test(text); pass++) {
    // A parsed document is inert: nothing in it runs or loads.
    text = htmlToText(new DOMParser().parseFromString(text, 'text/html').body);
  }
  return text;
}

const list = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const record = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});

/** Text from a JSON-LD value: a string, or an object that names itself. */
function textsOf(v: unknown): string[] {
  return list(v).flatMap((item) => {
    if (typeof item === 'string') return [plainText(item)];
    const { name, description, monthsOfExperience } = record(item);
    const text = [name, description].find((x): x is string => typeof x === 'string');
    if (text) return [plainText(text)];
    return typeof monthsOfExperience === 'number' && monthsOfExperience > 0 ? [`${monthsOfExperience} months of experience`] : [];
  });
}

const fieldItems = (v: unknown) => textsOf(v).flatMap(listItems);

/** `skills` is often one comma-separated line of short names. */
function skillItems(v: unknown): string[] {
  return fieldItems(v).flatMap((item) => {
    const parts = item.split(/[,;]/).map((part) => part.trim());
    return parts.length > 1 && parts.every((part) => part.length <= 40) ? parts : [item];
  });
}

const EMPLOYMENT: Record<string, string> = {
  FULL_TIME: 'Full-time', PART_TIME: 'Part-time', CONTRACTOR: 'Contract', TEMPORARY: 'Temporary',
  INTERN: 'Internship', VOLUNTEER: 'Volunteer', PER_DIEM: 'Per diem', OTHER: '',
};

const UNITS: Record<string, string> = { HOUR: 'per hour', DAY: 'per day', WEEK: 'per week', MONTH: 'per month', YEAR: 'per year' };

const amount = (v: unknown): string => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n.toLocaleString('en-US') : '';
};

/** `baseSalary` or `estimatedSalary`: a MonetaryAmount, a distribution, or plain text. */
function salaryText(v: unknown): string {
  for (const item of list(v)) {
    if (typeof item === 'string' && /\d/.test(item)) return item;
    const salary = record(item);
    const value = salary.value && typeof salary.value === 'object' ? record(salary.value) : salary;
    const min = amount(value.minValue ?? value.percentile10);
    const max = amount(value.maxValue ?? value.percentile90);
    const range = min && max && min !== max ? `${min}–${max}` : amount(value.value) || amount(value.median) || min || max;
    if (!range) continue;
    const unit = UNITS[str(value.unitText ?? salary.unitText).toUpperCase()];
    return [str(salary.currency), range, unit].filter(Boolean).join(' ');
  }
  return '';
}

/** `numberOfEmployees`: a number, text, or a QuantitativeValue. */
function sizeText(v: unknown): string {
  if (typeof v === 'string') return v;
  const value = record(v);
  const min = amount(value.minValue);
  const max = amount(value.maxValue);
  if (min && max) return `${min}–${max}`;
  return amount(v) || amount(value.value) || (min ? `${min}+` : max ? `up to ${max}` : '');
}

const SOCIAL = /(^|\.)(linkedin|facebook|twitter|x|instagram|youtube|xing|kununu|glassdoor|tiktok|wikipedia)\.(com|de|org)$/;
const COMPANY_LINK = /^(company website|visit (our |the )?website|unternehmenswebsite|zur (unternehmens)?website|zur homepage)$/i;

function companyWebsite(doc: Document, org: Json, pageUrl: URL): string {
  const parse = (v: unknown) => {
    const s = typeof v === 'string' ? v.trim() : '';
    return /^https?:\/\//i.test(s) && URL.canParse(s) ? new URL(s) : undefined;
  };
  const stated = [...list(org.sameAs), ...list(org.url)].map(parse).find((u) => u && !SOCIAL.test(u.hostname));
  if (stated) return stated.href;
  for (const link of Array.from(doc.querySelectorAll('a[href]'))) {
    if (!COMPANY_LINK.test(cleanLabel(link.textContent ?? ''))) continue;
    const target = parse(link.getAttribute('href'));
    if (target && target.hostname !== pageUrl.hostname) return target.href;
  }
  return '';
}

/** Where postings keep their description, most specific first: by ATS, then by common naming. */
const DESCRIPTIONS = [
  '[data-automation-id="jobPostingDescription"]',
  '#job-details, .jobs-description__content, .show-more-less-html__markup, .description__text',
  '.job__description, .job-post',
  '.posting-page, .section-wrapper',
  '[class*="_descriptionText"], #overview',
  '[data-at="job-ad-content"], [data-at^="section-text"], .js-app-ld-ContentBlock',
  '[class*="description" i], [class*="posting" i], #content',
  'main, article',
];

/** The text of each group of description containers, without elements nested in another match. */
function* descriptionTexts(doc: Document, selectors: string[] = DESCRIPTIONS, separator = '\n#\n', posting?: boolean): Generator<string> {
  for (const selector of selectors) {
    const matches = Array.from(doc.querySelectorAll(selector)).slice(0, 30);
    const outer = matches.filter((el) => !matches.some((other) => other !== el && other.contains(el)));
    if (outer.length) yield outer.map((el) => htmlToText(el, posting)).join(separator);
  }
}

/** A posting's text, cleaned and capped, or empty when it has no real words. */
function postingTextOrNothing(value: string): string {
  const text = value
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\t\n]/gu, '')
    .slice(0, 20_000)
    .replace(/\p{Cs}/gu, '')
    .trim();
  return /\w/.test(text) ? text : '';
}

/**
 * The visible posting description from JSON-LD, a known description container, or, only when the
 * page clearly is a single posting, its main content. Every value is untrusted plain text.
 */
function postingText(doc: Document, description: string): string | undefined {
  // 1. JSON-LD JobPosting.description, then known ATS description containers already used for requirements.
  for (const source of [description, ...descriptionTexts(doc, DESCRIPTIONS.slice(0, -2), '\n', true)]) {
    const text = postingTextOrNothing(source);
    if (text) return text;
  }

  // 2. A single main-content block, only when it looks like one posting and nothing else.
  if (looksLikeConfirmation(doc)) return undefined;
  const element = doc.querySelector('article,main');
  if (!element || element.querySelector('form,input[type=password]')) return undefined;
  const text = postingTextOrNothing(htmlToText(element, true));
  // Short snippets are often site copy or a login prompt, not a posting.
  return text.length >= 40 ? text : undefined;
}

function postingDetails(doc: Document, url: URL, job: Json | undefined, title: string, location: string, savePostingText: boolean): PostingDetails & { postingText?: string } {
  const description = textsOf(job?.description).join('\n');
  const fromDescription = parsePostingSections(description);
  let requirements = sanitizeItems([
    ...fieldItems(job?.qualifications),
    ...fieldItems(job?.experienceRequirements),
    ...skillItems(job?.skills),
    ...fromDescription.requirements,
  ]);
  let tasks = sanitizeItems([...fieldItems(job?.responsibilities), ...fromDescription.tasks]);

  let pageText = '';
  if (!requirements.length || !tasks.length || !description) {
    const needRequirements = !requirements.length;
    const needTasks = !tasks.length;
    for (const text of descriptionTexts(doc)) {
      const found = parsePostingSections(text);
      if (needRequirements && !requirements.length) requirements = found.requirements;
      if (needTasks && !tasks.length) tasks = found.tasks;
      // The first container with a list is the posting; its wording gives the terms.
      if (!pageText && (found.requirements.length || found.tasks.length)) pageText = text;
      if (requirements.length && tasks.length) break;
    }
  }

  const org = record(job?.hiringOrganization);
  const cues = textCues(description || pageText);
  // A title says it in brackets or at the end ("Remote Sensing Engineer" is no work mode); a location just says it.
  const marked = [...title.matchAll(/\(([^)]*)\)|[-–|,]\s*((?:100 ?% )?(?:remote|hybrid))\s*$/gi)].map((m) => m[1] ?? m[2]);
  const stated = [...marked, location].join(' ');
  const titled = /\bhybrid\b/i.test(stated) ? 'Hybrid' : /\bremote\b/i.test(stated) ? 'Remote' : '';
  const telecommute = list(job?.jobLocationType).includes('TELECOMMUTE') ? 'Remote' : '';
  const workMode = [titled, cues.workMode].includes('Hybrid') ? 'Hybrid' : telecommute || titled || cues.workMode;
  const companyMeta: CompanyMeta = sanitizeCompanyMeta({
    website: companyWebsite(doc, org, url),
    industry: [...textsOf(org.industry), ...textsOf(job?.industry)][0],
    size: sizeText(org.numberOfEmployees),
    description: textsOf(org.description)[0] || meta(doc, 'og:description') || meta(doc, 'description'),
    employmentType: list(job?.employmentType)
      .flatMap((type) => (typeof type === 'string' ? [EMPLOYMENT[type.toUpperCase()] ?? type] : []))
      .filter(Boolean)
      .join(', ') || cues.employmentType,
    salary: salaryText(job?.baseSalary) || salaryText(job?.estimatedSalary) || cues.salary,
    workMode,
  });

  const savedText = savePostingText ? postingText(doc, description) : undefined;
  // Nothing read means no key at all: an empty value would clear what sync already holds.
  return {
    ...(Object.keys(companyMeta).length && { companyMeta }),
    ...(requirements.length && { requirements }),
    ...(tasks.length && { tasks }),
    ...(savedText && { postingText: savedText }),
  };
}

/** Titles like "Job Application for Backend Engineer at Stripe", "Stripe - Backend Engineer" or "Entwickler bei DEMV". */
function fromDocumentTitle(title: string): Partial<JobInfo> {
  const t = cleanLabel(title.replace(CAREERS_SUFFIX, ''));
  let m = t.match(/^(?:job application for |bewerbung als )?(.+?) (?:at|@|bei) (.+?)(?: [|-] .*)?$/i);
  if (m) return { title: m[1], company: m[2] };
  m = t.match(/^(.+?) [-–|] (.+?)(?: [-–|] .*)?$/);
  if (m) return { company: m[1], title: m[2] };
  return {};
}

const CARD_SELECTOR = 'li, [componentkey^="job-card-component-ref-"], [data-job-id], [data-occludable-job-id], [data-view-name="job-card"]';
const CARD_LINK_EXCLUDE = `${CARD_SELECTOR}, [role="button"]`;

function linkedInCompany(link: Element): string {
  const label = cleanLabel(link.getAttribute('aria-label') ?? '');
  const labelled = label.match(/^(?:company|unternehmen)\s*,\s*(.+)$/i);
  if (labelled) return cleanLabel(labelled[1]!.replace(/\.$/, ''));
  return cleanLabel(link.textContent ?? '').replace(/\s*\d[\d,]*\s*followers?$/i, '');
}

/** The visible posting header for `id`: its title link and the company link beside it. */
function linkedInHeader(doc: Document, pageUrl: URL, id: string): { title?: string; company?: string } {
  const anchors = Array.from(doc.querySelectorAll('a[href*="/jobs/view/"]')).filter((anchor) => {
    const raw = anchor.getAttribute('href');
    if (!raw) return false;
    try {
      return linkedInJobId(new URL(raw, pageUrl).href) === id;
    } catch {
      return false;
    }
  });
  for (const anchor of anchors) {
    if (anchor.closest(CARD_LINK_EXCLUDE)) continue;
    for (let block = anchor.parentElement; block && block !== doc.body && block !== doc.documentElement; block = block.parentElement) {
      if (block.matches(CARD_SELECTOR) || block.querySelector(CARD_SELECTOR)) break;
      const companyLink = Array.from(block.querySelectorAll('a[href*="/company/"]')).find((link) => linkedInCompany(link));
      if (!companyLink) continue;
      const title = cleanLabel(anchor.getAttribute('aria-label') || anchor.textContent || '');
      const company = linkedInCompany(companyLink);
      if (title || company) return { ...(title && { title: cleanTitle(title) }), ...(company && { company }) };
    }
  }
  return {};
}

function linkedInFromTitle(title: string): Partial<JobInfo> {
  const t = cleanLabel(title).replace(/^\(\d+\)\s*/, '');
  const m = t.match(/^(.+)\s*\|\s*([^|]+?)\s*\|\s*LinkedIn$/i);
  if (m) return { title: cleanTitle(m[1]!), company: cleanLabel(m[2]!) };
  return {};
}

function linkedInPosting(doc: Document, pageUrl: URL, id: string): { title: string; company: string } {
  const header = linkedInHeader(doc, pageUrl, id);
  // Picking a result changes the address first; until LinkedIn catches up, the tab still names the previous posting.
  const cardElement = doc.querySelector(`[data-job-id="${id}"], [data-occludable-job-id="${id}"], [componentkey="job-card-component-ref-${id}"]`);
  const card = norm(cardElement?.textContent ?? '');
  const [name = '', employer = ''] = cleanLabel(doc.title).replace(/^\(\d+\)\s*/, '').split(/\s*\|\s*/);
  const stale = card && !(card.includes(norm(name)) && card.includes(norm(employer)));
  const fromTitle = stale ? {} : linkedInFromTitle(doc.title);
  // The new layout can open a posting whose header has no link to it. Its card names it: title first, then company.
  const [title, company] = cardElement?.matches('[componentkey]')
    ? [...cardElement.querySelectorAll('p')].map((line) => cleanLabel((line.querySelector('[aria-hidden="true"]') ?? line).textContent ?? ''))
    : [];
  return {
    title: header.title || fromTitle.title || title || '',
    company: header.company || fromTitle.company || company || '',
  };
}

function prettySlug(slug: string): string {
  return slug
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .trim();
}

function meta(doc: Document, name: string): string {
  const el = doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`);
  return cleanLabel(el?.getAttribute('content') ?? '');
}

/** A heading that names a step of applying ("Create your profile"), not the role. Matched after norm(). */
const STEP_HEADING =
  /^(?:(?:create|complete|update|review|set up)(?: (?:your|my|a))?(?: candidate)? (?:profile|account|application)|(?:your|my|personal|contact|applicant) (?:information|details|data|profile|application)|(?:sign|log) ?(?:in|up)|register|registration|apply(?: now| here| online)?|application(?: form)?|(?:online )?bewerbung(?:sformular)?|jetzt bewerben|(?:dein |ihr )?(?:profil|konto) (?:erstellen|anlegen)|persoenliche (?:daten|angaben)|kontaktdaten|anmelden|registrieren|upload (?:your )?(?:resume|cv)|lebenslauf hochladen|review and submit)$/;
const isStepHeading = (text: string) => STEP_HEADING.test(norm(text));

function firstText(doc: Document, selectors: string, skip?: (text: string) => boolean): string {
  for (const el of Array.from(doc.querySelectorAll(selectors))) {
    const text = cleanLabel(el.textContent ?? '');
    if (text && text.length <= 120 && !skip?.(text)) return text;
  }
  return '';
}

function cleanLocation(location: string): string {
  return cleanLabel(location).replace(/^office\s*:\s*/i, '');
}

const SURVEY_SEGMENT = /^surveys?$/i;
const SURVEY_TOPIC = /\b(equal\s+opportunit(?:y|ies)|diversity|inclusion|candidate|application|feedback|experience|recruitment|hiring|post[- ]application|follow[- ]up|satisfaction|onboarding)\b[^|]{0,60}\b(survey|umfrage|fragebogen|befragung)\s*$/i;
const SURVEY_ALONE = /^(?:survey|umfrage|fragebogen|befragung|[a-z-]*(?:umfrage|befragung))\s*$/i;

function surveyTitle(text: string): boolean {
  const parts = cleanLabel(text)
    .split(/\s*[|–—]\s*|\s+-\s+/)
    .map((part) => cleanLabel(part))
    .filter(Boolean);
  return parts.some((part, index) => SURVEY_TOPIC.test(part) || (index === 0 && SURVEY_ALONE.test(part)));
}

/** A page served by this computer: a tool or a site being built, never an employer's. The parser already turned "127.1" into 127.0.0.1. */
export function isLoopbackPage(href: string): boolean {
  const host = URL.parse(href)?.hostname.replace(/\.$/, '') ?? '';
  return /^(?:(?:.+\.)?localhost|127\.\d+\.\d+\.\d+|\[::1\])$/.test(host);
}

/** A follow-up survey page after an application, never an application itself. */
export function isSurveyPage(doc: Document, href: string): boolean {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return false;
  }
  if (detectAts(url)?.byHost && url.pathname.split('/').some((segment) => SURVEY_SEGMENT.test(segment))) return true;
  const heading = doc.querySelector('h1')?.textContent ?? '';
  return [doc.title, meta(doc, 'og:title'), heading].some((text) => !!text && surveyTitle(text));
}

/** Words in an address that belong to a careers page or an application form. */
const JOB_ADDRESS = /^(?:careers?|jobs?|karriere|stellen\w*|vacanc\w+|positions?|openings?|apply|applications?|bewerb\w*|recruit\w*|hiring)$/;
const JOB_WORDING = /\b(?:apply|application|bewerb\w*|careers?|karriere|vacancy|stellenanzeige|resume|cv|curriculum vitae|lebenslauf|cover letter|anschreiben)\b/;
/** A page that sells or offers help to applicants takes a résumé too, but is nobody's posting. */
const APPLICANT_SERVICE = /\bjob ?seekers?\b|\b(?:resume|cv|lebenslauf) (?:review|check|service|feedback)\b/;

/**
 * Whether a form with a name and an email is for a job, rather than a contact form, a checkout or an
 * app. Anything that hints at a job counts: when nothing does, the owner is asked instead.
 */
export function isApplicationPage(doc: Document, href: string): boolean {
  const url = new URL(href);
  if (detectAts(url, doc) || jsonLdPosting(doc)) return true;
  if (`${url.hostname}${url.pathname}`.toLowerCase().split(/[^a-z]+/).some((word) => JOB_ADDRESS.test(word))) return true;
  if (APPLICANT_SERVICE.test(norm(`${doc.title} ${doc.querySelector('h1')?.textContent ?? ''}`))) return false;
  const wording = Array.from(doc.querySelectorAll('h1, h2, legend, label, button, input[type="submit"], input[type="file"]')).map((el) =>
    [el.textContent, el.getAttribute('aria-label'), el.getAttribute('name'), (el as HTMLInputElement).type === 'submit' ? el.getAttribute('value') : ''].join(' '));
  return JOB_WORDING.test(norm([doc.title, ...wording].join(' ')));
}

export function extractJob(doc: Document, href: string, savePostingText = true): JobInfo {
  const url = new URL(href);
  const detected = detectAts(url, doc);
  const ats = detected?.ats;
  const posting = jsonLdPosting(doc);
  const ld = fromJsonLd(posting);
  const fromTitle = fromDocumentTitle(doc.title);
  const linkedIn = /(^|\.)linkedin\.com$/i.test(url.hostname) && (isLinkedInJobsPage(url) || linkedInJobId(href) !== undefined);
  const linkedInId = linkedIn ? linkedInJobId(href) : undefined;
  // An unselected results page names no posting: an empty one, rather than the page's own title.
  const linked = linkedIn && linkedInId ? linkedInPosting(doc, url, linkedInId) : { title: '', company: '' };
  // On a company's own domain the URL says nothing about the ATS's slug scheme.
  const slug = detected?.byHost ? (ats?.company?.(url) ?? '') : '';

  const title = cleanTitle(
    linkedIn
      ? linked.title
      : ld.title ||
        firstText(doc, '[data-automation-id="jobPostingHeader"], .posting-headline h2, h1', isStepHeading) ||
        [fromTitle.title, meta(doc, 'og:title'), doc.title].map((text) => cleanTitle(cleanLabel(text ?? ''))).find((text) => text && !isStepHeading(text)) ||
        '',
  );

  // On an ATS host, og:site_name is often the ATS itself, so the URL slug is trusted more.
  const hostCompany = prettySlug(url.hostname.replace(/^(www|careers|jobs|boards)\./, '').split('.')[0] ?? '');
  const company = linkedIn
    ? cleanLabel(linked.company)
    : ats
      ? ld.company || fromTitle.company || (slug ? prettySlug(slug) : '') || meta(doc, 'og:site_name') || hostCompany
      : ld.company || meta(doc, 'og:site_name') || hostCompany;

  const location = cleanLocation(
    linkedIn && !linkedInId
      ? ''
      : ld.location ||
        firstText(doc, '[data-automation-id="locations"] dd, .posting-categories .location, .job__location, [class*="location" i]'),
  );
  const jobUrl = linkedIn && linkedInId ? `https://www.linkedin.com/jobs/view/${linkedInId}/` : href;

  return {
    title,
    company,
    location,
    url: jobUrl,
    urlKey: urlKey(jobUrl),
    source: ats?.name ?? url.hostname.replace(/^www\./, ''),
    ...(linkedIn && !linkedInId ? {} : postingDetails(doc, url, posting, title, location, savePostingText)),
  };
}

/** Matched against normalised text, so umlauts are spelled out and punctuation is gone. */
const CONFIRMATION =
  /thank you for (applying|your application|your interest)|application (has been )?(successfully )?(submitted|received|sent)|we ?(ve| have) received your application|successfully (applied|submitted)|(vielen )?dank fuer (ihre|deine) bewerbung|bewerbung (ist |wurde )?(erfolgreich )?(versendet|verschickt|uebermittelt|eingegangen|abgeschickt|eingereicht|gesendet)|wir haben (ihre|deine) bewerbung (erhalten|bekommen)|your application was sent to [a-z0-9 ]{1,120}|(?:ihre|deine) bewerbung wurde an (?![a-z0-9 ]{0,120} nicht )[a-z0-9 ]{1,120} gesendet/;

export function isConfirmationText(text: string): boolean {
  return CONFIRMATION.test(norm(text.slice(0, 20000)));
}

/** A confirmation that itself speaks of an application; "Successfully submitted" could be any form. */
export const confirmsApplication = (text: string) =>
  /for applying|your application|application (?:has been )?(?:successfully )?(?:submitted|received|sent)|successfully applied|bewerbung/.test(norm(text.slice(0, 20000)));

export function looksLikeConfirmation(doc: Document): boolean {
  return isConfirmationText(doc.body?.textContent ?? '');
}
