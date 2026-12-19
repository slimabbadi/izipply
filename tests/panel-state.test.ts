import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FieldRow, Target } from '../src/lib/fill';
import { createPanelRefs, serializeLastFill, serializePanelState } from '../src/content/panel-state';
import type { FillReport, JobInfo } from '../src/lib/types';

function target(el: HTMLElement, kind: Target['kind'] = 'text'): Target {
  return {
    kind, el, group: [], question: el.getAttribute('aria-label') ?? 'Field',
    hints: '', autocomplete: '', inputType: '', required: false,
  };
}

const job: JobInfo = {
  company: 'Acme', title: 'Engineer', location: 'Berlin', url: 'https://jobs.acme.test/1',
  urlKey: 'jobs.acme.test/1', source: 'Greenhouse', postingText: 'SECRET POSTING TEXT',
};

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe('panel-state serialization', () => {
  it('returns plain values with opaque refs and never DOM nodes or file bytes', () => {
    const email = document.createElement('input');
    email.type = 'email';
    email.id = 'email-control';
    const upload = document.createElement('input');
    upload.type = 'file';
    document.body.append(email, upload);

    const profileRow: FieldRow = {
      target: target(email),
      question: 'Email address',
      key: 'email',
      value: 'lena@example.de',
      pageValue: '',
      status: 'ready',
      choices: [],
    };
    const fileRow: FieldRow = {
      target: target(upload, 'file'),
      question: 'Resume/CV',
      key: null,
      document: 'resume',
      value: 'cv.pdf',
      pageValue: '',
      status: 'ready',
      choices: [],
    };
    // Even if something attaches bytes or nodes to a row, only the selected fields cross over.
    Object.assign(profileRow, { dataUrl: 'data:application/pdf;base64,SECRETBYTES' });
    Object.assign(profileRow.target, { dataUrl: 'data:application/pdf;base64,SECRETBYTES' });

    const refs = createPanelRefs();
    const state = serializePanelState({
      job,
      rows: [profileRow, fileRow],
      refs,
      report: null,
    });
    const json = JSON.stringify(state);

    expect(json).not.toContain('SECRETBYTES');
    expect(json).not.toContain('SECRET POSTING TEXT');
    expect(json).not.toContain('email-control');
    expect(state.job).toEqual({
      company: 'Acme', title: 'Engineer', location: 'Berlin', url: 'https://jobs.acme.test/1',
      urlKey: 'jobs.acme.test/1', source: 'Greenhouse',
    });
    expect(state.rows).toHaveLength(2);
    expect(state.rows[0]).toMatchObject({
      ref: 'r1',
      question: 'Email address',
      key: 'email',
      value: 'lena@example.de',
      shownValue: 'lena@example.de',
      copyValue: 'lena@example.de',
      source: 'Profile: Email',
      status: 'ready',
    });
    expect(state.rows[1]).toMatchObject({
      ref: 'r2',
      document: 'resume',
      kind: 'file',
      value: 'cv.pdf',
      copyValue: 'cv.pdf',
      source: 'Your résumé',
    });
    // Every leaf is a primitive or a plain object/array, not a Node.
    const walk = (value: unknown): void => {
      expect(value instanceof Node).toBe(false);
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(state);
  });

  it('refs are stable for a control, reveal focuses it, and stale refs stop working', () => {
    const email = document.createElement('input');
    const phone = document.createElement('input');
    const scroll = vi.fn();
    email.scrollIntoView = scroll;
    phone.scrollIntoView = scroll;
    document.body.append(email, phone);
    const emailRow: FieldRow = {
      target: target(email), question: 'Email', key: 'email', value: 'a@b.c', pageValue: '', status: 'ready', choices: [],
    };
    const phoneRow: FieldRow = {
      target: target(phone), question: 'Phone', key: 'phone', value: '', pageValue: '', status: 'missing', choices: [],
    };
    const refs = createPanelRefs();
    const first = serializePanelState({ job, rows: [emailRow, phoneRow], refs, report: null });
    expect(refs.reveal(first.rows[0]!.ref)).toBe(true);
    expect(document.activeElement).toBe(email);
    expect(scroll).toHaveBeenCalledWith({ block: 'center', inline: 'nearest', behavior: 'smooth' });
    expect(refs.reveal('missing-ref')).toBe(false);

    const second = serializePanelState({ job, rows: [emailRow], refs, report: null });
    expect(second.rows[0]!.ref).toBe(first.rows[0]!.ref);
    // The phone row is no longer present, so its old handle cannot reveal it.
    expect(refs.reveal(first.rows[1]!.ref)).toBe(false);
  });

  it('previews an unsupported form report without extra properties or field values', () => {
    const refs = createPanelRefs();
    const state = serializePanelState({
      job,
      rows: [],
      refs,
      report: {
        kind: 'unsupported-form',
        domain: 'apply.example.com',
        language: 'en',
        formControls: 2,
        extensionVersion: '1.2.3',
        value: 'typed by the owner',
      } as never,
    });
    expect(state.report).toEqual({
      kind: 'unsupported-form',
      domain: 'apply.example.com',
      language: 'en',
      formControls: 2,
      extensionVersion: '1.2.3',
    });
    expect(JSON.stringify(state)).not.toContain('typed by the owner');
  });
});

describe('Last fill serialization', () => {
  it('keeps labels, sources and reasons only, even when the report carries values', () => {
    const report = {
      filled: 1,
      needsYou: 1,
      note: 'Add 2 more rows, then fill again.',
      value: 'SECRET VALUE',
      fields: [
        {
          label: 'Email address',
          source: { kind: 'profile', key: 'email', value: 'lena@example.de' },
          outcome: 'filled',
          value: 'lena@example.de',
        },
        {
          label: 'City',
          source: { kind: 'answer', learnedFrom: 'Acme', value: 'Berlin' },
          outcome: 'leftAlone',
          reason: 'already filled on the page',
          pageValue: 'Hamburg',
        },
        {
          label: 'Phone',
          source: { kind: 'history', section: 'experience' },
          outcome: 'awaitingConfirmation',
          reason: 'izipply asks before attaching this file.',
        },
      ],
    } as unknown as FillReport;

    const view = serializeLastFill(report);
    const json = JSON.stringify(view);
    expect(view).not.toBeNull();
    expect(view!.filled).toBe(1);
    expect(view!.needsYou).toBe(1);
    expect(view!.headline).toBe('1 field filled. 1 required field still needs you, outlined in amber.');
    expect(view!.note).toBe('Add 2 more rows, then fill again.');
    expect(view!.groups.map((group) => group.title)).toEqual(['Changed', 'Left alone', 'Waiting for your confirmation']);
    expect(view!.groups[0]!.entries).toEqual([{ label: 'Email address', source: 'Profile: Email' }]);
    expect(view!.groups[1]!.entries).toEqual([
      { label: 'City', source: 'Saved answer, learned from Acme', reason: 'already filled on the page' },
    ]);
    for (const secret of ['SECRET VALUE', 'lena@example.de', 'Berlin', 'Hamburg']) {
      expect(json).not.toContain(secret);
    }
    expect(serializeLastFill(null)).toBeNull();
  });

  it('caps long lists with a count and keeps the note out when absent', () => {
    const fields = Array.from({ length: 11 }, (_, index) => ({
      label: `Field ${index}`,
      outcome: 'filled' as const,
      source: { kind: 'profile' as const, key: 'email' },
    }));
    const view = serializeLastFill({ filled: 11, needsYou: 0, fields }, 8)!;
    expect(view.groups[0]!.entries).toHaveLength(8);
    expect(view.groups[0]!.more).toBe(3);
    expect(view.note).toBeUndefined();
    expect(view.headline).toBe('11 fields filled.');
  });
});
