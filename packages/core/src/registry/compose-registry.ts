/**
 * The default library composition, shared by both front doors
 * (ticket 0125): `createMath` (`api/core.ts`) and `Plot.create`
 * build their operation registries here, so the two cannot drift apart.
 *
 * SECURITY: imported by the capability-free core behind
 * `@versiera/core/safe`. Import nothing that reaches
 * `evaluator/kernels.ts`.
 */

import { OperationRegistry, createCoreLibraries, type MultiTargetLibrary } from '@versiera/mathlib';
import {
  CONDITIONAL_NAME,
  DERIVATIVE_NAMES,
  DRAWING_NAMES,
  FLOW_NAME,
  FORMAT_NAME,
  ITERATE_NAMES,
} from './drawing-names.js';
import { COLOR_FUNCTION_NAMES, FIT_FUNCTION_NAMES } from './color-names.js';

/**
 * A registry holding {@link createCoreLibraries} followed by
 * `libraries`, in order. A library that repeats a registered
 * `(name, argTypes)` without `override: true` throws (ADR D12), and so
 * does one that names an operation or constant after a drawing
 * constructor (`text`, `circle`, …), after `flow` (D52 §7, §8), after
 * `if` (D45 B1) or after
 * a color function (`rgb`, `colormap`, …; D40 C1): they share
 * a namespace (D34 §1).
 */
export function composeRegistry(libraries: readonly MultiTargetLibrary[] = []): OperationRegistry {
  const registry = new OperationRegistry();
  for (const lib of createCoreLibraries()) registry.registerLibrary(lib);
  for (const lib of libraries) {
    registry.registerLibrary(lib);
    const taken = DRAWING_NAMES.find(n => registry.hasOperation(n) || registry.getConstant(n));
    if (registry.hasOperation(FLOW_NAME) || registry.getConstant(FLOW_NAME)) {
      // `flow(F, p, t)` (D52 §8) is a language function, in the drawings' namespace.
      throw new Error(
        `"${FLOW_NAME}" is the language function flow(F, p, t), registered by library ` +
          `"${lib.name}"; a library can't define it`
      );
    }
    const repeat = ITERATE_NAMES.find(n => registry.hasOperation(n) || registry.getConstant(n));
    if (repeat) {
      // `iterate`, `orbit` and `fold` (ticket 2160) are language functions too.
      throw new Error(
        `"${repeat}" is a language function that repeats a step, registered by library ` +
          `"${lib.name}"; a library can't define it`
      );
    }
    const derivative = DERIVATIVE_NAMES.find(
      n => registry.hasOperation(n) || registry.getConstant(n)
    );
    if (derivative) {
      throw new Error(
        `"${derivative}" is the language function ${derivative}(f), registered by library ` +
          `"${lib.name}"; a library can't define it`
      );
    }
    if (registry.hasOperation(CONDITIONAL_NAME) || registry.getConstant(CONDITIONAL_NAME)) {
      // `if(c, a, b)` (D45 B1) is a language function, in the same namespace.
      throw new Error(
        `"${CONDITIONAL_NAME}" is the language function if(c, a, b), registered by library ` +
          `"${lib.name}"; a library can't define it`
      );
    }
    if (registry.hasOperation(FORMAT_NAME) || registry.getConstant(FORMAT_NAME)) {
      // `format(v, spec)` (ticket 2862) is a language function too.
      throw new Error(
        `"${FORMAT_NAME}" is the language function format(v, spec), registered by library ` +
          `"${lib.name}"; a library can't define it`
      );
    }
    if (taken) {
      throw new Error(
        `"${taken}" is a drawing constructor, registered by library "${lib.name}"; ` +
          "a library can't define a name a drawing uses"
      );
    }
    // The color functions (D40 C1) are language functions in the same namespace.
    const color = COLOR_FUNCTION_NAMES.find(
      n => registry.hasOperation(n) || registry.getConstant(n)
    );
    if (color) {
      throw new Error(
        `"${color}" is a color function, registered by library "${lib.name}"; ` +
          "a library can't define a name a color function uses"
      );
    }
    // So are the fitted calls (D40 C11, ticket 1982).
    const fit = FIT_FUNCTION_NAMES.find(n => registry.hasOperation(n) || registry.getConstant(n));
    if (fit) {
      throw new Error(
        `"${fit}" is the fitted call ${fit}(v), registered by library "${lib.name}"; ` +
          "a library can't define it"
      );
    }
  }
  return registry;
}
