import { db } from '@/lib/db';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';
import { createMcpHttpHandler } from '@/mcp/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handlers = createMcpHttpHandler({ database: () => db });
const handle = async (request: Request) => isDemoMode() ? demoBlockedResponse() : await handlers(request);

export { handle as DELETE, handle as GET, handle as POST };
