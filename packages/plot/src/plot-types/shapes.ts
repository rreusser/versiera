/**
 * D34's shape drawings (tickets 0467, 0468): `circle(c, r)` and
 * `polygon(p1, p2, p3, …)` / `polygon(S)`, and D58's `segment(p, q)`
 * (ticket 2267), one or a set, drawn by the instanced renderers of
 * `render/webgpu/shapes.ts`.
 *
 * The cell's stage is `cpu-drawings` (one drawing or a finite set: its
 * arguments are constants or uniform slots) or `cpu-sample-sweep` with
 * `drawings` or `vertices` output (a set-builder of drawings, or
 * `polygon(S)` over one). Either way the layer asks the evaluator for the
 * `DrawingOutput` and uploads it. A slider re-runs the stage (`rerun`): a
 * buffer write, no shader module or pipeline. Pan and zoom only change
 * the matrix: the geometry is in data units and needs no re-upload.
 *
 * Extents for auto-fit (D34 §5): a circle's bounding box, a polygon's
 * vertices and a segment's ends.
 *
 * Display properties (`declarative/properties.ts`): a circle's and a
 * polygon's two parts (D58 P6, ticket 2270), the outline
 * (`<shape>-line-color`, `-line-width`, `-line-opacity`) and the fill
 * (`<shape>-fill-color`, `-fill-opacity`, by default 0 on a circle and 1 on a polygon), and
 * `<shape>-opacity`, which multiplies both. A segment is a `line` (D58
 * P4): `line-color`, `line-width`, `line-opacity` and its heads,
 * `line-head` (none by default) and `line-head-size`. `-line-dash`
 * (ticket 0671) dashes the outline or the segment, per cell, and
 * `-dash-scale` (ticket 0710) multiplies its lengths. Each is a
 * uniform, so changing any builds nothing.
 *
 * Per element (D54 §3, ticket 0581): on a set of drawings, every paint's
 * color, width and opacity, the dash scale and a segment's head size may
 * read the set's names (`"circle-opacity": "k/5"`). The sweep computes them beside the
 * geometry (`DrawingOutput.attributes`); the layer hands them to
 * `setPerInstance`, a storage buffer read under a uniform flag, so a
 * slider in them builds nothing. An
 * undefined `lineWidth` leaves its drawing out; an undefined opacity,
 * head size or color takes the inherited one (D38, ticket 0520).
 *
 * A color expression (ticket 2064, D40 C6, C11): one color arrives in
 * the display and is `setColor`'s; a color per drawing is the
 * evaluator's `sampleColors` over the sweep's attributes (`curveColors`),
 * the undefined ones taking the inherited color, for the outline and the
 * fill each; the opacities multiply its alpha in the renderer. Its fitted calls are measured over the whole
 * set, leaving out the drawings not drawn (`lineWidth` undefined or
 * negative) or hidden (`opacity` 0), and reported (`LayerReporter.fit`)
 * after each run of the stage that a fit did not cause.
 *
 * Across a drawing (ticket 2547): a circle's or a polygon's fill color or
 * opacity that reads the plane (`"polygon-fill-opacity": "x"`) is
 * computed per pixel in the renderer's shader (`CellStage.fill`), the
 * set's names its per-drawing numbers. A new expression rebuilds the
 * renderer; a slider in one is a uniform, or re-runs the sweep.
 *
 * Halo (D58 P3, P6, ticket 2268): the outline's, a segment's line's and
 * heads', `<stem>-halo-width` and `-color`; the width may vary per
 * element of a set. It is drawn before the
 * outlines.
 */

import type { DrawingOutput } from '@versiera/core/evaluator';
import {
  SegmentRenderer,
  CircleRenderer,
  PolygonRenderer,
  type PixelFill,
} from '../render/webgpu/shapes.js';
import { fillColorAdapter, opacityOrNone } from './field-opacity.js';
import { colorMapEntries } from './color-map-table.js';
import { readLineHead } from './line-heads.js';
import { readStroke } from './line-stroke.js';
import {
  NO_REPORTER,
  splitReporter,
  ZOrder,
  type CellStage,
  type Layer,
  type LayerCreateContext,
  type LayerReporter,
  type LayerUpdateContext,
  type FrameContext,
  type PickEntries,
  type RerunCause,
} from '../declarative/layer.js';
import type { View } from '../render/view.js';
import type { Display } from '../declarative/spec.js';
import { dashLengths } from '../declarative/dash.js';
import { readColor } from './line-paint.js';
import { reportFits } from './fit-samples.js';
import { mayFade, readHalo } from './halo.js';
import {
  memberColors,
  sameSelection,
  marksOf,
  sameMark,
  type SelectionMark,
  selectionSplit,
  splitAttributes,
  type MemberSelection,
} from './selection.js';
import { RendererSlot } from './renderer-slot.js';
import { formatProblem } from '../render/webgpu/shader-check.js';

const DEFAULT_COLOR: [number, number, number, number] = [0.122, 0.467, 0.706, 1];
const DEFAULT_LINE_WIDTH = 2;
const DEFAULT_HEAD_SIZE = 10;

function readNumber(display: Display, key: string, max = Infinity): number | null {
  const v = display[key];
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(v, max) : null;
}

/** Whether a cell stage is one a drawing layer reads. */
function isDrawingStage(stage: CellStage | undefined): stage is CellStage {
  const s = stage?.stage;
  if (s?.kind === 'cpu-drawings') return true;
  return (
    s?.kind === 'cpu-sample-sweep' && (s.output.kind === 'drawings' || s.output.kind === 'vertices')
  );
}

/**
 * Whether a set's element `i` counts in a fit (D40 C11, "What is left
 * out"): one whose own `<type>-line-width` is undefined or negative is
 * not drawn, and one whose own `<type>-opacity` is 0 is hidden. `type` is
 * the drawing's (D47: `circle`, `text`). Shared with the text layer.
 */
export function drawnElement(out: DrawingOutput, type: string): (i: number) => boolean {
  // A segment is a line (D58 P4): its body is `line-width`, `line-opacity`.
  const width = out.attributes?.[type === 'segment' ? 'line-width' : `${type}-line-width`];
  const opacity = out.attributes?.[type === 'segment' ? 'line-opacity' : `${type}-opacity`];
  return i => {
    if (width && !(Number.isFinite(width[i]) && width[i] >= 0)) return false;
    return !(opacity && opacity[i] === 0);
  };
}

type Renderer = CircleRenderer | PolygonRenderer | SegmentRenderer;

/** A cell's per-pixel fill (ticket 2547) as its renderer takes it. */
function pixelFill(
  device: GPUDevice,
  stage: CellStage | undefined,
  kind: string
): PixelFill | undefined {
  const code = stage?.fill;
  if (!code || kind === 'segment') return undefined;
  return {
    wgsl:
      `${code.module}\n` +
      fillColorAdapter(code, 'f32', `${kind}-fill-color`) +
      opacityOrNone(code, `${kind}-fill-opacity`),
    uniformBytes: code.uniformLayout.fields.length > 0 ? code.uniformLayout.size : 0,
    inputs: code.inputs.length,
    entries: colorMapEntries(device, code),
  };
}

/**
 * The names a kind's line reads, D47 and D58: a shape's outline
 * (`circle-line-color`, `circle-opacity`, D58 P6), a segment's body
 * (`line-color`, `line-opacity`, D58 P4). `opacity` multiplies the
 * whole drawing.
 */
/**
 * The per-element number properties of a kind's drawings (ticket 0581),
 * which a selected member takes one by one (ticket 2430), and its colors.
 */
function memberProperties(kind: string): { numbers: string[]; colors: string[] } {
  const keys = lineKeys(kind);
  const shape = kind !== 'segment';
  return {
    numbers: [
      keys.width,
      keys.opacity,
      keys.dashScale,
      `${keys.halo}-width`,
      ...(shape ? [`${kind}-line-opacity`, `${kind}-fill-opacity`] : ['line-head-size']),
    ],
    colors: [keys.color, ...(shape ? [`${kind}-fill-color`] : [])],
  };
}

function lineKeys(kind: string): {
  color: string;
  width: string;
  dash: string;
  dashScale: string;
  opacity: string;
  halo: string;
} {
  const stem = kind === 'segment' ? 'line' : `${kind}-line`;
  return {
    halo: `${stem}-halo`,
    color: `${stem}-color`,
    width: `${stem}-width`,
    dash: `${stem}-dash`,
    dashScale: `${stem}-dash-scale`,
    opacity: kind === 'segment' ? 'line-opacity' : `${kind}-opacity`,
  };
}

export class ShapesLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  /** `circle`, `polygon` or `segment`: the reconciler reuses a layer of the same kind. */
  readonly kind: string;

  private readonly slot: RendererSlot<Renderer>;
  /** The per-pixel fill's module the renderer was built with; '' for none. */
  private fillKey = '';
  private readonly services: LayerCreateContext['services'];
  private view: View;
  private source: CellStage | null = null;
  /** Number of runs of the stage so far. Read by tests. */
  runCount = 0;
  /** The last drawings uploaded. Read by tests. */
  lastDrawings: DrawingOutput | null = null;
  private display: Display;
  /** The selected member, drawn apart (ticket 2430). */
  private selection: MemberSelection | null = null;
  /** The selection's halo, and the member it is round (ticket 2654). */
  private mark: SelectionMark | null = null;
  private readonly report: LayerReporter;
  /** The warning now reported; '' for none. */
  private reported = '';
  /** The cell this layer draws: the color expression's and the fits' key. */
  private readonly cellId: string;

  constructor(ctx: LayerCreateContext) {
    this.kind = ctx.drawing.kind;
    this.services = ctx.services;
    this.view = ctx.view;
    this.display = ctx.display;
    const part = splitReporter(ctx.report ?? NO_REPORTER);
    this.report = part();
    this.cellId = ctx.cell.id;
    this.slot = new RendererSlot<Renderer>(this.createRenderer(ctx.display, ctx.stage), {
      report: part(),
      problem: p => ({ message: formatProblem(p, "the fill's generated WGSL") }),
    });
    this.update({
      cell: ctx.cell,
      drawing: ctx.drawing,
      display: ctx.display,
      view: ctx.view,
      stage: ctx.stage,
    });
    this.setView(ctx.view);
  }

  /** The renderer of the drawings as they are now: compiled, or its per-pixel fill still compiling. */
  private get renderer(): Renderer {
    return this.slot.current;
  }

  /** The fill's module is compiling. */
  busy(): boolean {
    return this.slot.compiling;
  }

  private createRenderer(d: Display, stage: CellStage | undefined): Renderer {
    const { device, format } = this.services;
    const fillOf = pixelFill(device, stage, this.kind);
    this.fillKey = fillOf?.wgsl ?? '';
    // D47: every property is named by the drawing's type; D58 P6: a
    // shape's by its part too, `circle-line-color`.
    const k = this.kind;
    const keys = lineKeys(k);
    const common = {
      device,
      format,
      color: readColor(d, keys.color) ?? DEFAULT_COLOR,
      lineWidth: readNumber(d, keys.width) ?? DEFAULT_LINE_WIDTH,
      opacity: readNumber(d, keys.opacity, 1) ?? 1,
    };
    const fill = {
      fill: readColor(d, `${k}-fill-color`) ?? common.color,
      fillOpacity: readNumber(d, `${k}-fill-opacity`, 1) ?? (k === 'polygon' ? 1 : 0),
      lineOpacity: readNumber(d, `${k}-line-opacity`, 1) ?? 1,
      ...(fillOf ? { pixelFill: fillOf } : {}),
    };
    return this.kind === 'segment'
      ? new SegmentRenderer({
          ...common,
          heads: readLineHead(d),
          headSize: readNumber(d, 'line-head-size') ?? DEFAULT_HEAD_SIZE,
          cap: readStroke(d).cap,
        })
      : this.kind === 'polygon'
        ? new PolygonRenderer({ ...common, ...fill })
        : new CircleRenderer({ ...common, ...fill });
  }

  /** The renderer, for tests: its `state` is the uniforms in effect. */
  get shapes(): Renderer {
    return this.renderer;
  }

  setView(view: View): void {
    this.view = view;
    for (const r of this.slot.all) {
      r.setViewport(view.viewport, view.plotRect, view.cssWidth, view.cssHeight);
    }
  }

  update(context: LayerUpdateContext): void {
    const d = context.display;
    const k = this.kind;
    const stage = context.stage;
    // A new per-pixel fill (ticket 2547) is a new module.
    if (
      isDrawingStage(stage) &&
      (pixelFill(this.services.device, stage, k)?.wgsl ?? '') !== this.fillKey
    ) {
      this.slot.put(this.createRenderer(d, stage));
      this.setView(context.view);
      this.source = null;
    }
    const r = this.renderer;
    const keys = lineKeys(k);
    const color = readColor(d, keys.color);
    if (color) r.setColor(color[0], color[1], color[2], color[3]);
    r.setLineWidth(readNumber(d, keys.width) ?? DEFAULT_LINE_WIDTH);
    r.setDash(dashLengths(d[keys.dash], r.lineWidth));
    r.setDashScale(readNumber(d, keys.dashScale) ?? 1);
    r.setOpacity(readNumber(d, keys.opacity, 1) ?? 1);
    // Ticket 2268: the halo, the outline drawn wider under it.
    const halo = readHalo(d, keys.halo, context.cell);
    r.setHalo(halo.width, halo.color);
    const fades =
      mayFade(d, keys.opacity, context.cell) ||
      (k !== 'segment' && mayFade(d, `${k}-line-opacity`, context.cell));
    if (fades) r.prepareOnce(false);
    if (halo.prepare) {
      r.prepareHalo();
      if (fades || halo.translucent) r.prepareOnce(true);
    }
    if (r instanceof SegmentRenderer) {
      r.setHeads(readLineHead(d));
      r.setCap(readStroke(d).cap);
      r.setHeadSize(readNumber(d, 'line-head-size') ?? DEFAULT_HEAD_SIZE);
    } else {
      const fill = readColor(d, `${k}-fill-color`);
      if (fill) r.setFill(fill);
      r.setLineOpacity(readNumber(d, `${k}-line-opacity`, 1) ?? 1);
      r.setFillOpacity(readNumber(d, `${k}-fill-opacity`, 1) ?? (k === 'polygon' ? 1 : 0));
    }
    this.display = d;
    if (isDrawingStage(stage) && (this.source === null || stage.key !== this.source.key)) {
      this.run(stage);
      return;
    }
    if (isDrawingStage(stage)) this.source = stage;
    // The per-element values depend on the display too (the inherited
    // ones): re-upload when the drawings have any, or a member is drawn apart.
    if (this.lastDrawings && (this.lastDrawings.attributes || this.selection?.member != null)) {
      this.upload(this.lastDrawings);
    }
  }

  rerun(stage: CellStage, cause: RerunCause = 'value'): void {
    if (!isDrawingStage(stage)) return;
    if (this.source !== null && stage.key === this.source.key) return;
    // A fit this layer reported (ticket 2064): new colors, fits kept. A
    // frame of an animation keeps them too, and the extent (ticket 2741).
    this.run(stage, cause !== 'fit' && cause !== 'frame', cause !== 'frame');
  }

  private run(source: CellStage, refit = true, extent = true): void {
    this.source = source;
    const id = source.stage.id;
    const out = source.evaluator.run([id], { ranges: {} }).drawings[id];
    if (!out) return;
    this.runCount++;
    this.lastDrawings = out;
    this.upload(out, extent);
    // The color expression's fits (ticket 2064), over the drawings
    // drawn and not hidden (D40 C11).
    if (refit)
      reportFits(source, this.cellId, out.attributes, drawnElement(out, this.kind), this.report);
  }

  /** Hand the drawings to the renderer and, unless a frame holds it, report their extent. */
  private upload(out: DrawingOutput, extent = true): void {
    const { values, starts, count } = out;
    const r = this.renderer;
    const k = this.kind;
    const keys = lineKeys(k);
    // The selected member drawn apart (ticket 2430).
    const split = selectionSplit(this.selection, out.members, this.source, out);
    // Ticket 0581: per element, each indexed like the drawings.
    const numbers = [...memberProperties(k).numbers, ...(this.source?.fill?.inputs ?? [])];
    const a = splitAttributes(out.attributes, count, [split], numbers) ?? {};
    const colors = (key: string, inherited: readonly [number, number, number, number]) =>
      memberColors(this.source, this.cellId, key, out.attributes, count, inherited, [split]) ??
      null;
    const line = keys.color;
    const inherited = readColor(this.display, line) ?? DEFAULT_COLOR;
    const shape = k !== 'segment';
    // A fill computed per pixel (ticket 2547) is no color per drawing.
    const code = shape ? this.source?.fill : undefined;
    const pixel = (key: string) =>
      code !== undefined &&
      (code.colors?.some(c => c.property === key) ||
        code.attributes?.some(c => c.property === key));
    if (code && this.source && code.uniformLayout.fields.length > 0) {
      const { evaluator, stage } = this.source;
      r.setFillUniforms(evaluator.packUniforms(stage.id, code.uniformLayout));
    }
    r.setMark(this.mark, marksOf(this.mark, out.members, count));
    r.setPerInstance({
      // A color per drawing (ticket 2064); none, every drawing takes the uniform.
      color: colors(line, inherited),
      fillInputs: code ? code.inputs.map(name => a[name] ?? []) : null,
      fillColor:
        shape && !pixel(`${k}-fill-color`)
          ? colors(`${k}-fill-color`, readColor(this.display, `${k}-fill-color`) ?? inherited)
          : null,
      lineWidth: a[keys.width] ?? null,
      opacity: a[keys.opacity] ?? null,
      lineOpacity: (shape && a[`${k}-line-opacity`]) || null,
      fillOpacity: (shape && a[`${k}-fill-opacity`]) || null,
      headSize: a['line-head-size'] ?? null,
      dashScale: a[keys.dashScale] ?? null,
      haloWidth: a[`${keys.halo}-width`] ?? null,
    });
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    const grow = (x: number, y: number, pad = 0) => {
      if (!Number.isFinite(x + y + pad)) return;
      [x0, y0] = [Math.min(x0, x - pad), Math.min(y0, y - pad)];
      [x1, y1] = [Math.max(x1, x + pad), Math.max(y1, y + pad)];
    };
    if (r instanceof PolygonRenderer) {
      // Every drawing's numbers are its vertices, (x, y) pairs.
      const n = values.length >> 1;
      const xs = new Float64Array(n);
      const ys = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        xs[i] = values[2 * i];
        ys[i] = values[2 * i + 1];
      }
      xs.forEach((x, i) => grow(x, ys[i]));
      this.reportBroken(out);
      r.setData(
        xs,
        ys,
        starts.map(s => s >> 1)
      );
    } else {
      // A circle is (cx, cy, r); a segment (x0, y0, x1, y1).
      const cols = r instanceof SegmentRenderer ? 4 : 3;
      const columns = Array.from({ length: cols }, () => new Float64Array(count));
      for (let k = 0; k < count; k++) {
        for (let c = 0; c < cols; c++) columns[c][k] = values[starts[k] + c];
      }
      if (r instanceof SegmentRenderer) {
        r.setData(columns[0], columns[1], columns[2], columns[3]);
        for (let k = 0; k < count; k++) {
          grow(columns[0][k], columns[1][k]);
          grow(columns[2][k], columns[3][k]);
        }
      } else {
        r.setData(columns[0], columns[1], columns[2]);
        for (let k = 0; k < count; k++) {
          if (columns[2][k] >= 0) grow(columns[0][k], columns[1][k], columns[2][k]);
        }
      }
    }
    r.setMembers(out.members ?? null);
    if (extent)
      this.view.reportExtent(this, x0 <= x1 ? { xRange: [x0, x1], yRange: [y0, y1] } : null);
  }

  /** Say which polygons are not drawn, and why (ticket 2581); once per change. */
  private reportBroken({ broken, count, starts }: DrawingOutput): void {
    let message = '';
    if (broken) {
      const of = broken.count + (starts[count] > 0 ? count : 0);
      const why = `vertex ${broken.vertex}${broken.ring ? ` of ring ${broken.ring}` : ''} is (${numberText(broken.x)}, ${numberText(broken.y)})`;
      const are = broken.count === 1 ? 'is' : 'are';
      message =
        of === 1
          ? `the polygon is not drawn: its ${why}`
          : `${broken.count} of ${of} polygons ${are} not drawn: in the first, ${why}`;
    }
    if (message === this.reported) return;
    this.reported = message;
    this.report.gpu(
      message === '' ? [] : [{ severity: 'warning', phase: 'plan', message, path: ['value'] }]
    );
  }

  /** Ticket 2654: the selection's halo, round its member alone. */
  highlight(mark: SelectionMark | null): void {
    if (sameMark(mark, this.mark)) return;
    this.mark = mark;
    if (mark) this.renderer.prepareHalo();
    if (this.lastDrawings) this.upload(this.lastDrawings);
  }

  isCollection(): boolean {
    return (this.lastDrawings?.count ?? 0) > 1;
  }

  /**
   * D59 P3 (ticket 2430): the selected member of a set drawn apart, in
   * the per-element values the renderer takes. A single drawing reads
   * its own `selected`.
   */
  selectMembers(selection: MemberSelection | null): readonly string[] | null {
    const out = this.lastDrawings;
    if (!out?.members || out.count <= 1) {
      if (this.selection) {
        this.selection = null;
        if (out) this.upload(out);
      }
      return null;
    }
    if (!sameSelection(selection, this.selection)) {
      this.selection = selection;
      this.upload(out);
    }
    const { numbers, colors } = memberProperties(this.kind);
    return [...numbers, ...colors];
  }

  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    const r = this.slot.shown;
    if (!r) return;
    r.setPixelRatio(frame.dpr);
    r.drawHalo(pass, frame.canvasPxWidth, frame.canvasPxHeight);
    r.draw(pass, frame.canvasPxWidth, frame.canvasPxHeight);
  }

  drawPick(pass: GPURenderPassEncoder, frame: FrameContext, entries: PickEntries): void {
    const r = this.slot.shown;
    if (!r) return;
    r.setPixelRatio(frame.dpr);
    r.drawPick(pass, frame.canvasPxWidth, frame.canvasPxHeight, entries.add());
  }

  destroy(): void {
    this.view.clearExtent(this);
    this.slot.destroy();
  }
}

const numberText = (v: number): string =>
  Number.isFinite(v) ? String(Number(v.toPrecision(6))) : v > 0 ? '∞' : v < 0 ? '-∞' : 'undefined';
