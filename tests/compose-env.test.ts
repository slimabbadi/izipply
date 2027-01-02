// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(join(import.meta.dirname, '..', path), 'utf8');

/** Settings in the example file that the production containers don't take from it, and why. */
const NOT_PASSED = new Set([
  'DATABASE_URL', // Compose builds it from POSTGRES_PASSWORD.
  'DEV_SKIP_SIGN_IN', // Development only; production builds ignore it.
  'GOOGLE_APPLICATION_CREDENTIALS', // Compose mounts PUBSUB_KEY_FILE at a fixed path.
  'COMPOSE_PROFILES', // Read by Compose itself.
  'SITE_LANDING_ONLY', // For a host that serves only the public pages, never beside the private app.
]);

it('passes every setting the example file tells a self-hoster to set to the production containers', () => {
  const documented = [...read('web/.env.example').matchAll(/^(?:# )?([A-Z][A-Z0-9_]+)=/gm)].map((match) => match[1]!);
  const passed = new Set([...read('docker-compose.prod.yml').matchAll(/\$\{([A-Z0-9_]+)/g)].map((match) => match[1]!));
  expect(documented).toContain('CLIENT_IP_HEADER');
  expect(documented.filter((name) => !passed.has(name) && !NOT_PASSED.has(name))).toEqual([]);
});
