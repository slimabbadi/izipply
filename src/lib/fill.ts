import type { FillData, FillFieldResult, FillOutcome, FillReport, FillSource, SavedAnswer } from './types';
import { classify, displayValue, ENUMS, enumMatcher, formatDate, profileValue } from './field-rules';
import { chooseOption, cleanLabel, isPlaceholderOption, norm, similarity, splitIdentifier } from './text';

export type Kind = 'text' | 'select' | 'radio' | 'checkgroup' | 'combobox' | 'file' | 'prompt' | 'dateParts' | 'consent';

export interface Target {
  kind: Kind;
  /** The control, or the first control of a radio/checkbox group */
  el: HTMLElement;
  /** All controls of a radio/checkbox group */
  group: HTMLInputElement[];
  question: string;
  hints: string;
  autocomplete: string;
  inputType: string;
  required: boolean;
}

/** Page-level facts a site flow (Workday) needs to build targets with the engine's own label and requirement rules. */
export interface TargetTools {
  visible: (el: Element) => boolean;
  base: (el: HTMLElement, kind: Kind, question: string, required?: boolean) => Target;
  isRequired: (el: HTMLElement, question: string) => boolean;
  questionFor: (el: HTMLElement) => string;
  textOf: (node: Element | null) => string;
}

export interface FlowRun {
  analyse: () => Page;
  record: (t: Target, ok: boolean) => void;
  choose: (t: Target, r: Resolved) => boolean | Promise<boolean>;
}

export interface FlowPrep {
  page: Page;
  /** Targets the flow already filled during prepare, or handles itself. */
  skip: (t: Target) => boolean;
  /** Last change to a resolved value before it is written. False leaves the field alone. */
  adjust: (t: Target, r: Resolved) => boolean;
  /** A short message for the panel after this fill, such as asking for more Workday rows. */
  note?: string;
}

/**
 * A site's multi-step application flow with its own widgets. The engine only knows this
 * shape; the implementation (Workday) is registered by the content script that runs on
 * that site's hosts, so other sites never load it.
 */
export interface Flow {
  /** The application's root when this page shows one. */
  root: (doc: Document) => HTMLElement | null;
  /** The page asks the applicant to sign in rather than apply. */
  blocked: (root: HTMLElement, visible: (el: Element) => boolean) => boolean;
  /** The control is on the current step and not disabled or hidden. */
  usable: (el: HTMLElement, visible: (el: Element) => boolean) => boolean;
  /** Controls the engine must ignore (options inside a listbox, hidden steps). */
  skip: (el: HTMLElement, visible: (el: Element) => boolean) => boolean;
  field: (el: HTMLElement) => HTMLElement | null;
  required: (el: HTMLElement) => boolean;
  /** Builds a custom target for a control, or says to skip it. Undefined means the engine decides. */
  control: (el: HTMLElement, field: HTMLElement | null, tools: TargetTools) => Target | 'skip' | undefined;
  /** Profile key for a control the engine's label rules can't identify. */
  key: (el: HTMLElement) => string | undefined;
  /** A value from site-specific data (Workday's work history rows); undefined lets the profile answer. */
  resolve?: (t: Target, data: FillData) => Resolved | null | undefined;
  /** The local history section a target belongs to, for the panel's list. */
  history?: (t: Target) => 'experience' | 'education' | null;
  answer: (el: HTMLElement, answers: SavedAnswer[]) => SavedAnswer | undefined;
  value: (t: Target) => string;
  option: (t: Target, r: Resolved, country: string, labels: string[]) => number;
  fillDate: (t: Target, r: Resolved, overwrite: boolean) => boolean;
  choose: (t: Target, r: Resolved, country: string, timeoutMs: number, visible: (el: Element) => boolean) => Promise<boolean>;
  prepare: (page: Page, run: FlowRun, data: FillData) => Promise<FlowPrep>;
  /** Pickers that belong to another field and shouldn't be listed as questions. */
  hidesRow: (el: HTMLElement) => boolean;
  looksLikeApplication: (targets: Target[]) => boolean;
}

let site: Flow | null = null;

/** Registers the flow for the current site, or none. Called once by the content script that owns it. */
export function useFlow(flow: Flow | null): void {
  site = flow;
}

function flowFor(doc: Document): Flow | null {
  return site?.root(doc) ? site : null;
}

/** An upload field whose label doesn't say which saved document belongs there. */
export interface UploadPrompt {
  /** The field's label as the applicant sees it */
  label: string;
  document: 'resume' | 'coverLetter';
  fileName: string;
  /** The page's own input, so callers can remember a decision for this field */
  el: HTMLInputElement;
}

export interface EngineOptions {
  /** Injected so tests can run in jsdom, which has no layout. */
  isVisible?: (el: Element) => boolean;
  /** How long to wait for a custom dropdown's options to appear. */
  optionTimeoutMs?: number;
  /**
   * Asked before a saved document goes into a file input whose label doesn't name it.
   * Without it (or with a false answer) the input stays empty and is reported as awaiting confirmation.
   */
  confirmUpload?: (prompt: UploadPrompt) => boolean | Promise<boolean>;
}

const SKIP_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'password', 'search', 'range', 'color']);
const LABELISH = 'label, legend, [class*="label" i], [data-automation-id*="label" i], [id*="label" i]';
const CONTROLS = 'input, select, textarea, [role="combobox"], button[aria-haspopup="listbox"]';
const SENSITIVE = /password|social security|\bssn\b|date of birth|\bdob\b|credit card|\bbank|passport number|captcha|\bid(entity)? (card|number)|national (id|insurance)|\btax (id|number)|passwort|kennwort|geburtsdatum|\biban\b|\bbic\b|kontonummer|\bsteuer(liche)? ?(id|nummer)|sozialversicherung|versicherungsnummer|\bsv nummer|ausweis|reisepass/;

export function defaultIsVisible(el: Element): boolean {
  const rects = el.getClientRects();
  if (!rects.length) return false;
  const style = getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05;
}

/** Text content with form controls and their option lists removed. */
function textOf(node: Element | null): string {
  if (!node) return '';
  const clone = node.cloneNode(true) as Element;
  clone.querySelectorAll('select, option, input, textarea, button, script, style, [role="listbox"]').forEach((n) => n.remove());
  return cleanLabel(clone.textContent ?? '');
}

function byIds(doc: Document, ids: string | null): string {
  if (!ids) return '';
  return cleanLabel(
    ids
      .split(/\s+/)
      .map((id) => textOf(doc.getElementById(id)))
      .join(' '),
  );
}

/** Nearest label-like element above `el` with no other control between them. */
function containerLabel(el: Element, exclude: Element[]): string {
  let node: Element | null = el.parentElement;
  for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
    const controls = Array.from(node.querySelectorAll(CONTROLS)).filter((c) => !exclude.includes(c));
    const candidates = Array.from(node.querySelectorAll(LABELISH)).filter(
      (c) =>
        !exclude.includes(c) &&
        !c.contains(el) &&
        el.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_PRECEDING &&
        !(c instanceof HTMLLabelElement && c.htmlFor && !exclude.some((x) => x.id === c.htmlFor)),
    );
    for (let i = candidates.length - 1; i >= 0; i--) {
      const label = candidates[i]!;
      const between = controls.some(
        (c) =>
          label.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING &&
          el.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_PRECEDING,
      );
      if (between) break;
      const text = textOf(label);
      if (text) return text;
    }
  }
  return '';
}

function ownLabel(el: HTMLElement): string {
  const doc = el.ownerDocument;
  const labels = (el as HTMLInputElement).labels;
  if (labels?.length) {
    const text = cleanLabel(Array.from(labels).map(textOf).join(' '));
    if (text) return text;
  }
  return byIds(doc, el.getAttribute('aria-labelledby')) || cleanLabel(el.getAttribute('aria-label') ?? '');
}

function questionFor(el: HTMLElement): string {
  return (
    ownLabel(el) ||
    containerLabel(el, [el]) ||
    cleanLabel((el as HTMLInputElement).placeholder ?? '') ||
    cleanLabel(el.title ?? '')
  );
}

/** Group question for radios/checkboxes: the legend or heading, not each option's label. */
function groupQuestion(group: HTMLInputElement[]): string {
  const first = group[0]!;
  const doc = first.ownerDocument;
  const fieldset = first.closest('fieldset');
  const legend = fieldset?.querySelector('legend');
  if (legend && textOf(legend)) return textOf(legend);
  const roleGroup = first.closest('[role="radiogroup"], [role="group"]');
  if (roleGroup) {
    const text = byIds(doc, roleGroup.getAttribute('aria-labelledby')) || cleanLabel(roleGroup.getAttribute('aria-label') ?? '');
    if (text) return text;
  }
  // Skip the option labels themselves when searching upward.
  const optionLabels = group.flatMap((r) => Array.from(r.labels ?? []));
  return containerLabel(first, [...group, ...optionLabels]);
}

export function optionText(input: HTMLInputElement): string {
  const label = ownLabel(input);
  if (label) return label;
  const parent = input.parentElement;
  return parent ? textOf(parent) : input.value;
}

function isRequired(el: HTMLElement, question: string): boolean {
  return (
    (el as HTMLInputElement).required ||
    el.getAttribute('aria-required') === 'true' ||
    /\*\s*$/.test(question) ||
    el.closest('[class*="required" i]') !== null
  );
}

function hintsOf(el: HTMLElement): string {
  return splitIdentifier(`${el.getAttribute('name') ?? ''} ${el.id}`);
}

export function collectTargets(doc: Document, opts: EngineOptions = {}): Target[] {
  const visible = opts.isVisible ?? defaultIsVisible;
  const root = site?.root(doc) ?? null;
  const flow = root ? site : null;
  if (flow && root && flow.blocked(root, visible)) return [];
  const targets: Target[] = [];
  const groups = new Map<string | Element, HTMLInputElement[]>();
  const formIds = new Map<HTMLFormElement, number>();
  const formOwner = (el: HTMLInputElement) => {
    if (!el.form) return -1;
    let id = formIds.get(el.form);
    if (id === undefined) {
      id = formIds.size;
      formIds.set(el.form, id);
    }
    return id;
  };

  const base = (el: HTMLElement, kind: Kind, question: string, required = isRequired(el, question)): Target => ({
    kind,
    el,
    group: [],
    question,
    hints: hintsOf(el),
    autocomplete: el.getAttribute('autocomplete') ?? '',
    inputType: (el as HTMLInputElement).type ?? '',
    required: required || !!flow?.required(el),
  });
  const tools: TargetTools = { visible, base, isRequired, questionFor, textOf };

  for (const el of Array.from((root ?? doc).querySelectorAll<HTMLElement>(CONTROLS))) {
    if ((el as HTMLInputElement).disabled || el.getAttribute('aria-disabled') === 'true') continue;
    if (el.closest('[data-jobfill-ui]')) continue;
    const field = flow?.field(el) ?? null;
    if (flow?.skip(el, visible)) continue;

    if (el instanceof HTMLInputElement) {
      const type = el.type.toLowerCase();
      if (type === 'file') {
        targets.push(base(el, 'file', questionFor(el)));
        continue;
      }
      if (type === 'radio' || type === 'checkbox') {
        const custom = flow?.control(el, field, tools);
        if (custom === 'skip') continue;
        if (custom) {
          targets.push(custom);
          continue;
        }
        // Styled radios hide the real input; what matters is whether its label shows.
        const shown = !!flow || visible(el) || Array.from(el.labels ?? []).some(visible) || (el.parentElement && visible(el.parentElement));
        if (!shown) continue;
        // Two forms can each own a "role" radio; form owner identity and name keep them apart,
        // including forms a shadow-root flow scans that ownerDocument.forms does not list.
        const form = formOwner(el);
        const groupName = el.name || el.closest('fieldset, [role="radiogroup"], [role="group"]')?.id
          || String(Array.from(el.ownerDocument.querySelectorAll('input, select, textarea')).indexOf(el));
        const key = (type === 'radio' && field) || `${type}:${form}:${groupName}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(el);
        continue;
      }
      const custom = flow?.control(el, field, tools);
      if (custom) {
        if (custom !== 'skip') targets.push(custom);
        continue;
      }
      if (SKIP_TYPES.has(type) || el.readOnly || !visible(el)) continue;
      if (el.getAttribute('role') === 'combobox') {
        targets.push(base(el, 'combobox', questionFor(el)));
        continue;
      }
      targets.push(base(el, 'text', questionFor(el)));
    } else if (el instanceof HTMLTextAreaElement) {
      if (el.readOnly || !visible(el)) continue;
      targets.push(base(el, 'text', questionFor(el)));
    } else if (el instanceof HTMLSelectElement) {
      // Many custom dropdowns hide the native select behind their own widget; fill it anyway.
      targets.push(base(el, 'select', questionFor(el)));
    } else if (visible(el) && flow?.control(el, field, tools) !== 'skip') {
      targets.push(base(el, 'combobox', questionFor(el)));
    }
  }

  for (const group of groups.values()) {
    const first = group[0]!;
    const kind: Kind = first.type === 'radio' ? 'radio' : 'checkgroup';
    // A lone checkbox is almost always a consent box; ticking those is the applicant's call.
    if (kind === 'checkgroup' && group.length < 2) {
      if (flow) {
        const consent = base(first, 'consent', questionFor(first));
        if (consent.required) targets.push(consent);
      }
      continue;
    }
    const question = groupQuestion(group);
    targets.push({ ...base(first, kind, question, group.some((el) => isRequired(el, question))), group });
  }

  return targets;
}

export interface Resolved {
  value: string;
  key?: string;
  matcher?: RegExp;
  /** Where the value came from, when the engine itself resolved it */
  source?: FillSource;
}

function findAnswer(answers: SavedAnswer[], question: string): SavedAnswer | undefined {
  const q = norm(question);
  if (!q) return undefined;
  let best: SavedAnswer | undefined;
  let bestScore = 0.7;
  for (const a of answers) {
    if (norm(a.question) === q) return a;
    const score = similarity(a.question, question);
    if (score > bestScore) {
      best = a;
      bestScore = score;
    }
  }
  return best;
}

export function profileKeyFor(t: Target): string | null {
  const flowKey = site?.key(t.el);
  if (flowKey) return flowKey;
  return classify({
    question: t.question,
    hints: t.hints,
    autocomplete: t.autocomplete,
    inputType: t.inputType,
    choice: t.kind === 'select' || t.kind === 'radio' || t.kind === 'checkgroup' || t.kind === 'combobox' || t.kind === 'prompt',
  });
}

export interface Page {
  targets: Target[];
  keyOf: Map<Target, string | null>;
  german: boolean;
}

const GERMAN_LABEL = /\b(vorname|nachname|strasse|anschrift|plz|ort|telefon|lebenslauf|anschreiben|bitte|ihre?|deine?|bewerbung)\b/;

/** Fields plus what each one is, with page-level context single fields can't give. */
export function analyse(doc: Document, opts: EngineOptions = {}): Page {
  const targets = collectTargets(doc, opts);
  const keyOf = new Map(targets.map((t) => [t, profileKeyFor(t)] as const));
  // German forms often pair "Vorname" with a plain "Name", which then means surname.
  const keys = new Set(keyOf.values());
  if (keys.has('firstName') && !keys.has('lastName')) {
    for (const [t, key] of keyOf) {
      if (key === 'fullName' && /^((ihr|dein|your) )?name$/.test(norm(t.question))) keyOf.set(t, 'lastName');
    }
  }
  const lang = doc.documentElement.lang.toLowerCase();
  const german = lang ? lang.startsWith('de') : targets.some((t) => GERMAN_LABEL.test(norm(t.question)));
  return { targets, keyOf, german };
}

function answerFor(t: Target, answers: SavedAnswer[]): SavedAnswer | undefined {
  return findAnswer(answers, t.question) ?? site?.answer(t.el, answers);
}

export function resolve(t: Target, data: FillData, key = profileKeyFor(t), german = false): Resolved | null {
  if (t.kind === 'consent') return null;
  const fromSite = site?.resolve?.(t, data);
  if (fromSite !== undefined) return fromSite;
  if (key) {
    const raw = profileValue(data.profile, key);
    if (raw) {
      const value =
        key === 'birthDate' && t.inputType !== 'date' && t.kind !== 'dateParts'
          ? formatDate(raw, (t.el as HTMLInputElement).placeholder ?? '', german)
          : displayValue(key, raw, german);
      return { key, value, matcher: enumMatcher(key, raw), source: { kind: 'profile', key } };
    }
  }
  // A field the profile could have answered but is blank stays blank, rather than
  // being filled by a loosely similar saved answer.
  if (key) return null;
  const answer = answerFor(t, data.answers);
  if (!answer) return null;
  const matcher = ENUMS.yesNo.find((option) => norm(answer.answer) === option.value || norm(answer.answer) === norm(option.de ?? ''))?.match;
  const source: FillSource = answer.learnedFrom
    ? { kind: 'answer', learnedFrom: answer.learnedFrom }
    : { kind: 'answer' };
  return { value: answer.answer, matcher, source };
}

function fire(el: Element, type: string) {
  const event =
    type.startsWith('mouse') || type === 'click'
      ? new MouseEvent(type, { bubbles: true, cancelable: true })
      : new Event(type, { bubbles: true });
  el.dispatchEvent(event);
}

const valueSetter = (el: HTMLInputElement | HTMLTextAreaElement) =>
  Object.getOwnPropertyDescriptor(
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
    'value',
  )?.set;

/** Set a value through the native setter so React/Vue-controlled inputs register it. */
export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const setter = valueSetter(el);
  focusEvents(el, 'focus');
  if (setter) setter.call(el, value);
  else el.value = value;
  fire(el, 'input');
  fire(el, 'change');
  focusEvents(el, 'blur');
}

/** Select an option the way the fill does, so Undo reaches the page through the same events. */
function setSelectValue(select: HTMLSelectElement, value: string) {
  select.value = value;
  fire(select, 'input');
  fire(select, 'change');
}

/** Input types that take free text, where typing key by key is safe. Date and number pickers aren't. */
const TYPEABLE = new Set(['text', 'email', 'tel', 'url', '']);

export function isTypeable(el: Element): el is HTMLInputElement | HTMLTextAreaElement {
  return el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TYPEABLE.has(el.type));
}

function keyCode(ch: string): string {
  if (/[a-z]/i.test(ch)) return `Key${ch.toUpperCase()}`;
  if (/\d/.test(ch)) return `Digit${ch}`;
  return ch === ' ' ? 'Space' : '';
}

export function focusEvents(el: HTMLElement, kind: 'focus' | 'blur') {
  // In a background tab focus()/blur() change nothing and fire no events, so send them.
  const doc = el.ownerDocument;
  const focus = kind === 'focus';
  const active = doc.activeElement === el;
  if (focus) {
    el.focus();
    if (doc.activeElement === el) return;
  } else {
    el.blur();
    if (active) return;
  }
  el.dispatchEvent(new FocusEvent(focus ? 'focus' : 'blur'));
  el.dispatchEvent(new FocusEvent(focus ? 'focusin' : 'focusout', { bubbles: true }));
}

/**
 * Type `value` one character at a time with the events a keyboard produces, for sites
 * that only notice text arriving through key and input events (validation on keyup,
 * frameworks reading InputEvent.data). Runs synchronously, so it's as fast as setting
 * the value. Falls back to setting it outright if the page swallowed every keystroke.
 */
export function typeText(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const setter = valueSetter(el);
  const set = (v: string) => (setter ? setter.call(el, v) : (el.value = v));

  focusEvents(el, 'focus');
  // Keep a prefix the field already holds when the value starts with it, e.g. the "+49"
  // a phone widget puts in; clearing it would make some widgets add it right back.
  if (el.value && !value.startsWith(el.value)) {
    el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType: 'deleteContentBackward' }));
    set('');
    el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
    if (el.value && !value.startsWith(el.value)) set('');
  }

  for (const ch of value.slice(el.value.length)) {
    const key = ch === '\n' ? 'Enter' : ch;
    const keyInit = { key, code: keyCode(ch), bubbles: true, cancelable: true };
    const down = el.dispatchEvent(new KeyboardEvent('keydown', keyInit));
    el.dispatchEvent(new KeyboardEvent('keypress', { ...keyInit, charCode: ch.charCodeAt(0) }));
    const inputType = ch === '\n' ? 'insertLineBreak' : 'insertText';
    const before = el.dispatchEvent(new InputEvent('beforeinput', { bubbles: true, cancelable: true, inputType, data: ch }));
    // A page that cancels the keystroke handles insertion itself (input masks do).
    if (down && before) {
      set(el.value + ch);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType, data: ch }));
    }
    el.dispatchEvent(new KeyboardEvent('keyup', keyInit));
  }

  if (!el.value && value) {
    set(value);
    fire(el, 'input');
  }
  fire(el, 'change');
  focusEvents(el, 'blur');
}

export function currentValue(t: Target): string {
  const { kind, el, group } = t;
  switch (kind) {
    case 'text': {
      const v = (el as HTMLInputElement).value.trim();
      // Phone widgets pre-fill the dialling code ("+49"); that isn't an answer yet.
      return /^\+\d{1,4}$/.test(v) ? '' : v;
    }
    case 'select': {
      const s = el as HTMLSelectElement;
      const opt = s.selectedOptions[0];
      return opt && !isPlaceholderOption(opt.text) && s.value ? opt.text.trim() : '';
    }
    case 'radio':
    case 'checkgroup':
      return group
        .filter((r) => r.checked)
        .map(optionText)
        .join(', ');
    case 'combobox':
      return comboboxValue(el);
    case 'prompt':
    case 'dateParts':
    case 'consent':
      return site?.value(t) ?? '';
    case 'file':
      return (el as HTMLInputElement).files?.length ? 'file' : '';
  }
}

function comboboxValue(el: HTMLElement): string {
  if (el instanceof HTMLButtonElement) {
    const text = textOf(el);
    return isPlaceholderOption(text) ? '' : text;
  }
  // react-select style widgets render the chosen value next to the input.
  let node: Element | null = el.parentElement;
  for (let i = 0; node && i < 4; i++, node = node.parentElement) {
    const single = node.querySelector('[class*="singleValue" i], [class*="single-value" i]');
    if (single?.textContent?.trim()) return single.textContent.trim();
  }
  return (el as HTMLInputElement).value?.trim() ?? '';
}

/** A value control the fill wrote, with the values before and after. */
export interface UndoTextWrite {
  k: 'value';
  e: HTMLInputElement | HTMLTextAreaElement;
  l: string;
  b: string;
  a: string;
}

export interface UndoSelectWrite {
  k: 'select';
  e: HTMLSelectElement;
  l: string;
  /** Selected option values, in order */
  b: string[];
  a: string[];
}

export interface UndoCheckableWrite {
  k: 'checkable';
  e: HTMLElement;
  l: string;
  /** All radios or checkboxes in the logical control, in DOM order */
  m: HTMLInputElement[];
  b: boolean[];
  a: boolean[];
}

export interface UndoFileWrite {
  k: 'file';
  e: HTMLInputElement;
  l: string;
  b: File[];
  a: string;
}

export interface UndoDatePartsWrite {
  k: 'dateParts';
  e: HTMLElement;
  l: string;
  p: { e: HTMLInputElement | HTMLSelectElement; b: string; a: string }[];
}

export type UndoWrite = UndoTextWrite | UndoSelectWrite | UndoCheckableWrite | UndoFileWrite | UndoDatePartsWrite;

/** What one fill wrote, and the custom widgets Undo cannot put back without page clicks. */
export interface FillUndo {
  writes: UndoWrite[];
  /** Custom ARIA widgets the fill wrote; shown as "Not undone, check these". */
  notUndone: string[];
}

export interface RestoreUndoResult {
  restored: number;
  skipped: string[];
  notUndone: string[];
}

const sameStrings = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);
const sameBooleans = (a: readonly boolean[], b: readonly boolean[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

const fileKey = (files: readonly File[]) =>
  files.map((file) => `${file.name}\u0000${file.size}\u0000${file.lastModified}`).join('\n');

function selectedValues(select: HTMLSelectElement): string[] {
  return Array.from(select.options).filter((option) => option.selected).map((option) => option.value);
}

/** Set checked without a click, which can run a page's label or option handler. */
function setNativeChecked(el: HTMLInputElement, checked: boolean): boolean {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'checked')?.set;
  if (!setter) return false;
  setter.call(el, checked);
  return true;
}

function setNativeSelect(select: HTMLSelectElement, values: readonly string[]) {
  const options = Array.from(select.options);
  const wanted = new Set(values);
  if (select.multiple) {
    for (const option of options) option.selected = wanted.has(option.value);
  } else {
    const index = options.findIndex((option) => values.includes(option.value));
    options.forEach((option, at) => { option.selected = at === index; });
  }
  fire(select, 'input');
  fire(select, 'change');
}

function setNativeFiles(el: HTMLInputElement, files: readonly File[]): boolean {
  try {
    if (typeof DataTransfer === 'function') {
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(file);
      el.files = transfer.files;
    } else if (files.length === 0) {
      el.value = '';
    } else {
      return false;
    }
  } catch {
    return false;
  }
  fire(el, 'input');
  fire(el, 'change');
  return true;
}

function restoreValue({ e, a, b }: UndoTextWrite): boolean {
  if (!e.isConnected || e.value !== a) return false;
  setNativeValue(e, b);
  return e.value === b;
}

function restoreSelect({ e, a, b }: UndoSelectWrite): boolean {
  if (!e.isConnected || !sameStrings(selectedValues(e), a)) return false;
  const options = Array.from(e.options);
  if (b.some((value) => !options.some((option) => option.value === value))) return false;
  setNativeSelect(e, b);
  return sameStrings(selectedValues(e), b);
}

function restoreCheckable({ m, b, a }: UndoCheckableWrite): boolean {
  if (!m.every((member) => member.isConnected)) return false;
  const current = m.map((member) => member.checked);
  if (!sameBooleans(current, a)) return false;
  for (let i = 0; i < m.length; i++) {
    if (m[i]!.checked !== b[i] && !setNativeChecked(m[i]!, b[i]!)) return false;
  }
  for (let i = 0; i < m.length; i++) {
    if (m[i]!.checked !== current[i]) {
      fire(m[i]!, 'input');
      fire(m[i]!, 'change');
    }
  }
  return sameBooleans(m.map((member) => member.checked), b);
}

function restoreFile({ e, a, b }: UndoFileWrite): boolean {
  if (!e.isConnected || fileKey(Array.from(e.files ?? [])) !== a) return false;
  return setNativeFiles(e, b) && fileKey(Array.from(e.files ?? [])) === fileKey(b);
}

function restoreDateParts({ p }: UndoDatePartsWrite): boolean {
  if (!p.every((part) => part.e.isConnected && part.e.value === part.a)) return false;
  for (const part of p) {
    if (part.e instanceof HTMLSelectElement) setSelectValue(part.e, part.b);
    else setNativeValue(part.e, part.b);
  }
  return p.every((part) => part.e.value === part.b);
}

function writeChanged(write: UndoWrite): boolean {
  switch (write.k) {
    case 'value': return write.b !== write.a;
    case 'select': return !sameStrings(write.b, write.a);
    case 'checkable': return !sameBooleans(write.b, write.a);
    case 'file': return fileKey(write.b) !== write.a;
    case 'dateParts': return write.p.some((part) => part.b !== part.a);
  }
}

function restoreWrite(write: UndoWrite): boolean {
  switch (write.k) {
    case 'value': return restoreValue(write);
    case 'select': return restoreSelect(write);
    case 'checkable': return restoreCheckable(write);
    case 'file': return restoreFile(write);
    case 'dateParts': return restoreDateParts(write);
  }
}

/**
 * Put back the controls this fill wrote. Only a control that is still connected and still
 * holds exactly what the fill put there is restored; anything the owner touched is skipped.
 * Native controls are put back through property setters and events, never clicks, which can
 * run a page handler that submits the form. Custom ARIA widgets are named in notUndone.
 */
export function restoreUndo(undo: FillUndo): RestoreUndoResult {
  const outcomes = undo.writes.map(() => false);
  for (let i = 0; i < undo.writes.length; i++) {
    const write = undo.writes[i]!;
    if (write.k !== 'checkable') outcomes[i] = restoreWrite(write);
  }
  // Checkables last, so a framework re-render from text or select events cannot put them back.
  for (let i = 0; i < undo.writes.length; i++) {
    const write = undo.writes[i]!;
    if (write.k === 'checkable') outcomes[i] = restoreWrite(write);
  }
  let restored = 0;
  const skipped: string[] = [];
  for (let i = 0; i < undo.writes.length; i++) {
    if (outcomes[i]) restored++;
    else skipped.push(undo.writes[i]!.l);
  }
  return { restored, skipped, notUndone: [...undo.notUndone] };
}

const FILLED_STYLE = '2px solid #2F9461';
const ATTENTION_STYLE = '2px solid #D99A1E';

function mark(t: Target, outline: string) {
  const el = t.el;
  // A radio group has no single box to outline, so outline its group instead.
  const group = t.kind === 'radio' || t.kind === 'checkgroup';
  const box = (group && (el.closest('fieldset, [role="radiogroup"], [role="group"]') as HTMLElement | null)) || el;
  box.style.setProperty('outline', outline, 'important');
  box.style.setProperty('outline-offset', '2px', 'important');
  box.addEventListener('input', clearMark);
  box.addEventListener('change', clearMark);
}

function clearMark(event: Event) {
  const box = event.currentTarget;
  if (!(box instanceof HTMLElement)) return;
  box.style.removeProperty('outline');
  box.style.removeProperty('outline-offset');
  box.removeEventListener('input', clearMark);
  box.removeEventListener('change', clearMark);
}

export const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The lists a combobox points at, or the whole document when it names none. */
export function optionLists(el: HTMLElement): ParentNode[] {
  const doc = el.ownerDocument;
  const ids = `${el.getAttribute('aria-controls') ?? ''} ${el.getAttribute('aria-owns') ?? ''}`.trim();
  const lists = ids
    .split(/\s+/)
    .map((i) => (i ? doc.getElementById(i) : null))
    .filter((n): n is HTMLElement => !!n);
  return lists.length ? lists : [doc];
}

/**
 * Options of the popup this combobox opened. Pages keep other option lists around (a
 * phone field's hidden country picker, for one), so prefer the listbox the combobox
 * points at and otherwise take only options that are on screen.
 */
function openOptions(el: HTMLElement, visible: (el: Element) => boolean): HTMLElement[] {
  return optionLists(el)
    .flatMap((root) => Array.from(root.querySelectorAll<HTMLElement>('[role="option"]')))
    .filter((o) => !o.closest('[data-jobfill-ui], [aria-disabled="true"]') && visible(o));
}

async function waitForOptions(el: HTMLElement, visible: (el: Element) => boolean, timeoutMs: number): Promise<HTMLElement[]> {
  const deadline = Date.now() + timeoutMs;
  do {
    const options = openOptions(el, visible);
    if (options.length) return options;
    await wait(80);
  } while (Date.now() < deadline);
  return [];
}

async function fillCombobox(t: Target, r: Resolved, timeoutMs: number, visible: (el: Element) => boolean): Promise<boolean> {
  const el = t.el;
  el.focus();
  clickChoice(el);
  if (el instanceof HTMLInputElement) {
    // Typing filters long lists (countries, schools) down to a handful of options.
    setTypedValue(el, r.value);
  }
  let options = await waitForOptions(el, visible, timeoutMs);
  if (!options.length) {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    options = await waitForOptions(el, visible, timeoutMs / 2);
  }
  const index = chooseOption(options.map((o) => o.textContent ?? ''), r.value, r.matcher);
  if (index < 0) {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (el instanceof HTMLInputElement) setTypedValue(el, '');
    return false;
  }
  const option = options[index]!;
  option.scrollIntoView?.({ block: 'nearest' });
  clickChoice(option);
  await wait(60);
  return true;
}

export function clickChoice(el: HTMLElement) {
  fire(el, 'mousedown');
  fire(el, 'mouseup');
  fire(el, 'click');
}

export function setTypedValue(el: HTMLInputElement, value: string) {
  valueSetter(el)?.call(el, value);
  fire(el, 'input');
}

function dataUrlToFile(dataUrl: string, name: string, type: string): File {
  const [, b64] = dataUrl.split(',');
  const bytes = Uint8Array.from(atob(b64 ?? ''), (c) => c.charCodeAt(0));
  return new File([bytes], name, { type });
}

/** An upload field's document match, and whether the field itself named the document. */
export interface UploadGuess {
  document: 'resume' | 'coverLetter';
  /** The label or hints named this document, rather than the single-file fallback */
  explicit: boolean;
}

/**
 * Which saved document an upload field wants. A page with exactly one file input and no
 * document wording is a guess, so callers must ask before attaching.
 */
export function uploadFor(t: Target, all: Target[]): UploadGuess | null {
  const text = norm(`${t.question} ${t.hints}`);
  const resume = /resume|\bcv\b|lebenslauf|curriculum/.test(text);
  if (/cover|anschreiben|motivationsschreiben|motivation letter|begleitschreiben/.test(text) && !resume) {
    return { document: 'coverLetter', explicit: true };
  }
  if (resume) return { document: 'resume', explicit: true };
  if (/letter|transcript|zeugnis|certificate|zertifikat|photo|picture|avatar|foto|\bbild\b|portfolio|sonstige|weitere|other|additional|anlage/.test(text)) {
    return null;
  }
  return all.filter((x) => x.kind === 'file').length === 1 ? { document: 'resume', explicit: false } : null;
}

/** Which saved document an upload field wants, if any. */
export function documentFor(t: Target, all: Target[]): 'resume' | 'coverLetter' | null {
  return uploadFor(t, all)?.document ?? null;
}

function fillSync(t: Target, r: Resolved, overwrite: boolean, flow: Flow | null, country: string): boolean {
  const { kind, el, group } = t;
  switch (kind) {
    case 'text': {
      const input = el as HTMLInputElement;
      if (input.type === 'number' && !/^-?\d+(\.\d+)?$/.test(r.value)) {
        const digits = r.value.match(/\d+/)?.[0];
        if (!digits) return false;
        setNativeValue(input, digits);
        return true;
      }
      if (input.type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(r.value)) return false;
      if (flow || !isTypeable(input)) setNativeValue(input, r.value);
      else typeText(input, r.value);
      return !flow || !!input.value.trim();
    }
    case 'dateParts':
      return flow?.fillDate(t, r, overwrite) ?? false;
    case 'select': {
      const select = el as HTMLSelectElement;
      const options = Array.from(select.options);
      const labels = options.map((o) => flow && o.disabled ? '' : o.text);
      const index = flow ? flow.option(t, r, country, labels) : chooseOption(labels, r.value, r.matcher);
      if (index < 0) return false;
      setSelectValue(select, options[index]!.value);
      return true;
    }
    case 'radio':
    case 'checkgroup': {
      const index = chooseOption(group.map(optionText), r.value, r.matcher);
      if (index < 0) return false;
      const choice = group[index]!;
      if (!choice.checked) choice.click();
      return true;
    }
    default:
      return false;
  }
}

function labelOf({ question, kind }: Target): string {
  return cleanLabel(question) || (kind === 'file' ? 'File upload' : 'Unlabelled field');
}

/** Plain-language reason a field was left empty, never an error code. */
function failReason({ kind }: Target): string {
  if (kind === 'file') return 'The browser wouldn’t attach the file.';
  if (kind === 'select' || kind === 'combobox' || kind === 'prompt') return 'No matching option on the page.';
  if (kind === 'radio' || kind === 'checkgroup') return 'No matching choice on the page.';
  if (kind === 'dateParts') return 'The page’s date fields didn’t take the date.';
  return 'The page didn’t accept the value.';
}

/**
 * Fill every field we have an answer for. Never submits. Fields already holding a
 * value are left alone unless `data.overwrite` is set, so a second run is harmless.
 * The report lists labels and sources for the panel's transient "Last fill" summary;
 * it never carries the values themselves.
 */
export function fillPage(doc: Document, data: FillData, opts: EngineOptions = {}): Promise<FillReport> {
  return fillPageWithUndo(doc, data, opts).then(({ report }) => report);
}

/** As fillPage, plus the write-time records Undo uses. */
export async function fillPageWithUndo(doc: Document, data: FillData, opts: EngineOptions = {}): Promise<{ report: FillReport; undo: FillUndo }> {
  let page = analyse(doc, opts);
  const flow = flowFor(doc);
  const visible = opts.isVisible ?? defaultIsVisible;
  const active = (t: Target) => !flow || flow.usable(t.el, visible);
  // Location fields search a places API as you type, so give options time to arrive.
  const timeoutMs = opts.optionTimeoutMs ?? 2500;
  let filled = 0;
  const done = new Set<HTMLElement>();
  const failed = new Set<HTMLElement>();
  const comboboxes: [Target, Resolved][] = [];
  const results: { target: Target; field: FillFieldResult }[] = [];
  const noted = new Set<HTMLElement>();
  // One record per control, so a second write keeps the value the page had before the first.
  const writes = new Map<string, UndoWrite>();
  const writeIds = new WeakMap<Element, number>();
  let nextWriteId = 0;
  const writeKey = (kind: UndoWrite['k'], el: Element) => {
    let id = writeIds.get(el);
    if (id === undefined) {
      id = nextWriteId++;
      writeIds.set(el, id);
    }
    return `${kind}:${id}`;
  };
  const remember = (key: string, write: UndoWrite, after: unknown) => {
    const earlier = writes.get(key);
    if (earlier) (earlier as UndoWrite & { a: unknown }).a = after;
    else writes.set(key, write);
  };
  const notUndone = new Set<string>();

  function note(t: Target, outcome: FillOutcome, source: FillSource, reason?: string) {
    if (!active(t) || noted.has(t.el)) return;
    noted.add(t.el);
    results.push({ target: t, field: { label: labelOf(t), source, outcome, ...(reason ? { reason } : {}) } });
  }

  /** The value's origin, for fields a flow filled without going through resolve(). */
  function sourceOf(t: Target, r?: Resolved): FillSource {
    if (r?.source) return r.source;
    const key = page.keyOf.get(t) ?? profileKeyFor(t);
    if (key) return { kind: 'profile', key };
    const answer = answerFor(t, data.answers);
    return answer?.learnedFrom ? { kind: 'answer', learnedFrom: answer.learnedFrom } : { kind: 'answer' };
  }

  function record(t: Target, ok: boolean, source?: FillSource) {
    if (!active(t)) return;
    if (!ok) {
      failed.add(t.el);
      note(t, 'failed', source ?? sourceOf(t), failReason(t));
      return;
    }
    filled++;
    done.add(t.el);
    note(t, 'filled', source ?? sourceOf(t));
    mark(t, FILLED_STYLE);
  }

  /**
   * Call just before writing a control, then call the result with whether the write worked.
   * Write-time records keep the state before the first write and after the last change, by
   * element identity, so Undo never touches fields the fill did not write.
   */
  function beforeWrite(t: Target): (ok: boolean) => void {
    const { kind, el, group } = t;
    const label = labelOf(t);
    if (kind === 'text') {
      const input = el as HTMLInputElement | HTMLTextAreaElement;
      const before = input.value;
      return () => {
        const after = input.value;
        // A rejected write can still have changed the box, so the value decides, not `ok`. A write that
        // changed nothing must not claim a value someone else put there since the last one.
        if (after === before) return;
        remember(writeKey('value', input), { k: 'value', e: input, l: label, b: before, a: after }, after);
      };
    }
    if (kind === 'select') {
      const select = el as HTMLSelectElement;
      const before = selectedValues(select);
      return () => {
        const after = selectedValues(select);
        if (sameStrings(after, before)) return;
        remember(writeKey('select', select), { k: 'select', e: select, l: label, b: before, a: after }, after);
      };
    }
    if (kind === 'radio' || kind === 'checkgroup') {
      const members = [...group];
      const before = members.map((member) => member.checked);
      return () => {
        const after = members.map((member) => member.checked);
        if (sameBooleans(after, before)) return;
        remember(writeKey('checkable', el), { k: 'checkable', e: el, l: label, m: members, b: before, a: after }, after);
      };
    }
    if (kind === 'file') {
      const input = el as HTMLInputElement;
      const before = Array.from(input.files ?? []);
      const beforeKey = fileKey(before);
      return () => {
        const after = fileKey(Array.from(input.files ?? []));
        if (after === beforeKey) return;
        remember(writeKey('file', input), { k: 'file', e: input, l: label, b: before, a: after }, after);
      };
    }
    if (kind === 'dateParts') {
      const parts = Array.from(el.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select'))
        .map((input) => ({ e: input, b: input.value }));
      return () => {
        const changed = parts
          .map((part) => ({ e: part.e, b: part.b, a: part.e.value }))
          .filter((part) => part.a !== part.b);
        if (!changed.length) return;
        const key = writeKey('dateParts', el);
        const earlier = writes.get(key) as UndoDatePartsWrite | undefined;
        if (earlier) {
          for (const part of changed) {
            const prior = earlier.p.find((item) => item.e === part.e);
            if (prior) prior.a = part.a;
            else earlier.p.push(part);
          }
          earlier.p = earlier.p.filter((part) => part.a !== part.b);
        } else {
          writes.set(key, { k: 'dateParts', e: el, l: label, p: changed });
        }
      };
    }
    const before = currentValue(t);
    // A widget the page re-rendered reads as unchanged, so a successful write is always named.
    return (ok) => { if (ok || currentValue(t) !== before) notUndone.add(label); };
  }

  const savedCountry = profileValue(data.profile, 'country');
  function fillNative(t: Target, r: Resolved): boolean {
    const written = beforeWrite(t);
    const ok = fillSync(t, r, data.overwrite, flow, savedCountry);
    written(ok);
    return ok;
  }
  async function fillChoice(t: Target, r: Resolved): Promise<boolean> {
    if (t.kind === 'select') return fillNative(t, r);
    const written = beforeWrite(t);
    const ok = await (flow
      ? flow.choose(t, r, savedCountry, timeoutMs, visible)
      : fillCombobox(t, r, timeoutMs, visible));
    written(ok);
    return ok;
  }

  const prep = flow && await flow.prepare(page, { analyse: () => analyse(doc, opts), record, choose: fillChoice }, data);
  if (prep) page = prep.page;
  const flowNote = prep?.note;

  const { targets, keyOf, german } = page;
  for (const t of targets) {
    if (!active(t) || prep?.skip(t)) continue;

    if (t.kind === 'file') {
      const guess = uploadFor(t, targets);
      if (!guess) continue;
      const file = guess.document === 'resume' ? data.resume : data.coverLetter;
      const source: FillSource = { kind: guess.document };
      // Nothing saved for this kind of document, or its bytes weren't loaded: the panel lists it as missing.
      if (!file || !('dataUrl' in file) || typeof file.dataUrl !== 'string') continue;
      if (currentValue(t) && !data.overwrite) {
        done.add(t.el);
        note(t, 'leftAlone', source, 'A file is already attached.');
        continue;
      }
      // A label that names the document fills directly; the single-file fallback asks first.
      if (!guess.explicit) {
        const attach = opts.confirmUpload ? await opts.confirmUpload({
          label: labelOf(t),
          document: guess.document,
          fileName: file.name,
          el: t.el as HTMLInputElement,
        }) : false;
        if (!attach) {
          note(t, 'awaitingConfirmation', source, 'Needs your confirmation before izipply attaches this file.');
          continue;
        }
      }
      const written = beforeWrite(t);
      try {
        const dt = new DataTransfer();
        dt.items.add(dataUrlToFile(file.dataUrl, file.name, file.type));
        (t.el as HTMLInputElement).files = dt.files;
        fire(t.el, 'input');
        fire(t.el, 'change');
        written(true);
        record(t, true, source);
      } catch {
        // DataTransfer is missing in some older engines; leave the upload to the user.
        written(false);
        record(t, false, source);
      }
      continue;
    }

    const r = resolve(t, data, keyOf.get(t) ?? null, german);
    if (!r) continue;
    const source = r.source ?? sourceOf(t, r);
    if (!data.overwrite && currentValue(t)) {
      done.add(t.el);
      note(t, 'leftAlone', source, 'Already filled on the page.');
      continue;
    }
    if (t.kind === 'combobox' || t.kind === 'prompt') {
      comboboxes.push([t, r]);
      continue;
    }
    if (prep && !prep.adjust(t, r)) {
      note(t, 'failed', source, failReason(t));
      continue;
    }
    record(t, fillNative(t, r), source);
  }

  // Custom dropdowns open one shared popup, so they have to go one at a time.
  for (const [t, r] of comboboxes) {
    if (active(t)) record(t, await fillChoice(t, r), r.source);
  }

  let needsYou = 0;
  for (const t of targets) {
    if (!active(t) || done.has(t.el) || t.kind === 'file' || !t.required || (!failed.has(t.el) && currentValue(t))) continue;
    needsYou++;
    mark(t, ATTENTION_STYLE);
  }
  results.sort((a, b) => byPagePosition(a.target, b.target));
  const undo: FillUndo = {
    writes: [...writes.values()].filter(writeChanged),
    notUndone: [...notUndone],
  };
  return { report: { filled, needsYou, ...(flowNote ? { note: flowNote } : {}), fields: results.map((r) => r.field) }, undo };
}

export type RowStatus = 'missing' | 'unknown' | 'ready' | 'confirm' | 'onPage';

/** One form field as the side panel shows it: what it is, and whether izipply can answer it. */
export interface FieldRow {
  target: Target;
  question: string;
  /** Profile key the field maps to, or null for questions the profile doesn't cover */
  key: string | null;
  /** Workday history row fields: their values come from the local history, edited on the Profile page. */
  history?: 'experience' | 'education';
  /** Saved answer used for a question the profile doesn't cover */
  answer?: SavedAnswer;
  /** Upload fields: which saved document belongs there */
  document?: 'resume' | 'coverLetter' | null;
  /** What izipply would put in (raw profile value, answer text, or file name) */
  value: string;
  /** What the page field holds right now */
  pageValue: string;
  status: RowStatus;
  /** Options a dropdown or radio group on the page offers */
  choices: string[];
}

function choicesOf(t: Target): string[] {
  if (t.kind === 'select') {
    return Array.from((t.el as HTMLSelectElement).options)
      .map((o) => o.text.trim())
      .filter((text) => !isPlaceholderOption(text));
  }
  if (t.kind === 'radio' || t.kind === 'checkgroup') return t.group.map(optionText);
  return [];
}

/** Country-code pickers that sit beside phone fields. */
const DIAL_CODE = /vorwahl|country code|dial code|calling code|laendercode/;

const byPagePosition =(a: Target, b: Target) =>
  a.el === b.el ? 0 : a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;

/** Every field on the page, in page order, with what izipply knows about it. */
export function describePage(doc: Document, data: FillData, opts: EngineOptions = {}): FieldRow[] {
  const { targets, keyOf, german } = analyse(doc, opts);
  const rows: FieldRow[] = [];
  for (const t of [...targets].sort(byPagePosition)) {
    const key = keyOf.get(t) ?? null;
    const question = cleanLabel(t.question);
    const pageValue = currentValue(t);
    const history = site?.history?.(t) ?? null;
    if (history) {
      const resolved = resolve(t, data, key, german);
      const value = resolved?.value ?? '';
      const status: RowStatus = pageValue ? 'onPage' : value ? 'ready' : 'missing';
      rows.push({ target: t, question: question || 'Field', key: null, history, value, pageValue, status, choices: choicesOf(t) });
      continue;
    }
    if (t.kind === 'file') {
      const guess = uploadFor(t, targets);
      const file = guess ? (guess.document === 'resume' ? data.resume : data.coverLetter) : undefined;
      const status: RowStatus = pageValue
        ? 'onPage'
        : !guess
          ? 'unknown'
          : !file
            ? 'missing'
            : guess.explicit
              ? 'ready'
              : 'confirm';
      rows.push({ target: t, question: question || 'File upload', key: null, document: guess?.document ?? null, value: file?.name ?? '', pageValue, status, choices: [] });
      continue;
    }
    // Unlabelled widgets (a phone field's country-code picker) are noise in a list of questions.
    if (!key && (norm(question).length < 3 || DIAL_CODE.test(norm(question)))) continue;
    if (site?.hidesRow(t.el)) continue;
    const answer = key ? undefined : answerFor(t, data.answers);
    const value = key ? profileValue(data.profile, key) : (answer?.answer ?? '');
    const status: RowStatus = pageValue ? 'onPage' : value ? 'ready' : key ? 'missing' : 'unknown';
    rows.push({ target: t, question, key, answer, value, pageValue, status, choices: choicesOf(t) });
  }
  return rows;
}

/** Form controls worth considering, counted without any visibility or layout queries. */
function eligibleControlCount(doc: Document): number {
  let count = 0;
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>(CONTROLS))) {
    if ((el as HTMLInputElement).disabled || el.getAttribute('aria-disabled') === 'true') continue;
    if (el.closest('[data-jobfill-ui]')) continue;
    if (el instanceof HTMLInputElement) {
      if (SKIP_TYPES.has(el.type.toLowerCase()) || el.readOnly) continue;
    } else if (el instanceof HTMLTextAreaElement && el.readOnly) continue;
    count++;
  }
  return count;
}

/** Fields that look like a job application rather than a login or search box. */
export function looksLikeApplication(doc: Document, opts: EngineOptions = {}): boolean {
  const flow = flowFor(doc);
  // Most pages and frames have no application form; avoid collectTargets' layout queries for them.
  if (!flow && eligibleControlCount(doc) < 3) return false;
  const { targets, keyOf } = analyse(doc, opts);
  if (flow) return flow.looksLikeApplication(targets);
  if (targets.length < 3) return false;
  const keys = new Set(keyOf.values());
  const hasFile = targets.some((t) => t.kind === 'file');
  return (keys.has('email') || keys.has('firstName') || keys.has('fullName')) && (hasFile || targets.length >= 5);
}

/**
 * Questions the applicant answered that the profile doesn't cover, so they can be
 * offered next time. Called when the application is submitted.
 */
export function captureAnswers(doc: Document, opts: EngineOptions = {}): { question: string; answer: string }[] {
  const out: { question: string; answer: string }[] = [];
  const seen = new Set<string>();
  const { targets, keyOf } = analyse(doc, opts);
  for (const t of targets) {
    if (t.kind === 'file' || t.kind === 'consent' || keyOf.get(t)) continue;
    const question = cleanLabel(t.question);
    const answer = currentValue(t);
    const key = norm(question);
    if (key.length < 4 || !answer || answer.length > 5000 || seen.has(key)) continue;
    if (SENSITIVE.test(key) || SENSITIVE.test(t.hints)) continue;
    seen.add(key);
    out.push({ question, answer });
  }
  return out;
}
