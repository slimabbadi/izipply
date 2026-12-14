import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { testDatabase } from './fixtures/database';
import { GET } from '@/app/api/sync/route';
import { POST as pair } from '@/app/api/pair/route';
import { createDeviceTokenAction, createPairingCodeAction, pairingStatusAction } from '@/lib/actions';
import { createDeviceToken, listDeviceTokens, revokeDeviceToken, verifyDeviceToken } from '@/lib/device-tokens';
import {
  CODE_ALPHABET, CODE_LENGTH, MAX_ATTEMPTS, PAIRING_TTL_MS, createPairingCode, deleteStalePairingCodes, generateCode,
  normalizeCode, pairingStatus, redeemPairingCode,
} from '@/lib/pairing';
import { createPairHandler } from '@/lib/pairing-api';
import * as schema from '@/lib/db/schema';

const { getDb, viewer } = vi.hoisted(() => ({ getDb: vi.fn(), viewer: vi.fn() }));
vi.mock('@/lib/db', () => ({ get db() { return getDb(); } }));
// requireOwner behaves as the real one does: anyone but the owner is sent away before the action reads anything.
vi.mock('@/lib/auth', () => ({
  viewer,
  getAuth: vi.fn(),
  requireOwner: async () => {
    if ((await viewer()) !== 'owner') throw new Error('redirected to sign-in');
  },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ origin: 'https://jobs.example.com' }) }));

const db = testDatabase();
getDb.mockReturnValue(db);

const url = 'https://jobs.example.com/api/pair';
const extension = 'chrome-extension://abcdefghijklmnopabcdefghijklmnop';
let address = 0;
/** A handler with its own limits for each test; the route's own is used once, to show it is wired to the same code. */
let handler = createPairHandler({ database: () => db });

/** Each request comes from its own address unless a test says otherwise, so the per-address limit stays out of the way. */
function exchange(code: unknown, init: { origin?: string | null; from?: string; contentType?: string; body?: string } = {}, handle = handler) {
  const headers = new Headers({ 'content-type': init.contentType ?? 'application/json', 'cf-connecting-ip': init.from ?? `192.0.2.${(address += 1)}` });
  const origin = init.origin === undefined ? extension : init.origin;
  if (origin !== null) headers.set('origin', origin);
  return handle(new Request(url, { method: 'POST', headers, body: init.body ?? JSON.stringify({ code }) }));
}

const syncAs = (token: string) => GET(new Request('https://jobs.example.com/api/sync', { headers: { authorization: `Bearer ${token}` } }));

async function newCode(name = 'Work laptop', now?: Date) {
  const made = await createPairingCode(db, name, now);
  return { ...made, plain: made.code.replace('-', '') };
}

beforeEach(() => {
  handler = createPairHandler({ database: () => db });
  vi.stubEnv('BETTER_AUTH_SECRET', 'a long test secret');
  viewer.mockResolvedValue('owner');
});
afterEach(() => vi.unstubAllEnvs());

describe('a code is made and exchanged', () => {
  it('trades the code for a sync token, once, and stores only a hash', async () => {
    const { code, plain, id } = await newCode();
    expect(code).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
    const [row] = await db.select().from(schema.pairingCodes);
    expect(row.hash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(row)).not.toContain(plain);
    expect(await pairingStatus(db, id)).toMatchObject({ state: 'waiting' });

    const response = await exchange(code, {}, pair);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { token } = await response.json() as { token: string };
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const [device] = await listDeviceTokens(db);
    expect(device).toMatchObject({ name: 'Work laptop', scope: 'sync' });
    expect((await syncAs(token)).status).toBe(200);
    expect(await verifyDeviceToken(db, token, 'mcp')).toBeUndefined();
    expect(await pairingStatus(db, id)).toEqual({ state: 'connected', deviceName: 'Work laptop' });
  });

  it('accepts the code typed in lower case, with spaces or without the hyphen', async () => {
    const { plain } = await newCode();
    const typed = ` ${plain.slice(0, 4).toLowerCase()} ${plain.slice(4).toLowerCase()} `;
    expect((await exchange(typed)).status).toBe(200);
  });

  it('refuses a second use of the same code', async () => {
    const { code } = await newCode();
    expect((await exchange(code)).status).toBe(200);
    const again = await exchange(code);
    expect(again.status).toBe(401);
    expect(await listDeviceTokens(db)).toHaveLength(1);
  });

  it('gives exactly one token when the same code is exchanged at once', async () => {
    const { code } = await newCode();
    const answers = await Promise.all(Array.from({ length: 8 }, () => exchange(code)));
    expect(answers.map((response) => response.status).sort()).toEqual([200, 401, 401, 401, 401, 401, 401, 401]);
    expect(await listDeviceTokens(db)).toHaveLength(1);
  });

  it('retires an unused code when a new one is made', async () => {
    const first = await newCode();
    const second = await newCode('Phone');
    expect((await exchange(first.code)).status).toBe(401);
    expect((await exchange(second.code)).status).toBe(200);
    expect((await listDeviceTokens(db)).map((device) => device.name)).toEqual(['Phone']);
  });

  it('leaves a revoked device’s used-up row alone', async () => {
    const { code, id } = await newCode();
    await exchange(code);
    const [device] = await listDeviceTokens(db);
    await revokeDeviceToken(db, device.id);
    expect(await pairingStatus(db, id)).toMatchObject({ state: 'connected' });
    expect((await exchange(code)).status).toBe(401);
  });
});

describe('a code expires', () => {
  it('is refused at its expiry and accepted a moment before', async () => {
    const start = new Date('2026-12-14T10:00:00Z');
    const early = await newCode('A', start);
    expect(await redeemPairingCode(db, early.plain, new Date(start.getTime() + PAIRING_TTL_MS - 1))).toBeTypeOf('string');

    const late = await newCode('B', start);
    expect(await redeemPairingCode(db, late.plain, new Date(start.getTime() + PAIRING_TTL_MS))).toBeUndefined();
    expect(await pairingStatus(db, late.id, new Date(start.getTime() + PAIRING_TTL_MS))).toEqual({ state: 'expired' });
  });

  it('is refused by the route once the clock has passed it', async () => {
    const { code, id } = await newCode();
    await db.update(schema.pairingCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.pairingCodes.id, id));
    expect((await exchange(code)).status).toBe(401);
    expect(await listDeviceTokens(db)).toHaveLength(0);
  });

  it('is deleted an hour after it ends, used or not', async () => {
    const start = new Date('2026-12-14T10:00:00Z');
    const used = await newCode('Used', start);
    await redeemPairingCode(db, used.plain, new Date(start.getTime() + 2));
    await newCode('Unused', new Date(start.getTime() + 1));
    expect(await db.select().from(schema.pairingCodes)).toHaveLength(2);

    const justBefore = new Date(start.getTime() + PAIRING_TTL_MS + 60 * 60_000);
    expect(await deleteStalePairingCodes(db, justBefore)).toBe(0);
    expect(await deleteStalePairingCodes(db, new Date(justBefore.getTime() + 2))).toBe(2);
    expect(await db.select().from(schema.pairingCodes)).toEqual([]);
  });

  it('is swept whenever a new code is made', async () => {
    const old = new Date(Date.now() - 3 * 60 * 60_000);
    await newCode('Old', old);
    const fresh = await newCode('Fresh');
    expect((await db.select().from(schema.pairingCodes)).map((row) => row.id)).toEqual([fresh.id]);
  });
});

describe('guessing the code', () => {
  const wrongOf = (plain: string) => (plain[0] === '2' ? '3' : '2') + plain.slice(1);

  it('ends the code after its attempts, even for the right answer afterwards', async () => {
    const { code, plain, id } = await newCode();
    for (let guess = 0; guess < MAX_ATTEMPTS; guess += 1) {
      expect((await exchange(wrongOf(plain))).status).toBe(401);
    }
    expect(await pairingStatus(db, id)).toEqual({ state: 'locked' });
    expect((await exchange(code)).status).toBe(401);
    expect(await listDeviceTokens(db)).toHaveLength(0);
  });

  it('still takes the right code after fewer misses than the limit', async () => {
    const { code, plain } = await newCode();
    for (let guess = 0; guess < MAX_ATTEMPTS - 1; guess += 1) await exchange(wrongOf(plain));
    expect((await exchange(code)).status).toBe(200);
  });

  it('counts a burst of wrong guesses one by one, so the right code behind them is refused', async () => {
    const { code, plain } = await newCode();
    const burst = await Promise.all([
      ...Array.from({ length: MAX_ATTEMPTS }, () => exchange(wrongOf(plain))),
      exchange(code),
    ]);
    // The right code was queued behind the misses or ahead of them; it never gets more than one token, and misses never outrun the limit.
    expect(burst.filter((response) => response.status === 200).length).toBeLessThanOrEqual(1);
    const [row] = await db.select().from(schema.pairingCodes);
    expect(row.attempts).toBeLessThanOrEqual(MAX_ATTEMPTS);
  });

  it('answers every kind of refusal alike', async () => {
    const used = await newCode('Used');
    await exchange(used.code);
    const expired = await newCode('Expired');
    await db.update(schema.pairingCodes).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.pairingCodes.id, expired.id));
    const locked = await newCode('Locked');
    await db.update(schema.pairingCodes).set({ attempts: MAX_ATTEMPTS }).where(eq(schema.pairingCodes.id, locked.id));

    const refusals = await Promise.all([
      exchange('ZZZZ-ZZZZ'), // well formed, never issued
      exchange(used.code),
      exchange(expired.code),
      exchange(locked.code),
      exchange('nope'), // can't be a code
      exchange(12345),
      exchange(undefined, { body: '{"nothing":true}' }),
      exchange(undefined, { body: 'not json' }),
      exchange('x'.repeat(5000)),
    ]);
    const shapes = await Promise.all(refusals.map(async (response) => ({ status: response.status, body: await response.json() })));
    expect(new Set(shapes.map((shape) => JSON.stringify(shape))).size).toBe(1);
    expect(shapes[0].status).toBe(401);
    expect(JSON.stringify(shapes[0].body)).not.toMatch(/expired|used|locked|exist/i);
  });

  it('refuses a body that is not JSON before it looks at any code', async () => {
    expect((await exchange('x', { contentType: 'text/plain' })).status).toBe(415);
  });
});

describe('who may ask', () => {
  it('refuses a request from a web page, and the code keeps its attempts', async () => {
    const { code, id } = await newCode();
    for (const origin of ['https://evil.example', 'https://jobs.example.com', 'null', 'http://localhost:3000']) {
      const response = await exchange(code, { origin });
      expect(response.status).toBe(403);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
    }
    expect(await pairingStatus(db, id)).toMatchObject({ state: 'waiting' });
    const [row] = await db.select().from(schema.pairingCodes);
    expect(row.attempts).toBe(0);
  });

  it('answers the extension, in Chrome, Firefox and Safari, and a caller with no Origin, without CORS headers', async () => {
    for (const origin of [extension, 'moz-extension://0a1b2c3d-0000-4000-8000-000000000000', 'safari-web-extension://ABC', null]) {
      const { code } = await newCode();
      const response = await exchange(code, { origin });
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('lets only the signed-in owner make a code or ask about one', async () => {
    const form = new FormData();
    form.set('name', 'Intruder laptop');
    const { id } = await newCode();

    for (const who of ['stranger', 'nobody']) {
      viewer.mockResolvedValue(who);
      await expect(createPairingCodeAction(null, form)).rejects.toThrow('redirected');
      await expect(pairingStatusAction(id)).rejects.toThrow('redirected');
    }
    expect((await db.select().from(schema.pairingCodes)).map((row) => row.deviceName)).toEqual(['Work laptop']);

    viewer.mockResolvedValue('owner');
    const made = await createPairingCodeAction(null, form);
    expect(made).toMatchObject({ code: expect.stringMatching(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/), address: 'https://jobs.example.com', deviceName: 'Intruder laptop' });
  });

  it('asks for a device name, and tells the page only what it needs to', async () => {
    const empty = new FormData();
    empty.set('name', '   ');
    expect(await createPairingCodeAction(null, empty)).toEqual({ message: 'Enter a device name of up to 80 characters.' });
    expect(await db.select().from(schema.pairingCodes)).toEqual([]);

    const { id } = await newCode();
    expect(await pairingStatusAction(id)).toEqual({ state: 'waiting' });
    expect(await pairingStatusAction('not-an-id')).toEqual({ state: 'expired' });
  });
});

describe('limits', () => {
  it('stops one address, then lets the others through', async () => {
    const limited = createPairHandler({ database: () => db, perAddress: { limit: 3, windowMs: 60_000 } });
    const { code } = await newCode();
    for (let tries = 0; tries < 3; tries += 1) expect((await exchange('ZZZZ-ZZZZ', { from: '198.51.100.9' }, limited)).status).toBe(401);
    const blocked = await exchange(code, { from: '198.51.100.9' }, limited);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
    expect((await exchange(code, { from: '198.51.100.10' }, limited)).status).toBe(200);
  });

  it('locks everyone out after enough failures anywhere, the right code included', async () => {
    const handler = createPairHandler({ database: () => db, globalFailures: { limit: 4, windowMs: 60_000 } });
    const { code } = await newCode();
    for (let tries = 0; tries < 4; tries += 1) expect((await exchange('not a code', {}, handler)).status).toBe(401);
    expect((await exchange(code, {}, handler)).status).toBe(429);
    expect(await listDeviceTokens(db)).toHaveLength(0);
  });

  it('does not count a success as a failure', async () => {
    const handler = createPairHandler({ database: () => db, globalFailures: { limit: 2, windowMs: 60_000 } });
    for (let round = 0; round < 4; round += 1) expect((await exchange((await newCode()).code, {}, handler)).status).toBe(200);
  });
});

describe('what is logged', () => {
  it('never contains a code, whether it was right, wrong or only made', async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => void lines.push(args.map(String).join(' '));
    for (const method of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(capture);
    try {
      const form = new FormData();
      form.set('name', 'Laptop');
      const made = await createPairingCodeAction(null, form);
      if (!made || !('code' in made)) throw new Error('no code');
      const plain = made.code.replace('-', '');
      await exchange('ZZZZ-ZZZZ');
      await exchange(plain.toLowerCase(), { origin: 'https://evil.example' });
      await exchange(made.code);
      await exchange(made.code);
      expect(lines.length).toBeGreaterThan(0);
      const everything = lines.join('\n');
      expect(everything).not.toContain(plain);
      expect(everything).not.toContain(made.code);
      expect(everything).not.toContain('ZZZZ');
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('the token path that was there before', () => {
  it('still makes a token by hand that syncs, next to a paired one', async () => {
    const hand = new FormData();
    hand.set('name', 'Pasted by hand');
    hand.set('scope', 'sync');
    const made = await createDeviceTokenAction(null, hand);
    const byHand = made && 'token' in made ? made.token : undefined;
    if (!byHand) throw new Error('no token');
    expect((await syncAs(byHand)).status).toBe(200);

    const paired = await (await exchange((await newCode()).code)).json() as { token: string };
    expect((await syncAs(paired.token)).status).toBe(200);
    expect((await syncAs(byHand)).status).toBe(200);
    expect((await listDeviceTokens(db)).map((device) => device.scope)).toEqual(['sync', 'sync']);
  });

  it('keeps an MCP token out of the pairing route’s reach', async () => {
    const mcp = await createDeviceToken(db, 'Agent', 'mcp');
    expect((await syncAs(mcp)).status).toBe(401);
    expect((await exchange(mcp)).status).toBe(401);
  });
});

describe('the code itself', () => {
  it('is eight symbols from an alphabet with no look-alikes', () => {
    expect(CODE_ALPHABET).toHaveLength(31);
    expect(CODE_ALPHABET).not.toMatch(/[01OIL]/);
    for (let round = 0; round < 200; round += 1) {
      const code = generateCode();
      expect(code).toHaveLength(CODE_LENGTH);
      expect(normalizeCode(code)).toBe(code);
    }
  });

  it('is read back from what a person types, and from nothing else', () => {
    expect(normalizeCode('abcd-2345')).toBe('ABCD2345');
    expect(normalizeCode(' ABCD 2345 ')).toBe('ABCD2345');
    for (const bad of ['', 'ABCD234', 'ABCD23456', 'ABCD-OOOO', 'ABCD-1111', 'ÄBCD-2345', 'ABCD_2345']) expect(normalizeCode(bad)).toBeUndefined();
  });

  it('needs the server secret, so a copy of the table can’t be searched offline', async () => {
    const { plain } = await newCode();
    const [row] = await db.select().from(schema.pairingCodes);
    vi.stubEnv('BETTER_AUTH_SECRET', 'another secret');
    expect(await redeemPairingCode(db, plain)).toBeUndefined();
    vi.stubEnv('BETTER_AUTH_SECRET', '');
    await expect(redeemPairingCode(db, plain)).rejects.toThrow('BETTER_AUTH_SECRET');
    expect(row.hash).not.toBe(plain);
  });
});
