import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { Db } from '../db';
import * as schema from '../db/schema';
import { seedDemoDb } from './seed';

/** How many visitor databases one process keeps before evicting the least recently used. */
export const DEFAULT_MAX_VISITORS = 8;
/** A visitor's database is dropped after this long without a request. */
export const DEMO_IDLE_MS = 30 * 60_000;
const SWEEP_MS = 60_000;

interface Entry {
  ready: Promise<{ memory: PGlite; db: Db }>;
  lastUsed: number;
}

interface Template {
  bytes: Uint8Array;
  /** The migrated instance the template was dumped from, handed to the first visitor instead of closing it. */
  spare?: PGlite;
}

interface DemoState {
  template?: Promise<Template>;
  result?: Template;
  entries: Map<string, Entry>;
  timer?: ReturnType<typeof setInterval>;
  templateMs?: number;
}

const STATE_KEY = '__jobfillDemoState';

function state(): DemoState {
  const shared = globalThis as Record<string, unknown>;
  let current = shared[STATE_KEY] as DemoState | undefined;
  if (!current) {
    current = { entries: new Map() };
    shared[STATE_KEY] = current;
  }
  return current;
}

export function demoMaxVisitors(env: Record<string, string | undefined> = process.env): number {
  const raw = Number(env.JOBFILL_DEMO_VISITORS ?? '');
  return Number.isInteger(raw) && raw > 0 ? Math.min(raw, 64) : DEFAULT_MAX_VISITORS;
}

function migrationsFolder(): string {
  const override = process.env.JOBFILL_DRIZZLE_DIR?.trim();
  if (override) return resolve(override);
  const candidates = [resolve(process.cwd(), 'drizzle'), resolve(process.cwd(), 'web', 'drizzle')];
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error('The Drizzle migrations folder could not be found for demo mode.');
  return found;
}

interface PgliteAssets {
  fsBundle: Blob;
  pgliteWasmModule: WebAssembly.Module;
  initdbWasmModule: WebAssembly.Module;
}

let assetsPromise: Promise<PgliteAssets> | undefined;

/**
 * Loads PGlite's WASM and data files ourselves: PGlite's own `new URL(..., import.meta.url)`
 * lookup fails inside Next's bundled server, while reading the package files by path works there
 * and on Vercel. Both WASM modules are compiled once per process.
 */
function pgliteDistDirectory(): string {
  const candidates: string[] = [];
  const configured = process.env.JOBFILL_PGLITE_DIR?.trim();
  if (configured) candidates.push(configured);
  try {
    candidates.push(dirname(createRequire(import.meta.url).resolve('@electric-sql/pglite')));
  } catch {
    // Fall through to the working-directory candidates below.
  }
  const cwd = process.cwd();
  candidates.push(
    resolve(cwd, 'node_modules', '@electric-sql', 'pglite', 'dist'),
    resolve(cwd, 'web', 'node_modules', '@electric-sql', 'pglite', 'dist'),
    resolve(cwd, '..', 'node_modules', '@electric-sql', 'pglite', 'dist'),
  );
  const found = candidates.find((candidate) => candidate.startsWith('/') && existsSync(join(candidate, 'pglite.data')));
  if (!found) throw new Error('The PGlite package files could not be found for demo mode.');
  return found;
}

function pgliteAssets(): Promise<PgliteAssets> {
  assetsPromise ??= (async () => {
    const directory = pgliteDistDirectory();
    const data = readFileSync(join(directory, 'pglite.data'));
    const [pgliteWasmModule, initdbWasmModule] = await Promise.all([
      WebAssembly.compile(readFileSync(join(directory, 'pglite.wasm'))),
      WebAssembly.compile(readFileSync(join(directory, 'initdb.wasm'))),
    ]);
    return { fsBundle: new Blob([data]), pgliteWasmModule, initdbWasmModule };
  })().catch((error: unknown) => {
    assetsPromise = undefined;
    throw error;
  });
  return assetsPromise;
}

async function buildTemplate(): Promise<Template> {
  const started = performance.now();
  const memory = new PGlite(await pgliteAssets());
  try {
    await migrate(drizzle(memory), { migrationsFolder: migrationsFolder() });
    const dump = await memory.dumpDataDir();
    const bytes = new Uint8Array(await dump.arrayBuffer());
    const info = state();
    info.templateMs = Math.round(performance.now() - started);
    return { bytes, spare: memory };
  } catch (error) {
    await memory.close().catch((closeError: unknown) => {
      console.error('Could not close the failed demo database template:', closeError);
    });
    throw error;
  }
}

/**
 * Migrates one in-memory PGlite with the normal Drizzle migrations and dumps it, once per process.
 * Every visitor starts as a clone of that template and gets its own seed with dates relative to now.
 */
export function prepareDemoTemplate(): Promise<Template> {
  const info = state();
  if (!info.template) {
    info.template = buildTemplate().then((result) => {
      info.result = result;
      return result;
    }).catch((error: unknown) => {
      info.template = undefined;
      info.result = undefined;
      throw error;
    });
  }
  return info.template;
}

function closeEntry(ready: Promise<{ memory: PGlite; db: Db }>, reason: string): void {
  ready.then(({ memory }) => memory.close()).catch((error: unknown) => {
    console.error(`Could not close the ${reason} demo database:`, error);
  });
}

function ensureTimer(info: DemoState): void {
  if (info.timer) return;
  info.timer = setInterval(() => sweepIdle(Date.now()), SWEEP_MS);
  info.timer.unref?.();
}

function sweepIdle(now: number): void {
  const info = state();
  for (const [id, entry] of info.entries) {
    if (now - entry.lastUsed < DEMO_IDLE_MS) continue;
    info.entries.delete(id);
    closeEntry(entry.ready, 'idle');
  }
}

function evictToLimit(limit: number): void {
  const info = state();
  while (info.entries.size >= limit) {
    let oldest: { id: string; entry: Entry } | undefined;
    for (const [id, entry] of info.entries) {
      if (!oldest || entry.lastUsed < oldest.entry.lastUsed) oldest = { id, entry };
    }
    if (!oldest) break;
    info.entries.delete(oldest.id);
    closeEntry(oldest.entry.ready, 'evicted');
  }
}

async function createEntry(now: number): Promise<{ memory: PGlite; db: Db }> {
  const template = await prepareDemoTemplate();
  const memory = template.spare ?? new PGlite({
    ...(await pgliteAssets()),
    loadDataDir: new Blob([template.bytes as BlobPart]),
  });
  if (template.spare === memory) template.spare = undefined;
  try {
    const db = drizzle(memory, { schema }) as unknown as Db;
    await seedDemoDb(db, new Date(now));
    return { memory, db };
  } catch (error) {
    await memory.close().catch((closeError: unknown) => {
      console.error('Could not close the failed demo visitor database:', closeError);
    });
    throw error;
  }
}

async function visitorEntry(visitorId: string, now: number): Promise<{ memory: PGlite; db: Db }> {
  if (!visitorId) throw new Error('A demo visitor id is required.');
  const info = state();
  sweepIdle(now);
  const existing = info.entries.get(visitorId);
  if (existing) {
    existing.lastUsed = now;
    try {
      return await existing.ready;
    } catch (error) {
      if (info.entries.get(visitorId) === existing) info.entries.delete(visitorId);
      throw error;
    }
  }
  evictToLimit(demoMaxVisitors());
  const entry = { lastUsed: now } as Entry;
  entry.ready = createEntry(now).catch((error: unknown) => {
    if (info.entries.get(visitorId) === entry) info.entries.delete(visitorId);
    throw error;
  });
  info.entries.set(visitorId, entry);
  ensureTimer(info);
  return entry.ready;
}

/**
 * The database for one visitor. A new visitor gets a freshly cloned, migrated and seeded PGlite;
 * an existing one keeps its writes until it is idle for 30 minutes or pushed out by the LRU limit.
 */
export async function getDemoDb(visitorId: string, now = Date.now()): Promise<Db> {
  return (await visitorEntry(visitorId, now)).db;
}

/** The visitor's PGlite client, for the lazy drizzle database in db-proxy.ts. */
export async function getDemoClient(visitorId: string, now = Date.now()): Promise<PGlite> {
  return (await visitorEntry(visitorId, now)).memory;
}

/** Test and diagnostic view: how many visitor databases are open and how long the template took. */
export function demoStoreStats() {
  const info = state();
  return {
    visitors: info.entries.size,
    maxVisitors: demoMaxVisitors(),
    idleMs: DEMO_IDLE_MS,
    templateMs: info.templateMs ?? null,
  };
}

/** Closes every open demo database and drops the cached template. Used by tests. */
export async function resetDemoStoreForTests(): Promise<void> {
  const shared = globalThis as Record<string, unknown>;
  const info = shared[STATE_KEY] as DemoState | undefined;
  if (!info) return;
  if (info.timer) clearInterval(info.timer);
  const closes = [...info.entries.values()].map((entry) => entry.ready.then(({ memory }) => memory.close()));
  await Promise.allSettled(closes);
  const template = await info.template?.catch((error: unknown) => {
    console.error('The demo template failed before closing:', error);
    return undefined;
  });
  if (template?.spare) {
    await template.spare.close().catch((error: unknown) => {
      console.error('Could not close the demo template database:', error);
    });
    template.spare = undefined;
  }
  delete shared[STATE_KEY];
}
