/**
 * Load the contour code for `cpu-contour` stages (ticket 0517), once. A
 * consumer awaits it before it runs a contour stage: the plot loads it
 * with its implicit-curve renderer; headless code awaits it once. A
 * failed load stays failed, as a module import does.
 *
 * Apart from `contour-stage.ts` (ticket 0852): this is the one `import()` of
 * the evaluator, and the worker, which imports the contour code
 * statically, never imports this module, so a bundler makes the worker
 * one chunk, as an `iife` worker must be.
 */
import { provideContour } from './contour-stage.js';

let loading: Promise<void> | undefined;

export function loadContour(): Promise<void> {
  return (loading ??= import('./contour.js').then(provideContour));
}
