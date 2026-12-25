/**
 * A cell whose value is a list of drawings of several kinds (D54 §1,
 * ticket 1374), such as `[ circle((0, 0), 1), text('r', (0.5, 0.5)) ]`
 * (its points, curves and regions included, D68 L6, ticket 2785): one
 * layer per kind, each drawn from its own stage (`CellStage.parts`),
 * in order of first appearance. The plot keeps one layer per cell, so it
 * holds this one, which hands each call to its parts.
 */

import type { Drawing } from '../plot-types/main.js';
import type {
  CellStage,
  FrameContext,
  Layer,
  LayerUpdateContext,
  PickEntries,
  RerunCause,
} from './layer.js';
import type { ResolvedStyle } from './theme.js';
import type { View } from '../render/view.js';

/** A layer's identity for reuse across `set`: its kinds, in order. */
export function compositeKind(kinds: readonly string[]): string {
  return `composite:${kinds.join('+')}`;
}

/** The stage of a cell drawn in parts: the first's, keyed by all of them. */
export function compositeStage(parts: readonly CellStage[]): CellStage {
  return { ...parts[0], parts, key: parts.map(p => p.key).join('\u0001') };
}

/** A region's stage with its boundary's, whose colors are its own (`CellStage.boundary`). */
export function boundedStage(region: CellStage, boundary: readonly CellStage[]): CellStage {
  if (boundary.length === 0) return region;
  const key = [region, ...boundary].map(p => p.key).join('\u0001');
  return { ...region, boundary: boundary.map(b => ({ ...b, fits: [] })), key };
}

import type { SelectionMark } from '../plot-types/selection.js';

export interface CompositePart {
  drawing: Drawing;
  layer: Layer;
}

export class CompositeLayer implements Layer {
  readonly kind: string;
  readonly clipToPlotRect = true;
  readonly zOrder: number;
  /** The kinds a display value leaves undrawn while it is undefined (D38 §3, ticket 2818). */
  leftOut: ReadonlySet<string> = new Set();

  constructor(readonly parts: readonly CompositePart[]) {
    this.kind = compositeKind(parts.map(p => p.drawing.kind));
    this.zOrder = parts[0].layer.zOrder;
  }

  /** The layers of the parts that are drawn now. */
  drawn(): Layer[] {
    return this.parts.filter(p => !this.leftOut.has(p.drawing.kind)).map(p => p.layer);
  }

  /** Each part with its own display and stage; the first last (see `Plot.displayFor`). */
  update(ctx: LayerUpdateContext): void {
    for (let k = this.parts.length - 1; k >= 0; k--) {
      const { drawing, layer } = this.parts[k];
      const own = ctx.displayOf?.(drawing.kind) ?? { display: ctx.display };
      const { stage: _whole, ...rest } = ctx;
      const stage = ctx.stage?.parts?.[k];
      layer.update({ ...rest, ...own, drawing, ...(stage ? { stage } : {}) });
    }
  }

  rerun(stage: CellStage, cause?: RerunCause): void {
    this.parts.forEach(({ layer }, k) => {
      const own = stage.parts?.[k];
      if (own) layer.rerun?.(own, cause);
    });
  }

  setView(view: View): void {
    for (const { layer } of this.parts) layer.setView(view);
  }

  setStyle(style: ResolvedStyle): void {
    for (const { layer } of this.parts) layer.setStyle?.(style);
  }

  /** Every part whole: a selection takes the cell whole (`drawPick`). */
  highlight(mark: SelectionMark | null): void {
    const whole = mark && mark.member !== null ? { ...mark, member: 'all' as const } : mark;
    for (const { layer } of this.parts) layer.highlight?.(whole);
  }

  busy(): boolean {
    return this.parts.some(({ layer }) => layer.busy?.() ?? false);
  }

  draw(pass: GPURenderPassEncoder, frame: FrameContext): void {
    for (const layer of this.drawn()) layer.draw(pass, frame);
  }

  /**
   * Each part into the pick target. A pick names the cell; which member
   * of which kind is not told apart yet, so a hit is not located and a
   * selection takes the cell whole.
   */
  drawPick(pass: GPURenderPassEncoder, frame: FrameContext, entries: PickEntries): void {
    for (const layer of this.drawn()) layer.drawPick?.(pass, frame, entries);
  }

  destroy(): void {
    for (const { layer } of this.parts) layer.destroy();
  }
}
