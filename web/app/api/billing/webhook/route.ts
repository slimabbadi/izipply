import { databaseBillingStore } from '@/lib/billing/database';
import { handleWebhook } from '@/lib/billing/store';
import { accountDb as db } from '@/lib/db';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';
import { deploymentMode } from '@/lib/deployment';
import { BodyTooLarge, readBodyBytes } from '@/lib/request-body';
import { isLandingOnly } from '@/lib/site';
import { log } from '@/lib/telemetry';

const MAX_WEBHOOK_BYTES = 1024 * 1024;

export async function POST(request: Request) {
  if (isDemoMode()) return demoBlockedResponse();
  if (deploymentMode() !== 'cloud' || isLandingOnly()) return new Response(null, { status: 404 });

  let body: string;
  try {
    const bytes = await readBodyBytes(request, MAX_WEBHOOK_BYTES);
    body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch (error) {
    const status = error instanceof BodyTooLarge ? 413 : 400;
    log('warn', 'billing.webhook', { outcome: 'unreadable_body', status });
    return new Response(null, { status });
  }

  const { status, outcome } = await handleWebhook(body, request.headers, databaseBillingStore(db), new Date());
  const level = status === 500 ? 'error' : status !== 200 || outcome === 'unknown_status' ? 'warn' : 'info';
  log(level, 'billing.webhook', { outcome, status });
  return new Response(null, { status });
}
