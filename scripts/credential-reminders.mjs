// Opens, updates or closes the deployment credential expiry reminder issue from deploy/credentials.json.
// Plain Node, built-in fetch/CLI only: the workflow needs no pnpm install. Reads metadata only, never secret values.
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const DAY_MS = 86_400_000;

export const LEAD_DAYS = 30;
export const ISSUE_TITLE = 'Deployment credentials need rotation';
export const REMINDER_MARKER = '<!-- izipply:deployment-credential-reminder -->';
export const REMINDER_AUTHOR = 'app/github-actions';
// `gh issue list --json author` emits `app/<bot-login>` for bots. Earlier runs and docs
// recognized the REST-style `github-actions[bot]`; accept both only with is_bot=true below.
const REMINDER_AUTHORS = new Set([REMINDER_AUTHOR, 'github-actions[bot]']);
export const DEFAULT_INVENTORY_FILE = fileURLToPath(new URL('../deploy/credentials.json', import.meta.url));

const REQUIRED_TEXT_FIELDS = ['id', 'name', 'holder', 'provider', 'scope', 'status', 'evidence'];

function defaultRunner(args) {
  return execFileAsync('gh', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .then(({ stdout }) => stdout);
}

/** Parses a strict YYYY-MM-DD UTC date to milliseconds since epoch. */
export function parseIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`Expected a YYYY-MM-DD date, got: ${String(value)}`);
  }
  const [year, month, day] = value.split('-').map(Number);
  const ms = Date.UTC(year, month - 1, day);
  const date = new Date(ms);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error(`Invalid calendar date: ${value}`);
  }
  return ms;
}

/** Midnight UTC of the calendar day containing a Date or parseable timestamp. */
export function startOfUtcDay(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error(`Invalid date/time: ${String(value)}`);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/** Whole UTC calendar days from now until an expiry date; negative once expired. */
export function daysUntilExpiry(expiresOn, now = new Date()) {
  return Math.round((parseIsoDate(expiresOn) - startOfUtcDay(now)) / DAY_MS);
}

/** Validates and returns non-secret inventory entries. Throws on missing metadata, duplicate ids or bad dates. */
export function validateCredentials(credentials) {
  if (!Array.isArray(credentials)) throw new Error('Inventory must contain a credentials array.');
  const seen = new Set();
  return credentials.map((credential, index) => {
    if (!credential || typeof credential !== 'object') {
      throw new Error(`Credential at index ${index} must be an object.`);
    }
    for (const field of REQUIRED_TEXT_FIELDS) {
      if (typeof credential[field] !== 'string' || !credential[field].trim()) {
        throw new Error(`Credential at index ${index} is missing ${field}.`);
      }
    }
    if (seen.has(credential.id)) throw new Error(`Duplicate credential id: ${credential.id}`);
    seen.add(credential.id);
    if (credential.expiresOn !== null && credential.expiresOn !== undefined) {
      parseIsoDate(credential.expiresOn);
    } else if (credential.expiresOn === undefined) {
      throw new Error(`Credential ${credential.id} must set expiresOn to a YYYY-MM-DD date or null.`);
    }
    if (credential.action !== undefined && typeof credential.action !== 'string') {
      throw new Error(`Credential ${credential.id} has a non-string action.`);
    }
    return credential;
  });
}

export function loadInventory(file = DEFAULT_INVENTORY_FILE) {
  const parsed = JSON.parse(readFileSync(file, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.credentials)) {
    throw new Error(`${file} must contain a credentials array.`);
  }
  return validateCredentials(parsed.credentials);
}

/** Dated credentials whose expiry is at most LEAD_DAYS away, sorted soonest/overdue first. */
export function dueReminders(credentials, now = new Date()) {
  const reminders = [];
  for (const credential of validateCredentials(credentials)) {
    if (credential.status !== 'active' || credential.expiresOn === null) continue;
    const daysUntil = daysUntilExpiry(credential.expiresOn, now);
    if (daysUntil <= LEAD_DAYS) reminders.push({ ...credential, daysUntil });
  }
  return reminders.sort((a, b) => a.daysUntil - b.daysUntil
    || a.expiresOn.localeCompare(b.expiresOn)
    || a.id.localeCompare(b.id));
}

export function formatExpiryStatus(daysUntil) {
  if (daysUntil === 0) return 'expires today';
  if (daysUntil > 0) return `expires in ${daysUntil} ${daysUntil === 1 ? 'day' : 'days'}`;
  const overdue = -daysUntil;
  return `expired ${overdue} ${overdue === 1 ? 'day' : 'days'} ago`;
}

export function formatReminderBody(reminders, runUrl = null) {
  const lines = [
    REMINDER_MARKER,
    'A tracked deployment credential is inside the 30-day expiry window. Rotate it before it expires and verify the deployment; see `docs/CREDENTIALS.md` for the steps and verification checklist.',
    '',
    ...reminders.map((reminder) => (
      `- **${reminder.name}** on ${reminder.holder} (${reminder.scope}) — expires ${reminder.expiresOn} (${formatExpiryStatus(reminder.daysUntil)}). Inventory id: \`${reminder.id}\`.`
    )),
    '',
    'After rotating, record the new expiry date in `deploy/credentials.json` and `docs/CREDENTIALS.md`.',
  ];
  if (runUrl) lines.push('', `Last check: ${runUrl}`);
  return lines.join('\n');
}

export function formatResolvedComment(runUrl = null) {
  const text = 'All tracked deployment credentials in `deploy/credentials.json` are outside the 30-day expiry window. Closing this reminder.';
  return runUrl ? `${text} Last check: ${runUrl}` : text;
}

/** Only issues authored by the GitHub Actions bot with the marker are ours to edit, close or reopen. */
function isManagedReminderIssue(issue) {
  return issue?.title === ISSUE_TITLE
    && REMINDER_AUTHORS.has(issue.author?.login)
    && issue.author?.is_bot === true
    && typeof issue.body === 'string'
    && issue.body.includes(REMINDER_MARKER);
}

/**
 * Plans one issue lifecycle action set from due reminders and existing owned exact-title issues.
 * Deduplicates: existing issues are updated/reopened instead of creating another, extra open duplicates are
 * closed, and a clear run comments and closes an open issue once.
 */
export function planReminderActions({ reminders, existingIssues, runUrl = null }) {
  const matches = existingIssues
    .filter(isManagedReminderIssue)
    .sort((a, b) => a.number - b.number);
  const openMatches = matches.filter((issue) => issue.state === 'OPEN');

  if (reminders.length > 0) {
    const body = formatReminderBody(reminders, runUrl);
    const canonical = openMatches[0] ?? matches[0];
    if (!canonical) return [{ type: 'create', title: ISSUE_TITLE, body }];
    const actions = [{ type: 'update', number: canonical.number, body }];
    if (canonical.state !== 'OPEN') actions.push({ type: 'reopen', number: canonical.number });
    for (const duplicate of openMatches.filter((issue) => issue.number !== canonical.number)) {
      actions.push({
        type: 'comment',
        number: duplicate.number,
        body: `Closing duplicate reminder; tracking continues in #${canonical.number}.`,
      });
      actions.push({ type: 'close', number: duplicate.number });
    }
    return actions;
  }

  const comment = formatResolvedComment(runUrl);
  return openMatches.flatMap((issue) => [
    { type: 'comment', number: issue.number, body: comment },
    { type: 'close', number: issue.number },
  ]);
}

async function applyReminderAction(runner, action) {
  switch (action.type) {
    case 'create':
      await runner(['issue', 'create', '--title', action.title, '--body', action.body]);
      break;
    case 'update':
      await runner(['issue', 'edit', String(action.number), '--body', action.body]);
      break;
    case 'reopen':
      await runner(['issue', 'reopen', String(action.number)]);
      break;
    case 'comment':
      await runner(['issue', 'comment', String(action.number), '--body', action.body]);
      break;
    case 'close':
      await runner(['issue', 'close', String(action.number)]);
      break;
    default:
      throw new Error(`Unknown reminder action: ${action.type}`);
  }
}

function describeAction(action) {
  switch (action.type) {
    case 'create': return `Created reminder issue "${action.title}".`;
    case 'update': return `Updated reminder issue #${action.number}.`;
    case 'reopen': return `Reopened reminder issue #${action.number}.`;
    case 'comment': return `Commented on reminder issue #${action.number}.`;
    case 'close': return `Closed reminder issue #${action.number}.`;
    default: return `Applied ${action.type}.`;
  }
}

export async function runCredentialReminders(options = {}) {
  const {
    credentials = loadInventory(),
    now = new Date(),
    runner = defaultRunner,
    runUrl = process.env.RUN_URL ?? null,
    log = (line) => console.log(line),
  } = options;
  const reminders = dueReminders(credentials, now);
  const output = await runner([
    'issue', 'list', '--state', 'all', '--limit', '100',
    '--search', `in:title "${ISSUE_TITLE}"`,
    '--json', 'number,title,state,body,author',
  ]);
  let existingIssues;
  try {
    existingIssues = JSON.parse(output);
  } catch {
    throw new Error('gh issue list did not return JSON.');
  }
  if (!Array.isArray(existingIssues)) throw new Error('gh issue list returned an unexpected payload.');
  const actions = planReminderActions({ reminders, existingIssues, runUrl });
  for (const action of actions) {
    await applyReminderAction(runner, action);
    log(describeAction(action));
  }
  if (reminders.length === 0) {
    log(`No tracked deployment credentials expire within ${LEAD_DAYS} days.`);
  } else {
    for (const reminder of reminders) {
      log(`Due: ${reminder.name} (${reminder.id}) expires ${reminder.expiresOn} (${formatExpiryStatus(reminder.daysUntil)}).`);
    }
  }
  return { reminders, actions };
}

async function main() {
  await runCredentialReminders();
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().then((code) => { process.exitCode = code; }, (error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
