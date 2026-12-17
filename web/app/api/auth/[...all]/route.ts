import { getAuth } from '@/lib/auth';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';

export async function GET(request: Request) {
  if (isDemoMode()) return demoBlockedResponse();
  return getAuth().handler(request);
}

export const POST = GET;
