import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ElicitRequestSchema, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { testDatabase } from './fixtures/database';
import { DELETE, GET, POST } from '@/app/api/mcp/route';
import { createMcpHttpHandler } from '@/mcp/http';
import { createDeviceToken, listDeviceTokens, revokeDeviceToken } from '@/lib/device-tokens';
import { addJob } from '@/lib/jobs';
import * as schema from '@/lib/db/schema';

// The route, the authentication, the SDK's HTTP transport and client, and the writes are real;
// only Postgres is in memory and `fetch` calls the route handler instead of opening a socket.
const { getDb, viewer } = vi.hoisted(() => ({ getDb: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return getDb(); } }));
vi.mock('@/lib/auth', () => ({ viewer }));

const db = testDatabase();
getDb.mockReturnValue(db);

const endpoint = 'https://jobs.example.com/api/mcp';
const blank = { company: '', title: '', location: '', url: '', notes: '', appliedAt: null };
type Handler = (request: Request) => Promise<Response>;
const route: Handler = (request) =>
  request.method === 'GET' ? GET(request) : request.method === 'DELETE' ? DELETE(request) : POST(request);

let token: string;
let answer: ElicitResult;
let prompts: string[];
let duringPrompt: (() => Promise<void>) | undefined;
const closers: (() => Promise<void>)[] = [];

beforeEach(async () => {
  vi.stubEnv('BETTER_AUTH_URL', 'https://jobs.example.com');
  // A browser session must not matter here.
  viewer.mockResolvedValue('owner');
  token = await createDeviceToken(db, 'MCP client', 'mcp');
  answer = { action: 'accept', content: { confirm: true } };
  prompts = [];
  duringPrompt = undefined;
});

afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function connect({ elicitation = true, getStream = true, handler = route, bearer = token } = {}) {
  const client = new Client(
    { name: 'jobfill-mcp-http-test', version: '1.0.0' },
    { capabilities: elicitation ? { elicitation: {} } : {} },
  );
  if (elicitation) {
    client.setRequestHandler(ElicitRequestSchema, async (request) => {
      prompts.push(request.params.message);
      await duringPrompt?.();
      return answer;
    });
  }
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    requestInit: { headers: { authorization: `Bearer ${bearer}` } },
    fetch: async (url, init) => {
      // The spec lets a server offer no GET stream; the client then only has its POST responses.
      if (!getStream && init?.method === 'GET') return new Response(null, { status: 405 });
      return handler(new Request(url, init));
    },
  });
  await client.connect(transport);
  closers.push(async () => {
    await transport.terminateSession().catch(() => console.error('The session was already gone.'));
    await client.close();
  });
  return { client, transport };
}

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 2_000 });
  return response.structuredContent as Record<string, any>;
}

const rows = () => db.select().from(schema.jobs);
const seed = () => addJob(db, { ...blank, company: 'Acme', title: 'Developer', notes: 'Referral' }, 'saved');

interface Raw {
  bearer?: string | null;
  session?: string;
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

function send(handler: Handler, { bearer = token, session, method = 'POST', body, headers, signal }: Raw = {}) {
  return handler(
    new Request(endpoint, {
      method,
      signal,
      headers: {
        accept: 'application/json, text/event-stream',
        'content-type': 'application/json',
        ...(bearer !== null && { authorization: `Bearer ${bearer}` }),
        ...(session && { 'mcp-session-id': session }),
        ...headers,
      },
      ...(method === 'POST' && { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    }),
  );
}

const initialize = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-06-18',
    capabilities: { elicitation: {} },
    clientInfo: { name: 'raw', version: '1.0.0' },
  },
};
const listTools = { jsonrpc: '2.0', id: 2, method: 'tools/list' };

async function openRaw(handler: Handler = route, bearer = token) {
  const response = await send(handler, { bearer, body: initialize });
  expect(response.status).toBe(200);
  await response.text();
  const session = response.headers.get('mcp-session-id')!;
  expect((await send(handler, { bearer, session, body: { jsonrpc: '2.0', method: 'notifications/initialized' } })).status).toBe(202);
  closers.push(async () => {
    await (await send(handler, { bearer, session, method: 'DELETE' })).text();
  });
  return session;
}

const statusOf = async (handler: Handler, session: string, bearer = token) => {
  const response = await send(handler, { bearer, session, body: listTools });
  await response.text();
  return response.status;
};

describe('authentication', () => {
  it('refuses a missing, malformed, unknown or revoked token on every method, whatever the browser session', async () => {
    const revoked = await createDeviceToken(db, 'Old client', 'mcp');
    const stored = (await listDeviceTokens(db)).find((device) => device.name === 'Old client')!;
    await revokeDeviceToken(db, stored.id);

    for (const bearer of [null, 'short', 'x'.repeat(43), revoked]) {
      for (const method of ['POST', 'GET', 'DELETE']) {
        const response = await send(route, {
          bearer,
          method,
          body: initialize,
          headers: { 'cf-connecting-ip': '198.51.100.1', cookie: 'owner-session' },
        });
        expect(response.status, `${method} ${bearer}`).toBe(401);
        expect(response.headers.get('www-authenticate')).toBe('Bearer');
        expect(response.headers.get('mcp-session-id')).toBeNull();
        expect(await response.json()).toEqual({ error: 'Provide a valid device token.' });
      }
    }
  });

  it('limits repeated failures from one address without locking out a valid token there', async () => {
    const headers = { 'cf-connecting-ip': '198.51.100.2' };
    const guess = () => send(route, { bearer: 'y'.repeat(43), body: initialize, headers });
    for (let attempt = 0; attempt < 20; attempt++) expect((await guess()).status).toBe(401);
    expect((await guess()).status).toBe(429);
    const other = await send(route, { bearer: null, body: initialize, headers: { 'cf-connecting-ip': '198.51.100.3' } });
    expect(other.status).toBe(401);

    const valid = await send(route, { body: initialize, headers });
    expect(valid.status).toBe(200);
    await valid.text();
    closers.push(async () => {
      await send(route, { session: valid.headers.get('mcp-session-id')!, method: 'DELETE' });
    });
  });

  it('limits the request rate of one token', async () => {
    const handler = createMcpHttpHandler({ database: () => db });
    for (let attempt = 0; attempt < 300; attempt++) {
      expect((await send(handler, { body: listTools })).status).toBe(400);
    }
    expect((await send(handler, { body: listTools })).status).toBe(429);
  });

  it('refuses a page on another origin even with a token, and accepts its own', async () => {
    const foreign = await send(route, { body: initialize, headers: { origin: 'https://evil.example' } });
    expect(foreign.status).toBe(403);
    const own = await send(route, { body: initialize, headers: { origin: 'https://jobs.example.com' } });
    expect(own.status).toBe(200);
    await own.text();
    closers.push(async () => {
      await send(route, { session: own.headers.get('mcp-session-id')!, method: 'DELETE' });
    });

    vi.stubEnv('BETTER_AUTH_URL', '');
    const unconfigured = await send(route, { body: initialize, headers: { origin: 'https://jobs.example.com' } });
    expect(unconfigured.status).toBe(403);
  });
});

describe('token scope', () => {
  it('refuses an extension token on every method, including on a live MCP session', async () => {
    const extension = await createDeviceToken(db, 'Browser');
    const session = await openRaw();

    for (const method of ['POST', 'GET', 'DELETE']) {
      for (const [body, id] of [[initialize, undefined], [listTools, session]] as const) {
        const response = await send(route, { bearer: extension, method, body, session: id });
        expect(response.status, `${method} ${id}`).toBe(401);
        expect(response.headers.get('mcp-session-id')).toBeNull();
        expect(await response.json()).toEqual({ error: 'Provide a valid device token.' });
      }
    }
    const stored = (await listDeviceTokens(db)).find((device) => device.name === 'Browser')!;
    expect(stored).toMatchObject({ scope: 'sync', lastUsedAt: null });
    // The MCP token's own session is untouched.
    expect(await statusOf(route, session)).toBe(200);
  });
});

describe('reading over Streamable HTTP', () => {
  it('lists the same five tools and runs search_jobs and get_job', async () => {
    const id = (await seed()).id;
    const { client } = await connect();

    expect((await client.listTools()).tools.map((tool) => tool.name).sort()).toEqual([
      'add_job',
      'delete_job',
      'edit_job',
      'get_job',
      'search_jobs',
    ]);
    expect((await call(client, 'search_jobs', { query: 'acme' })).jobs).toEqual([
      expect.objectContaining({ id, company: 'Acme' }),
    ]);
    expect((await call(client, 'get_job', { id })).job).toMatchObject({ id, notes: 'Referral' });
    expect((await listDeviceTokens(db))[0].lastUsedAt).toBeInstanceOf(Date);
  });
});

describe('writing over Streamable HTTP', () => {
  async function writes(client: Client) {
    const id = (await seed()).id;
    const { revision } = (await call(client, 'get_job', { id })).job;
    return {
      id,
      add: () => call(client, 'add_job', { company: 'Initech', title: 'Engineer' }),
      edit: () => call(client, 'edit_job', { id, expectedRevision: revision, location: 'Munich' }),
      remove: () => call(client, 'delete_job', { id, expectedRevision: revision }),
    };
  }

  it('refuses every write from a client that cannot show the confirmation', async () => {
    const { client } = await connect({ elicitation: false });
    const { add, edit, remove } = await writes(client);
    const before = await rows();

    for (const write of [add, edit, remove]) expect((await write()).error.code).toBe('unsupported');
    expect(await rows()).toEqual(before);
  });

  it('leaves the database untouched when the owner declines', async () => {
    const { client } = await connect();
    const { add, edit, remove } = await writes(client);
    const before = await rows();
    answer = { action: 'decline' };

    for (const write of [add, edit, remove]) expect((await write()).error.code).toBe('declined');
    expect(prompts).toHaveLength(3);
    expect(await rows()).toEqual(before);
  });

  // Without a GET stream the prompt can only travel on the tool call's own response; a prompt that
  // is not tied to the call is silently dropped there.
  it.each([true, false])('writes after an explicit yes (GET stream: %s)', async (getStream) => {
    const { client } = await connect({ getStream });
    const { id, add, edit } = await writes(client);

    expect((await add()).job).toMatchObject({ company: 'Initech' });
    const edited = (await edit()).job;
    expect(edited.location).toBe('Munich');
    expect((await call(client, 'delete_job', { id, expectedRevision: edited.revision })).deleted).toBe(true);
    expect(prompts).toHaveLength(3);

    const [row] = await db.select().from(schema.jobs).where(eq(schema.jobs.id, id));
    expect(row.deletedAt).toBeInstanceOf(Date);
    expect(await rows()).toHaveLength(2);
  });

  it('writes nothing when the token is revoked while the confirmation is open', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client } = await connect();
    const [device] = await listDeviceTokens(db);
    duringPrompt = () => revokeDeviceToken(db, device.id);

    await expect(call(client, 'add_job', { company: 'Acme', title: 'Developer' })).rejects.toThrow();
    expect(prompts).toHaveLength(1);
    expect(await rows()).toHaveLength(0);
  });

  it('cancels a pending write when its connection drops, even if a yes arrives afterwards', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const session = await openRaw();
    const connection = new AbortController();
    const response = await send(route, {
      session,
      signal: connection.signal,
      body: {
        jsonrpc: '2.0',
        id: 7,
        method: 'tools/call',
        params: { name: 'add_job', arguments: { company: 'Acme', title: 'Developer' } },
      },
    });
    const reader = response.body!.getReader();
    const prompt = new TextDecoder().decode((await reader.read()).value);
    expect(prompt).toContain('elicitation/create');
    const elicitation = JSON.parse(/^data: (.*)$/m.exec(prompt)![1]);

    connection.abort();
    await reader.cancel();
    const late = await send(route, {
      session,
      body: { jsonrpc: '2.0', id: elicitation.id, result: { action: 'accept', content: { confirm: true } } },
    });
    expect(late.status).toBe(202);
    // Long enough for an uncancelled write to commit.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await rows()).toHaveLength(0);
  });
});

describe('sessions', () => {
  it('belongs to the token that opened it', async () => {
    const session = await openRaw();
    const other = await createDeviceToken(db, 'Another client', 'mcp');
    expect(await statusOf(route, session, other)).toBe(404);
    expect((await send(route, { bearer: other, session, method: 'DELETE' })).status).toBe(404);
    expect(await statusOf(route, session)).toBe(200);
  });

  it('ends on DELETE and cannot be reused', async () => {
    const session = await openRaw();
    expect((await send(route, { session, method: 'DELETE' })).status).toBe(200);
    expect(await statusOf(route, session)).toBe(404);
  });

  it('keeps a bounded number, dropping the least recently used', async () => {
    const handler = createMcpHttpHandler({ database: () => db, maxSessions: 2 });
    const first = await openRaw(handler);
    const second = await openRaw(handler);
    expect(await statusOf(handler, first)).toBe(200);
    const third = await openRaw(handler);

    expect(await statusOf(handler, second)).toBe(404);
    expect(await statusOf(handler, first)).toBe(200);
    expect(await statusOf(handler, third)).toBe(200);
  });

  it('keeps no session for a refused initialization or a request without one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = createMcpHttpHandler({ database: () => db, maxSessions: 1 });
    const session = await openRaw(handler);

    const closed = vi.spyOn(McpServer.prototype, 'close');
    const refused = await send(handler, { body: initialize, headers: { accept: 'application/json' } });
    expect(refused.status).toBe(406);
    expect(closed).toHaveBeenCalledTimes(1);
    expect((await send(handler, { body: listTools })).status).toBe(400);
    expect((await send(handler, { method: 'GET' })).status).toBe(400);
    expect(await statusOf(handler, session)).toBe(200);
  });

  it('releases the GET stream when the client goes away, so it can open another', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const session = await openRaw();
    const open = () => send(route, { session, method: 'GET' });

    const first = await open();
    expect(first.status).toBe(200);
    expect((await open()).status).toBe(409);
    await first.body!.cancel();
    const again = await open();
    expect(again.status).toBe(200);
    await again.body!.cancel();
  });
});

describe('revoking a token', () => {
  it('closes the streams its sessions hold open, on the next request that presents it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const session = await openRaw();
    const stream = await send(route, { session, method: 'GET' });
    const reader = stream.body!.getReader();
    const [device] = await listDeviceTokens(db);
    await revokeDeviceToken(db, device.id);
    closers.length = 0;

    expect((await send(route, { session, body: listTools })).status).toBe(401);
    expect((await reader.read()).done).toBe(true);
  });
});

describe('what a failure tells the client', () => {
  it('answers a database failure with a generic 500 and logs no query or credential', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = createMcpHttpHandler({
      database: () => {
        throw new Error('password authentication failed for user "jobfill" at db.internal');
      },
    });

    const response = await send(handler, { body: initialize });
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'The request could not be completed.' });
    expect(logged.mock.calls.flat().join(' ')).not.toContain('password');
  });

  it('never repeats a request header or parser detail, and refuses oversized or unreadable bodies', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const session = await openRaw();

    const version = await send(route, { session, body: listTools, headers: { 'mcp-protocol-version': 'SECRET-ECHO' } });
    expect(version.status).toBe(400);
    expect(await version.text()).toBe(JSON.stringify({ error: 'The MCP request was refused.' }));

    const garbage = await send(route, { session, body: '{"SECRET-ECHO' });
    expect(garbage.status).toBe(400);
    expect(await garbage.text()).not.toContain('SECRET-ECHO');

    const huge = await send(route, { session, body: `"${'x'.repeat(1024 * 1024)}"` });
    expect(huge.status).toBe(413);
  });
});
