/**
 * The operation libraries the docs site passes to every plot (ticket
 * 0080). `Plot` registers only the core libraries (builtin-real,
 * builtin-complex) by default; the site adds the extended math library so
 * every example can call `besselj0`, `gamma`, `erf`, …. For a page of
 * your own it is one line:
 *
 *   Plot.create(el, { libraries: [createExtendedLibrary()] });
 */
import { type PlotCreateOptions } from '@versiera/plot';
import { createDefaultLibraries } from '@versiera/plot/internals';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { createTexTypesetter } from '@versiera/tex';

type Libraries = NonNullable<PlotCreateOptions['libraries']>;

/** What the site passes as `PlotCreateOptions.libraries`. */
export function docsLibraries(): Libraries {
  return [createExtendedLibrary()];
}

/**
 * Every library a docs cell can call, in registration order: `Plot`'s
 * defaults, then `docsLibraries()`. The function reference lists these.
 */
export function allDocsLibraries(): Libraries {
  return [...createDefaultLibraries(), ...docsLibraries()];
}

let texTypesetter: NonNullable<PlotCreateOptions['tex']> | undefined;

/**
 * The TeX typesetter every docs plot shares (ADR D35 X2, ticket 0472), so
 * `tex(s, p)` draws in every example. `@versiera/tex` loads KaTeX on the
 * first formula, so a page without one loads no TeX engine. One for the
 * site: its cache serves every plot.
 */
export function docsTexTypesetter(): NonNullable<PlotCreateOptions['tex']> {
  return (texTypesetter ??= createTexTypesetter());
}
