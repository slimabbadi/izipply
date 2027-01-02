/**
 * Reads mail izipply downloaded but never filed once more, and adds the applications it now recognises to Found
 * in your email. Run it after a release that taught the word lists something. Dry run by default: prints counts
 * only, never an id, subject or name. It asks no model and changes no job, status or filed email.
 *
 * Production runs the bundled copy: `node dist/reread-mail.mjs [--apply]`. Safe to run twice.
 */
import { Client } from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import * as schema from '../lib/db/schema';
import { rereadUnfiled } from '../lib/emails';

const args = process.argv.slice(2);
const url = process.env.DATABASE_URL?.trim();
if (args.some((arg) => arg !== '--apply')) {
  console.error('Usage: node dist/reread-mail.mjs [--apply]');
  process.exitCode = 2;
} else if (!url) {
  console.error('DATABASE_URL is not set. See web/README.md.');
  process.exitCode = 1;
} else {
  const client = new Client({ connectionString: url, statement_timeout: 60_000 });
  try {
    await client.connect();
    const report = await rereadUnfiled(drizzle(client, { schema }), { apply: args.includes('--apply') });
    const outcome = report.dryRun ? 'dry run, nothing written' : report.refused ? 'refused, nothing written' : 'applied';
    console.log(`Reread mail — ${outcome}`);
    console.log(`Never filed: ${report.scanned}`);
    console.log(`Left alone, company on the board: ${report.onBoard}`);
    console.log(`Read as an application now: ${report.emails}`);
    console.log(`New rows in Found: ${report.newApplications}`);
    console.log(`Stored: ${report.stored}`);
    if (report.refused) {
      console.error('Refused: more than 40 new rows. Nothing was written.');
      process.exitCode = 1;
    }
  } catch (error) {
    // A failed query carries its values, which can be mail text, so only the kind of error is shown.
    console.error('Rereading mail failed:', error instanceof Error ? error.name : 'unknown error');
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => console.error('Could not close the database connection.'));
  }
}
