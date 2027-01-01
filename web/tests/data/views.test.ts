import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import * as schema from '@/lib/db/schema';
import { foundApplications, pendingEmails } from '@/lib/emails';
import { COMPANY_LIMIT, addJob, companyOptions, deleteJob, jobCard, listJobCards, setStatus } from '@/lib/jobs';
import { analytics, weekJobs } from '@/lib/analytics';
import { norm } from '@shared/text';
import { addActivity } from '@/lib/activities';
import { calendarItems, listCalendarJobs } from '@/lib/calendar';
import { dayMoment } from '@/lib/dates';
import { waitingNotifications } from '@/lib/notifications';
import { eventKey } from '@/lib/whats-new';
import { blank, dataSuite } from '../fixtures/data';

const { queries, db, add } = dataSuite();

describe('waiting notifications', () => {
  const mail = (overrides: Partial<typeof schema.emails.$inferInsert> & { id: string }) => ({
    from: 'HR <hr@secret.test>',
    subject: 'Secret subject',
    excerpt: 'private excerpt',
    receivedAt: new Date('2026-12-01T10:00:00Z'),
    kind: 'rejected' as const,
    phrase: '',
    state: 'pending' as const,
    ...overrides,
  });

  it('reads the waiting set in two narrow queries, matches Today, and never exposes mail content', async () => {
    const live = (await addJob(db, { ...blank, company: 'Acme', title: 'Developer' }, 'applied')).id;
    const trashed = await add('Old Co', 'Analyst');
    await deleteJob(db, trashed);
    await db.insert(schema.emails).values([
      mail({ id: 'reply-live', jobId: live, kind: 'rejected', receivedAt: new Date('2026-12-02T10:00:00Z') }),
      mail({ id: 'reply-unlinked', jobId: null, kind: 'interview', company: 'Leak Co', role: 'Leak Role', receivedAt: new Date('2026-12-04T10:00:00Z') }),
      mail({ id: 'reply-trashed', jobId: trashed, kind: 'offer', receivedAt: new Date('2026-12-03T10:00:00Z') }),
      mail({
        id: 'found-1', jobId: null, kind: 'received', state: 'found', company: 'Foundco', role: 'Analyst',
        receivedAt: new Date('2026-12-05T10:00:00Z'),
      }),
      mail({
        id: 'found-2', jobId: null, kind: 'rejected', state: 'found', company: 'Foundco GmbH', role: '',
        receivedAt: new Date('2026-12-06T10:00:00Z'),
      }),
      mail({
        id: 'found-3', jobId: null, kind: 'offer', state: 'found', company: '', role: '',
        receivedAt: new Date('2026-12-07T10:00:00Z'),
      }),
    ]);
    const todayReplies = await pendingEmails(db);
    const todayFound = await foundApplications(db);
    expect(todayReplies.map((email) => email.id)).toContain('reply-trashed');
    queries.length = 0;

    const feed = await waitingNotifications(db);

    expect(queries).toHaveLength(2);
    expect(queries[0]).toMatch(/^select/i);
    expect(queries[0]).toMatch(/"emails"\."id", "emails"\."kind", "emails"\."invited", "emails"\."confidence", "emails"\."received_at", "jobs"\."id", "jobs"\."company", "jobs"\."title"/);
    expect(queries[0]).toMatch(/left join "jobs" on .*"jobs"\."deleted_at" is null/);
    expect(queries[1]).toMatch(/^select "id", "company", "role", "kind", "invited", "received_at" from "emails"/);
    expect(queries.join('\n')).not.toMatch(/"(subject|excerpt|from|reason|phrase|words_kind)"/);

    // Newest first: found-3, found-2 (group), reply-unlinked, reply-live. Foundco's two emails are one event.
    expect(feed).toEqual({
      total: 4,
      events: [
        { id: eventKey('found-3'), type: 'found', kind: 'offer', at: new Date('2026-12-07T10:00:00Z').getTime() },
        {
          id: eventKey('found-2'), type: 'found', kind: 'rejected', company: 'Foundco', title: 'Analyst',
          at: new Date('2026-12-06T10:00:00Z').getTime(),
        },
        { id: eventKey('reply-unlinked'), type: 'reply', kind: 'interview', at: new Date('2026-12-04T10:00:00Z').getTime() },
        {
          id: eventKey('reply-live'), type: 'reply', kind: 'rejected', jobId: live, company: 'Acme', title: 'Developer',
          at: new Date('2026-12-02T10:00:00Z').getTime(),
        },
      ],
    });
    // The same found group Today shows, with the deciding (last) email's kind and id.
    const group = todayFound.find((found) => found.company === 'Foundco')!;
    expect(group.ids).toEqual(['found-1', 'found-2']);
    expect(group.role).toBe('Analyst');
    expect(feed.events.find((event) => event.type === 'found' && event.company === 'Foundco')?.id).toBe(eventKey(group.ids.at(-1)!));
    const text = JSON.stringify(feed);
    expect(text).not.toContain('Secret');
    expect(text).not.toContain('private excerpt');
    expect(text).not.toContain('hr@secret.test');
    expect(text).not.toContain('Leak');
    expect(text).not.toContain('reply-live');
    for (const event of feed.events) {
      expect(Object.keys(event).sort()).toEqual(expect.arrayContaining(['at', 'id', 'kind', 'type']));
      for (const key of Object.keys(event)) {
        expect(['at', 'company', 'id', 'jobId', 'kind', 'title', 'type']).toContain(key);
      }
    }
  });

  it('caps the events at 50 newest first and keeps the full total', async () => {
    const start = Date.parse('2026-12-01T10:00:00Z');
    await db.insert(schema.emails).values(Array.from({ length: 55 }, (_, index) => mail({
      id: `many-${index}`,
      jobId: null,
      kind: 'received',
      state: 'pending',
      receivedAt: new Date(start + index * 60_000),
    })));
    queries.length = 0;

    const feed = await waitingNotifications(db);

    expect(queries).toHaveLength(2);
    expect(feed.total).toBe(55);
    expect(feed.events).toHaveLength(50);
    expect(feed.events[0]!.id).toBe(eventKey('many-54'));
    expect(feed.events.at(-1)!.id).toBe(eventKey('many-5'));
    for (let index = 1; index < feed.events.length; index++) {
      expect(feed.events[index - 1]!.at).toBeGreaterThanOrEqual(feed.events[index]!.at);
    }
  });
});

describe('calendar queries', () => {
  it('reads one visible range in six narrow bounded queries without deleted jobs or extra columns', async () => {
    const sentAt = dayMoment('2026-12-01');
    const { id: live } = await addJob(db, { ...blank, company: 'Acme', title: 'Developer' }, 'applied', sentAt);
    const { id: gone } = await addJob(db, { ...blank, company: 'Gone Co', title: 'Developer' }, 'applied', sentAt);
    await setStatus(db, live, 'interviewing', new Date('2026-12-03T10:00:00Z'));
    await addActivity(db, live, { kind: 'interview', day: '2026-12-04', time: '14:30', notes: 'Panel' });
    await db.insert(schema.emails).values({
      id: 'calendar-mail', jobId: live, from: 'HR <hr@acme.de>', subject: 'Interview', excerpt: 'Come in',
      receivedAt: new Date('2026-12-02T10:00:00Z'), kind: 'interview', phrase: '', state: 'accepted',
    });
    await addActivity(db, gone, { kind: 'follow-up', day: '2026-12-05', time: null, notes: '' });
    await deleteJob(db, gone);
    await db.insert(schema.calendarEntries).values({ id: '11111111-1111-4111-8111-111111111111', title: 'Career fair', day: '2026-12-06', time: null, notes: '' });
    queries.length = 0;

    const items = await calendarItems(db, { from: '2026-12-01', to: '2026-12-31' });
    expect(items.map((item) => item.type).sort()).toEqual(['applied', 'email', 'interview', 'mine', 'status']);
    expect(queries).toHaveLength(6);
    for (const query of queries) expect(query).toMatch(/^select/i);
    const selected = queries.map((query) => query.slice(0, query.indexOf(' from '))).join('\n');
    expect(selected).not.toMatch(/"(excerpt|from|subject|posting_text|company_meta|requirements|tasks|revision|url_key|location)"/);
    expect(queries.join('\n')).toMatch(/at time zone/);
    expect(queries.join('\n')).not.toMatch(/Gone Co/);
    // Every query over a job table filters to live jobs; calendar entries need no job join.
    expect(queries.filter((query) => /"jobs"/.test(query))).toHaveLength(5);
    expect(queries.join('\n')).toMatch(/"calendar_entries"\."day" >= \$/);
    expect(queries.join('\n')).toMatch(/row_number\(\) over \(partition by "emails"\."job_id", "interview_invitations"\."uid"/);
    expect(queries.join('\n')).toMatch(/"emails"\."state" in/);
    expect(queries.join('\n')).toMatch(/"interview_invitation_decisions"/);

    queries.length = 0;
    const jobs = await listCalendarJobs(db);
    expect(jobs.map((job) => job.id)).toEqual([live]);
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/"(notes|location|url|posting_text|revision)"/);
  });
});

describe('analytics queries', () => {
  it('pins the two aggregate reads behind the analytics page, and the week drill-down', async () => {
    const id = await addJob(db, {
      ...blank, company: 'Acme', url: 'https://www.linkedin.com/jobs/view/1', appliedAt: new Date('2026-12-08T09:00:00Z'),
    }, 'applied');
    await setStatus(db, id.id, 'interviewing', new Date('2026-12-10T09:00:00Z'));
    queries.length = 0;

    const data = await analytics(db, { from: '2026-12-07', to: '2026-12-13' });
    expect(data.sources).toEqual([{ source: 'LinkedIn', sent: 1, heard: 1, interviewing: 1 }]);
    expect(data.stages).toEqual([{ status: 'applied', days: 2, spans: 1 }]);
    // Weeks/totals/sources in one grouped pass, plus completed stage spans. Nothing reads job prose or mail.
    expect(queries).toHaveLength(2);
    expect(queries.join('\n')).not.toMatch(/"(notes|url|url_key|location|excerpt|subject|revision|company|title|posting_text)"/);
    expect(queries[0]).toMatch(/grouping sets \(\(1\), \(2\), \(\)\)/);
    expect(queries[1]).toMatch(/lead\("status_events"\."at"\) over/);

    queries.length = 0;
    expect((await weekJobs(db, { from: '2026-12-07', to: '2026-12-13' }, '2026-12-07')).map((job) => job.id)).toEqual([id.id]);
    expect(queries).toHaveLength(1);
    // Only the columns the drill-down draws, and only the week's live, sent jobs.
    expect(queries[0]).toMatch(/^select "id", "company", "title", "status", "source", "applied_at" from "jobs"/);
    expect(queries[0]).toMatch(/"jobs"\."deleted_at" is null/);
  });

  it('migrates the range and per-job history indexes', async () => {
    const indexes = await db.select({ definition: sql<string>`indexdef` })
      .from(sql`pg_indexes`)
      .where(sql`indexname in ('jobs_applied_at', 'status_events_job_at')`);

    expect(indexes.map(({ definition }) => definition)).toEqual(expect.arrayContaining([
      expect.stringMatching(/INDEX jobs_applied_at .*\(applied_at\).*WHERE.*applied_at IS NOT NULL.*deleted_at IS NULL/),
      expect.stringMatching(/INDEX status_events_job_at .*\(job_id, at, id\)$/),
    ]));
    // The autocomplete's grouped recency query is a fast sequential read at this size; no index
    // that the planner ignores is left behind.
    expect(await db.select({ definition: sql<string>`indexdef` }).from(sql`pg_indexes`)
      .where(sql`indexname = 'jobs_company'`)).toEqual([]);
  });

  it('keeps the board’s single job-card query for the new tag and favourite filters', async () => {
    await addJob(db, {
      ...blank, company: 'Acme', tags: ['Frontend', 'Berlin'], favourite: true, salary: '80–95k €', arrangement: 'remote',
    }, 'saved');
    queries.length = 0;

    const [card] = (await listJobCards(db)).map(jobCard);
    expect(card).toMatchObject({ tags: ['Frontend', 'Berlin'], favourite: true, salary: '80–95k €', arrangement: 'remote' });
    expect(queries).toHaveLength(1);
  });

  it('caps company autocomplete at 500 names and de-duplicates their normalized spelling', async () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const at = (offset: number) => new Date(now.getTime() - offset * 1000);
    const job = (id: string, company: string, offset: number) => ({
      id, company, title: 'Engineer', location: '', url: '', urlKey: '', source: '', notes: '',
      status: 'saved' as const, salary: '', arrangement: null, tags: [], favourite: false,
      createdAt: at(offset), updatedAt: at(offset),
    });
    await db.insert(schema.jobs).values(
      Array.from({ length: COMPANY_LIMIT + 20 }, (_, index) => job(`company-${index}`, `Company ${String(index).padStart(3, '0')}`, index + 10)),
    );
    // Two spellings of one company, newest first: one option, keeping the newest spelling.
    await db.insert(schema.jobs).values([
      job('company-acme-old', '  acme  ', 2),
      job('company-acme-new', 'ACME', 1),
    ]);
    queries.length = 0;

    const options = await companyOptions(db);
    expect(queries).toHaveLength(1);
    expect(options).toHaveLength(COMPANY_LIMIT);
    expect(options.filter((option) => norm(option.company) === 'acme')).toEqual([{ company: 'ACME' }]);
    expect(new Set(options.map((option) => norm(option.company))).size).toBe(COMPANY_LIMIT);
  });
});
