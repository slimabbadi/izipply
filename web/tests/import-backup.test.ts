// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportBackup } from '@/components/import-backup';
import {
  IMPORT_INVALID_JSON, IMPORT_NOT_BACKUP, IMPORT_TOO_LARGE, MAX_IMPORT_BYTES,
} from '@/lib/import-limits';
import { mount } from './fixtures/dom';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

const fetched = vi.fn();
let mounted: Awaited<ReturnType<typeof mount>>[] = [];

const open = async () => {
  const view = await mount(createElement(ImportBackup));
  mounted.push(view);
  return view;
};

const choose = async (container: ParentNode, file: File) => {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
};

const jsonFile = (value: unknown, name = 'backup.json') =>
  new File([typeof value === 'string' ? value : JSON.stringify(value)], name, { type: 'application/json' });
const status = (container: ParentNode) => container.querySelector('.file-status')?.textContent;

beforeEach(() => {
  refresh.mockReset();
  fetched.mockReset();
  vi.stubGlobal('fetch', fetched);
  fetched.mockImplementation(async () => ({
    ok: true, status: 200, json: async () => ({ message: 'Added 1 job.' }),
  }) as Response);
});

afterEach(async () => {
  for (const view of mounted) await view.unmount();
  mounted = [];
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('importing a backup on Settings', () => {
  it('sends only the job list, templates, calendar entries, effort records and format from an extension backup', async () => {
    const backup = {
      format: 'jobfill-backup', version: 1, exportedAt: new Date().toISOString(),
      profile: { firstName: 'PROFILE-MARKER', city: 'PROFILE-MARKER-2' },
      resume: { name: 'RESUME-MARKER', dataUrl: 'data:application/pdf;base64,RESUME-BYTES-MARKER' },
      coverLetter: { name: 'COVER-MARKER' },
      resumeText: 'RESUME-TEXT-MARKER',
      answers: [{ id: 'ANSWER-ID-MARKER', question: 'ANSWER-QUESTION-MARKER', answer: 'ANSWER-VALUE-MARKER' }],
      settings: { dailyGoal: 5 },
      applications: [{
        id: 'backup-app', company: 'Backup Co', title: 'Engineer', location: '', url: '', urlKey: '', source: '',
        status: 'applied', notes: '', appliedAt: 1, createdAt: 1, updatedAt: 1, history: [{ status: 'applied', at: 1 }],
      }],
    };
    const { container } = await open();
    await choose(container, jsonFile(backup));
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(status(container)).toBe('Added 1 job.'));

    const [url, init] = fetched.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/import');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['content-type']).toBe('application/json');
    const body = JSON.parse(init.body as string);
    expect(Object.keys(body).sort()).toEqual(['applications', 'calendarEntries', 'effortEntries', 'format', 'templates']);
    expect(body).toEqual({
      format: 'jobfill-backup',
      applications: backup.applications,
      templates: null,
      calendarEntries: [],
      effortEntries: [],
    });
    expect(String(init.body)).not.toMatch(/MARKER/);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('reports damaged JSON and a wrong format without making a request', async () => {
    const { container } = await open();
    await choose(container, jsonFile('{not json'));
    await vi.waitFor(() => expect(status(container)).toBe(IMPORT_INVALID_JSON));

    await choose(container, jsonFile({ format: 'something-else', profile: { firstName: 'SECRET-MARKER' } }));
    await vi.waitFor(() => expect(status(container)).toBe(IMPORT_NOT_BACKUP));

    await choose(container, jsonFile('null'));
    await vi.waitFor(() => expect(status(container)).toBe(IMPORT_NOT_BACKUP));
    expect(fetched).not.toHaveBeenCalled();
  });

  it('applies the limit to the JSON sent, so a large resume alone still imports', async () => {
    const backup = {
      format: 'jobfill-backup', version: 1,
      profile: { firstName: 'PROFILE-MARKER' },
      resumeText: 'r'.repeat(MAX_IMPORT_BYTES + 1024),
      answers: [],
      applications: [],
    };
    const { container } = await open();
    await choose(container, jsonFile(backup));
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledOnce());
    const body = JSON.parse((fetched.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(Object.keys(body).sort()).toEqual(['applications', 'calendarEntries', 'effortEntries', 'format', 'templates']);
    expect(String((fetched.mock.calls[0] as [string, RequestInit])[1].body)).not.toContain('PROFILE-MARKER');
  }, 20_000);

  it('refuses a body over the limit without making a request', async () => {
    const backup = {
      format: 'jobfill-backup', version: 1,
      applications: [{ id: 'too-big', notes: 'n'.repeat(MAX_IMPORT_BYTES + 1024) }],
    };
    const { container } = await open();
    await choose(container, jsonFile(backup));
    await vi.waitFor(() => expect(status(container)).toBe(IMPORT_TOO_LARGE));
    expect(fetched).not.toHaveBeenCalled();
  }, 20_000);
});
