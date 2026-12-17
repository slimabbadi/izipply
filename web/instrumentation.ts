import type { Instrumentation } from 'next';
import { logError, reportError } from '@/lib/telemetry';

export async function register() {
  const { assertDemoBootConfig, isDemoMode } = await import('./lib/demo/mode');
  assertDemoBootConfig();
  if (isDemoMode() && process.env.NEXT_RUNTIME === 'nodejs') {
    const { prepareDemoTemplate } = await import('./lib/demo/store');
    // Warm the migrated template once per instance; the first visitor request then only clones and seeds.
    await prepareDemoTemplate().catch((error: unknown) => {
      console.error('Could not prepare the demo database template:', error);
    });
  }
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
