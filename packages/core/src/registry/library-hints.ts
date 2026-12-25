/**
 * Where an unregistered function lives, for `MissingEmitError`'s message
 * (ticket 0080).
 *
 * `Plot` and `createMath` register only the core libraries by default;
 * the extended math library (`@versiera/mathlib-extended`) is passed in through
 * their `libraries` option. Math cannot import the extended library (the extended library depends on
 * math), so the names are listed here. `mathlib-extended`'s tests check
 * that this list equals `createExtendedLibrary()`'s operations, so the two
 * cannot drift.
 */
export const EXTENDED_FUNCTION_NAMES: readonly string[] = [
  'airyai',
  'airyaiprime',
  'airyaiprimezero',
  'airyaizero',
  'airybi',
  'airybiprime',
  'airybiprimezero',
  'airybizero',
  'am',
  'besseli',
  'besselj',
  'besselj0',
  'besselj1',
  'besseljprimezero',
  'besseljzero',
  'bessely',
  'bessely0',
  'bessely1',
  'besselyprimezero',
  'besselyzero',
  'besselk',
  'beta',
  'ci',
  'cn',
  'dawson',
  'digamma',
  'dirichletEta',
  'dn',
  'ellipe',
  'ellipk',
  'erf',
  'erfc',
  'erfi',
  'faddeeva',
  'fresnelc',
  'fresnels',
  'gamma',
  'lambertW',
  'lambertWm1',
  'hankel1',
  'hankel2',
  'legendrep',
  'poles',
  'riemannZeta',
  'si',
  'sn',
  'spence',
  'sphericalbesseli',
  'sphericalbesselj',
  'sphericalbesselk',
  'sphericalbessely',
  'sphericalhankel1',
  'sphericalhankel2',
  'trigamma',
  'zeros',
];

const EXTENDED = new Set(EXTENDED_FUNCTION_NAMES);

/**
 * Functions the language removed, each with what to write instead (D58
 * P4, ticket 2267): the hint a call to one gets. A definition of the name
 * is the definer's own and gets none.
 */
export const REMOVED_FUNCTIONS: Readonly<Record<string, string>> = {
  arrow:
    '`arrow(p, q)` is removed: an arrow is `segment(p, q)` with `"line-head": "end"` in its display',
};

/**
 * How to make `name` available when no registered library has it, or
 * what to write instead of a removed function (`REMOVED_FUNCTIONS`), or
 * `null` when no known library does either.
 */
export function libraryHintFor(name: string): string | null {
  if (Object.hasOwn(REMOVED_FUNCTIONS, name)) return REMOVED_FUNCTIONS[name];
  if (!EXTENDED.has(name)) return null;
  return (
    `\`${name}\` is in the extended math library, versiera/extended, which is not loaded: ` +
    'pass `libraries: [createExtendedLibrary()]` to `Plot.create` or `createMath`.'
  );
}

/**
 * `[1]` → "1 argument", `[1, 2]` → "1 or 2 arguments". With `orMore`
 * (the fewest arguments a variadic signature takes, ticket 0510), that
 * count reads "4 or more arguments".
 */
export function formatArities(arities: readonly number[], orMore?: number): string {
  if (orMore !== undefined) {
    const fixed = arities.filter(a => a < orMore);
    const more = `${orMore} or more arguments`;
    return fixed.length === 0 ? more : `${fixed.join(', ')} or ${more}`;
  }
  if (arities.length === 0) return 'no arguments';
  const list =
    arities.length === 1
      ? `${arities[0]}`
      : `${arities.slice(0, -1).join(', ')} or ${arities[arities.length - 1]}`;
  return `${list} argument${arities.length === 1 && arities[0] === 1 ? '' : 's'}`;
}
