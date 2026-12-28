/**
 * The demo decision for every API route under web/app/api, keyed by its path under web/app without
 * the route file. New routes must be listed here with a decision; tests/demo.test.ts fails otherwise.
 *
 * - blocked: outward integration or sign-in route; answers 404 with a clear JSON message.
 * - quiet: never opens a connection (the live-update EventSource gets 204, which stops it retrying).
 * - open: works against the visitor's demo database.
 */
export const DEMO_API_ROUTES = {
  'api/auth/[...all]': 'blocked',
  'api/calendar/[token]': 'blocked',
  'api/events': 'quiet',
  'api/export': 'open',
  'api/gmail/callback': 'blocked',
  'api/gmail/connect': 'blocked',
  'api/health': 'open',
  'api/import': 'blocked',
  'api/jobs/[id]/viewed': 'open',
  'api/mcp': 'blocked',
  'api/notifications': 'blocked',
  'api/pair': 'blocked',
  'api/prolife/desk/[...path]': 'blocked',
  'api/prolife/resume': 'blocked',
  'api/sync': 'blocked',
  'api/version': 'blocked',
} as const satisfies Record<string, 'blocked' | 'quiet' | 'open'>;

export type DemoApiDecision = (typeof DEMO_API_ROUTES)[keyof typeof DEMO_API_ROUTES];

export const DEMO_OFF_MESSAGE = 'Not available in the demo.';

/** 404 with a plain message for every integration that is switched off in the demo. */
export function demoBlockedResponse(message = DEMO_OFF_MESSAGE): Response {
  return Response.json({ error: message }, { status: 404, headers: { 'cache-control': 'no-store' } });
}

/** EventSource stops reconnecting on 204, so LiveRefresh goes quiet without a network stream in the demo. */
export function demoEventsOffResponse(): Response {
  return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
}
