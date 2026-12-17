import { PGlite } from '@electric-sql/pglite';
import type { DemoConnection, DemoDatabase } from '@/lib/demo/store';

/** Adapts one in-memory PGlite to the store's small connection interface. Tests run one step at a time. */
export function pgliteDemoDatabase(memory: PGlite): DemoDatabase {
  const connection: DemoConnection = {
    async query(text, params) {
      if (params && params.length > 0) {
        const result = await memory.query(text, params as unknown[]);
        return { rows: result.rows };
      }
      const results = await memory.exec(text);
      const last = results[results.length - 1];
      return { rows: last?.rows ?? [] };
    },
    release() {},
  };
  return {
    connect: async () => connection,
  };
}

export async function demoTestMemory(): Promise<{ memory: PGlite; db: DemoDatabase }> {
  const memory = new PGlite();
  return { memory, db: pgliteDemoDatabase(memory) };
}

function normalizeDefinition(value: unknown, schemaName: string): string {
  return String(value ?? '')
    .replaceAll(`"${schemaName}".`, '@schema.')
    .replaceAll(`${schemaName}.`, '@schema.')
    .replaceAll('"public".', '@schema.')
    .replaceAll('public.', '@schema.');
}

/**
 * The schema shape a migration builds: tables, columns, indexes, constraints, triggers, sequences and
 * functions, normalized so the visitor schema and a normal public migration compare equal.
 */
export async function schemaSnapshot(memory: PGlite, schemaName: string) {
  await memory.exec(`SET search_path TO "${schemaName}"`);
  try {
    const tables = await memory.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = $1 AND table_type = 'BASE TABLE' ORDER BY table_name`,
      [schemaName],
    );
    const columns = await memory.query<Record<string, unknown>>(
      `SELECT table_name, column_name, data_type, udt_name, is_nullable, column_default
       FROM information_schema.columns WHERE table_schema = $1
       ORDER BY table_name, ordinal_position`,
      [schemaName],
    );
    const indexes = await memory.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = $1 ORDER BY indexname`,
      [schemaName],
    );
    const constraints = await memory.query<{ conname: string; definition: string }>(
      `SELECT conname, pg_get_constraintdef(c.oid) AS definition
       FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
       WHERE n.nspname = $1 ORDER BY conname`,
      [schemaName],
    );
    const triggers = await memory.query<{ tgname: string; definition: string }>(
      `SELECT tgname, pg_get_triggerdef(t.oid) AS definition
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND NOT t.tgisinternal ORDER BY tgname`,
      [schemaName],
    );
    const sequences = await memory.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = $1 AND c.relkind = 'S' ORDER BY c.relname`,
      [schemaName],
    );
    const functions = await memory.query<{ proname: string; definition: string }>(
      `SELECT p.proname, pg_get_functiondef(p.oid) AS definition
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = $1 ORDER BY p.proname`,
      [schemaName],
    );
    return {
      tables: tables.rows.map((row) => row.table_name),
      columns: columns.rows.map((row) => Object.fromEntries(
        Object.entries(row).map(([key, value]) => [key, normalizeDefinition(value, schemaName)]),
      )),
      indexes: indexes.rows.map((row) => ({
        name: row.indexname,
        definition: normalizeDefinition(row.indexdef, schemaName),
      })),
      constraints: constraints.rows.map((row) => ({
        name: row.conname,
        definition: normalizeDefinition(row.definition, schemaName),
      })),
      triggers: triggers.rows.map((row) => ({
        name: row.tgname,
        definition: normalizeDefinition(row.definition, schemaName),
      })),
      sequences: sequences.rows.map((row) => row.relname),
      functions: functions.rows.map((row) => ({
        name: row.proname,
        definition: normalizeDefinition(row.definition, schemaName),
      })),
    };
  } finally {
    await memory.exec('SET search_path TO public');
  }
}
