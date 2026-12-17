/**
 * Demo mode: the real web app against an in-memory PGlite seeded with example data.
 * Turned on only by JOBFILL_DEMO=1, and refused when a real database is configured.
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
      'JOBFILL_DEMO=1 runs against an in-memory demo database, so DATABASE_URL must not be set. '
      + 'Unset JOBFILL_DEMO for a real install, or unset DATABASE_URL for the demo.',
    );
  }
  if (env.SITE_LANDING_ONLY === '1') {
    throw new Error('JOBFILL_DEMO=1 serves the app, so it cannot run together with SITE_LANDING_ONLY=1.');
  }
}

/** The fixed owner every demo visitor is signed in as; no Google account or session is involved. */
export const DEMO_OWNER = {
  name: 'Lena Hoffmann',
  email: 'lena.hoffmann@example.com',
  image: null,
} as const;
