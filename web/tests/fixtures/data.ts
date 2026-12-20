import { afterEach } from 'vitest';
import { addJob } from '@/lib/jobs';
import { testDatabase, type TestDatabaseOptions } from './database';
import { expectStatusTimelineInvariant } from './timeline';

/**
 * The setup every file in tests/data shares: a PGlite database reset before each test, every
 * query it runs collected in `queries`, and `add` for a job with just a company and a title. Call it
 * once at the top of a test file, so each file gets its own database.
 */
export function dataSuite(options?: TestDatabaseOptions) {
  const queries: string[] = [];
  const db = testDatabase(queries, options);
  // Every write path exercised below has to keep applied events on the job's applied day.
  afterEach(() => expectStatusTimelineInvariant(db));
  const add = async (company: string, title = 'Developer', status: 'applied' | 'saved' = 'applied') =>
    (await addJob(db, { ...blank, company, title }, status)).id;
  return { queries, db, add };
}

export const blank = { company: '', title: '', location: '', url: '', notes: '', appliedAt: null };
export const rejection = {
  id: 'm1',
  from: 'HR <jobs@acme.de>',
  subject: 'Ihre Bewerbung',
  text: 'Wir haben uns für andere Kandidaten entschieden.',
  receivedAt: new Date('2026-12-01'),
};
