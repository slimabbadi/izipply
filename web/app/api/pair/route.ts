import { db } from '@/lib/db';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';
import { createPairHandler } from '@/lib/pairing-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handle = createPairHandler({ database: () => db });

export const POST = async (request: Request) => isDemoMode() ? demoBlockedResponse() : await handle(request);
