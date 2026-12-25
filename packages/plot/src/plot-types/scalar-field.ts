/**
 * scalarField — a real scalar field over the plane: its fill, and its
 * contour lines over it (D27 §5, ticket 0074; D58 P9, ticket 2271).
 *
 * The math pipeline decides that a cell is a scalar field (`x * y`,
 * `sin(x) * cos(y)`) and compiles its `gpu-field` stage to a WGSL module
 * with `fn versiera_field(p) -> f32` (tickets 0054, 0055). This layer
 * hands the module to `ScalarFieldRenderer`, which evaluates it per
 * pixel and colors it. The layer evaluates nothing itself.
 *
 * Sliders (ADR D28) are uniform slots, written from
 * `evaluator.packUniforms`; a slider step builds no shader module or
 * pipeline (ticket 0248). Neither does a display change: `display.type`,
 * a flat color, where the lines fall (a step, an offset, octaves and
 * listed levels, ticket 2272; a slider in the list too) and line width
 * are uniforms too.
 *
 * Legend (ticket 0334): a color bar in the plot's top-right corner, with
 * a tick per contour level and labels at nice values (ticket 0357);
 * `display.legend: false` turns it off. The bar is drawn by the field's
 * own module, in a pipeline of its own (ticket 2443); the labels are spans of the plot's text renderer, drawn
 * with the tick labels, in the style's label color and size. Several
 * fields' legends stand side by side, right to left in the order they
 * were built, each titled with its cell id.
 *
 * `color` (ticket 1316, D40 C6, C7, C11) is the field's fill (ticket
 * 2070 removed the three old properties); `"none"` draws the contours
 * alone (D58 P9). A CSS color, or a color expression that is one color,
 * fills the field flat, its contour levels over the value's range in
 * view, and draws no legend. The contours have a paint of their own,
 * `scalar-field-contour-*` (ticket 2271): a color, a width and an
 * opacity, each one value or varying per pixel, and a halo. A color expression computed per pixel
 * (`StageCode.colors`; with nothing written, the default math plans,
 * ticket 2062) fills it, and where it is undefined the pixel is not
 * drawn. Its contour levels and legend follow one rule: a *bar color*,
 * a function of `value` through one `normalize` or `centered` of
 * `value` itself (`valueOnly` and `FitPlan.ofValue`, from math), has a
 * legend over that call's range, painted by the expression, and its
 * levels over the same range; any other color expression has its
 * levels over the value's own range, measured by one more workgroup of
 * the range pass, and no legend. Without a fill expression (`"none"` or one
 * color), a contour color that is a bar color takes that role: the
 * levels and the legend follow it, and the bar shows its colors. A field
 * whose one color is undefined draws nothing (D40 C7): the plot hands it `"transparent"`
 * (`Plot.cellDisplay`), so the plot's `color` does not reach it; a field
 * with no color at all skips its draw.
 */

import {
  ScalarFieldRenderer,
  SF_CONTOUR_OPACITY,
  SF_OCTAVE_COUNT_DEFAULT,
  SF_OCTAVE_STEPS_DEFAULT,
  SF_SPACING_DEFAULT,
  adaptiveTickF32,
  type ScalarFieldFill,
  type ScalarFieldRangePass,
  type ScalarFieldStyle,
} from '../render/webgpu/scalar-field.js';
import {
  ZOrder,
  NO_REPORTER,
  type CellStage,
  type RerunCause,
  type Layer,
  type LayerCreateContext,
  type LayerReporter,
  type LayerUpdateContext,
  type FrameContext,
  type PickEntries,
  type PlotServices,
} from '../declarative/layer.js';
import type { View } from '../render/view.js';
import { PLOT_LABEL_SIZE, type ResolvedStyle, type RGBA } from '../declarative/theme.js';
import type { TextSpan } from '../render/webgpu/text-renderer.js';
import { BakeTextures } from './bake-textures.js';
import { RendererSlot, generatedProblem } from './renderer-slot.js';
import { colorMapEntries } from './color-map-table.js';
import { fillColorAdapter, fitAdapters, fitCopies, opacityAdapter } from './field-opacity.js';
import { measuredFits } from '@versiera/core/color';
import type { FitPlan } from '@versiera/core/analysis';
import { fieldFunctionName, type FitEnds, type StageCode } from '@versiera/core/evaluator';
import { parseColor } from '../declarative/display.js';
import type { Drawing } from './main.js';
import { formatExponent, formatTick } from '../render/axes/ticks.js';
import type { PickDetail, PickQuery } from '../declarative/pick.js';
import { locateField } from './locate.js';

/** Legend geometry, CSS pixels. */
const LEGEND = {
  /** From the plot rect's top-right corner. */
  inset: 8,
  /** Between two fields' legends. */
  spacing: 6,
  /** The bar is this share of the plot's height, within [min, max]. */
  barShare: 0.35,
  minBar: 60,
  maxBar: 160,
  /** A smaller plot rect draws no legend. */
  minPlotWidth: 160,
  minPlotHeight: 120,
} as const;

/**
 * The legend's spacings for a label size (ticket 0451): they grow with
 * the text, so a larger `text-scale` keeps its proportions. At the
 * default 13 px they are a 6 px pad, a 4 px label gap and a 10 px bar.
 */
export function legendMetrics(size: number): { pad: number; gap: number; barWidth: number } {
  return {
    /** Inside the panel. */
    pad: Math.round(size * 0.45),
    /** Between a label and the bar. */
    gap: Math.round(size * 0.3),
    barWidth: Math.round(size * 0.8),
  };
}

/** Before the plot sets a style: the light theme's colors. */
const DEFAULT_COLORS: LegendColors = {
  label: [0.27, 0.27, 0.27, 1],
  size: PLOT_LABEL_SIZE,
  panel: [1, 1, 1, 1],
  border: [0.27, 0.27, 0.27, 1],
};

interface LegendColors {
  label: RGBA;
  size: number;
  panel: RGBA;
  border: RGBA;
}

/**
 * A legend's value: three significant digits, or as many as tell it from
 * one `step` away (ticket 2583), in exponent form outside [1e-3, 1e5).
 */
export function formatLegendValue(v: number, step: number = Infinity): string {
  if (!Number.isFinite(v)) return '';
  if (v === 0) return '0';
  const a = Math.abs(v);
  const precision = Math.max(2 - Math.floor(Math.log10(a)), 1 - Math.floor(Math.log10(step)));
  return a >= 1e5 || a < 1e-3 ? formatExponent(v, precision) : formatTick(v, precision);
}

/** A legend label: a value on the bar and its text. */
export interface LegendLabel {
  value: number;
  text: string;
}

/** Where a field's contour lines fall (D58 P9, ticket 2272), as its legend reads it. */
export interface LegendLines {
  adaptive: boolean;
  /** The regular lines' step; 0 for none. */
  step: number;
  offset?: number;
  /** With `adaptive`: the ratio between octaves. */
  octaveSteps?: number;
  /** The listed levels. */
  levels?: readonly number[];
}

/**
 * The legend's labels for the range `[lo, hi]` on a bar `barHeight` CSS px
 * tall (tickets 0357, 2272), at the lines drawn. The regular lines are
 * ticked at their step, or with `adaptive` at the finest octave of
 * `octaveSteps` at least 3 px apart on the bar, as `sf_adaptiveTick`
 * picks it on the GPU (`adaptiveTickF32`). Labels go at offset + the
 * multiples of the smallest multiple of that tick step on the 1-2-5
 * ladder, or twice it, that leaves `minGap` px between labels, so every
 * label sits on a tick. If that leaves fewer than two labels, the denser
 * step is kept while its labels stay `minGap / 1.6` apart (the font
 * size, when `minGap` is 1.6 of it): two labels say more about the bar
 * than one.
 *
 * With no regular lines (step 0) the listed levels (ticket 2179) are
 * labeled themselves, those in the range, each at least `minGap` px above
 * the last one labeled. With no lines at all the bar is labeled as the
 * default lines, adaptive at step 1, would label it.
 */
export function legendLabels(
  range: readonly [number, number],
  lines: LegendLines,
  barHeight: number,
  minGap: number
): LegendLabel[] {
  const [lo, hi] = range;
  const span = hi - lo;
  if (!(span > 0) || !Number.isFinite(span)) return [];
  if (!(lines.step > 0)) {
    // No lines at all: the bar is labeled at round values, as the default
    // lines would tick it.
    if (!lines.levels?.length) {
      return legendLabels(range, { adaptive: true, step: 1 }, barHeight, minGap);
    }
    const shown: number[] = [];
    for (const value of [...new Set(lines.levels ?? [])].sort((a, b) => a - b)) {
      if (value < lo || value > hi) continue;
      const last = shown.at(-1);
      if (last !== undefined && ((value - last) / span) * barHeight < minGap) continue;
      shown.push(value);
    }
    const closest = Math.min(...shown.slice(1).map((v, i) => v - shown[i]));
    return shown.map(value => ({ value, text: formatLegendValue(value, closest) }));
  }
  const offset = lines.offset ?? 0;
  const step = lines.adaptive
    ? lines.step *
      adaptiveTickF32(
        span / lines.step,
        barHeight,
        Math.max(2, Math.floor(lines.octaveSteps ?? SF_OCTAVE_STEPS_DEFAULT))
      )
    : lines.step;
  // A span within 3× of f32's largest number overflows the shader's
  // tick step (and a subnormal one underflows it to 0): the lines have no
  // step there, so the bar has no labels. `e0` below was then infinite
  // and its loop never ended (ticket 2572).
  if (!(step > 0) || !Number.isFinite(step)) return [];
  const multiples = (c: number): number[] => {
    const out: number[] = [];
    const first = Math.ceil((lo - offset) / c - 1e-9);
    const last = Math.floor((hi - offset) / c + 1e-9);
    if (!(last - first < 1e4)) return out;
    // Counted: past 2^53 `k++` leaves `k` as it is.
    for (let n = 0; n <= last - first; n++) {
      const k = first + n;
      const v = offset + k * c;
      const value = Math.abs(v) < 1e-12 * c ? 0 : v;
      // A step below the gap between two doubles gives one value several times.
      if (value !== out.at(-1)) out.push(value);
    }
    return out;
  };
  // Multiples of the tick step: twice it, and the round numbers that are
  // one. A step no round number is a multiple of (3, say) takes its own
  // 1-2-5 multiples instead, and with adaptive lines its coarser octaves.
  const candidates = [2 * step];
  const e0 = Math.floor(Math.log10(step));
  for (let e = e0; e <= e0 + 12; e++) {
    for (const f of [1, 2, 5]) {
      const c = f * Math.pow(10, e);
      const k = c / step;
      if (k > 1 - 1e-9 && Math.abs(k - Math.round(k)) < 1e-6) candidates.push(c);
    }
  }
  if (candidates.length === 1) {
    for (let e = 0; e <= 12; e++) {
      for (const f of [1, 2, 5]) candidates.push(step * f * Math.pow(10, e));
    }
    if (lines.adaptive) {
      const steps = Math.max(2, Math.floor(lines.octaveSteps ?? SF_OCTAVE_STEPS_DEFAULT));
      for (let j = 1, c = step * steps; j <= 40; j++, c *= steps) candidates.push(c);
    }
  }
  candidates.sort((a, b) => a - b);
  const px = (c: number) => (c / span) * barHeight;
  let chosen = step;
  let values: number[] = [];
  for (const c of candidates) {
    const vs = multiples(c);
    if (vs.length === 0) break;
    if (px(c) >= minGap && vs.length < 2 && values.length >= 2 && px(chosen) >= minGap / 1.6) {
      break;
    }
    chosen = c;
    values = vs;
    if (px(c) >= minGap) break;
  }
  const big = values.some(v => Math.abs(v) >= 1e5);
  const precision = Math.max(decimals(chosen), offset === 0 ? 0 : decimals(Math.abs(offset)));
  const text = (v: number) =>
    big || precision > 4 ? formatLegendValue(v, chosen) : formatTick(v, Math.max(0, precision));
  return values.map(value => ({ value, text: text(value) }));
}

/**
 * The decimals a step's multiples need: those of a 1-2-5 step's leading
 * digit, more for an octave of 4 (0.25, 0.0625; ticket 0509).
 */
function decimals(step: number): number {
  const first = step >= 1 ? 0 : -Math.floor(Math.log10(step) + 1e-9);
  for (let p = first; p < first + 8; p++) {
    const scaled = step * Math.pow(10, p);
    if (Math.abs(scaled - Math.round(scaled)) < 1e-6 * scaled) return p;
  }
  return first;
}

/** The fields' legends on one plot, laid out together right to left. */
class LegendStack {
  readonly layers: ScalarFieldLayer[] = [];

  layout(): void {
    const shown = this.layers.filter(l => l.wantsLegend());
    const titled = shown.length > 1;
    let right: number | null = null;
    for (const layer of this.layers) {
      if (right === null) {
        const r = layer.plotRect();
        right = r.x + r.width - LEGEND.inset;
      }
      const width = layer.placeLegend(right, titled);
      if (width > 0) right -= width + LEGEND.spacing;
    }
  }
}

const stacks = new WeakMap<PlotServices, LegendStack>();

/** What the renderer is built from (ticket 1316: and how its color is fitted). */
export interface ScalarFieldSource {
  wgsl: string;
  uniformBytes: number;
  /** Whether the stage computes `color` per pixel. */
  pixelColor: boolean;
  /** The range pass: `'value'` without a color expression. */
  rangePass: ScalarFieldRangePass;
  /** `versiera_levels_range`'s body; absent for the value's own range. */
  levelsRange?: string;
  /** A bar color's fit, and its place `j` among the measured fits (-1: none). */
  bar?: { fit: FitPlan; j: number };
  /** The entry of the range buffer that holds the field's own range, with fits. */
  ownEntry?: number;
}

/**
 * A color expression's one fit, when the color is a *bar color*
 * (ticket 1316): it varies per pixel only through `value` (`valueOnly`)
 * and scales by exactly one range, of `value` itself (`ofValue`). What
 * only `@min` or `@max` reads (D65) is no scale.
 * Its fits are the cell's (`stage.fits`): only a color
 * property has any.
 */
export function barFit(stage: CellStage, property = 'scalar-field-color'): FitPlan | undefined {
  const code = stage.code;
  if (code?.kind !== 'wgsl') return undefined;
  const color = code.colors?.find(c => c.property === property);
  if (!color?.valueOnly) return undefined;
  // The range a scale takes an end from is its own, and no second one.
  const scales = stage.fits.filter(f => f.scales);
  const [fit] = scales;
  const others = stage.fits.some(f => !f.ofValue || (!f.scales && f.index !== fit?.of));
  return scales.length === 1 && !others ? fit : undefined;
}

/** The generated module, checked to be a real field stage. */
export function fieldModule(stage: CellStage): ScalarFieldSource {
  const code = stage.code;
  if (stage.stage.kind !== 'gpu-field' || code?.kind !== 'wgsl') {
    throw new Error(
      `a scalar field needs a real expression over the plane, but ${stage.drawable.reason}`
    );
  }
  if (stage.stage.valueType !== 'real') {
    throw new Error('a scalar field needs a real-valued field stage');
  }
  const uniformBytes = code.uniformLayout.fields.length > 0 ? code.uniformLayout.size : 0;
  // Ticket 1316: the color expression's adapter, always present.
  const base =
    code.module +
    '\n' +
    opacityAdapter(code, 'f32', 'scalar-field-opacity') +
    fillColorAdapter(code, 'f32', 'scalar-field-color') +
    contourAdapters(code);
  const pixelColor = code.colors?.some(c => c.property === 'scalar-field-color') ?? false;
  const measured = measuredFits(stage.fits);
  // A contour color's fits (ticket 2271) are measured as a fill's are.
  if (!pixelColor && measured.length === 0) {
    return { wgsl: base, uniformBytes, pixelColor, rangePass: 'value' };
  }
  // With no fill expression, a contour color that is a bar color places
  // the levels over its call's range, as the fill's would (ticket 2271);
  // the legend shows that color (`hasBar`).
  const bar = barFit(stage, pixelColor ? 'scalar-field-color' : 'scalar-field-contour-color');
  const field = (slot: string | undefined) =>
    slot === undefined ? undefined : code.uniformLayout.fields.find(f => f.slot === slot)?.name;
  // A fit's numbers reach the struct by copy: with no struct, none.
  const copies = uniformBytes > 0 ? fitCopies(code, stage.fits) : [];
  if (bar) {
    // The call's range: a written end from the renderer's struct (the
    // layer writes `fitEnds`), a fitted one from its slot.
    const lo = field(bar.slots.lo);
    const hi = field(bar.slots.hi);
    const m = field(bar.slots.m);
    const levelsRange =
      bar.kind === 'centered'
        ? `let m = ${m ? `U.${m}` : '1.0'};\n  return vec2f(F.barEnds.x - m, F.barEnds.x + m);`
        : `return vec2f(${lo ? `U.${lo}` : 'F.barEnds.x'}, ${hi ? `U.${hi}` : 'F.barEnds.y'});`;
    const j = measured.findIndex(f => f.index === (bar.of ?? bar.index));
    if (measured.length === 0 || uniformBytes === 0) {
      return {
        wgsl: base,
        uniformBytes,
        pixelColor,
        rangePass: 'none',
        levelsRange,
        bar: { fit: bar, j },
      };
    }
    return {
      wgsl: base + fitAdapters(code, stage.fits, 'f32', true),
      uniformBytes,
      pixelColor,
      rangePass: { count: measured.length + 1, copies },
      levelsRange,
      bar: { fit: bar, j },
      ownEntry: measured.length,
    };
  }
  // Any other color expression: the levels over the value's own range,
  // the last workgroup's (the renderer's default, `sf_valueRange`).
  const n = measured.length;
  return {
    wgsl: base + fitAdapters(code, stage.fits, 'f32', true),
    uniformBytes,
    pixelColor,
    rangePass: { count: n + 1, copies },
    ownEntry: n,
  };
}

/** The not-drawn marker the compiler emits in WGSL (`NOT_DRAWN_WGSL`). */
const NOT_DRAWN = '3.4028234e38';

/**
 * The contour's adapters (ticket 2271, D58 P9), always declared:
 * `fn versiera_contour_color(p, w) -> vec4<f32>`, the per-pixel
 * `scalar-field-contour-color` (alpha -1 where it is undefined or not
 * written, so the renderer takes the cascade's color), and
 * `fn versiera_contour_opacity(p, w, inherited) -> f32` and
 * `versiera_contour_width`, the per-pixel number or `inherited`, the
 * cascade's. Where a per-pixel opacity is undefined the inherited value
 * applies; where a width is, no line is drawn (0).
 */
export function contourAdapters(code: Extract<StageCode, { kind: 'wgsl' }>): string {
  const colorProperty = 'scalar-field-contour-color';
  const color = code.colors?.find(c => c.property === colorProperty);
  const colorFn = fieldFunctionName(colorProperty);
  const colorBody =
    color === undefined
      ? 'return vec4<f32>(0.0, 0.0, 0.0, -1.0);'
      : color.valueEntry !== undefined
        ? `return ${colorFn}_at(p, w);`
        : `return ${colorFn}(p);`;
  const number = (property: string, name: string, undefinedValue: string) => {
    const attr = code.attributes?.find(a => a.property === property);
    const fn = fieldFunctionName(property);
    const call = attr?.valueEntry !== undefined ? `${fn}_at(p, w)` : `${fn}(p)`;
    const body = attr
      ? `let o = ${call};\n  return select(${undefinedValue}, o, abs(o) < ${NOT_DRAWN});`
      : 'return inherited;';
    return `fn ${name}(p: vec2<f32>, w: f32, inherited: f32) -> f32 {\n  ${body}\n}\n`;
  };
  return (
    `fn versiera_contour_color(p: vec2<f32>, w: f32) -> vec4<f32> {\n  ${colorBody}\n}\n` +
    number('scalar-field-contour-opacity', 'versiera_contour_opacity', 'inherited') +
    number('scalar-field-contour-width', 'versiera_contour_width', '0.0')
  );
}

export class ScalarFieldLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  /** kind tag — Plot's reconciler reads this for position-based reuse. */
  readonly kind = 'scalarField';

  /** The renderer for the current WGSL; drawn once its modules compiled (ticket 2820). */
  private readonly slot: RendererSlot<ScalarFieldRenderer>;
  /** What the current renderer was built from. */
  private built: ScalarFieldSource;
  /** The renderer's shaders' text, by `builtKey`: equal keys need no rebuild. */
  private builtKey: string;
  private readonly services: LayerCreateContext['services'];
  private readonly report: LayerReporter;
  private readonly stack: LegendStack;
  private readonly cellId: string;
  private view: View;
  private style: ScalarFieldStyle | null = null;
  private legendOn = true;
  private colors: LegendColors = DEFAULT_COLORS;
  /** The one value of a flat field, which its fitted range is widened around. */
  private flat: number | undefined;
  /** The last fitted range read back from the GPU (a bar color's: its fit's numbers). */
  private fit: [number, number] | null = null;
  /** What fills the field (ticket 1316); null when nothing does (D40 C7). */
  private fill: ScalarFieldFill | null = null;
  /** A bar color's written ends now (`evaluator.fitEnds`), for its labels. */
  private ends: FitEnds | undefined;
  private spans: { title: TextSpan; ticks: TextSpan[] } | null = null;
  /** The stage drawn, and its lookup tables (ticket 0059). */
  private source: CellStage;
  /**
   * Whether the renderer is built with contour lines (ticket 2271): not
   * for a contour opacity that is the constant 0 (D58 P2.2). Switching
   * rebuilds it; a slider, even at 0, writes a uniform.
   */
  private lines: boolean;
  /** Whether it is built with the shading (ticket 2273), as `lines`. */
  private shading: boolean;
  private readonly bakes: BakeTextures;

  constructor(ctx: LayerCreateContext) {
    this.services = ctx.services;
    this.report = ctx.report ?? NO_REPORTER;
    this.cellId = ctx.cell.id;
    this.view = ctx.view;
    let stack = stacks.get(ctx.services);
    if (!stack) stacks.set(ctx.services, (stack = new LegendStack()));
    this.stack = stack;
    const built = fieldModule(ctx.stage);
    this.built = built;
    this.builtKey = builtKey(built);
    this.source = ctx.stage;
    this.bakes = new BakeTextures(ctx.services.device);
    this.bakes.sync(ctx.stage, ctx.view);
    this.lines = drawsLines(ctx.cell, ctx.display);
    this.shading = drawsShading(ctx.cell, ctx.display);
    this.slot = new RendererSlot(this.createRenderer(), {
      report: this.report,
      problem: p => {
        const code = this.source.code;
        const module = code?.kind === 'wgsl' ? code.module : '';
        return generatedProblem(module, "the field's generated WGSL")(p);
      },
      // The range the legend shows is the new renderer's.
      onRetire: old => old.setRangeListener(null),
      onSettled: accepted => {
        if (!accepted) this.stack.layout();
      },
    });
    // Joined only once the layer can lay out: a field that fails to build
    // above leaves nothing behind.
    stack.layers.push(this);
    this.applyDisplay(ctx.drawing, ctx.display, ctx.cell);
    // The view before the uniforms: each runs a range pass, and the first
    // must fit the visible rectangle, not the renderer's placeholder.
    this.setView(ctx.view);
    this.writeUniforms(ctx.stage);
    this.syncEnds(ctx.stage);
  }

  setView(view: View): void {
    this.view = view;
    for (const r of this.slot.all) {
      r.setPixelRatio(view.dpr);
      r.setViewport(view.viewport, view.plotRect, view.cssWidth, view.cssHeight);
    }
    // Tables re-baked for the view do not refit the range: the view's
    // refit waits for it to settle (ticket 0433).
    this.syncBakes(view, false);
    this.stack.layout();
  }

  /** Re-bake the tables the view or a slider made stale; re-pack and re-bind as needed. */
  private syncBakes(view: View, refit: boolean): void {
    const synced = this.bakes.sync(this.source, view);
    if (synced === 'resized') this.renderer.setUserTextures(this.userTextures());
    if (synced !== 'none') this.writeUniforms(this.source, refit);
  }

  /** The plot's style (ticket 0312): the legend's text and panel colors. */
  setStyle(style: ResolvedStyle): void {
    // The panel is the background as it resolves, its alpha included.
    this.colors = {
      label: style.labels.color,
      size: style.labels.size,
      panel: style.background,
      border: style.frame.color,
    };
    if (this.spans) {
      for (const span of [this.spans.title, ...this.spans.ticks]) {
        span.setColor(this.colors.label);
        span.setFontSize(this.colors.size);
      }
    }
    this.stack.layout();
  }

  update(context: LayerUpdateContext): void {
    // Rebuild only when the generated WGSL changes; a slider is a uniform,
    // so its value never changes the text. Display-only updates carry no
    // stage.
    if (context.stage) {
      const built = fieldModule(context.stage);
      this.source = context.stage;
      const synced = this.bakes.sync(context.stage, context.view);
      const key = builtKey(built);
      if (key !== this.builtKey) {
        this.built = built;
        this.builtKey = key;
        this.rebuild(context.view);
      } else {
        // Same text: the plan's fits may still be new objects.
        this.built = built;
        if (synced === 'resized') this.renderer.setUserTextures(this.userTextures());
      }
      this.writeUniforms(context.stage);
      this.syncEnds(context.stage);
    }
    this.applyDisplay(context.drawing, context.display, context.cell);
  }

  /** A new renderer for `built` and `lines`, from the layer's style. */
  private rebuild(view: View): void {
    this.slot.put(this.createRenderer());
    this.fit = null;
    // The new renderer starts from the layer's style.
    if (this.style) this.renderer.setStyle(this.style);
    this.setView(view);
  }

  rerun(stage: CellStage, cause: RerunCause = 'value'): void {
    // A frame (only `time` moved) holds the automatic range: fitted once,
    // then on a slider or a settled view, not every frame (ticket 0830).
    const refit = cause === 'value';
    this.source = stage;
    this.syncBakes(this.view, refit);
    this.writeUniforms(stage, refit);
    // A written end may be a slider (ticket 1316).
    this.syncEnds(stage);
  }

  /**
   * A bar color's written ends (ticket 1316), read again at each run
   * since an end may be a slider: into the renderer's struct, where
   * `versiera_levels_range` reads them, and into the labels.
   */
  private syncEnds(stage: CellStage): void {
    const bar = this.built.bar;
    if (!bar) {
      this.ends = undefined;
      return;
    }
    const ends = stage.evaluator.fitEnds(this.cellId, bar.fit.index);
    const old = this.ends;
    this.ends = ends;
    if (ends?.kind === 'centered') this.renderer.setBarEnds(ends.center, 0);
    else if (ends) {
      this.renderer.setBarEnds(ends.lo === 'auto' ? 0 : ends.lo, ends.hi === 'auto' ? 0 : ends.hi);
    }
    if (JSON.stringify(old) !== JSON.stringify(ends)) this.stack.layout();
  }

  /** Compiling, or a color range held until the view settles or being read back (tickets 0433, 0525). */
  busy(): boolean {
    return this.slot.compiling || this.renderer.busy;
  }

  draw(pass: GPURenderPassEncoder, _frame: FrameContext): void {
    // A field with no color (D40 C7, ticket 2070) draws nothing.
    if (this.fill === null) return;
    this.slot.shown?.draw(pass);
  }

  drawPick(pass: GPURenderPassEncoder, _frame: FrameContext, entries: PickEntries): void {
    if (this.fill === null) return;
    this.slot.shown?.drawPick(pass, entries.add());
  }

  /** D59 P1 (ticket 2313): the field's value at the position, in double precision. */
  locate(query: PickQuery): PickDetail | null {
    return locateField(this.source, query);
  }

  measured(): Promise<[number, number][] | null> {
    return this.renderer.readRanges();
  }

  destroy(): void {
    this.slot.destroy();
    this.bakes.destroy();
    this.destroySpans();
    const i = this.stack.layers.indexOf(this);
    if (i >= 0) this.stack.layers.splice(i, 1);
    this.stack.layout();
  }

  /**
   * Whether this field draws a legend, if the plot is big enough: with a
   * bar color (ticket 1316). One color, or another color expression,
   * has none.
   */
  wantsLegend(): boolean {
    return this.legendOn && this.style !== null && this.hasBar();
  }

  /**
   * Whether a color bar can show the field (ticket 1316): a fill that is a
   * bar color, or with no fill expression a contour color that is one
   * (ticket 2271), as the lines are then the picture's only colors.
   */
  private hasBar(): boolean {
    if (this.built.bar === undefined || this.slot.refused) return false;
    return this.built.pixelColor ? this.fill === 'expression' : true;
  }

  /**
   * The range the legend's labels stand for, or null while an end is not
   * known yet: a bar color's call's range, its written ends with its
   * fitted ones as read back (ticket 1316).
   */
  private legendRange(): [number, number] | null {
    const ends = this.ends;
    const fit = this.fit;
    if (!ends || !this.built.bar) return null;
    if (ends.kind === 'centered') {
      return fit ? [ends.center - fit[0], ends.center + fit[0]] : null;
    }
    const lo = ends.lo === 'auto' ? fit?.[0] : ends.lo;
    const hi = ends.hi === 'auto' ? fit?.[1] : ends.hi;
    return lo === undefined || hi === undefined ? null : [lo, hi];
  }

  plotRect(): View['plotRect'] {
    return this.view.plotRect;
  }

  /**
   * Lay the legend out with its right edge at `right` (CSS px), titled
   * with the cell id when several legends share the plot. Returns its
   * width, 0 when it is hidden.
   */
  placeLegend(right: number, titled: boolean): number {
    const rect = this.view.plotRect;
    const style = this.style;
    if (
      !this.legendOn ||
      !style ||
      !this.hasBar() ||
      rect.width < LEGEND.minPlotWidth ||
      rect.height < LEGEND.minPlotHeight
    ) {
      this.renderer.setLegend(null);
      this.destroySpans();
      return 0;
    }
    const { label, size, panel, border } = this.colors;
    const text = this.services.text;
    const range = this.legendRange();
    // A flat field between two fitted ends (ticket 2588): its one value.
    const ends = this.ends;
    const fitted = ends?.kind === 'normalize' && ends.lo === 'auto' && ends.hi === 'auto';
    const flat = fitted ? this.flat : undefined;
    const title = titled ? this.cellId : '';
    const measure = (s: string) => (text && s ? text.measureText(s, size).width : 0);

    const { pad, gap, barWidth } = legendMetrics(size);
    const barHeight = Math.min(
      LEGEND.maxBar,
      Math.max(LEGEND.minBar, Math.round(rect.height * LEGEND.barShare))
    );
    const labels = !range
      ? []
      : flat !== undefined
        ? [{ value: flat, text: formatLegendValue(flat) }]
        : legendLabels(range, style, barHeight, size * 1.6);
    const labelWidth = Math.max(0, ...labels.map(l => measure(l.text)));
    const contentWidth = Math.max(labelWidth + gap + barWidth, measure(title));
    const x1 = right;
    const x0 = x1 - 2 * pad - contentWidth;
    const top = rect.y + LEGEND.inset;
    const titleHeight = titled ? size + 4 : 0;
    const barTop = top + pad + titleHeight + size / 2;
    const barBottom = barTop + barHeight;
    const y1 = barBottom + size / 2 + pad;
    const barX0 = x1 - pad - barWidth;
    this.renderer.setLegend({
      panel: [x0, top, x1, y1],
      bar: [barX0, barTop, x1 - pad, barBottom],
      panelColor: panel,
      borderColor: border,
    });

    if (text) {
      const span = (s: string, position: [number, number], align: 'right' | 'center') =>
        text.createSpan({
          text: s,
          position,
          fontSize: size,
          color: label,
          align,
          baseline: 'middle',
        });
      const titleAt: [number, number] = [(x0 + x1) / 2, top + pad + size / 2];
      const spans = (this.spans ??= { title: span(title, titleAt, 'center'), ticks: [] });
      spans.title.setText(title);
      spans.title.setPosition(titleAt);
      // One span per label, reused across relabels; the spare ones go.
      while (spans.ticks.length > labels.length) spans.ticks.pop()?.destroy();
      labels.forEach((l, i) => {
        const [lo, hi] = range ?? [0, 1];
        const at: [number, number] = [
          barX0 - gap,
          barBottom - (flat !== undefined ? 0.5 : (l.value - lo) / (hi - lo)) * barHeight,
        ];
        const existing = spans.ticks[i];
        if (existing) {
          existing.setText(l.text);
          existing.setPosition(at);
        } else {
          spans.ticks.push(span(l.text, at, 'right'));
        }
      });
    }
    return x1 - x0;
  }

  private destroySpans(): void {
    if (!this.spans) return;
    for (const span of [this.spans.title, ...this.spans.ticks]) span.destroy();
    this.spans = null;
  }

  /** A fitted range read back from the GPU: relabel, and ask for a frame. */
  private onFit(fit: [number, number], flat?: number): void {
    const old = this.fit;
    const oldFlat = this.flat;
    this.fit = fit;
    this.flat = flat;
    if (old && old[0] === fit[0] && old[1] === fit[1] && oldFlat === flat) return;
    this.stack.layout();
    this.report.invalidate();
  }

  /**
   * What the renderer binds after the user struct: the lookup tables
   * (ticket 0059) and, when the module reads a map, the table of every
   * map (ticket 2061), shared by every field on the device.
   */
  private userTextures(): GPUBindGroupEntry[] {
    return [...this.bakes.entries(), ...colorMapEntries(this.services.device, this.source.code)];
  }

  /** The renderer of the stage as it is now, compiled or not. */
  private get renderer(): ScalarFieldRenderer {
    return this.slot.current;
  }

  private createRenderer(): ScalarFieldRenderer {
    const built = this.built;
    return new ScalarFieldRenderer({
      device: this.services.device,
      format: this.services.format,
      wgslModule: built.wgsl,
      userUniformBytes: built.uniformBytes,
      rangePass: built.rangePass,
      ...(built.levelsRange !== undefined ? { levelsRange: built.levelsRange } : {}),
      userTextures: this.userTextures(),
      lines: this.lines,
      shading: this.shading,
      // A held range refitted once the view settles (ticket 0433): draw it.
      onRefit: () => this.report.invalidate(),
    });
  }

  private writeUniforms(stage: CellStage, refit = true): void {
    if (this.built.uniformBytes === 0) return;
    this.renderer.setUserUniforms(
      new Float32Array(stage.evaluator.packUniforms(stage.stage.id)),
      refit
    );
  }

  /**
   * The declared properties (`declarative/display.ts`), already checked
   * and defaulted by the reconciler, into the renderer's style.
   */
  private applyDisplay(
    drawing: Drawing,
    display: { [k: string]: unknown },
    cell: LayerUpdateContext['cell']
  ): void {
    const num = (v: unknown, fallback: number) => (typeof v === 'number' ? v : fallback);
    // Ticket 1316: the color expression where the stage computes `color`
    // per pixel (its undefined pixels are not drawn, D40 C7); else
    // `"none"`, no fill (D58 P9: the contours alone); else a `color` that
    // parses (a CSS color, or one color from an expression), flat. A
    // color expression whose one color is undefined (`"transparent"` in
    // place of what the cell writes, ticket 2070) draws nothing, nor
    // does a field with no color at all: its draw is skipped, and it has
    // no legend.
    const written = display['scalar-field-color'];
    const own = writtenProperty(cell, 'scalar-field-color');
    const undefinedColor =
      written === 'transparent' && typeof own === 'string' && own !== 'transparent';
    const flat =
      typeof written === 'string' && written !== 'none' && !undefinedColor
        ? parseColor(written)
        : null;
    const fill: ScalarFieldFill | null = this.built.pixelColor
      ? 'expression'
      : written === 'none'
        ? 'none'
        : flat !== null
          ? 'flat'
          : null;
    this.fill = fill;
    const color = (k: string, d: readonly [number, number, number, number]) => {
      const v = display[k];
      return (typeof v === 'string' ? parseColor(v) : null) ?? d;
    };
    const listed = display['scalar-field-contour-levels'];
    const style: ScalarFieldStyle = {
      // D58 P9 (ticket 2272): where the lines fall, all uniforms. A list
      // is a JSON list, or an expression's members now (the plot reads
      // them from the evaluator, so a slider in it lands here).
      adaptive: display['scalar-field-adaptive'] !== false,
      step: num(display['scalar-field-contour-step'], 1),
      offset: num(display['scalar-field-contour-offset'], 0),
      levels: Array.isArray(listed)
        ? (listed as readonly number[]).filter(n => typeof n === 'number' && Number.isFinite(n))
        : typeof listed === 'number'
          ? [listed]
          : [],
      octaveSteps: num(display['scalar-field-octave-steps'], SF_OCTAVE_STEPS_DEFAULT),
      spacing: num(display['scalar-field-contour-spacing'], SF_SPACING_DEFAULT),
      octaveCount: num(display['scalar-field-octave-count'], SF_OCTAVE_COUNT_DEFAULT),
      // D58 P9 (ticket 2273): the shading, uniforms too.
      shadingStrength: num(display['scalar-field-shading-strength'], 0),
      shadingExponent: num(display['scalar-field-shading-exponent'], 4),
      // D58 P9 (ticket 2271): the contour's paint.
      lineWidth: num(display['scalar-field-contour-width'], 1),
      contourColor: color('scalar-field-contour-color', [0, 0, 0, 1]),
      contourOpacity: num(display['scalar-field-contour-opacity'], SF_CONTOUR_OPACITY),
      haloWidth: num(display['scalar-field-contour-halo-width'], 0),
      haloColor: color('scalar-field-contour-halo-color', [1, 1, 1, 1]),
      opacity: num(display['scalar-field-opacity'], 1),
      fill: fill ?? 'flat',
      fillColor: flat ?? [0, 0, 0, 0],
    };
    // Ticket 2271: to or from no lines at all, a renderer built so; and
    // to or from no shading (ticket 2273).
    const lines = drawsLines(cell, display);
    const shading = drawsShading(cell, display);
    this.style = style;
    if (lines !== this.lines || shading !== this.shading) {
      this.lines = lines;
      this.shading = shading;
      this.rebuild(this.view);
      this.writeUniforms(this.source);
      this.syncEnds(this.source);
    } else this.renderer.setStyle(style);
    this.legendOn = display['scalar-field-legend'] !== false;
    // The labels need the fitted range on the CPU only while an end is
    // auto and there is text to write it in; a bar color's, its fit's
    // numbers (ticket 1316).
    const bar = this.built.bar;
    const barred = bar !== undefined && this.hasBar();
    if (this.legendOn && barred) this.renderer.prepareLegend();
    const auto = barred && bar.j >= 0;
    const reads = this.legendOn && this.services.text !== null && auto;
    this.renderer.setRangeListener(
      reads ? (fit, flat) => this.onFit(fit, flat) : null,
      barred ? bar.j : 0
    );
    this.stack.layout();
  }
}

/** What the cell writes for `key` in its own display, the plot-level expressions it inherits included. */
function writtenProperty(cell: LayerUpdateContext['cell'], key: string): unknown {
  return (cell as { display?: Record<string, unknown> }).display?.[key];
}

/**
 * Whether a field draws its contour lines (ticket 2271): not when its
 * contour opacity is the constant 0 (D58 P2.2), which builds no line
 * code. An expression is computed whatever it reads (a slider at 0 too),
 * so a slider never rebuilds the renderer.
 */
export function drawsLines(
  cell: LayerUpdateContext['cell'],
  display: { [k: string]: unknown }
): boolean {
  const key = 'scalar-field-contour-opacity';
  if (typeof writtenProperty(cell, key) === 'string') return true;
  return display[key] !== 0;
}

/**
 * Whether a field draws its shading (D58 P9, ticket 2273): not when its
 * strength is the constant 0, the default, which builds no shading code
 * (D58 P2.2). An expression is computed whatever it reads, so a slider,
 * at 0 too, never rebuilds the renderer.
 */
export function drawsShading(
  cell: LayerUpdateContext['cell'],
  display: { [k: string]: unknown }
): boolean {
  const key = 'scalar-field-shading-strength';
  if (typeof writtenProperty(cell, key) === 'string') return true;
  const v = display[key];
  return typeof v === 'number' && v !== 0;
}

/** The renderer's shaders depend on these: equal keys need no rebuild. */
function builtKey(b: ScalarFieldSource): string {
  return `${b.wgsl}\n${b.levelsRange ?? ''}\n${JSON.stringify(b.rangePass)}`;
}
