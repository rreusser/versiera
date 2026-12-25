/**
 * The pointer's host values (ticket 1391): where the pointer is, whether
 * it is over the plot area, and whether it is pressed. This only listens;
 * pan, zoom, point drags and selection are not changed.
 *
 * - `over`: a mouse or pen is over the plot area, or a finger is down on it.
 * - `pressed`: the primary button or a finger is down, whatever gesture
 *   it starts (pan, a point drag). A press that started on the plot area
 *   stays pressed when the pointer leaves it, until its release.
 * - `x`, `y`: the last position over the plot area or of a press, canvas
 *   CSS pixels; `null` until the pointer has first entered.
 */

export interface PointerState {
  x: number;
  y: number;
  over: boolean;
  pressed: boolean;
}

export interface PointerHostHooks {
  /** Whether (x, y), canvas CSS pixels, is in the plot area. */
  inside(x: number, y: number): boolean;
  /** The state changed. */
  change(state: Readonly<PointerState>): void;
}

/**
 * Listen on `canvas` for the pointer's state; returns the function that
 * stops listening.
 */
export function attachPointerHost(canvas: HTMLCanvasElement, hooks: PointerHostHooks): () => void {
  const state: PointerState = { x: NaN, y: NaN, over: false, pressed: false };
  /** The pointer whose press is held, if any. */
  let pressing: number | null = null;
  /** Fingers down on the plot area. */
  const fingers = new Set<number>();
  const at = (e: PointerEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const update = (next: Partial<PointerState>): void => {
    const changed = (Object.keys(next) as (keyof PointerState)[]).some(
      k => !Object.is(next[k], state[k])
    );
    if (!changed) return;
    Object.assign(state, next);
    hooks.change({ ...state });
  };
  const touch = (e: PointerEvent): boolean => e.pointerType === 'touch';

  const onDown = (e: PointerEvent): void => {
    const [x, y] = at(e);
    if (!hooks.inside(x, y)) return;
    if (touch(e)) fingers.add(e.pointerId);
    const primary = touch(e) ? e.isPrimary !== false : e.button === 0;
    if (primary && pressing === null) pressing = e.pointerId;
    update({
      x,
      y,
      over: fingers.size > 0 || !touch(e),
      pressed: pressing !== null,
    });
  };
  const onMove = (e: PointerEvent): void => {
    const [x, y] = at(e);
    const held = e.pointerId === pressing;
    if (touch(e)) {
      if (held) update({ x, y });
      return;
    }
    const inside = hooks.inside(x, y);
    // A press drags on past the plot area's edge (pointer capture).
    if (inside || held) update({ x, y, over: inside });
    else update({ over: false });
  };
  const onUp = (e: PointerEvent): void => {
    fingers.delete(e.pointerId);
    if (e.pointerId === pressing) pressing = null;
    const next: Partial<PointerState> = { pressed: pressing !== null };
    if (touch(e)) next.over = fingers.size > 0;
    else {
      const [x, y] = at(e);
      next.over = hooks.inside(x, y);
    }
    update(next);
  };
  const onLeave = (e: PointerEvent): void => {
    // A captured press still drags; its release says where it ended.
    if (e.pointerId === pressing || touch(e)) return;
    update({ over: false });
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', onLeave);
  return () => {
    canvas.removeEventListener('pointerdown', onDown);
    canvas.removeEventListener('pointermove', onMove);
    canvas.removeEventListener('pointerup', onUp);
    canvas.removeEventListener('pointercancel', onUp);
    canvas.removeEventListener('pointerleave', onLeave);
  };
}
