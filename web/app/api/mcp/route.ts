import { db } from '@/lib/db';
import { createMcpHttpHandler } from '@/mcp/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handle = createMcpHttpHandler({ database: () => db });

export { handle as DELETE, handle as GET, handle as POST };
