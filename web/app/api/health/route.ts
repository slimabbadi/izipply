import { sql } from 'drizzle-orm';
import { accountDb as db } from '@/lib/db';
import { isDemoMode } from '@/lib/demo/mode';

export async function GET() {
  const headers = { 'cache-control': 'no-store' };
  // Demo databases belong to a visitor cookie, so a health check has none to open; the process is up.
  if (isDemoMode()) return new Response(null, { status: 204, headers });
  try {
    await db.execute(sql`select revision from jobs limit 0`);
    return new Response(null, { status: 204, headers });
  } catch {
    return new Response(null, { status: 503, headers });
  }
}
