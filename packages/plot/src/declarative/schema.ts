/**
 * Minimal zod-style schema validator + normalizer.
 *
 * Goals:
 *   - Parse arbitrary user input into a strictly-typed, normalized shape.
 *   - Produce path-aware error messages.
 *   - Allow shorthand → normalized transforms (e.g. string → {value: string}).
 *   - TypeScript inference: `Infer<typeof S>` recovers the parsed output type.
 *
 * Non-goals:
 *   - Full zod parity. We pick up only what the plot spec needs.
 *   - Asynchronous parsing, refinements with custom messages, brand types.
 *
 * Usage:
 *   const Person = object({
 *     name: string(),
 *     age: withDefault(number(), 0),
 *   });
 *   type Person = Infer<typeof Person>;       // { name: string; age: number }
 *   const p = Person.parse({ name: 'Ada' }); // { name: 'Ada', age: 0 }
 */

import type { LimitId } from '@versiera/core/analysis';
import { editDistance } from '@versiera/core';

export type Path = readonly (string | number)[];

/**
 * A schema violation at `path`. `message` leads with the location
 * (`at cells.0.value: …`) so a thrown error says where on its own.
 * `detail` is the bare problem. Use it wherever `path` is carried
 * separately, as in a diagnostic, so the location is not repeated
 * (ticket 0266).
 */
export class SchemaError extends Error {
  /** What is wrong, without the `at <path>:` prefix. */
  readonly detail: string;

  constructor(
    public path: Path,
    msg: string,
    /** The limit this is (D55 §2, ticket 2272), when it is not a mistake. */
    public limit?: LimitId
  ) {
    super(path.length === 0 ? msg : `at ${path.join('.')}: ${msg}`);
    this.name = 'SchemaError';
    this.detail = msg;
  }
}

export interface Schema<T> {
  /**
   * Parse `input` against this schema, returning the normalized value.
   * Throws SchemaError on invalid input.
   */
  parse(input: unknown, path?: Path): T;
}

/** Recover the parsed output type of a Schema. */
export type Infer<S> = S extends Schema<infer T> ? T : never;

// ---- primitives ----

export const string = (): Schema<string> => ({
  parse(input, path = []) {
    if (typeof input !== 'string') {
      throw new SchemaError(path, `expected string, got ${typeName(input)}`);
    }
    return input;
  },
});

export const number = (): Schema<number> => ({
  parse(input, path = []) {
    if (typeof input !== 'number' || !Number.isFinite(input)) {
      throw new SchemaError(path, `expected finite number, got ${typeName(input)}`);
    }
    return input;
  },
});

export const boolean = (): Schema<boolean> => ({
  parse(input, path = []) {
    if (typeof input !== 'boolean') {
      throw new SchemaError(path, `expected boolean, got ${typeName(input)}`);
    }
    return input;
  },
});

export const literal = <T extends string | number | boolean>(value: T): Schema<T> => ({
  parse(input, path = []) {
    if (input !== value) {
      throw new SchemaError(
        path,
        `expected ${JSON.stringify(value)}, got ${JSON.stringify(input)}`
      );
    }
    return value;
  },
});

/** Pass-through escape hatch — useful inside record() for opaque user payloads. */
export const unknown = (): Schema<unknown> => ({
  parse: input => input,
});

// ---- composites ----

export const array = <T>(item: Schema<T>): Schema<T[]> => ({
  parse(input, path = []) {
    if (!Array.isArray(input)) {
      throw new SchemaError(path, `expected array, got ${typeName(input)}`);
    }
    return input.map((el, i) => item.parse(el, [...path, i]));
  },
});

export const tuple = <T extends Schema<unknown>[]>(
  ...items: T
): Schema<{ [K in keyof T]: Infer<T[K]> }> => ({
  parse(input, path = []) {
    if (!Array.isArray(input)) {
      throw new SchemaError(path, `expected tuple, got ${typeName(input)}`);
    }
    if (input.length !== items.length) {
      throw new SchemaError(path, `expected tuple of length ${items.length}, got ${input.length}`);
    }
    return items.map((s, i) => s.parse(input[i], [...path, i])) as never;
  },
});

export const record = <V>(value: Schema<V>): Schema<Record<string, V>> => ({
  parse(input, path = []) {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new SchemaError(path, `expected object, got ${typeName(input)}`);
    }
    const out: Record<string, V> = {};
    for (const k of Object.keys(input)) {
      out[k] = value.parse((input as Record<string, unknown>)[k], [...path, k]);
    }
    return out;
  },
});

type ObjectShape = Record<string, Schema<unknown>>;
type ObjectOutput<S extends ObjectShape> = { [K in keyof S]: Infer<S[K]> };

export interface ObjectSchemaOptions {
  /** If true, reject input objects with keys not declared in the shape. */
  strict?: boolean;
}

export const object = <S extends ObjectShape>(
  shape: S,
  options: ObjectSchemaOptions = {}
): Schema<ObjectOutput<S>> => ({
  parse(input, path = []) {
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      throw new SchemaError(path, `expected object, got ${typeName(input)}`);
    }
    const inObj = input as Record<string, unknown>;
    const out = {} as ObjectOutput<S>;
    for (const k of Object.keys(shape) as (keyof S)[]) {
      (out as Record<string, unknown>)[k as string] = shape[k].parse(inObj[k as string], [
        ...path,
        k as string,
      ]);
    }
    if (options.strict) {
      for (const k of Object.keys(inObj)) {
        if (!(k in shape)) {
          throw new SchemaError([...path, k], `unknown key`);
        }
      }
    }
    return out;
  },
});

// ---- modifiers ----

export const optional = <T>(schema: Schema<T>): Schema<T | undefined> => ({
  parse(input, path = []) {
    if (input === undefined) return undefined;
    return schema.parse(input, path);
  },
});

export const withDefault = <T>(schema: Schema<T>, defaultValue: T): Schema<T> => ({
  parse(input, path = []) {
    if (input === undefined) return defaultValue;
    return schema.parse(input, path);
  },
});

/**
 * Try each schema in order; return the first that parses successfully.
 * Errors from all branches are reported when none match.
 */
export const union = <T extends Schema<unknown>[]>(...schemas: T): Schema<Infer<T[number]>> => ({
  parse(input, path = []) {
    const errors: string[] = [];
    for (const s of schemas) {
      try {
        return s.parse(input, path) as Infer<T[number]>;
      } catch (e) {
        errors.push(e instanceof SchemaError ? e.message : String(e));
      }
    }
    throw new SchemaError(path, `no matching variant. Tried:\n    ${errors.join('\n    ')}`);
  },
});

/**
 * Run `schema.parse` first, then post-process its output. Useful for
 * shorthand → normalized transforms — e.g. accept `string | { value: string }`
 * and always emit `{ value: string }`.
 */
export const transform = <In, Out>(
  schema: Schema<In>,
  fn: (value: In, path: Path) => Out
): Schema<Out> => ({
  parse(input, path = []) {
    return fn(schema.parse(input, path), path);
  },
});

/**
 * Defer schema construction until parse time. The thunk is called once
 * per parse to compute the actual schema, which is then used to parse
 * the input. Useful for registry-driven schemas — the registry's
 * contents at parse time determine what parses, not the contents at
 * module-load time.
 */
export const lazy = <T>(fn: () => Schema<T>): Schema<T> => ({
  parse(input, path = []) {
    return fn().parse(input, path);
  },
});

// ---- helpers ----

/**
 * A " (did you mean `x`?)" suffix naming the candidate closest to
 * `name`, or "" when none is close. Close means an edit distance (with
 * adjacent swaps) of at most a third of the name's length, and at
 * least 1, so `lineWdith` finds `lineWidth` and `foo` finds nothing.
 */
export function didYouMean(name: string, candidates: Iterable<string>): string {
  const limit = Math.max(1, Math.floor(name.length / 3));
  let best: string | undefined;
  let bestDistance = Infinity;
  for (const c of candidates) {
    const d = editDistance(name.toLowerCase(), c.toLowerCase());
    if (d <= limit && d < bestDistance) {
      best = c;
      bestDistance = d;
    }
  }
  return best === undefined ? '' : ` (did you mean \`${best}\`?)`;
}

function typeName(v: unknown): string {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  return typeof v;
}
