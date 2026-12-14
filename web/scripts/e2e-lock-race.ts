// Runs a rematch against adding the same found application, many times, on two real Postgres connections, and
// prints what happened as JSON. Only this can deadlock: PGlite, which the unit tests use, has one connection.
// It works in a database of its own, which it creates and drops, because a rematch reads every waiting email.
// Run with DATABASE_URL set:
//   tsx scripts/e2e-lock-race.ts 200
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client, Pool } from 'pg';
import * as schema from '@/lib/db/schema';
import { addFoundJob, rematchCached } from '@/lib/emails';
import { addJob } from '@/lib/jobs';

const rounds = Number(process.argv[2]);
const name = `lock_race_${process.pid}`;
const url = new URL(process.env.DATABASE_URL!);

const server = new Client({ connectionString: url.href });
await server.connect();
await server.query(`create database ${name}`);
url.pathname = `/${name}`;
const pools = [0, 1].map(() => new Pool({ connectionString: url.href, max: 1 }));
const [rematching, adding] = pools.map((pool) => drizzle(pool, { schema }));
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

const result = { linkedFirst: 0, addedFirst: 0, errors: [] as string[], inconsistent: [] as unknown[] };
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
      const cause = (outcome.reason as { cause?: { code?: string; message?: string } }).cause;
      result.errors.push(cause?.code ?? String(outcome.reason));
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
} finally {
  await Promise.all(pools.map((pool) => pool.end()));
  await server.query(`drop database ${name} with (force)`);
  await server.end();
}
console.log(JSON.stringify(result));
process.exit(0);
