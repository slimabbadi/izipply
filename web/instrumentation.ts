import { assertSingleOwnerRuntime } from './lib/deployment';
import type { Instrumentation } from 'next';
import { logError, reportError } from '@/lib/telemetry';

export async function register() {
  // Environment checks only. On Vercel the proxy runs this in its own function, which has no migration files
  // and needs no database; the demo pool checks both before its first query.
  const { assertDemoRuntimeConfig } = await import('./lib/demo/mode');
  assertSingleOwnerRuntime();
  assertDemoRuntimeConfig();
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  logError('web.request_error', {
    service: 'web',
    method: request.method,
    path: request.path,
    routePath: context.routePath,
    routeType: context.routeType,
    error: error instanceof Error ? error.message : String(error),
  });
  await reportError(error, {
    service: 'web',
    event: 'web.request_error',
    tags: { routePath: context.routePath, routeType: context.routeType },
  });
};
