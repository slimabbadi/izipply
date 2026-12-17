import { db } from '@/lib/db';
import { createCalendarFeedHandler } from '@/lib/calendar-feed-api';
import { isDemoMode } from '@/lib/demo/mode';
import { demoBlockedResponse } from '@/lib/demo/routes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handlers = createCalendarFeedHandler({ database: () => db });
const demoBlocked = () => isDemoMode() ? demoBlockedResponse() : null;

export const GET = async (request: Request, context: { params: Promise<{ token: string }> }) =>
  demoBlocked() ?? await handlers.GET(request, context);
export const HEAD = async (request: Request, context: { params: Promise<{ token: string }> }) =>
  demoBlocked() ?? await handlers.HEAD(request, context);
const methodNotAllowed = async (request?: Request, context?: { params: Promise<{ token: string }> }) =>
  demoBlocked() ?? handlers.methodNotAllowed(request, context);
export const POST = methodNotAllowed;
export const PUT = methodNotAllowed;
export const PATCH = methodNotAllowed;
export const DELETE = methodNotAllowed;
export const OPTIONS = methodNotAllowed;
