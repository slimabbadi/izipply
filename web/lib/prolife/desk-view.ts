import type { DeskJob, DeskPushback, DeskQuestion, DeskQueueJob, DeskReviewRow } from './desk-contract';

/** What the review desk shows for what its computer sent. No state rule lives here: the desk decides those. */

export const VIEWS = ['needs', 'processing', 'done'] as const;
export type DeskView = (typeof VIEWS)[number];
export const VIEW_LABEL: Record<DeskView, string> = { needs: 'Needs you', processing: 'Processing', done: 'Done' };
export const VIEW_TEXT: Record<DeskView, { some: string; none: string }> = {
  needs: { some: 'Waiting for your decision.', none: 'Nothing needs you right now. New applications appear here when they are ready.' },
  processing: {
    some: 'Scout is working on these. One comes back to Needs you if Scout has a question.',
    none: 'Nothing in progress. Applications move here when you approve them.',
  },
  done: { some: 'Submitted, skipped, set aside and ruled out.', none: 'Nothing finished yet.' },
};

const NEEDS = ['held', 'prepared', 'review', 'approved', 'questions', 'duplicate check', 'unconfirmed'];
const DONE = ['submitted', 'skipped', 'ineligible', 'borderline'];
export const viewOf = (state: string): DeskView => NEEDS.includes(state) ? 'needs' : DONE.includes(state) ? 'done' : 'processing';

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const countOf = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Scout writes "Company: Role". */
export function nameOf(title: string): { company: string; role: string } {
  const split = title.indexOf(': ');
  return split > 0 ? { company: title.slice(0, split), role: title.slice(split + 2) } : { company: '', role: title };
}

const STATE_LABEL: Record<string, string> = {
  authorized: 'Applying', submitting: 'Applying', questions: 'Approved, needs you', queued: 'In progress', borderline: 'Set aside',
  revision: 'Being revised', discovery: 'Checking the form', review: 'Ready', approved: 'Approved, not submitted',
};
export const stateLabel = ({ state, open }: { state: string; open: number }) =>
  `${STATE_LABEL[state] ?? capital(state)}${state === 'review' && open ? `, ${countOf(open, 'question')}` : ''}`;

export type DeskTone = 'ready' | 'waiting' | 'processing' | 'done';
/** One set aside is done, but stays gray: the owner can still bring it back. */
export function toneOf(state: string): DeskTone {
  if (state === 'review') return 'ready';
  const view = viewOf(state);
  return view === 'needs' || state === 'borderline' ? 'waiting' : view;
}

const TONES: DeskTone[] = ['ready', 'waiting', 'processing', 'done'];
const DONE_SHOWN = 8;
/** One button per application: ready first, then waiting, set aside, processing, and the latest finished ones. */
export function strip(queue: DeskQueueJob[], open: number | null): DeskQueueJob[] {
  const ordered = [...queue.filter((job) => job.state !== 'borderline'), ...queue.filter((job) => job.state === 'borderline')];
  return TONES.flatMap((tone) => ordered.filter((job) => toneOf(job.state) === tone)
    .filter((job, i) => tone !== 'done' || i < DONE_SHOWN || job.id === open));
}

/**
 * The application to open next: from the queue after this one and around, the ones only the owner can finish first.
 * An approved one is decided already. It waits in the list to be submitted with the others.
 */
export function nextUp(queue: DeskQueueJob[], after: number | null): DeskQueueJob | undefined {
  const at = queue.findIndex((job) => job.id === after);
  const order = [...queue.slice(at + 1), ...queue.slice(0, at + 1)].filter((job) => viewOf(job.state) === 'needs' && job.state !== 'approved' && job.id !== after);
  return order.find((job) => ['questions', 'review'].includes(job.state))
    ?? order.find((job) => job.state === 'prepared') ?? order[0];
}

export const readyIn = (queue: DeskQueueJob[]) => queue.filter((job) => job.state === 'review');
export const approvedIn = (queue: DeskQueueJob[]) => queue.filter((job) => job.state === 'approved');
/** Approved for later too, but the form is still being checked or has open questions, so they can't be submitted yet. */
export const unfinishedIn = (queue: DeskQueueJob[]) => queue.filter((job) => job.hold && ['discovery', 'questions'].includes(job.state));
/** Needs you opens as a list when there is something to do for several at once. Otherwise its one application opens. */
export const opensList = (queue: DeskQueueJob[]) => readyIn(queue).length > 1 || approvedIn(queue).length > 0;

/** A tick belongs to one exact version, so an application that changed has to be ticked again. */
export const tickOf = (row: { id: number; version: number }) => `${row.id}:${row.version}`;
export const ticked = (rows: DeskReviewRow[], ticks: ReadonlySet<string>) => rows.filter((row) => ticks.has(tickOf(row)));
export const salaryOf = ({ salary }: { salary: { value: string } | null }) => !salary ? 'Not asked' : salary.value ? money(salary.value) : 'Not set';

const NEXT_STEP: Record<string, string> = {
  held: 'Start the assessment, or skip it.',
  prepared: 'Prepared earlier. Request a review.',
  borderline: 'Borderline fit. Allow tailoring to bring it back.',
  review: 'Check the changes, then approve or request changes.',
  approved: 'Nothing is sent until you submit it from Needs you.',
  questions: 'Answer the employer’s questions.',
  queued: 'Waiting for Scout to assess.',
  revision: 'Scout is revising the résumé.',
  discovery: 'Scout is checking the employer’s form.',
  authorized: 'Complete. Scout is applying now.',
  submitting: 'Submission in progress.',
  unconfirmed: 'Receipt not confirmed. It won’t be sent again.',
  submitted: 'Nothing left to do.',
  skipped: 'Nothing left to do.',
  ineligible: 'The fit is too low to tailor.',
  'duplicate check': 'Possible duplicate. Skip it if you already applied.',
};
export const nextStep = (state: string) => NEXT_STEP[state] ?? '';

export const openQuestions = (job: DeskJob) => job.form?.answering ? job.form.questions.filter((question) => !question.value.trim()) : [];

export function stepOf(job: DeskJob): string {
  const open = openQuestions(job).length;
  if (open) return `${countOf(open, 'question')} to answer${job.state === 'review' ? ', and a résumé to approve.' : '.'}`;
  return job.state === 'questions' ? job.form?.missing || 'Complete.' : nextStep(job.state);
}

const NO_RESUME: Record<string, string> = {
  borderline: 'No résumé yet, because this is only a borderline fit. Choose Allow tailoring and Scout writes one for you to review. Nothing is sent before you approve it.',
  held: 'No résumé yet. Scout writes one after the assessment.',
  queued: 'Scout is working on this one. The résumé appears here when it is ready.',
  ineligible: 'No résumé, because the fit is too low.',
  skipped: 'No résumé was made. You skipped this one.',
};
export const noResume = (state: string) => NO_RESUME[state] ?? 'No résumé for this application yet.';

export type DeskEvent = 'start' | 'allow' | 'approve' | 'approve-later' | 'skip' | 'revise';
export const isApproval = (event: string) => event === 'approve' || event === 'approve-later';
export const FORWARD: Record<string, { event: DeskEvent; label: string } | undefined> = {
  held: { event: 'start', label: 'Start assessment' },
  prepared: { event: 'start', label: 'Request review' },
  borderline: { event: 'allow', label: 'Allow tailoring' },
  review: { event: 'approve', label: 'Approve and apply' },
};
export const canSkip = (state: string) => !!FORWARD[state] || ['duplicate check', 'questions', 'approved', 'authorized', 'discovery', 'queued', 'revision'].includes(state);
export const canRevise = (state: string) => ['review', 'questions', 'approved', 'authorized'].includes(state);

const LIKED = ['Like the stack', 'Like the product', 'Like the company', 'Good location', 'Good pay'];
export const REASONS: Partial<Record<DeskEvent, string[]>> = {
  approve: LIKED,
  'approve-later': LIKED,
  skip: ['Location or office days', 'Pay', 'Stack', 'Seniority', 'Language', 'Company or product', 'Already applied'],
  revise: ['Too long', 'Wrong focus', 'Not accurate', 'Wording', 'Layout'],
};

/** €95k for a round amount, €92,500 otherwise. Anything that isn't digits stays as it is. */
export const money = (value: string) => !/^\d{1,9}$/.test(value) ? value
  : Number(value) >= 1000 && Number(value) % 1000 === 0 ? `€${Number(value) / 1000}k` : `€${Number(value).toLocaleString('en')}`;
export const shownAnswer = (question: DeskQuestion, value = question.value) => question.pay ? money(value) : value;

/** Unanswered first, then the rest with the salary on top. */
export function questionOrder(questions: DeskQuestion[]): { open: DeskQuestion[]; done: DeskQuestion[] } {
  return {
    open: questions.filter((question) => !question.value.trim()),
    done: questions.filter((question) => question.value.trim()).sort((a, b) => Number(b.pay) - Number(a.pay)),
  };
}

type Requirement = DeskJob['requirements'][number];
export type FitTone = 'bad' | 'warn' | 'good';
const SEVERITY = { GAP: 0, MITIGABLE: 1, PARTIAL: 2, MATCH: 3 };
export const isBlocker = (row: Requirement) => row.blocking && row.status !== 'MATCH';
export const fitTone = (row: Requirement): FitTone => isBlocker(row) || row.status === 'GAP' ? 'bad' : row.status === 'MATCH' ? 'good' : 'warn';
export const fitLabel = (row: Pick<Requirement, 'status'>) => row.status === 'MITIGABLE' ? 'Learnable' : capital(row.status.toLowerCase());
export const ranked = (rows: Requirement[]) => [...rows].sort((a, b) => Number(isBlocker(b)) - Number(isBlocker(a))
  || SEVERITY[a.status] - SEVERITY[b.status] || Number(b.category === 'hard') - Number(a.category === 'hard'));

export const PUSHBACK: Record<DeskPushback['result'], { label: string; tone: FitTone | undefined }> = {
  checking: { label: 'Scout is checking this', tone: undefined },
  accepted: { label: 'Accepted', tone: 'good' },
  kept: { label: 'Rating kept', tone: 'warn' },
  ask: { label: 'Scout needs more from you', tone: 'warn' },
};
export const pushbackOn = (job: DeskJob, row: Requirement) => job.pushbacks.find((one) => one.requirement === row.requirement);
export const canPushBack = (job: DeskJob, row: Requirement) => row.status !== 'MATCH' && pushbackOn(job, row)?.result !== 'checking';

export function evidenceGroups(rows: Requirement[]): { name: string; tone: FitTone; rows: Requirement[] }[] {
  const sorted = ranked(rows);
  const rest = sorted.filter((row) => !isBlocker(row));
  return [
    { name: 'Blockers', tone: 'bad', rows: sorted.filter(isBlocker) },
    { name: 'Gaps', tone: 'bad', rows: rest.filter((row) => row.status === 'GAP') },
    { name: 'Partial or learnable', tone: 'warn', rows: rest.filter((row) => row.status === 'PARTIAL' || row.status === 'MITIGABLE') },
    { name: 'Matches', tone: 'good', rows: rest.filter((row) => row.status === 'MATCH') },
  ];
}

/** The gaps in one line, naming the hard requirements that are missing. */
export function gapLine(rows: Requirement[]): { text: string; tone: FitTone } | null {
  if (!rows.length) return null;
  const gaps = rows.filter((row) => row.status === 'GAP');
  const partial = rows.filter((row) => row.status === 'PARTIAL' || row.status === 'MITIGABLE').length;
  const hard = gaps.filter((row) => row.category === 'hard').map((row) => row.requirement.replace(/\.$/, ''));
  const count = `${countOf(gaps.length, 'gap')}, ${partial} partial`;
  const missing = `${hard.slice(0, 2).join('; ')}${hard.length > 2 ? ` and ${hard.length - 2} more` : ''}`;
  return {
    text: hard.length ? `${count}. Missing: ${missing}` : count,
    tone: hard.length ? 'bad' : gaps.length || partial ? 'warn' : 'good',
  };
}

const SPEAKS = /english|german|deutsch|englisch/i;
const speaks = (note: string) => SPEAKS.test(note) || /language/i.test(note);
const notesOf = (notes: string) => notes.split(';').map((note) => note.trim()).filter(Boolean);

/** What a list shows from Scout's notes: the languages asked for, and the salary if the posting names one. */
export function listedIn(text: string): { language: string; salary: string } {
  const notes = notesOf(text);
  return { language: notes.filter(speaks).join('; '), salary: notes.find((note) => note.includes('€')) ?? '' };
}

/** Scout's notes ("a; b"), with what they say about languages apart. */
export function noteFacts(job: DeskJob): { language: string; languageFit: Requirement | null; other: string } {
  const notes = notesOf(job.notes);
  return {
    language: notes.filter(speaks).join('; '),
    languageFit: ranked(job.requirements).find((row) => SPEAKS.test(row.requirement)) ?? null,
    other: notes.filter((note) => !speaks(note)).join('; '),
  };
}

export function visitsText(visits: NonNullable<DeskJob['visits']>): { text: string; hint: string } {
  if (visits.kind === 'waiting') return { text: 'Not checked yet', hint: '' };
  if (visits.kind === 'none') return { text: 'None recorded', hint: 'Unknown, not a no' };
  const { pages, seconds } = visits;
  const time = !seconds ? '' : seconds >= 60 ? `${Math.round(seconds / 60)} min` : `${Math.round(seconds)} s`;
  return {
    text: [countOf(visits.visits ?? 0, 'visit'), pages.length ? countOf(pages.length, 'page') : '', time].filter(Boolean).join(', '),
    hint: { interest: 'Likely interest', brief: 'Brief look', scanner: 'Probably a link scanner' }[visits.kind],
  };
}

// Highlights mark literal wording. They never claim that it matches the owner.
const LANGUAGES = String.raw`(?:(?:fluent|native|business[- ]level|very good|good|fließende?s?|sehr gute)\s)?\b(?:German|English|French|Deutsch(?:kenntnisse)?|Englisch(?:kenntnisse)?)\b(?:\s?(?:at |auf )?\(?[ABC][12]\b\+?\)?)?`;
const LIMITS = [
  String.raw`\boffice\s\d{1,3}\s?%|\b\d{1,3}\s?%\s(?:(?:in|from) (?:the )?office|on-?site|remote|of the time|travel)|\b(?:\d(?:\s?[-–]\s?\d)?|one|two|three|four|five)\sdays?\s(?:a|per)\sweek(?: in (?:the )?office)?`,
  String.raw`\b\d+\s?(?:\+|[-–]\s?\d+\+?)\s?(?:years?|yrs|Jahren?)\b|\b\d+\s(?:years?|yrs|Jahren?)\b(?=[^.]*(?:experience|Erfahrung))`,
  LANGUAGES,
  String.raw`\b(?:fully remote|remote[- ]first|remote|hybrid|on[- ]?site|in[- ]person|relocat(?:e|ion)|visa(?: sponsorship)?|work permit|security clearance|part[- ]time|fixed[- ]term|freelance|contractor|befristet|Teilzeit|travel)\b`,
];
const LIMIT_TESTS = LIMITS.map((source) => new RegExp(source, 'i'));
const PHRASE = new RegExp(`${LIMITS.join('|')}|${String.raw`\b(?:as soon as possible|production experience|distributed systems|coding agents?|AI agent failure modes|monitoring and alerting|data pipelines|testing architecture|agent failure modes)\b`}`, 'gi');
const TECH = /(?<![\w-])(?:Emporix|PIM|CMS|ERP|SAP|Nuxt(?:\.js)?|MCP|CI\/CD|DevOps|Claude Code|Cursor|Windsurf|LLM APIs|Python|FastAPI|polars|Django|TypeScript|JavaScript|React(?: Native)?|Next\.js|Node(?:\.js)?|Vue(?:\.js)?|Angular|Svelte|PostgreSQL|Postgres|MySQL|MongoDB|Redis|SQL|Docker|Kubernetes|Terraform|AWS|GCP|Azure|CircleCI|Argo|Kafka|GraphQL|Java|Kotlin|Swift|Rust|Golang|PHP|Laravel|C\+\+|C#|\.NET)(?![\w+#])/g;
const CAVEAT = /\b(?:not (?:all |fully )?(?:\w+ )?(?:documented|verified|confirmed)|no verified|no [\w./-]+(?: [\w./-]+)? experience|needs? confirmation|unconfirmed|limited evidence|working knowledge only|still in development)\b/gi;

export type Mark = 'key' | 'tech' | 'caveat';
const MARKS: Record<'posting' | 'evidence', [RegExp, Mark][]> = { posting: [[PHRASE, 'key'], [TECH, 'tech']], evidence: [[CAVEAT, 'caveat']] };
/** A posting is someone else's text: past this length a line is shown plain instead of being searched. */
const SEARCHED = 5_000;

export function highlight(text: string, kind: keyof typeof MARKS): { text: string; mark?: Mark }[] {
  if (text.length > SEARCHED) return [{ text }];
  const found = MARKS[kind].flatMap(([pattern, mark]) =>
    [...text.matchAll(pattern)].map((match) => ({ from: match.index, to: match.index + match[0].length, mark })))
    .sort((a, b) => a.from - b.from || b.to - a.to);
  const parts: { text: string; mark?: Mark }[] = [];
  let at = 0;
  for (const { from, to, mark } of found) {
    if (from < at || from === to) continue;
    if (from > at) parts.push({ text: text.slice(at, from) });
    parts.push({ text: text.slice(from, to), mark });
    at = to;
  }
  if (at < text.length) parts.push({ text: text.slice(at) });
  return parts;
}

const META = /^(?:- )?\**(?:URL|Source(?: URL| listing)?|Application form|Retrieved|Posted)\**:|^- \**(?:Salary|Location)\**:/;
export interface PostingBlock { kind: 'heading' | 'subheading' | 'text' | 'list'; lines: string[] }

/** The posting as headings, paragraphs and lists of plain text. Its Markdown is read line by line and never turned into HTML. */
export function readPosting(posting: string): { blocks: PostingBlock[]; meta: string[]; limits: string[]; moreLimits: number } {
  const lines = posting.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('# '));
  const plain = (line: string) => line.replace(/^(?:#+ |- )/, '').replaceAll('**', '');
  const body = lines.filter((line) => !META.test(line));
  const blocks: PostingBlock[] = [];
  for (const line of body) {
    const kind = line.startsWith('- ') ? 'list' : /^#{3,} /.test(line) ? 'subheading' : line.startsWith('## ') ? 'heading' : 'text';
    const last = blocks.at(-1);
    if (kind === 'list' && last?.kind === 'list') last.lines.push(plain(line));
    else blocks.push({ kind, lines: [plain(line)] });
  }
  const rank = (line: string) => line.length > SEARCHED ? -1 : LIMIT_TESTS.findIndex((test) => test.test(line));
  const limits = [...new Set(body.filter((line) => !line.startsWith('#')).map(plain))]
    .map((line) => ({ line, rank: rank(line) })).filter((found) => found.rank >= 0).sort((a, b) => a.rank - b.rank).map((found) => found.line);
  return { blocks, meta: lines.filter((line) => META.test(line)).map(plain), limits: limits.slice(0, 5), moreLimits: Math.max(0, limits.length - 5) };
}
