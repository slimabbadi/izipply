import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

/**
 * Migrate one in-memory database for the whole run and dump it, so each test file boots from that
 * dump instead of replaying every migration.
 */
export default async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'jobfill-pglite-'));
  const template = join(directory, 'template.tar');
  const memory = new PGlite();
  try {
    await migrate(drizzle(memory), { migrationsFolder: fileURLToPath(new URL('../drizzle', import.meta.url)) });
    await writeFile(template, Buffer.from(await (await memory.dumpDataDir()).arrayBuffer()));
  } finally {
    await memory.close();
  }
  process.env.PGLITE_TEMPLATE_FILE = template;
  return async () => {
    delete process.env.PGLITE_TEMPLATE_FILE;
    await rm(directory, { recursive: true, force: true });
  };
}
