/**
 * `@versiera/tex` — an opt-in TeX typesetter (D35 X2, ticket 0471).
 *
 * `createTexTypesetter()` returns a small object whose `typeset(src)`
 * turns TeX into glyph outlines: per glyph or rule, line segments and a
 * bounding box in em units (y up, baseline-left at the origin), plus the
 * formula's `width`, `ascent` and `descent`. The plot's outline renderer
 * draws them (ticket 0472); `Plot.create(el, { tex: createTexTypesetter() })`.
 *
 * It typesets with KaTeX (D35 amendment A1, ticket 0622): a walker lays
 * out KaTeX's internal tree with no DOM, and the glyph outlines come from
 * KaTeX's own fonts, generated at build time as one module per font.
 *
 * Importing this module loads no KaTeX and no glyph data: the typesetter
 * `import()`s them on the first `typeset` or `svg` call, KaTeX and the
 * walker as one chunk and each font the first time a formula uses it
 * (`npm run size` checks they stay lazy). Results are cached by source and
 * options, so a formula typesets once.
 *
 * A TeX error is a value, `{ error: message }`, never a throw (D28). A
 * formula that typesets but is not drawn as written (its colors: an
 * outline has one, ticket 0731) lists why in the outline's `warnings`.
 */
import type { Outline } from './outline.js';

export type { Outline, OutlinePart, OutlineWarning } from './outline.js';

/** A formula that did not typeset: KaTeX's message, or the construct the canvas does not draw. */
export interface TexError {
  error: string;
}

export type TypesetResult = Outline | TexError;

export interface TypesetOptions {
  /** Display style (`\displaystyle`, large operators). Default `true`. */
  display?: boolean;
}

export interface TexTypesetterOptions {
  /** Chords per Bézier curve when flattening glyphs. Default 6. */
  curveSteps?: number;
  /** Results kept, least recently used dropped first. Default 256. */
  cacheSize?: number;
}

export interface TexTypesetter {
  /** TeX → glyph outlines in em units, or the TeX error. */
  typeset(src: string, options?: TypesetOptions): Promise<TypesetResult>;
  /**
   * TeX → a standalone `<svg>` of the same outlines (1000 viewBox units
   * per em), for a host that rasterizes instead (D35 X1's alternative).
   */
  svg(src: string, options?: TypesetOptions): Promise<string | TexError>;
}

/** Whether a typeset result is an error. */
export function isTexError(result: unknown): result is TexError {
  return (
    typeof result === 'object' &&
    result !== null &&
    typeof (result as { error?: unknown }).error === 'string'
  );
}

type TypesetModule = typeof import('./typeset.js');

let typesetModule: Promise<TypesetModule> | null = null;

/** KaTeX and the layout walker, loaded once for every typesetter. */
function load(): Promise<TypesetModule> {
  if (!typesetModule) {
    typesetModule = import('./typeset.js');
    // A failed load (offline, say) is not kept: the next call retries.
    typesetModule.catch(() => (typesetModule = null));
  }
  return typesetModule;
}

/** An error's message. */
const message = (e: unknown): string => {
  const m = (e as { message?: unknown } | null)?.message;
  return typeof m === 'string' ? m : String(e);
};

/** A tiny LRU: a `Map` keeps insertion order, so the first key is the oldest. */
function lru<V>(size: number) {
  const map = new Map<string, V>();
  const get = (key: string, make: () => V): V => {
    const hit = map.get(key);
    if (hit !== undefined) {
      map.delete(key);
      map.set(key, hit);
      return hit;
    }
    const value = make();
    map.set(key, value);
    if (map.size > size) map.delete(map.keys().next().value as string);
    return value;
  };
  return Object.assign(get, { delete: (key: string) => map.delete(key) });
}

export function createTexTypesetter(options: TexTypesetterOptions = {}): TexTypesetter {
  const curveSteps = Math.max(1, Math.floor(options.curveSteps ?? 6));
  const cacheSize = Math.max(0, Math.floor(options.cacheSize ?? 256));
  const outlines = lru<Promise<TypesetResult>>(cacheSize);
  const svgs = lru<Promise<string | TexError>>(cacheSize);
  const keyOf = (src: string, o?: TypesetOptions) => `${o?.display === false ? 'i' : 'd'}:${src}`;
  /** `f` on the loaded module; its throw is the result, a failed load is not cached. */
  const run = async <T>(
    cache: { delete(key: string): boolean },
    key: string,
    f: (m: TypesetModule) => Promise<T>
  ): Promise<T | TexError> => {
    let m: TypesetModule;
    try {
      m = await load();
    } catch (e) {
      cache.delete(key);
      return { error: `versiera/tex could not load KaTeX: ${message(e)}` };
    }
    try {
      return await f(m);
    } catch (e) {
      if (e instanceof m.LoadError) cache.delete(key);
      return { error: message(e) };
    }
  };
  return {
    typeset(src, o) {
      const display = o?.display !== false;
      const key = keyOf(src, o);
      return outlines(key, () =>
        run(outlines, key, m => m.texToOutline(String(src), display, curveSteps))
      );
    },
    svg(src, o) {
      const display = o?.display !== false;
      const key = keyOf(src, o);
      return svgs(key, () => run(svgs, key, m => m.texToSvg(String(src), display, curveSteps)));
    },
  };
}
