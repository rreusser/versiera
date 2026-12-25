/**
 * attachInteractions — wire pan/zoom/reset gestures from a canvas to a
 * View, replacing the ~30-line mouse-handler block that every
 * hand-written demo used to carry.
 *
 * Each interaction in the list maps to a small handler installation;
 * gestures combine cleanly (pan and zoom can both be active). The
 * returned function tears down all listeners; the Plot calls it on
 * `destroy()` and re-runs `attachInteractions` whenever the spec's
 * `interactions` field changes.
 *
 * Axis bands (ticket 0452). The gutters the tick labels draw in are
 * bands (`axisBandAt`, `render/axes/layout.ts`): below the plot for x,
 * left of it for y. In a band:
 *
 *   - a drag pans that axis only (part of `pan`);
 *   - a shift-drag scales that axis only, about the point where the
 *     drag started: right (x) or up (y) zooms in (part of `zoom`);
 *   - the wheel zooms that axis only, about the pointer (part of `zoom`).
 *
 * With an aspect lock (`view.aspect`) one-axis scaling would break the
 * equal scales the definition asked for, so it is off (ticket 0452's
 * rule (a)): a shift-drag in a band pans that axis, and the wheel zooms
 * both axes as it does elsewhere. A one-axis pan keeps the scale, so it
 * stays on.
 *
 * Pointer events, so a one-finger touch drag pans (the whole plot, or
 * one axis from a band) like a mouse drag. Two fingers pinch (ticket
 * 0459, part of `zoom`):
 *
 *   - a pinch zooms both axes by the ratio of the finger distances,
 *     about the fingers' midpoint, and pans with the midpoint;
 *   - a pinch whose first finger went down in a band scales that axis
 *     only, by the ratio of the distances along it (and pans it with
 *     the midpoint); under an aspect lock (rule (a)) it zooms both axes;
 *   - lifting one finger continues as a one-finger drag from where that
 *     finger is (a band pinch as that axis's pan), so nothing jumps.
 *
 * Further fingers are ignored. `touch-action: none` is set on the canvas
 * only, so the page still scrolls and zooms outside it.
 *
 * The bands show as a resize cursor and a faint highlight on hover. The
 * highlight is a DOM element over the canvas, not GPU drawing, so
 * hovering builds and redraws nothing.
 *
 * Draggable points (ticket 0494). With `drag` hooks, a pointer that goes
 * down on a point the hooks `pick` drags that point instead of panning:
 * each move asks the hooks to put the point under the pointer (keeping
 * the offset at which it was grabbed, so it does not jump), and the
 * hooks set the sliders it reads. A second finger during a point drag is
 * ignored (no pinch), and a double-click on a point does not reset the
 * view. Hovering a point shows the cursor `pick` gives. The hooks work
 * without `pan` and `zoom` too: the Plot passes them only when some
 * point is draggable, so a static figure with none still attaches
 * nothing and keeps the page's touch scrolling.
 */

import type { View } from './view.js';
import { axisBandAt, axisBandRect, type AxisBand } from './axes/layout.js';

/**
 * A gesture the plot answers. The definition schema's `interactions`
 * entries (`declarative/spec.ts`) are these names; the renderer declares
 * them itself so it imports nothing from the declarative side (ticket 0079).
 * The axis-band gestures are part of `pan` and `zoom` (ticket 0452).
 */
export type Interaction = 'pan' | 'zoom' | 'reset';

export interface AttachOptions {
  view: View;
  canvas: HTMLCanvasElement;
  /** Notify on user-driven view changes; usually `plot.scheduleRender()`. */
  onChange: () => void;
  /** Ticket 0494: the points a drag moves. */
  drag?: PointDragHooks;
}

/** What a pointer at a point picks (ticket 0494). */
export interface PointPick {
  /** Opaque to the gesture code: handed back to `move`. */
  target: unknown;
  /** The point's center, canvas CSS pixels. */
  x: number;
  y: number;
  /** The hover cursor over it. */
  cursor: string;
}

/** Hooks that make points draggable (ticket 0494). */
export interface PointDragHooks {
  /** The draggable point under (x, y), canvas CSS pixels, or null. */
  pick(x: number, y: number, touch: boolean): PointPick | null;
  /** Put `target`'s point at (x, y), canvas CSS pixels, as near as its sliders allow. */
  move(target: unknown, x: number, y: number): void;
  /** The drag ended: the pointer was released or cancelled (ticket 2691). */
  end?(): void;
}

/** D27: a definition without `interactions` gets all three. */
export const DEFAULT_INTERACTIONS: readonly Interaction[] = ['pan', 'zoom', 'reset'];

/** Wheel delta (pixels) to zoom factor: `exp(-deltaY * WHEEL_RATE)`. */
const WHEEL_RATE = 0.0015;
/** Shift-drag in a band: `exp(dragPx * DRAG_ZOOM_RATE)`, so 100 px is ×2.7. */
const DRAG_ZOOM_RATE = 0.01;

/**
 * A pinch scales only while the fingers are at least this far apart
 * (along the axis, for a one-axis pinch): nearer, the ratio of two small
 * distances jumps, and crossed fingers would flip it through zero.
 */
const MIN_PINCH_PX = 8;

/** The band's hover cursor. */
const BAND_CURSOR: Record<AxisBand, string> = { x: 'ew-resize', y: 'ns-resize' };

type Drag =
  | {
      mode: 'point';
      pointerId: number;
      lastX: number;
      lastY: number;
      target: unknown;
      /** The point's center minus the pointer at the grab, CSS px. */
      offsetX: number;
      offsetY: number;
    }
  | { mode: 'pan'; pointerId: number; lastX: number; lastY: number }
  | { mode: 'axis-pan'; axis: AxisBand; pointerId: number; lastX: number; lastY: number }
  | {
      mode: 'axis-zoom';
      axis: AxisBand;
      pointerId: number;
      lastX: number;
      lastY: number;
      /** The drag's start, canvas CSS pixels: the fixed point of the scaling. */
      anchorX: number;
      anchorY: number;
    }
  | {
      mode: 'pinch';
      /** Null: both axes. Otherwise the band the first finger went down in. */
      axis: AxisBand | null;
      ids: [number, number];
    };

/** A pointer that went down on the canvas, at its latest client position. */
interface Pointer {
  x: number;
  y: number;
}

/** Attach the requested interactions; returns a teardown function. */
export function attachInteractions(
  interactions: readonly Interaction[],
  options: AttachOptions
): () => void {
  const teardowns: Array<() => void> = [];
  const enabled = new Set(interactions);
  const { view, canvas, onChange } = options;
  const pan = enabled.has('pan');
  const zoom = enabled.has('zoom');
  const points = options.drag;
  /** Ticket 0494: the latest pointer down was on a point, so a double-click there does not reset. */
  let downOnPoint = false;

  /** A client point in canvas CSS pixels. */
  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  // The bands belong to pan and zoom; with only point drags they are inert.
  const bandAt = (x: number, y: number): AxisBand | null =>
    pan || zoom ? axisBandAt(x, y, view.plotRect, view.cssWidth, view.cssHeight) : null;

  if (pan || zoom || points) {
    const highlight = createHighlight(canvas);
    if (highlight) teardowns.push(() => highlight.remove());
    const idleCursor = pan ? 'grab' : '';
    let drag: Drag | null = null;
    let hovered: AxisBand | null = null;

    /** Cursor and highlight for the band under the pointer (null: none). */
    const showBand = (band: AxisBand | null): void => {
      hovered = band;
      if (!drag) canvas.style.cursor = band ? BAND_CURSOR[band] : idleCursor;
      if (!highlight) return;
      if (!band) {
        highlight.style.display = 'none';
        return;
      }
      const r = axisBandRect(band, view.plotRect, view.cssWidth, view.cssHeight);
      Object.assign(highlight.style, {
        display: 'block',
        left: `${canvas.offsetLeft + r.x}px`,
        top: `${canvas.offsetTop + r.y}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
    };

    /** Hover at (x, y), canvas CSS px: a point's cursor, else the band's. */
    const hoverAt = (x: number, y: number): void => {
      const hit = points?.pick(x, y, false);
      if (hit) {
        showBand(null);
        canvas.style.cursor = hit.cursor;
        return;
      }
      showBand(bandAt(x, y));
    };

    canvas.style.cursor = idleCursor;
    canvas.style.touchAction = 'none';
    // A drag selects no text of the page. Not by canceling `pointerdown`:
    // that also stops the `mousedown` that takes focus from a text box
    // (ticket 2521). Safari has only the prefixed name.
    canvas.style.userSelect = 'none';
    canvas.style.webkitUserSelect = 'none';

    /** Pointers down on the canvas (button 0), by id, in the order they went down. */
    const pointers = new Map<number, Pointer>();
    /** The band the first of the current pointers went down in. */
    let firstBand: AxisBand | null = null;

    const capture = (id: number): void => {
      // Keep the drag when the pointer leaves the canvas. Capture throws
      // for a pointer that is no longer active; the drag works without it.
      try {
        canvas.setPointerCapture?.(id);
      } catch {
        // ignore
      }
    };

    /** The one-finger drag that pointer `id` starts (or continues) at (cx, cy). */
    const singleDrag = (
      id: number,
      cx: number,
      cy: number,
      band: AxisBand | null,
      shiftKey: boolean
    ): Drag | null => {
      const at = { pointerId: id, lastX: cx, lastY: cy };
      if (band) {
        // Rule (a): no one-axis scaling under an aspect lock; the
        // shift-drag pans the axis instead.
        const canScale = zoom && view.aspect === undefined;
        if (shiftKey && canScale) {
          const [x, y] = local({ clientX: cx, clientY: cy });
          return { mode: 'axis-zoom', axis: band, anchorX: x, anchorY: y, ...at };
        }
        if (pan || (shiftKey && zoom)) return { mode: 'axis-pan', axis: band, ...at };
        return null;
      }
      return pan ? { mode: 'pan', ...at } : null;
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (pointers.has(e.pointerId)) {
        // Its up was never seen (released off the canvas uncaptured):
        // what we hold is stale.
        pointers.clear();
        drag = null;
      }
      if (pointers.size >= 2) return; // a third finger is ignored
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      capture(e.pointerId);
      if (pointers.size === 1) {
        const [x, y] = local(e);
        const hit = points?.pick(x, y, e.pointerType === 'touch') ?? null;
        downOnPoint = hit !== null;
        if (hit) {
          // Ticket 0494: the point takes the drag; the plot does not pan.
          firstBand = null;
          showBand(null);
          drag = {
            mode: 'point',
            pointerId: e.pointerId,
            lastX: e.clientX,
            lastY: e.clientY,
            target: hit.target,
            offsetX: hit.x - x,
            offsetY: hit.y - y,
          };
          canvas.style.cursor = 'grabbing';
          return;
        }
        firstBand = bandAt(x, y);
        drag = singleDrag(e.pointerId, e.clientX, e.clientY, firstBand, e.shiftKey);
        if (drag?.mode === 'pan') canvas.style.cursor = 'grabbing';
      } else {
        // The second finger: a pinch, if zoom is on; otherwise the first
        // finger keeps driving its drag. A point drag keeps it too.
        if (!zoom || drag?.mode === 'point') return;
        const ids = [...pointers.keys()] as [number, number];
        const oneAxis = firstBand !== null && view.aspect === undefined;
        drag = { mode: 'pinch', axis: oneAxis ? firstBand : null, ids };
        e.preventDefault();
      }
    };

    /** One pinch step: the fingers moved from `a0`, `b0` to `a1`, `b1` (client px). */
    const pinchStep = (
      axis: AxisBand | null,
      a0: Pointer,
      b0: Pointer,
      a1: Pointer,
      b1: Pointer
    ): void => {
      const r = canvas.getBoundingClientRect();
      const mx = (a1.x + b1.x) / 2;
      const my = (a1.y + b1.y) / 2;
      const dmx = mx - (a0.x + b0.x) / 2;
      const dmy = my - (a0.y + b0.y) / 2;
      // Pan with the midpoint, then scale about where it is now: the data
      // point under the old midpoint stays under the new one.
      if (axis === null) {
        if (dmx !== 0 || dmy !== 0) view.pan(dmx, dmy);
        const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y);
        const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
        if (d0 >= MIN_PINCH_PX && d1 >= MIN_PINCH_PX && d1 !== d0) {
          view.zoomAt(d1 / d0, mx - r.left, my - r.top);
        }
      } else {
        const along = (p: Pointer, q: Pointer) => Math.abs(axis === 'x' ? q.x - p.x : q.y - p.y);
        const dm = axis === 'x' ? dmx : dmy;
        if (dm !== 0) view.panAxis(axis, dm);
        const d0 = along(a0, b0);
        const d1 = along(a1, b1);
        if (d0 >= MIN_PINCH_PX && d1 >= MIN_PINCH_PX && d1 !== d0) {
          view.zoomAxisAt(axis, d1 / d0, mx - r.left, my - r.top);
        }
      }
    };

    const onMove = (e: PointerEvent) => {
      const p = pointers.get(e.pointerId);
      if (!p) {
        if (!drag && e.pointerType === 'mouse') {
          const [x, y] = local(e);
          hoverAt(x, y);
        }
        return;
      }
      if (drag?.mode === 'pinch') {
        const [ia, ib] = drag.ids;
        const a0 = pointers.get(ia)!;
        const b0 = pointers.get(ib)!;
        const next: Pointer = { x: e.clientX, y: e.clientY };
        if (next.x === p.x && next.y === p.y) return;
        const a1 = e.pointerId === ia ? next : a0;
        const b1 = e.pointerId === ib ? next : b0;
        pinchStep(drag.axis, a0, b0, a1, b1);
        pointers.set(e.pointerId, next);
        onChange();
        return;
      }
      p.x = e.clientX;
      p.y = e.clientY;
      if (!drag || e.pointerId !== drag.pointerId) return;
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      if (dx === 0 && dy === 0) return;
      if (drag.mode === 'point') {
        // The hooks set the sliders; `setValue` schedules the redraw.
        const [x, y] = local(e);
        points?.move(drag.target, x + drag.offsetX, y + drag.offsetY);
        return;
      }
      if (drag.mode === 'pan') {
        view.pan(dx, dy);
      } else if (drag.mode === 'axis-pan') {
        view.panAxis(drag.axis, drag.axis === 'x' ? dx : dy);
      } else {
        // Each step zooms about the same anchor, so the steps compose
        // into one zoom by exp(rate × total drag).
        const d = drag.axis === 'x' ? dx : -dy;
        view.zoomAxisAt(drag.axis, Math.exp(d * DRAG_ZOOM_RATE), drag.anchorX, drag.anchorY);
      }
      onChange();
    };

    const onUp = (e: PointerEvent) => {
      if (!pointers.delete(e.pointerId)) return;
      try {
        canvas.releasePointerCapture?.(e.pointerId);
      } catch {
        // ignore: not captured
      }
      if (drag?.mode === 'pinch') {
        // The finger left down continues as a one-finger drag from where
        // it is now, so the view does not jump.
        const [rest] = [...pointers.entries()];
        drag = rest ? singleDrag(rest[0], rest[1].x, rest[1].y, drag.axis, false) : null;
        if (drag?.mode === 'pan') canvas.style.cursor = 'grabbing';
        if (drag) return;
      } else if (drag && e.pointerId === drag.pointerId) {
        const point = drag.mode === 'point';
        drag = null;
        if (point) points?.end?.();
      } else if (drag) {
        return;
      }
      if (pointers.size > 0) return;
      if (e.pointerType === 'mouse') {
        const [x, y] = local(e);
        hoverAt(x, y);
      } else {
        showBand(null);
      }
    };

    const onLeave = () => {
      if (!drag && hovered) showBand(null);
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    teardowns.push(() => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.style.cursor = '';
    });
  }

  if (zoom) {
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * WHEEL_RATE);
      const [x, y] = local(e);
      const band = bandAt(x, y);
      // Over a band, that axis alone; under an aspect lock (rule (a))
      // `zoomAxisAt` declines and both axes zoom as elsewhere.
      if (!band || !view.zoomAxisAt(band, factor, x, y)) view.zoomAt(factor, x, y);
      onChange();
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    teardowns.push(() => canvas.removeEventListener('wheel', onWheel));
  }

  if (enabled.has('reset')) {
    const onDbl = () => {
      if (downOnPoint) return;
      view.reset();
      onChange();
    };
    canvas.addEventListener('dblclick', onDbl);
    teardowns.push(() => canvas.removeEventListener('dblclick', onDbl));
  }

  return () => {
    for (const fn of teardowns) fn();
  };
}

/**
 * The band highlight: an element over the canvas that takes no pointer
 * events. Its parent is made a containing block if it is not one. Null
 * without a DOM (tests, workers).
 */
function createHighlight(canvas: HTMLCanvasElement): HTMLElement | null {
  const parent = canvas.parentElement;
  if (typeof document === 'undefined' || !parent) return null;
  if (typeof getComputedStyle === 'function' && getComputedStyle(parent).position === 'static') {
    parent.style.position = 'relative';
  }
  const el = document.createElement('div');
  el.className = 'versiera-axis-band';
  el.setAttribute('aria-hidden', 'true');
  // Mid-gray at low alpha reads on both themes' backgrounds.
  el.style.cssText =
    'position:absolute;display:none;pointer-events:none;' +
    'background:rgba(128,128,128,0.14);border-radius:3px;';
  parent.appendChild(el);
  return el;
}
