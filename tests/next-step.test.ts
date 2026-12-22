import { describe, expect, it } from 'vitest';
import { nextStep, pageContext, statusLine } from '../src/lib/next-step';
import type { NextStepInput } from '../src/lib/next-step';
import type { FormInfo, PageInfo, Status } from '../src/lib/types';

const now = new Date(2026, 11, 21, 12, 0).getTime();
const todayAt = (hour: number) => new Date(2026, 11, 21, hour, 0).getTime();

const base: NextStepInput = {
  surface: 'popup',
  enabled: true,
  reachable: true,
  loading: false,
  page: null,
  hasResume: true,
  waitingCount: 0,
  sentToday: 0,
  now,
};

const page = (patch: Partial<NonNullable<NextStepInput['page']>> = {}) => ({
  posting: false,
  searchList: false,
  hasForm: false,
  ...patch,
});

describe('nextStep', () => {
  it('paused wins over every page state and offers only Turn on', () => {
    const step = nextStep({
      ...base,
      enabled: false,
      loading: true,
      reachable: false,
      page: page({ posting: true, role: 'Eng', company: 'Acme' }),
      tracked: { id: '1', status: 'applied', appliedAt: todayAt(9) },
    });
    expect(step).toMatchObject({
      state: 'paused',
      headline: 'izipply is paused',
      detail: 'Filling and tracking are off on every site.',
      primary: { id: 'turn', label: 'Turn on' },
      alternatives: [],
    });
    expect(step.status).toBeUndefined();
  });

  it('unreachable pages explain the limits and keep a quiet Open the board', () => {
    const step = nextStep({ ...base, reachable: false, loading: true });
    expect(step).toMatchObject({
      state: 'unreachable',
      headline: 'Can’t read this page',
      detail: 'Browser pages and the Web Store are off-limits. Pages opened before installing need a reload.',
      primary: { id: 'board', label: 'Open the board', quiet: true },
      alternatives: [],
    });
  });

  it('loading keeps the layout and shows no buttons', () => {
    const step = nextStep({ ...base, loading: true });
    expect(step).toMatchObject({
      state: 'loading',
      headline: 'Looking at this page…',
      detail: '',
      alternatives: [],
    });
    expect(step.primary).toBeUndefined();
  });

  it('shows a status dot and wording that fits an already applied job', () => {
    const step = nextStep({
      ...base,
      page: page({ posting: true, role: 'Software Developer', company: 'Südvolt GmbH' }),
      tracked: { id: 'job-1', status: 'applied', appliedAt: todayAt(9) },
    });
    expect(step).toMatchObject({
      state: 'tracked',
      headline: 'Software Developer',
      job: { company: 'Südvolt GmbH', location: '' },
      detail: '',
      status: { status: 'applied', line: 'Applied today' },
      primary: { id: 'job', label: 'Open the job' },
      alternatives: [
        { id: 'fix', label: 'Fix details' },
        { id: 'status', label: 'Change status' },
      ],
    });
    const older = nextStep({
      ...base,
      tracked: { id: 'job-1', status: 'applied', appliedAt: new Date(2026, 11, 18, 9).getTime() },
    });
    expect(older.status).toEqual({ status: 'applied', line: 'Applied 3 days ago' });
  });

  it('names what happened when a tracked job’s role can’t be read', () => {
    const expected: [Status, string, string][] = [
      ['interviewing', 'You’re interviewing here', 'Interviewing'],
      ['offer', 'You have an offer here', 'Offer'],
      ['rejected', 'This application was rejected', 'Rejected'],
      ['withdrawn', 'You withdrew this application', 'Withdrawn'],
    ];
    for (const [status, headline, line] of expected) {
      const step = nextStep({
        ...base,
        tracked: { id: 'job-1', status, role: '', company: 'Acme' },
      });
      expect(step.state, status).toBe('tracked');
      expect(step.headline, status).toBe(headline);
      expect(step.status, status).toEqual({ status, line });
      expect(step.job, status).toEqual({ company: 'Acme', location: '' });
    }
  });

  it('says how long a job has had its status, and only the status when its date isn’t known', () => {
    const at = (days: number) => new Date(2026, 11, 21 - days, 9).getTime();
    const line = (status: Status, days: number, more = {}) => statusLine({ status, history: [{ status, at: at(days) }], ...more }, now);
    expect(line('applied', 6)).toBe('Applied 6 days ago');
    expect(line('applied', 6, { appliedAt: at(9) })).toBe('Applied 9 days ago');
    expect(line('rejected', 12, { appliedAt: at(30) })).toBe('Rejected 12 days ago');
    expect(line('rejected', 400)).toBe('Rejected 400 days ago');
    expect(line('offer', 1)).toBe('Offer yesterday');
    expect(line('withdrawn', 2)).toBe('Withdrawn 2 days ago');
    expect(line('interviewing', 0)).toBe('Interviewing since today');
    expect(line('interviewing', 1)).toBe('Interviewing since yesterday');
    expect(line('interviewing', 4)).toBe('Interviewing for 4 days');
    expect(line('filled', 2)).toBe('Filled 2 days ago, not sent');
    expect(line('applied', -3)).toBe('Applied 24 Dec 2026');
    expect(statusLine({ status: 'saved', createdAt: at(3) }, now)).toBe('Saved 3 days ago');
    expect(statusLine({ status: 'interviewing', history: [{ status: 'interviewing', at: at(4), undated: true }], createdAt: at(9), appliedAt: at(9) }, now)).toBe('Interviewing');
    expect(statusLine({ status: 'rejected' }, now)).toBe('Rejected');
    // The later of two interviews counts.
    expect(statusLine({ status: 'interviewing', history: [{ status: 'interviewing', at: at(20) }, { status: 'applied', at: at(10) }, { status: 'interviewing', at: at(2) }] }, now)).toBe('Interviewing for 2 days');
  });

  it('keeps an applied state when the page also has an empty application form', () => {
    const step = nextStep({
      ...base,
      page: page({ posting: true, hasForm: true, fields: 5, ready: 4, role: 'Engineer', company: 'Acme' }),
      tracked: { id: 'job-1', status: 'applied', appliedAt: todayAt(8) },
    });
    expect(step.state).toBe('tracked');
    expect(step.primary).toEqual({ id: 'job', label: 'Open the job' });
  });

  it('writes a tracked job with unknown company or role cleanly', () => {
    for (const [role, company, headline] of [
      ['Engineer', '', 'Engineer'],
      ['', 'Südvolt GmbH', 'You’ve applied here'],
      ['', '', 'You’ve applied here'],
    ] as const) {
      const step = nextStep({ ...base, tracked: { id: 'job-1', status: 'applied', appliedAt: todayAt(8), role, company } });
      expect([step.headline, step.job, step.detail]).toEqual([headline, { company, location: '' }, '']);
    }
  });

  it('names a job as the board does, so a corrected name shows at once', () => {
    const step = nextStep({
      ...base,
      page: page({ posting: true, role: 'Enginer', company: 'acme', location: 'Berlin' }),
      tracked: { id: 'job-1', status: 'applied', appliedAt: todayAt(8), role: 'Engineer', company: 'Acme GmbH' },
    });
    expect([step.headline, step.job]).toEqual(['Engineer', { company: 'Acme GmbH', location: 'Berlin' }]);
  });

  it('offers one filled fill button and review plus mark alternatives on a ready form', () => {
    const step = nextStep({
      ...base,
      page: page({
        posting: true, hasForm: true, fields: 14, ready: 11,
        role: 'Forward Deployed Engineer', company: 'Happyrobot',
      }),
    });
    expect(step).toMatchObject({
      state: 'form',
      headline: '11 of 14 fields covered',
      job: { role: 'Forward Deployed Engineer', company: 'Happyrobot', location: '' },
      detail: 'Your resume is saved.',
      primary: { id: 'fill', label: 'Fill 11 fields' },
      alternatives: [
        { id: 'review', label: 'Review fields' },
        { id: 'apply', label: 'Mark as applied' },
      ],
    });
    expect(step.primary?.quiet).not.toBe(true);

    const side = nextStep({
      ...base,
      surface: 'sidepanel',
      page: page({ hasForm: true, fields: 14, ready: 11 }),
    });
    expect(side.alternatives).toEqual([{ id: 'apply', label: 'Mark as applied' }]);
  });

  it('writes singular field counts and says honestly when no resume is saved', () => {
    const one = nextStep({
      ...base,
      hasResume: false,
      page: page({ hasForm: true, fields: 1, ready: 1, role: 'Developer', company: 'Acme' }),
    });
    expect([one.headline, one.detail]).toEqual(['1 of 1 field covered', 'No resume saved yet.']);
    expect(one.primary).toEqual({ id: 'fill', label: 'Fill 1 field' });
    const bare = nextStep({ ...base, hasResume: false, page: page({ hasForm: true, fields: 3, ready: 2 }) });
    expect([bare.headline, bare.detail]).toEqual(['2 of 3 fields covered', 'No resume saved yet.']);
  });

  it('asks for details when no field is ready and opens the profile', () => {
    const step = nextStep({
      ...base,
      page: page({ hasForm: true, fields: 8, ready: 0, role: 'Engineer', company: 'Acme' }),
    });
    expect(step).toMatchObject({
      state: 'form',
      headline: 'This form needs your details',
      detail: 'Your resume is saved.',
      primary: { id: 'details', label: 'Add your details' },
    });
  });

  it('asks for details on a form that reports no fields at all', () => {
    const step = nextStep({ ...base, page: page({ hasForm: true, fields: 0, ready: 0 }) });
    expect(step).toMatchObject({
      state: 'form',
      headline: 'This form needs your details',
      primary: { id: 'details', label: 'Add your details' },
    });
  });

  it('keeps the count when page role and company are unknown, and does without it when the form reports none', () => {
    const step = nextStep({ ...base, page: page({ hasForm: true, fields: 4, ready: 2, role: '', company: '' }) });
    expect([step.headline, step.job]).toEqual(['2 of 4 fields covered', { role: '', company: '', location: '' }]);
    expect(nextStep({ ...base, page: page({ hasForm: true }) }).headline).toBe('Ready to fill this form');
  });

  it('uses the LinkedIn Easy Apply wording with a quiet Mark as applied', () => {
    const step = nextStep({
      ...base,
      page: page({ easyApply: true, posting: true, role: 'Software Developer', company: 'Südvolt GmbH' }),
    });
    expect(step).toMatchObject({
      state: 'easy-apply',
      headline: 'Software Developer',
      status: { status: 'new', line: 'New' },
      job: { company: 'Südvolt GmbH' },
      detail: 'Apply on LinkedIn, we’ll log it. It goes on your board when LinkedIn confirms it was sent.',
      primary: { id: 'apply', label: 'Mark as applied', quiet: true },
      alternatives: [{ id: 'save', label: 'Save for later' }],
    });
  });

  it('shows a saved posting as not sent yet with fix and open alternatives', () => {
    const step = nextStep({
      ...base,
      page: page({ posting: true }),
      tracked: { id: 'job-1', status: 'saved', role: 'Engineer', company: 'Acme' },
    });
    expect(step).toMatchObject({
      state: 'saved',
      headline: 'Engineer',
      status: { status: 'saved', line: 'Saved' },
      job: { company: 'Acme' },
      primary: { id: 'apply', label: 'Mark as applied' },
      alternatives: [
        { id: 'fix', label: 'Fix details' },
        { id: 'job', label: 'Open the job' },
      ],
    });
    const filled = nextStep({ ...base, tracked: { id: 'job-1', status: 'filled', role: 'Engineer', company: 'Acme' } });
    expect(filled.state).toBe('saved');
  });

  it('offers Save this job on a posting that is not tracked yet', () => {
    const step = nextStep({
      ...base,
      page: page({
        posting: true, role: 'Advanced Full Stack Software Engineer', company: 'IQM Quantum Computers', location: 'München',
      }),
    });
    expect(step).toMatchObject({
      state: 'posting',
      headline: 'Advanced Full Stack Software Engineer',
      status: { status: 'new', line: 'New' },
      job: { company: 'IQM Quantum Computers', location: 'München' },
      primary: { id: 'save', label: 'Save this job' },
      alternatives: [{ id: 'apply', label: 'Mark as applied' }],
    });
  });

  it('counts highlighted LinkedIn jobs, writes singular and mismatch wording', () => {
    const three = nextStep({ ...base, page: page({ searchList: true, highlighterCount: 3 }) });
    expect(three).toMatchObject({
      state: 'results',
      headline: '3 jobs highlighted here',
      detail: 'Open a posting to save or track it.',
      primary: { id: 'board', label: 'Open the board' },
      alternatives: [],
    });
    const one = nextStep({ ...base, page: page({ searchList: true, highlighterCount: 1 }) });
    expect(one.headline).toBe('1 job highlighted here');
    const mismatch = nextStep({ ...base, page: page({ searchList: true, highlighterMismatch: true }) });
    expect(mismatch.headline).toBe('Highlighter can’t find jobs on this page. LinkedIn may have changed its layout.');
  });

  it('tells a filled form from an empty profile (#258)', () => {
    const form = (answered: number, needed: number) => nextStep({
      ...base, page: page({ hasForm: true, fields: 9, ready: 0, answered, needed, role: 'Engineer', company: 'Acme' }),
    });
    expect(form(9, 0)).toMatchObject({
      headline: 'Check it, then send it', detail: '9 of 9 fields have an answer.', job: { role: 'Engineer', company: 'Acme' },
      primary: { id: 'apply', label: 'Mark as applied', quiet: true },
    });
    expect(form(7, 2).headline).toBe('2 required fields need you');
    expect(form(0, 9)).toMatchObject({ headline: 'This form needs your details', primary: { id: 'details' } });
  });

  it('says how many of the listed jobs are new, and counts highlights until the list has some', () => {
    const listed = (total: number, fresh: number) =>
      nextStep({ ...base, surface: 'sidepanel', page: page({ searchList: true, highlighterCount: 3, jobs: { total, fresh } }) });
    expect(listed(10, 3)).toEqual({ state: 'results', headline: '3 new jobs', detail: '', alternatives: [] });
    expect(listed(10, 1).headline).toBe('1 new job');
    expect(listed(10, 0).headline).toBe('Nothing new in 10 jobs');
    expect(listed(0, 0).headline).toBe('3 jobs highlighted here');
    expect(nextStep({ ...base, page: page({ searchList: true, highlighterCount: 0 }) }).headline).toBe('Pick a job to start');
  });

  it('shows waiting mail without a job and sends Review replies to Today', () => {
    const step = nextStep({ ...base, waitingCount: 3, sentToday: 6 });
    expect(step).toMatchObject({
      state: 'waiting-mail',
      headline: '3 replies to check',
      detail: 'No job on this page. You’ve sent 6 applications today.',
      primary: { id: 'replies', label: 'Review replies' },
      alternatives: [{ id: 'board', label: 'Open the board' }],
    });
    const one = nextStep({ ...base, waitingCount: 1, sentToday: 1 });
    expect(one.headline).toBe('1 reply to check');
    expect(one.detail).toBe('No job on this page. You’ve sent 1 application today.');
  });

  it('shows the plain no-job state with singular and plural sent counts', () => {
    const none = nextStep({ ...base, sentToday: 0 });
    expect(none).toMatchObject({
      state: 'no-job',
      headline: 'No job on this page',
      detail: 'Open a job posting or an application form. You’ve sent 0 applications today.',
      primary: { id: 'board', label: 'Open the board' },
      alternatives: [],
    });
    const one = nextStep({ ...base, sentToday: 1 });
    expect(one.detail).toBe('Open a job posting or an application form. You’ve sent 1 application today.');
  });

  it('never offers more than one main action or more than two alternatives', () => {
    const samples: NextStepInput[] = [
      base,
      { ...base, loading: true },
      { ...base, page: page({ hasForm: true, fields: 2, ready: 1 }) },
      { ...base, page: page({ easyApply: true }) },
      { ...base, page: page({ posting: true }) },
      { ...base, page: page({ searchList: true, highlighterCount: 2 }) },
      { ...base, waitingCount: 2 },
      { ...base, tracked: { id: '1', status: 'applied', appliedAt: todayAt(9) } },
      { ...base, tracked: { id: '1', status: 'saved' } },
    ];
    for (const input of samples) {
      const step = nextStep(input);
      expect(step.alternatives.length).toBeLessThanOrEqual(2);
      for (const text of [step.headline, step.detail, step.primary?.label ?? '', ...step.alternatives.map((alt) => alt.label)]) {
        expect(text).not.toContain('undefined');
      }
      expect(step.detail).not.toContain('at .');
    }
  });
});

describe('pageContext', () => {
  const job: PageInfo['job'] = {
    company: 'Acme', title: 'Engineer', location: '', url: 'https://boards.example.com/acme/1',
    urlKey: 'boards.example.com/acme/1', source: 'Greenhouse',
  };
  const form = (fields: number, ready: number): FormInfo => ({ fields, ready });

  it('separates LinkedIn postings from search lists and reads Easy Apply', () => {
    const posting = pageContext({
      job: { ...job, url: 'https://www.linkedin.com/jobs/view/123', source: 'LinkedIn' }, hasForm: false,
    }, null);
    expect(posting).toMatchObject({ posting: true, searchList: false, linkedInJobs: true, hasForm: false });
    const search = pageContext({
      job: { ...job, url: 'https://www.linkedin.com/jobs/search/', source: 'LinkedIn' }, hasForm: false,
    }, null);
    expect(search).toMatchObject({ posting: false, searchList: true, linkedInJobs: true });
    const easy = pageContext({
      job: { ...job, url: 'https://www.linkedin.com/jobs/view/123', source: 'LinkedIn' },
      hasForm: false, easyApply: true,
    }, null);
    expect(easy.easyApply).toBe(true);
  });

  it('treats a form as its own page and adds its counts only when it has one', () => {
    const plain = pageContext({ job: { ...job, source: '' }, hasForm: false }, form(3, 2));
    expect(plain).toMatchObject({ posting: false, hasForm: true, fields: 3, ready: 2 });
    const noForm = pageContext({ job: { ...job, source: '' }, hasForm: false }, null);
    expect(noForm.fields).toBeUndefined();
  });
});
