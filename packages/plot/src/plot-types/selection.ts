/**
 * Drawing a collection's members apart by a value they read one by one
 * (D59 P3, tickets 2314, 2430; ticket 2437). `selected` and `draggable`
 * are hidden sliders, one per cell: a single drawing reads its own
 * whole. A collection's members read them one by one, so the plot asks
 * the evaluator for the cell's display with the slider on and off and
 * hands the layer what differs (`MemberState`): each number property's
 * two values, each color's two colors, and, when a value per sample
 * reads it, the slider values that turn it on, at which the layer asks
 * the evaluator for its samples' values (`Evaluator.attributesAt`,
 * `sampleColors`). The layer writes the elements the value is true on
 * apart (`Split`), in the per-element attributes it already uploads: no
 * shader or pipeline is built.
 */

import type { Rgba } from '@versiera/core/color';
import type { SymbolId } from '@versiera/core/analysis';
import type { ViewRanges } from '@versiera/core/evaluator';
import type { CellStage } from '../declarative/layer.js';
import { MARK_FAINT, MARK_STRONG, type Marks, type SelectionHalo } from '../render/webgpu/mark.js';
import { curveColors } from './fit-samples.js';

/** The line properties a curve layer draws per member. */
export const LINE_MEMBER_PROPERTIES: readonly string[] = [
  'line-width',
  'line-opacity',
  'line-dash-scale',
  'line-halo-width',
];

/** The point properties a points layer draws per point. */
export const POINT_MEMBER_PROPERTIES: readonly string[] = [
  'point-size',
  'point-line-width',
  'point-opacity',
  'point-halo-width',
];

/** The point colors a points layer draws per point. */
export const POINT_MEMBER_COLORS: readonly string[] = ['point-color', 'point-line-color'];

/**
 * What a hidden value (`selected`, `draggable`) changes on the elements
 * that read it as true: the cell's display read with it off and on.
 */
export interface MemberState {
  /** By number property: `[off, on]`. */
  values: Readonly<Record<string, readonly [number, number]>>;
  /** By color property that is one color for the drawing: `[off, on]`, null where undefined. */
  colors?: Readonly<Record<string, readonly [Rgba | null, Rgba | null]>>;
  /**
   * The slider values that turn it on, when a value computed per sample
   * reads it (a width along a curve, a color per point): what
   * `Evaluator.attributesAt` and `sampleColors` take.
   */
  at?: ReadonlyMap<SymbolId, number>;
}

/**
 * What `Layer.highlight` takes: the halo of the selected member, drawn in
 * place of any halo of its own and not faded with it.
 */
export interface SelectionMark extends SelectionHalo {
  /** The member selected, `'all'` for the whole drawing, or null when nothing of it is. */
  member: number | 'all' | null;
  /**
   * Whether the other members of the drawing take the halo faintly
   * (`REST_GLOW`): a member of the cell was picked, and the cell is what
   * is selected.
   */
  rest?: boolean;
}

/** Whether two marks draw the same. */
export function sameMark(a: SelectionMark | null, b: SelectionMark | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.member === b.member &&
    !a.rest === !b.rest &&
    a.width === b.width &&
    a.color.every((v, k) => v === b.color[k])
  );
}

/** The elements of the mark's member (`members[i]`; without members, all are its). */
export function marksOf(
  mark: SelectionMark | null,
  members: ArrayLike<number> | undefined,
  count: number
): Marks {
  if (!mark || mark.member === null) return null;
  if (mark.member === 'all' || !members) return 'all';
  const { member } = mark;
  const other = mark.rest ? MARK_FAINT : 0;
  const marks = Uint8Array.from({ length: count }, (_, i) =>
    members[i] === member ? MARK_STRONG : other
  );
  if (!marks.includes(MARK_STRONG) && !marks.includes(MARK_FAINT)) return null;
  return marks.includes(0) || marks.includes(MARK_FAINT) ? marks : 'all';
}

/** What `Layer.selectMembers` takes: the selected member and what `selected` changes. */
export interface MemberSelection extends MemberState {
  /** The member selected, or null when none of this cell's is. */
  member: number | null;
}

/** Whether drawing the selected member runs its stage again (`splitOf`): a value per sample reads `selected`. */
export function readsSelected(selection: MemberSelection | null): boolean {
  return selection?.member != null && selection.at !== undefined;
}

/** The elements a hidden value is true on, and what it changes there. */
export interface Split {
  on: (i: number) => boolean;
  state: MemberState;
  /** The output's attributes with the value on (`Evaluator.attributesAt`), when `state.at`. */
  attributes?: Readonly<Record<string, Float64Array>>;
}

/**
 * The split of a state over an output's elements: true on those `on`
 * says. With `state.at` the output's attributes are read again with it
 * on, by the stage that computed them.
 */
export function splitOf(
  state: MemberState,
  on: (i: number) => boolean,
  source: CellStage | null,
  output: Parameters<CellStage['evaluator']['attributesAt']>[1] | null,
  view?: ViewRanges
): Split {
  const attributes =
    state.at && source && output
      ? source.evaluator.attributesAt(source.stage.id, output, state.at, view)
      : undefined;
  return { on, state, ...(attributes ? { attributes } : {}) };
}

/**
 * The split of a selection: the elements of the selected member
 * (`members[i]`, or 0 without members). Null when none is selected.
 */
export function selectionSplit(
  selection: MemberSelection | null,
  members: ArrayLike<number> | undefined,
  source: CellStage | null,
  output: Parameters<CellStage['evaluator']['attributesAt']>[1] | null,
  view?: ViewRanges
): Split | null {
  if (!selection || selection.member === null) return null;
  const member = selection.member;
  return splitOf(selection, i => (members ? members[i] : 0) === member, source, output, view);
}

/**
 * `attributes` with each property `takes` lists written apart where a
 * split's value is true: a number property's on value there and its off
 * value elsewhere, or a value per sample read again with the value on.
 * Splits apply in order, a later one over an earlier one on its own
 * elements. The given arrays are never written.
 */
export function splitAttributes(
  attributes: Readonly<Record<string, Float64Array>> | undefined,
  count: number,
  splits: readonly (Split | null)[],
  takes: readonly string[]
): Readonly<Record<string, Float64Array>> | undefined {
  let out: Record<string, Float64Array> | undefined;
  for (const split of splits) {
    if (!split) continue;
    for (const property of takes) {
      const pair = split.state.values[property];
      const onSamples = split.attributes?.[property];
      const own = (out ?? attributes)?.[property];
      if (own) {
        if (!onSamples && !pair) continue;
        const values = Float64Array.from(own);
        for (let i = 0; i < count; i++) {
          if (split.on(i)) values[i] = onSamples ? onSamples[i] : pair![1];
        }
        (out ??= { ...attributes })[property] = values;
      } else if (pair) {
        const [off, on] = pair;
        if (Object.is(off, on)) continue;
        const values = new Float64Array(count);
        for (let i = 0; i < count; i++) values[i] = split.on(i) ? on : off;
        (out ??= { ...attributes })[property] = values;
      }
    }
  }
  return out ?? attributes;
}

/**
 * The colors of `property` per element (RGBA in a row) with each split
 * written apart: `colors` (the color per element, from `curveColors`,
 * or undefined when it is one color, `inherited`), with a color that is
 * one color for the drawing taking its on color where the split's value
 * is true, and a color per element its colors read again with the value
 * on. Undefined when nothing varies.
 */
export function splitColors(
  colors: Float32Array | undefined,
  property: string,
  inherited: readonly [number, number, number, number],
  count: number,
  splits: readonly (Split | null)[],
  source: CellStage | null,
  cellId: string
): Float32Array | undefined {
  let out = colors;
  for (const split of splits) {
    if (!split) continue;
    const pair = split.state.colors?.[property];
    let on: Float32Array | Rgba | undefined;
    if (pair) {
      on = pair[1] ?? inherited;
      if (!out) {
        const off = pair[0] ?? inherited;
        out = new Float32Array(4 * count);
        for (let i = 0; i < count; i++) out.set(off, 4 * i);
      }
    } else if (out && split.state.at && source) {
      const at = source.evaluator.sampleColors(
        cellId,
        property,
        split.attributes,
        count,
        split.state.at
      );
      on = at && fillUndefined(at, inherited);
    }
    if (!on || !out) continue;
    if (out === colors) out = Float32Array.from(out);
    for (let i = 0; i < count; i++) {
      if (!split.on(i)) continue;
      for (let c = 0; c < 4; c++) out[4 * i + c] = on.length === 4 ? on[c] : on[4 * i + c];
    }
  }
  return out;
}

/** `curveColors`'s replacement of an undefined color (alpha −1) by `inherited`. */
function fillUndefined(colors: Float32Array, inherited: readonly number[]): Float32Array {
  for (let o = 0; o < colors.length; o += 4) {
    if (colors[o + 3] < 0) for (let c = 0; c < 4; c++) colors[o + c] = inherited[c];
  }
  return colors;
}

/** A cell's colors per element (`curveColors`) with the splits written apart (`splitColors`). */
export function memberColors(
  source: CellStage | null,
  cellId: string,
  property: string,
  attributes: Readonly<Record<string, Float64Array>> | undefined,
  count: number,
  inherited: readonly [number, number, number, number],
  splits: readonly (Split | null)[]
): Float32Array | undefined {
  const own = source
    ? curveColors(source, cellId, property, attributes, count, inherited)
    : undefined;
  return splitColors(own, property, inherited, count, splits, source, cellId);
}

/** Whether two member states draw the same. */
export function sameState(a: MemberState | null, b: MemberState | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const pairs = <T>(
    x: Readonly<Record<string, readonly [T, T]>> | undefined,
    y: Readonly<Record<string, readonly [T, T]>> | undefined,
    same: (p: T, q: T) => boolean
  ) => {
    const kx = Object.keys(x ?? {});
    return (
      kx.length === Object.keys(y ?? {}).length &&
      kx.every(k => {
        const p = x![k];
        const q = y?.[k];
        return q !== undefined && same(p[0], q[0]) && same(p[1], q[1]);
      })
    );
  };
  const sameColor = (p: Rgba | null, q: Rgba | null) =>
    p === q || (p !== null && q !== null && p.every((v, k) => Object.is(v, q[k])));
  const sameAt = (p?: ReadonlyMap<SymbolId, number>, q?: ReadonlyMap<SymbolId, number>) =>
    p === q ||
    (p !== undefined &&
      q !== undefined &&
      p.size === q.size &&
      [...p].every(([k, v]) => Object.is(q.get(k), v)));
  return (
    pairs(a.values, b.values, Object.is) &&
    pairs(a.colors, b.colors, sameColor) &&
    sameAt(a.at, b.at)
  );
}

/** Whether two selections draw the same. */
export function sameSelection(a: MemberSelection | null, b: MemberSelection | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.member !== b.member) return false;
  return sameState(a, b);
}
