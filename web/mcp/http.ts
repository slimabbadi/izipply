import { createHash, randomUUID } from 'node:crypto';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { readRequestBody } from '@modelcontextprotocol/sdk/server/requestBody.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { isInitializeRequest, isJSONRPCRequest } from '@modelcontextprotocol/sdk/types.js';
import type { Db } from '../lib/db';
import { bearerToken, verifyDeviceToken } from '../lib/device-tokens';
import { errorLabel } from '../lib/mcp/errors';
import { clientKey, createRateLimiter } from '../lib/rate-limit';
import { createJobfillMcpServer } from './server';

/** One owner with a few clients. The least recently used session makes room for a new one. */
const MAX_SESSIONS = 20;
/** Far above the largest tool call: 20,000 characters of notes, JSON-escaped. */
const MAX_BODY_BYTES = 1024 * 1024;

interface Session {
  /** Hash of the Authorization header that opened it; no other token can use it. */
  token: string;
  server: McpServer;
  transport: WebStandardStreamableHTTPServerTransport;
}

export interface McpHttpOptions {
  /** Read on each request, so importing the route opens no database. */
  database: () => Db;
  confirmationTimeoutMs?: number;
  maxSessions?: number;
}

const refuse = (status: number, error: string) =>
  Response.json(
    { error },
    { status, headers: { 'cache-control': 'no-store', ...(status === 401 && { 'www-authenticate': 'Bearer' }) } },
  );

/** MCP clients send no Origin. A browser does, and only this app's own origin may use the endpoint. */
function foreignOrigin(origin: string | null): boolean {
  if (origin === null) return false;
  const own = process.env.BETTER_AUTH_URL;
  return !own || !URL.canParse(own) || origin !== new URL(own).origin;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function end(session: Session): void {
  session.server
    .close()
    .catch((error) => console.error('Could not close a Jobfill MCP session:', errorLabel(error)));
}

/**
 * MCP over Streamable HTTP, authenticated by an `mcp` device token on every request.
 *
 * Sessions are kept in memory, which matches the single web container. They have to be stateful: the
 * server learns at initialize whether the client can show a confirmation, and the owner's answer
 * arrives in a later POST that must reach the same server.
 */
export function createMcpHttpHandler({ database, confirmationTimeoutMs, maxSessions = MAX_SESSIONS }: McpHttpOptions) {
  // In insertion order, oldest use first.
  const sessions = new Map<string, Session>();
  const failures = createRateLimiter({ limit: 20, windowMs: 10 * 60_000, maxKeys: 5000 });
  const requests = createRateLimiter({ limit: 300, windowMs: 60_000, maxKeys: 1000 });

  async function open(token: string): Promise<Session> {
    const server = createJobfillMcpServer({ db: database(), confirmationTimeoutMs });
    server.server.onerror = (error) => console.error('Jobfill MCP connection error:', errorLabel(error));
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: randomUUID,
      onsessioninitialized: (id) => {
        for (const [oldest, stale] of sessions) {
          if (sessions.size < maxSessions) break;
          sessions.delete(oldest);
          end(stale);
        }
        sessions.set(id, session);
      },
    });
    const session = { token, server, transport };
    // Set before connect, which chains it: DELETE and close() both end up here.
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };
    await server.connect(transport);
    return session;
  }

  /**
   * A dropped connection is not a cancellation in MCP, but here nobody is left to see the outcome, so
   * a write still waiting for its confirmation is cancelled and fails closed.
   */
  function cancelOnDisconnect(request: Request, { transport }: Session, body: unknown): void {
    const pending = [body].flat().filter(isJSONRPCRequest);
    if (!pending.length) return;
    const cancel = () => {
      for (const { id } of pending) {
        transport.onmessage?.({
          jsonrpc: '2.0',
          method: 'notifications/cancelled',
          params: { requestId: id, reason: 'The client disconnected.' },
        });
      }
    };
    if (request.signal.aborted) cancel();
    else request.signal.addEventListener('abort', cancel, { once: true });
  }

  async function respond(request: Request): Promise<Response> {
    if (foreignOrigin(request.headers.get('origin'))) return refuse(403, 'This origin is not allowed.');

    // An `mcp` device token only. The owner's browser session is not accepted, so no web page can ride on it.
    const authorization = request.headers.get('authorization');
    const token = createHash('sha256').update(authorization ?? '').digest('hex');
    const bearer = bearerToken(authorization ?? '');
    if (!bearer || !(await verifyDeviceToken(database(), bearer, 'mcp'))) {
      // A revoked token takes its sessions, and any confirmation they are waiting on, with it.
      for (const session of sessions.values()) if (session.token === token) end(session);
      return failures.allow(clientKey(request.headers))
        ? refuse(401, 'Provide a valid device token.')
        : refuse(429, 'Too many failed attempts. Try again later.');
    }
    if (!requests.allow(token)) return refuse(429, 'Too many requests. Try again in a minute.');

    let body: unknown;
    if (request.method === 'POST') {
      const read = await readRequestBody(request, MAX_BODY_BYTES);
      if (read.tooLarge) return refuse(413, 'The MCP message is too large.');
      body = parseJson(read.text);
      if (body === undefined) return refuse(400, 'Send the MCP message as JSON.');
    }

    const id = request.headers.get('mcp-session-id');
    let session: Session | undefined;
    if (id !== null) {
      session = sessions.get(id);
      if (!session || session.token !== token) return refuse(404, 'Session not found.');
      sessions.delete(id);
      sessions.set(id, session);
    } else if (![body].flat().some((message) => isInitializeRequest(message))) {
      return refuse(400, 'Start a session with an initialize request.');
    }

    const opening = !session;
    session ??= await open(token);
    let response: Response;
    try {
      response = await session.transport.handleRequest(request, { parsedBody: body });
    } finally {
      // An initialization the transport refused never became a session, so nothing else would close it.
      if (opening && !sessions.has(session.transport.sessionId ?? '')) end(session);
    }
    if (!response.ok) {
      // The transport's error bodies can quote an exception or a request header; send neither back.
      await response.body?.cancel();
      return refuse(response.status, 'The MCP request was refused.');
    }
    cancelOnDisconnect(request, session, body);
    return response;
  }

  return async function handle(request: Request): Promise<Response> {
    try {
      return await respond(request);
    } catch (error) {
      console.error('Jobfill MCP request failed:', errorLabel(error));
      return refuse(500, 'The request could not be completed.');
    }
  };
}
