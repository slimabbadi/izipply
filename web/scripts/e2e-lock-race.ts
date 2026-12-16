// Runs two lock-order races on real Postgres connections and prints what happened as JSON. Only this
// can deadlock: PGlite, which the unit tests use, has one connection.
// - A rematch against adding the same found application.
// - Storing the same email twice against accepting it.
// It works in a database of its own, which it creates and drops, because a rematch reads every waiting email.
// Run with DATABASE_URL set:
//   tsx scripts/e2e-lock-race.ts 200 8
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client, Pool } from 'pg';
import * as schema from '@/lib/db/schema';
import { acceptEmail, addFoundJob, fileEmail, rematchCached } from '@/lib/emails';
import { addJob } from '@/lib/jobs';
import { byWords, type Judge } from '@/lib/judge';

const rounds = Number(process.argv[2]);
const storeRounds = Number(process.argv[3] ?? 8);
const name = `lock_race_${process.pid}`;
const url = new URL(process.env.DATABASE_URL!);

const server = new Client({ connectionString: url.href });
await server.connect();
await server.query(`create database ${name}`);
url.pathname = `/${name}`;
const pools = [0, 1, 2].map(() => new Pool({ connectionString: url.href, max: 1 }));
const [rematching, adding, storing] = pools.map((pool) => drizzle(pool, { schema }));
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const errorCode = (reason: unknown) => {
  const error = reason as { code?: string; cause?: { code?: string; message?: string }; message?: string };
  return error.cause?.code ?? error.code ?? error.cause?.message ?? error.message ?? String(reason);
};

const result = {
  linkedFirst: 0, addedFirst: 0, errors: [] as string[], inconsistent: [] as unknown[],
  storeEmail: { rounds: storeRounds, accepted: 0, errors: [] as string[], inconsistent: [] as unknown[] },
};
try {
  await migrate(rematching, { migrationsFolder: new URL('../drizzle', import.meta.url).pathname });
  const applied = new Date(Date.now() - 2 * 86_400_000);
  const received = new Date(Date.now() - 86_400_000);
  for (let round = 0; round < rounds; round += 1) {
    // A company of its own each round, so a round reads and writes only its own job and email.
    const company = `Racer${round}`;
    const mailId = `mail-${round}`;
    const { id: jobId } = await addJob(rematching, { company, title: 'Developer', location: '', url: '', notes: '', appliedAt: applied }, 'applied');
    // An interview moves the job forward, so adding it writes the job row as well as the email.
    await rematching.insert(schema.emails).values({
      id: mailId, from: 'HR <jobs@example.de>', subject: 'Interview', excerpt: company, receivedAt: received,
      kind: 'interview', phrase: '', company, role: 'Developer', state: 'found',
    });
    // Sweep the two starts past each other, up to 12 ms either way, so every interleaving gets a turn.
    const offset = (round % 49) / 2 - 12;
    const outcomes = await Promise.allSettled([
      wait(Math.max(0, offset)).then(() => rematchCached(rematching)),
      wait(Math.max(0, -offset)).then(() => addFoundJob(adding, [mailId], company, 'Developer')),
    ]);
    for (const outcome of outcomes) {
      if (outcome.status === 'fulfilled') continue;
      result.errors.push(errorCode(outcome.reason));
    }
    if (outcomes.some((outcome) => outcome.status === 'rejected')) continue;
    const [email] = await rematching.select({ state: schema.emails.state, jobId: schema.emails.jobId })
      .from(schema.emails).where(eq(schema.emails.id, mailId));
    const [job] = await rematching.select({ status: schema.jobs.status }).from(schema.jobs).where(eq(schema.jobs.id, jobId));
    // Either the add filed it and moved the job, or the rematch made it a reply to check first.
    const state = `${email.state} ${email.jobId === jobId} ${job.status}`;
    if (state === 'accepted true interviewing') result.addedFirst += 1;
    else if (state === 'pending true applied') result.linkedFirst += 1;
    else result.inconsistent.push({ round, state });
  }

  // Hold the accepted email's row lock for a moment after the update, so the duplicate insert runs while
  // it is still open. Without the writeJobs lock around storeEmail, the duplicate store takes the job
  // row for share and waits on the email row, while the accept waits on the job row: a deadlock.
  await rematching.execute(sql.raw(
    'create function slow_email_update() returns trigger language plpgsql as $$ begin perform pg_sleep(0.2); return new; end $$',
  ));
  await rematching.execute(sql.raw(
    'create trigger slow_email_update after update on emails for each row execute function slow_email_update()',
  ));
  for (let round = 0; round < storeRounds; round += 1) {
    const company = `StoreRacer${round}`;
    const mailId = `store-${round}`;
    const { id: jobId } = await addJob(rematching, { company, title: 'Developer', location: '', url: '', notes: '', appliedAt: applied }, 'applied');
    const incoming = {
      id: mailId, from: `HR <jobs@${company.toLowerCase()}.example>`, subject: `Your application at ${company}`,
      text: 'Wir haben uns für andere Kandidaten entschieden.', receivedAt: received,
    };
    let reached!: () => void;
    let release!: () => void;
    const arrived = new Promise<void>((done) => { reached = done; });
    const paused = new Promise<void>((done) => { release = done; });
    const slowJudge: Judge = async (input) => {
      reached();
      await paused;
      return byWords(input);
    };
    // This store passes the duplicate check, then waits in the judge before it stores.
    const duplicate = fileEmail(storing, incoming, slowJudge);
    await arrived;
    const first = await fileEmail(rematching, incoming, byWords);
    if (first !== 'needs_review') result.storeEmail.inconsistent.push({ round, first });
    const accepting = acceptEmail(adding, mailId, jobId, 'interviewing');
    // Let the accept take the writeJobs lock, update the email row and pause in its trigger.
    await wait(100);
    release();
    const outcomes = await Promise.allSettled([accepting, duplicate]);
    for (const outcome of outcomes) {
      if (outcome.status === 'fulfilled') continue;
      result.storeEmail.errors.push(errorCode(outcome.reason));
    }
    if (outcomes.some((outcome) => outcome.status === 'rejected')) continue;
    const [email] = await rematching.select({ state: schema.emails.state, jobId: schema.emails.jobId })
      .from(schema.emails).where(eq(schema.emails.id, mailId));
    const [job] = await rematching.select({ status: schema.jobs.status }).from(schema.jobs).where(eq(schema.jobs.id, jobId));
    const state = `${email.state} ${email.jobId === jobId} ${job.status}`;
    if (state === 'accepted true interviewing' && outcomes[1].status === 'fulfilled' && outcomes[1].value === 'duplicate') {
      result.storeEmail.accepted += 1;
    } else {
      result.storeEmail.inconsistent.push({ round, state, duplicate: outcomes[1].status === 'fulfilled' ? outcomes[1].value : 'rejected' });
    }
  }
} finally {
  await Promise.all(pools.map((pool) => pool.end()));
  // end() returns before Postgres has closed the sessions. Dropping by force then kills one that is still
  // closing, and its pool throws the error.
  for (let tries = 0; tries < 100; tries += 1) {
    const open = await server.query('select 1 from pg_stat_activity where datname = $1', [name]);
    if (!open.rowCount) break;
    await wait(50);
  }
  await server.query(`drop database ${name} with (force)`);
  await server.end();
}
console.log(JSON.stringify(result));
process.exit(0);
