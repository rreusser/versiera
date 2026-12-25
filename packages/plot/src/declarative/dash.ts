/**
 * Line dashes (ticket 0671): the `dash` display property's values, and
 * the pattern the renderers draw.
 *
 * A value is a keyword or a list of lengths in CSS pixels:
 *   - `"solid"` (the default), `"dashed"`, `"dotted"`: patterns scaled by
 *     the drawing's `lineWidth`, so a thick line's dots stay round dots;
 *   - `[on, off, …]`: one to eight non-negative lengths with a positive
 *     sum, alternating dash and gap, as SVG's `stroke-dasharray`. An odd
 *     list is repeated to make it even (`[4]` is `[4, 4]`).
 *
 * Each length is what shows: a dash's round ends lie inside its length,
 * so `[6, 4]` draws 6-pixel dashes and 4-pixel gaps at any width, and a
 * dash no longer than the width is a round dot of that diameter. Lengths
 * are CSS pixels, constant under zoom, as `lineWidth` is (D34 §5).
 *
 * Pure: no GPU, no DOM. `render/webgpu/dash.ts` holds the shader side and
 * turns the lengths into the uniforms it reads (`dashUniforms`).
 */

export const DASH_KEYWORDS = ['solid', 'dashed', 'dotted'] as const;
export type DashKeyword = (typeof DASH_KEYWORDS)[number];

/** The most lengths a list may have (the shader holds 8 dashes: an odd list doubles). */
export const MAX_DASH_LENGTHS = 8;

/** Why `value` is not a dash, or null when it is one. */
export function dashProblem(value: unknown): string | null {
  if (typeof value === 'string') {
    return (DASH_KEYWORDS as readonly string[]).includes(value)
      ? null
      : `expected one of ${DASH_KEYWORDS.map(k => JSON.stringify(k)).join(', ')} or a list of lengths in CSS pixels, such as [6, 4], got ${JSON.stringify(value)}`;
  }
  if (!Array.isArray(value)) {
    return `expected "solid", "dashed", "dotted" or a list of lengths in CSS pixels, such as [6, 4], got ${describeValue(value)}`;
  }
  if (value.length === 0 || value.length > MAX_DASH_LENGTHS) {
    return `expected one to ${MAX_DASH_LENGTHS} lengths, such as [6, 4], got ${value.length}`;
  }
  if (!value.every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0)) {
    return `expected lengths of at least 0 in CSS pixels, such as [6, 4], got ${JSON.stringify(value)}`;
  }
  if (!(value as number[]).some(v => v > 0)) {
    return `expected at least one length above 0, got ${JSON.stringify(value)}`;
  }
  return null;
}

function describeValue(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'object') return 'an object';
  return String(value);
}

/**
 * The visible lengths, alternating dash and gap, in CSS pixels, of a
 * dash value drawn `lineWidth` wide: empty for solid (and for anything
 * that is not a dash, which the schema has already reported).
 */
export function dashLengths(value: unknown, lineWidth: number): number[] {
  if (dashProblem(value) !== null || value === 'solid') return [];
  // Keywords scale with the width, at least 1 px, so a hairline's dots
  // do not crowd into a solid line.
  const w = Math.max(1, Number.isFinite(lineWidth) ? lineWidth : 1);
  if (value === 'dashed') return [4 * w, 3 * w];
  if (value === 'dotted') return [w, 2 * w];
  const list = value as number[];
  return list.length % 2 === 1 ? [...list, ...list] : [...list];
}
