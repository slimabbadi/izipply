// How well a resume covers a job posting, by keyword matching in English and German. Pure and local:
// the resume text never leaves the browser.

export interface AtsFitInput {
  resumeText: string;
  title?: string;
  postingText?: string;
  requirements?: string[];
  tasks?: string[];
}

export interface AtsRequirementMatch {
  text: string;
  matched: boolean;
  matchedTerms: string[];
  missingTerms: string[];
}

export interface AtsFitResult {
  score: number;
  band: 'strong' | 'good' | 'partial' | 'low';
  matchedKeywords: string[];
  missingKeywords: string[];
  requirementMatches: AtsRequirementMatch[];
  taskMatches: AtsRequirementMatch[];
  summary: string;
}

// Spellings of one skill, matched on folded text (lowercase, umlauts spelled out). Order matters:
// "react native" before "react", and "node.js" before the bare "js".
const ALIASES = (
  [
    ['C++', '(?:c\\+\\+|cpp)(?:\\d\\d)?'],
    ['C#', 'c#|csharp|c sharp'],
    ['.NET', '(?:asp)?\\.net|dotnet'],
    ['CI/CD', 'ci ?[/&-]? ?cd|continuous (?:integration|delivery|deployment)'],
    ['Node.js', 'node[ .-]?js'],
    ['Next.js', 'next[ .-]?js'],
    ['Vue', 'vue(?:[ .-]?js)?'],
    ['React Native', 'react[ -]native'],
    ['React', 'react(?:[ .-]?js)?'],
    ['TypeScript', 'type[ -]?script'],
    ['JavaScript', 'java[ -]?script|ecmascript|js'],
    ['REST API', 'rest(?:ful)?[ -]?(?:apis?|schnittstellen|services?)|restful'],
    ['GraphQL', 'graph[ -]?ql'],
    ['PostgreSQL', 'postgres(?:ql)?'],
    ['Kubernetes', 'kubernetes|k8s'],
    ['AWS', 'aws|amazon web services'],
    ['Google Cloud', 'gcp|google cloud(?: platform)?'],
    ['Go', 'golang'],
    ['Machine Learning', 'machine[ -]learning|ml|maschinelle[sn]? lernen'],
    ['AI', 'ai|ki|artificial intelligence|kuenstliche[rn]? intelligenz'],
    ['Product Management', 'product manage(?:ment|r)|produkt[ -]?manage(?:ment|r(?:in)?)'],
    ['Project Management', 'project manage(?:ment|r)|projekt[ -]?(?:manage(?:ment|r(?:in)?)|leitung|leiter(?:in)?)'],
    ['Software Development', 'software[ -]?(?:development|engineering|entwicklung)'],
    ['Data Analysis', 'data analy(?:sis|tics)|datenanalyse[n]?'],
    ['Frontend', 'front[ -]?end'],
    ['Backend', 'back[ -]?end'],
    ['Full Stack', 'full[ -]?stack'],
    ['Communication', 'communication|kommunikation(?:sfaehigkeit|sstaerke)?|kommunikationsstark'],
    ['Teamwork', 'team ?work|team[ -]player|teamfaehigkeit|teamfaehig'],
    ['English', 'english|englisch(?:kenntnisse)?'],
    ['German', 'german|deutsch(?:kenntnisse)?'],
  ] as const
).map(([label, pattern]) => [label, new RegExp(`(?<![a-z0-9+#])(?:${pattern})(?![a-z0-9+#])`, 'g')] as const);

const SKILLS_LIST =
  'java python kotlin swift rust ruby php scala sql nosql mysql mongodb redis kafka docker terraform ansible ' +
  'azure linux git jenkins angular svelte django flask spring rails laravel html css sass tailwind figma jira ' +
  'confluence salesforce sap excel tableau scrum kanban agile devops microservices selenium playwright jest ' +
  'cypress pandas pytorch tensorflow spark hadoop snowflake elasticsearch nginx oauth seo crm erp ux ui';

// Words that say nothing about fit: grammar and job-ad filler, English then German.
const STOP_LIST =
  'a an the and or of to in on at for with from by as is are was were be been being have has had do does will ' +
  'would can could should may must not no nor but if so than then that this these those it its we our us you ' +
  'your they their them he she i my me who whom which what when where how why all any both each few more most ' +
  'other some such only own same too very just also about into over under again further once here there ' +
  'experience experienced year knowledge strong skill ability able work working job role position team ' +
  'requirement responsibility task good great excellent plus preferred required nice ideally least using use ' +
  'used new well including include etc within across join looking seeking candidate company offer apply ' +
  'go proven solid deep familiar familiarity understanding degree-level relevant day help make get like ' +
  'one two three four five six seven eight nine ten setup change maintain level production build create ' +
  'write develop support ensure drive collaborate closely high quality best practice ' +
  'der die das den dem des ein eine einen einem einer eines und oder aber nicht kein keine mit ohne fuer von ' +
  'vom zu zum zur an am auf aus bei beim im in ins ist sind war sein bist hast hat habt haben wird werden ' +
  'kann kannst koennen du dich dir dein deine deinen deinem deiner er sie es wir uns unser unsere unseren ' +
  'unserem unserer ihr ihre ihren ich mich auch als wie so sehr mehr sowie sowohl bzw ggf idealerweise ' +
  'wuenschenswert vorteil erfahrung erfahrungen kenntnis kenntnisse jahr jahre jahren gute guten guter ' +
  'fundierte fundierten erste ersten sicher sichere sicherer umgang bereich aufgabe aufgaben anforderung ' +
  'profil stelle arbeit arbeiten arbeitest bringst mitbringen suchen bieten freuen dabei durch ueber unter ' +
  'nach vor um bis noch schon neue neuen m w d f x';

const fold = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

/** A crude English and German stemmer. Both sides go through it, so it only has to be consistent. */
function stem(word: string): string {
  if (word.length <= 3) return word;
  if (word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  const cut = word.replace(/(?:innen|ungen|ung|ing|ers|er|en|es|e|s|n)$/, '');
  return cut.length >= 3 ? cut : word;
}

const stemmed = (list: string) => new Set(list.split(' ').map(stem));
const SKILLS = stemmed(SKILLS_LIST);
const STOP = stemmed(STOP_LIST);
const LABELS = new Set<string>(ALIASES.map(([label]) => label));

const isSkill = (key: string) => LABELS.has(key) || SKILLS.has(key);

interface Term {
  label: string;
  count: number;
}

/** The terms of a text, keyed by their canonical form, labelled as the text spells them. */
function terms(text: string): Map<string, Term> {
  const found = new Map<string, Term>();
  const add = (key: string, label: string) => {
    const term = found.get(key);
    if (term) term.count++;
    else found.set(key, { label, count: 1 });
  };
  const spelled = new Map<string, string>();
  for (const word of text.match(/[\p{L}\p{M}\p{N}+#]+/gu) ?? []) {
    const key = stem(fold(word));
    if (!spelled.has(key)) spelled.set(key, word);
  }
  // The language is "Go" with a capital; "go-to-market", "Go live" and the verb are not.
  let rest = fold(text.replace(/\bGo\b(?!-| (?:to|the|for|live|ahead|beyond)\b)/g, 'Golang'));
  for (const [label, pattern] of ALIASES) {
    rest = rest.replace(pattern, () => {
      add(label, label);
      return label === 'REST API' ? ' api ' : ' ';
    });
  }
  // "Pythonkenntnisse" and "Projekterfahrung" are about Python and projects.
  rest = rest.replace(/([a-z]{4,}?)s?(?:kenntnisse?n?|erfahrung(?:en)?)(?![a-z])/g, '$1');
  for (const word of rest.match(/[a-z0-9+#]+/g) ?? []) {
    // "Python3" and "HTML5" are Python and HTML; "S3" is not a version of "S".
    const unversioned = stem(word.replace(/\d+$/, ''));
    const key = SKILLS.has(unversioned) ? unversioned : stem(word);
    if (word.length > 1 && /[a-z]/.test(word) && !STOP.has(key)) add(key, spelled.get(key) ?? word);
  }
  return found;
}

const lines = (items: string[] | undefined) =>
  (items ?? [])
    .flatMap((item) => item.split('\n'))
    .map((line) => line.replace(/^\s*(?:[-*•·–]|\d+[.)])\s*/, '').trim())
    .filter(Boolean);

interface Line extends AtsRequirementMatch {
  coverage: number;
  found: Map<string, Term>;
}

/** A line that names skills is judged on those alone; its other words are phrasing. */
function matchLine(text: string, resume: Map<string, Term>): Line | null {
  const found = terms(text);
  if (!found.size) return null;
  const skills = [...found.keys()].filter(isSkill);
  const judged = skills.length ? skills : [...found.keys()];
  const coverage = judged.filter((key) => resume.has(key)).length / judged.length;
  const labels = (keys: string[]) => keys.map((key) => found.get(key)!.label);
  return {
    text,
    matched: coverage >= 0.5,
    matchedTerms: labels([...found.keys()].filter((key) => resume.has(key))),
    missingTerms: labels(judged.filter((key) => !resume.has(key))),
    coverage,
    found,
  };
}

const publicMatch = ({ text, matched, matchedTerms, missingTerms }: Line): AtsRequirementMatch => ({
  text,
  matched,
  matchedTerms,
  missingTerms,
});

const mean = (items: Line[]) => items.reduce((sum, line) => sum + line.coverage, 0) / items.length;

export const BANDS = { strong: 'Strong fit', good: 'Good fit', partial: 'Partial fit', low: 'Low fit' } as const;
const MAX_KEYWORDS = 30;

export function scoreAtsFit(input: AtsFitInput): AtsFitResult {
  const resume = terms(input.resumeText);
  const requirements = lines(input.requirements).flatMap((line) => matchLine(line, resume) ?? []);
  const tasks = lines(input.tasks).flatMap((line) => matchLine(line, resume) ?? []);

  // Every keyword of the posting, weighted by where it appears. Requirements count most.
  const keywords = new Map<string, { label: string; weight: number }>();
  const add = (found: Map<string, Term>, weight: number) => {
    for (const [key, { label }] of found) {
      const total = weight * (isSkill(key) ? 3 : 1);
      const known = keywords.get(key);
      if (!known) keywords.set(key, { label, weight: total });
      else known.weight = Math.max(known.weight, total);
    }
  };
  for (const line of requirements) add(line.found, 3);
  for (const line of tasks) add(line.found, 1.5);
  const title = terms(input.title ?? '');
  add(title, 2);
  // Running text is mostly filler, so from it only skills and repeated words count, unless it has neither.
  const posting = terms(input.postingText ?? '');
  const notable = new Map([...posting].filter(([key, term]) => isSkill(key) || term.count > 1));
  const body = notable.size ? notable : posting;
  add(body, 1);

  const ranked = [...keywords].sort((a, b) => b[1].weight - a[1].weight);
  const labels = (present: boolean) =>
    ranked
      .filter(([key]) => resume.has(key) === present)
      .slice(0, MAX_KEYWORDS)
      .map(([, keyword]) => keyword.label);

  // Parts that the posting doesn't have drop out and the others share their weight.
  const general = [...new Set([...title.keys(), ...body.keys()])];
  const weightOf = (key: string) => (isSkill(key) ? 3 : 1);
  const generalTotal = general.reduce((sum, key) => sum + weightOf(key), 0);
  const parts: [number, number][] = [];
  if (requirements.length) parts.push([0.65, mean(requirements)]);
  if (tasks.length) parts.push([0.15, mean(tasks)]);
  if (generalTotal) {
    const covered = general.reduce((sum, key) => sum + (resume.has(key) ? weightOf(key) : 0), 0);
    parts.push([0.2, covered / generalTotal]);
  }
  const total = parts.reduce((sum, [weight]) => sum + weight, 0);
  const score = total ? Math.round((100 * parts.reduce((sum, [weight, value]) => sum + weight * value, 0)) / total) : 0;
  const band = score >= 75 ? 'strong' : score >= 55 ? 'good' : score >= 35 ? 'partial' : 'low';

  const missingKeywords = labels(false);
  let summary: string;
  if (!resume.size) summary = 'Add your resume text to see how well it fits this job.';
  else if (!keywords.size) summary = 'Add the posting text or requirements to score the fit.';
  else {
    const covered = requirements.length
      ? `your resume covers ${requirements.filter((line) => line.matched).length} of ${requirements.length} requirements`
      : `your resume covers ${ranked.filter(([key]) => resume.has(key)).length} of ${ranked.length} keywords`;
    const gaps = missingKeywords.slice(0, 5).join(', ');
    summary = `${BANDS[band]}: ${covered}.${gaps ? ` If you have this experience, mention: ${gaps}.` : ''}`;
  }

  return {
    score: resume.size ? score : 0,
    band: resume.size ? band : 'low',
    matchedKeywords: labels(true),
    missingKeywords,
    requirementMatches: requirements.map(publicMatch),
    taskMatches: tasks.map(publicMatch),
    summary,
  };
}
