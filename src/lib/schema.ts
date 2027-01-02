/**
 * The small subset of schema validation the sync and notification protocols use. It replaces zod in the
 * extension bundles, where the library was the largest dependency in the service worker, and keeps the
 * same wire behaviour: objects strip unknown keys, optional fields stay optional, and limits count
 * Unicode code points (a surrogate pair is one character).
 */

import { stripUnprintable } from './unprintable';

declare const output: unique symbol;

export type ParseResult<T> = { success: true; data: T } | { success: false; error: Error };

type AnySchema = Schema<any>;

export interface Schema<T> {
  readonly [output]?: T;
  safeParse(input: unknown): ParseResult<T>;
  parse(input: unknown): T;
}

export type Infer<S> = S extends Schema<infer T> ? T : never;

type Shape = Record<string, AnySchema>;
type OptionalKeys<S extends Shape> = {
  [K in keyof S]: S[K] extends OptionalSchema<infer _T> ? K : never;
}[keyof S];
type ShapeOutput<S extends Shape> = {
  [K in Exclude<keyof S, OptionalKeys<S>>]: Infer<S[K]>;
} & {
  [K in OptionalKeys<S>]?: Infer<S[K]>;
};

export interface OptionalSchema<T> extends Schema<T | undefined> {
  readonly optional: true;
}

export interface ObjectSchema<S extends Shape> extends Schema<ShapeOutput<S>> {
  readonly shape: S;
  omit<M extends Partial<Record<keyof S, true>>>(mask: M): ObjectSchema<Omit<S, keyof M>>;
}

export interface ArraySchema<E extends AnySchema> extends Schema<Infer<E>[]> {
  readonly def: { element: E };
}

export interface EnumSchema<V extends string> extends Schema<V> {
  readonly def: { values: readonly V[] };
}

export interface LiteralSchema<L extends string | number | boolean> extends Schema<L> {
  readonly def: { values: readonly [L] };
}

export interface UnionSchema<O extends readonly ObjectSchema<Shape>[]> extends Schema<Infer<O[number]>> {
  readonly def: { options: O };
}

const INVALID = Symbol('invalid');

function failure<T>(): ParseResult<T> {
  return { success: false, error: new Error('Invalid input') };
}

function fromCheck<T>(check: (input: unknown) => T | typeof INVALID): Schema<T> {
  const safeParse = (input: unknown): ParseResult<T> => {
    const value = check(input);
    return value === INVALID ? failure<T>() : { success: true, data: value };
  };
  return {
    safeParse,
    parse(input) {
      const parsed = safeParse(input);
      if (!parsed.success) throw parsed.error;
      return parsed.data;
    },
  };
}

/** Zod counts code points, so a surrogate pair is one character. */
function codePointLength(value: string): number {
  let count = 0;
  for (const _ of value) count++;
  return count;
}

/** `clean` removes unprintable characters before the limits are checked. */
export function string(options: { min?: number; max?: number; clean?: boolean } = {}): Schema<string> {
  return fromCheck((raw) => {
    if (typeof raw !== 'string') return INVALID;
    const input = options.clean ? stripUnprintable(raw) : raw;
    if (options.min !== undefined || options.max !== undefined) {
      const length = codePointLength(input);
      if (options.min !== undefined && length < options.min) return INVALID;
      if (options.max !== undefined && length > options.max) return INVALID;
    }
    return input;
  });
}

export function integer(options: { min?: number; max?: number } = {}): Schema<number> {
  return fromCheck((input) => {
    if (typeof input !== 'number' || !Number.isSafeInteger(input)) return INVALID;
    if (options.min !== undefined && input < options.min) return INVALID;
    if (options.max !== undefined && input > options.max) return INVALID;
    return input;
  });
}

export function boolean(): Schema<boolean> {
  return fromCheck((input) => (typeof input === 'boolean' ? input : INVALID));
}

const UUID =
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;

export function uuid(): Schema<string> {
  return fromCheck((input) => (typeof input === 'string' && UUID.test(input) ? input : INVALID));
}

export function enumOf<const V extends readonly string[]>(values: V): EnumSchema<V[number]> {
  const allowed = new Set<string>(values);
  return Object.assign(
    fromCheck<V[number]>((input) => (typeof input === 'string' && allowed.has(input) ? (input as V[number]) : INVALID)),
    { def: { values } },
  );
}

export function literal<const L extends string | number | boolean>(value: L): LiteralSchema<L> {
  return Object.assign(
    fromCheck<L>((input) => (input === value ? value : INVALID)),
    { def: { values: [value] as const } },
  );
}

export function optional<T>(inner: Schema<T>): OptionalSchema<T> {
  return {
    optional: true,
    safeParse: (input: unknown): ParseResult<T | undefined> =>
      input === undefined ? { success: true, data: undefined } : inner.safeParse(input),
    parse(input: unknown) {
      if (input === undefined) return undefined;
      return inner.parse(input);
    },
  };
}

export function nullable<T>(inner: Schema<T>): Schema<T | null> {
  return fromCheck<T | null>((input) => {
    if (input === null) return null;
    const parsed = inner.safeParse(input);
    return parsed.success ? parsed.data : INVALID;
  });
}

export function array<E extends AnySchema>(element: E, options: { max?: number } = {}): ArraySchema<E> {
  const schema = fromCheck<Infer<E>[]>((input) => {
    if (!Array.isArray(input)) return INVALID;
    if (options.max !== undefined && input.length > options.max) return INVALID;
    const out: Infer<E>[] = [];
    for (const item of input) {
      const parsed = element.safeParse(item);
      if (!parsed.success) return INVALID;
      out.push(parsed.data);
    }
    return out;
  });
  return Object.assign(schema, { def: { element } });
}

export function object<const S extends Shape>(shape: S): ObjectSchema<S> {
  const parseObject = (input: unknown): ParseResult<ShapeOutput<S>> => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return failure();
    const source = input as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(shape) as (keyof S)[]) {
      const present = key in source;
      const fieldSchema = shape[key] as AnySchema & { optional?: true };
      if (!present && fieldSchema.optional) continue;
      const parsed = fieldSchema.safeParse(present ? source[key as string] : undefined);
      if (!parsed.success) return failure();
      out[key as string] = parsed.data;
    }
    return { success: true, data: out as ShapeOutput<S> };
  };
  const schema: ObjectSchema<S> = {
    shape,
    safeParse: parseObject,
    parse(input) {
      const parsed = parseObject(input);
      if (!parsed.success) throw parsed.error;
      return parsed.data;
    },
    omit(mask) {
      const next: Shape = { ...shape };
      for (const key of Object.keys(mask)) delete next[key];
      return object(next) as never;
    },
  };
  return schema;
}

export function discriminatedUnion<const K extends string, const O extends readonly ObjectSchema<Shape>[]>(
  key: K,
  options: O,
): UnionSchema<O> {
  const byKind = new Map<string, ObjectSchema<Shape>>();
  for (const option of options) {
    const kind = (option.shape[key] as LiteralSchema<string>).def.values[0];
    byKind.set(kind, option);
  }
  const schema = fromCheck<Infer<O[number]>>((input) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return INVALID;
    const kind = (input as Record<string, unknown>)[key];
    if (typeof kind !== 'string') return INVALID;
    const option = byKind.get(kind);
    if (!option) return INVALID;
    const parsed = option.safeParse(input);
    return parsed.success ? (parsed.data as Infer<O[number]>) : INVALID;
  });
  return Object.assign(schema, { def: { options } });
}
