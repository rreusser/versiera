/**
 * Lines drawn at a few opacities (ticket 1412): one `LineRenderer` per
 * opacity, each with the style's color and its alpha scaled. The grid's
 * fade (`render/axes/grid-fade.ts`) has at most one fading family per
 * axis, so a set holds two or four renderers. They are built when the
 * fade is turned on (`reserve`), not on a view change; setting a group is
 * a buffer and uniform write, no shader or pipeline.
 */

import type { LineRenderer } from './data-lines.js';

export type RGBA = [number, number, number, number];

/** One opacity's lines: segment points with a break before each segment. */
export interface FadedGroup {
  opacity: number;
  xs: number[];
  ys: number[];
  breaks: number[];
}

export class FadedLines {
  private pool: LineRenderer[] = [];
  private used = 0;
  private color: RGBA = [0, 0, 0, 1];
  private width = 1;
  private dpr?: number;

  constructor(private readonly create: () => LineRenderer) {}

  /** The style's color and width; each group's alpha is this color's times its opacity. */
  setStyle(color: RGBA, width: number): void {
    this.color = color;
    this.width = width;
    for (const r of this.pool) r.setLineWidth(width);
  }

  /** Device pixels per CSS pixel, of the renderers built and to come. */
  setPixelRatio(dpr: number): void {
    this.dpr = dpr;
    for (const r of this.pool) r.setPixelRatio(dpr);
  }

  /** Build renderers up to `n`. */
  reserve(n: number): void {
    while (this.pool.length < n) {
      const r = this.create();
      r.setLineWidth(this.width);
      if (this.dpr !== undefined) r.setPixelRatio(this.dpr);
      this.pool.push(r);
    }
  }

  /** Renderers built, for tests. */
  get size(): number {
    return this.pool.length;
  }

  /** The groups drawn, one renderer each; `place` sets a renderer's matrix. */
  set(groups: readonly FadedGroup[], place: (r: LineRenderer) => void): void {
    this.reserve(groups.length);
    const [r, g, b, a] = this.color;
    groups.forEach((group, i) => {
      const line = this.pool[i];
      line.setColor(r, g, b, a * group.opacity);
      line.setData(group.xs, group.ys, group.breaks);
      place(line);
    });
    this.used = groups.length;
  }

  /** Draw nothing until the next `set`. */
  clear(): void {
    this.used = 0;
  }

  draw(pass: GPURenderPassEncoder, canvasPxWidth: number, canvasPxHeight: number): void {
    for (let i = 0; i < this.used; i++) this.pool[i].draw(pass, canvasPxWidth, canvasPxHeight);
  }

  destroy(): void {
    for (const r of this.pool) r.destroy();
    this.pool = [];
    this.used = 0;
  }
}
