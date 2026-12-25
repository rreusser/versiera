/**
 * The grid's fixed step, folded (ticket 1386). `style`'s `grid-step-x`
 * and `grid-step-y` may be an expression of constants such as `"pi/2"`, folded when
 * the style is set, as a `view` range is (D16, ticket 0313). That is
 * math, so it is done here with the plot's compiler, not in `theme.ts`,
 * whose check has no registry.
 */

import type { StyleOverrides, StyleProblem } from './theme.js';
import { errorLimit } from './view-definition.js';

/**
 * Fold every grid step of checked style overrides. `evaluate` folds one expression to a finite
 * number or throws an `Error` whose message says why (the view's
 * evaluator), and a limit's `NotSupportedError` keeps its code on the
 * problem (ticket 2078). A step that fails, or folds to a number that is not above
 * 0, is a problem at its path under `style` and is left out, so that
 * axis keeps the step below it in the cascade (the automatic ladder by
 * default). The input is not changed.
 */
export function foldGridSteps(
  style: StyleOverrides,
  evaluate: (source: string) => number
): { style: StyleOverrides; problems: StyleProblem[] } {
  const out = structuredClone(style);
  const problems: StyleProblem[] = [];
  const fold = (layer: StyleOverrides, prefix: string[]): void => {
    for (const key of ['grid-step-x', 'grid-step-y'] as const) {
      const raw = layer[key];
      if (typeof raw !== 'string') continue;
      const path = [...prefix, key];
      let value: number;
      try {
        value = evaluate(raw);
      } catch (e) {
        problems.push({ path, message: (e as Error).message, ...errorLimit(e) });
        delete layer[key];
        continue;
      }
      if (value > 0) layer[key] = value;
      else {
        problems.push({ path, message: `expected a step above 0, got ${raw} = ${value}` });
        delete layer[key];
      }
    }
  };
  fold(out, []);
  return { style: out, problems };
}
