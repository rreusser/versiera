/**
 * A color expression on a drawing sampled on the CPU (D40 C6, C7, C11;
 * ticket 1315): its fitted ranges, measured over the samples the drawing
 * shows, and its color per sample with the undefined ones replaced.
 *
 * The stage computes each fitted call's argument per sample beside the
 * geometry (the attribute `fit_<index>`) and each per-sample leaf of the
 * color (`color_<k>`). The layer measures the first here and hands the
 * result to the plot (`LayerReporter.fit`), which writes it into the
 * evaluator's fit slots (`setFit`) and re-runs the stage; the colors
 * then come from `evaluator.sampleColors`, read through `curveColors`.
 *
 * `fitSamples` and `fillUndefinedColors` are free of the evaluator, so
 * they are tested with plain arrays; `curveColors` and `reportFits` join
 * them to a layer's stage.
 */

import { fitRange, measuredFits, type FitRangeInput } from '@versiera/core/color';
import type { FitPlan } from '@versiera/core/analysis';
import type { CellStage, LayerReporter } from '../declarative/layer.js';

/** The numbers a fit's slots take (`Evaluator.setFit`'s `range`). */
export interface FitNumbers {
  lo?: number;
  hi?: number;
  m?: number;
}

/**
 * For each fit with a slot and a per-sample argument: what its slots take
 * (D40 C11). Its range is the least and greatest finite `fit_<index>[i]`
 * over the samples `i` with `shown(i)`, turned into the slots' numbers by
 * `fitRange` with the written ends `ends(index)` (`Evaluator.fitEnds`).
 * A fit with no shown defined sample takes `fitRange`'s "with none" value.
 * A fit whose argument is missing from `attributes`, or whose ends are
 * unknown, is left out.
 */
export function fitSamples(
  fits: readonly FitPlan[],
  attributes: Readonly<Record<string, ArrayLike<number>>> | undefined,
  shown: (i: number) => boolean,
  ends: (index: number) => FitRangeInput | undefined
): { index: number; range: FitNumbers }[] {
  const out: { index: number; range: FitNumbers }[] = [];
  for (const fit of measuredFits(fits)) {
    const values = attributes?.[`fit_${fit.index}`];
    const written = ends(fit.index);
    if (values === undefined || written === undefined) continue;
    let lo = Infinity;
    let hi = -Infinity;
    let count = 0;
    for (let i = 0; i < values.length; i++) {
      const v = values[i];
      if (!Number.isFinite(v) || !shown(i)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      count++;
    }
    out.push({ index: fit.index, range: fitRange(written, lo, hi, count) });
  }
  return out;
}

/**
 * `colors` (`Evaluator.sampleColors`: RGBA per sample, alpha −1 where
 * undefined) with each undefined sample given `inherited`, the color the
 * cell draws when nothing else sets one (D40 C7). Rewrites `colors` and
 * returns it.
 */
export function fillUndefinedColors(
  colors: Float32Array,
  inherited: readonly [number, number, number, number]
): Float32Array {
  for (let o = 0; o < colors.length; o += 4) {
    if (colors[o + 3] >= 0) continue;
    colors[o] = inherited[0];
    colors[o + 1] = inherited[1];
    colors[o + 2] = inherited[2];
    colors[o + 3] = inherited[3];
  }
  return colors;
}

/**
 * A curve layer's color per sample (ticket 1315): the cell's `property`
 * at each of `count` samples of the stage output whose `attributes` are
 * given, the undefined ones taking `inherited`; `undefined` when the
 * cell's color does not vary per sample (a CSS color, or one color,
 * which reaches the layer in its display). The layer does not hold the
 * plan: `sampleColors` answering is how it tells.
 */
export function curveColors(
  source: CellStage,
  cellId: string,
  /** The color property, by the drawing's type (D47): `line-color`, `point-color`. */
  property: string,
  attributes: Readonly<Record<string, Float64Array>> | undefined,
  count: number,
  inherited: readonly [number, number, number, number]
): Float32Array | undefined {
  const colors = source.evaluator.sampleColors(cellId, property, attributes, count);
  return colors && fillUndefinedColors(colors, inherited);
}

/**
 * Measure the fits of the cell's color over the samples `shown` keeps,
 * and report each to the plot (`LayerReporter.fit`), which writes it
 * into the evaluator and re-runs the stage once the layers are updated.
 */
export function reportFits(
  source: CellStage,
  cellId: string,
  attributes: Readonly<Record<string, ArrayLike<number>>> | undefined,
  shown: (i: number) => boolean,
  report: LayerReporter
): void {
  if (source.fits.length === 0) return;
  const ends = (index: number) => source.evaluator.fitEnds(cellId, index);
  for (const { index, range } of fitSamples(source.fits, attributes, shown, ends)) {
    report.fit(index, range);
  }
}
