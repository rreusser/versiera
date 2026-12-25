/**
 * A family's members (ticket 1346) as one output: each one's samples
 * after the last's, with the member every sample is of.
 */

import type { SymbolId } from '../analysis/symbols.js';
import type { ContourOutput, CurveOutput } from './outputs.js';
import type { Grid } from './sample-curve.js';

/** Concatenate attribute arrays, by property. */
function joinAttributes(
  parts: readonly (Readonly<Record<string, Float64Array>> | undefined)[],
  lengths: readonly number[]
): Record<string, Float64Array> | undefined {
  const names = [...new Set(parts.flatMap(p => Object.keys(p ?? {})))];
  if (names.length === 0) return undefined;
  const total = lengths.reduce((a, b) => a + b, 0);
  const out: Record<string, Float64Array> = {};
  for (const name of names) {
    const values = new Float64Array(total).fill(NaN);
    let o = 0;
    parts.forEach((p, k) => {
      if (p?.[name]) values.set(p[name], o);
      o += lengths[k];
    });
    out[name] = values;
  }
  return out;
}

function concat(arrays: readonly Float64Array[]): Float64Array {
  const out = new Float64Array(arrays.reduce((n, a) => n + a.length, 0));
  let o = 0;
  for (const a of arrays) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

/** Each part's member index (its position in `parts`) once per sample, in order (ticket 2312). */
function memberIndices(parts: readonly { xs: Float64Array }[]): Uint32Array {
  const out = new Uint32Array(parts.reduce((n, p) => n + p.xs.length, 0));
  let o = 0;
  parts.forEach((p, k) => {
    out.fill(k, o, o + p.xs.length);
    o += p.xs.length;
  });
  return out;
}

/** Each member's line starts a new one, after its own breaks. */
function joinedBreaks(
  parts: readonly { xs: Float64Array; breakBefore?: readonly number[] }[]
): number[] {
  const breaks: number[] = [];
  let o = 0;
  for (const p of parts) {
    if (o > 0 && p.xs.length > 0) breaks.push(o);
    for (const b of p.breakBefore ?? []) if (b > 0) breaks.push(o + b);
    o += p.xs.length;
  }
  return breaks;
}

/**
 * A family's curves as one output (ticket 1346): samples in member order,
 * each member's first sample a break. `xs` then increases within each
 * member, not across them.
 */
export function joinCurves(parts: readonly CurveOutput[]): CurveOutput {
  const [first] = parts;
  if (!first) {
    return {
      cellId: '',
      independent: '' as SymbolId,
      dependent: '' as SymbolId,
      xs: new Float64Array(0),
      ys: new Float64Array(0),
      breakBefore: [],
    };
  }
  const attributes = joinAttributes(
    parts.map(p => p.attributes),
    parts.map(p => p.xs.length)
  );
  const grids = parts.map(p => p.grid).filter((g): g is Grid => g !== undefined);
  const poles = parts.flatMap(p => p.poles ?? []);
  return {
    cellId: first.cellId,
    independent: first.independent,
    dependent: first.dependent,
    xs: concat(parts.map(p => p.xs)),
    ys: concat(parts.map(p => p.ys)),
    breakBefore: joinedBreaks(parts),
    members: memberIndices(parts),
    ...(attributes ? { attributes } : {}),
    ...(grids.length > 0
      ? { grid: { xs: concat(grids.map(g => g.xs)), ys: concat(grids.map(g => g.ys)) } }
      : {}),
    ...(poles.length > 0 ? { poles } : {}),
    ...(first.window ? { window: first.window } : {}),
    ...(first.evals !== undefined ? { evals: parts.reduce((n, p) => n + (p.evals ?? 0), 0) } : {}),
    ...(first.omitEvals !== undefined
      ? { omitEvals: parts.reduce((n, p) => n + (p.omitEvals ?? 0), 0) }
      : {}),
  };
}

/** Each member's polylines start where they did, offset; its first starts one too. */
function contourBreaks(parts: readonly ContourOutput[]): number[] {
  const breaks = new Set<number>();
  let o = 0;
  parts.forEach((p, k) => {
    if (k > 0 && p.xs.length > 0) breaks.add(o);
    for (const b of p.breakBefore) breaks.add(o + b);
    o += p.xs.length;
  });
  return [...breaks].sort((a, b) => a - b);
}

/** A family's contours as one output (ticket 1346), each member's polylines after the last's. */
export function joinContours(parts: readonly ContourOutput[]): ContourOutput {
  const [first, ...rest] = parts;
  if (!first) throw new Error('joinContours: no members');
  if (rest.length === 0) return { ...first, members: memberIndices(parts) };
  const attributes = joinAttributes(
    parts.map(p => p.attributes),
    parts.map(p => p.xs.length)
  );
  const sum = (f: (p: ContourOutput) => number) => parts.reduce((n, p) => n + f(p), 0);
  return {
    ...first,
    xs: concat(parts.map(p => p.xs)),
    ys: concat(parts.map(p => p.ys)),
    breakBefore: contourBreaks(parts),
    members: memberIndices(parts),
    ...(attributes ? { attributes } : {}),
    evals: sum(p => p.evals),
    rejected: sum(p => p.rejected),
    refinedCells: sum(p => p.refinedCells),
    refineEvals: sum(p => p.refineEvals),
    refineClipped: parts.some(p => p.refineClipped),
    microCells: sum(p => p.microCells),
    microEvals: sum(p => p.microEvals),
    intervalEvals: sum(p => p.intervalEvals),
    dense: parts.every(p => p.dense),
    touches: sum(p => p.touches),
    ...(first.omitEvals !== undefined ? { omitEvals: sum(p => p.omitEvals ?? 0) } : {}),
  };
}

/** The output of a family with no members: nothing contoured, over the view. */
export function noContours(
  cellId: string,
  axes: readonly [SymbolId, SymbolId],
  x: readonly [number, number],
  y: readonly [number, number]
): ContourOutput {
  return {
    cellId,
    axes,
    xs: new Float64Array(0),
    ys: new Float64Array(0),
    breakBefore: [],
    members: new Uint32Array(0),
    window: { x, y },
    cells: [0, 0],
    evals: 0,
    rejected: 0,
    refinedCells: 0,
    refineEvals: 0,
    refineClipped: false,
    microCells: 0,
    microEvals: 0,
    intervalEvals: 0,
    dense: false,
    touches: 0,
  };
}
