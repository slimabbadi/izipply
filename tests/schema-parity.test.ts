/**
 * Differential property test: the local protocol schemas must accept and normalise exactly what
 * the zod/mini definitions accepted before they replaced it. The oracle below is a copy of those
 * definitions; zod stays a dependency for the web app and tests.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod/mini';
import { ACCENT_IDS } from '../src/lib/accent';
import { DETAIL_LIMITS } from '../src/lib/job-details';
import {
  NOTIFICATION_COMPANY_MAX, NOTIFICATION_KINDS, NOTIFICATION_LIMIT, NOTIFICATION_TITLE_MAX, NOTIFICATION_TYPES,
} from '../src/lib/notifications';
import * as actualNotifications from '../src/lib/notifications-protocol';
import * as actualSync from '../src/lib/sync-protocol';
import { STATUSES } from '../src/lib/types';

// The zod/mini protocol definitions from before the local schema replacement.
const zTime = z.int().check(z.minimum(0), z.maximum(8_640_000_000_000_000));
const zStatus = z.enum(STATUSES);
const zSyncId = z.string().check(z.minLength(1), z.maxLength(200));
const zMetaText = (key: keyof typeof DETAIL_LIMITS.companyMeta) =>
  z.optional(z.string().check(z.maxLength(DETAIL_LIMITS.companyMeta[key])));
const zItems = z.optional(
  z.array(z.string().check(z.maxLength(DETAIL_LIMITS.item))).check(z.maxLength(DETAIL_LIMITS.items)),
);
const zCompanyMeta = z.object({
  website: zMetaText('website'),
  industry: zMetaText('industry'),
  size: zMetaText('size'),
  description: zMetaText('description'),
  employmentType: zMetaText('employmentType'),
  salary: zMetaText('salary'),
  workMode: zMetaText('workMode'),
});
const zApplication = z.object({
  id: zSyncId,
  company: z.string().check(z.maxLength(200)),
  title: z.string().check(z.maxLength(300)),
  location: z.string().check(z.maxLength(200)),
  url: z.string().check(z.maxLength(2000)),
  urlKey: z.string().check(z.maxLength(2000)),
  source: z.string().check(z.maxLength(100)),
  status: zStatus,
  appliedAt: z.optional(zTime),
  createdAt: zTime,
  updatedAt: zTime,
  notes: z.string().check(z.maxLength(20_000)),
  postingText: z.optional(z.string().check(z.maxLength(20_000))),
  companyMeta: z.optional(zCompanyMeta),
  requirements: zItems,
  tasks: zItems,
  history: z.array(z.object({ status: zStatus, at: zTime, undated: z.optional(z.literal(true)) })),
  undid: z.optional(z.object({ status: zStatus, at: zTime })),
});
const zMutation = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upsert'), job: zApplication }),
  z.object({ kind: z.literal('status'), id: zSyncId, status: zStatus, updatedAt: zTime }),
  z.object({ kind: z.literal('delete'), id: zSyncId, updatedAt: zTime }),
]);
const zChange = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upsert'), job: zApplication }),
  z.object({ kind: z.literal('delete'), id: zSyncId }),
]);
const zAccent = z.object({ value: z.string(), at: zTime });
const zAccentMutation = z.object({ kind: z.literal('accent'), accent: z.enum(ACCENT_IDS), updatedAt: zTime });
const zCursor = z.int().check(z.nonnegative());
const zPull = z.object({
  changes: z.array(zChange),
  cursor: zCursor,
  more: z.boolean(),
  epoch: z.optional(z.uuid()),
  accent: z.optional(z.nullable(zAccent)),
});
const zNotificationEvent = z.object({
  id: z.string().check(z.minLength(1), z.maxLength(64)),
  type: z.enum(NOTIFICATION_TYPES),
  kind: z.enum(NOTIFICATION_KINDS),
  company: z.optional(z.string().check(z.maxLength(NOTIFICATION_COMPANY_MAX))),
  title: z.optional(z.string().check(z.maxLength(NOTIFICATION_TITLE_MAX))),
  jobId: z.optional(z.string().check(z.minLength(1), z.maxLength(200))),
  at: zTime,
});
const zNotificationFeed = z.object({
  events: z.array(zNotificationEvent).check(z.maxLength(NOTIFICATION_LIMIT)),
  total: z.int().check(z.minimum(0)),
});

type Validator = {
  safeParse(input: unknown): { success: true; data: unknown } | { success: false };
};

const clone = <T>(value: T): T => structuredClone(value);

const repeated = (value: string, length: number) => value.repeat(length);
const limitStrings = [1, 50, 64, 100, 200, 300, 500, 2000, 20000].flatMap((limit) =>
  [limit - 1, limit, limit + 1].map((length) => repeated('x', length)));

const validEvent = { id: 'e1', type: 'reply', kind: 'rejected', at: 1 };

const EDGE_VALUES: unknown[] = [
  // Numbers: -0, non-finite, fractions, safe-integer edges and the time bounds.
  -1, 0, -0, 1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY,
  Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, 2 ** 53, 2 ** 53 - 1, 1e30, -1e30,
  8_640_000_000_000_000 - 1, 8_640_000_000_000_000, 8_640_000_000_000_000 + 1,
  // Strings: empty, enum values, astral and lone surrogates, and every string limit ± 1.
  '', 'a', 'x', 'wrong', ...STATUSES, ...ACCENT_IDS, ...NOTIFICATION_TYPES, ...NOTIFICATION_KINDS,
  'upsert', 'delete', 'status', 'accent', 'mauve',
  '😀', repeated('😀', 199), repeated('😀', 200), repeated('😀', 201),
  '\ud800', '\udfff', 'a\ud800b', repeated('\ud800', 200), repeated('\udfff', 200),
  ...limitStrings,
  // Booleans, null and undefined.
  true, false, null, undefined,
  // Arrays in place of objects or scalars, including the list limits ± 1.
  [], [null], ['x'], [1],
  Array.from({ length: 39 }, (_, i) => `item-${i}`),
  Array.from({ length: 40 }, (_, i) => `item-${i}`),
  Array.from({ length: 41 }, (_, i) => `item-${i}`),
  Array.from({ length: 49 }, () => validEvent),
  Array.from({ length: 50 }, () => validEvent),
  Array.from({ length: 51 }, () => validEvent),
  // Objects in place of arrays or scalars, including wrong and partial protocol shapes.
  {}, { a: 'x' }, { kind: 'upsert' }, { kind: 'status' }, { kind: 'delete' }, { kind: 'accent' }, { kind: 'wrong' },
  { value: 'rose', at: 0 }, { value: 'mauve', at: -1 }, { id: 'a' }, { company: 'x' },
];

const UNKNOWN_KEYS = ['extra', 'unexpected', 'unknownKey', 'toString', 'catch'];
const JSON_KEY_VALUES: unknown[] = [{ polluted: true }, 'x', 1, null, { kind: 'upsert' }];
const WRONG_KINDS = ['wrong', 'upsert', 'delete', 'status', 'accent', ''];
const WRONG_TYPES = ['wrong', 'reply', 'found', ''];

type MutationOp = 'setEdge' | 'drop' | 'addUnknown' | 'ownJsonKey' | 'container' | 'discriminator' | 'inherited';
const OPS: MutationOp[] = ['setEdge', 'drop', 'addUnknown', 'ownJsonKey', 'container', 'discriminator', 'inherited'];
const planArb = fc.record({
  op: fc.constantFrom(...OPS),
  path: fc.integer({ min: 0, max: 10_000 }),
  key: fc.integer({ min: 0, max: 10_000 }),
  value: fc.integer({ min: 0, max: 10_000 }),
});
type Plan = { op: MutationOp; path: number; key: number; value: number };

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function collectPaths(root: unknown): (string | number)[][] {
  const paths: (string | number)[][] = [[]];
  const seen = new Set<unknown>();
  const walk = (value: unknown, path: (string | number)[]) => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (let i = 0; i < value.length; i++) {
        const next = [...path, i];
        paths.push(next);
        walk(value[i], next);
      }
      return;
    }
    for (const key of Object.keys(value)) {
      const next = [...path, key];
      paths.push(next);
      walk((value as Record<string, unknown>)[key], next);
    }
  };
  walk(root, []);
  return paths;
}

function getAt(root: unknown, path: (string | number)[]): unknown {
  let current = root;
  for (const step of path) {
    if (!current || typeof current !== 'object') return undefined;
    current = (current as Record<string | number, unknown>)[step];
  }
  return current;
}

function setAt(root: unknown, path: (string | number)[], value: unknown): unknown {
  if (!path.length) return value;
  const parent = getAt(root, path.slice(0, -1));
  if (!parent || typeof parent !== 'object') return root;
  (parent as Record<string | number, unknown>)[path.at(-1)!] = value;
  return root;
}

function withJsonOwnKey(target: Record<string, unknown>, key: string, value: unknown): unknown {
  const json = JSON.stringify(target);
  const entry = `${JSON.stringify(key)}:${JSON.stringify(value)}`;
  return JSON.parse(json === '{}' ? `{${entry}}` : `${json.slice(0, -1)},${entry}}`);
}

function applyPlan(input: unknown, plan: Plan): unknown {
  let root = input;
  const paths = collectPaths(root);
  const objectPaths = paths.filter((path) => isPlainObject(getAt(root, path)));
  switch (plan.op) {
    case 'setEdge': {
      const path = paths[plan.path % paths.length]!;
      return setAt(root, path, clone(EDGE_VALUES[plan.value % EDGE_VALUES.length]));
    }
    case 'drop': {
      if (!objectPaths.length) return root;
      const path = objectPaths[plan.path % objectPaths.length]!;
      const target = getAt(root, path) as Record<string, unknown>;
      const keys = Object.keys(target);
      if (!keys.length) return root;
      delete target[keys[plan.key % keys.length]!];
      return root;
    }
    case 'addUnknown': {
      if (!objectPaths.length) return root;
      const path = objectPaths[plan.path % objectPaths.length]!;
      const target = getAt(root, path) as Record<string, unknown>;
      target[UNKNOWN_KEYS[plan.key % UNKNOWN_KEYS.length]!] = clone(EDGE_VALUES[plan.value % EDGE_VALUES.length]);
      return root;
    }
    case 'ownJsonKey': {
      if (!objectPaths.length) return root;
      const path = objectPaths[plan.path % objectPaths.length]!;
      const target = getAt(root, path) as Record<string, unknown>;
      const key = plan.key % 2 ? '__proto__' : 'constructor';
      const replacement = withJsonOwnKey(target, key, JSON_KEY_VALUES[plan.value % JSON_KEY_VALUES.length]);
      return setAt(root, path, replacement);
    }
    case 'container': {
      const path = paths[plan.path % paths.length]!;
      const current = getAt(root, path);
      let replacement: unknown;
      if (Array.isArray(current)) replacement = { ...current };
      else if (isPlainObject(current)) replacement = Object.values(current);
      else replacement = plan.value % 2 ? [] : {};
      return setAt(root, path, replacement);
    }
    case 'discriminator': {
      const candidates = paths.filter((path) => {
        const target = getAt(root, path);
        return isPlainObject(target) && ('kind' in target || 'type' in target);
      });
      if (!candidates.length) return root;
      const path = candidates[plan.path % candidates.length]!;
      const target = getAt(root, path) as Record<string, unknown>;
      if ('kind' in target) {
        const pool = WRONG_KINDS.filter((value) => value !== target.kind);
        target.kind = pool[plan.value % pool.length];
      } else {
        const pool = WRONG_TYPES.filter((value) => value !== target.type);
        target.type = pool[plan.value % pool.length];
      }
      return root;
    }
    case 'inherited': {
      if (!objectPaths.length) return root;
      const path = objectPaths[plan.path % objectPaths.length]!;
      const target = getAt(root, path) as Record<string, unknown>;
      const keys = Object.keys(target);
      if (!keys.length) return root;
      const key = keys[plan.key % keys.length]!;
      const value = target[key];
      delete target[key];
      const proto = Object.create(Object.getPrototypeOf(target));
      Object.defineProperty(proto, key, { value, enumerable: true, writable: true, configurable: true });
      Object.setPrototypeOf(target, proto);
      return root;
    }
  }
}

function mutated(base: unknown, plans: Plan[]): unknown {
  let value = clone(base);
  for (const plan of plans) value = applyPlan(value, plan);
  return value;
}

function describeValue(value: unknown): string {
  try {
    const text = JSON.stringify(value, (_key, item) => {
      if (typeof item === 'number' && Object.is(item, -0)) return '-0';
      if (typeof item === 'number' && !Number.isFinite(item)) return String(item);
      return item;
    });
    return (text ?? String(value)).slice(0, 300);
  } catch {
    return String(value);
  }
}

/** First difference between two parsed values, or null when they are deeply equal. */
function difference(left: unknown, right: unknown, path = ''): string | null {
  if (Object.is(left, right)) return null;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return `${path}: array vs ${typeof right}`;
    if (left.length !== right.length) return `${path}: array length ${left.length} vs ${right.length}`;
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    if (leftKeys.join() !== rightKeys.join()) return `${path}: array keys ${leftKeys.join()} vs ${rightKeys.join()}`;
    for (let i = 0; i < left.length; i++) {
      const diff = difference(left[i], right[i], `${path}[${i}]`);
      if (diff) return diff;
    }
    return null;
  }
  if (left && right && typeof left === 'object' && typeof right === 'object') {
    const leftKeys = Object.keys(left).sort();
    const rightKeys = Object.keys(right).sort();
    if (leftKeys.join() !== rightKeys.join()) return `${path}: keys ${leftKeys.join()} vs ${rightKeys.join()}`;
    for (const key of leftKeys) {
      const diff = difference((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key],
        path ? `${path}.${key}` : key);
      if (diff) return diff;
    }
    return null;
  }
  return `${path}: ${String(left)} vs ${String(right)}`;
}

function assertParity(name: string, baseArb: fc.Arbitrary<unknown>, actual: Validator, oracle: Validator) {
  fc.assert(
    fc.property(fc.tuple(baseArb, fc.array(planArb, { maxLength: 2 })), ([base, plans]) => {
      const input = mutated(base, plans);
      const got = actual.safeParse(input);
      const want = oracle.safeParse(input);
      if (!got.success && !want.success) return;
      if (got.success && want.success) {
        const diff = difference(got.data, want.data);
        if (diff) {
          throw new Error(`${name}: parsed data differs at ${diff}; input=${describeValue(input)} plans=${JSON.stringify(plans)}`);
        }
        return;
      }
      throw new Error(
        `${name}: success differs (local=${got.success}, zod=${want.success}); input=${describeValue(input)} plans=${JSON.stringify(plans)}`,
      );
    }),
    { numRuns: 2000 },
  );
}

const smallString = (max = 10) => fc.string({ maxLength: Math.min(max, 10) });
const nonEmptyString = (max = 10) => fc.string({ minLength: 1, maxLength: Math.min(max, 10) });
const timeArb = fc.oneof(
  fc.integer({ min: 0, max: 1_000_000_000 }),
  fc.constantFrom(0, 1, 8_640_000_000_000_000),
);
const statusArb = fc.constantFrom(...STATUSES);
const accentArb = fc.constantFrom(...ACCENT_IDS);
const uuidArb = fc.oneof(
  fc.uuid(),
  fc.constantFrom(
    'C0C0259C-CFFE-412B-8A35-582C21A7B037',
    '00000000-0000-0000-0000-000000000000',
    'ffffffff-ffff-ffff-ffff-ffffffffffff',
  ),
);

const companyMetaArb = fc.record({
  website: fc.oneof(fc.constant(undefined), smallString(2000)),
  industry: fc.oneof(fc.constant(undefined), smallString(200)),
  size: fc.oneof(fc.constant(undefined), smallString(100)),
  description: fc.oneof(fc.constant(undefined), smallString(2000)),
  employmentType: fc.oneof(fc.constant(undefined), smallString(100)),
  salary: fc.oneof(fc.constant(undefined), smallString(200)),
  workMode: fc.oneof(fc.constant(undefined), smallString(50)),
});
const applicationArb = fc.record({
  id: nonEmptyString(200),
  company: smallString(200),
  title: smallString(300),
  location: smallString(200),
  url: smallString(2000),
  urlKey: smallString(2000),
  source: smallString(100),
  status: statusArb,
  appliedAt: fc.oneof(fc.constant(undefined), timeArb),
  createdAt: timeArb,
  updatedAt: timeArb,
  notes: smallString(20_000),
  postingText: fc.oneof(fc.constant(undefined), smallString(20_000)),
  companyMeta: fc.oneof(fc.constant(undefined), companyMetaArb),
  requirements: fc.oneof(fc.constant(undefined), fc.array(smallString(500), { maxLength: 3 })),
  tasks: fc.oneof(fc.constant(undefined), fc.array(smallString(500), { maxLength: 3 })),
  history: fc.array(fc.record({
    status: statusArb, at: timeArb,
    undated: fc.oneof(fc.constant(undefined), fc.constant(true), fc.constant(false)),
  }), { maxLength: 3 }),
  undid: fc.oneof(fc.constant(undefined), fc.record({ status: statusArb, at: timeArb })),
});
const changeArb = fc.oneof(
  fc.record({ kind: fc.constant('upsert' as const), job: applicationArb }),
  fc.record({ kind: fc.constant('delete' as const), id: nonEmptyString(200) }),
);
const mutationArb = fc.oneof(
  fc.record({ kind: fc.constant('upsert' as const), job: applicationArb }),
  fc.record({ kind: fc.constant('status' as const), id: nonEmptyString(200), status: statusArb, updatedAt: timeArb }),
  fc.record({ kind: fc.constant('delete' as const), id: nonEmptyString(200), updatedAt: timeArb }),
);
const accentArbFull = fc.record({ value: smallString(20), at: timeArb });
const cursorArb = fc.oneof(
  fc.integer({ min: 0, max: 1_000_000_000 }),
  fc.constantFrom(0, Number.MAX_SAFE_INTEGER),
);
const pullArb = fc.record({
  changes: fc.array(changeArb, { maxLength: 2 }),
  cursor: cursorArb,
  more: fc.boolean(),
  epoch: fc.oneof(fc.constant(undefined), uuidArb),
  accent: fc.oneof(fc.constant(undefined), fc.constant(null), accentArbFull),
});
const notificationEventArb = fc.record({
  id: nonEmptyString(64),
  type: fc.constantFrom(...NOTIFICATION_TYPES),
  kind: fc.constantFrom(...NOTIFICATION_KINDS),
  company: fc.oneof(fc.constant(undefined), smallString(NOTIFICATION_COMPANY_MAX)),
  title: fc.oneof(fc.constant(undefined), smallString(NOTIFICATION_TITLE_MAX)),
  jobId: fc.oneof(fc.constant(undefined), nonEmptyString(200)),
  at: timeArb,
});

describe('protocol schema parity with zod', () => {
  it('matches every exported sync and notification schema', () => {
    assertParity('syncId', nonEmptyString(200), actualSync.syncId, zSyncId);
    assertParity('syncCompanyMeta', companyMetaArb, actualSync.syncCompanyMeta, zCompanyMeta);
    assertParity('syncApplication', applicationArb, actualSync.syncApplication, zApplication);
    assertParity('syncMutation', mutationArb, actualSync.syncMutation, zMutation);
    assertParity('syncChange', changeArb, actualSync.syncChange, zChange);
    assertParity('syncAccent', accentArbFull, actualSync.syncAccent, zAccent);
    assertParity(
      'syncAccentMutation',
      fc.record({ kind: fc.constant('accent' as const), accent: accentArb, updatedAt: timeArb }),
      actualSync.syncAccentMutation,
      zAccentMutation,
    );
    assertParity('syncCursor', cursorArb, actualSync.syncCursor, zCursor);
    assertParity('syncPull', pullArb, actualSync.syncPull, zPull);
    assertParity('notificationEvent', notificationEventArb, actualNotifications.notificationEvent, zNotificationEvent);
    assertParity(
      'notificationFeed',
      fc.record({
        events: fc.array(notificationEventArb, { maxLength: 3 }),
        total: fc.oneof(fc.integer({ min: 0, max: 1_000_000_000 }), fc.constant(0)),
      }),
      actualNotifications.notificationFeed,
      zNotificationFeed,
    );
  });
});

// Keep the pinned key tests honest when this oracle copy is ever updated.
it('oracle definitions still expose the pinned schema shapes', () => {
  expect(Object.keys(zApplication.shape).sort()).toEqual(Object.keys(actualSync.syncApplication.shape).sort());
  expect(Object.keys(zPull.shape).sort()).toEqual(Object.keys(actualSync.syncPull.shape).sort());
});
