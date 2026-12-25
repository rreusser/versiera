/**
 * Clicks and hovering for selection (D59 P3, ticket 2314): which pointer
 * events are a click (or a tap) and where the pointer is. A click is a
 * press and a release of one pointer that moved less than
 * `CLICK_SLOP_PX` in between, so a click that ends a pan, a pinch or a
 * point drag is none (a point drag selects its point by itself, ticket
 * 2668). Pan, zoom and point drags are `interactions.ts`'s
 * and are not changed: this only listens.
 */

/** How far a press may move and still be a click, CSS px. */
export const CLICK_SLOP_PX = 4;

export interface PointerSelectHooks {
  /** A click or tap at (x, y), canvas CSS pixels; `touch` for a finger or a pen. */
  click(x: number, y: number, touch: boolean): void;
  /** The pointer moved to (x, y) over the canvas, canvas CSS pixels; `touch` as for a click. */
  move(x: number, y: number, touch: boolean): void;
  /** The pointer left the canvas; a finger that lifts leaves it too. */
  leave(touch: boolean): void;
}

interface Press {
  pointerId: number;
  x: number;
  y: number;
  /** Moved past the slop, or a second pointer went down: no click. */
  spoiled: boolean;
  touch: boolean;
}

/**
 * Listen on `canvas` for clicks and pointer moves; returns the function
 * that stops listening.
 */
export function attachPointerSelect(
  canvas: HTMLCanvasElement,
  hooks: PointerSelectHooks
): () => void {
  let press: Press | null = null;
  const down = new Set<number>();
  const at = (e: PointerEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const onDown = (e: PointerEvent) => {
    down.add(e.pointerId);
    if (down.size > 1) {
      if (press) press.spoiled = true;
      return;
    }
    if (e.button !== 0) return;
    const [x, y] = at(e);
    press = { pointerId: e.pointerId, x, y, spoiled: false, touch: e.pointerType !== 'mouse' };
  };
  const onMove = (e: PointerEvent) => {
    const [x, y] = at(e);
    if (press && e.pointerId === press.pointerId) {
      if (Math.hypot(x - press.x, y - press.y) > CLICK_SLOP_PX) press.spoiled = true;
    }
    hooks.move(x, y, e.pointerType !== 'mouse');
  };
  const onUp = (e: PointerEvent) => {
    down.delete(e.pointerId);
    const p = press;
    if (!p || e.pointerId !== p.pointerId) return;
    press = null;
    const [x, y] = at(e);
    if (p.spoiled || Math.hypot(x - p.x, y - p.y) > CLICK_SLOP_PX) return;
    hooks.click(x, y, p.touch);
  };
  const onCancel = (e: PointerEvent) => {
    down.delete(e.pointerId);
    if (press && e.pointerId === press.pointerId) press = null;
  };
  const onLeave = (e: PointerEvent) => hooks.leave(e.pointerType !== 'mouse');
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onCancel);
  canvas.addEventListener('pointerleave', onLeave);
  return () => {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onCancel);
    canvas.removeEventListener('pointerleave', onLeave);
  };
}
