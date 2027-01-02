import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { ElicitRequestSchema, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { testDatabase } from './fixtures/database';
import { DELETE, GET, POST } from '@/app/api/mcp/route';
import { createMcpHttpHandler } from '@/mcp/http';
import { createDeviceToken, listDeviceTokens, revokeDeviceToken, setAutoAdd } from '@/lib/device-tokens';
import { addJob, deleteJob, updateJob } from '@/lib/jobs';
import {
  acceptProposal,
  acceptProposals,
  dismissProposal,
  dismissProposals,
  pendingProposalCount,
  pendingProposals,
} from '@/lib/mcp/proposals';
import * as schema from '@/lib/db/schema';

// The route, the authentication, the SDK's HTTP transport and client, and the writes are real;
// only Postgres is in memory and `fetch` calls the route handler instead of opening a socket.
const { getDb, viewer, requireOwner, revalidatePath, rematchCached } = vi.hoisted(() => ({
  getDb: vi.fn(), viewer: vi.fn(), requireOwner: vi.fn(), revalidatePath: vi.fn(), rematchCached: vi.fn(),
}));
vi.mock('@/lib/db', () => ({ get db() { return getDb(); } }));
vi.mock('@/lib/auth', () => ({ viewer, requireOwner, getAuth: vi.fn() }));
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/emails', async (actual) => ({ ...(await actual<object>()), rematchCached }));

const db = testDatabase();
getDb.mockReturnValue(db);
const { acceptProposalsAction, dismissProposalsAction } = await import('@/lib/actions');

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

describe('writing over Streamable HTTP queues for the owner', () => {
  async function writes(client: Client) {
    const id = (await seed()).id;
    const { revision } = (await call(client, 'get_job', { id })).job;
    return {
      id,
      revision: revision as number,
      add: (args: Record<string, unknown> = {}) => call(client, 'add_job', { company: 'Initech', title: 'Engineer', ...args }),
      edit: (args: Record<string, unknown> = { location: 'Munich' }) =>
        call(client, 'edit_job', { id, expectedRevision: revision, ...args }),
      remove: (args: Record<string, unknown> = {}) => call(client, 'delete_job', { id, expectedRevision: revision, ...args }),
    };
  }

  const proposals = () => db.select().from(schema.mcpProposals).orderBy(schema.mcpProposals.createdAt);
  const job = async (id: string) => (await db.select().from(schema.jobs).where(eq(schema.jobs.id, id)))[0];
  const ownerEdit = (id: string) => updateJob(db, id, { ...blank, company: 'Acme', title: 'Developer', notes: 'Mine' });

  it.each([true, false])('queues add, edit and delete without a prompt or a change to jobs (elicitation: %s)', async (elicitation) => {
    const { client } = await connect({ elicitation });
    const { id, revision, add, edit, remove } = await writes(client);
    const before = await rows();

    const results = [
      await add({ reason: 'Seen on their careers page' }),
      await edit({ location: 'Munich', reason: 'The posting says so', confirmed: true }),
      await remove({ reason: 'Posting is gone' }),
    ];

    for (const result of results) {
      expect(result).toMatchObject({ queued: true, status: 'pending', proposalId: expect.any(String) });
    }
    expect(await rows()).toEqual(before);
    expect(prompts).toEqual([]);
    expect(await proposals()).toMatchObject([
      { id: results[0].proposalId, kind: 'add', jobId: null, status: 'pending', tokenName: 'MCP client', resolvedAt: null },
      { id: results[1].proposalId, kind: 'edit', jobId: id, expectedRevision: revision, snapshot: { location: '' } },
      { id: results[2].proposalId, kind: 'delete', jobId: id, expectedRevision: revision },
    ]);
    expect((await pendingProposals(db)).map((p) => [p.kind, p.company, p.reason, p.problem, p.changes]).reverse()).toEqual([
      ['add', 'Initech', 'Seen on their careers page', null, [
        { label: 'Status', before: null, after: 'saved' },
        { label: 'Date sent', before: null, after: 'none' },
      ]],
      ['edit', 'Acme', 'The posting says so', null, [{ label: 'Location', before: '', after: 'Munich' }]],
      ['delete', 'Acme', 'Posting is gone', null, []],
    ]);
  });

  it('queues an addition without the characters the database refuses', async () => {
    const { client } = await connect();
    const { add } = await writes(client);
    expect(await add({ company: 'Glo\0bex', title: 'Dev\0eloper', notes: 'first\0\nsecond' })).toMatchObject({ queued: true });
    expect(await proposals()).toMatchObject([{ payload: { job: { company: 'Globex', title: 'Developer', notes: 'first\nsecond' } } }]);
  });

  it('adds a sent application at once when the owner lets this client, and still queues everything else', async () => {
    const { client } = await connect();
    const { add, edit, remove } = await writes(client);
    const [{ id: tokenId }] = await db.select({ id: schema.deviceTokens.id }).from(schema.deviceTokens);
    await setAutoAdd(db, tokenId, 'sent');
    const added = await add({ status: 'applied' });
    expect(added).toMatchObject({ queued: false, status: 'accepted', jobId: expect.any(String) });
    expect(await job(added.jobId)).toMatchObject({ company: 'Initech', status: 'applied' });
    for (const result of [await add({ company: 'Savedco' }), await edit(), await remove()]) expect(result).toMatchObject({ queued: true, status: 'pending' });
  });

  it('tells the client its writes wait for approval, not for a prompt', async () => {
    const { client } = await connect();
    const described = [client.getInstructions(), ...(await client.listTools()).tools.map((tool) => tool.description)].join(' ');
    expect(described).toContain('queued');
    expect(described).not.toMatch(/elicitation|confirmation prompt|after the owner confirms/i);
  });

  it('refuses a reason over 200 characters', async () => {
    const { client } = await connect();
    const { add } = await writes(client);
    const response = await client.callTool({ name: 'add_job', arguments: { company: 'Initech', reason: 'x'.repeat(201) } });
    expect(response.isError).toBe(true);
    expect(await proposals()).toEqual([]);
    expect((await add({ reason: 'x'.repeat(200) })).queued).toBe(true);
  });

  it('applies an accepted edit, soft delete and addition, each at a newer revision', async () => {
    const { client } = await connect();
    const { id, add, edit } = await writes(client);
    const start = (await job(id)).revision;

    expect(await acceptProposal(db, (await edit()).proposalId)).toMatchObject({ ok: true, kind: 'edit', jobId: id });
    const edited = await job(id);
    expect(edited.location).toBe('Munich');
    expect(edited.revision).toBeGreaterThan(start);

    const removal = await call(client, 'delete_job', { id, expectedRevision: edited.revision });
    expect(await acceptProposal(db, removal.proposalId)).toMatchObject({ ok: true, kind: 'delete' });
    const deleted = await job(id);
    expect(deleted.deletedAt).toBeInstanceOf(Date);
    expect(deleted.revision).toBeGreaterThan(edited.revision);

    const added = await acceptProposal(db, (await add({ status: 'applied', appliedOn: '2026-12-01' })).proposalId);
    expect(added).toMatchObject({ ok: true, kind: 'add' });
    if (!added.ok) return;
    expect((await call(client, 'get_job', { id: added.jobId })).job).toMatchObject({
      company: 'Initech', status: 'applied', appliedOn: '2026-12-01',
    });

    expect(await pendingProposalCount(db)).toBe(0);
    for (const row of await proposals()) {
      expect(row.status).toBe('accepted');
      expect(row.resolvedAt).toBeInstanceOf(Date);
    }
    // A second click on the same card changes nothing.
    const before = await rows();
    expect(await acceptProposal(db, removal.proposalId)).toMatchObject({ ok: false, reason: 'handled' });
    expect(await rows()).toEqual(before);
  });

  it('leaves jobs untouched when dismissed, and a dismissed one can no longer be accepted', async () => {
    const { client } = await connect();
    const { add, edit, remove } = await writes(client);
    const ids = [(await add()).proposalId, (await edit()).proposalId, (await remove()).proposalId];
    const before = await rows();

    expect(await dismissProposal(db, ids[0])).toBe(true);
    expect(await dismissProposals(db, ids)).toEqual(ids.slice(1));
    expect(await acceptProposals(db, ids)).toEqual(ids.map((id) => ({ ok: false, id, reason: 'handled' })));

    expect(await rows()).toEqual(before);
    for (const row of await proposals()) {
      expect(row.status).toBe('dismissed');
      expect(row.resolvedAt).toBeInstanceOf(Date);
    }
  });

  it('refuses at approval what the owner has since changed, and keeps their edit', async () => {
    const { client } = await connect();
    const { id, edit, remove } = await writes(client);
    const changed = (await edit({ notes: 'Agent notes' })).proposalId;
    const removal = (await remove()).proposalId;
    await ownerEdit(id);
    const before = await rows();

    for (const proposal of [changed, removal]) {
      expect(await acceptProposal(db, proposal)).toEqual({ ok: false, id: proposal, reason: 'stale' });
    }
    expect(await rows()).toEqual(before);
    expect((await pendingProposals(db)).map((p) => p.problem)).toEqual(['changed', 'changed']);

    await deleteJob(db, id);
    expect(await acceptProposal(db, changed)).toMatchObject({ ok: false, reason: 'gone' });
    expect((await pendingProposals(db)).map((p) => [p.problem, p.jobId, p.company])).toEqual([
      ['gone', null, 'Acme'],
      ['gone', null, 'Acme'],
    ]);
    expect(await pendingProposalCount(db)).toBe(2);
  });

  it('queues nothing for a stale revision, a missing job, a duplicate or a change that changes nothing', async () => {
    const { client } = await connect();
    const { id, revision, add, edit, remove } = await writes(client);
    expect((await edit({ notes: 'Referral' })).error.code).toBe('no_changes');
    expect((await add({ company: 'Acme', title: 'Developer' })).error.code).toBe('duplicate');
    expect((await call(client, 'delete_job', { id: 'nothing', expectedRevision: 1 })).error.code).toBe('not_found');
    await ownerEdit(id);
    for (const write of [edit, remove]) {
      expect((await write()).error).toMatchObject({ code: 'stale', currentRevision: expect.any(Number) });
      expect((await write()).error.currentRevision).not.toBe(revision);
    }
    expect(await proposals()).toEqual([]);
  });

  it('does not add a job twice when it arrived on the board after the suggestion', async () => {
    const { client } = await connect();
    const { add } = await writes(client);
    const { proposalId } = await add();
    await addJob(db, { ...blank, company: 'Initech', title: 'Engineer' }, 'saved');
    const before = await rows();

    expect(await acceptProposal(db, proposalId)).toEqual({ ok: false, id: proposalId, reason: 'duplicate' });
    expect(await rows()).toEqual(before);
    expect(await pendingProposalCount(db)).toBe(1);
  });

  it('never rewrites a waiting card: a repeat returns it, and a different one replaces it under a new id', async () => {
    const { client } = await connect();
    const { id, add, edit, remove } = await writes(client);

    const first = (await edit()).proposalId;
    expect((await edit()).proposalId).toBe(first);
    const second = (await edit({ notes: 'Call back' })).proposalId;
    expect(second).not.toBe(first);
    const removal = (await remove()).proposalId;
    expect((await remove()).proposalId).toBe(removal);
    const addition = (await add()).proposalId;
    expect((await add({ company: ' Initech ' })).proposalId).toBe(addition);
    const reworded = (await add({ notes: 'Better notes' })).proposalId;
    expect(reworded).not.toBe(addition);
    expect((await proposals()).map((row) => row.id)).toEqual([second, removal, reworded]);

    // The card the owner was looking at is gone, so approving it writes nothing.
    const before = await rows();
    expect(await acceptProposal(db, first)).toMatchObject({ ok: false, reason: 'handled' });
    expect(await rows()).toEqual(before);
    expect(await acceptProposal(db, second)).toMatchObject({ ok: true });
    expect(await job(id)).toMatchObject({ location: 'Munich', notes: 'Call back' });
  });

  it('skips what an earlier approval in the same batch made stale', async () => {
    const { client } = await connect();
    const { id, edit, remove } = await writes(client);
    const changed = (await edit()).proposalId;
    const removal = (await remove()).proposalId;

    expect(await acceptProposals(db, [removal, changed])).toEqual([
      { ok: true, id: changed, kind: 'edit', jobId: id, joined: false },
      { ok: false, id: removal, reason: 'stale' },
    ]);
    expect(await job(id)).toMatchObject({ location: 'Munich', deletedAt: null });
    expect((await proposals()).map((row) => row.status)).toEqual(['accepted', 'pending']);
  });

  it('keeps the job and the suggestion together when a write fails', async () => {
    db.markSchemaMutating();
    const { client } = await connect();
    const { add, edit } = await writes(client);
    const ids = [(await edit()).proposalId, (await add()).proposalId];
    const before = await rows();
    await db.execute(sql`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'no'; end $$`);
    await db.execute(sql`create trigger refuse before update on mcp_proposals for each row execute function refuse()`);

    for (const id of ids) await expect(acceptProposal(db, id)).rejects.toThrow();
    await expect(acceptProposals(db, ids)).rejects.toThrow();

    expect(await rows()).toEqual(before);
    expect(await pendingProposalCount(db)).toBe(2);
  });

  it('stops at 200 waiting suggestions, while one already waiting can still be replaced', async () => {
    const { client } = await connect();
    const { add, edit, remove } = await writes(client);
    const first = (await edit()).proposalId;
    await db.insert(schema.mcpProposals).values(Array.from({ length: 199 }, (_, n) => ({
      id: `filler-${n}`, kind: 'delete' as const, payload: {},
    })));

    expect((await add()).error.code).toBe('queue_full');
    expect((await remove()).error.code).toBe('queue_full');
    expect((await edit({ notes: 'Call back' })).proposalId).not.toBe(first);
    expect(await pendingProposalCount(db)).toBe(200);

    await dismissProposal(db, 'filler-0');
    expect((await add()).queued).toBe(true);
    expect(await pendingProposalCount(db)).toBe(200);
  });

  it('queues nothing for a token revoked after the session opened', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { client } = await connect();
    const [device] = await listDeviceTokens(db);
    await revokeDeviceToken(db, device.id);

    await expect(call(client, 'add_job', { company: 'Acme', title: 'Developer' })).rejects.toThrow();
    expect(await proposals()).toEqual([]);
  });
});

describe('approving from Today', () => {
  beforeEach(() => {
    requireOwner.mockReset().mockResolvedValue(undefined);
    revalidatePath.mockReset();
    rematchCached.mockReset().mockResolvedValue(undefined);
  });

  async function queued() {
    const { client } = await connect();
    return (await call(client, 'add_job', { company: 'Initech', title: 'Engineer' })).proposalId as string;
  }

  it('stops a stranger before anything changes', async () => {
    const id = await queued();
    requireOwner.mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(acceptProposalsAction([id])).rejects.toThrow('NEXT_REDIRECT');
    await expect(dismissProposalsAction([id])).rejects.toThrow('NEXT_REDIRECT');
    expect(await rows()).toEqual([]);
    expect(await pendingProposalCount(db)).toBe(1);
  });

  it('reports the saved job and refreshes even when matching mail afterwards fails', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    rematchCached.mockRejectedValue(new Error('secret connection detail'));
    const id = await queued();

    expect(await acceptProposalsAction([id, id])).toEqual([expect.objectContaining({ ok: true, id })]);
    expect(await rows()).toHaveLength(1);
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout');
    expect(logged.mock.calls.flat().join(' ')).not.toContain('secret');
  });

  it('refreshes after a dismissal', async () => {
    const id = await queued();
    expect(await dismissProposalsAction([id])).toEqual([id]);
    expect(revalidatePath).toHaveBeenCalledWith('/', 'layout');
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
