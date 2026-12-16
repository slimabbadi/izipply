import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const web = fileURLToPath(new URL('..', import.meta.url));
const HOME = join('lib', 'unprintable.ts');
/**
 * The character range that spells the unprintable rule. It lives in one file; a copy anywhere else
 * means two validators can drift, so the scan fails the build instead of leaving it to review.
 */
const MARKER = 'u0000-';

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

describe('the unprintable-character rule', () => {
  it('is written in exactly one file under lib and components', () => {
    const hits = [...sources(join(web, 'lib')), ...sources(join(web, 'components'))]
      .filter((path) => readFileSync(path, 'utf8').includes(MARKER))
      .map((path) => relative(web, path))
      .sort();

    expect(hits).toEqual([HOME]);
  });

  it('is the rule the five validators import', () => {
    for (const file of ['lib/posting-text.ts', 'lib/prep.ts', 'lib/templates.ts', 'lib/job-reference.ts', 'lib/ics.ts']) {
      expect(readFileSync(join(web, file), 'utf8')).toMatch(/from '\.\/unprintable'/);
    }
  });
});

/**
 * Most database tests boot from the template the global setup migrated once. Only tests that
 * exercise migrations themselves may build and migrate their own PGlite.
 */
describe('the web database tests', () => {
  const MIGRATION_TESTS = new Set(['data.test.ts']);

  it('use the migrated template instead of migrating a new PGlite', () => {
    const offenders = sources(join(web, 'tests'))
      .filter((path) => path.endsWith('.test.ts'))
      .filter((path) => {
        const source = readFileSync(path, 'utf8');
        return /new PGlite\(/.test(source) && /\bmigrate\(/.test(source);
      })
      .map((path) => relative(join(web, 'tests'), path))
      .filter((name) => !MIGRATION_TESTS.has(name));

    expect(offenders).toEqual([]);
  });
});

describe('the worker’s erase of Trash', () => {
  it('goes through the function that logs how many jobs it erased', () => {
    const worker = readFileSync(join(web, 'worker', 'index.ts'), 'utf8');
    expect(worker).toMatch(/purgeDueJobs\(db\)/);
    expect(worker).not.toMatch(/purgeExpiredJobs/);
  });
});

/**
 * Every route under app/api and what lets a request in. A new route fails here until it is listed with its
 * way in, so nothing that skips the owner's session arrives unnoticed. Each way in must show in the file.
 */
describe('the API routes', () => {
  const OWNER = /await viewer\(\)|viewer\(\) ===|requireOwner|canSync|signedIn/;
  const WAYS_IN: Record<string, { how: string; shows: RegExp }> = {
    'api/auth/[...all]/route.ts': { how: 'the sign-in library’s own handlers', shows: /toNextJsHandler|getAuth/ },
    'api/calendar/[token]/route.ts': { how: 'a private calendar token in the path, checked in createCalendarFeedHandler', shows: /createCalendarFeedHandler/ },
    'api/events/route.ts': { how: 'the owner’s session', shows: OWNER },
    'api/export/route.ts': { how: 'the owner’s session', shows: OWNER },
    'api/gmail/callback/route.ts': { how: 'the owner’s session', shows: OWNER },
    'api/gmail/connect/route.ts': { how: 'the owner’s session', shows: OWNER },
    'api/health/route.ts': { how: 'nothing: it answers 204 and reads no data', shows: /204/ },
    'api/import/route.ts': { how: 'the owner’s session, checked against the same origin', shows: /await viewer\(\)[\s\S]*sameOrigin/ },
    'api/jobs/[id]/viewed/route.ts': { how: 'the owner’s session', shows: OWNER },
    'api/mcp/route.ts': { how: 'an mcp device token, checked in createMcpHttpHandler', shows: /createMcpHttpHandler/ },
    'api/notifications/route.ts': { how: 'a sync device token, or the owner’s session', shows: /canSync/ },
    'api/pair/route.ts': { how: 'a one-time pairing code, checked in createPairHandler', shows: /createPairHandler/ },
    'api/sync/route.ts': { how: 'a sync device token, or the owner’s session', shows: /canSync/ },
  };

  it('are all listed, with the way in each one shows', () => {
    const found = sources(join(web, 'app', 'api')).map((path) => relative(join(web, 'app'), path).split(sep).join('/')).sort();
    expect(found).toEqual(Object.keys(WAYS_IN).sort());
    for (const [file, { how, shows }] of Object.entries(WAYS_IN)) {
      expect(readFileSync(join(web, 'app', file), 'utf8'), `${file}: ${how}`).toMatch(shows);
    }
  });

  it('compare a pairing code only in constant time, with a key the database doesn’t hold', () => {
    const source = readFileSync(join(web, 'lib', 'pairing.ts'), 'utf8');
    expect(source).toContain('timingSafeEqual(');
    expect(source).toContain('createHmac(');
    // A code or its hash is never matched with an operator or a query on the hash column.
    expect(source).not.toMatch(/[!=]==?\s*(?:row|match|candidate)\.hash|\.hash\s*[!=]==?/);
    expect(source).not.toMatch(/eq\(pairingCodes\.hash/);
  });
});

/**
 * The database refuses a no-response closure on any status but applied, so a status write that
 * leaves the closure in place fails at runtime. Every update of jobs that sets a status must also
 * say what happens to noResponseAt.
 */
describe('status writes on jobs', () => {
  it('each say what happens to the no-response closure', () => {
    const misses = sources(join(web, 'lib')).flatMap((path) => {
      const text = readFileSync(path, 'utf8');
      return [...text.matchAll(/update\(jobs\)([\s\S]*?)\.where\(/g)]
        .filter(([, set]) => /\bstatus\b|\.\.\.fields/.test(set!) && !/noResponseAt/.test(set!))
        .map((match) => `${relative(web, path)}:${text.slice(0, match.index).split('\n').length}`);
    });
    expect(misses).toEqual([]);
  });
});
