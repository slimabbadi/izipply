/**
 * Demo mode: the real web app against one schema per visitor in a dedicated PostgreSQL database,
 * seeded with example data. Turned on only by JOBFILL_DEMO=1, and refused when a real database is configured.
 */
export function isDemoMode(env: Record<string, string | undefined> = process.env): boolean {
  return env.JOBFILL_DEMO === '1';
}

/** Throws at boot when the environment asks for two contradictory modes, so a real install never becomes a demo. */
export function assertDemoBootConfig(env: Record<string, string | undefined> = process.env): void {
  const raw = env.JOBFILL_DEMO?.trim();
  if (raw && raw !== '0' && raw !== '1') {
    throw new Error('JOBFILL_DEMO must be 1 to enable demo mode, or unset (or 0) in a real install.');
  }
  if (raw !== '1') return;
  if (env.DATABASE_URL?.trim()) {
    throw new Error(
      'JOBFILL_DEMO=1 runs against a dedicated demo database, so DATABASE_URL must not be set. '
      + 'Unset JOBFILL_DEMO for a real install, or unset DATABASE_URL for the demo.',
    );
  }
  if (env.SITE_LANDING_ONLY === '1') {
    throw new Error('JOBFILL_DEMO=1 serves the app, so it cannot run together with SITE_LANDING_ONLY=1.');
  }
}

/**
 * The Postgres connection string for the demo database. It prefers Neon's direct (unpooled) URL
 * because a session-level search_path is not safe behind PgBouncer's transaction pooling. Only
 * call this in demo mode; the DEMO_* variables are never read in a real install.
 */
export function demoDatabaseUrl(env: Record<string, string | undefined> = process.env): string {
  if (!isDemoMode(env)) throw new Error('A demo database URL was requested while demo mode is off.');
  const raw = env.DEMO_DATABASE_URL_UNPOOLED?.trim() || env.DEMO_DATABASE_URL?.trim();
  if (!raw) {
    throw new Error(
      'JOBFILL_DEMO=1 needs DEMO_DATABASE_URL_UNPOOLED (preferred) or DEMO_DATABASE_URL, '
      + 'pointing at a dedicated PostgreSQL database for the demo.',
    );
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('The demo database URL is not a valid URL.');
  }
  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error('The demo database URL must use postgres:// or postgresql://.');
  }
  if (!url.hostname) throw new Error('The demo database URL must include a host.');
  if (url.hostname.toLowerCase().includes('-pooler')) {
    throw new Error(
      'The demo database URL must be the direct (unpooled) connection, not a -pooler host: '
      + 'the demo sets a session search_path, which is not safe behind PgBouncer.',
    );
  }
  return raw;
}

/** Validates everything needed at server start, on top of the import-safe contradictions. */
export function assertDemoRuntimeConfig(env: Record<string, string | undefined> = process.env): void {
  assertDemoBootConfig(env);
  if (isDemoMode(env)) demoDatabaseUrl(env);
}

/** The fixed owner every demo visitor is signed in as; no Google account or session is involved. */
export const DEMO_OWNER = {
  name: 'Lena Hoffmann',
  email: 'lena.hoffmann@example.com',
  image: null,
} as const;
