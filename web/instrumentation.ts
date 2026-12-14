import type { Instrumentation } from 'next';
import { logError, reportError } from '@/lib/telemetry';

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
