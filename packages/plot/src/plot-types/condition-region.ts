/**
 * A region given by a condition (D43 R7, D54 §1, ticket 1005): `y < x`,
 * `x^2 + y^2 < 1 && y > 0`.
 *
 * The math pipeline calls the cell a `condition-region` and stages it as
 * one `gpu-field` whose value is true or false. The layer hands its WGSL
 * to `ConditionRegionRenderer`, which finds the edge per pixel, and never
 * evaluates the condition. It reads the properties every region has
 * (D58 P7, `region.ts`): `region-fill-*`, `region-line-*` and
 * `region-opacity`; the fill's color and opacity may vary over the plane.
 *
 * A dashed boundary (ticket 2787) needs its length along the edge, which
 * a pixel does not know. The stage then carries the boundary as curves
 * (`CellStage.boundary`), one per side of the condition, each drawn as an
 * implicit curve is, and the shader draws the inside alone.
 *
 * A fill color with a fitted range (`normalize(x)`, D40 C11, ticket 2787)
 * is measured over the part of the region in view, as a field's is over
 * the plane.
 *
 * A slider in the condition or in a property writes uniforms, as does a
 * pan or a zoom: no shader module or pipeline is built.
 */

import type { StageCode } from '@versiera/core/evaluator';
import { measuredFits } from '@versiera/core/color';
import {
  ConditionRegionRenderer,
  type ConditionRegionStyle,
} from '../render/webgpu/condition-region.js';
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
import type { Cell, Display, ShaderCell } from '../declarative/spec.js';
import { readOpacity } from '../declarative/display.js';
import { dashLengths } from '../declarative/dash.js';
import type { PickDetail, PickQuery } from '../declarative/pick.js';
import { BakeTextures } from './bake-textures.js';
import { colorMapEntries } from './color-map-table.js';
import { fillColorAdapter, fitAdapters, fitCopies, opacityOrNone } from './field-opacity.js';
import { readHalo } from './halo.js';
import { ImplicitCurveLayer } from './implicit2d.js';
import {
  DEFAULT_COLOR,
  lineCell,
  lineDisplay,
  readFillOpacity,
  readRegionLineWidth,
} from './region-style.js';
import { RendererSlot, generatedProblem } from './renderer-slot.js';
import { sameMark, type SelectionMark } from './selection.js';
import { readColor } from './line-paint.js';

type RegionCode = Extract<StageCode, { kind: 'wgsl' }> & { region: object };

function codeOf(stage: CellStage): RegionCode {
  const code = stage.code;
  if (code?.kind !== 'wgsl' || !code.region) throw new Error('a region has no shader');
  return code as RegionCode;
}

function moduleOf(stage: CellStage): string {
  const code = codeOf(stage);
  return [
    code.module,
    fillColorAdapter(code, 'f32', 'region-fill-color'),
    opacityOrNone(code, 'region-fill-opacity'),
    fitAdapters(code, stage.fits, 'f32'),
  ].join('\n');
}

function styleOf(
  display: Display,
  cell: Cell | ShaderCell,
  mark: SelectionMark | null,
  /** The boundary is drawn as curves, over the inside this draws. */
  dashed: boolean
): ConditionRegionStyle {
  const line = readColor(display, 'region-line-color') ?? DEFAULT_COLOR;
  const halo = readHalo(display, 'region-line-halo', cell);
  const marked = mark !== null && mark.member !== null;
  const lineOpacity = readOpacity(display, 'region-line-opacity');
  const faded = (c: readonly number[], by: number) =>
    [c[0], c[1], c[2], c[3] * by] as [number, number, number, number];
  return {
    fill: readColor(display, 'region-fill-color') ?? DEFAULT_COLOR,
    fillOpacity: readFillOpacity(display),
    opacity: readOpacity(display, 'region-opacity'),
    line: faded(line, lineOpacity),
    lineWidth: dashed ? 0 : readRegionLineWidth(display),
    // The selection's halo takes the place of the boundary's (ticket 2654).
    halo: marked ? faded(mark.color, 1) : faded(halo.color, lineOpacity),
    haloWidth: dashed ? 0 : marked ? mark.width : halo.width,
  };
}

export class ConditionRegionLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  readonly kind = 'conditionRegion';

  /** The renderer for the current module; drawn once it compiled (ticket 2820). */
  private readonly slot: RendererSlot<ConditionRegionRenderer>;
  /** The module the renderer was built from. */
  private built: string;
  private source: CellStage;
  private view: View;
  private readonly services: LayerCreateContext['services'];
  private readonly bakes: BakeTextures;
  private display: Display;
  private cell: Cell | ShaderCell;
  private mark: SelectionMark | null = null;
  private readonly report: LayerReporter;
  private readonly edgesReport: LayerReporter;
  private readonly drawing: LayerCreateContext['drawing'];
  /** The boundary's curves, one per side of the condition: none where it is solid. */
  private edges: ImplicitCurveLayer[] = [];

  constructor(ctx: LayerCreateContext) {
    this.services = ctx.services;
    this.source = ctx.stage;
    this.view = ctx.view;
    this.display = ctx.display;
    this.cell = ctx.cell;
    // The boundary's curves report on the same cell.
    const part = splitReporter(ctx.report ?? NO_REPORTER);
    this.report = part();
    this.edgesReport = part();
    this.drawing = ctx.drawing;
    this.bakes = new BakeTextures(ctx.services.device);
    this.bakes.sync(ctx.stage, ctx.view);
    this.built = moduleOf(ctx.stage);
    this.slot = new RendererSlot(this.createRenderer(), {
      report: this.report,
      problem: p => generatedProblem(codeOf(this.source).module, "the region's generated WGSL")(p),
    });
    this.syncEdges(ctx.stage);
    this.dress();
  }

  private get dashed(): boolean {
    return this.edges.length > 0;
  }

  /** The boundary's curves for the display and, when it is new, the stage. */
  private syncEdges(stage?: CellStage): void {
    const width = readRegionLineWidth(this.display);
    const boundary = this.source.boundary ?? [];
    const dash = dashLengths(this.display['region-line-dash'], width);
    const wanted = width > 0 && dash.length > 0 ? boundary : [];
    if (wanted.length !== this.edges.length) {
      for (const edge of this.edges) edge.destroy();
      this.edgesReport.gpu([]);
      const edgeReport = splitReporter(this.edgesReport);
      this.edges = wanted.map(own => {
        const edge = new ImplicitCurveLayer(
          { ...this.edgeContext(own), services: this.services, report: edgeReport() },
          false
        );
        edge.highlight(this.mark);
        return edge;
      });
      return;
    }
    this.edges.forEach((edge, k) => {
      const { stage: own, ...context } = this.edgeContext(wanted[k]);
      edge.update(stage ? { ...context, stage: own } : context);
    });
  }

  private edgeContext(stage: CellStage) {
    return {
      cell: lineCell(this.cell) as LayerCreateContext['cell'],
      drawing: this.drawing,
      display: lineDisplay(this.display),
      view: this.view,
      stage,
    };
  }

  /** The renderer of the stage as it is now, compiled or not. */
  private get renderer(): ConditionRegionRenderer {
    return this.slot.current;
  }

  private createRenderer(): ConditionRegionRenderer {
    const code = codeOf(this.source);
    const { region, uniformLayout } = code;
    return new ConditionRegionRenderer({
      device: this.services.device,
      format: this.services.format,
      module: this.built,
      sides: region.sides,
      jumps: region.jumps,
      uniformBytes: uniformLayout.fields.length > 0 ? uniformLayout.size : 0,
      textures: this.textures(),
      label: this.source.stage.id,
      fitCount: measuredFits(this.source.fits).length,
      fitCopies: fitCopies(code, this.source.fits),
      // A fitted range refitted once the view settles (ticket 0433): draw it.
      onRefit: () => this.report.invalidate(),
    });
  }

  private textures(): GPUBindGroupEntry[] {
    return [...this.bakes.entries(), ...colorMapEntries(this.services.device, this.source.code)];
  }

  /** Everything the renderer is given, for a new one. */
  private dress(): void {
    this.renderer.setStyle(styleOf(this.display, this.cell, this.mark, this.dashed));
    this.renderer.setViewport(this.view.viewport, this.view.plotRect, this.view.dpr);
    this.writeUniforms();
  }

  /** `refit`: the values changed, not only the tables for the view. */
  private writeUniforms(refit = true): void {
    if (codeOf(this.source).uniformLayout.fields.length === 0) return;
    this.renderer.setUniforms(this.source.evaluator.packUniforms(this.source.stage.id), refit);
  }

  /** The lookup tables for the view and the sliders as they are now. */
  private syncBakes(): boolean {
    const synced = this.bakes.sync(this.source, this.view);
    if (synced === 'resized') this.renderer.setTextures(this.textures());
    return synced !== 'none';
  }

  setView(view: View): void {
    this.view = view;
    for (const r of this.slot.all) r.setViewport(view.viewport, view.plotRect, view.dpr);
    if (this.syncBakes()) this.writeUniforms(false);
    for (const edge of this.edges) edge.setView(view);
  }

  update(context: LayerUpdateContext): void {
    this.display = context.display;
    this.cell = context.cell;
    if (context.stage) {
      this.source = context.stage;
      this.view = context.view;
      const module = moduleOf(context.stage);
      if (module !== this.built) {
        this.bakes.sync(context.stage, context.view);
        this.built = module;
        this.slot.put(this.createRenderer());
        this.syncEdges(context.stage);
        this.dress();
        return;
      }
      this.syncBakes();
      this.writeUniforms();
    }
    this.syncEdges(context.stage);
    this.renderer.setStyle(styleOf(this.display, this.cell, this.mark, this.dashed));
  }

  rerun(stage: CellStage, cause: RerunCause = 'value'): void {
    this.source = stage;
    this.syncBakes();
    // A frame (only `time` moved) holds a fitted range, as a field's does (ticket 0830).
    this.writeUniforms(cause === 'value');
    this.edges.forEach((edge, k) => {
      const own = stage.boundary?.[k];
      if (own) edge.rerun(own, cause);
    });
  }

  /** Ticket 2654: the selection's halo is the boundary's. */
  highlight(mark: SelectionMark | null): void {
    if (sameMark(mark, this.mark)) return;
    this.mark = mark;
    this.renderer.setStyle(styleOf(this.display, this.cell, mark, this.dashed));
    for (const edge of this.edges) edge.highlight(mark);
  }

  /** The inside, every side's halo, then the sides. */
  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    this.slot.shown?.draw(pass);
    for (const edge of this.edges) edge.drawHalo(pass, frame);
    for (const edge of this.edges) edge.drawLine(pass, frame);
  }

  /** One entry: a region is one drawing (ticket 2667). */
  drawPick(pass: GPURenderPassEncoder, frame: FrameContext, entries: PickEntries): void {
    const entry = entries.add();
    this.slot.shown?.drawPick(pass, entry);
    for (const edge of this.edges) edge.drawPick(pass, frame, { add: () => entry });
  }

  /** Compiling, or a fitted range or the boundary waiting for the view to rest (`Plot.whenIdle`). */
  busy(): boolean {
    return this.slot.compiling || this.renderer.fitBusy || this.edges.some(edge => edge.busy());
  }

  /** The fill color's fitted ranges now (D65 F7). */
  measured(): Promise<[number, number][] | null> {
    return this.renderer.readRanges();
  }

  /** The position itself: a region has no nearer point of its own. */
  locate(query: PickQuery): PickDetail | null {
    return { point: [query.at[0], query.at[1]] };
  }

  destroy(): void {
    for (const edge of this.edges) edge.destroy();
    this.slot.destroy();
    this.bakes.destroy();
  }
}
