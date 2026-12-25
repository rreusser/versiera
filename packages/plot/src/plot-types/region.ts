/**
 * A filled region (D54 §1, ticket 1356): a set of points over two
 * intervals, the image of the parameter rectangle.
 *
 * The math pipeline stages the cell as one `cpu-sample-sweep` stage with
 * `region` output; the evaluator gives its triangles (`SetOutput.mesh`)
 * and the outline of the area they cover (`SetOutput.xs`, `ys`, as
 * polylines). The layer never evaluates the expression.
 *
 * - **The fill** is `MeshFillRenderer`'s, one flat shade where the map
 *   folds over itself.
 * - **The boundary** is the outline, drawn as a `line` by the layer
 *   `SetLinesLayer` is for a parametric curve, reading the region's
 *   `line` part (`region-line-color`, `-width`, `-opacity`, `-dash`,
 *   `-dash-scale`, `-halo-width`, `-halo-color`, D58 P7) under the
 *   names a line reads. Its halo is drawn over the fill, under the line.
 * - `region-fill-color` at `region-fill-opacity` (0.25 by default), and
 *   `region-opacity` multiplies both parts.
 *
 * A slider in the element or in an interval's end re-runs the stage
 * (`rerun`): buffer writes, no shader module or pipeline. Pan and zoom
 * only change the matrices.
 */

import type { SetOutput } from '@versiera/core/evaluator';
import { MeshFillRenderer } from '../render/webgpu/mesh-fill.js';
import {
  ZOrder,
  type CellStage,
  type Layer,
  type LayerCreateContext,
  type LayerUpdateContext,
  type FrameContext,
  type PickEntries,
  type RerunCause,
} from '../declarative/layer.js';
import type { View } from '../render/view.js';
import type { Display } from '../declarative/spec.js';
import type { PickDetail, PickQuery } from '../declarative/pick.js';
import type { SelectionMark } from './selection.js';
import {
  DEFAULT_COLOR,
  lineCell,
  lineDisplay,
  readFillOpacity,
  readRegionLineWidth,
  regionOpacity,
} from './region-style.js';
import { readColor } from './line-paint.js';
import { SetLinesLayer } from './set-lines.js';

export class RegionLayer implements Layer {
  readonly clipToPlotRect = true;
  readonly zOrder = ZOrder.Data;
  readonly kind = 'region';

  /** The boundary, drawn as a parametric curve's line is. */
  private readonly lines: SetLinesLayer;
  private readonly fill: MeshFillRenderer;
  /** The set the fill was last given. */
  private filled: SetOutput | null = null;
  private lineWidth = 2;

  constructor(ctx: LayerCreateContext) {
    this.fill = new MeshFillRenderer({ device: ctx.services.device, format: ctx.services.format });
    this.lines = new SetLinesLayer({
      ...ctx,
      cell: lineCell(ctx.cell),
      display: lineDisplay(ctx.display),
    });
    // A run that lands later (D42 W3), or one for the view, reaches the fill as it lands.
    this.lines.onSampled = () => this.upload();
    this.setFill(ctx.display);
    this.upload();
    this.setView(ctx.view);
  }

  /** The last set: the triangles and the outline. Read by tests. */
  get lastSet(): SetOutput | null {
    return this.lines.lastSet;
  }

  setView(view: View): void {
    this.lines.setView(view);
    this.fill.setViewport(view.viewport, view.plotRect, view.cssWidth, view.cssHeight);
  }

  private setFill(display: Display): void {
    const color = readColor(display, 'region-fill-color') ?? DEFAULT_COLOR;
    this.fill.setColor(color, readFillOpacity(display) * regionOpacity(display));
    this.lineWidth = readRegionLineWidth(display);
  }

  /** Give the fill the last set's triangles, when they are new. */
  private upload(): void {
    const out = this.lines.lastSet;
    if (!out || out === this.filled) return;
    this.filled = out;
    const mesh = out.mesh;
    if (mesh) this.fill.setData(mesh.xs, mesh.ys, mesh.triangles);
    else this.fill.setData([], [], new Uint32Array(0));
  }

  update(context: LayerUpdateContext): void {
    this.setFill(context.display);
    this.lines.update({
      ...context,
      cell: lineCell(context.cell),
      display: lineDisplay(context.display),
    });
    this.upload();
  }

  rerun(stage: CellStage, cause: RerunCause = 'value'): void {
    this.lines.rerun(stage, cause);
    this.upload();
  }

  /** Ticket 2654: the selection's halo is the boundary's. */
  highlight(mark: SelectionMark | null): void {
    this.lines.highlight(mark);
    this.upload();
  }

  /** The fill, the boundary's halo, then the boundary. */
  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    this.fill.draw(pass, frame.canvasPxWidth, frame.canvasPxHeight);
    if (this.lineWidth > 0) this.lines.draw(pass, frame);
    else this.lines.drawHalo(pass, frame);
  }

  /** The fill, then the boundary over it, as one entry: a region is one drawing (ticket 2667). */
  drawPick(pass: GPURenderPassEncoder, frame: FrameContext, entries: PickEntries): void {
    const entry = entries.add();
    this.fill.drawPick(pass, entry);
    if (this.lineWidth > 0) this.lines.drawPick(pass, frame, { add: () => entry });
  }

  /** On the boundary, its nearest point, as a curve's; inside, the position itself. */
  locate(query: PickQuery): PickDetail | null {
    const { at, scale } = query;
    const detail = this.lineWidth > 0 ? this.lines.locate(query) : null;
    if (detail?.point) {
      const dx = (detail.point[0] - at[0]) * scale[0];
      const dy = (detail.point[1] - at[1]) * scale[1];
      if (Math.hypot(dx, dy) <= this.lineWidth / 2 + 1) return detail;
    }
    return { point: [at[0], at[1]] };
  }

  /** The boundary's wait for the view to rest (`Plot.whenIdle`). */
  busy(): boolean {
    return this.lines.busy();
  }

  destroy(): void {
    this.lines.destroy();
    this.fill.destroy();
  }
}
