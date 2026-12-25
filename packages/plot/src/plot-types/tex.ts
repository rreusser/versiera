/**
 * TeX (D34, D35 X1/X5; ticket 0472): `tex(s, p)`, a finite set of them
 * or a set-builder of them, typeset to outlines by the host's typesetter
 * (`PlotCreateOptions.tex`, e.g. `createTexTypesetter()` from
 * `@versiera/tex`) and drawn by the outline renderer.
 *
 * The stage is the one `text` has (`cpu-drawings`, or a sweep with
 * `drawings` output), so positions, sets and `omit` work as for text,
 * and so do the display properties: `color`, `fontSize`, `anchor`,
 * `offset`, `opacity`, `haloWidth`, `haloColor` (`readStyle` from
 * `text.ts`). A halo (ticket 2031) is the outline renderer's: every
 * halo of the cell is drawn before every fill. The anchor is a
 * point of the formula's box (width, ascent, descent).
 *
 * Typesetting is asynchronous. A formula draws when its outline arrives;
 * while a new string is being typeset the old outlines stay on screen,
 * and the layer is `busy()` so `plot.whenIdle()` waits for it. Outlines
 * are kept per string, so a slider that only moves a formula re-reads
 * nothing: it writes the instance buffer, and builds no shader module
 * or pipeline. A theme switch writes a uniform; nothing is re-typeset.
 */

import { drawingTexts, type DrawingOutput } from '@versiera/core/evaluator';
import {
  ZOrder,
  viewRanges,
  type CellStage,
  type Layer,
  type LayerCreateContext,
  type LayerReporter,
  type LayerUpdateContext,
  type FrameContext,
  type PickEntries,
} from '../declarative/layer.js';
import type { View } from '../render/view.js';
import { dataToClipMatrix64 } from '../render/viewport.js';
import {
  originIsFar,
  originNear,
  uploadUnits,
  writeUploadMatrix,
} from '../render/upload-origin.js';
import {
  OutlineRenderer,
  type OutlineItem,
  type OutlineStyle,
} from '../render/webgpu/outline-renderer.js';
import type { GpuProblem, RerunCause } from '../declarative/layer.js';
import type { TexOutline, TexTypesetter } from '../render/tex-outline.js';
import { marksOf, sameMark, type SelectionMark } from './selection.js';
import { MARK_FAINT } from '../render/webgpu/mark.js';
import { haloOf, readStyle, type TextStyle } from './text.js';
import type { PickDetail, PickQuery } from '../declarative/pick.js';
import { locateAnchor } from './locate.js';

/** Outlines kept per layer beyond the ones on screen. */
const CACHE_SIZE = 64;

/** Whether a cell stage is one a tex layer draws. */
function isTexStage(stage: CellStage | undefined): stage is CellStage {
  return stage?.stage.kind === 'cpu-drawings' || stage?.stage.kind === 'cpu-sample-sweep';
}

/** The shift in em that puts the anchor's point of a formula's box on its position. */
/**
 * A drawing's formulas as TeX source (ticket 0615): a `${…}` placeholder
 * is formatted to `digits` significant digits as for `text` (ticket
 * 0469), and an infinity becomes `\infty`, which TeX can read.
 */
export function texSources(out: DrawingOutput, digits: number): string[] {
  if (!out.templates) return Array.from({ length: out.count }, (_, k) => out.contents?.[k] ?? '');
  return drawingTexts(out, digits, numberTex).map(s => s.replace(/∞/g, '\\infty '));
}

/**
 * What `format` wrote (ticket 2862) as TeX source: its `%`, `$` and `#`
 * are characters and its thousands commas have no space after them. The
 * spaces it is padded with are each as wide as a digit, and the prefix `µ`
 * is `\mu`.
 */
function numberTex(text: string): string {
  return text
    .replace(/[%$#]/g, '\\$&')
    .replace(/,/g, '{,}')
    .replace(/µ/g, '\\mu ')
    .replace(/^ +| +$/g, pad => '\\phantom{0}'.repeat(pad.length));
}

/**
 * Where `command` (`\\color`, not the start of `\\colorbox`) is first
 * written in `text`, as a half-open range; undefined if it is not.
 */
export function commandRange(text: string, command: string): [number, number] | undefined {
  const name = command.replace(/^\\/, '');
  if (!/^[a-zA-Z]+$/.test(name)) return undefined;
  const m = new RegExp(`\\\\${name}(?![a-zA-Z])`).exec(text);
  return m ? [m.index, m.index + m[0].length] : undefined;
}

export function anchorShift(o: TexOutline, style: TextStyle): [number, number] {
  const x = style.align === 'left' ? 0 : style.align === 'right' ? -o.width : -o.width / 2;
  const y =
    style.baseline === 'top'
      ? -o.ascent
      : style.baseline === 'bottom'
        ? o.descent
        : (o.descent - o.ascent) / 2;
  return [x, y];
}

/** The outline renderer's uniforms for a style: its halo (ticket 2031) faded with `opacity`. */
export function outlineStyle(style: TextStyle): OutlineStyle {
  return {
    color: style.color,
    fontSize: style.fontSize,
    offset: style.offset,
    halo: haloOf(style),
  };
}

export class TexLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  readonly kind = 'tex';

  private readonly typesetter: TexTypesetter | null;
  private readonly report: LayerReporter | undefined;
  private renderer: OutlineRenderer | null;
  private style: TextStyle;
  /** The selection's halo, and the member it is round (ticket 2654). */
  private mark: SelectionMark | null = null;
  private view: View;
  /** The cell's text, where a warning's command is looked for. */
  private value = '';
  private source: CellStage | null = null;
  /** Typeset outlines by string; `null` for a string that did not typeset. */
  private outlines = new Map<string, TexOutline | null>();
  private errors = new Map<string, string>();
  /** The problems last reported, so an unchanged set is not reported again. */
  private reported = '';
  /** Typesets in flight, by string. */
  private inFlight = new Map<string, Promise<void>>();
  /** Bumped by every run: a typeset that lands for an older run draws nothing. */
  private generation = 0;
  private destroyed = false;
  /** The data point the anchors are relative to, and their unit (`upload-origin.ts`). */
  private origin: [number, number] = [0, 0];
  private unit: [number, number] = [1, 1];
  private baseMatrix: Float64Array = new Float64Array(16);
  /** The data-to-clip matrix with `origin` folded in, rounded to f32 once. */
  readonly matrix = new Float32Array(16);
  /** Number of runs of the stage so far. Read by tests. */
  sampleCount = 0;
  /** Number of `typeset` calls made. Read by tests. */
  typesetCount = 0;
  /** The last drawings read. Read by tests. */
  lastDrawings: DrawingOutput | null = null;
  /** What is on screen: each formula's source and data position. Read by tests. */
  drawn: { tex: string; at: [number, number] }[] = [];

  constructor(ctx: LayerCreateContext) {
    this.view = ctx.view;
    this.report = ctx.report;
    this.typesetter = ctx.services.tex ?? null;
    // Without a typesetter the plan reports the cell and builds no layer;
    // this is for a layer built some other way.
    this.renderer = this.typesetter
      ? new OutlineRenderer(ctx.services.device, ctx.services.format)
      : null;
    this.style = readStyle(ctx.display);
    this.renderer?.setStyle(outlineStyle(this.style));
    this.update({
      cell: ctx.cell,
      drawing: ctx.drawing,
      display: ctx.display,
      view: ctx.view,
      stage: ctx.stage,
    });
    this.setView(ctx.view);
  }

  setView(view: View): void {
    this.view = view;
    this.baseMatrix = dataToClipMatrix64(
      view.viewport,
      view.plotRect,
      view.cssWidth,
      view.cssHeight
    );
    // The anchors go up again about a nearer point, unless they are about
    // to: a typeset that lands places them.
    const [ux, uy] = uploadUnits(this.baseMatrix);
    const stale =
      ux !== this.unit[0] || uy !== this.unit[1] || originIsFar(this.baseMatrix, this.origin);
    if (stale && this.inFlight.size === 0) this.place();
    this.writeMatrix();
  }

  update(context: LayerUpdateContext): void {
    const value = (context.cell as { value?: unknown }).value;
    this.value = typeof value === 'string' ? value : '';
    const before = this.style;
    this.style = readStyle(context.display);
    this.renderer?.setStyle(outlineStyle(this.style));
    const stage = context.stage;
    if (isTexStage(stage) && (this.source === null || stage.key !== this.source.key)) {
      this.run(stage);
      return;
    }
    if (isTexStage(stage)) this.source = stage;
    // A new anchor moves every formula in its box: instance data only. New
    // `digits` re-format the placeholders, typesetting only new strings.
    if (
      before.align !== this.style.align ||
      before.baseline !== this.style.baseline ||
      before.digits !== this.style.digits
    ) {
      this.place();
    }
  }

  rerun(stage: CellStage, cause: RerunCause = 'value'): void {
    if (!isTexStage(stage)) return;
    if (this.source !== null && stage.key === this.source.key) return;
    // A frame of an animation keeps the extent the view fitted (ticket 2741).
    this.run(stage, cause !== 'frame');
  }

  busy(): boolean {
    return !this.destroyed && this.inFlight.size > 0;
  }

  private run(source: CellStage, extent = true): void {
    this.source = source;
    const id = source.stage.id;
    const out = source.evaluator.run([id], viewRanges(this.view, source.axes)).drawings[id];
    if (!out) return;
    this.sampleCount++;
    this.lastDrawings = out;
    const { values, starts, count } = out;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (let k = 0; k < count; k++) {
      const x = values[starts[k]];
      const y = values[starts[k] + 1];
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    if (extent)
      this.view.reportExtent(this, count > 0 ? { xRange: [x0, x1], yRange: [y0, y1] } : null);
    this.generation++;
    this.place();
  }

  /**
   * Draw the last drawings when every string in them has an outline;
   * otherwise typeset the missing ones, keep what is on screen, and
   * place again when they land.
   */
  private place(): void {
    const out = this.lastDrawings;
    if (!out || !this.renderer || !this.typesetter) return;
    const contents = texSources(out, this.style.digits);
    const missing = [...new Set(contents)].filter(s => !this.outlines.has(s));
    if (missing.length > 0) {
      const generation = this.generation;
      for (const s of missing) this.typeset(s);
      void Promise.all(missing.map(s => this.inFlight.get(s))).then(() => {
        if (!this.destroyed && generation === this.generation) {
          this.place();
          this.report?.invalidate();
        }
      });
      return;
    }
    const { values, starts, count } = out;
    // About the first anchor, or the canvas center where that is too far
    // for `f32` (ticket 2819).
    if (count > 0) {
      this.origin = originNear(this.baseMatrix, [values[starts[0]], values[starts[0] + 1]]);
    }
    this.unit = uploadUnits(this.baseMatrix);
    const marks = marksOf(this.mark, out.members, count);
    const items: OutlineItem[] = [];
    const drawn: { tex: string; at: [number, number] }[] = [];
    // Each item's member, for the pick (ticket 2312).
    const members: number[] = [];
    for (let k = 0; k < count; k++) {
      const outline = this.outlines.get(contents[k]);
      if (!outline) continue;
      members.push(out.members?.[k] ?? k);
      const x = values[starts[k]];
      const y = values[starts[k] + 1];
      items.push({
        outline,
        at: [(x - this.origin[0]) / this.unit[0], (y - this.origin[1]) / this.unit[1]],
        shift: anchorShift(outline, this.style),
        marked: marks === 'all' || (marks?.[k] === MARK_FAINT ? 'faint' : !!marks?.[k]),
      });
      drawn.push({ tex: contents[k], at: [x, y] });
    }
    this.renderer.setItems(items);
    this.renderer.setMembers(members);
    this.drawn = drawn;
    this.writeMatrix();
    this.reportErrors(contents);
    this.trimCache(new Set(contents));
  }

  private typeset(src: string): void {
    if (this.inFlight.has(src) || !this.typesetter) return;
    this.typesetCount++;
    const done = this.typesetter
      .typeset(src)
      .then(
        result => {
          if ('error' in result) {
            this.outlines.set(src, null);
            this.errors.set(src, result.error);
          } else {
            this.outlines.set(src, result);
            this.errors.delete(src);
          }
        },
        (e: unknown) => {
          this.outlines.set(src, null);
          this.errors.set(src, e instanceof Error ? e.message : String(e));
        }
      )
      .finally(() => this.inFlight.delete(src));
    this.inFlight.set(src, done);
  }

  /**
   * A string that did not typeset is the cell's error (D28), with the
   * typesetter's message. What an outline did not draw as written (a
   * color, ticket 0731) is a warning, once per message, pointing at the
   * command's first use in the cell when its text has it.
   */
  private reportErrors(contents: readonly string[]): void {
    if (!this.report) return;
    const seen = new Set<string>();
    const problems: GpuProblem[] = [];
    const warnings: GpuProblem[] = [];
    const warned = new Set<string>();
    for (const s of contents) {
      if (seen.has(s)) continue;
      seen.add(s);
      const error = this.errors.get(s);
      if (error !== undefined) {
        problems.push({ message: `TeX: ${error} (in ${JSON.stringify(s)})` });
        continue;
      }
      for (const w of this.outlines.get(s)?.warnings ?? []) {
        const message = `TeX: ${w.message}`;
        if (warned.has(message)) continue;
        warned.add(message);
        const p: GpuProblem = { severity: 'warning', message, path: ['value'] };
        const range = commandRange(this.value, w.command);
        if (range) p.range = range;
        warnings.push(p);
      }
    }
    problems.push(...warnings);
    const key = problems.map(p => `${p.severity ?? 'error'}:${p.message}`).join('\n');
    if (key === this.reported) return;
    this.reported = key;
    this.report.gpu(problems);
  }

  /** Forget outlines no longer drawn once there are more than `CACHE_SIZE`. */
  private trimCache(keep: ReadonlySet<string>): void {
    if (this.outlines.size <= CACHE_SIZE + keep.size) return;
    for (const s of this.outlines.keys()) {
      if (this.outlines.size <= CACHE_SIZE + keep.size) break;
      if (!keep.has(s)) {
        this.outlines.delete(s);
        this.errors.delete(s);
      }
    }
  }

  /** What takes the uploaded anchors to clip space. */
  private writeMatrix(): void {
    writeUploadMatrix(this.baseMatrix, this.origin, this.unit, this.matrix);
  }

  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    this.renderer?.draw(pass, {
      matrix: this.matrix,
      cssWidth: frame.cssWidth,
      cssHeight: frame.cssHeight,
      dpr: frame.dpr,
    });
  }

  drawPick(pass: GPURenderPassEncoder, frame: FrameContext, entries: PickEntries): void {
    this.renderer?.drawPick(
      pass,
      { matrix: this.matrix, cssWidth: frame.cssWidth, cssHeight: frame.cssHeight, dpr: frame.dpr },
      entries.add()
    );
  }

  /**
   * D59 P3 (ticket 2430): a set of formulas draws every one in one
   * style, so none is drawn apart: each property that reads `selected`
   * is a `not-supported` warning and reads it as false. A single formula
   * reads its own `selected`.
   */
  selectMembers(): readonly string[] | null {
    const out = this.lastDrawings;
    return out?.members && out.count > 1 ? [] : null;
  }

  /** Ticket 2654: the selection's halo, round its member alone. */
  highlight(mark: SelectionMark | null): void {
    if (sameMark(mark, this.mark)) return;
    this.mark = mark;
    this.renderer?.setMark(mark);
    this.place();
  }

  isCollection(): boolean {
    return (this.lastDrawings?.count ?? 0) > 1;
  }

  /** D59 P1 (ticket 2313): the label's own point, its anchor. */
  locate(query: PickQuery): PickDetail | null {
    return this.lastDrawings ? locateAnchor(this.lastDrawings, query) : null;
  }

  destroy(): void {
    this.destroyed = true;
    this.view.clearExtent(this);
    this.renderer?.destroy();
    this.renderer = null;
  }
}
