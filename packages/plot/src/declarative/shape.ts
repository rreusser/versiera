/**
 * What makes a JSON value a definition at all, for a place that takes one
 * from outside: the site's API that saves plots, and the editor that opens
 * one from a link (tickets 2629, 2883).
 */
import { parsePlotSpecParts } from './spec.js';

/** The largest definition the site takes, in bytes of its JSON. */
export const MAX_DEFINITION_BYTES = 256 * 1024;

/**
 * The deepest nesting of lists and objects accepted. A definition needs
 * about six (`cells`, a cell, its `display`, a list there); what reads one
 * recurses, on a server and in every reader's browser.
 */
export const MAX_DEFINITION_DEPTH = 32;

/** Whether lists and objects in `value` nest at most that deep, a level at a time. */
function withinDepth(value: unknown): boolean {
  let level = [value];
  for (let depth = 0; depth <= MAX_DEFINITION_DEPTH; depth++) {
    level = level.flatMap(v => (typeof v === 'object' && v !== null ? [v] : []));
    if (level.length === 0) return true;
    level = level.flatMap(v => Object.values(v as object));
  }
  return false;
}

/**
 * Why `value` is not a definition, or null when it is one: its whole shape
 * is wrong. It is not an object, has an unknown top-level key, a `version`
 * this library cannot read, `cells` that is not a list, or is nested too
 * deep. Anything inside a cell, or a bad display property, is the reader's
 * to see as a diagnostic: a plot with a mistake is still a plot.
 */
export function definitionShapeError(value: unknown): string | null {
  if (!withinDepth(value))
    return `the definition is nested more than ${MAX_DEFINITION_DEPTH} levels deep`;
  const p = parsePlotSpecParts(value).problems.find(p => p.path.length <= 1);
  if (p === undefined) return null;
  return p.path.length === 0 ? p.message : `\`${p.path[0]}\`: ${p.message}`;
}
