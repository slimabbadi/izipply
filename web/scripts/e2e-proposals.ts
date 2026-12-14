// Queues or removes agent suggestions for the end-to-end test.
// Run with DATABASE_URL set:
//   tsx scripts/e2e-proposals.ts '[{"kind":"add","company":"Newco","title":"Engineer","status":"applied","tokenName":"E2E agent"}]'
// A delete suggestion targets a job by id and uses its current revision.
// Remove rows again with: tsx scripts/e2e-proposals.ts --delete '["E2E agent"]'
import { eq, inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { jobs, mcpProposals } from '@/lib/db/schema';
import type { Status } from '@shared/types';
import { proposeAddJob, proposeDeleteJob } from '@/lib/mcp/proposals';

interface Proposal {
  kind: 'add' | 'delete';
  tokenName: string;
  reason?: string;
  company?: string;
  title?: string;
  status?: Status;
  appliedAt?: number | null;
  jobId?: string;
}

if (process.argv[2] === '--delete') {
  const names = JSON.parse(process.argv[3]) as string[];
  await db.delete(mcpProposals).where(inArray(mcpProposals.tokenName, names));
  process.exit(0);
}

const proposals = JSON.parse(process.argv[2]) as Proposal[];
for (const proposal of proposals) {
  const source = { tokenName: proposal.tokenName, reason: proposal.reason };
  if (proposal.kind === 'add') {
    const result = await proposeAddJob(db, {
      company: proposal.company ?? '',
      title: proposal.title ?? '',
      location: '',
      url: '',
      notes: '',
      appliedAt: proposal.appliedAt ? new Date(proposal.appliedAt) : null,
    }, proposal.status ?? 'saved', source);
    if (!result.ok) console.error(`Could not queue the addition: ${result.reason}`);
  } else if (proposal.jobId) {
    const [row] = await db.select({ revision: jobs.revision }).from(jobs).where(eq(jobs.id, proposal.jobId));
    if (!row) {
      console.error(`No job ${proposal.jobId} to suggest deleting.`);
      continue;
    }
    const result = await proposeDeleteJob(db, proposal.jobId, Number(row.revision), source);
    if (!result.ok) console.error(`Could not queue the deletion: ${result.reason}`);
  }
}
process.exit(0);
