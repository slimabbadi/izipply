import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement, useState } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import fc from 'fast-check';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureAnswers, collectTargets, describePage, documentFor, fillPage, fillPageWithUndo, looksLikeApplication, restoreUndo, useFlow } from '../src/lib/fill';
import type { Flow } from '../src/lib/fill';
import { classify, COUNTED_PROFILE_FIELDS, displayValue, enumMatcher, OPTIONAL_PROFILE_KEYS, PROFILE_FIELDS, profileCompleteness, SENSITIVE_PROFILE_KEYS } from '../src/lib/fields';
import { summariseFill } from '../src/content/fill-summary';
import { confirmUpload } from '../src/content/upload-confirm';
import type { FillData } from '../src/lib/types';
import { workdayFlow } from '../src/lib/workday-flow';
import { workdayFixture } from './workday-fixture';

const opts = { isVisible: () => true, optionTimeoutMs: 50 };

const resume = { name: 'cv.pdf', type: 'application/pdf', size: 8, dataUrl: 'data:application/pdf;base64,JVBERi0xLjQK' };

/**
 * jsdom has no DataTransfer and won't accept a plain array for input.files. Give the
 * engine a working stand-in so upload attachment is testable here.
 */
class TestDataTransfer {
  files: File[] = [];
  items = { add: (file: File) => { this.files = [...this.files, file]; } };
}
const filesDescriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files')!;

beforeAll(() => {
  vi.stubGlobal('DataTransfer', TestDataTransfer);
  Object.defineProperty(HTMLInputElement.prototype, 'files', {
    configurable: true,
    get(this: HTMLInputElement & { attachedFiles?: File[] }) {
      return this.attachedFiles ?? filesDescriptor.get!.call(this);
    },
    set(this: HTMLInputElement & { attachedFiles?: File[] }, value: File[]) {
      this.attachedFiles = value;
    },
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(HTMLInputElement.prototype, 'files', filesDescriptor);
});

function load(name: string) {
  document.body.innerHTML = readFileSync(join(__dirname, 'fixtures', name), 'utf8');
}

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const selectedText = (sel: string) => $<HTMLSelectElement>(sel).selectedOptions[0]?.text;

const data: FillData = {
  profile: {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    phone: '+44 20 7946 0000',
    location: 'London, United Kingdom',
    linkedin: 'https://linkedin.com/in/ada',
    github: 'https://github.com/ada',
    portfolio: 'https://ada.dev',
    currentCompany: 'Analytical Engines Ltd',
    currentTitle: 'Principal Engineer',
    salary: '75000',
    noticePeriod: '3 months',
    workAuthorized: 'yes',
    needsSponsorship: 'no',
    willingToRelocate: 'yes',
    gender: 'female',
    veteran: 'no',
    disability: 'decline',
  },
  answers: [
    { id: '1', question: 'How did you hear about this job?', answer: 'LinkedIn', updatedAt: 0 },
    { id: '2', question: 'How did you hear about this opportunity? (select all that apply)', answer: 'LinkedIn', updatedAt: 0 },
    { id: '3', question: 'How did you hear about us?', answer: 'LinkedIn', updatedAt: 0 },
  ],
  overwrite: false,
};

describe('Greenhouse-style form', () => {
  beforeEach(() => load('greenhouse.html'));

  it('is recognised as an application', () => {
    expect(looksLikeApplication(document, opts)).toBe(true);
  });

  it('fills profile fields, dropdowns and saved answers', async () => {
    const report = await fillPage(document, data, opts);

    expect($<HTMLInputElement>('#first_name').value).toBe('Ada');
    expect($<HTMLInputElement>('#last_name').value).toBe('Lovelace');
    expect($<HTMLInputElement>('#email').value).toBe('ada@example.com');
    expect($<HTMLInputElement>('#phone').value).toBe('+44 20 7946 0000');
    expect($<HTMLInputElement>('#q1').value).toBe('https://linkedin.com/in/ada');
    expect($<HTMLInputElement>('#q2').value).toBe('https://ada.dev');
    expect(selectedText('#q3')).toBe('Yes');
    expect(selectedText('#q4')).toBe('No');
    expect($<HTMLInputElement>('#q5').value).toBe('LinkedIn');
    expect(selectedText('#gender')).toBe('Female');
    expect(selectedText('#veteran')).toBe('I am not a protected veteran');
    expect(selectedText('#disability')).toBe('I do not want to answer');
    expect(report.filled).toBe(12);
  });

  it('leaves pre-filled values and open questions alone, and flags required blanks', async () => {
    const report = await fillPage(document, data, opts);
    expect($<HTMLInputElement>('#q7').value).toBe('PREFILLED');
    expect($<HTMLTextAreaElement>('#q6').value).toBe('');
    expect(report.needsYou).toBe(1);
  });

  it('does not fill a field the profile covers but left blank', async () => {
    await fillPage(document, { ...data, profile: { ...data.profile, phone: '' } }, opts);
    expect($<HTMLInputElement>('#phone').value).toBe('');
  });

  it('captures answers to questions the profile does not cover', async () => {
    await fillPage(document, data, opts);
    $<HTMLTextAreaElement>('#q6').value = 'Because payments are fun.';
    const captured = captureAnswers(document, opts);
    expect(captured).toContainEqual({
      question: expect.stringMatching(/^Why do you want to work at Stripe/),
      answer: 'Because payments are fun.',
    });
    expect(captured.some((c) => c.question.startsWith('First Name'))).toBe(false);
  });
});

describe('Lever-style form', () => {
  beforeEach(() => load('lever.html'));

  it('reads labels from sibling containers and fills radios', async () => {
    await fillPage(document, data, opts);
    expect($<HTMLInputElement>('input[name="name"]').value).toBe('Ada Lovelace');
    expect($<HTMLInputElement>('input[name="email"]').value).toBe('ada@example.com');
    expect($<HTMLInputElement>('input[name="org"]').value).toBe('Analytical Engines Ltd');
    expect($<HTMLInputElement>('input[name="urls[GitHub]"]').value).toBe('https://github.com/ada');
    expect($<HTMLInputElement>('input[name="cards[abc][field0]"][value="Yes"]').checked).toBe(true);
  });

  it('remembers a radio answer and reuses it on the next form', async () => {
    $<HTMLInputElement>('input[value="CET"]').click();
    const captured = captureAnswers(document, opts);
    expect(captured).toContainEqual({ question: 'Which time zone do you work in?', answer: 'CET' });

    load('lever.html');
    const answers = captured.map((c, i) => ({ id: String(i), ...c, updatedAt: 0 }));
    await fillPage(document, { ...data, answers }, opts);
    expect($<HTMLInputElement>('input[value="CET"]').checked).toBe(true);
  });
});

describe('same-named radio groups in different forms', () => {
  const answers = [
    { id: '1', question: 'Which office do you prefer?', answer: 'Beta', updatedAt: 0 },
    { id: '2', question: 'Which team do you prefer?', answer: 'Platform', updatedAt: 0 },
  ];

  it('fills each form’s group, and lists and captures them separately', async () => {
    load('two-forms.html');

    const rows = describePage(document, { profile: {}, answers, overwrite: false }, opts);
    expect(rows.map((row) => ({ question: row.question, choices: row.choices }))).toEqual([
      { question: 'Which office do you prefer?', choices: ['Alpha', 'Beta'] },
      { question: 'Which team do you prefer?', choices: ['Platform', 'Mobile'] },
    ]);

    await fillPage(document, { profile: {}, answers, overwrite: true }, opts);
    expect($<HTMLInputElement>('#office-form input[value="beta"]').checked).toBe(true);
    expect($<HTMLInputElement>('#office-form input[value="alpha"]').checked).toBe(false);
    expect($<HTMLInputElement>('#team-form input[value="platform"]').checked).toBe(true);
    expect($<HTMLInputElement>('#team-form input[value="mobile"]').checked).toBe(false);

    expect(captureAnswers(document, opts)).toEqual(expect.arrayContaining([
      { question: 'Which office do you prefer?', answer: 'Beta' },
      { question: 'Which team do you prefer?', answer: 'Platform' },
    ]));
  });

  it('groups form="" and radios outside a form with no form owner', () => {
    document.body.innerHTML = `
      <form id="one">
        <label><input type="radio" name="q" value="inside" form="one"> Inside</label>
        <label><input type="radio" name="q" value="inside-out" form=""> Inside out</label>
      </form>
      <label><input type="radio" name="q" value="outside"> Outside</label>`;

    expect(collectTargets(document, opts).map((target) => target.group.map((radio) => radio.value))).toEqual([
      ['inside'],
      ['inside-out', 'outside'],
    ]);
  });

  it('keeps forms apart when a flow scans a shadow root', async () => {
    document.body.innerHTML = '';
    const host = document.createElement('div');
    document.body.append(host);
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <div id="root">
        <form id="office-form">
          <fieldset><legend>Which office do you prefer?</legend>
            <label><input type="radio" name="q" value="alpha"> Alpha</label>
            <label><input type="radio" name="q" value="beta"> Beta</label>
          </fieldset>
        </form>
        <form id="team-form">
          <fieldset><legend>Which team do you prefer?</legend>
            <label><input type="radio" name="q" value="platform"> Platform</label>
            <label><input type="radio" name="q" value="mobile"> Mobile</label>
          </fieldset>
        </form>
      </div>`;
    const flow = {
      root: () => shadow.querySelector<HTMLElement>('#root'),
      blocked: () => false,
      usable: () => true,
      skip: () => false,
      field: () => null,
      required: () => false,
      control: () => undefined,
      key: () => undefined,
      answer: () => undefined,
      value: () => '',
      option: () => -1,
      fillDate: () => false,
      choose: async () => false,
      prepare: async (page) => ({ page, skip: () => false, adjust: () => true }),
      hidesRow: () => false,
      looksLikeApplication: () => true,
    } satisfies Flow;
    useFlow(flow);
    try {
      await fillPage(document, { profile: {}, answers, overwrite: true }, opts);
      expect(shadow.querySelector<HTMLInputElement>('#office-form input[value="beta"]')!.checked).toBe(true);
      expect(shadow.querySelector<HTMLInputElement>('#team-form input[value="platform"]')!.checked).toBe(true);
    } finally {
      useFlow(null);
    }
  });
});

describe('Ashby-style form', () => {
  beforeEach(() => load('ashby.html'));

  it('is recognised as an application', () => {
    expect(looksLikeApplication(document, opts)).toBe(true);
  });

  it('fills profile fields, location, radios and a saved checkbox answer', async () => {
    const report = await fillPage(document, data, opts);

    expect($<HTMLInputElement>('#full-name').value).toBe('Ada Lovelace');
    expect($<HTMLInputElement>('#preferred-name').value).toBe('Ada');
    expect($<HTMLInputElement>('#email').value).toBe('ada@example.com');
    expect($<HTMLInputElement>('#phone').value).toBe('+44 20 7946 0000');
    expect($<HTMLInputElement>('#linkedin').value).toBe('https://linkedin.com/in/ada');
    expect($<HTMLInputElement>('#company').value).toBe('Analytical Engines Ltd');
    expect($<HTMLInputElement>('#job-title').value).toBe('Principal Engineer');
    expect($<HTMLInputElement>('#salary').value).toBe('75000');
    expect($<HTMLInputElement>('#location').value).toBe('London, United Kingdom');
    expect($<HTMLInputElement>('input[name="work-authorization"][value="yes"]').checked).toBe(true);
    expect($<HTMLInputElement>('input[name="hear-about"][value="linkedin"]').checked).toBe(true);
    expect(report.filled).toBe(11);
  });

  it('detects the resume upload field and flags the required open question', async () => {
    const targets = collectTargets(document, opts);
    const resume = targets.find((t) => t.el.id === 'resume')!;
    expect(documentFor(resume, targets)).toBe('resume');

    const report = await fillPage(document, data, opts);
    expect($<HTMLTextAreaElement>('#open-question').value).toBe('');
    expect(report.needsYou).toBe(1);
  });
});

describe('fill report', () => {
  it('lists each changed field with its label and source, in page order', async () => {
    load('greenhouse.html');
    const report = await fillPage(document, data, opts);
    const fields = report.fields ?? [];

    expect(fields.filter((field) => field.outcome === 'filled')).toHaveLength(report.filled);
    expect(fields).toContainEqual({
      label: 'First Name',
      outcome: 'filled',
      source: { kind: 'profile', key: 'firstName' },
    });
    expect(fields).toContainEqual({
      label: 'How did you hear about this job?',
      outcome: 'filled',
      source: { kind: 'answer' },
    });
    expect(fields[0]?.label).toBe('First Name');
    // No field values, page text or option lists in the result.
    expect(fields.every((field) => !('value' in field) && !('pageValue' in field))).toBe(true);
  });

  it('names the company a saved answer was learned from', async () => {
    load('greenhouse.html');
    const answers = [{ id: '1', question: 'How did you hear about this job?', answer: 'LinkedIn', learnedFrom: 'Acme GmbH', updatedAt: 0 }];
    const report = await fillPage(document, { ...data, answers }, opts);
    expect(report.fields?.find((field) => field.label === 'How did you hear about this job?')?.source)
      .toEqual({ kind: 'answer', learnedFrom: 'Acme GmbH' });
  });

  it('reports a pre-filled field as left alone rather than filled', async () => {
    load('greenhouse.html');
    $<HTMLInputElement>('#first_name').value = 'Grace';
    const report = await fillPage(document, data, opts);
    const fields = report.fields ?? [];

    expect($<HTMLInputElement>('#first_name').value).toBe('Grace');
    expect(fields.find((field) => field.label === 'First Name')).toEqual({
      label: 'First Name',
      outcome: 'leftAlone',
      reason: 'Already filled on the page.',
      source: { kind: 'profile', key: 'firstName' },
    });
    expect(fields.filter((field) => field.outcome === 'filled')).toHaveLength(report.filled);
  });

  it('reports a failed combobox with a plain-language reason', async () => {
    document.body.innerHTML = `
      <form>
        <label for="team">Which team do you prefer?</label>
        <input id="team" role="combobox" aria-controls="teams">
        <ul id="teams" role="listbox"></ul>
      </form>`;
    const answers = [{ id: '1', question: 'Which team do you prefer?', answer: 'Platform', updatedAt: 0 }];
    const report = await fillPage(document, { ...data, profile: {}, answers }, opts);
    const field = report.fields?.find((entry) => entry.label === 'Which team do you prefer?');

    expect(field).toMatchObject({ outcome: 'failed', source: { kind: 'answer' } });
    expect(field?.reason).toMatch(/matching option/);
    expect(report.filled).toBe(0);
  });
});

describe('upload confirmation', () => {
  const fileData: FillData = { ...data, profile: { email: 'ada@example.com' }, resume };
  afterEach(() => document.documentElement.removeAttribute('lang'));

  function ambiguousForm(label: string) {
    document.body.innerHTML = `
      <form>
        <label for="email">Email</label><input id="email" type="email">
        <div>${label ? `<label for="attachment">${label}</label>` : ''}<input id="attachment" type="file"></div>
      </form>`;
    return $<HTMLInputElement>('#attachment');
  }

  const upload = (report: Awaited<ReturnType<typeof fillPage>>) =>
    report.fields?.find((field) => field.source.kind === 'resume' || field.source.kind === 'coverLetter');

  it('leaves a single unlabelled upload empty and reports it as awaiting confirmation', async () => {
    const input = ambiguousForm('');
    const report = await fillPage(document, fileData, opts);

    expect(upload(report)).toMatchObject({ label: 'File upload', outcome: 'awaitingConfirmation', source: { kind: 'resume' } });
    expect(input.files).toHaveLength(0);
    // The upload does not count as filled; only the email was.
    expect(report.filled).toBe(1);
    expect(report.fields?.filter((field) => field.outcome === 'filled')).toHaveLength(report.filled);
  });

  it('asks for a generic "Upload document" field too, naming the file and document', async () => {
    const input = ambiguousForm('Upload document');
    const confirm = vi.fn(() => true);
    const report = await fillPage(document, fileData, { ...opts, confirmUpload: confirm });

    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({
      document: 'resume',
      fileName: 'cv.pdf',
      label: 'Upload document',
      el: input,
    }));
    expect(upload(report)).toMatchObject({ outcome: 'filled', source: { kind: 'resume' } });
    expect(input.files?.[0]?.name).toBe('cv.pdf');
    expect(report.filled).toBe(2);
  });

  it('leaves the upload empty when confirmed as Skip', async () => {
    const input = ambiguousForm('');
    const report = await fillPage(document, fileData, { ...opts, confirmUpload: () => false });

    expect(upload(report)?.outcome).toBe('awaitingConfirmation');
    expect(input.files).toHaveLength(0);
  });

  it('fills a labelled résumé input directly, without asking', async () => {
    load('greenhouse.html');
    const confirm = vi.fn(() => true);
    const report = await fillPage(document, { ...data, resume }, { ...opts, confirmUpload: confirm });

    expect(confirm).not.toHaveBeenCalled();
    expect($<HTMLInputElement>('#resume').files?.[0]?.name).toBe('cv.pdf');
    expect(report.fields?.find((field) => field.label === 'Resume/CV')).toMatchObject({ outcome: 'filled', source: { kind: 'resume' } });
  });

  it('fills a labelled cover letter input directly, and never a certificate field', async () => {
    load('german-form.html');
    document.documentElement.lang = 'de';
    const coverLetter = { name: 'anschreiben.pdf', type: 'application/pdf', size: 8, dataUrl: resume.dataUrl };
    const confirm = vi.fn(() => true);
    const report = await fillPage(document, { ...data, resume, coverLetter }, { ...opts, confirmUpload: confirm });

    expect(confirm).not.toHaveBeenCalled();
    expect($<HTMLInputElement>('#cv').files?.[0]?.name).toBe('cv.pdf');
    expect($<HTMLInputElement>('#cover').files?.[0]?.name).toBe('anschreiben.pdf');
    expect($<HTMLInputElement>('#zeugnisse').files).toHaveLength(0);
    expect(report.fields?.find((field) => field.label === 'Lebenslauf')?.source).toEqual({ kind: 'resume' });
    expect(report.fields?.find((field) => field.label === 'Anschreiben')?.source).toEqual({ kind: 'coverLetter' });
    expect(report.fields?.some((field) => field.label === 'Zeugnisse')).toBe(false);
  });

  it('marks the ambiguous upload as needing confirmation in the panel rows', () => {
    ambiguousForm('Upload document');
    const row = describePage(document, fileData, opts).find((entry) => entry.target.kind === 'file');
    expect(row).toMatchObject({ document: 'resume', status: 'confirm', value: 'cv.pdf' });
  });
});

describe('upload confirmation dialog', () => {
  function open(prompt: Parameters<typeof confirmUpload>[0], back: HTMLElement) {
    let shadow: ShadowRoot | null = null;
    const attach = Element.prototype.attachShadow;
    const spy = vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init: ShadowRootInit) {
      const root = attach.call(this, init);
      shadow = root;
      return root;
    });
    try {
      const answered = confirmUpload(prompt, back);
      return { answered, root: shadow as ShadowRoot | null };
    } finally {
      spy.mockRestore();
    }
  }

  it('names the file, takes focus, and Escape skips without attaching', async () => {
    const input = document.createElement('input');
    input.type = 'file';
    document.body.innerHTML = '';
    document.body.append(input);
    input.focus();

    const { answered, root } = open({ label: 'Upload document', document: 'resume', fileName: 'cv.pdf', el: input }, input);
    const dialog = root!.querySelector<HTMLElement>('.dialog')!;
    expect(dialog.textContent).toContain('Attach your résumé (cv.pdf) to this upload field?');
    expect(dialog.getAttribute('role')).toBe('alertdialog');
    expect(root!.activeElement).toBe(dialog);

    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await expect(answered).resolves.toBe(false);
    expect(document.activeElement).toBe(input);
    expect(input.files).toHaveLength(0);
  });

  it('answers Attach only when the button is used, and adds no other page action', async () => {
    const input = document.createElement('input');
    input.type = 'file';
    document.body.innerHTML = '';
    document.body.append(input);

    const { answered, root } = open({ label: 'File upload', document: 'coverLetter', fileName: 'letter.pdf', el: input }, input);
    expect(root!.querySelector<HTMLElement>('.dialog')!.textContent).toContain('Attach your cover letter (letter.pdf)');
    root!.querySelector<HTMLButtonElement>('.attach')!.click();
    await expect(answered).resolves.toBe(true);
    // Answering the question never attaches the file itself.
    expect(input.files).toHaveLength(0);
  });
});

describe('fill summary', () => {
  it('caps a long changed list and keeps the rest as a count', () => {
    const fields = Array.from({ length: 12 }, (_, i) => ({
      label: `Field ${i}`,
      outcome: 'filled' as const,
      source: { kind: 'profile' as const, key: 'email' },
    }));
    const summary = summariseFill({
      filled: 12,
      needsYou: 0,
      fields: [
        ...fields,
        { label: 'Upload', outcome: 'awaitingConfirmation', source: { kind: 'resume' }, reason: 'Needs confirmation.' },
        { label: 'Team', outcome: 'failed', source: { kind: 'answer' }, reason: 'No matching option on the page.' },
        { label: 'Phone', outcome: 'leftAlone', source: { kind: 'profile', key: 'phone' }, reason: 'Already filled on the page.' },
      ],
    }, 8);

    expect(summary.changed).toHaveLength(8);
    expect(summary.moreChanged).toBe(4);
    expect(summary.changed[0]).toEqual({ label: 'Field 0', source: 'Profile: Email' });
    expect(summary.awaiting[0]).toMatchObject({ label: 'Upload', source: 'Your résumé' });
    expect(summary.failed[0]?.reason).toBe('No matching option on the page.');
    expect(summary.leftAlone[0]).toMatchObject({ label: 'Phone', source: 'Profile: Phone (Telefon)' });
  });
});

describe('SmartRecruiters-style form', () => {
  beforeEach(() => load('smartrecruiters.html'));

  it('is recognised as an application', () => {
    expect(looksLikeApplication(document, opts)).toBe(true);
  });

  it('fills the standard candidate fields and saved answer', async () => {
    const report = await fillPage(document, data, opts);

    expect($<HTMLInputElement>('#first-name').value).toBe('Ada');
    expect($<HTMLInputElement>('#last-name').value).toBe('Lovelace');
    expect($<HTMLInputElement>('#email').value).toBe('ada@example.com');
    expect($<HTMLInputElement>('#phone').value).toBe('+44 20 7946 0000');
    expect($<HTMLInputElement>('#location').value).toBe('London, United Kingdom');
    expect($<HTMLInputElement>('#linkedin').value).toBe('https://linkedin.com/in/ada');
    expect($<HTMLInputElement>('#website').value).toBe('https://ada.dev');
    expect($<HTMLInputElement>('#salary').value).toBe('75000');
    expect($<HTMLInputElement>('#notice-period').value).toBe('3 months');
    expect($<HTMLInputElement>('input[name="work-authorization"][value="yes"]').checked).toBe(true);
    expect(selectedText('#hear-about')).toBe('LinkedIn');
    expect(report.filled).toBe(11);
  });

  it('distinguishes resume and cover letter uploads and flags the required open question', async () => {
    const targets = collectTargets(document, opts);
    expect(documentFor(targets.find((t) => t.el.id === 'resume')!, targets)).toBe('resume');
    expect(documentFor(targets.find((t) => t.el.id === 'cover-letter')!, targets)).toBe('coverLetter');

    const report = await fillPage(document, data, opts);
    expect($<HTMLTextAreaElement>('#open-question').value).toBe('');
    expect(report.needsYou).toBe(1);
  });
});

describe('Workday application wizard', () => {
  const workdayOpts = { ...opts, optionTimeoutMs: 180 };
  const workdayData: FillData = {
    ...data,
    profile: {
      ...data.profile,
      country: 'Deutschland',
      phone: '+49 (0)151 2345678',
      address1: 'Musterstraße 1',
      city: 'Berlin',
      postalCode: '10115',
      startDate: '01.06.2027',
    },
    answers: [
      ...data.answers,
      { id: '2', question: 'Which shift do you prefer?', answer: 'Night', updatedAt: 0 },
      { id: '3', question: 'Welche Schicht bevorzugen Sie?', answer: 'Night', updatedAt: 0 },
      { id: '4', question: 'I accept the terms', answer: 'Yes', updatedAt: 0 },
    ],
  };

  function loadWorkday(lang: 'en' | 'de') {
    const { html, script } = workdayFixture(lang);
    document.documentElement.lang = lang;
    document.body.innerHTML = html;
    const widgets = document.createElement('script');
    widgets.textContent = script;
    document.body.append(widgets);
  }

  // The Workday content script registers this flow on Workday hosts; no other page loads it.
  beforeAll(() => useFlow(workdayFlow));
  afterAll(() => useFlow(null));
  afterEach(() => document.documentElement.removeAttribute('lang'));

  it.each([
    { lang: 'en', country: 'Germany', sponsorship: 'No' },
    { lang: 'de', country: 'Deutschland', sponsorship: 'Nein' },
  ] as const)('fills only the current step in $lang', async ({ lang, country, sponsorship }) => {
    loadWorkday(lang);
    expect(looksLikeApplication(document, workdayOpts)).toBe(true);

    expect(await fillPage(document, workdayData, workdayOpts)).toMatchObject({ filled: 9, needsYou: 0 });
    expect($('#country').textContent).toBe(country);
    expect($<HTMLInputElement>('#first').value).toBe('Ada');
    expect($('#first').dataset).toMatchObject({ reactValue: 'Ada', changed: 'Ada', blurred: 'Ada' });
    expect($<HTMLInputElement>('#last').value).toBe('Lovelace');
    expect($<HTMLInputElement>('#street').value).toBe('Musterstraße 1');
    expect($<HTMLInputElement>('#city').value).toBe('Berlin');
    expect($<HTMLInputElement>('#postal').value).toBe('10115');
    expect($<HTMLInputElement>('#email').value).toBe('ada@example.com');
    expect($('#phoneNumber--countryPhoneCode + ul').textContent).toBe(`${country} (+49)`);
    expect($<HTMLInputElement>('#phone').value).toBe('1512345678');
    expect($('#source--source + ul').textContent).toBe('LinkedIn');
    expect($<HTMLInputElement>('#authorized-yes').checked).toBe(false);
    expect($('#questions').hidden).toBe(true);
    expect(await fillPage(document, workdayData, workdayOpts)).toMatchObject({ filled: 0, needsYou: 0 });

    $('#information button[data-automation-id="pageFooterNextButton"]').click();

    expect(looksLikeApplication(document, workdayOpts)).toBe(true);
    const rows = describePage(document, workdayData, workdayOpts);
    expect(rows.some(({ target }) => target.el.id === 'first')).toBe(false);
    expect(rows.filter(({ key }) => key === 'startDate')).toHaveLength(1);
    expect(await fillPage(document, workdayData, workdayOpts)).toMatchObject({ filled: 3, needsYou: 2 });
    expect($<HTMLInputElement>('#authorized-yes').checked).toBe(true);
    expect($('#sponsorship').textContent).toBe(sponsorship);
    expect($<HTMLInputElement>('#start-dateSectionMonth-input').value).toBe('06');
    expect($<HTMLInputElement>('#start-dateSectionYear-input').value).toBe('2027');
    expect($('#shift').getAttribute('aria-expanded')).toBe('false');
    expect($('#shift').style.outline).toMatch(/#d99a1e|rgb\(217, 154, 30\)/i);
    expect($('#terms').style.outline).toMatch(/#d99a1e|rgb\(217, 154, 30\)/i);
    expect($<HTMLInputElement>('#terms').checked).toBe(false);
    expect($('#questions').dataset.submitted).toBeUndefined();
  });

  it('lists custom pickers as not undone, and restores the text it typed', async () => {
    loadWorkday('en');
    const { undo } = await fillPageWithUndo(document, workdayData, workdayOpts);
    expect($('#country').textContent).toBe('Germany');

    const result = restoreUndo(undo);

    expect(result.restored).toBeGreaterThan(0);
    expect(result.notUndone).toContain('Country');
    expect($<HTMLInputElement>('#first').value).toBe('');
    expect($('#country').textContent).toBe('Germany');
  });

  it('restores a native select the flow chose before the main pass', async () => {
    loadWorkday('en');
    // Workday tenants without the picker show Country as a plain select, filled by the flow's prepare step.
    $('#country').outerHTML = '<select id="country" aria-label="Country"><option value="">Select One</option><option value="DE">Germany</option></select>';
    const { undo } = await fillPageWithUndo(document, workdayData, workdayOpts);
    expect($<HTMLSelectElement>('#country').value).toBe('DE');

    restoreUndo(undo);

    expect($<HTMLSelectElement>('#country').value).toBe('');
  });

  /** Writes the country in the flow's prepare step and leaves it to the main pass to write it again. */
  async function fillCountryTwice(first: string, { selected = '', between = () => {} }: { selected?: string; between?: () => void } = {}) {
    document.documentElement.lang = 'en';
    document.body.innerHTML = `
      <main data-automation-id="applyFlowPage">
        <ol data-automation-id="progressBar"><li>My Information</li></ol>
        <select id="country" aria-label="Country">
          <option value="">Select One</option><option value="DE">Germany</option><option value="FR">France</option><option value="ES">Spain</option>
        </select>
      </main>`;
    $<HTMLSelectElement>('#country').value = selected;
    useFlow({
      ...workdayFlow,
      prepare: async (page, run) => {
        const country = page.targets[0]!;
        run.record(country, await run.choose(country, { key: 'country', value: first }));
        between();
        return { page, skip: () => false, adjust: () => true };
      },
    });
    try {
      return await fillPageWithUndo(document, { profile: { country: 'Germany' }, answers: [], overwrite: true }, workdayOpts);
    } finally {
      useFlow(workdayFlow);
    }
  }

  it('restores the original value of a control the fill wrote twice', async () => {
    const { undo } = await fillCountryTwice('France');
    expect($<HTMLSelectElement>('#country').value).toBe('DE');

    expect(restoreUndo(undo)).toMatchObject({ restored: 1, skipped: [] });
    expect($<HTMLSelectElement>('#country').value).toBe('');
  });

  it('claims nothing for a control the two writes left as it started', async () => {
    const { undo } = await fillCountryTwice('France', { selected: 'DE' });
    expect($<HTMLSelectElement>('#country').value).toBe('DE');

    expect(restoreUndo(undo)).toMatchObject({ restored: 0, skipped: [] });
    expect($<HTMLSelectElement>('#country').value).toBe('DE');
  });

  it('keeps a choice made between two writes when the second one changes nothing', async () => {
    const { undo } = await fillCountryTwice('France', { between: () => { $<HTMLSelectElement>('#country').value = 'DE'; } });

    expect(restoreUndo(undo)).toMatchObject({ restored: 0, skipped: ['Country'] });
    expect($<HTMLSelectElement>('#country').value).toBe('DE');
  });

  it('leaves the number blank when its international code is unavailable', async () => {
    loadWorkday('en');
    $('#phoneNumber--countryPhoneCode').dataset.options = 'India (+91)';
    await fillPage(document, workdayData, workdayOpts);

    expect($('#phoneNumber--countryPhoneCode + ul').textContent?.trim()).toBe('India (+91)');
    expect($<HTMLInputElement>('#phone').value).toBe('');
    expect($('#phone').style.outline).toMatch(/#d99a1e|rgb\(217, 154, 30\)/i);
  });

  it('fills only the missing part of an incomplete date when it matches the saved date', async () => {
    loadWorkday('en');
    $('#information').hidden = true;
    $('#questions').hidden = false;
    $<HTMLInputElement>('#start-dateSectionMonth-input').value = '6';
    await fillPage(document, workdayData, workdayOpts);

    expect($<HTMLInputElement>('#start-dateSectionMonth-input').value).toBe('6');
    expect($<HTMLInputElement>('#start-dateSectionYear-input').value).toBe('2027');
  });

  it('flags an incomplete date with a month that conflicts with the saved date', async () => {
    loadWorkday('en');
    $('#information').hidden = true;
    $('#questions').hidden = false;
    $<HTMLInputElement>('#start-dateSectionMonth-input').value = '04';
    await fillPage(document, workdayData, workdayOpts);

    expect($<HTMLInputElement>('#start-dateSectionMonth-input').value).toBe('04');
    expect($<HTMLInputElement>('#start-dateSectionYear-input').value).toBe('');
    expect($('[data-automation-id="formField-startDate"]').style.outline).toMatch(/#d99a1e|rgb\(217, 154, 30\)/i);
  });

  it('keeps candidate sign-in fields out of the application', async () => {
    loadWorkday('en');
    $('#information').insertAdjacentHTML('beforeend', '<input type="password" aria-label="Password">');
    expect(looksLikeApplication(document, workdayOpts)).toBe(false);
    expect(await fillPage(document, workdayData, workdayOpts)).toMatchObject({ filled: 0, needsYou: 0 });
    expect($<HTMLInputElement>('#email').value).toBe('');
  });

  it('asks before attaching the résumé to a Workday step with one unlabelled upload', async () => {
    loadWorkday('en');
    $('#information').insertAdjacentHTML(
      'beforeend',
      '<div data-automation-id="formField-attachments"><input id="attachment" type="file"></div>',
    );
    const input = $<HTMLInputElement>('#attachment');

    const skipped = await fillPage(document, { ...workdayData, resume }, workdayOpts);
    expect(skipped.fields?.find((field) => field.source.kind === 'resume')?.outcome).toBe('awaitingConfirmation');
    expect(input.files).toHaveLength(0);
    expect(skipped.filled).toBe(9);

    // A fresh step: the first fill already populated the page's own fields.
    loadWorkday('en');
    $('#information').insertAdjacentHTML(
      'beforeend',
      '<div data-automation-id="formField-attachments"><input id="attachment" type="file"></div>',
    );
    const confirm = vi.fn(() => true);
    const attached = await fillPage(document, { ...workdayData, resume }, { ...workdayOpts, confirmUpload: confirm });
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ document: 'resume', fileName: 'cv.pdf' }));
    expect($<HTMLInputElement>('#attachment').files?.[0]?.name).toBe('cv.pdf');
    expect(attached.filled).toBe(10);
    expect(attached.fields?.find((field) => field.source.kind === 'resume')).toMatchObject({ outcome: 'filled' });
  });
});

describe('Workday work history step', () => {
  const workdayOpts = { ...opts, optionTimeoutMs: 180 };
  const historyData: FillData = {
    profile: {},
    answers: [],
    overwrite: false,
    experience: [
      {
        title: 'Senior Frontend Engineer', company: 'Nordwind Systeme GmbH', location: 'Hamburg',
        startMonth: '2021-03', endMonth: '', current: true, description: 'Built the design system.',
      },
      {
        title: 'Software Developer', company: 'Kleine Werft AG', location: 'Lübeck',
        startMonth: '2017-01', endMonth: '2021-02', current: false, description: 'Maintained the booking API.',
      },
    ],
    education: [
      {
        school: 'Universität Hamburg', degree: 'Master of Science', field: 'Informatik',
        startMonth: '2014-10', endMonth: '2017-09', years: '', grade: '1.3',
      },
    ],
  };

  function loadExperience(lang: 'en' | 'de' = 'en') {
    const html = readFileSync(join(__dirname, 'fixtures', 'workday-experience.html'), 'utf8');
    const script = readFileSync(join(__dirname, 'fixtures', 'workday-widgets.js'), 'utf8');
    document.documentElement.lang = lang;
    document.body.innerHTML = `<main data-automation-id="applyFlowPage">
      <ol data-automation-id="progressBar"><li>My Experience</li></ol>
      ${html}
    </main>`;
    const widgets = document.createElement('script');
    widgets.textContent = script;
    document.body.append(widgets);
  }

  beforeAll(() => useFlow(workdayFlow));
  afterAll(() => useFlow(null));
  afterEach(() => document.documentElement.removeAttribute('lang'));

  it('fills the rows already on the page in order without clicking Add, Next, Save or Submit', async () => {
    loadExperience();
    const clicks: string[] = [];
    for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>('button'))) {
      button.addEventListener('click', () => clicks.push(button.dataset.automationId ?? button.textContent ?? ''));
    }
    const form = $<HTMLFormElement>('#experience-form');
    form.addEventListener('submit', () => { form.dataset.submitted = 'true'; });
    expect(looksLikeApplication(document, workdayOpts)).toBe(true);

    const report = await fillPage(document, historyData, workdayOpts);

    expect(report).toMatchObject({ filled: 18, needsYou: 0 });
    expect(report.note).toBeUndefined();
    expect($<HTMLInputElement>('#work-1-title').value).toBe('Senior Frontend Engineer');
    expect($<HTMLInputElement>('#work-1-company').value).toBe('Nordwind Systeme GmbH');
    expect($<HTMLInputElement>('#work-1-location').value).toBe('Hamburg');
    expect($<HTMLInputElement>('#work-1-current').checked).toBe(true);
    expect($<HTMLInputElement>('#work-1-start-dateSectionMonth-input').value).toBe('03');
    expect($<HTMLInputElement>('#work-1-start-dateSectionYear-input').value).toBe('2021');
    expect($<HTMLInputElement>('#work-1-end-dateSectionMonth-input').value).toBe('');
    expect($<HTMLTextAreaElement>('#work-1-description').value).toBe('Built the design system.');
    expect($<HTMLInputElement>('#work-2-title').value).toBe('Software Developer');
    expect($<HTMLInputElement>('#work-2-company').value).toBe('Kleine Werft AG');
    expect($<HTMLInputElement>('#work-2-current').checked).toBe(false);
    expect($<HTMLInputElement>('#work-2-start-dateSectionMonth-input').value).toBe('01');
    expect($<HTMLInputElement>('#work-2-start-dateSectionYear-input').value).toBe('2017');
    expect($<HTMLInputElement>('#work-2-end-dateSectionMonth-input').value).toBe('02');
    expect($<HTMLInputElement>('#work-2-end-dateSectionYear-input').value).toBe('2021');
    expect($<HTMLInputElement>('#edu-1-school').value).toBe('Universität Hamburg');
    expect($('#edu-1-degree + ul').textContent).toBe('Master of Science');
    expect($<HTMLInputElement>('#edu-1-field').value).toBe('Informatik');
    expect($<HTMLInputElement>('#edu-1-start-dateSectionMonth-input').value).toBe('10');
    expect($<HTMLInputElement>('#edu-1-start-dateSectionYear-input').value).toBe('2014');
    expect($<HTMLInputElement>('#edu-1-end-dateSectionMonth-input').value).toBe('09');
    expect($<HTMLInputElement>('#edu-1-end-dateSectionYear-input').value).toBe('2017');
    expect($<HTMLInputElement>('#edu-1-grade').value).toBe('1.3');
    expect(clicks).toEqual([]);
    expect(form.dataset.submitted).toBeUndefined();
    expect(document.activeElement).not.toBe($('#work-1-description'));
  });

  it('finds a field by its label when the automation id is unknown', async () => {
    loadExperience();
    const company = $<HTMLInputElement>('#work-1-company');
    const wrapper = company.closest<HTMLElement>('[data-automation-id]')!;
    wrapper.dataset.automationId = 'formField-mystery';
    company.removeAttribute('data-automation-id');
    company.id = 'mystery-input';
    const label = company.closest('div')!.querySelector('label')!;
    label.htmlFor = 'mystery-input';

    await fillPage(document, historyData, workdayOpts);

    expect(company.value).toBe('Nordwind Systeme GmbH');
  });

  it('leaves any field the page already holds alone, even with overwrite on', async () => {
    loadExperience();
    $<HTMLInputElement>('#work-1-title').value = 'Typed by hand';
    $<HTMLInputElement>('#work-1-start-dateSectionMonth-input').value = '09';
    $<HTMLInputElement>('#work-1-start-dateSectionYear-input').value = '2019';
    $<HTMLInputElement>('#work-2-end-dateSectionMonth-input').value = '12';

    await fillPage(document, { ...historyData, overwrite: true }, workdayOpts);

    expect($<HTMLInputElement>('#work-1-title').value).toBe('Typed by hand');
    expect($<HTMLInputElement>('#work-1-start-dateSectionMonth-input').value).toBe('09');
    expect($<HTMLInputElement>('#work-1-start-dateSectionYear-input').value).toBe('2019');
    expect($<HTMLInputElement>('#work-2-end-dateSectionMonth-input').value).toBe('12');
    expect($<HTMLInputElement>('#work-2-end-dateSectionYear-input').value).toBe('');
    expect($<HTMLInputElement>('#work-1-company').value).toBe('Nordwind Systeme GmbH');
  });

  it('asks the owner to add more rows when the history holds more entries than the page shows', async () => {
    loadExperience();
    const extra = [
      ...historyData.experience!,
      { ...historyData.experience![1]!, title: 'Third job' },
      { ...historyData.experience![1]!, title: 'Fourth job' },
    ];
    const report = await fillPage(document, { ...historyData, experience: extra }, workdayOpts);
    expect(report.note).toBe('Add 2 more rows, then fill again.');

    loadExperience();
    const twoDegrees = [
      ...historyData.education!,
      { ...historyData.education![0]!, degree: 'Bachelor of Science' },
    ];
    const educationReport = await fillPage(document, { ...historyData, education: twoDegrees }, workdayOpts);
    expect(educationReport.note).toBe('Add 1 more row, then fill again.');
  });

  it('describes history rows as read from the local history, not flat profile fields', () => {
    loadExperience();
    const rows = describePage(document, historyData, workdayOpts);
    expect(rows.find((row) => row.question === 'Job Title')).toMatchObject({
      history: 'experience', key: null, status: 'ready', value: 'Senior Frontend Engineer',
    });
    expect(rows.find((row) => row.question === 'School or University')).toMatchObject({
      history: 'education', key: null, status: 'ready', value: 'Universität Hamburg',
    });
  });

  it('restores every native control history rows wrote to on undo', async () => {
    loadExperience();
    const { undo } = await fillPageWithUndo(document, historyData, workdayOpts);
    expect($<HTMLInputElement>('#work-1-title').value).toBe('Senior Frontend Engineer');

    const result = restoreUndo(undo);

    expect(result.restored).toBeGreaterThanOrEqual(7);
    expect($<HTMLInputElement>('#work-1-title').value).toBe('');
    expect($<HTMLInputElement>('#work-1-company').value).toBe('');
    expect($<HTMLInputElement>('#work-1-location').value).toBe('');
    expect($<HTMLTextAreaElement>('#work-1-description').value).toBe('');
    expect($<HTMLInputElement>('#work-2-title').value).toBe('');
    expect($<HTMLInputElement>('#edu-1-school').value).toBe('');
    expect($<HTMLInputElement>('#edu-1-field').value).toBe('');
    expect($<HTMLInputElement>('#edu-1-grade').value).toBe('');
    expect($<HTMLInputElement>('#work-1-start-dateSectionMonth-input').value).toBe('');
    expect($<HTMLInputElement>('#work-1-start-dateSectionYear-input').value).toBe('');
    // The custom degree picker still needs a click to reverse, so Undo names it.
    expect(result.notUndone).toEqual(['Degree']);
    expect($<HTMLInputElement>('#work-1-current').checked).toBe(false);
  });
});

describe('profile completeness', () => {
  it('counts only non-sensitive fields and never lists sensitive ones as gaps', () => {
    const profile = {
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@example.com',
      salutation: 'ms',
      birthDate: '1990-05-01',
      nationality: 'German',
      gender: 'female',
      pronouns: 'she/her',
      hispanic: 'no',
      race: 'white',
      veteran: 'no',
      disability: 'decline',
    };
    const result = profileCompleteness(profile);

    expect(result.total).toBe(COUNTED_PROFILE_FIELDS.length);
    expect(result.total).toBe(PROFILE_FIELDS.filter(
      (field) => !SENSITIVE_PROFILE_KEYS.has(field.key) && !OPTIONAL_PROFILE_KEYS.has(field.key),
    ).length);
    expect(result.filled).toBe(3);
    const missing = result.missing.map((field) => field.key);
    for (const key of SENSITIVE_PROFILE_KEYS) expect(missing).not.toContain(key);
    for (const key of OPTIONAL_PROFILE_KEYS) expect(missing).not.toContain(key);
    // The gaps are exactly the required blanks, in profile order.
    expect(missing).toEqual(
      COUNTED_PROFILE_FIELDS.filter((field) => !(profile as Record<string, string>)[field.key]).map((field) => field.key),
    );
    // Optional fields are outside the count whether blank or filled.
    expect(profileCompleteness({ ...profile, academicTitle: 'Dr.', preferredName: 'Ada', xing: 'https://xing.com/ada' }))
      .toEqual(result);
  });

  it('counts a profile holding only sensitive answers as none of its counted fields', () => {
    const result = profileCompleteness({
      salutation: 'ms',
      gender: 'female',
      birthDate: '1990-05-01',
      nationality: 'German',
      disability: 'decline',
    });

    expect(result.filled).toBe(0);
    expect(result.missing).toHaveLength(result.total);
    expect(result.missing.every((field) => !SENSITIVE_PROFILE_KEYS.has(field.key))).toBe(true);
  });
});

describe('autofill undo', () => {
  it('restores value controls and files, leaving only custom widgets named', async () => {
    load('greenhouse.html');
    $<HTMLInputElement>('#first_name').value = 'Grace';
    const { undo } = await fillPageWithUndo(document, { ...data, overwrite: true, resume }, opts);

    expect($<HTMLInputElement>('#first_name').value).toBe('Ada');
    expect($<HTMLSelectElement>('#q3').value).toBe('1');
    expect($<HTMLInputElement>('#resume').files).toHaveLength(1);
    expect(undo.writes.length).toBeGreaterThan(0);
    expect(undo.notUndone).toEqual([]);

    const result = restoreUndo(undo);

    expect(result.restored).toBeGreaterThan(0);
    expect($<HTMLInputElement>('#first_name').value).toBe('Grace');
    expect($<HTMLInputElement>('#last_name').value).toBe('');
    expect($<HTMLSelectElement>('#q3').value).toBe('');
    expect($<HTMLInputElement>('#resume').files).toHaveLength(0);
    expect(result.notUndone).toEqual([]);
  });

  it('leaves edits made after the fill alone and restores only untouched controls', async () => {
    load('greenhouse.html');
    const { undo } = await fillPageWithUndo(document, data, opts);
    $<HTMLInputElement>('#first_name').value = 'Ada L.';
    $<HTMLTextAreaElement>('#q6').value = 'A late answer';

    const result = restoreUndo(undo);

    expect(result.restored).toBeGreaterThan(0);
    expect($<HTMLInputElement>('#first_name').value).toBe('Ada L.');
    expect($<HTMLTextAreaElement>('#q6').value).toBe('A late answer');
    expect($<HTMLInputElement>('#last_name').value).toBe('');
  });

  it('restores radios and checkboxes without clicking or submitting, and leaves hand picks alone', async () => {
    document.body.innerHTML = `
      <form>
        <fieldset><legend>Which office?</legend>
          <label><input type="radio" name="office" value="alpha" checked> Alpha</label>
          <label><input type="radio" name="office" value="beta"> Beta</label>
          <label><input type="radio" name="office" value="gamma"> Gamma</label>
        </fieldset>
        <fieldset><legend>I accept the terms</legend>
          <label><input type="checkbox" name="terms" value="yes"> Yes</label>
          <label><input type="checkbox" name="terms" value="no"> No</label>
        </fieldset>
      </form>`;
    const answers = [
      { id: '1', question: 'Which office?', answer: 'Beta', updatedAt: 0 },
      { id: '2', question: 'I accept the terms', answer: 'Yes', updatedAt: 0 },
    ];
    const { undo } = await fillPageWithUndo(document, { profile: {}, answers, overwrite: true }, opts);
    expect($<HTMLInputElement>('input[value="beta"]').checked).toBe(true);
    expect($<HTMLInputElement>('input[value="yes"]').checked).toBe(true);
    expect(undo.notUndone).toEqual([]);

    const fired: string[] = [];
    for (const type of ['click', 'mousedown', 'mouseup', 'submit']) {
      document.querySelector('form')!.addEventListener(type, () => fired.push(type), true);
    }
    const result = restoreUndo(undo);

    expect(fired).toEqual([]);
    expect(result).toEqual({ restored: 2, skipped: [], notUndone: [] });
    expect($<HTMLInputElement>('input[value="alpha"]').checked).toBe(true);
    expect($<HTMLInputElement>('input[value="beta"]').checked).toBe(false);
    expect($<HTMLInputElement>('input[value="yes"]').checked).toBe(false);
    expect($<HTMLInputElement>('input[value="no"]').checked).toBe(false);

    // An owner pick after the fill wins: Undo leaves that group alone and names it.
    const again = await fillPageWithUndo(document, { profile: {}, answers, overwrite: true }, opts);
    $<HTMLInputElement>('input[value="gamma"]').click();
    expect(restoreUndo(again.undo)).toEqual({ restored: 1, skipped: ['Which office?'], notUndone: [] });
    expect($<HTMLInputElement>('input[value="gamma"]').checked).toBe(true);
    expect($<HTMLInputElement>('input[value="yes"]').checked).toBe(false);
  });

  it('restores each of two same-named fields exactly, past a field inserted before them', async () => {
    document.body.innerHTML = `
      <form>
        <label for="one">Question A</label><input id="one" name="item[]" value="first before">
        <label for="two">Question B</label><input id="two" name="item[]" value="second before">
      </form>`;
    const answers = [
      { id: '1', question: 'Question A', answer: 'Alpha', updatedAt: 0 },
      { id: '2', question: 'Question B', answer: 'Beta', updatedAt: 0 },
    ];
    const { undo } = await fillPageWithUndo(document, { profile: {}, answers, overwrite: true }, opts);
    expect([$<HTMLInputElement>('#one').value, $<HTMLInputElement>('#two').value]).toEqual(['Alpha', 'Beta']);
    document.querySelector('form')!.insertAdjacentHTML('afterbegin', '<input aria-label="Inserted" id="inserted">');
    $<HTMLInputElement>('#inserted').value = 'hand typed';

    const result = restoreUndo(undo);

    expect(result).toMatchObject({ restored: 2, skipped: [] });
    expect($<HTMLInputElement>('#one').value).toBe('first before');
    expect($<HTMLInputElement>('#two').value).toBe('second before');
    expect($<HTMLInputElement>('#inserted').value).toBe('hand typed');
  });

  it('names a field the page replaced since the fill, even one replaced as it was written', async () => {
    document.body.innerHTML = `
      <form>
        <label for="one">Question A</label><input id="one">
        <label for="two">Question B</label><input id="two">
      </form>`;
    $('#one').addEventListener('change', () => $('#one').replaceWith($('#one').cloneNode()));
    const answers = [
      { id: '1', question: 'Question A', answer: 'Alpha', updatedAt: 0 },
      { id: '2', question: 'Question B', answer: 'Beta', updatedAt: 0 },
    ];
    const { undo } = await fillPageWithUndo(document, { profile: {}, answers, overwrite: true }, opts);
    $('#two').remove();

    expect(restoreUndo(undo)).toMatchObject({ restored: 0, skipped: ['Question A', 'Question B'] });
  });

  it('restores every option of a multiple select', async () => {
    document.body.innerHTML = `
      <form><label for="langs">Question A</label>
        <select id="langs" multiple><option value="a" selected>Alpha</option><option value="b" selected>Beta</option><option value="c">Charlie</option></select>
      </form>`;
    const answers = [{ id: '1', question: 'Question A', answer: 'Charlie', updatedAt: 0 }];
    const { undo } = await fillPageWithUndo(document, { profile: {}, answers, overwrite: true }, opts);
    expect($<HTMLSelectElement>('#langs').value).toBe('c');
    expect(restoreUndo(undo)).toEqual({ restored: 1, skipped: [], notUndone: [] });
    const selected = Array.from($<HTMLSelectElement>('#langs').selectedOptions, (option) => option.value);
    expect(selected).toEqual(['a', 'b']);
    expect($<HTMLSelectElement>('#langs').options[2]!.selected).toBe(false);
  });

  it('restores an overwritten file and leaves a file the owner chose after the fill', async () => {
    document.body.innerHTML = '<form><label for="resume">Resume/CV</label><input id="resume" type="file"></form>';
    const input = $<HTMLInputElement>('#resume');
    const original = new File(['old cv'], 'old-cv.pdf', { type: 'application/pdf', lastModified: 1 });
    const transfer = new DataTransfer();
    transfer.items.add(original);
    input.files = transfer.files;
    const fillData: FillData = { profile: {}, answers: [], overwrite: true, resume };

    const { undo } = await fillPageWithUndo(document, fillData, opts);
    expect(Array.from(input.files ?? [], (file) => file.name)).toEqual(['cv.pdf']);
    expect(restoreUndo(undo)).toEqual({ restored: 1, skipped: [], notUndone: [] });
    expect(Array.from(input.files ?? [], (file) => file.name)).toEqual(['old-cv.pdf']);
    expect(input.files?.[0]).toBe(original);

    const next = await fillPageWithUndo(document, fillData, opts);
    const other = new File(['their cv'], 'my-cv.pdf', { type: 'application/pdf' });
    const ownerTransfer = new DataTransfer();
    ownerTransfer.items.add(other);
    input.files = ownerTransfer.files;
    expect(restoreUndo(next.undo)).toEqual({ restored: 0, skipped: ['Resume/CV'], notUndone: [] });
    expect(Array.from(input.files ?? [], (file) => file.name)).toEqual(['my-cv.pdf']);
  });

  it('keeps a field typed into while a custom dropdown is still loading', async () => {
    document.body.innerHTML = `
      <form>
        <label for="team">Which team?</label><input id="team" role="combobox" aria-controls="teams">
        <ul id="teams" role="listbox"></ul>
        <label for="notes">Notes</label><input id="notes">
      </form>`;
    setTimeout(() => {
      $<HTMLInputElement>('#notes').value = 'typed during fill';
      document.querySelector('#teams')!.innerHTML = '<li role="option">Platform</li><li role="option">Mobile</li>';
    }, 20);
    const answers = [{ id: '1', question: 'Which team?', answer: 'Platform', updatedAt: 0 }];

    const { undo } = await fillPageWithUndo(document, { profile: {}, answers, overwrite: true }, { ...opts, optionTimeoutMs: 500 });
    expect(undo.notUndone).toContain('Which team?');

    restoreUndo(undo);

    expect($<HTMLInputElement>('#notes').value).toBe('typed during fill');
  });

  it('restores controlled text, select and checkables through the page’s events without clicking', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    type State = { text: string; choice: string; one: boolean; office: string };

    function ControlledForm() {
      const [state, setState] = useState<State>({ text: '', choice: '', one: false, office: 'alpha' });
      return createElement(
        'form',
        { 'data-state': JSON.stringify(state) },
        createElement('label', null, 'Question A', createElement('input', {
          type: 'text', value: state.text, onChange: (event: { target: { value: string } }) => setState({ ...state, text: event.target.value }),
        })),
        createElement('label', null, 'Question B', createElement(
          'select',
          { value: state.choice, onChange: (event: { target: { value: string } }) => setState({ ...state, choice: event.target.value }) },
          createElement('option', { value: '' }, '--'),
          createElement('option', { value: 'a' }, 'Alpha'),
          createElement('option', { value: 'b' }, 'Beta'),
        )),
        createElement('fieldset', null,
          createElement('legend', null, 'Question D'),
          createElement('label', null, createElement('input', {
            type: 'checkbox', name: 'check', value: 'one', checked: state.one,
            onChange: (event: { target: { checked: boolean } }) => setState({ ...state, one: event.target.checked }),
          }), ' One'),
          createElement('label', null, createElement('input', { type: 'checkbox', name: 'check', value: 'two' }), ' Two'),
        ),
        createElement('fieldset', null,
          createElement('legend', null, 'Question C'),
          ...['alpha', 'beta', 'gamma'].map((value) => createElement(
            'label',
            { key: value },
            createElement('input', {
              type: 'radio', name: 'office', value, checked: state.office === value,
              onChange: () => setState({ ...state, office: value }),
            }),
            ` ${value}`,
          )),
        ),
      );
    }

    const container = document.createElement('div');
    document.body.replaceChildren(container);
    const root = createRoot(container);
    try {
      await act(async () => { root.render(createElement(ControlledForm)); });
      const form = container.querySelector('form')!;
      const state = () => JSON.parse(form.getAttribute('data-state') ?? '{}') as State;
      const answers = [
        { id: '1', question: 'Question A', answer: 'Hello', updatedAt: 0 },
        { id: '2', question: 'Question B', answer: 'Beta', updatedAt: 0 },
        { id: '3', question: 'Question D', answer: 'One', updatedAt: 0 },
        { id: '4', question: 'Question C', answer: 'Beta', updatedAt: 0 },
      ];

      const { undo } = await act(async () => fillPageWithUndo(document, { profile: {}, answers, overwrite: true }, opts));
      expect(state()).toEqual({ text: 'Hello', choice: 'b', one: true, office: 'beta' });
      expect(undo.notUndone).toEqual([]);

      await act(async () => { restoreUndo(undo); });
      // Text and select restore through events; checkables restore in the DOM without a click.
      expect(state()).toMatchObject({ text: '', choice: '' });
      expect(container.querySelector<HTMLInputElement>('input[type="checkbox"][value="one"]')!.checked).toBe(false);
      expect(container.querySelector<HTMLInputElement>('input[type="radio"][value="alpha"]')!.checked).toBe(true);
      expect(container.querySelector<HTMLInputElement>('input[type="radio"][value="beta"]')!.checked).toBe(false);
    } finally {
      await act(async () => { root.unmount(); });
    }
  });
});

describe('autofill undo source guard', () => {
  // A click during Undo can run a page's handlers far enough to submit the application.
  const source = readFileSync(join(__dirname, '../src/lib/fill.ts'), 'utf8');
  const body = (name: string) => {
    const start = source.indexOf(`function ${name}(`);
    expect(start, name).toBeGreaterThan(-1);
    return source.slice(start, source.indexOf('\n}\n', start));
  };
  const restorePath = [
    'restoreUndo', 'restoreWrite', 'restoreValue', 'restoreSelect', 'restoreCheckable', 'restoreFile', 'restoreDateParts',
    'setNativeValue', 'setNativeChecked', 'setNativeSelect', 'setNativeFiles', 'setSelectValue', 'fire', 'focusEvents',
  ];

  it('keeps the restore code free of clicks and checked writes', () => {
    for (const name of restorePath) {
      expect(body(name), name).not.toMatch(/\.click\(|clickChoice\(|\.checked\s*=(?!=)|requestSubmit|\.submit\(/);
    }
  });

  it('guards every function Undo calls', () => {
    const calls = Array.from(body('restoreUndo').matchAll(/(?<![.\w])([a-zA-Z]\w*)\(/g), (match) => match[1]!);
    expect(restorePath).toEqual(expect.arrayContaining(calls.filter((name) => !['for', 'if'].includes(name))));
  });
});

describe('autofill undo properties', () => {
  it('restores exactly the controls the owner did not touch, without clicking', async () => {
    const scenario = fc.record({
      text: fc.record({ before: fc.constantFrom('', 'old'), fill: fc.stringMatching(/^[a-z]{4,8}$/), edit: fc.boolean() }),
      select: fc.record({ before: fc.constantFrom('', 'a', 'b'), fill: fc.constantFrom('a', 'b', 'c'), edit: fc.boolean() }),
      radio: fc.record({ fill: fc.constantFrom('alpha', 'beta', 'gamma'), edit: fc.constantFrom('none', 'alpha', 'beta', 'gamma') }),
      check: fc.record({ before: fc.boolean(), fill: fc.constantFrom('One', 'Two', 'Three'), edit: fc.constantFrom('none', 'One', 'Two', 'Three') }),
    });
    const same = (a: readonly (string | boolean)[], b: readonly (string | boolean)[]) =>
      a.length === b.length && a.every((value, index) => value === b[index]);

    await fc.assert(fc.asyncProperty(scenario, async ({ text, select, radio, check }) => {
      document.documentElement.lang = 'en';
      document.body.innerHTML = `
        <form>
          <label for="text">Question A</label><input id="text">
          <label for="select">Question B</label>
          <select id="select"><option value="">--</option><option value="a">Alpha</option><option value="b">Beta</option><option value="c">Charlie</option></select>
          <fieldset><legend>Question C</legend>
            <label><input type="radio" name="radio" value="alpha" checked> Alpha</label>
            <label><input type="radio" name="radio" value="beta"> Beta</label>
            <label><input type="radio" name="radio" value="gamma"> Gamma</label>
          </fieldset>
          <fieldset><legend>Question D</legend>
            <label><input type="checkbox" name="check" value="one"> One</label>
            <label><input type="checkbox" name="check" value="two"> Two</label>
            <label><input type="checkbox" name="check" value="three"> Three</label>
          </fieldset>
        </form>`;
      const input = $<HTMLInputElement>('#text');
      const selectEl = $<HTMLSelectElement>('#select');
      const radios = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="radio"]'));
      const checks = Array.from(document.querySelectorAll<HTMLInputElement>('input[name="check"]'));

      input.value = text.before;
      selectEl.value = select.before;
      checks[2]!.checked = check.before;
      const beforeRadio = ['alpha', 'beta', 'gamma'].map((value) => value === 'alpha');
      const fillRadio = ['alpha', 'beta', 'gamma'].map((value) => value === radio.fill);
      const beforeCheck = [false, false, check.before];
      const fillCheck = ['One', 'Two', 'Three'].map((name, index) => name === check.fill ? true : index === 2 ? check.before : false);

      const labels = { a: 'Alpha', b: 'Beta', c: 'Charlie' } as const;
      const answers = [
        { id: '1', question: 'Question A', answer: text.fill, updatedAt: 0 },
        { id: '2', question: 'Question B', answer: labels[select.fill], updatedAt: 0 },
        { id: '3', question: 'Question C', answer: radio.fill[0]!.toUpperCase() + radio.fill.slice(1), updatedAt: 0 },
        { id: '4', question: 'Question D', answer: check.fill, updatedAt: 0 },
      ];
      const { undo } = await fillPageWithUndo(document, { profile: {}, answers, overwrite: true }, opts);

      // The fill really happened: a no-op fillPage fails here, before Undo is even involved.
      expect(input.value).toBe(text.fill);
      expect(selectEl.value).toBe(select.fill);
      expect(radios.map((choice) => choice.checked)).toEqual(fillRadio);
      expect(checks.map((box) => box.checked)).toEqual(fillCheck);
      expect(undo.notUndone).toEqual([]);

      const editedText = `${text.fill}-edited`;
      const editedSelect = (['a', 'b', 'c'] as const).find((value) => value !== select.before && value !== select.fill)!;
      if (text.edit) input.value = editedText;
      if (select.edit) selectEl.value = editedSelect;
      if (radio.edit !== 'none') radios.find((choice) => choice.value === radio.edit)!.click();
      if (check.edit !== 'none') {
        for (const box of checks) if (box.checked) box.click();
        checks.find((box) => box.value === check.edit.toLowerCase())!.click();
      }

      const result = restoreUndo(undo);

      const selectWritten = select.before !== select.fill;
      const radioChanged = !same(fillRadio, beforeRadio);
      const ownerRadio = radio.edit === 'none' ? fillRadio : ['alpha', 'beta', 'gamma'].map((value) => value === radio.edit);
      const radioTouched = !same(ownerRadio, fillRadio);
      const expectedRadio = radioChanged && !radioTouched ? beforeRadio : ownerRadio;
      const checkChanged = !same(fillCheck, beforeCheck);
      const ownerCheck = check.edit === 'none' ? fillCheck : ['One', 'Two', 'Three'].map((name) => name === check.edit);
      const checkTouched = !same(ownerCheck, fillCheck);
      const expectedCheck = checkChanged && !checkTouched ? beforeCheck : ownerCheck;

      expect(input.value).toBe(text.edit ? editedText : text.before);
      expect(selectEl.value).toBe(select.edit ? editedSelect : select.before);
      expect(radios.map((choice) => choice.checked)).toEqual(expectedRadio);
      expect(checks.map((box) => box.checked)).toEqual(expectedCheck);

      expect(result.restored).toBe(
        Number(!text.edit) + Number(selectWritten && !select.edit) + Number(radioChanged && !radioTouched) + Number(checkChanged && !checkTouched),
      );
      expect(result.skipped).toEqual([
        ...(text.edit ? ['Question A'] : []),
        ...(selectWritten && select.edit ? ['Question B'] : []),
        ...(radioChanged && radioTouched ? ['Question C'] : []),
        ...(checkChanged && checkTouched ? ['Question D'] : []),
      ]);
      expect(result.notUndone).toEqual([]);
    }), { numRuns: 30 });
  });
});

describe('application detection fast path', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('returns false without visibility or layout reads when fewer than 3 eligible controls exist', () => {
    document.body.innerHTML = `<form>
      <input autocomplete="email"><input autocomplete="name"><input disabled>
      <div data-jobfill-ui><input><input><input></div>
    </form>`;
    const layout = () => { throw new Error('layout queried'); };
    vi.spyOn(Element.prototype, 'getClientRects').mockImplementation(layout);
    vi.spyOn(window, 'getComputedStyle').mockImplementation(layout);
    expect(looksLikeApplication(document)).toBe(false);
  });

  it('still recognises a real application when exactly 3 eligible controls exist', () => {
    document.body.innerHTML = `<form>
      <label for="email">Email</label><input id="email" autocomplete="email">
      <label for="first">First name</label><input id="first" autocomplete="given-name">
      <label for="cv">Resume</label><input id="cv" type="file">
      <div data-jobfill-ui><input><input><input></div>
    </form>`;
    expect(looksLikeApplication(document, { isVisible: () => true })).toBe(true);
  });
});

it('keeps every profile field’s options available to the filler’s matcher and display helpers', () => {
  for (const field of PROFILE_FIELDS) {
    for (const option of field.options ?? []) {
      expect(displayValue(field.key, option.value), field.key).toBe(option.label);
      expect(enumMatcher(field.key, option.value), field.key).toBe(option.match);
      if (option.de) expect(displayValue(field.key, option.value, true)).toBe(option.de);
    }
  }
});

describe('classify', () => {
  const c = (question: string, hints = '') => classify({ question, hints, autocomplete: '', inputType: 'text' });

  it.each([
    ['Preferred First Name', 'preferredName'],
    ['Email address', 'email'],
    ['Street address', 'address1'],
    ['Will you require visa sponsorship?', 'needsSponsorship'],
    // Sponsorship questions that mention a work permit must not be answered as work authorisation.
    ['Do you require sponsorship for a work permit?', 'needsSponsorship'],
    ['Benötigen Sie für die Arbeitserlaubnis ein Visum?', 'needsSponsorship'],
    ['Do you have the legal right to work in the UK without sponsorship?', 'workAuthorized'],
    ['Are you authorized to work in Canada?', 'workAuthorized'],
    ['Desired salary', 'salary'],
    ['Graduation year', 'gradYear'],
    ['Field of study', 'major'],
    ['Please, provide us with your earliest starting date (including notice period, etc.)', 'startDate'],
    ['What is your notice period?', 'noticePeriod'],
    ['Your full official name', 'fullName'],
    ['Current/Most Recent Company Name', 'currentCompany'],
    ['Current/Most Recent Job Title', 'currentTitle'],
    ['Kündigungsfrist', 'noticePeriod'],
    ['Frühestmöglicher Eintrittstermin', 'startDate'],
    ['Referrer email', null],
    ['Emergency contact phone', null],
    ['Phone device type', null],
  ])('%s -> %s', (question, key) => {
    expect(c(question)).toBe(key);
  });

  it('recognises a long work-authorisation question when it is a choice field', () => {
    expect(classify({
      question: 'Do you currently have the legal right to work in the country where you are applying for this position, without requiring employer sponsorship?',
      hints: '',
      autocomplete: '',
      inputType: 'text',
      choice: true,
    })).toBe('workAuthorized');
  });

  it('falls back to name/id only when there is no label', () => {
    expect(c('', 'job application first name')).toBe('firstName');
    expect(c('Tell us something surprising', 'job application first name')).toBe(null);
  });

  it('ignores long free-form questions that mention a keyword', () => {
    expect(c('Describe a time you had to relocate a service between data centres and what you learned from the experience')).toBe(null);
  });
});
