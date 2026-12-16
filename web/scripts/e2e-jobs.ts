// Takes every live job off the list and puts exactly those back, so the end-to-end test can see Today
// with no live jobs without disturbing what sync holds. Run with DATABASE_URL set:
//   tsx scripts/e2e-jobs.ts --hide            prints the ids it hid
//   tsx scripts/e2e-jobs.ts --show '["id"]'
import { isNull } from 'drizzle-orm';
import { deleteJobs, restoreJobs } from '@/lib/bulk';
import { db } from '@/lib/db';
import { jobs } from '@/lib/db/schema';

if (process.argv[2] === '--hide') {
  const live = await db.select({ id: jobs.id }).from(jobs).where(isNull(jobs.deletedAt));
  const { deleted } = await deleteJobs(db, live.map((job) => job.id));
  console.log(JSON.stringify(deleted));
} else {
  await restoreJobs(db, JSON.parse(process.argv[3]) as string[]);
}
process.exit(0);
