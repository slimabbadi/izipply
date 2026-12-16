import rule from '../../eslint-rules/status-event-order.mjs';
import { errors, tester } from './tester.mjs';

const IMPORT = "import { statusEvents, jobs } from './db/schema';\n";
const NAMESPACE = "import * as schema from './db/schema';\n";
const bad = (code, count = 1) => ({ code, errors: errors('order', count) });

tester.run('status-event-order', rule, {
  valid: [
    // The shared helpers carry the lifecycle rank and id together.
    `${IMPORT}db.select().from(statusEvents).orderBy(...statusEventOrder('asc'))`,
    `${IMPORT}db.select().from(statusEvents).orderBy(...statusEventOrder('desc'))`,
    `${IMPORT}db.select().from(statusEvents).orderBy(asc(statusEvents.at), asc(statusEventRank(statusEvents.status)), asc(statusEvents.id))`,
    `${NAMESPACE}db.select().from(schema.statusEvents).orderBy(desc(schema.statusEvents.at), desc(statusEventRank(schema.statusEvents.status)))`,
    // Other tables and columns are not status event history.
    `${IMPORT}db.select().from(jobs).orderBy(desc(jobs.updatedAt), jobs.id)`,
    `${IMPORT}db.select().from(statusEvents).orderBy(asc(statusEvents.id))`,
    // SQL either has no order by, orders another column, or carries the shared rank.
    `${IMPORT}db.execute(sql\`select * from status_events\`)`,
    `${IMPORT}db.execute(sql\`select * from status_events where job_id = \${id}\`)`,
    `${IMPORT}db.execute(sql\`select * from status_events order by at, \${statusEventRank(statusEvents.status)}, id\`)`,
    `${NAMESPACE}db.execute(sql\`select * from status_events order by at, status_rank desc nulls last, id\`)`,
    `${NAMESPACE}db.execute(sql\`select * from jobs order by at desc, id\`)`,
  ],
  invalid: [
    bad(`${IMPORT}db.select().from(statusEvents).orderBy(asc(statusEvents.at), asc(statusEvents.id))`),
    bad(`${IMPORT}db.select().from(statusEvents).orderBy(desc(statusEvents.at), desc(statusEvents.id))`),
    bad(`${IMPORT}db.select().from(statusEvents).orderBy(asc(statusEvents.at))`),
    bad(`${NAMESPACE}db.select().from(schema.statusEvents).orderBy(asc(schema.statusEvents.at), asc(schema.statusEvents.id))`),
    bad(`import { statusEvents as se } from '../lib/db/schema';\ndb.select().from(se).orderBy(asc(se.at), asc(se.id))`),
    bad(`${IMPORT}db.execute(sql\`select * from status_events order by at desc, id\`)`),
    bad(`${NAMESPACE}db.execute(sql\`select * from status_events se order by at desc, kind, event_id\`)`),
    bad(`${IMPORT}db.execute(sql\`select lead(\${statusEvents.at}) over (partition by \${statusEvents.jobId} order by \${statusEvents.at}, \${statusEvents.id}) from status_events\`)`),
  ],
});
