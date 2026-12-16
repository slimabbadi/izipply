// Soft-deletes jobs by id in one write, through the production bulk delete path, for large test batches.
// Run with DATABASE_URL set: tsx scripts/e2e-forget.ts '["job-1","job-2"]'
import { deleteJobs } from '@/lib/bulk';
import { db } from '@/lib/db';

const ids = JSON.parse(process.argv[2] ?? '[]') as string[];
if (ids.length) await deleteJobs(db, ids);
process.exit(0);
