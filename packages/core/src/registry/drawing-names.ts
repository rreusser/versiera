/**
 * The drawing constructors' names (D34 §1, ticket 0465). The
 * constructors themselves are in `analysis/drawings.ts`; their names
 * share one namespace with the registry's operations and constants, so
 * `composeRegistry` refuses a library that defines one. Kept here
 * because `registry/` is below the analysis.
 */
export const DRAWING_NAMES = ['text', 'line', 'circle', 'polygon', 'segment', 'tex'] as const;

export type DrawingName = (typeof DRAWING_NAMES)[number];

/**
 * `flow(F, p, t)` (D52 §8, ticket 1070): a function of the language, not
 * a registry operation, in the same namespace as the drawings (`analysis/flow.ts`).
 */
export const FLOW_NAME = 'flow';

/**
 * `iterate(f, x, n)`, `orbit(f, x, n)` and `fold(f, x, L)` (ticket 2160):
 * functions of the language that repeat a step, in the same namespace as
 * the drawings and `flow`.
 */
export const ITERATE_NAMES = ['iterate', 'orbit', 'fold'] as const;

/**
 * `if(c, a, b)` (D45 B1, ticket 1061): the conditional, a function of the
 * language handled by `elaborate` (`analysis/conditional.ts`), in the same
 * namespace as the drawings and `flow`.
 */
export const CONDITIONAL_NAME = 'if';

/**
 * `diff(f)` and `grad(f)` (ticket 2196): functions of the language that
 * take a function and return one (`analysis/derivative.ts`), in the same
 * namespace as the drawings and `flow`.
 */
export const DERIVATIVE_NAMES = ['diff', 'grad'] as const;

/**
 * `format(v, spec)` (ticket 2862): the function of the language that writes
 * a number as text (`analysis/number-format.ts`), in the same namespace as
 * the drawings and `flow`.
 */
export const FORMAT_NAME = 'format';
