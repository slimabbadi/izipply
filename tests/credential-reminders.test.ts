// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INVENTORY_FILE,
  ISSUE_TITLE,
  LEAD_DAYS,
  REMINDER_AUTHOR,
  REMINDER_MARKER,
  daysUntilExpiry,
  dueReminders,
  formatExpiryStatus,
  loadInventory,
  parseIsoDate,
  planReminderActions,
  runCredentialReminders,
  validateCredentials,
  type Credential,
  type ReminderIssue,
} from '../scripts/credential-reminders.mjs';

const EXPIRY = '2027-12-17';

const baseCredential: Credential = {
  id: 'test-token',
  name: 'TEST_TOKEN',
  holder: 'test environment',
  provider: 'test provider',
  scope: 'test project',
  status: 'active',
  expiresOn: EXPIRY,
  evidence: 'test fixture',
};

interface FakeAuthor {
  login: string;
  is_bot: boolean;
}

interface FakeIssue {
  number: number;
  title: string;
  state: string;
  body: string;
  author: FakeAuthor;
  comments: string[];
}

const botAuthor: FakeAuthor = { login: REMINDER_AUTHOR, is_bot: true };
const managedBody = `${REMINDER_MARKER}\nPrevious reminder.`;
const managedIssue = (number: number, state = 'OPEN'): ReminderIssue => ({
  number,
  title: ISSUE_TITLE,
  state,
  body: managedBody,
  author: botAuthor,
});

function fakeGitHub(initialIssues: ReminderIssue[] = []) {
  const issues: FakeIssue[] = initialIssues.map((issue) => ({
    number: issue.number,
    title: issue.title,
    state: issue.state,
    body: issue.body ?? '',
    author: issue.author
      ? { login: issue.author.login, is_bot: issue.author.is_bot === true }
      : botAuthor,
    comments: [],
  }));
  const calls: string[][] = [];
  let nextNumber = Math.max(0, ...issues.map((issue) => issue.number)) + 1;

  const valueAfter = (args: string[], flag: string): string => {
    const index = args.indexOf(flag);
    const value = index >= 0 ? args[index + 1] : undefined;
    if (value === undefined) throw new Error(`Missing ${flag} in gh call: ${args.join(' ')}`);
    return value;
  };
  const findIssue = (number: number): FakeIssue => {
    const issue = issues.find((candidate) => candidate.number === number);
    if (!issue) throw new Error(`No fake issue #${number}`);
    return issue;
  };

  const runner = async (args: string[]): Promise<string> => {
    calls.push(args);
    const [command, subcommand] = args;
    if (command !== 'issue') throw new Error(`Unexpected gh command: ${args.join(' ')}`);
    if (subcommand === 'list') {
      return JSON.stringify(issues.map(({ number, title, state, body, author }) => ({
        number, title, state, body, author,
      })));
    }
    if (subcommand === 'create') {
      const issue: FakeIssue = {
        number: nextNumber++,
        title: valueAfter(args, '--title'),
        state: 'OPEN',
        body: valueAfter(args, '--body'),
        author: botAuthor,
        comments: [],
      };
      issues.push(issue);
      return `https://github.com/owner/repo/issues/${issue.number}\n`;
    }
    if (subcommand === 'edit') {
      findIssue(Number(args[2])).body = valueAfter(args, '--body');
      return '';
    }
    if (subcommand === 'reopen') {
      findIssue(Number(args[2])).state = 'OPEN';
      return '';
    }
    if (subcommand === 'comment') {
      findIssue(Number(args[2])).comments.push(valueAfter(args, '--body'));
      return '';
    }
    if (subcommand === 'close') {
      findIssue(Number(args[2])).state = 'CLOSED';
      return '';
    }
    throw new Error(`Unexpected gh call: ${args.join(' ')}`);
  };

  return { runner, issues, calls };
}

describe('deployment credential inventory', () => {
  it('loads the two active Vercel release tokens and the unconfirmed obsolete token', () => {
    const credentials = loadInventory();
    expect(credentials.map((credential) => credential.id)).toEqual([
      'vercel-demo-token',
      'vercel-site-token',
      'github-release-izipply-demo',
    ]);
    const active = credentials.filter((credential) => credential.status === 'active');
    expect(active).toHaveLength(2);
    expect(active.every((credential) => credential.expiresOn === EXPIRY)).toBe(true);
    expect(active.map((credential) => credential.holder)).toEqual([
      'GitHub environment vercel-demo',
      'GitHub environment vercel-site',
    ]);
    expect(credentials.find((credential) => credential.id === 'github-release-izipply-demo')).toMatchObject({
      expiresOn: null,
      status: 'revocation-unconfirmed',
    });
    const raw = readFileSync(DEFAULT_INVENTORY_FILE, 'utf8');
    expect(raw).not.toContain('VERCEL_TOKEN=');
    expect(raw).not.toMatch(/vercel_[A-Za-z0-9]{8,}/);
  });

  it('rejects duplicate ids, malformed dates and invalid now values', () => {
    expect(() => validateCredentials([baseCredential, baseCredential])).toThrow(/Duplicate credential id/);
    expect(() => parseIsoDate('2027-02-30')).toThrow(/Invalid calendar date/);
    expect(() => parseIsoDate('17-12-2027')).toThrow(/YYYY-MM-DD/);
    expect(() => daysUntilExpiry(EXPIRY, 'not-a-date')).toThrow(/Invalid date\/time/);
  });
});

describe('30-day expiry lead', () => {
  it.each([
    ['2027-11-16T23:59:59Z', 31, false],
    ['2027-11-17T00:00:00Z', LEAD_DAYS, true],
    ['2027-11-17T23:59:59Z', LEAD_DAYS, true],
    ['2027-11-18T00:00:00Z', 29, true],
    ['2027-12-16T23:59:59Z', 1, true],
    ['2027-12-17T00:00:00Z', 0, true],
    ['2027-12-17T23:59:59Z', 0, true],
    ['2027-12-18T00:00:00Z', -1, true],
    ['2028-01-01T00:00:00Z', -15, true],
  ])('on %s it is %i days away and due=%s', (now, expectedDays, isDue) => {
    expect(daysUntilExpiry(EXPIRY, now)).toBe(expectedDays);
    const reminders = dueReminders([baseCredential], now);
    expect(reminders).toHaveLength(isDue ? 1 : 0);
    if (isDue) expect(reminders[0]!.daysUntil).toBe(expectedDays);
  });

  it('returns both active tokens inside the window and ignores undated entries', () => {
    const credentials = loadInventory();
    expect(dueReminders(credentials, '2027-10-01T00:00:00Z')).toEqual([]);
    const due = dueReminders(credentials, '2027-11-17T09:00:00Z');
    expect(due.map((credential) => credential.id)).toEqual(['vercel-demo-token', 'vercel-site-token']);
    expect(due.every((credential) => credential.daysUntil === LEAD_DAYS)).toBe(true);
    const expiryDay = dueReminders(credentials, '2027-12-18T09:00:00Z');
    expect(expiryDay.every((credential) => credential.daysUntil === -1)).toBe(true);
  });

  it('skips non-active credentials even when they retain a date inside the window', () => {
    for (const status of ['revoked', 'revocation-unconfirmed', 'disabled']) {
      expect(dueReminders([{ ...baseCredential, status }], '2027-11-17T09:00:00Z')).toEqual([]);
    }
    expect(dueReminders([baseCredential], '2027-11-17T09:00:00Z')).toHaveLength(1);
  });

  it('formats today, upcoming and overdue wording', () => {
    expect(formatExpiryStatus(0)).toBe('expires today');
    expect(formatExpiryStatus(1)).toBe('expires in 1 day');
    expect(formatExpiryStatus(30)).toBe('expires in 30 days');
    expect(formatExpiryStatus(-1)).toBe('expired 1 day ago');
    expect(formatExpiryStatus(-12)).toBe('expired 12 days ago');
  });
});

describe('reminder issue deduplication', () => {
  const remindersAt = (now: string) => dueReminders(loadInventory(), now);

  it('creates one issue listing both due credentials once, with rotation guidance and no secret value', () => {
    const actions = planReminderActions({
      reminders: remindersAt('2027-11-17T09:00:00Z'),
      existingIssues: [],
      runUrl: 'https://github.com/owner/repo/actions/runs/1',
    });
    expect(actions).toHaveLength(1);
    expect(actions[0]).toMatchObject({ type: 'create', title: ISSUE_TITLE });
    if (actions[0]!.type !== 'create') throw new Error('expected create');
    expect(actions[0]!.body.match(/\*\*VERCEL_TOKEN\*\*/g) ?? []).toHaveLength(2);
    expect(actions[0]!.body).toContain('vercel-demo-token');
    expect(actions[0]!.body).toContain('vercel-site-token');
    expect(actions[0]!.body).toContain('2027-12-17');
    expect(actions[0]!.body).toContain('expires in 30 days');
    expect(actions[0]!.body).toContain('docs/CREDENTIALS.md');
    expect(actions[0]!.body).toContain('actions/runs/1');
  });

  it('updates an existing open issue instead of creating another, and ignores other titles', () => {
    const actions = planReminderActions({
      reminders: remindersAt('2027-11-17T09:00:00Z'),
      existingIssues: [
        { number: 12, title: 'Another issue', state: 'OPEN' },
        managedIssue(5),
      ],
    });
    expect(actions.map((action) => action.type)).toEqual(['update']);
    expect(actions[0]).toMatchObject({ type: 'update', number: 5 });
  });

  it('reopens a closed issue when a credential enters the window instead of opening a new one', () => {
    const actions = planReminderActions({
      reminders: remindersAt('2027-12-18T09:00:00Z'),
      existingIssues: [managedIssue(3, 'CLOSED')],
    });
    expect(actions.map((action) => action.type)).toEqual(['update', 'reopen']);
    expect(actions[0]).toMatchObject({ type: 'update', number: 3 });
    expect(actions[1]).toMatchObject({ type: 'reopen', number: 3 });
  });

  it('updates the oldest open issue and closes extra duplicate open issues', () => {
    const actions = planReminderActions({
      reminders: remindersAt('2027-11-17T09:00:00Z'),
      existingIssues: [
        managedIssue(7),
        managedIssue(4),
        managedIssue(9, 'CLOSED'),
      ],
    });
    expect(actions.map((action) => `${action.type}:${'number' in action ? action.number : ''}`)).toEqual([
      'update:4',
      'comment:7',
      'close:7',
    ]);
    const comment = actions[1]!;
    expect(comment.type).toBe('comment');
    if (comment.type === 'comment') expect(comment.body).toContain('#4');
  });

  it('comments once and closes an open issue when nothing is due, and does nothing with none open', () => {
    const open = planReminderActions({
      reminders: [],
      existingIssues: [
        managedIssue(2),
        managedIssue(1, 'CLOSED'),
      ],
    });
    expect(open.map((action) => action.type)).toEqual(['comment', 'close']);
    expect(open[0]).toMatchObject({ type: 'comment', number: 2 });

    const closedOnly = planReminderActions({
      reminders: [],
      existingIssues: [managedIssue(2, 'CLOSED')],
    });
    expect(closedOnly).toEqual([]);
  });

  it('runs repeatedly against fake GitHub with one issue, no duplicate reminders and one close comment', async () => {
    const gh = fakeGitHub();
    const credentials = loadInventory();
    const log = () => {};

    const first = await runCredentialReminders({
      credentials,
      now: '2027-11-17T09:00:00Z',
      runner: gh.runner,
      runUrl: 'https://github.com/owner/repo/actions/runs/1',
      log,
    });
    expect(first.actions.map((action) => action.type)).toEqual(['create']);
    expect(gh.issues).toHaveLength(1);
    expect(gh.issues[0]!.state).toBe('OPEN');

    const second = await runCredentialReminders({
      credentials,
      now: '2027-11-18T09:00:00Z',
      runner: gh.runner,
      runUrl: 'https://github.com/owner/repo/actions/runs/2',
      log,
    });
    expect(second.actions.map((action) => action.type)).toEqual(['update']);
    expect(gh.issues).toHaveLength(1);
    expect(gh.issues[0]!.comments).toHaveLength(0);
    expect(gh.issues[0]!.body.match(/\*\*VERCEL_TOKEN\*\*/g) ?? []).toHaveLength(2);

    const clear = await runCredentialReminders({
      credentials,
      now: '2027-11-16T09:00:00Z',
      runner: gh.runner,
      runUrl: 'https://github.com/owner/repo/actions/runs/3',
      log,
    });
    expect(clear.actions.map((action) => action.type)).toEqual(['comment', 'close']);
    expect(gh.issues[0]!.state).toBe('CLOSED');
    expect(gh.issues[0]!.comments).toHaveLength(1);

    const clearAgain = await runCredentialReminders({
      credentials,
      now: '2027-11-16T10:00:00Z',
      runner: gh.runner,
      runUrl: 'https://github.com/owner/repo/actions/runs/4',
      log,
    });
    expect(clearAgain.actions).toEqual([]);
    expect(gh.issues[0]!.comments).toHaveLength(1);

    const reopen = await runCredentialReminders({
      credentials,
      now: '2027-12-01T09:00:00Z',
      runner: gh.runner,
      runUrl: 'https://github.com/owner/repo/actions/runs/5',
      log,
    });
    expect(reopen.actions.map((action) => action.type)).toEqual(['update', 'reopen']);
    expect(gh.issues).toHaveLength(1);
    expect(gh.issues[0]!.state).toBe('OPEN');
    expect(gh.issues[0]!.body).toContain('expires in 16 days');
  });

  it('ignores user, unrelated-bot and unmarked issues, writes the marker on create, and dedups only the bot issue', async () => {
    const foreign: ReminderIssue[] = [
      {
        number: 4, title: ISSUE_TITLE, state: 'OPEN',
        body: `${REMINDER_MARKER}\nForged reminder in a user issue.`,
        author: { login: 'owner', is_bot: false },
      },
      {
        number: 6, title: ISSUE_TITLE, state: 'OPEN',
        body: `${REMINDER_MARKER}\nAnother bot's issue.`,
        author: { login: 'other-bot[bot]', is_bot: true },
      },
      {
        number: 7, title: ISSUE_TITLE, state: 'OPEN',
        body: 'An issue with the title but no marker.',
        author: { login: REMINDER_AUTHOR, is_bot: true },
      },
      {
        number: 8, title: ISSUE_TITLE, state: 'OPEN',
        body: `${REMINDER_MARKER}\nUnverified author.`,
        author: { login: REMINDER_AUTHOR, is_bot: false },
      },
    ];
    const gh = fakeGitHub(foreign);
    const before = gh.issues.map((issue) => ({ ...issue, author: { ...issue.author }, comments: [...issue.comments] }));
    const credentials = loadInventory();

    const clear = await runCredentialReminders({
      credentials,
      now: '2027-11-16T09:00:00Z',
      runner: gh.runner,
      log: () => {},
    });
    expect(clear.actions).toEqual([]);
    expect(gh.calls).toEqual([
      ['issue', 'list', '--state', 'all', '--limit', '100', '--search', `in:title "${ISSUE_TITLE}"`, '--json', 'number,title,state,body,author'],
    ]);
    expect(gh.issues).toEqual(before);

    const due = await runCredentialReminders({
      credentials,
      now: '2027-11-17T09:00:00Z',
      runner: gh.runner,
      log: () => {},
    });
    expect(due.actions.map((action) => action.type)).toEqual(['create']);
    expect(gh.issues.slice(0, foreign.length)).toEqual(before);
    const created = gh.issues.at(-1)!;
    expect(created.body).toContain(REMINDER_MARKER);
    expect(created.author).toEqual(botAuthor);

    const repeat = await runCredentialReminders({
      credentials,
      now: '2027-11-18T09:00:00Z',
      runner: gh.runner,
      log: () => {},
    });
    expect(repeat.actions).toMatchObject([{ type: 'update', number: created.number }]);
    expect(gh.issues).toHaveLength(foreign.length + 1);
    expect(gh.issues.slice(0, foreign.length)).toEqual(before);
    const writes = gh.calls.filter(([command, subcommand]) => command === 'issue' && subcommand !== 'list');
    expect(writes.map((args) => args.slice(0, 3))).toEqual([
      ['issue', 'create', '--title'],
      ['issue', 'edit', String(created.number)],
    ]);
  });

  it('updates the verified bot issue with the marker and leaves foreign issues beside it untouched', async () => {
    const gh = fakeGitHub([
      {
        number: 4, title: ISSUE_TITLE, state: 'OPEN',
        body: `${REMINDER_MARKER}\nForged reminder in a user issue.`,
        author: { login: 'owner', is_bot: false },
      },
      {
        number: 6, title: ISSUE_TITLE, state: 'OPEN',
        body: `${REMINDER_MARKER}\nAnother bot's issue.`,
        author: { login: 'other-bot[bot]', is_bot: true },
      },
      managedIssue(9),
    ]);
    const foreignBefore = gh.issues.slice(0, 2).map((issue) => ({
      ...issue, author: { ...issue.author }, comments: [...issue.comments],
    }));
    const result = await runCredentialReminders({
      credentials: loadInventory(),
      now: '2027-11-17T09:00:00Z',
      runner: gh.runner,
      log: () => {},
    });
    expect(result.actions).toMatchObject([{ type: 'update', number: 9 }]);
    expect(gh.issues).toHaveLength(3);
    expect(gh.issues.slice(0, 2)).toEqual(foreignBefore);
    expect(gh.issues[2]!.body).toContain(REMINDER_MARKER);
    const writes = gh.calls.filter(([command, subcommand]) => command === 'issue' && subcommand !== 'list');
    expect(writes.map((args) => args.slice(0, 3))).toEqual([['issue', 'edit', '9']]);
  });

  it('accepts literal gh issue list payloads from app/github-actions and legacy github-actions[bot]', async () => {
    const cases = [
      { number: 42, login: 'app/github-actions' },
      { number: 43, login: 'github-actions[bot]' },
    ];
    for (const { number, login } of cases) {
      const payload = JSON.stringify([{
        number,
        title: 'Deployment credentials need rotation',
        state: 'OPEN',
        body: '<!-- izipply:deployment-credential-reminder -->\nPrevious reminder.',
        author: { login, is_bot: true },
      }]);
      const calls: string[][] = [];
      const runner = async (args: string[]): Promise<string> => {
        calls.push(args);
        if (args[1] === 'list') return payload;
        if (args[1] === 'edit') return '';
        throw new Error(`Unexpected gh call: ${args.join(' ')}`);
      };
      const result = await runCredentialReminders({
        credentials: loadInventory(),
        now: '2027-11-17T09:00:00Z',
        runner,
        log: () => {},
      });
      expect(result.actions).toMatchObject([{ type: 'update', number }]);
      expect(calls[0]).toEqual([
        'issue', 'list', '--state', 'all', '--limit', '100',
        '--search', 'in:title "Deployment credentials need rotation"',
        '--json', 'number,title,state,body,author',
      ]);
      expect(calls[1]?.slice(0, 3)).toEqual(['issue', 'edit', String(number)]);
    }
  });

  it('refuses forged, non-bot, wrong-title or unmarked issues in literal production payloads', async () => {
    const foreign = [
      {
        number: 4, title: 'Deployment credentials need rotation', state: 'OPEN',
        body: '<!-- izipply:deployment-credential-reminder -->\nForged.',
        author: { login: 'app/github-actions', is_bot: false },
      },
      {
        number: 5, title: 'Deployment credentials need rotation', state: 'OPEN',
        body: '<!-- izipply:deployment-credential-reminder -->\nForged legacy login.',
        author: { login: 'github-actions[bot]', is_bot: false },
      },
      {
        number: 6, title: 'Deployment credentials need rotation', state: 'OPEN',
        body: '<!-- izipply:deployment-credential-reminder -->\nAnother bot app.',
        author: { login: 'app/other-actions', is_bot: true },
      },
      {
        number: 7, title: 'Deployment credentials need rotation', state: 'OPEN',
        body: '<!-- izipply:deployment-credential-reminder -->\nMissing bot flag.',
        author: { login: 'app/github-actions' },
      },
      {
        number: 8, title: 'Deployment credentials need rotation (old)', state: 'OPEN',
        body: '<!-- izipply:deployment-credential-reminder -->\nWrong title.',
        author: { login: 'app/github-actions', is_bot: true },
      },
      {
        number: 9, title: 'Deployment credentials need rotation', state: 'OPEN',
        body: 'No marker.',
        author: { login: 'app/github-actions', is_bot: true },
      },
    ];
    const payload = JSON.stringify(foreign);
    const calls: string[][] = [];
    const runner = async (args: string[]): Promise<string> => {
      calls.push(args);
      if (args[1] === 'list') return payload;
      if (args[1] === 'create') return 'https://github.com/owner/repo/issues/44\n';
      throw new Error(`Unexpected gh call: ${args.join(' ')}`);
    };
    const result = await runCredentialReminders({
      credentials: loadInventory(),
      now: '2027-11-17T09:00:00Z',
      runner,
      log: () => {},
    });
    expect(result.actions).toMatchObject([{ type: 'create', title: 'Deployment credentials need rotation' }]);
    expect(calls.map((args) => [args[0], args[1]])).toEqual([
      ['issue', 'list'],
      ['issue', 'create'],
    ]);
  });
});
