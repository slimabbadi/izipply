import { db } from '@/lib/db';
import { createCalendarFeedHandler } from '@/lib/calendar-feed-api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const handlers = createCalendarFeedHandler({ database: () => db });

export const GET = handlers.GET;
export const HEAD = handlers.HEAD;
export const POST = handlers.methodNotAllowed;
export const PUT = handlers.methodNotAllowed;
export const PATCH = handlers.methodNotAllowed;
export const DELETE = handlers.methodNotAllowed;
export const OPTIONS = handlers.methodNotAllowed;
