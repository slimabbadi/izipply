import { deploymentMode } from '@/lib/deployment';
import { getAuth } from '@/lib/auth';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';

export async function GET(request: Request) {
  if (isDemoMode()) return demoBlockedResponse();
  if (deploymentMode() === 'cloud' && new URL(request.url).pathname !== '/api/auth/callback/google') {
    return new Response(null, { status: 404 });
  }
  return getAuth().handler(request);
}

export const POST = GET;
