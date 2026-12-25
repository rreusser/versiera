/**
 * View — the data-space window currently visible on the plot, plus the
 * pixel rectangle inside the canvas that the plot occupies.
 *
 * Owns:
 *   - Viewport (xRange, yRange) — the data-space window
 *   - Aspect lock — pixel-aspect ratio policy (1 = conformal, 2 =
 *     vertically stretched, undefined = free)
 *   - PlotRect — the canvas-pixel rectangle the plot draws into
 *   - Container size + dpr — recomputed on resize
 *
 * Pan/zoom mutate the viewport; the View notifies subscribers so layers
 * can re-derive their matrices and redraw. Aspect is preserved across
 * pan/zoom because the existing math (panViewportPx, zoomViewportAt)
 * operates uniformly on both ranges.
 *
 * The View is the single source of truth for "how does data-space map
 * to pixels right now?" — every layer asks it instead of computing its
 * own matrix.
 */

import {
  canvasToData,
  clampRange,
  VIEW_MIN_SPAN,
  tooWide,
  panViewportPx,
  panViewportAxisPx,
  zoomViewportAt,
  zoomViewportAxisAt,
  dataToClipMatrix,
  pixelToClipMatrix,
  type Viewport,
  type PlotRect,
} from './viewport.js';
import { canvasPixelRatio } from './webgpu/device.js';

/**
 * A view whose range entries are numbers: what `View` applies. The
 * declarative side's `resolveView` makes one from a definition's `view`
 * (`declarative/view-definition.ts`); the renderer never evaluates an
 * expression (ticket 0079).
 */
export interface ResolvedView {
  xRange?: [number, number] | undefined;
  yRange?: [number, number] | undefined;
  aspect?: number | undefined;
  axes?: [string, string] | undefined;
  complex?: string | null | undefined;
}
type ViewSpec = ResolvedView;

/** Margins around the plot rect (CSS pixels). Built-in axes draw here. */
export interface ViewMargins {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const DEFAULT_MARGINS: ViewMargins = { left: 48, right: 12, top: 12, bottom: 28 };

/** Padding applied around a data-range when auto-fitting (5% on each side). */
const AUTO_FIT_PAD_FRACTION = 0.05;
/**
 * What auto-fit takes for a constant (ticket 2572): an extent under
 * `AUTO_FIT_MIN_SPAN` that is also no wider than `AUTO_FIT_CONSTANT` of
 * its values' size, which is rounding and not a shape
 * (`sin(x)^2 + cos(x)^2` spans 2e-16 at 1), or one narrower than a view
 * can be drawn in. Such a range would collapse to a degenerate band; it
 * gets `AUTO_FIT_MIN_HALF_RANGE` to either side, and where the doubles
 * are too coarse for that (`y = 1e16`), `AUTO_FIT_MIN_RELATIVE` of its
 * size. The test was `span < AUTO_FIT_MIN_SPAN` alone, which drew
 * `y = 1e-9 * sin(x)` as a flat line, then 1e-9 of the size, which took
 * a circle of radius 1e-9 at y = 3 for a constant (ticket 2584).
 */
const AUTO_FIT_MIN_SPAN = 1e-6;
const AUTO_FIT_CONSTANT = 1e-12;
const AUTO_FIT_MIN_HALF_RANGE = 0.5;
const AUTO_FIT_MIN_RELATIVE = 1e-6;

export type ViewListener = () => void;

/** The left margin a y range needs for its labels, drawn `heightPx` tall (ticket 2458). */
export type LeftMarginFor = (
  yRange: readonly [number, number],
  heightPx: number,
  cssWidth: number
) => number;

/**
 * A view in definition form — what `plot.getView()` returns and the
 * `view` event carries (ADR D28). A valid `view` for `plot.set`.
 */
export interface ViewDefinition {
  'x-range': [number, number];
  'y-range': [number, number];
  aspect?: number;
  axes?: [string, string];
  complex?: string | null;
  /** The stretch of `@time` the plot is about, in seconds, when the definition gives one. */
  'time-range'?: [number, number];
  /** Whether the clock repeats that stretch, when the definition says. */
  'time-loop'?: boolean;
}

/**
 * Data extent a layer is reporting back to the View. Either axis may be
 * omitted — a `complexField` layer reports nothing (it samples the
 * whole visible window), a 1D line layer reports only `yRange`.
 */
export interface LayerExtent {
  xRange?: [number, number];
  yRange?: [number, number];
}

/**
 * The size of a plot's element in CSS pixels. One that has none, because it
 * is not on the page yet, is hidden, or has nothing but the plot to give it
 * a height, makes the plot half as tall as wide (ticket 2881). The canvas
 * keeps that shape when the element gets its width, as a canvas in an
 * element with no height of its own is as tall as its pixels say.
 */
export function containerSize(container: HTMLElement): { width: number; height: number } {
  const r = container.getBoundingClientRect();
  const width = r.width || container.clientWidth || 640;
  return { width, height: r.height || container.clientHeight || width / 2 };
}

export class View {
  private container: HTMLElement;
  /** The margins in effect: `baseMargins`, its left one grown by `leftFor`. */
  private margins: ViewMargins;
  private baseMargins: ViewMargins;
  private leftFor: LeftMarginFor | null = null;

  private _viewport: Viewport = { xRange: [-1, 1], yRange: [-1, 1] };
  /** Layers whose extents the fit ignores (D50 F6, ticket 1302). */
  private _unfitted = new WeakSet<object>();
  /**
   * The spec `reset()` returns to: the most recently applied ViewSpec
   * (the definition's `view`, or the constructor-time default).
   */
  private _resetSpec: ViewSpec = {};
  /**
   * The `view` of the most recent definition that carried one, as passed
   * to `applyDefinition`. Undefined until the first such definition.
   */
  private _definitionView: ViewSpec | undefined;
  private _aspect: number | undefined;
  private _cssWidth: number = 0;
  private _cssHeight: number = 0;
  private _dpr: number = 1;
  /** The most device pixels the canvas may have a side, the GPU's limit (ticket 2606). */
  maxCanvasPx: number = Infinity;
  /**
   * A size to draw at whatever the container's (`Plot.setFixedSize`): CSS
   * pixels, and device pixels per CSS pixel. The canvas then has
   * `width * pixelRatio` by `height * pixelRatio` pixels on any screen,
   * and the page may stretch the container as it likes. `null`: the
   * container's size at the screen's ratio.
   */
  fixedSize: { width: number; height: number; pixelRatio: number } | null = null;
  private _plotRect: PlotRect = { x: 0, y: 0, width: 0, height: 0 };

  /**
   * Per-axis auto-fit policy, refreshed from each `apply(spec)`:
   * an axis is auto-fittable when the user neither pinned its extent
   * directly (xRange/yRange) nor pinned the other axis and an aspect
   * lock, which derive it. Layer reports update only the auto-fittable
   * axes: explicit user values always win.
   */
  private _autoFitX: boolean = true;
  private _autoFitY: boolean = true;
  /** The axes whose data span more than a view can, left at the default (ticket 2584). */
  private _tooWide: readonly ('x' | 'y')[] = [];
  /** Layer-reported data extents, keyed by layer instance. */
  private _layerExtents: Map<object, LayerExtent> = new Map();
  /**
   * True once the user has panned or zoomed since the last `apply`
   * (D25: the viewer owns the live view). While set, layer reports are
   * still recorded — so `reset()` lands on the fit for the current
   * data — but they no longer move the live viewport. `apply` (and so
   * `reset`) clears it.
   */
  private _userNavigated: boolean = false;

  /** How many times a spec was applied: a layer whose extent is of the window reports it again. */
  private _applied = 0;

  private listeners = new Set<ViewListener>();

  constructor(container: HTMLElement, margins: ViewMargins = DEFAULT_MARGINS) {
    this.container = container;
    this.margins = margins;
    this.baseMargins = margins;
    this.measure();
  }

  /** Read-only view of the current viewport. */
  get viewport(): Viewport {
    return {
      xRange: [...this._viewport.xRange] as [number, number],
      yRange: [...this._viewport.yRange] as [number, number],
    };
  }

  get plotRect(): PlotRect {
    return { ...this._plotRect };
  }

  get cssWidth(): number {
    return this._cssWidth;
  }
  get cssHeight(): number {
    return this._cssHeight;
  }
  get dpr(): number {
    return this._dpr;
  }
  get aspect(): number | undefined {
    return this._aspect;
  }

  /**
   * Apply a definition's `view` (D25: the initial and reset value; the
   * viewer owns the live view). The view is applied only when it differs
   * — by deep equality — from the previous definition's `view`, so an
   * editor that resends an unchanged definition keeps the user's pan and
   * zoom. Returns true when the view was applied.
   */
  applyDefinition(spec: ViewSpec): boolean {
    if (this._definitionView !== undefined && deepEqual(spec, this._definitionView)) {
      return false;
    }
    this._definitionView = structuredClone(spec);
    this.apply(spec);
    return true;
  }

  /**
   * Apply a ViewSpec unconditionally. Computes the viewport that
   * satisfies the spec's xRange/yRange/aspect constraints
   * relative to the current plotRect, remembers the spec as the reset
   * target, and notifies listeners.
   */
  apply(spec: ViewSpec): void {
    this._resetSpec = structuredClone(spec);
    this._userNavigated = false;
    this._applied++;
    this.margins = { ...this.baseMargins };
    this.measure();
    this._aspect = spec.aspect;

    // Refresh auto-fit policy from the spec. An axis is auto-fittable
    // when it is not pinned and no aspect lock derives it from a pinned
    // one. With an aspect alone both are: the box is fitted, then one
    // side widened to the aspect (ticket 2584).
    const locked = spec.aspect !== undefined;
    this._autoFitX = spec.xRange === undefined && !(locked && spec.yRange !== undefined);
    this._autoFitY = spec.yRange === undefined && !(locked && spec.xRange !== undefined);

    this._viewport = this.viewportForSpec(spec);
    // Fold in any existing layer reports — so a double-click 'reset'
    // returns to the auto-fit window, not the rect-aspect fallback.
    this.applyLayerExtents();
    this.notify();
  }

  /**
   * A layer reports its natural data extent. Stored per-layer; the
   * View re-derives auto-fittable axes from the union of all reports.
   * Pass `null` (or omit both fields) to clear a layer's report.
   *
   * Layers should call this after their data changes (e.g.
   * Function1DLayer after each resample). On `destroy`, layers must
   * call `clearExtent(this)` so a removed layer's data doesn't keep
   * pinning the auto-fit.
   */
  reportExtent(layerKey: object, extent: LayerExtent | null): void {
    if (this._unfitted.has(layerKey)) return;
    if (!extent || (extent.xRange === undefined && extent.yRange === undefined)) {
      this._layerExtents.delete(layerKey);
    } else {
      this._layerExtents.set(layerKey, extent);
    }
    if (this.applyLayerExtents()) this.notify();
  }

  /**
   * D50 F6 (ticket 1302): whether a layer's reports count toward the fit.
   * A drawing placed by the window must not: fitting the window to it
   * would move it and fit again, growing the window every frame. An
   * unfitted layer's report is dropped, now and later.
   */
  setFitted(layerKey: object, fitted: boolean): void {
    if (fitted) {
      this._unfitted.delete(layerKey);
      return;
    }
    this._unfitted.add(layerKey);
    if (!this._layerExtents.delete(layerKey)) return;
    // A new layer reports as it is built, before the plot can mark it, so
    // its report may already have moved the window: refit without it,
    // or, with no report left, return the fitted axes to the default.
    if (this._layerExtents.size > 0) {
      if (this.applyLayerExtents()) this.notify();
      return;
    }
    if (this._userNavigated) return;
    const fallback = this.viewportForSpec(this._resetSpec);
    const { xRange, yRange } = this._viewport;
    const next = {
      xRange: this._autoFitX ? fallback.xRange : xRange,
      yRange: this._autoFitY ? fallback.yRange : yRange,
    };
    if (
      next.xRange[0] === xRange[0] &&
      next.xRange[1] === xRange[1] &&
      next.yRange[0] === yRange[0] &&
      next.yRange[1] === yRange[1]
    )
      return;
    this._viewport = next;
    this.notify();
  }

  /** Forget a layer's reported extent. Layers call this in destroy(). */
  clearExtent(layerKey: object): void {
    if (this._layerExtents.delete(layerKey)) {
      if (this.applyLayerExtents()) this.notify();
    }
  }

  /** Whether the range along this axis is fitted to what the layers report, not written. */
  fits(axis: 'x' | 'y'): boolean {
    return axis === 'x' ? this._autoFitX : this._autoFitY;
  }

  /** Changes when a definition's view, or a reset, is applied. */
  get applied(): number {
    return this._applied;
  }

  /** Whether a gesture has moved the view since it was last applied: no fit moves it then. */
  get navigated(): boolean {
    return this._userNavigated;
  }

  /** The axes left at the default because their data span more than a view can (ticket 2584). */
  get tooWideToFit(): readonly ('x' | 'y')[] {
    return this._tooWide;
  }

  /**
   * Re-derive auto-fittable axes from the union of layer extents.
   * Returns true when the viewport actually changed (so callers can
   * decide whether to notify). A no-op after the user pans or zooms:
   * auto-fit then only shapes the reset target.
   */
  private applyLayerExtents(): boolean {
    if (this._userNavigated) return false;
    if (!this._autoFitX && !this._autoFitY) return false;
    this._tooWide = [];
    if (this._layerExtents.size === 0) return false;

    const union = this.unionExtents();
    const fallback = this.viewportForSpec(this._resetSpec);
    const { xRange, yRange } = this._viewport;
    /** The range fitted along an axis, or undefined to leave it as it is. */
    const fit = (axis: 'x' | 'y'): [number, number] | undefined => {
      const data = axis === 'x' ? union.xRange : union.yRange;
      if (!data || !this.fits(axis)) return undefined;
      if (tooWide(data)) {
        this._tooWide = [...this._tooWide, axis];
        return axis === 'x' ? fallback.xRange : fallback.yRange;
      }
      return clampRange(padRange(data));
    };
    const x = fit('x');
    const y = fit('y');
    const next =
      this._aspect === undefined
        ? { xRange: x ?? xRange, yRange: y ?? yRange }
        : this.viewportForSpec({ xRange: x, yRange: y });
    if (
      next.xRange[0] === xRange[0] &&
      next.xRange[1] === xRange[1] &&
      next.yRange[0] === yRange[0] &&
      next.yRange[1] === yRange[1]
    )
      return false;
    this._viewport = next;
    return true;
  }

  /**
   * Union of every layer's reported extent (per axis, independently). A
   * curve reports only the values it takes over the window. Where another
   * layer moves that window, the curve keeps its part of it: the default
   * range (ticket 2584: `y = sin(x)` beside a point at x = 100).
   */
  private unionExtents(): LayerExtent {
    let xLo = Infinity,
      xHi = -Infinity,
      yLo = Infinity,
      yHi = -Infinity;
    let hasX = false,
      hasY = false;
    for (const extent of this._layerExtents.values()) {
      if (extent.xRange) {
        if (extent.xRange[0] < xLo) xLo = extent.xRange[0];
        if (extent.xRange[1] > xHi) xHi = extent.xRange[1];
        hasX = true;
      }
      if (extent.yRange) {
        if (extent.yRange[0] < yLo) yLo = extent.yRange[0];
        if (extent.yRange[1] > yHi) yHi = extent.yRange[1];
        hasY = true;
      }
    }
    const reports = [...this._layerExtents.values()];
    if ((hasX && reports.some(e => !e.xRange)) || (hasY && reports.some(e => !e.yRange))) {
      const base = this.viewportForSpec({});
      if (hasX && reports.some(e => !e.xRange)) {
        xLo = Math.min(xLo, base.xRange[0]);
        xHi = Math.max(xHi, base.xRange[1]);
      }
      if (hasY && reports.some(e => !e.yRange)) {
        yLo = Math.min(yLo, base.yRange[0]);
        yHi = Math.max(yHi, base.yRange[1]);
      }
    }
    return {
      xRange: hasX ? [xLo, xHi] : undefined,
      yRange: hasY ? [yLo, yHi] : undefined,
    };
  }

  /**
   * The window a ViewSpec describes against the current plot rect.
   *
   * With an aspect lock and both ranges (tickets 0191, 0313), the
   * region `xRange × yRange` is *contained*: the range that is too
   * tight for the rect's shape at that aspect widens about its center,
   * and neither shrinks — matplotlib's `adjustable='datalim'`. Without
   * an aspect lock both ranges are used as given (the window stretches
   * to the rect). A missing range is derived from the other and the
   * rect, centered on 0; with neither, the window is 2 wide about 0.
   */
  private viewportForSpec(spec: ViewSpec): Viewport {
    const xRange = spec.xRange && clampRange(spec.xRange);
    const yRange = spec.yRange && clampRange(spec.yRange);
    const center: [number, number] = [
      xRange ? (xRange[0] + xRange[1]) / 2 : 0,
      yRange ? (yRange[0] + yRange[1]) / 2 : 0,
    ];
    const specWidth = xRange ? xRange[1] - xRange[0] : undefined;
    const specHeight = yRange ? yRange[1] - yRange[0] : undefined;
    let xWidth: number;
    let yHeight: number;

    if (specWidth !== undefined && specHeight !== undefined) {
      xWidth = specWidth;
      yHeight = specHeight;
      if (this._aspect !== undefined && this._plotRect.width > 0 && this._plotRect.height > 0) {
        const yForX = this.deriveOtherExtent('y', xWidth);
        if (yForX >= yHeight) yHeight = yForX;
        else xWidth = this.deriveOtherExtent('x', yHeight);
      }
    } else if (specWidth !== undefined) {
      xWidth = specWidth;
      yHeight = this.deriveOtherExtent('y', xWidth);
    } else if (specHeight !== undefined) {
      yHeight = specHeight;
      xWidth = this.deriveOtherExtent('x', yHeight);
    } else {
      xWidth = 2;
      yHeight = this.deriveOtherExtent('y', xWidth);
    }

    // A range used as given is returned as written, not rebuilt from its
    // center and width (which can round).
    return {
      xRange:
        xRange && xWidth === specWidth
          ? xRange
          : clampRange([center[0] - xWidth / 2, center[0] + xWidth / 2]),
      yRange:
        yRange && yHeight === specHeight
          ? yRange
          : clampRange([center[1] - yHeight / 2, center[1] + yHeight / 2]),
    };
  }

  /**
   * Compute the missing x or y extent from the other, the plotRect
   * aspect, and the aspect lock. With aspect=1 (conformal), the data
   * extent in one axis equals the other extent times the rect's pixel
   * aspect. Without an aspect lock, defaults to matching the other
   * extent (no stretching).
   */
  private deriveOtherExtent(which: 'x' | 'y', given: number): number {
    const rectAspect = this._plotRect.width / this._plotRect.height;
    if (this._aspect === undefined) {
      // Free aspect: pick a sane default — match the rect's own aspect
      // so circles look like circles by default. Users who want
      // independent ranges should specify both xRange and yRange.
      return which === 'y' ? given / rectAspect : given * rectAspect;
    }
    // aspect = pixels-per-y-unit / pixels-per-x-unit
    //       = (rect.h / yHeight) / (rect.w / xWidth)
    //       = (xWidth * rect.h) / (yHeight * rect.w)
    // ⇒ yHeight = (xWidth * rect.h) / (aspect * rect.w)
    if (which === 'y') {
      return (given * this._plotRect.height) / (this._aspect * this._plotRect.width);
    }
    return (given * this._aspect * this._plotRect.width) / this._plotRect.height;
  }

  /** The gutters around the plot rect, CSS pixels. */
  getMargins(): ViewMargins {
    return { ...this.margins };
  }

  /**
   * Set the gutters around the plot rect (ticket 0451: they follow the
   * axis text size). A change re-measures as a resize does, so an
   * aspect lock is kept; the same margins again do nothing. `leftFor`
   * gives the left margin a y range needs, which is used where it is more
   * than `margins.left` (ticket 2458) and kept up to date as the view moves.
   */
  setMargins(margins: ViewMargins, leftFor: LeftMarginFor | null = null): void {
    const m = this.baseMargins;
    this.leftFor = leftFor;
    if (
      m.left === margins.left &&
      m.right === margins.right &&
      m.top === margins.top &&
      m.bottom === margins.bottom &&
      this.neededLeft() === this.margins.left
    ) {
      return;
    }
    this.baseMargins = { ...margins };
    this.remeasure();
  }

  /** The left margin for the y labels of the viewport now. */
  private neededLeft(): number {
    const base = this.baseMargins.left;
    const { width, height } = this._plotRect;
    if (!this.leftFor || !(width > 0) || !(height > 0)) return base;
    return Math.max(base, this.leftFor(this._viewport.yRange, height, this._cssWidth));
  }

  /**
   * Give the y labels their left margin. With an aspect lock a new margin
   * changes the y range, and so the labels: after the first change the
   * margin only grows, so this ends.
   */
  private fitLeftMargin(): void {
    let left = this.neededLeft();
    for (let i = 0; i < 4 && left !== this.margins.left; i++) {
      this.margins = { ...this.margins, left };
      this.layOut();
      this.refitAspect();
      left = Math.max(left, this.neededLeft());
    }
  }

  /** Refresh container measurements + plotRect. Called on resize. */
  measure(): void {
    const fixed = this.fixedSize;
    if (fixed) {
      this._cssWidth = fixed.width;
      this._cssHeight = fixed.height;
      // Still never past the largest texture the device has (ticket 2606).
      this._dpr = Math.min(
        fixed.pixelRatio,
        this.maxCanvasPx / Math.max(fixed.width, fixed.height)
      );
      this.layOut();
      return;
    }
    const size = containerSize(this.container);
    this._cssWidth = size.width;
    this._cssHeight = size.height;
    this._dpr = canvasPixelRatio(this._cssWidth, this._cssHeight, this.maxCanvasPx);
    this.layOut();
  }

  /** The plot rect the margins leave in the canvas. */
  private layOut(): void {
    this._plotRect = {
      x: this.margins.left,
      y: this.margins.top,
      width: this._cssWidth - this.margins.left - this.margins.right,
      height: this._cssHeight - this.margins.top - this.margins.bottom,
    };
  }

  /**
   * Resize-time refresh: re-measure the container, and — if an aspect
   * lock is in effect — re-derive the window so the rendered plot stays
   * conformal under the new plot rect. Until the user pans or zooms,
   * the applied spec is re-derived against the new rect, so the region
   * it names stays in view (ticket 0191: with both extents, the region
   * is contained). After a pan or zoom the viewport's *center* and
   * *x extent* are preserved (so the user's pan/zoom state isn't
   * thrown away) and `yRange` is re-derived. Listeners are notified.
   *
   * Without aspect adjustment, a window resize with a square data-space
   * window would stretch into a rectangle on a non-square plot rect —
   * the plot would visually distort even though the math is consistent.
   */
  remeasure(): void {
    this.margins = { ...this.baseMargins };
    this.measure();
    this.refitAspect();
    // Layer-driven auto-fit re-applies on resize too: a container that
    // grows taller shouldn't change the auto-fitted yRange (the data
    // didn't change), only the pixel mapping.
    this.applyLayerExtents();
    this.notify();
  }

  /** With an aspect lock, the window for the plot rect as it is now. */
  private refitAspect(): void {
    if (
      this._aspect !== undefined &&
      this._plotRect.width > 0 &&
      this._plotRect.height > 0 &&
      !this._userNavigated
    ) {
      this._viewport = this.viewportForSpec(this._resetSpec);
    } else if (
      this._aspect !== undefined &&
      this._plotRect.width > 0 &&
      this._plotRect.height > 0
    ) {
      const [xLo, xHi] = this._viewport.xRange;
      const [yLo, yHi] = this._viewport.yRange;
      const cx = (xLo + xHi) / 2;
      const cy = (yLo + yHi) / 2;
      const xWidth = xHi - xLo;
      // yHeight = (xWidth * rect.h) / (aspect * rect.w)
      const yHeight = (xWidth * this._plotRect.height) / (this._aspect * this._plotRect.width);
      this._viewport = {
        xRange: [cx - xWidth / 2, cx + xWidth / 2],
        yRange: clampRange([cy - yHeight / 2, cy + yHeight / 2]),
      };
    }
  }

  /** Pan by canvas-pixel deltas. */
  pan(dxPx: number, dyPx: number): void {
    this._viewport = panViewportPx(this._viewport, dxPx, dyPx, this._plotRect);
    this._userNavigated = true;
    this.notify();
  }

  /**
   * Zoom around a canvas-pixel anchor. A zoom step that changes the y
   * labels' width changes the left margin, and so the plot rect the
   * anchor was read with: the ranges are then moved (a translation, so
   * the scales and an aspect lock hold) to put the anchor's data point
   * back under its pixel. Without that each such step left it a
   * margin's change away, and every later step multiplied the distance
   * (ticket 2572).
   */
  zoomAt(factor: number, anchorPx: number, anchorPy: number): void {
    const [ax, ay] = canvasToData(anchorPx, anchorPy, this._viewport, this._plotRect);
    this._viewport = zoomViewportAt(this._viewport, factor, anchorPx, anchorPy, this._plotRect);
    this._userNavigated = true;
    const before = this._plotRect;
    this.fitLeftMargin();
    const rect = this._plotRect;
    if (rect.x !== before.x || rect.width !== before.width || rect.height !== before.height) {
      for (let i = 0; i < 4; i++) {
        const [nx, ny] = canvasToData(anchorPx, anchorPy, this._viewport, this._plotRect);
        const dx = ax - nx;
        const dy = ay - ny;
        if (!Number.isFinite(dx) || !Number.isFinite(dy) || (dx === 0 && dy === 0)) break;
        const { xRange, yRange } = this._viewport;
        this._viewport = {
          xRange: [xRange[0] + dx, xRange[1] + dx],
          yRange: [yRange[0] + dy, yRange[1] + dy],
        };
        // Moving the y range can change its labels once more.
        const was = this.margins.left;
        this.fitLeftMargin();
        if (this.margins.left === was) break;
      }
    }
    for (const fn of this.listeners) fn();
  }

  /**
   * Pan one axis by a canvas-pixel delta along it (ticket 0452). A
   * translation keeps the scale, so an aspect lock still holds.
   */
  panAxis(axis: 'x' | 'y', dPx: number): void {
    this._viewport = panViewportAxisPx(this._viewport, axis, dPx, this._plotRect);
    this._userNavigated = true;
    this.notify();
  }

  /**
   * Zoom one axis about a canvas-pixel anchor (ticket 0452). With an
   * aspect lock (`view.aspect`) this does nothing and returns false: a
   * definition that asked for equal scales keeps them (the rule (a) of
   * ticket 0452; the gestures fall back, see `interactions.ts`).
   */
  zoomAxisAt(axis: 'x' | 'y', factor: number, anchorPx: number, anchorPy: number): boolean {
    if (this._aspect !== undefined) return false;
    this._viewport = zoomViewportAxisAt(
      this._viewport,
      axis,
      factor,
      anchorPx,
      anchorPy,
      this._plotRect
    );
    this._userNavigated = true;
    this.notify();
    return true;
  }

  /**
   * Reset to the most recent definition `view`. The spec is re-derived
   * against the current plot rect and layer extents, so a reset after a
   * resize or a data change lands on the view that spec describes now,
   * auto-fitted axes included.
   */
  reset(): void {
    this.apply(this._resetSpec);
  }

  /**
   * Data-space → clip-space transform for the current viewport and
   * plot rect, as a 16-float column-major mat4 ready for a shader
   * uniform. Recomputed on each call — grab it inside a frame callback
   * (or after a view notification), not once at setup.
   *
   * This is the interaction-synced "view matrix" of the custom-layer
   * escape hatch (ADR D14). 2D today; when the View grows a camera for
   * 3D navigation this becomes the combined view-projection matrix.
   */
  dataToClipMatrix(): Float32Array {
    return dataToClipMatrix(this._viewport, this._plotRect, this._cssWidth, this._cssHeight);
  }

  /**
   * CSS-pixel-space (top-left origin, y-down) → clip-space transform
   * as a 16-float column-major mat4. For overlays that position in
   * pixels (labels, markers) rather than data units.
   */
  pixelToClipMatrix(): Float32Array {
    return pixelToClipMatrix(this._cssWidth, this._cssHeight);
  }

  /**
   * The live view in definition form (ADR D28, ticket 0043): the
   * current window as `x-range` and `y-range` (ticket 0313), plus the
   * `aspect`, `axes` and `complex` of the view last applied. Passing it
   * back as a definition's `view` reproduces this window: with both
   * ranges given, `apply` uses them as they are (with an aspect lock it
   * contains them, and this window already has that aspect).
   *
   * `requested` (ticket 2864): a range the view last applied gave is
   * written as it was given, until the reader pans or zooms. With an
   * aspect lock the window is wider than what was asked for, by an
   * amount that depends on the plot's size; the request is what a saved
   * definition must keep.
   */
  toDefinition(requested = false): ViewDefinition {
    const asked = requested && !this._userNavigated ? this._resetSpec : {};
    const [xLo, xHi] = asked.xRange ?? this._viewport.xRange;
    const [yLo, yHi] = asked.yRange ?? this._viewport.yRange;
    const out: ViewDefinition = { 'x-range': [xLo, xHi], 'y-range': [yLo, yHi] };
    const { aspect, axes, complex } = this._resetSpec;
    if (aspect !== undefined) out.aspect = aspect;
    if (axes !== undefined) out.axes = [axes[0], axes[1]];
    if (complex !== undefined) out.complex = complex;
    return out;
  }

  /** Subscribe to viewport / plotRect changes. Returns an unsubscribe. */
  subscribe(listener: ViewListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    this.fitLeftMargin();
    for (const fn of this.listeners) fn();
  }
}

/**
 * Structural equality for JSON-like values. An object key whose value is
 * `undefined` counts as absent, so `{ aspect: undefined }` equals `{}`.
 */
function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(ra), ...Object.keys(rb)]);
  for (const k of keys) {
    if (!deepEqual(ra[k], rb[k])) return false;
  }
  return true;
}

/**
 * Pad a data range by 5% on each side so a tightly-fit curve doesn't
 * graze the plot rect's edge. A constant's range (`AUTO_FIT_CONSTANT`)
 * gets a minimum half-range so the line doesn't collapse to a
 * degenerate band.
 */
export function padRange(r: [number, number]): [number, number] {
  const span = r[1] - r[0];
  const size = Math.max(Math.abs(r[0]), Math.abs(r[1]));
  const rounding = span < AUTO_FIT_MIN_SPAN && !(span > AUTO_FIT_CONSTANT * size);
  if (rounding || span < VIEW_MIN_SPAN) {
    const center = r[0] / 2 + r[1] / 2;
    const half = Math.max(AUTO_FIT_MIN_HALF_RANGE, size * AUTO_FIT_MIN_RELATIVE);
    return [center - half, center + half];
  }
  const pad = span * AUTO_FIT_PAD_FRACTION;
  return [r[0] - pad, r[1] + pad];
}
