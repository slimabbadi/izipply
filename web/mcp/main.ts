/**
 * Local-only izipply MCP server over stdio. It talks to the same PostgreSQL database as the web app
 * and opens no network listener. Run it with `pnpm mcp` from web/; see web/MCP.md.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '../lib/db/schema';
import { LOCAL_OWNER } from '../lib/db/cloud-pool';
import { assertSingleOwnerRuntime } from '../lib/deployment';
import { errorLabel } from '../lib/mcp/errors';
import { createJobfillMcpServer } from './server';

assertSingleOwnerRuntime();
const connectionString = process.env.DATABASE_URL?.trim();
if (!connectionString) {
  console.error('DATABASE_URL is not set. Copy web/.env.example to web/.env.local, or set it for this process.');
  process.exit(1);
}

// A small pool of its own, so closing the client can close the connections instead of leaving the
// process alive. Two connections are enough for one owner's tools.
const pool = new Pool({ connectionString, max: 2, options: '-c app.user_id=' + LOCAL_OWNER });
pool.on('error', (error) => console.error('izipply MCP database connection failed:', errorLabel(error)));
const db = drizzle(pool, { schema });
const server = createJobfillMcpServer({ db });

const closeFailed = (what: string) => (error: unknown) => console.error(`Could not close ${what}:`, errorLabel(error));

let closing = false;
async function shutdown(reason: string) {
  if (closing) return;
  closing = true;
  console.error(`izipply MCP server stopping (${reason}).`);
  try {
    await server.close();
  } finally {
    await pool.end();
  }
  process.exit(0);
}

try {
  // Fail before the handshake if the database is missing or was never migrated.
  await db.execute(sql`select 1 from jobs limit 1`);
} catch (error) {
  console.error(
    'The izipply database is not reachable or has no jobs table. Check DATABASE_URL and run `pnpm db:migrate`.',
    errorLabel(error),
  );
  await pool.end().catch(closeFailed('the database pool'));
  process.exit(1);
}

const transport = new StdioServerTransport();
const stopFailed = (error: unknown) => {
  console.error('izipply MCP server could not stop cleanly:', errorLabel(error));
  process.exit(1);
};
transport.onclose = () => { shutdown('client disconnected').catch(stopFailed); };
process.once('SIGINT', () => { shutdown('SIGINT').catch(stopFailed); });
process.once('SIGTERM', () => { shutdown('SIGTERM').catch(stopFailed); });

try {
  await server.connect(transport);
} catch (error) {
  console.error('The izipply MCP server could not start:', errorLabel(error));
  await pool.end().catch(closeFailed('the database pool'));
  process.exit(1);
}

// stdout belongs to the protocol; status goes to stderr.
console.error('izipply MCP server ready on stdio.');
