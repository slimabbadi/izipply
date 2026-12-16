import type { CompanyMeta, JobInfo, PostingDetails } from './types';
import { sanitizeCompanyMeta, sanitizeItems } from './job-details';
import { listItems, parsePostingSections, textCues } from './posting-sections';
import { cleanLabel, norm } from './text';

export { parsePostingSections } from './posting-sections';

interface Ats {
  name: string;
  host: RegExp;
  /**
   * Hostnames of scripts, styles or frames the ATS serves, for career pages on the
   * company's own domain (jobs.example.de running Recruitee, say).
   */
  assets?: RegExp;
  /** Company slug from the URL, when the ATS puts it there */
  company?: (url: URL) => string;
}

const firstSegment = (url: URL) => url.pathname.split('/').filter(Boolean)[0] ?? '';
const subdomain = (url: URL) => url.hostname.split('.')[0] ?? '';

const ATS: Ats[] = [
  {
    name: 'Greenhouse',
    host: /(^|\.)greenhouse\.io$/,
    assets: /greenhouse\.io$/,
    company: (u) => u.searchParams.get('for') ?? (firstSegment(u) === 'embed' ? '' : firstSegment(u)),
  },
  { name: 'Lever', host: /(^|\.)lever\.co$/, assets: /lever\.co$/, company: firstSegment },
  { name: 'Ashby', host: /(^|\.)ashbyhq\.com$/, assets: /ashbyhq\.com$/, company: firstSegment },
  { name: 'Workday', host: /myworkdayjobs\.com$|myworkdaysite\.com$/, company: subdomain },
  { name: 'Workable', host: /(^|\.)workable\.com$/, assets: /workable\.com$/, company: firstSegment },
  { name: 'SmartRecruiters', host: /smartrecruiters\.com$/, assets: /smartrecruiters\.com$/, company: firstSegment },
  { name: 'iCIMS', host: /icims\.com$/, company: (u) => subdomain(u).replace(/^careers-/, '') },
  { name: 'Jobvite', host: /jobvite\.com$/, company: firstSegment },
  { name: 'BambooHR', host: /bamboohr\.com$/, company: subdomain },
  { name: 'Taleo', host: /taleo\.net$/ },
  { name: 'Oracle', host: /oraclecloud\.com$/ },
  { name: 'LinkedIn', host: /(^|\.)linkedin\.com$/ },
  { name: 'Eightfold', host: /eightfold\.ai$/, company: subdomain },
  // Common in Germany and the DACH region
  { name: 'Personio', host: /jobs\.personio\.(de|com)$/, assets: /personio\.(de|com)$/, company: subdomain },
  { name: 'softgarden', host: /softgarden\.(io|de)$/, assets: /softgarden\.(io|de)$/, company: subdomain },
  { name: 'JOIN', host: /(^|\.)join\.com$/, assets: /(^|\.)join\.com$/, company: (u) => u.pathname.split('/').filter(Boolean)[1] ?? '' },
  { name: 'Recruitee', host: /recruitee\.com$/, assets: /recruitee(cdn)?\.com$/, company: subdomain },
  { name: 'Teamtailor', host: /teamtailor\.com$/, assets: /teamtailor(-cdn)?\.com$/, company: subdomain },
  { name: 'onlyfy', host: /onlyfy\.(jobs|com)$|prescreenapp\.io$/, assets: /onlyfy|prescreen/, company: subdomain },
  { name: 'd.vinci', host: /dvinci(-hr)?\.(com|de)$|dvinci-easy\.com$/, assets: /dvinci/ },
  { name: 'rexx', host: /rexx-systems\.com$|rexx-recruitment\./, assets: /rexx/ },
  { name: 'SuccessFactors', host: /successfactors\.(com|eu)$|jobs\.sap\.com$|sapsf\.(com|eu)$/, assets: /successfactors|sapsf/ },
  { name: 'BITE', host: /b-ite\.(com|de|net)$/, assets: /b-ite\./ },
  { name: 'concludis', host: /concludis\.de$/, assets: /concludis/ },
  { name: 'Haufe Umantis', host: /umantis\.com$/, assets: /umantis/ },
  { name: 'HR4YOU', host: /hr4you\.org$/, assets: /hr4you/ },
  { name: 'Coveto', host: /coveto\.de$/, assets: /coveto/ },
  { name: 'Talention', host: /talention\.(com|de)$/, assets: /talention/ },
  { name: 'Kenjo', host: /kenjo\.io$/, assets: /kenjo/ },
  { name: 'MHM eRecruiting', host: /mhm-hr\.(com|de)$|mhm-erecruiting/, assets: /mhm-hr|mhm-erecruiting/ },
  { name: 'Breezy', host: /breezy\.hr$/, assets: /breezy\.hr$/, company: subdomain },
  { name: 'StepStone', host: /(^|\.)stepstone\.(de|at|com)$/ },
  { name: 'XING', host: /(^|\.)xing\.com$/ },
  { name: 'Indeed', host: /(^|\.)indeed\.(com|de)$/ },
  { name: 'Workwise', host: /(^|\.)workwise\.io$/ },
  { name: 'Arbeitsagentur', host: /arbeitsagentur\.de$/ },
];

/** Each ATS or job board as a source name and its host pattern, for grouping stored sources in SQL. */
export const ATS_HOSTS = ATS.map(({ name, host }) => ({ name, pattern: host.source }));

/** The ATS behind a page: by its address, or by what the page loads from where. */
export function detectAts(url: URL, doc?: Document): { ats: Ats; byHost: boolean } | undefined {
  const byHost = ATS.find((a) => a.host.test(url.hostname));
  if (byHost) return { ats: byHost, byHost: true };
  if (!doc) return undefined;
  const hosts = new Set<string>();
  for (const el of Array.from(doc.querySelectorAll('script[src], link[href], iframe[src], form[action]'))) {
    const raw = el.getAttribute('src') ?? el.getAttribute('href') ?? el.getAttribute('action') ?? '';
    try {
      hosts.add(new URL(raw, url).hostname);
    } catch {
      // Ignore unparseable URLs.
    }
  }
  hosts.delete(url.hostname);
  const byAsset = ATS.find((a) => a.assets && [...hosts].some((h) => a.assets!.test(h)));
  return byAsset ? { ats: byAsset, byHost: false } : undefined;
}

/** Path suffixes for the apply or confirmation step of a posting, not a different posting. */
const APPLY_SUFFIX =
  /\/(apply|application|applymanually|autofillwithresume|usemylastapplication|login|form|confirmation|thank-?you|thanks|submitted|success)(\/.*)?$/i;

/** Same posting, same key: whether you're on the description or the form, embed or not. */
export function urlKey(href: string): string {
  try {
    const url = new URL(href);
    const keep = ['gh_jid', 'token', 'for', 'jobId', 'job', 'id', 'jk', 'currentJobId'];
    const params = keep
      .filter((k) => url.searchParams.has(k))
      .map((k) => `${k}=${url.searchParams.get(k)}`)
      .join('&');
    const path = url.pathname.replace(APPLY_SUFFIX, '').replace(/\/+$/, '').toLowerCase();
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
  const locs = Array.isArray(job.jobLocation) ? job.jobLocation : [job.jobLocation];
  const first = locs[0] as Json | undefined;
  const address = first?.address as Json | string | undefined;
  if (typeof address === 'string') return cleanLabel(address);
  const parts = [address?.addressLocality, address?.addressRegion, address?.addressCountry].map(str).filter(Boolean);
  if (parts.length) return parts.join(', ');
  if (job.jobLocationType === 'TELECOMMUTE') return 'Remote';
  const required = (Array.isArray(job.applicantLocationRequirements) ? job.applicantLocationRequirements : [job.applicantLocationRequirements])[0] as Json | undefined;
  return str(required?.name);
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
const SKIPPED = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'nav', 'footer', 'button', 'input', 'select', 'textarea', 'label', 'fieldset']);
const BLOCKS = new Set(['address', 'article', 'aside', 'blockquote', 'br', 'dd', 'div', 'dl', 'dt', 'header', 'main', 'ol', 'p', 'section', 'table', 'td', 'th', 'tr', 'ul']);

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
  const parse = (v: unknown) => (typeof v === 'string' && /^https?:\/\//i.test(v.trim()) && URL.canParse(v.trim()) ? new URL(v.trim()) : undefined);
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
  const t = cleanLabel(title);
  let m = t.match(/^(?:job application for |bewerbung als )?(.+?) (?:at|@|bei) (.+?)(?: [|-] .*)?$/i);
  if (m) return { title: m[1], company: m[2] };
  m = t.match(/^(.+?) [-–|] (.+?)(?: [-–|] .*)?$/);
  if (m) return { company: m[1], title: m[2] };
  return {};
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

function firstText(doc: Document, selectors: string): string {
  for (const el of Array.from(doc.querySelectorAll(selectors))) {
    const text = cleanLabel(el.textContent ?? '');
    if (text && text.length <= 120) return text;
  }
  return '';
}

/** "Full Stack Developer (m/w/d)" -> "Full Stack Developer": German postings must carry the gender marker. */
export function cleanTitle(title: string): string {
  return title
    .replace(/\s*[([]\s*(?:[mwfdxi*]\s*[/|,]\s*){1,3}[mwfdxi*]\s*[)\]]/gi, '')
    .replace(/\s*\((?:all genders?|alle geschlechter|gn)\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractJob(doc: Document, href: string, savePostingText = true): JobInfo {
  const url = new URL(href);
  const detected = detectAts(url, doc);
  const ats = detected?.ats;
  const posting = jsonLdPosting(doc);
  const ld = fromJsonLd(posting);
  const fromTitle = fromDocumentTitle(doc.title);
  // On a company's own domain the URL says nothing about the ATS's slug scheme.
  const slug = detected?.byHost ? (ats?.company?.(url) ?? '') : '';

  const title = cleanTitle(
    ld.title ||
    firstText(doc, '[data-automation-id="jobPostingHeader"], .posting-headline h2, h1') ||
    fromTitle.title ||
    meta(doc, 'og:title') ||
    cleanLabel(doc.title),
  );

  // On an ATS host, og:site_name is often the ATS itself, so the URL slug is trusted more.
  const hostCompany = prettySlug(url.hostname.replace(/^(www|careers|jobs|boards)\./, '').split('.')[0] ?? '');
  const company = ats
    ? ld.company || fromTitle.company || (slug ? prettySlug(slug) : '') || meta(doc, 'og:site_name') || hostCompany
    : ld.company || meta(doc, 'og:site_name') || hostCompany;

  const location =
    ld.location ||
    firstText(doc, '[data-automation-id="locations"] dd, .posting-categories .location, .job__location, [class*="location" i]');

  return {
    title,
    company,
    location,
    url: href,
    urlKey: urlKey(href),
    source: ats?.name ?? url.hostname.replace(/^www\./, ''),
    ...postingDetails(doc, url, posting, title, location, savePostingText),
  };
}

/** Matched against normalised text, so umlauts are spelled out and punctuation is gone. */
const CONFIRMATION =
  /thank you for (applying|your application|your interest)|application (has been )?(successfully )?(submitted|received|sent)|we ?(ve| have) received your application|successfully (applied|submitted)|(vielen )?dank fuer (ihre|deine) bewerbung|bewerbung (ist |wurde )?(erfolgreich )?(versendet|verschickt|uebermittelt|eingegangen|abgeschickt|eingereicht|gesendet)|wir haben (ihre|deine) bewerbung (erhalten|bekommen)/;

export function looksLikeConfirmation(doc: Document): boolean {
  return CONFIRMATION.test(norm(doc.body?.textContent?.slice(0, 20000) ?? ''));
}
