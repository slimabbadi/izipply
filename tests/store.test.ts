import { beforeEach, expect, it, vi } from 'vitest';

const { storage, background, writes, state } = vi.hoisted(() => ({
  storage: new Map<string, unknown>(),
  // The background's message handlers, set once sync-client has loaded.
  background: {} as Record<string, (message: Record<string, unknown>) => Promise<unknown>>,
  // Every storage write, so a test can see what landed together.
  writes: [] as Record<string, unknown>[],
  // Stand-ins for a full store and a failed cleanup, so both paths can be observed.
  state: { failSet: false, failRemove: false, failGet: false, beforeGet: undefined as undefined | ((keys: unknown) => Promise<void>) },
}));
vi.mock('wxt/browser', () => ({
  browser: {
    storage: { local: {
      // A restore must not scan the whole store: it would load every variant file at once.
      get: async (keys: string | string[] | null) => {
        if (keys === null) throw new Error('Reading every key at once is not allowed.');
        await state.beforeGet?.(keys);
        if (state.failGet) {
          state.failGet = false;
          throw new Error('Storage couldn’t be read.');
        }
        return Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map((key) => [key, structuredClone(storage.get(key))]));
      },
      set: async (items: Record<string, unknown>) => {
        if (state.failSet) throw new Error('Storage is full.');
        writes.push(structuredClone(items));
        for (const [key, value] of Object.entries(items)) storage.set(key, structuredClone(value));
      },
      remove: async (keys: string | string[]) => {
        if (state.failRemove) throw new Error('Storage is busy.');
        for (const key of Array.isArray(keys) ? keys : [keys]) storage.delete(key);
      },
    } },
    runtime: {
      sendMessage: async (message: Record<string, unknown>) => background[String(message.type)]!(structuredClone(message)),
    },
  },
}));
import {
  addApplication, deleteApplication, editAnswer, getAll, getDocumentFile, getProfile, getVariants, getVariantFile,
  learnAnswers, recordJob, replaceAll, restoreParts, saveCoverLetter, saveResume, updateApplication, updateProfile,
  updateSettings, updateWorkHistory,
} from '../src/lib/store';
import type { ApplicationEdit, RestoreMessage, Shape, VariantEdit } from '../src/lib/store';
import {
  cleanUpStorage, correctVariantLink, editLocalAnswer, editLocalApplication, editLocalVariant, handleRestoreMessage,
  replyToApplicationEdit, updateLocalProfile, updateLocalSettings,
} from '../src/lib/sync-client';
import { profileValue } from '../src/lib/fields';
import { backupJson, markBackedUp, restoreJson } from '../src/lib/backup';
import { cleanStatusHistory } from '../src/lib/status-history';
import { DEFAULT_SETTINGS } from '../src/lib/types';
import type { AnswerEdit } from '../src/lib/store';
import {
  dataUrlBytes, lastVariant, MAX_VARIANT_DATA_URL, MAX_VARIANTS, variantUsage,
} from '../src/lib/variants';
import type { Application, Resume, ResumeVariant, VariantLink } from '../src/lib/types';

const localJob = { company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '' };
const storedApplications = () => storage.get('applications') as Application[];

background['update-profile'] = (message) => updateLocalProfile(message.fields);
for (const type of ['restore-part', 'restore-commit', 'restore-abort']) {
  background[type] = (message) => handleRestoreMessage(message as unknown as RestoreMessage);
}
background['edit-application'] = (message) => replyToApplicationEdit(message.edit as ApplicationEdit);
background['edit-variant'] = (message) => editLocalVariant(message.edit as VariantEdit);
background['edit-answer'] = (message) => editLocalAnswer(message.edit as AnswerEdit);
background['update-settings'] = (message) => updateLocalSettings(message.patch as object);

beforeEach(() => {
  storage.clear();
  writes.length = 0;
  state.failSet = false;
  state.failRemove = false;
  state.failGet = false;
  state.beforeGet = undefined;
  vi.restoreAllMocks();
});

it('reads a restored profile with numbers and nulls as text the filler can use', async () => {
  storage.set('profile', { phone: 4915112345678, city: null, firstName: ' Lena ', salary: Number.NaN, consent: true });
  const { profile } = await getAll();
  expect(profile).toEqual({ phone: '4915112345678', firstName: ' Lena ' });
  expect(profileValue(profile, 'phone')).toBe('4915112345678');
  expect(profileValue(profile, 'location')).toBe('');
});

it('reads a damaged profile that is not an object as empty', async () => {
  storage.set('profile', ['Lena']);
  expect(await getProfile()).toEqual({});
});

it('saves only the fields given and keeps the rest of the stored profile', async () => {
  storage.set('profile', { firstName: 'Lena', city: 'Berlin' });
  await updateProfile({ firstName: 'Alex' });
  expect(storage.get('profile')).toEqual({ firstName: 'Alex', city: 'Berlin' });
});

it('keeps both fields when the dashboard and the side panel save the profile at the same moment', async () => {
  storage.set('profile', { firstName: 'Lena' });
  await Promise.all([updateProfile({ city: 'Berlin' }), updateProfile({ phone: '+49 151 1234' })]);
  expect(storage.get('profile')).toEqual({ firstName: 'Lena', city: 'Berlin', phone: '+49 151 1234' });
});

it('applies a profile edit made during a backup restore on top of the restored profile', async () => {
  storage.set('profile', { firstName: 'Old', city: 'Hamburg' });
  const backup: Shape = {
    profile: { firstName: 'Lena', lastName: 'Kraus' }, experience: [], education: [], resume: null, coverLetter: null, resumeText: '',
    variants: [], variantLinks: {}, answers: [], applications: [], settings: DEFAULT_SETTINGS,
  };

  await duringCommit(() => updateProfile({ city: 'Berlin' }), () => replaceAll(backup));
  expect(storage.get('profile')).toEqual({ firstName: 'Lena', lastName: 'Kraus', city: 'Berlin' });
});

it('stores only text from a profile edit message', async () => {
  storage.set('profile', { firstName: 'Lena' });
  await updateLocalProfile({ city: 'Berlin', firstName: null, phone: 4915112345678, tags: ['x'] });
  expect(storage.get('profile')).toEqual({ firstName: 'Lena', city: 'Berlin', phone: '4915112345678' });
});

/**
 * Runs `edit` while the restore's last message is being written: a restore takes effect there, so an edit
 * sent from then on has to apply on top of it.
 */
async function duringCommit(edit: () => Promise<unknown>, restore: () => Promise<unknown>) {
  const commit = background['restore-commit']!;
  let edited: Promise<unknown> | undefined;
  background['restore-commit'] = (message) => {
    const reply = commit(message);
    edited = edit();
    return reply;
  };
  try {
    await restore();
    await edited;
  } finally {
    background['restore-commit'] = commit;
  }
}

const backupFile = (applications: unknown) =>
  JSON.stringify({ format: 'jobfill-backup', version: 1, profile: { firstName: 'Lena' }, applications });

it('refuses a backup with a damaged job list and changes nothing', async () => {
  storage.set('profile', { firstName: 'Old' });
  await expect(restoreJson(backupFile([{ id: 'job-1', company: 'Acme' }]))).rejects.toThrow('damaged');
  expect(storage.get('profile')).toEqual({ firstName: 'Old' });
  expect(storage.has('applications')).toBe(false);
});

it('restores a backup’s jobs and profile', async () => {
  const job = {
    id: 'job-1', company: 'Acme', title: 'Developer', location: '', url: '', urlKey: '', source: '',
    status: 'applied', appliedAt: 5, createdAt: 1, updatedAt: 5, notes: '', history: [{ status: 'applied', at: 5 }],
  };
  await expect(restoreJson(backupFile([job]))).resolves.toEqual({ applications: 1, answers: 0, variants: 0, links: 0 });
  expect(storage.get('applications')).toEqual([job]);
  expect(storage.get('profile')).toEqual({ firstName: 'Lena' });
});

it('round-trips an undated response event through a backup and imports an older backup dated', async () => {
  const undatedJob = {
    id: 'backup-undated', ...localJob, status: 'rejected', appliedAt: 1_000, createdAt: 1_000, updatedAt: 5_000, notes: '',
    history: [
      { status: 'applied', at: 1_000 },
      { status: 'interviewing', at: 3_000, undated: true },
      { status: 'rejected', at: 5_000, undated: true },
    ],
  };
  storage.set('applications', [undatedJob]);
  const text = await backupJson();
  const exported = JSON.parse(text);
  expect(exported.applications[0].history).toEqual([
    { status: 'applied', at: 1_000 },
    { status: 'interviewing', at: 3_000, undated: true },
    { status: 'rejected', at: 5_000, undated: true },
  ]);
  expect(exported.applications[0].history[0]).not.toHaveProperty('undated');

  storage.clear();
  await restoreJson(text);
  expect(storage.get('applications')).toEqual([undatedJob]);

  // A backup from before the field existed imports its history dated.
  storage.clear();
  await restoreJson(JSON.stringify({
    format: 'jobfill-backup', version: 1,
    applications: [{
      ...undatedJob,
      history: [{ status: 'applied', at: 1_000 }, { status: 'rejected', at: 5_000 }],
    }],
  }));
  const restored = (storage.get('applications') as Application[])[0]!;
  expect(restored.history).toEqual([{ status: 'applied', at: 1_000 }, { status: 'rejected', at: 5_000 }]);
  expect(restored.history[1]).not.toHaveProperty('undated');
});

it('sanitizes undated on restore to the allowed response statuses only', async () => {
  storage.set('applications', []);
  await restoreJson(JSON.stringify({
    format: 'jobfill-backup', version: 2,
    applications: [{
      id: 'restored-undated', ...localJob, status: 'rejected', appliedAt: 1_000, createdAt: 1_000, updatedAt: 5_000,
      notes: '',
      history: [
        { status: 'applied', at: 1_000, undated: true },
        { status: 'rejected', at: 5_000, undated: true },
      ],
    }],
    variants: [], variantLinks: {},
  }));
  const [restored] = storage.get('applications') as Application[];
  expect(restored?.history).toEqual([
    { status: 'applied', at: 1_000 },
    { status: 'rejected', at: 5_000, undated: true },
  ]);
});

const saved = (id: string, question: string, answer: string) => ({ id, question, answer, updatedAt: 1 });
const storedAnswers = () => (storage.get('answers') as { question: string; answer: string }[])
  .map(({ question, answer }) => ({ question, answer }));

it('keeps an answer learned from a submitted form while the dashboard edits and the side panel saves others', async () => {
  storage.set('answers', [saved('a', 'Notice period', '1 month'), saved('b', 'Salary', '60k')]);
  await Promise.all([
    learnAnswers([{ question: 'How did you hear about us?', answer: 'XING' }], 'Acme'),
    editAnswer({ kind: 'update', id: 'a', patch: { answer: '3 months' } }),
    editAnswer({ kind: 'set', id: 'b', question: 'Salary', answer: '65k' }),
  ]);
  expect(storedAnswers()).toEqual(expect.arrayContaining([
    { question: 'Notice period', answer: '3 months' },
    { question: 'Salary', answer: '65k' },
    { question: 'How did you hear about us?', answer: 'XING' },
  ]));
  expect(storedAnswers()).toHaveLength(3);
});

it('doesn’t bring back an answer deleted in the dashboard when another page edits it', async () => {
  storage.set('answers', [saved('a', 'Notice period', '1 month'), saved('b', 'Salary', '60k')]);
  await Promise.all([
    editAnswer({ kind: 'delete', id: 'a' }),
    editAnswer({ kind: 'update', id: 'a', patch: { question: 'Notice' } }),
  ]);
  expect(storedAnswers()).toEqual([{ question: 'Salary', answer: '60k' }]);
});

it('applies an answer saved in the side panel during a backup restore on top of the restored answers', async () => {
  storage.set('answers', [saved('old', 'Old question', 'old')]);
  const backup = JSON.stringify({ format: 'jobfill-backup', version: 1, answers: [saved('r', 'Notice period', '1 month')] });
  await duringCommit(
    () => editAnswer({ kind: 'set', id: 'new', question: 'Salary', answer: '60k' }),
    () => restoreJson(backup),
  );
  expect(storedAnswers()).toEqual([{ question: 'Salary', answer: '60k' }, { question: 'Notice period', answer: '1 month' }]);
});

it('keeps both a finished backup and a switch saved on the Settings page at the same moment', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(5000);
  storage.set('settings', { ...DEFAULT_SETTINGS, lastBackupAt: 1000 });
  await Promise.all([markBackedUp(), updateSettings({ autoBackup: false }), updateSettings({ dailyGoal: 9 })]);
  expect(storage.get('settings')).toEqual({ ...DEFAULT_SETTINGS, autoBackup: false, dailyGoal: 9, lastBackupAt: 5000 });
});

it('restores a backup’s settings but keeps when this browser last saved a backup, even one made during the restore', async () => {
  vi.spyOn(Date, 'now').mockReturnValue(5000);
  storage.set('settings', { ...DEFAULT_SETTINGS, lastBackupAt: 1000 });
  const backup = JSON.stringify({ format: 'jobfill-backup', version: 1, settings: { dailyGoal: 9, lastBackupAt: 1 } });
  await Promise.all([restoreJson(backup), markBackedUp()]);
  expect(storage.get('settings')).toEqual({ ...DEFAULT_SETTINGS, dailyGoal: 9, lastBackupAt: 5000 });

  vi.mocked(Date.now).mockReturnValue(6000);
  await Promise.all([markBackedUp(), restoreJson(backup)]);
  expect(storage.get('settings')).toEqual({ ...DEFAULT_SETTINGS, dailyGoal: 9, lastBackupAt: 6000 });
});

it('keeps the resume text in a backup and restores it, without queueing it for sync', async () => {
  storage.set('resumeText', 'TypeScript and React');
  storage.set('syncState', { url: 'https://jobs.example.com', generation: 'g', cursor: 0, queue: [] });
  const exported = await backupJson();
  storage.set('resumeText', 'Something newer');
  await restoreJson(exported);
  expect(storage.get('resumeText')).toBe('TypeScript and React');
  expect(JSON.stringify(storage.get('syncState'))).not.toContain('TypeScript');
});

it.each([
  ['an older backup without one', {}],
  ['a backup holding something that is not text', { resumeText: { nested: 'x' } }],
])('leaves the stored resume text alone when restoring %s', async (_name, extra) => {
  storage.set('resumeText', 'Typed by hand');
  await restoreJson(JSON.stringify({ format: 'jobfill-backup', version: 1, ...extra }));
  expect(storage.get('resumeText')).toBe('Typed by hand');
});

it('reads a damaged stored resume text as empty', async () => {
  storage.set('resumeText', 42);
  expect((await getAll()).resumeText).toBe('');
});

it('keeps Save the posting text on by default for stored settings from before it', async () => {
  storage.set('settings', { enabled: true, dailyGoal: 5 });
  expect((await getAll()).settings.savePostingText).toBe(true);
});

const experienceEntry = {
  title: 'Senior Frontend Engineer', company: 'Acme GmbH', location: 'Hamburg',
  startMonth: '2021-03', endMonth: '', current: true, description: 'Built the design system.',
};
const educationEntry = {
  school: 'Universität Hamburg', degree: 'Master of Science', field: 'Informatik',
  startMonth: '2015-10', endMonth: '2017-09', years: '', grade: '1.3',
};

it('saves work history sanitized and keeps both lists when updating one', async () => {
  await updateWorkHistory({ experience: [experienceEntry, { ...experienceEntry, title: '', company: '  ' }] });
  await updateWorkHistory({ education: [educationEntry] });
  await updateWorkHistory({ experience: [{ ...experienceEntry, endMonth: '2024-01' }, { ...experienceEntry, title: 'x'.repeat(500), company: 'Acme', location: '', startMonth: '', endMonth: '', current: false, description: '' }] });
  expect(storage.get('experience')).toEqual([
    { ...experienceEntry, endMonth: '' },
    { title: 'x'.repeat(120), company: 'Acme', location: '', startMonth: '', endMonth: '', current: false, description: '' },
  ]);
  expect(storage.get('education')).toEqual([educationEntry]);
  expect((await getAll())).toMatchObject({ experience: storage.get('experience'), education: [educationEntry] });
});

it('starts with empty work history when nothing is stored', async () => {
  expect(await getAll()).toMatchObject({ experience: [], education: [] });
});

it('includes work history in a backup and restores it without queueing it for sync', async () => {
  storage.set('experience', [experienceEntry]);
  storage.set('education', [educationEntry]);
  storage.set('syncState', { url: 'https://jobs.example.com', generation: 'g', cursor: 0, queue: [] });
  const exported = await backupJson();
  expect(JSON.parse(exported)).toMatchObject({ experience: [experienceEntry], education: [educationEntry] });
  storage.set('experience', []);
  storage.set('education', []);
  await restoreJson(exported);
  expect(storage.get('experience')).toEqual([experienceEntry]);
  expect(storage.get('education')).toEqual([educationEntry]);
  expect(JSON.stringify(storage.get('syncState'))).not.toContain('Acme GmbH');
});

it('replaces work history on restore and restores empty history from an older backup', async () => {
  storage.set('experience', [experienceEntry]);
  storage.set('education', [educationEntry]);
  await restoreJson(JSON.stringify({ format: 'jobfill-backup', version: 1, profile: { firstName: 'Lena' } }));
  expect(storage.get('experience')).toEqual([]);
  expect(storage.get('education')).toEqual([]);
});

it('sanitizes work history from a restored backup', async () => {
  const backup = JSON.stringify({
    format: 'jobfill-backup', version: 1,
    experience: [{ ...experienceEntry, title: ' x '.repeat(200), extra: 'drop' }, 7, { title: '' }, ...Array.from({ length: 25 }, (_, i) => ({ title: `Job ${i}` }))],
    education: [{ ...educationEntry, degree: 'MSc', endMonth: 'not a month' }],
  });
  await restoreJson(backup);
  const experience = storage.get('experience') as { title: string; extra?: string }[];
  expect(experience).toHaveLength(20);
  expect(experience[0]).toMatchObject({ title: ' x '.repeat(200).trim().slice(0, 120).trimEnd() });
  expect(experience[0]?.extra).toBeUndefined();
  expect(storage.get('education')).toEqual([{ ...educationEntry, degree: 'MSc', endMonth: '' }]);
});

it('keeps the seen and notified notification lists out of backups and restores', async () => {
  storage.set('waitingNotifications', {
    url: 'https://jobs.example.com', generation: 'g',
    events: [{ id: 'event-hash', type: 'reply', kind: 'rejected', company: 'Acme', title: 'Developer', at: 1 }], total: 1,
  });
  storage.set('notificationSeen', ['seen-hash']);
  storage.set('notificationNotified', ['notified-hash']);
  const exported = await backupJson();
  expect(exported).not.toMatch(/waitingNotifications|notificationSeen|notificationNotified|event-hash|Acme/);

  await restoreJson(JSON.stringify({
    format: 'jobfill-backup', version: 1, applications: [], notificationSeen: ['imported'], notificationNotified: ['imported'],
  }));
  expect(storage.get('notificationSeen')).toEqual(['seen-hash']);
  expect(storage.get('notificationNotified')).toEqual(['notified-hash']);
  expect(storage.get('waitingNotifications')).toMatchObject({ total: 1 });
});

const jobAt = (company: string) => ({ company, title: 'Developer', location: '', url: '', urlKey: '', source: '' });

const pdfFile = (name = 'cv-en.pdf'): Resume => {
  const dataUrl = `data:application/pdf;base64,${Buffer.from(name).toString('base64')}`;
  return { name, type: 'application/pdf', size: dataUrlBytes(dataUrl) ?? 0, dataUrl };
};

const variantRecord = (over: Partial<ResumeVariant> = {}): ResumeVariant => ({
  id: crypto.randomUUID(), name: 'Backend, English', fileName: 'cv-en.pdf', type: 'application/pdf',
  size: 10, createdAt: 1, updatedAt: 1, ...over,
});

const storedLinks = () => storage.get('variantLinks') as Record<string, VariantLink>;

/** Every key removed from here on, so a test can see that a refused restore deleted no data. */
function removals(): string[] {
  const removed: string[] = [];
  const drop = storage.delete.bind(storage);
  vi.spyOn(storage, 'delete').mockImplementation((key) => {
    removed.push(key);
    return drop(key);
  });
  return removed;
}

const backupV2 = (data: Record<string, unknown>) => JSON.stringify({ format: 'jobfill-backup', version: 2, ...data });

/** One variant as a v2 backup nests it: metadata with its file, sizes measured from the file. */
function exportedVariant(over: Record<string, unknown> = {}) {
  const file = pdfFile();
  return {
    id: crypto.randomUUID(), name: 'Backend, English', fileName: 'cv-en.pdf', type: 'application/pdf',
    size: file.size, createdAt: 1, updatedAt: 1, deletedAt: null, file, ...over,
  };
}

it('keeps getAll and useStore reads free of resume and cover-letter bytes', async () => {
  const resume = pdfFile('cv.pdf');
  const coverLetter = pdfFile('letter.pdf');
  storage.set('resume', { name: resume.name, type: resume.type, size: resume.size, updatedAt: 5 });
  storage.set('resumeFile', resume);
  storage.set('coverLetter', { name: coverLetter.name, type: coverLetter.type, size: coverLetter.size, updatedAt: 6 });
  storage.set('coverLetterFile', coverLetter);
  const reads: string[] = [];
  state.beforeGet = async (keys) => {
    if (Array.isArray(keys)) reads.push(...keys);
  };
  const data = await getAll();
  expect(reads).not.toContain('resumeFile');
  expect(reads).not.toContain('coverLetterFile');
  expect(JSON.stringify(data)).not.toContain(resume.dataUrl);
  expect(JSON.stringify(data)).not.toContain(coverLetter.dataUrl);
  expect(data.resume).toMatchObject({ name: 'cv.pdf', type: 'application/pdf', size: resume.size });
  expect(data.coverLetter).toMatchObject({ name: 'letter.pdf', type: 'application/pdf', size: coverLetter.size });
  expect(await getDocumentFile('resume')).toEqual(resume);
  expect(await getDocumentFile('coverLetter')).toEqual(coverLetter);
});

it('migrates legacy inline resume and cover-letter blobs without losing bytes or rewriting again', async () => {
  const resume = pdfFile('legacy.pdf');
  const coverLetter = pdfFile('legacy-letter.pdf');
  storage.set('resume', resume);
  storage.set('coverLetter', coverLetter);
  const data = await getAll();
  expect(data.resume).toMatchObject({ name: 'legacy.pdf', type: 'application/pdf', size: resume.size, updatedAt: expect.any(Number) });
  expect(data.resume).not.toHaveProperty('dataUrl');
  expect(data.coverLetter).not.toHaveProperty('dataUrl');
  expect(storage.get('resume')).not.toHaveProperty('dataUrl');
  expect(storage.get('coverLetter')).not.toHaveProperty('dataUrl');
  expect(storage.get('resumeFile')).toEqual(resume);
  expect(storage.get('coverLetterFile')).toEqual(coverLetter);
  expect(await getDocumentFile('resume')).toEqual(resume);
  expect(await getDocumentFile('coverLetter')).toEqual(coverLetter);
  writes.length = 0;
  await getAll();
  expect(writes).toEqual([]);
});

it('leaves a newer document file alone when migrating a stale legacy value beside it', async () => {
  const legacy = pdfFile('old.pdf');
  const fresh = pdfFile('new.pdf');
  storage.set('resume', legacy);
  storage.set('resumeFile', fresh);
  const data = await getAll();
  expect(storage.get('resumeFile')).toEqual(fresh);
  expect(data.resume).toMatchObject({ name: 'new.pdf', size: fresh.size });
  expect(storage.get('resume')).not.toHaveProperty('dataUrl');
});

it('keeps the legacy document when migration cannot write, and migrates it on the next read', async () => {
  const resume = pdfFile('pending.pdf');
  storage.set('resume', resume);
  state.failSet = true;
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const data = await getAll();
  expect(data.resume).toMatchObject({ name: 'pending.pdf', size: resume.size });
  expect(data.resume).not.toHaveProperty('dataUrl');
  expect(storage.get('resume')).toEqual(resume);
  expect(logged).toHaveBeenCalled();
  state.failSet = false;
  await getAll();
  expect(storage.get('resumeFile')).toEqual(resume);
  expect(storage.get('resume')).not.toHaveProperty('dataUrl');
});

it('saves, replaces and removes documents as metadata plus a separate file key', async () => {
  const resume = pdfFile('cv.pdf');
  await saveResume(resume);
  expect(storage.get('resume')).toMatchObject({ name: 'cv.pdf', type: 'application/pdf', size: resume.size });
  expect(storage.get('resume')).not.toHaveProperty('dataUrl');
  expect(storage.get('resumeFile')).toEqual(resume);
  const replacement = pdfFile('cv-v2.pdf');
  await saveResume(replacement);
  expect(JSON.stringify(storage.get('resume'))).not.toContain('JVBERi');
  expect(storage.get('resumeFile')).toEqual(replacement);
  await saveCoverLetter(pdfFile('letter.pdf'));
  expect(storage.get('coverLetterFile')).toEqual(pdfFile('letter.pdf'));
  await saveResume(null);
  expect(storage.get('resume')).toBeNull();
  expect(storage.has('resumeFile')).toBe(false);
});

it('round-trips inline and split documents through backups, and removes old bytes on a null restore', async () => {
  const resume = pdfFile('cv.pdf');
  const coverLetter = pdfFile('letter.pdf');
  await saveResume(resume);
  await saveCoverLetter(coverLetter);
  const exported = JSON.parse(await backupJson());
  expect(exported.resume).toEqual(resume);
  expect(exported.coverLetter).toEqual(coverLetter);
  expect(JSON.stringify((await getAll()).resume)).not.toContain(resume.dataUrl);

  storage.clear();
  await restoreJson(JSON.stringify(exported));
  expect(storage.get('resume')).toMatchObject({ name: 'cv.pdf', type: 'application/pdf', size: resume.size });
  expect(storage.get('resume')).not.toHaveProperty('dataUrl');
  expect(storage.get('resumeFile')).toEqual(resume);
  expect(storage.get('coverLetterFile')).toEqual(coverLetter);

  // An older backup stores the document inline in the shape key; restore still splits it.
  storage.clear();
  await restoreJson(JSON.stringify({
    format: 'jobfill-backup', version: 2, profile: {}, resume: pdfFile('inline.pdf'), coverLetter: null, applications: [],
  }));
  expect(storage.get('resume')).toMatchObject({ name: 'inline.pdf' });
  expect(storage.get('resume')).not.toHaveProperty('dataUrl');
  expect(storage.get('resumeFile')).toEqual(pdfFile('inline.pdf'));

  await restoreJson(JSON.stringify({
    format: 'jobfill-backup', version: 2, profile: {}, resume: null, coverLetter: null, applications: [],
  }));
  expect(storage.get('resume')).toBeNull();
  expect(storage.has('resumeFile')).toBe(false);
  expect(storage.has('coverLetterFile')).toBe(false);
  expect(storage.get('pendingRemovals')).toEqual([]);
});

it('records the variant the owner picked together with the application', async () => {
  const variant = variantRecord();
  storage.set('variants', [variant]);
  const app = await recordJob(jobAt('Acme'), 'applied', variant.id);
  expect(storedLinks()).toEqual({
    [app.id]: { variantId: variant.id, at: expect.any(Number), source: 'chosen', corrections: [] },
  });
  // One write: the job and its link can't disagree about what was applied.
  expect(writes.some((items) => 'applications' in items && 'variantLinks' in items)).toBe(true);
});

it('writes neither the application nor its link when the job write fails', async () => {
  const variant = variantRecord();
  storage.set('variants', [variant]);
  state.failSet = true;
  await expect(recordJob(jobAt('Acme'), 'applied', variant.id)).rejects.toThrow('Storage is full');
  expect(storage.has('applications')).toBe(false);
  expect(storage.has('variantLinks')).toBe(false);
});

it('defaults an application recorded without a choice to the variant of the most recent link', async () => {
  const chosen = variantRecord({ name: 'Backend' });
  storage.set('variants', [chosen]);
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const first = await recordJob(jobAt('Acme'), 'applied', chosen.id);
  now.mockReturnValue(2000);
  const second = await recordJob(jobAt('Beta'), 'applied');
  expect(storedLinks()[first.id]).toMatchObject({ variantId: chosen.id, source: 'chosen' });
  expect(storedLinks()[second.id]).toEqual({ variantId: chosen.id, at: 2000, source: 'default', corrections: [] });
});

it('replaces an assumed link when the owner picks a variant for the same job later', async () => {
  const assumed = variantRecord({ name: 'Backend' });
  const picked = variantRecord({ name: 'Frontend' });
  storage.set('variants', [assumed, picked]);
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  const saved = await recordJob(jobAt('Acme'), 'saved');
  expect(storedLinks()[saved.id]).toMatchObject({ variantId: assumed.id, source: 'default' });
  vi.mocked(Date.now).mockReturnValue(2000);
  await recordJob(jobAt('Acme'), 'filled', picked.id);
  expect(storedLinks()[saved.id]).toEqual({ variantId: picked.id, at: 2000, source: 'chosen', corrections: [] });
});

it('keeps the chosen link when a later fill of the same job picks nothing', async () => {
  const picked = variantRecord({ name: 'Backend' });
  storage.set('variants', [picked]);
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  const saved = await recordJob(jobAt('Acme'), 'saved', picked.id);
  vi.mocked(Date.now).mockReturnValue(2000);
  await recordJob(jobAt('Acme'), 'filled');
  expect(storedLinks()[saved.id]).toEqual({
    variantId: picked.id, at: 1000, source: 'chosen', corrections: [],
  });
});

it('keeps the link an application was first given when the same job is recorded again', async () => {
  const chosen = variantRecord();
  storage.set('variants', [chosen]);
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  const filled = await recordJob(jobAt('Acme'), 'filled', chosen.id);
  vi.mocked(Date.now).mockReturnValue(2000);
  const applied = await recordJob(jobAt('Acme'), 'applied');
  expect(applied.id).toBe(filled.id);
  expect(applied.status).toBe('applied');
  expect(storedLinks()).toEqual({
    [filled.id]: { variantId: chosen.id, at: 1000, source: 'chosen', corrections: [] },
  });
});

it('records the application without a link when the picked variant is gone', async () => {
  storage.set('variants', [variantRecord()]);
  const app = await recordJob(jobAt('Acme'), 'applied', crypto.randomUUID());
  expect(app.company).toBe('Acme');
  expect(storage.has('variantLinks')).toBe(false);
});

it('leaves jobs that already exist, and jobs added without a fill, unlinked', async () => {
  const variant = variantRecord();
  storage.set('variants', [variant]);
  const past = await addApplication({
    id: crypto.randomUUID(), ...jobAt('Past'), status: 'applied', appliedAt: 1, createdAt: 1, updatedAt: 1,
    notes: '', history: [{ status: 'applied', at: 1 }],
  });
  const recorded = await recordJob(jobAt('Acme'), 'applied');
  expect(Object.keys(storedLinks())).toEqual([recorded.id]);
  expect(storedLinks()[past.id]).toBeUndefined();
});

it('leaves an application that was already sent unlinked when its form is filled again', async () => {
  const variant = variantRecord();
  storage.set('variants', [variant]);
  await addApplication({
    id: crypto.randomUUID(), ...jobAt('Acme'), status: 'applied', appliedAt: 1, createdAt: 1, updatedAt: 1,
    notes: '', history: [{ status: 'applied', at: 1 }],
  });
  await recordJob(jobAt('Acme'), 'filled');
  expect(storage.has('variantLinks')).toBe(false);
});

it('moves a corrected link and keeps its trail without touching the job', async () => {
  const first = variantRecord({ name: 'Backend' });
  const second = variantRecord({ name: 'Frontend' });
  storage.set('variants', [first, second]);
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  const app = await recordJob(jobAt('Acme'), 'applied', first.id);
  const before = structuredClone(storage.get('applications'));

  vi.mocked(Date.now).mockReturnValue(2000);
  await correctVariantLink(app.id, second.id);

  expect(storedLinks()[app.id]).toEqual({
    variantId: second.id, at: 1000, source: 'chosen',
    corrections: [{ from: first.id, to: second.id, at: 2000 }],
  });
  // The status timeline and the job's own timestamps are what Analytics counts; a correction isn't a status.
  expect(storage.get('applications')).toEqual(before);
});

it('leaves another application’s link alone when one is corrected', async () => {
  const first = variantRecord({ name: 'Backend' });
  const second = variantRecord({ name: 'Frontend' });
  storage.set('variants', [first, second]);
  const a = await recordJob(jobAt('Acme'), 'applied', first.id);
  const b = await recordJob(jobAt('Beta'), 'applied', second.id);
  const bBefore = structuredClone(storedLinks()[b.id]);

  vi.spyOn(Date, 'now').mockReturnValue(9000);
  await correctVariantLink(a.id, second.id);

  expect(storedLinks()[a.id]).toMatchObject({ variantId: second.id });
  expect(storedLinks()[b.id]).toEqual(bBefore);
});

it('appends nothing when a correction repeats the variant already recorded', async () => {
  const variant = variantRecord();
  storage.set('variants', [variant]);
  const app = await recordJob(jobAt('Acme'), 'applied', variant.id);
  await correctVariantLink(app.id, variant.id);
  expect(storedLinks()[app.id]).toEqual({
    variantId: variant.id, at: expect.any(Number), source: 'chosen', corrections: [],
  });
});

it('ignores a correction for an application or a variant that isn’t there', async () => {
  const variant = variantRecord();
  storage.set('variants', [variant]);
  const app = await recordJob(jobAt('Acme'), 'applied', variant.id);
  const before = structuredClone(storedLinks());
  writes.length = 0;
  await correctVariantLink(crypto.randomUUID(), variant.id);
  await correctVariantLink(app.id, crypto.randomUUID());
  expect(storedLinks()).toEqual(before);
  expect(writes).toHaveLength(0);
});

it('drops an application’s link when the application is deleted', async () => {
  const variant = variantRecord();
  storage.set('variants', [variant]);
  const app = await recordJob(jobAt('Acme'), 'applied', variant.id);
  await deleteApplication(app.id);
  expect(storage.get('variantLinks')).toEqual({});
});

it('round-trips two résumé variants, their files and their links through a backup', async () => {
  const backendFile = pdfFile('cv-en.pdf');
  const frontendFile = pdfFile('lebenslauf.pdf');
  const backend = variantRecord({ name: 'Backend, English', note: 'One page, no photo', size: backendFile.size });
  const frontend = variantRecord({ name: 'Frontend, German', size: frontendFile.size });
  storage.set('variants', [backend, frontend]);
  storage.set(`variant:${backend.id}`, backendFile);
  storage.set(`variant:${frontend.id}`, frontendFile);

  const now = vi.spyOn(Date, 'now').mockReturnValue(1000);
  const first = await recordJob(jobAt('Acme'), 'applied', backend.id);
  now.mockReturnValue(2000);
  const second = await recordJob(jobAt('Beta'), 'applied', frontend.id);
  now.mockReturnValue(3000);
  await correctVariantLink(second.id, backend.id);

  const text = await backupJson();
  const exported = JSON.parse(text);
  expect(exported.version).toBe(2);
  expect(exported.variants.map((variant: { id: string }) => variant.id)).toEqual([backend.id, frontend.id]);
  expect(exported.variants[0].deletedAt).toBeNull();
  expect(exported.variants[0].file.dataUrl).toBe(backendFile.dataUrl);
  expect(exported.variantLinks[second.id].corrections).toEqual([
    { from: frontend.id, to: backend.id, at: 3000 },
  ]);

  storage.clear();
  await expect(restoreJson(text)).resolves.toEqual({ applications: 2, answers: 0, variants: 2, links: 2 });
  expect(storage.get('variants')).toEqual([backend, frontend]);
  expect((storage.get(`variant:${backend.id}`) as Resume).dataUrl).toBe(backendFile.dataUrl);
  expect((storage.get(`variant:${frontend.id}`) as Resume).dataUrl).toBe(pdfFile('lebenslauf.pdf').dataUrl);
  expect(storedLinks()[first.id]).toMatchObject({ variantId: backend.id, source: 'chosen', corrections: [] });
  expect(storedLinks()[second.id]).toEqual({
    variantId: backend.id, at: 2000, source: 'chosen',
    corrections: [{ from: frontend.id, to: backend.id, at: 3000 }],
  });

  // The default after a restore is still the variant of the most recent link.
  now.mockReturnValue(4000);
  const third = await recordJob(jobAt('Gamma'), 'applied');
  expect(storedLinks()[third.id]).toEqual({ variantId: backend.id, at: 4000, source: 'default', corrections: [] });
});

it('restores a v1 backup without inventing a variant, and drops bytes it didn’t bring', async () => {
  const orphan = variantRecord();
  storage.set('variants', [orphan]);
  storage.set(`variant:${orphan.id}`, pdfFile());

  const text = backupFile([{ id: 'job-1', ...jobAt('Acme'), status: 'applied', appliedAt: 5, createdAt: 1, updatedAt: 5, notes: '', history: [] }]);
  await expect(restoreJson(text)).resolves.toEqual({ applications: 1, answers: 0, variants: 0, links: 0 });
  expect(storage.get('variants')).toEqual([]);
  expect(storage.get('variantLinks')).toEqual({});
  expect(storage.has(`variant:${orphan.id}`)).toBe(false);

  const unversioned = JSON.stringify({ format: 'jobfill-backup', profile: { firstName: 'Lena' } });
  await expect(restoreJson(unversioned)).resolves.toEqual({ applications: 0, answers: 0, variants: 0, links: 0 });
  expect(storage.get('profile')).toEqual({ firstName: 'Lena' });
});

/** A store with something in every place a restore could clear. */
function populate() {
  const variant = variantRecord({ name: 'Kept CV' });
  storage.set('profile', { firstName: 'Old' });
  storage.set('resume', pdfFile('legacy.pdf'));
  storage.set('answers', [saved('a', 'Notice period', '1 month')]);
  storage.set('applications', [{ id: 'job-1' }]);
  storage.set('variants', [variant]);
  storage.set(`variant:${variant.id}`, pdfFile());
  storage.set('variantLinks', { 'job-1': { variantId: variant.id, at: 1, source: 'chosen', corrections: [] } });
  return structuredClone(Object.fromEntries(storage));
}

/** Staged restore parts are the only thing a refused restore may write, and it takes them away again. */
function expectUntouched(before: Record<string, unknown>, removed: string[]) {
  const now = Object.fromEntries(storage);
  delete now.pendingRemovals;
  expect(now).toEqual(before);
  expect(writes.flatMap(Object.keys).filter((key) => !key.startsWith('restore:') && key !== 'pendingRemovals')).toEqual([]);
  expect(removed.filter((key) => !key.startsWith('restore:'))).toEqual([]);
}

const refusedBackups: [string, Record<string, unknown>, RegExp][] = [
  ['version null', { version: null }, /doesn’t recognise/],
  ['version "1"', { version: '1' }, /doesn’t recognise/],
  ['version "2"', { version: '2' }, /doesn’t recognise/],
  ['version "3"', { version: '3' }, /doesn’t recognise/],
  ['version 0', { version: 0 }, /doesn’t recognise/],
  ['version 1.5', { version: 1.5 }, /doesn’t recognise/],
  ['version true', { version: true }, /doesn’t recognise/],
  ['version 3', { version: 3 }, /newer izipply/],
  ['applications null', { version: 2, applications: null }, /nothing was changed/],
  ['applications a number', { version: 2, applications: 5 }, /nothing was changed/],
  ['answers null', { version: 2, answers: null }, /nothing was changed/],
  ['answers an object', { version: 2, answers: {} }, /nothing was changed/],
  ['variants null', { version: 2, variants: null }, /nothing was changed/],
  ['variants an object', { version: 2, variants: {} }, /nothing was changed/],
  ['variantLinks null', { version: 2, variantLinks: null }, /nothing was changed/],
  ['variantLinks an array', { version: 2, variantLinks: [] }, /nothing was changed/],
];

it.each(refusedBackups)('refuses a backup with %s and neither writes nor removes anything', async (_name, data, message) => {
  const before = populate();
  writes.length = 0;
  const removed = removals();
  await expect(restoreJson(JSON.stringify({ format: 'jobfill-backup', ...data }))).rejects.toThrow(message);
  expectUntouched(before, removed);
});

it.each([
  ['a plain data URL', 'data:text/plain,abc', 2],
  ['a payload outside the alphabet', 'data:application/pdf;base64,AB*=', 2],
  ['missing padding', 'data:application/pdf;base64,AAA', 2],
  ['padding in the middle', 'data:application/pdf;base64,AA==AAAA', 4],
  ['too much padding', 'data:application/pdf;base64,A===', 1],
  ['stray bits before the padding', 'data:application/pdf;base64,AB==', 1],
  ['whitespace', 'data:application/pdf;base64,AAAA AAAA', 6],
  ['no media type', 'data:;base64,AAAA', 3],
])('refuses a variant file with %s and leaves storage as it was', async (_name, dataUrl, size) => {
  const before = populate();
  writes.length = 0;
  const removed = removals();
  const variant = exportedVariant({ size, file: { name: 'cv.pdf', type: 'application/pdf', size, dataUrl } });
  await expect(restoreJson(backupV2({ variants: [variant] }))).rejects.toThrow(/nothing was changed/i);
  expectUntouched(before, removed);
});

it('refuses damaged variant data and writes nothing', async () => {
  storage.set('profile', { firstName: 'Old' });
  const good = exportedVariant();
  const cases: Record<string, unknown>[] = [
    { variants: [{ ...good, id: 'not-a-uuid' }] },
    { variants: [{ ...good, name: 'x'.repeat(61) }] },
    { variants: [{ ...good, note: 'x'.repeat(501) }] },
    // The file's bytes are the truth: three of them, declared as one.
    { variants: [{ ...good, size: 1, file: { ...good.file, size: 1 } }] },
    // The two declarations of size disagree with each other.
    { variants: [{ ...good, size: Number(good.size) + 1 }] },
    { variants: [{ ...good, file: { ...good.file, size: Number(good.size) + 1 } }] },
    { variants: [{ ...good, file: { ...pdfFile(), dataUrl: `data:application/pdf;base64,${'A'.repeat(MAX_VARIANT_DATA_URL)}` } }] },
    { variants: [{ ...good, file: undefined }] },
    { variants: [good, good] },
    { variants: Array.from({ length: MAX_VARIANTS + 1 }, () => exportedVariant()) },
    { variantLinks: { [crypto.randomUUID()]: { variantId: 'v', at: 1, source: 'guessed', corrections: [] } } },
    { variantLinks: { [crypto.randomUUID()]: { variantId: 'v', at: 1, source: 'chosen', corrections: Array.from({ length: 21 }, () => ({ to: 'v', at: 1 })) } } },
  ];
  for (const data of cases) {
    await expect(restoreJson(backupV2(data))).rejects.toThrow(/nothing was changed/i);
    expect(storage.get('profile')).toEqual({ firstName: 'Old' });
    expect(storage.has('applications')).toBe(false);
    expect(storage.has('variants')).toBe(false);
    expect(storage.has('variantLinks')).toBe(false);
  }
});

it('exports a tombstone’s name without its bytes, even when some are still in storage', async () => {
  const deleted = variantRecord({ name: 'Old CV', size: 1000, deletedAt: 5000 });
  storage.set('variants', [deleted]);
  storage.set(`variant:${deleted.id}`, pdfFile());
  const exported = JSON.parse(await backupJson());
  expect(exported.variants).toEqual([{ ...deleted, deletedAt: 5000 }]);
});

it('restores a tombstone as a tombstone: the name survives and the bytes stay gone', async () => {
  const deleted = variantRecord({ name: 'Old CV', deletedAt: 5000 });
  const text = backupV2({
    variants: [{ ...deleted, deletedAt: 5000 }],
    variantLinks: { 'app-1': { variantId: deleted.id, at: 100, source: 'chosen', corrections: [] } },
  });
  await expect(restoreJson(text)).resolves.toEqual({ applications: 0, answers: 0, variants: 1, links: 1 });
  expect(storage.get('variants')).toEqual([{ ...deleted, deletedAt: 5000 }]);
  expect(storage.has(`variant:${deleted.id}`)).toBe(false);
});

it('keeps a link whose variant is missing from the backup', async () => {
  const appId = crypto.randomUUID();
  const text = backupV2({
    variants: [],
    variantLinks: { [appId]: { variantId: 'gone', at: 100, source: 'chosen', corrections: [{ to: 'gone', at: 100 }] } },
  });
  await expect(restoreJson(text)).resolves.toMatchObject({ variants: 0, links: 1 });
  expect(storedLinks()[appId]).toEqual({
    variantId: 'gone', at: 100, source: 'chosen', corrections: [{ to: 'gone', at: 100 }],
  });
  expect(lastVariant([], storedLinks())).toBeUndefined();
});

it('writes a restored backup in one set, jobs, variants, files and links together', async () => {
  const file = pdfFile();
  const variant = exportedVariant({ file });
  const app = {
    id: crypto.randomUUID(), ...jobAt('Acme'), status: 'applied', appliedAt: 5, createdAt: 1, updatedAt: 5,
    notes: '', history: [{ status: 'applied', at: 5 }],
  };
  const link = { variantId: String(variant.id), at: 6, source: 'chosen', corrections: [] };
  await expect(restoreJson(backupV2({ applications: [app], variants: [variant], variantLinks: { [app.id]: link } })))
    .resolves.toEqual({ applications: 1, answers: 0, variants: 1, links: 1 });
  const commits = writes.filter((items) => 'applications' in items);
  expect(commits).toHaveLength(1);
  expect(Object.keys(commits[0] ?? {}).sort()).toEqual([
    'answers', 'applications', 'coverLetter', 'education', 'experience', 'pendingRemovals', 'profile', 'resume', 'settings',
    'variants', 'variantLinks', `variant:${variant.id}`,
  ].sort());
  // Everything else the restore wrote was a staged part or the list of keys still to delete.
  expect(writes.filter((items) => items !== commits[0]).flatMap(Object.keys)
    .filter((key) => !key.startsWith('restore:') && key !== 'pendingRemovals')).toEqual([]);
  expect([...storage.keys()].filter((key) => key.startsWith('restore:'))).toEqual([]);
});

it('does not restore variants or links from a version 1 file', async () => {
  const good = exportedVariant();
  const text = JSON.stringify({
    format: 'jobfill-backup',
    version: 1,
    variants: [good],
    variantLinks: { 'app-1': { variantId: String(good.id), at: 1, source: 'chosen', corrections: [] } },
  });
  await expect(restoreJson(text)).resolves.toEqual({ applications: 0, answers: 0, variants: 0, links: 0 });
  expect(storage.get('variants')).toEqual([]);
  expect(storage.get('variantLinks')).toEqual({});
  expect(storage.has(`variant:${good.id}`)).toBe(false);
});

it('exports a live variant whose bytes are gone as a tombstone, and restores it', async () => {
  const lost = variantRecord({ name: 'Lost CV' });
  storage.set('variants', [lost]);
  const exported = JSON.parse(await backupJson());
  const [variant] = exported.variants as { file?: unknown; deletedAt: number }[];
  if (!variant) throw new Error('Expected the variant in the backup');
  // The alternative is a backup this same version refuses, which is no backup at all.
  expect(variant.file).toBeUndefined();
  expect(typeof variant.deletedAt).toBe('number');

  storage.clear();
  await expect(restoreJson(JSON.stringify(exported))).resolves.toMatchObject({ variants: 1 });
  const [restored] = storage.get('variants') as ResumeVariant[];
  expect(restored).toMatchObject({ id: lost.id, name: 'Lost CV' });
  expect(restored?.deletedAt).toBe(variant.deletedAt);
  expect(storage.has(`variant:${lost.id}`)).toBe(false);
});

it('keeps a restore that succeeded when the replaced files can’t be removed, and removes them next time', async () => {
  const old = variantRecord({ name: 'Old CV' });
  storage.set('variants', [old]);
  storage.set(`variant:${old.id}`, pdfFile());
  state.failRemove = true;
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const freshFile = pdfFile('new.pdf');
  const fresh = exportedVariant({ name: 'New CV', file: freshFile, size: freshFile.size });
  await expect(restoreJson(backupV2({ variants: [fresh] }))).resolves.toMatchObject({ variants: 1 });
  expect(storage.has(`variant:${fresh.id}`)).toBe(true);
  expect(logged).toHaveBeenCalledWith(expect.stringContaining('try again'), expect.anything());
  expect(storage.get('pendingRemovals')).toContain(`variant:${old.id}`);

  state.failRemove = false;
  await cleanUpStorage();
  expect([...storage.keys()].filter((key) => key.startsWith('restore:'))).toEqual([]);
  expect(storage.has(`variant:${old.id}`)).toBe(false);
  expect(storage.has(`variant:${fresh.id}`)).toBe(true);
  expect(storage.get('pendingRemovals')).toEqual([]);
});

it('never removes a file that is in use again by the time the removal is retried', async () => {
  const file = pdfFile();
  const variant = exportedVariant({ file });
  storage.set('variants', [variant]);
  storage.set(`variant:${variant.id}`, file);
  storage.set('pendingRemovals', [`variant:${variant.id}`]);
  await cleanUpStorage();
  expect(storage.get(`variant:${variant.id}`)).toEqual(file);
  expect(storage.get('pendingRemovals')).toEqual([]);
});

it('clears the parts of an abandoned restore when the next one starts, or at startup', async () => {
  const part = { kind: 'text', text: '{}' } as const;
  const stage = (restoreId: string) => handleRestoreMessage({ type: 'restore-part', restoreId, index: 0, part });
  storage.set('profile', { firstName: 'Old' });
  await stage('first');
  expect(storage.has('restore:first:0')).toBe(true);
  expect(storage.has('restore:first:base')).toBe(true);
  await stage('second');
  expect(storage.has('restore:first:0')).toBe(false);
  expect(storage.has('restore:first:base')).toBe(false);
  await expect(handleRestoreMessage({ type: 'restore-commit', restoreId: 'first', parts: 1 }))
    .resolves.toEqual({ ok: false, error: expect.stringContaining('interrupted') });
  await cleanUpStorage();
  expect(storage.has('restore:second:0')).toBe(false);
  expect(storage.has('restore:second:base')).toBe(false);
  expect(storage.get('profile')).toEqual({ firstName: 'Old' });
});

it('an old restore abort cannot discard a newer restore’s staged parts', async () => {
  const part = { kind: 'text', text: '{}' } as const;
  const stage = (restoreId: string) => handleRestoreMessage({ type: 'restore-part', restoreId, index: 0, part });
  await stage('old-restore');
  await stage('new-restore');
  await handleRestoreMessage({ type: 'restore-abort', restoreId: 'old-restore' });
  expect(storage.has('restore:new-restore:0')).toBe(true);
  expect(storage.has('restore:new-restore:base')).toBe(true);
  await handleRestoreMessage({ type: 'restore-abort', restoreId: 'new-restore' });
  expect(storage.has('restore:new-restore:0')).toBe(false);
  expect(storage.has('restore:new-restore:base')).toBe(false);
  expect(storage.get('pendingRemovals')).toEqual([]);
});

it('variant cleanup does not sweep an active restore’s staged parts', async () => {
  const variant = variantRecord();
  storage.set('variants', [variant]);
  storage.set(`variant:${variant.id}`, pdfFile());
  await handleRestoreMessage({
    type: 'restore-part', restoreId: 'in-flight', index: 0, part: { kind: 'text', text: '{}' },
  });
  await editLocalVariant({ kind: 'delete', id: variant.id });
  expect(storage.has(`variant:${variant.id}`)).toBe(false);
  expect(storage.has('restore:in-flight:0')).toBe(true);
  expect(storage.has('restore:in-flight:base')).toBe(true);
  expect(storage.get('pendingRemovals')).toEqual(expect.arrayContaining(['restore:in-flight:0', 'restore:in-flight:base']));
  expect(storage.get('pendingRemovals')).not.toContain(`variant:${variant.id}`);
});

it.each([false, true])('restore with intervening variant delete %s keeps the staged parts and the deletion when the backup has no variants', async (interleave) => {
  const variant = variantRecord();
  storage.set('variants', [variant]);
  storage.set(`variant:${variant.id}`, pdfFile());
  storage.set('profile', { firstName: 'Original' });
  const commit = background['restore-commit']!;
  background['restore-commit'] = async (message) => {
    const staged = [...storage.keys()].filter((key) => key.startsWith('restore:')).sort();
    expect(staged.some((key) => key.startsWith(`restore:${String(message.restoreId)}:`))).toBe(true);
    if (interleave) {
      await editLocalVariant({ kind: 'delete', id: variant.id });
      expect([...storage.keys()].filter((key) => key.startsWith('restore:')).sort()).toEqual(staged);
    }
    return commit(message);
  };
  try {
    const counts = await restoreJson(backupV2({
      profile: { firstName: 'Test' }, applications: [], answers: [], variants: [], variantLinks: {},
    }));
    expect(counts).toEqual({ applications: 0, answers: 0, variants: 0, links: 0 });
  } finally {
    background['restore-commit'] = commit;
  }
  expect(storage.get('profile')).toEqual({ firstName: 'Test' });
  const variants = storage.get('variants') as ResumeVariant[];
  if (interleave) {
    expect(variants).toEqual([{ ...variant, deletedAt: expect.any(Number), updatedAt: expect.any(Number) }]);
    expect(storage.has(`variant:${variant.id}`)).toBe(false);
  } else {
    expect(variants).toEqual([]);
  }
  expect([...storage.keys()].filter((key) => key.startsWith('restore:'))).toEqual([]);
  expect(storage.get('pendingRemovals')).toEqual([]);
});

it.each([false, true])('restore with intervening variant delete %s refuses a backup that would bring the deleted variant back', async (interleave) => {
  const file = pdfFile('cv-en.pdf');
  const variant = variantRecord({ name: 'Backend, English', fileName: file.name, type: file.type, size: file.size });
  storage.set('variants', [variant]);
  storage.set(`variant:${variant.id}`, file);
  storage.set('profile', { firstName: 'Original' });
  storage.set('answers', [saved('a', 'Notice period', '1 month')]);
  const commit = background['restore-commit']!;
  background['restore-commit'] = async (message) => {
    const staged = [...storage.keys()].filter((key) => key.startsWith('restore:')).sort();
    expect(staged.some((key) => key.startsWith(`restore:${String(message.restoreId)}:`))).toBe(true);
    if (interleave) {
      await editLocalVariant({ kind: 'delete', id: variant.id });
      expect([...storage.keys()].filter((key) => key.startsWith('restore:')).sort()).toEqual(staged);
    }
    return commit(message);
  };
  let restoring: Promise<unknown>;
  try {
    restoring = restoreJson(backupV2({
      profile: { firstName: 'Test' },
      applications: [],
      answers: [{ id: 'r', question: 'Salary', answer: '60k', updatedAt: 1 }],
      variants: [exportedVariant({
        id: variant.id, name: variant.name, fileName: variant.fileName, type: variant.type,
        size: variant.size, createdAt: variant.createdAt, updatedAt: variant.updatedAt, file,
      })],
      variantLinks: {},
    }));
    if (interleave) {
      await expect(restoring).rejects.toThrow(/résumé variant changed during the restore, so nothing was changed/i);
    } else {
      await expect(restoring).resolves.toMatchObject({ applications: 0, variants: 1 });
    }
  } finally {
    background['restore-commit'] = commit;
  }
  if (interleave) {
    // The owner's newer deletion stays and nothing else changed; no removed bytes became live.
    expect(storage.get('profile')).toEqual({ firstName: 'Original' });
    expect(storage.get('answers')).toEqual([saved('a', 'Notice period', '1 month')]);
    expect(storage.get('variants')).toEqual([{ ...variant, deletedAt: expect.any(Number), updatedAt: expect.any(Number) }]);
    expect(storage.has(`variant:${variant.id}`)).toBe(false);
  } else {
    expect(storage.get('profile')).toEqual({ firstName: 'Test' });
    expect(storage.get('variants')).toEqual([{ ...variant, size: file.size }]);
    expect(storage.get(`variant:${variant.id}`)).toEqual(file);
    expect(writes.filter((items) => 'profile' in items)).toHaveLength(1);
  }
  expect([...storage.keys()].filter((key) => key.startsWith('restore:'))).toEqual([]);
  expect(storage.get('pendingRemovals')).toEqual([]);
});

it('keeps a variant added during a restore and its file', async () => {
  const addedFile = pdfFile('portfolio.pdf');
  storage.set('profile', { firstName: 'Old' });
  const commit = background['restore-commit']!;
  background['restore-commit'] = async (message) => {
    await editLocalVariant({ kind: 'add', name: 'Portfolio', file: addedFile });
    return commit(message);
  };
  try {
    await expect(restoreJson(backupV2({
      profile: { firstName: 'Test' }, applications: [], answers: [], variants: [], variantLinks: {},
    }))).resolves.toEqual({ applications: 0, answers: 0, variants: 0, links: 0 });
  } finally {
    background['restore-commit'] = commit;
  }
  expect(storage.get('profile')).toEqual({ firstName: 'Test' });
  const variants = storage.get('variants') as ResumeVariant[];
  expect(variants).toHaveLength(1);
  const kept = variants[0]!;
  expect(kept).toMatchObject({ name: 'Portfolio', fileName: 'portfolio.pdf', size: addedFile.size });
  expect(storage.get(`variant:${kept.id}`)).toEqual(addedFile);
  expect(storage.get('pendingRemovals')).toEqual([]);
});

it('cleans pending entries from an older version and commits a restore staged without a baseline', async () => {
  const gone = variantRecord();
  storage.set(`variant:${gone.id}`, pdfFile());
  const staged = JSON.stringify({
    format: 'jobfill-backup', version: 2, profile: { firstName: 'Lena' }, experience: [], education: [],
    resume: null, coverLetter: null, answers: [], applications: [], settings: {}, variants: [], variantLinks: {},
  });
  storage.set('restore:legacy:0', { kind: 'text', text: staged });
  storage.set('pendingRemovals', [`variant:${gone.id}`, 'restore:legacy:0']);
  await expect(handleRestoreMessage({ type: 'restore-commit', restoreId: 'legacy', parts: 1 }))
    .resolves.toMatchObject({ ok: true, counts: { variants: 0 } });
  expect(storage.get('profile')).toEqual({ firstName: 'Lena' });
  expect(storage.has(`variant:${gone.id}`)).toBe(false);
  expect(storage.has('restore:legacy:0')).toBe(false);
  expect(storage.get('pendingRemovals')).toEqual([]);
});

it('leaves the data alone and discards the staged parts when the final write fails', async () => {
  const before = populate();
  writes.length = 0;
  const removed = removals();
  const commit = background['restore-commit']!;
  background['restore-commit'] = (message) => {
    state.failSet = true;
    return commit(message);
  };
  try {
    await expect(restoreJson(backupV2({ variants: [exportedVariant()] }))).rejects.toThrow('Storage is full');
  } finally {
    background['restore-commit'] = commit;
    state.failSet = false;
  }
  expectUntouched(before, removed);
  expect([...storage.keys()].filter((key) => key.startsWith('restore:'))).toEqual([]);
});

it('sends each file on its own and cuts the rest into slices that keep emoji whole', () => {
  const file = pdfFile();
  const data = {
    profile: { firstName: '🙂'.repeat(20) }, experience: [], education: [], resume: file, coverLetter: file, answers: [],
    applications: [], settings: {}, variants: [exportedVariant({ file }), exportedVariant({ file })], variantLinks: {},
  };
  const parts = restoreParts(data, 7);
  expect(parts.filter((part) => part.kind === 'file').map((part) => part.slot))
    .toEqual(['resume', 'coverLetter', 0, 1]);
  const slices = parts.flatMap((part) => (part.kind === 'text' ? [part.text] : []));
  expect(slices.every((slice) => slice.length <= 7)).toBe(true);
  // A slice that split a surrogate pair would not survive the trip as UTF-8.
  expect(slices.every((slice) => Buffer.from(slice, 'utf8').toString('utf8') === slice)).toBe(true);
  const rest = JSON.parse(slices.join(''));
  expect(rest.profile).toEqual(data.profile);
  expect(rest.variants.every((variant: object) => !('file' in variant))).toBe(true);
});

it('exports what was stored at one moment, even when a restore lands during the export', async () => {
  const oldFile = pdfFile('old.pdf');
  const newFile = pdfFile('new-and-longer.pdf');
  const variant = variantRecord({ name: 'Old', size: oldFile.size });
  storage.set('variants', [variant]);
  storage.set(`variant:${variant.id}`, oldFile);
  const replacement = exportedVariant({ id: variant.id, name: 'New', size: newFile.size, file: newFile });
  const added = exportedVariant({ name: 'Added' });

  // The restore lands after the export read the list of variants and before it reads the rest.
  let landed = false;
  state.beforeGet = async (keys) => {
    if (landed || !Array.isArray(keys) || !keys.includes('variants')) return;
    landed = true;
    await restoreJson(backupV2({ variants: [replacement, added] }));
  };
  const text = await backupJson();
  expect(landed).toBe(true);
  expect(JSON.parse(text).variants.map((v: { name: string; file: Resume }) => [v.name, v.file.dataUrl])).toEqual([
    ['New', newFile.dataUrl], ['Added', pdfFile().dataUrl],
  ]);

  state.beforeGet = undefined;
  storage.clear();
  await expect(restoreJson(text)).resolves.toMatchObject({ variants: 2 });
  expect(storage.get(`variant:${variant.id}`)).toEqual(newFile);
});

it('reports a failed read instead of exporting part of the store, and exports on the next try', async () => {
  storage.set('variants', [variantRecord()]);
  state.failGet = true;
  await expect(backupJson()).rejects.toThrow('couldn’t be read');
  await expect(backupJson()).resolves.toContain('"version": 2');
});

it('treats a deletion time of 0 as deleted, before and after a round trip', async () => {
  const gone = variantRecord({ name: 'Gone', deletedAt: 0, size: 9 });
  const kept = variantRecord({ name: 'Kept', size: pdfFile().size });
  storage.set('variants', [gone, kept]);
  storage.set(`variant:${gone.id}`, pdfFile());
  storage.set(`variant:${kept.id}`, pdfFile());
  const text = await backupJson();
  storage.clear();
  await restoreJson(text);
  const variants = storage.get('variants') as ResumeVariant[];
  expect(variants).toEqual([gone, kept]);
  expect(storage.has(`variant:${gone.id}`)).toBe(false);
  expect(variantUsage(variants)).toEqual({ count: 1, bytes: kept.size });
  expect(lastVariant(variants, {})?.id).toBe(kept.id);
});

it('gives a deleted job’s link and corrections back to the job that replaces it, in one write', async () => {
  const first = variantRecord({ name: 'Backend' });
  const second = variantRecord({ name: 'Frontend' });
  storage.set('variants', [first, second]);
  const app = await recordJob(jobAt('Acme'), 'applied', first.id);
  await correctVariantLink(app.id, second.id);
  const link = structuredClone(storedLinks()[app.id]);

  const dropped = await deleteApplication(app.id);
  expect(dropped).toEqual(link);
  writes.length = 0;
  const back = await addApplication({ ...app, id: 'replacement' }, dropped);
  expect(storedLinks()).toEqual({ [back.id]: link });
  expect(writes).toHaveLength(1);
  expect(Object.keys(writes[0] ?? {}).sort()).toEqual(['applications', 'variantLinks']);
});

it('writes no link when the job brought back is already there again', async () => {
  const app = await recordJob(jobAt('Acme'), 'applied');
  await addApplication({ ...app, id: 'duplicate' }, { variantId: 'v', at: 1, source: 'chosen', corrections: [] });
  expect(storage.has('variantLinks')).toBe(false);
});

it('leaves links alone when a job is edited', async () => {
  const variant = variantRecord();
  storage.set('variants', [variant]);
  const app = await recordJob(jobAt('Acme'), 'saved');
  const link = structuredClone(storedLinks());
  writes.length = 0;
  await updateApplication(app.id, { status: 'applied', notes: 'sent' });
  expect(storedLinks()).toEqual(link);
  expect(writes.flatMap(Object.keys)).not.toContain('variantLinks');
});

it('assumes no variant for a résumé that isn’t one, and withdraws an earlier assumption', async () => {
  const picked = variantRecord({ name: 'Backend' });
  storage.set('variants', [picked]);
  // The fill attached the single saved résumé.
  await recordJob(jobAt('Acme'), 'filled', null);
  expect(storage.has('variantLinks')).toBe(false);
  // Submitted from another page, which doesn't know what was attached: the fill already settled it.
  await recordJob(jobAt('Acme'), 'applied');
  expect(storage.has('variantLinks')).toBe(false);

  const later = await recordJob(jobAt('Beta'), 'saved');
  expect(storedLinks()[later.id]).toMatchObject({ source: 'default' });
  await recordJob(jobAt('Beta'), 'filled', null);
  expect(storedLinks()).toEqual({});
});

it('keeps a chosen link when a fill attaches no variant, and a sent job’s link whatever is attached', async () => {
  const picked = variantRecord({ name: 'Backend' });
  storage.set('variants', [picked]);
  const chosen = await recordJob(jobAt('Acme'), 'saved', picked.id);
  await recordJob(jobAt('Acme'), 'filled', null);
  expect(storedLinks()[chosen.id]).toMatchObject({ variantId: picked.id, source: 'chosen' });

  const sent = await recordJob(jobAt('Beta'), 'applied');
  await recordJob(jobAt('Beta'), 'filled', null);
  expect(storedLinks()[sent.id]).toMatchObject({ source: 'default' });
});

it('links a variant picked on a later step of a form that is filled but not sent', async () => {
  const picked = variantRecord({ name: 'Backend' });
  storage.set('variants', [picked]);
  const app = await recordJob(jobAt('Acme'), 'filled', null);
  await recordJob(jobAt('Acme'), 'filled', picked.id);
  expect(storedLinks()[app.id]).toMatchObject({ variantId: picked.id, source: 'chosen' });
});

it('adds a résumé variant with its metadata and bytes in one write, then renames, replaces and tombstones it', async () => {
  const file = pdfFile('backend.pdf');
  vi.spyOn(Date, 'now').mockReturnValue(1000);
  const added = await editLocalVariant({
    kind: 'add', name: '  Backend, English  ', note: ' One page ', file,
  });
  if (!added) throw new Error('Expected the variant to be added');
  expect(added).toMatchObject({
    name: 'Backend, English', note: 'One page', fileName: 'backend.pdf', type: 'application/pdf', size: file.size,
    createdAt: 1000, updatedAt: 1000,
  });
  expect(await getVariants()).toEqual([added]);
  expect(await getVariantFile(added.id)).toEqual(file);
  expect(writes.some((items) => Array.isArray(items.variants) && `variant:${added.id}` in items)).toBe(true);

  vi.mocked(Date.now).mockReturnValue(2000);
  const renamed = await editLocalVariant({ kind: 'update', id: added.id, patch: { name: 'Backend DE', note: '' } });
  if (!renamed) throw new Error('Expected the variant to be renamed');
  const expectedRenamed = { ...added, name: 'Backend DE', updatedAt: 2000 };
  delete expectedRenamed.note;
  expect(renamed).toEqual(expectedRenamed);
  expect(renamed.id).toBe(added.id);
  expect(await getVariantFile(added.id)).toEqual(file);

  const replacement = pdfFile('backend-v2.pdf');
  vi.mocked(Date.now).mockReturnValue(3000);
  const replaced = await editLocalVariant({ kind: 'replace', id: added.id, file: replacement });
  expect(replaced).toMatchObject({ id: added.id, fileName: 'backend-v2.pdf', size: replacement.size, updatedAt: 3000 });
  expect(await getVariantFile(added.id)).toEqual(replacement);

  const app = await recordJob(jobAt('Acme'), 'applied', added.id);
  vi.mocked(Date.now).mockReturnValue(4000);
  const deleted = await editLocalVariant({ kind: 'delete', id: added.id });
  expect(deleted).toEqual({ ...replaced, deletedAt: 4000, updatedAt: 4000 });
  expect(storedLinks()[app.id]).toMatchObject({ variantId: added.id });
  expect(await getVariantFile(added.id)).toBeNull();
  expect(storage.has('pendingRemovals')).toBe(true);
});

it('enforces the variant caps and rejects damaged files before writing anything', async () => {
  const file = pdfFile();
  for (let i = 0; i < MAX_VARIANTS; i++) {
    await editLocalVariant({ kind: 'add', name: `Variant ${i}`, file });
  }
  await expect(editLocalVariant({ kind: 'add', name: 'Seventh', file })).rejects.toThrow(/more than the 6 allowed/);
  expect(await getVariants()).toHaveLength(MAX_VARIANTS);

  const overTotal = Array.from({ length: 4 }, (_, i) => variantRecord({ name: `Big ${i}`, size: 8 * 1024 * 1024 }));
  storage.set('variants', overTotal);
  await expect(editLocalVariant({ kind: 'add', name: 'Over', file })).rejects.toThrow(/30 MB/);
  await expect(editLocalVariant({
    kind: 'add', name: 'Bad', file: { ...file, size: file.size + 1 },
  })).rejects.toThrow(/damaged/);
});

it('keeps undated only on response statuses and only when exactly true', () => {
  const cleaned = cleanStatusHistory([
    { status: 'applied', at: 1, undated: true },
    { status: 'saved', at: 2, undated: true },
    { status: 'rejected', at: 3, undated: true },
    { status: 'interviewing', at: 4, undated: false },
    { status: 'offer', at: 5, undated: 'true' },
    { status: 'rejected', at: 6, undated: 1 },
    { status: 'rejected', at: 7, undated: null },
    { status: 'rejected', at: 8, undated: undefined },
    { status: 'withdrawn', at: 9, undated: true },
  ]);
  expect(cleaned).toEqual([
    { status: 'applied', at: 1 },
    { status: 'saved', at: 2 },
    { status: 'rejected', at: 3, undated: true },
    { status: 'interviewing', at: 4 },
    { status: 'offer', at: 5 },
    { status: 'rejected', at: 6 },
    { status: 'rejected', at: 7 },
    { status: 'rejected', at: 8 },
    { status: 'withdrawn', at: 9 },
  ]);
  for (const index of [0, 1, 3, 4, 5, 6, 7, 8]) expect(Object.hasOwn(cleaned[index]!, 'undated')).toBe(false);
});

it('sanitizes history on a local write and keeps undated through undo', async () => {
  const dirty = (event: object) => event as unknown as Application['history'][number];
  const saved = await editLocalApplication({
    kind: 'add',
    job: {
      id: 'dirty-history', ...localJob, status: 'rejected', appliedAt: 900, createdAt: 1, updatedAt: 5, notes: '',
      history: [
        dirty({ status: 'applied', at: 900, undated: true }),
        dirty({ status: 'saved', at: 950, undated: true }),
        dirty({ status: 'interviewing', at: 2_000, undated: true }),
        dirty({ status: 'offer', at: 3_000, undated: false }),
        dirty({ status: 'rejected', at: 4_000, undated: true }),
        dirty({ status: 'withdrawn', at: 4_500, undated: true }),
        dirty({ status: 'rejected', at: 5_000, undated: 'true' }),
      ],
    },
  });
  const cleanHistory = [
    { status: 'applied', at: 900 },
    { status: 'saved', at: 950 },
    { status: 'interviewing', at: 2_000, undated: true },
    { status: 'offer', at: 3_000 },
    { status: 'rejected', at: 4_000, undated: true },
    { status: 'withdrawn', at: 4_500 },
    { status: 'rejected', at: 5_000 },
  ];
  expect(saved?.history).toEqual(cleanHistory);
  expect(storedApplications()[0]?.history).toEqual(cleanHistory);

  await editLocalApplication({
    kind: 'add',
    job: {
      id: 'undo-undated', ...localJob, company: 'Beta', title: 'Designer', status: 'rejected',
      appliedAt: 1_000, createdAt: 1, updatedAt: 5, notes: '',
      history: [
        { status: 'applied', at: 1_000 },
        { status: 'interviewing', at: 3_000, undated: true },
        { status: 'rejected', at: 5_000, undated: true },
      ],
    },
  });
  const undone = await editLocalApplication({ kind: 'undo', id: 'undo-undated', expected: 'rejected' });
  expect(undone?.status).toBe('interviewing');
  expect(undone?.history).toEqual([
    { status: 'applied', at: 1_000 },
    { status: 'interviewing', at: 3_000, undated: true },
  ]);
  expect(storedApplications().find((app) => app.id === 'undo-undated')?.history).toEqual([
    { status: 'applied', at: 1_000 },
    { status: 'interviewing', at: 3_000, undated: true },
  ]);
});

it('takes back the latest status change in the local job store, without sync', async () => {
  const saved = await editLocalApplication({ kind: 'record', job: localJob, status: 'applied' });
  if (!saved) throw new Error('Expected the job to be saved');
  await editLocalApplication({ kind: 'update', id: saved.id, patch: { status: 'interviewing' } });

  const undone = await editLocalApplication({ kind: 'undo', id: saved.id, expected: 'interviewing' });
  expect(undone).toMatchObject({ status: 'applied', history: [{ status: 'applied', at: expect.any(Number) }] });
  expect(storedApplications()).toEqual([undone]);
  // Local storage only: no sync state was ever set up.
  expect(storage.has('syncState')).toBe(false);

  // The only status change left is the application itself; nothing is left to take back.
  expect(await editLocalApplication({ kind: 'undo', id: saved.id, expected: 'applied' })).toBeUndefined();
});

it('takes back the newest status event by lifecycle when an instant is shared, not by stored order', async () => {
  const at = 5000;
  for (const history of [
    [{ status: 'applied' as const, at }, { status: 'rejected' as const, at }],
    [{ status: 'rejected' as const, at }, { status: 'applied' as const, at }],
  ]) {
    storage.clear();
    await addApplication({
      id: 'tie-order', ...localJob, status: 'rejected', createdAt: at, updatedAt: at, notes: '', history,
    });
    vi.spyOn(Date, 'now').mockReturnValue(6000);
    const undone = await editLocalApplication({ kind: 'undo', id: 'tie-order', expected: 'rejected' });
    expect(undone).toMatchObject({ status: 'applied', history: [{ status: 'applied', at }] });
  }
});

it('takes back only the newest change, and clears the date sent when it goes back to unsent', async () => {
  const saved = await editLocalApplication({ kind: 'record', job: localJob, status: 'saved' });
  if (!saved) throw new Error('Expected the job to be saved');
  await editLocalApplication({ kind: 'update', id: saved.id, patch: { status: 'applied' } });
  await editLocalApplication({ kind: 'update', id: saved.id, patch: { status: 'interviewing' } });

  const back = await editLocalApplication({ kind: 'undo', id: saved.id, expected: 'interviewing' });
  expect(back).toMatchObject({ status: 'applied', appliedAt: expect.any(Number) });
  expect(storedApplications()[0]?.history.map((entry) => entry.status)).toEqual(['saved', 'applied']);
  // One undo per change: pressing it again does not rewind the application too.
  expect(await editLocalApplication({ kind: 'undo', id: saved.id, expected: 'applied' })).toBeUndefined();
  expect(storedApplications()[0]).toMatchObject({ status: 'applied' });
});

it('refuses an undo whose expected change is no longer the latest', async () => {
  const saved = await editLocalApplication({ kind: 'record', job: localJob, status: 'applied' });
  if (!saved) throw new Error('Expected the job to be saved');
  await editLocalApplication({ kind: 'update', id: saved.id, patch: { status: 'interviewing' } });
  await editLocalApplication({ kind: 'update', id: saved.id, patch: { status: 'offer' } });

  // A toast from the older change must not take back the newer one.
  expect(await editLocalApplication({ kind: 'undo', id: saved.id, expected: 'interviewing' })).toBeUndefined();
  expect(storedApplications()[0]).toMatchObject({ status: 'offer' });
});

it('records and retimes the applied history entry on the applied date', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(5000);
  const appliedAt = Date.parse('2026-10-21T10:00:00Z');
  const added = await addApplication({
    id: 'historical', ...localJob, status: 'applied', appliedAt, notes: '',
    createdAt: 5000, updatedAt: 5000, history: [{ status: 'applied', at: 5000 }],
  });
  expect(added).toMatchObject({ appliedAt, history: [{ status: 'applied', at: appliedAt }] });

  now.mockReturnValue(6000);
  const correctedAt = Date.parse('2026-09-05T10:00:00Z');
  const corrected = await editLocalApplication({ kind: 'update', id: 'historical', patch: { appliedAt: correctedAt } });
  expect(corrected).toMatchObject({ appliedAt: correctedAt, history: [{ status: 'applied', at: correctedAt }] });

  // A date-only save from the form on the same day keeps the stored instant.
  now.mockReturnValue(7000);
  const sameDay = await editLocalApplication({
    kind: 'update', id: 'historical', patch: { appliedAt: Date.parse('2026-09-05T12:00:00Z') },
  });
  expect(sameDay?.appliedAt).toBe(correctedAt);
  expect(sameDay?.history).toEqual([{ status: 'applied', at: correctedAt }]);
});

it('brings an older backup’s applied history entry onto its applied date', async () => {
  const appliedAt = Date.parse('2026-10-21T10:00:00Z');
  const recorded = Date.parse('2026-12-11T21:35:00Z');
  const backup = backupFile([{
    id: 'old-recording', ...localJob, status: 'applied', appliedAt, notes: '',
    createdAt: recorded, updatedAt: recorded, history: [{ status: 'applied', at: recorded }],
  }]);
  await restoreJson(backup);
  expect(storedApplications()[0]).toMatchObject({
    appliedAt, history: [{ status: 'applied', at: appliedAt }],
  });
});
