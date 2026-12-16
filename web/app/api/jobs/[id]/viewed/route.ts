import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireOwner } from '@/lib/auth';
import { db } from '@/lib/db';
import { markJobViewed } from '@/lib/jobs';

const seen = z.object({ through: z.iso.datetime() });

/**
 * Records that the owner saw one job's replies, so those filed up to `through` (the newest one the
 * page rendered) stop being marked new on Today and the board. Never the time of this request: a
 * reply filed since the page was drawn has not been seen. Display-only: no status, email state or
 * timeline entry changes. The job page sends this after mount with a keepalive request, so a
 * prefetched page never clears the marker and leaving straight away still records the visit. Both
 * lists are revalidated so a Back or a client-side navigation cannot show the old marker.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  await requireOwner();
  // Any id a job can have: an imported backup's ids have no length limit.
  const { id } = await params;
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return new Response(null, { status: 400 });
  }
  const body = seen.safeParse(raw);
  if (!body.success) return new Response(null, { status: 400 });
  const marked = await markJobViewed(db, id, new Date(body.data.through));
  if (!marked) return new Response(null, { status: 404 });
  revalidatePath('/');
  revalidatePath('/board');
  return new Response(null, { status: 204 });
}
