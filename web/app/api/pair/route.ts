import { db } from '@/lib/db';
import { createPairHandler } from '@/lib/pairing-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = createPairHandler({ database: () => db });
