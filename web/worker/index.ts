/**
 * Keeps izipply up to date with Gmail. Gmail pushes a note to Pub/Sub when the inbox changes; the
 * worker then reads what arrived, files job emails, and tells open pages to refresh. Run it next
 * to the web app with `pnpm worker`.
 */
import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import { PubSub } from '@google-cloud/pubsub';
import { Client } from 'pg';
import { db } from '../lib/db';
import type { LiveGmailClient } from '../lib/gmail-account';
import { getAccount, gmailClient, saveWatch, unseal } from '../lib/gmail-account';
import { discoverCached } from '../lib/emails';
import { pruneExpired, syncGmail } from '../lib/gmail-sync';
import { currentJudge } from '../lib/judge';
import { CHANNEL, notify } from '../lib/live';
import { addAutomatically } from '../lib/mcp/automatic';
import { errorLabel } from '../lib/mcp/errors';
import { purgeDueJobs } from '../lib/purge-jobs';
import { deleteStalePairingCodes } from '../lib/pairing';
import { logError, logInfo, pingHeartbeat, reportError } from '../lib/telemetry';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set. See web/README.md.`);
  return value;
}

const TOPIC = required('GMAIL_TOPIC');
const SUBSCRIPTION = required('PUBSUB_SUBSCRIPTION');
required('DATABASE_URL');

type Account = NonNullable<Awaited<ReturnType<typeof getAccount>>>;

// One client per connected token, so its access token is reused between checks.
let client: { sealed: string; gmail: LiveGmailClient } | null = null;
function gmailFor(account: Account): LiveGmailClient {
  if (client?.sealed !== account.refreshToken) {
    client = { sealed: account.refreshToken, gmail: gmailClient(unseal(account.refreshToken)) };
  }
  return client.gmail;
}

/** A watch lasts 7 days. Renewed once a day, as Gmail recommends. */
async function keepWatching(account: Account, gmail: LiveGmailClient): Promise<void> {
  if (account.watchExpiresAt && account.watchExpiresAt.getTime() - Date.now() > 6 * DAY) return;
  const { expiresAt } = await gmail.watch(TOPIC);
  await saveWatch(db, account, expiresAt);
  console.log(`Watching the inbox until ${expiresAt.toISOString()}`);
}

let backlog: NodeJS.Timeout | undefined;

async function checkOnce(reason: string): Promise<void> {
  // Trash empties with or without Gmail, and a failure there doesn't hold up mail. The next check retries.
  await purgeDueJobs(db).catch((error) => {
    logError('worker.purge_failed', { service: 'worker', error: error instanceof Error ? error.message : String(error) });
    return reportError(error, { service: 'worker', event: 'worker.purge_failed' });
  });
  const account = await getAccount(db);
  // With no mailbox there is nothing to read, but old mail still has to go.
  if (!account) return pruneExpired(db);
  const gmail = gmailFor(account);
  // Without the watch, the hourly check still finds new mail, only later.
  await keepWatching(account, gmail).catch((error) => {
    logError('worker.watch_failed', { service: 'worker', error: error instanceof Error ? error.message : String(error) });
    return reportError(error, { service: 'worker', event: 'worker.watch_failed' });
  });
  // Read each time, so a change in Settings applies to the next email.
  const judge = await currentJudge(db);
  const result = await syncGmail(db, gmailFor, { judge });
  // Emails downloaded before discovery existed: checked once each, a few per check.
  const past: Awaited<ReturnType<typeof discoverCached>> =
    result.state === 'done' ? await discoverCached(db, judge) : { checked: 0, found: 0, left: 0 };
  // Mail that just arrived can be the receipt an agent's application was waiting for.
  await addAutomatically(db, judge).catch((error) => {
    logError('worker.auto_add_failed', { service: 'worker', error: errorLabel(error) });
    return reportError(error, { service: 'worker', event: 'worker.auto_add_failed' });
  });
  logInfo('worker.check', {
    service: 'worker',
    reason,
    state: result.state,
    listed: result.listed,
    downloaded: result.downloaded,
    filed: result.filed,
    waiting: result.waiting,
    olderChecked: past.checked,
    olderFound: past.found,
    olderLeft: past.left,
  });
  if (result.state !== 'problem') {
    await pingHeartbeat(process.env.JOBFILL_WORKER_PING_URL);
  }
  await notify(db, CHANNEL.changed);
  clearTimeout(backlog);
  // Older mail is read a few at a time, so Gmail sees a trickle.
  const more = result.waiting > 0 || past.left > 0;
  if (more && (result.state === 'done' || result.state === 'paused')) {
    backlog = setTimeout(() => check('backlog'), 2 * MINUTE);
  }
}

// One check at a time. A request during a check runs once more right after it.
let running = false;
let again = false;
function check(reason: string): void {
  if (running) {
    again = true;
    return;
  }
  running = true;
  checkOnce(reason)
    .catch((error) => {
      logError('worker.check_failed', { service: 'worker', reason, error: error instanceof Error ? error.message : String(error) });
      return reportError(error, { service: 'worker', event: 'worker.check_failed', tags: { reason } });
    })
    .finally(() => {
      running = false;
      if (again) {
        again = false;
        check('new mail');
      }
    });
}

function listenToGmail() {
  const subscription = new PubSub().subscription(SUBSCRIPTION);
  // The note only says the inbox changed. The check reads what changed from Gmail's history.
  subscription.on('message', (message) => {
    message.ack();
    check('new mail');
  });
  subscription.on('error', (error) => {
    console.error('Lost the Pub/Sub connection, retrying in a minute:', error.message);
    subscription.removeAllListeners();
    subscription.close().catch((error) => console.error('Could not close the Pub/Sub subscription:', error));
    setTimeout(listenToGmail, MINUTE);
  });
  return subscription;
}

/** "Check now" in Settings arrives here. */
async function listenToApp(): Promise<Client> {
  const listener = new Client({ connectionString: process.env.DATABASE_URL });
  listener.on('notification', () => check('asked'));
  listener.on('error', (error) => {
    console.error('Lost the database connection:', error.message);
    if (process.env.NODE_ENV === 'production') process.exit(1);
    listener.end().catch((error) => console.error('Could not close the database listener:', error));
    setTimeout(() => void listenToApp().catch((e) => console.error(e)), 5000);
  });
  await listener.connect();
  await listener.query(`LISTEN ${CHANNEL.sync}`);
  return listener;
}

/** Pairing codes die in ten minutes; their rows are deleted an hour after that, even while no mailbox is connected. */
function sweepPairingCodes() {
  deleteStalePairingCodes(db)
    .catch((error) => logError('worker.pairing_sweep_failed', { service: 'worker', error: error instanceof Error ? error.message : String(error) }));
}

const listener = await listenToApp();
listenToGmail();
check('start');
// In case a push was missed. Reading the history costs one request when nothing changed.
setInterval(() => check('hourly'), 60 * MINUTE);
sweepPairingCodes();
setInterval(sweepPairingCodes, 60 * MINUTE);
console.log('izipply worker is running.');

if (process.env.NODE_ENV === 'production') {
  const health = async (response: ServerResponse) => {
    try {
      await listener.query('SELECT 1');
      response.writeHead(204).end();
    } catch {
      response.writeHead(503).end();
    }
  };
  createServer((_, response) => {
    health(response).catch((error) => {
      console.error('Health check failed:', error);
      response.destroy();
    });
  }).listen(3401, '127.0.0.1');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(0));
