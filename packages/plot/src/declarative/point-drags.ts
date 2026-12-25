/**
 * Dragging a point to set the values it is computed from (tickets 0494,
 * 0720; D60 E3, E4, ticket 2377): which points have a handle, which handle is
 * under a position, and the values that put its point where the pointer is.
 * The mathematics is `point-drag.ts`; this reads the plot and says what to
 * write.
 */

import {
  limitMessage,
  slotLayout,
  symbolId,
  type LimitId,
  type Plan,
  type SymbolId,
} from '@versiera/core/analysis';
import {
  editableFromNumbers,
  editableNumbers,
  type EditableValue,
  type Evaluator,
} from '@versiera/core/evaluator';
import type { PointPick } from '../render/interactions.js';
import type { View } from '../render/view.js';
import { canvasToData, dataToCanvas } from '../render/viewport.js';
import { CompositeLayer } from './composite-layer.js';
import { holdsNumbers, numberKinds, valueAt } from './editable-value.js';
import type { Layer } from './layer.js';
import type { PickHit } from './pick.js';
import {
  DRAG_SOLVE_TOLERANCE_PX,
  grabRadius,
  handleCursor,
  pickHandle,
  pointHandles,
  readAxis,
  sliderValueAt,
  solveDrag,
  solvedPixelSizes,
  type HandleAxis,
  type PointHandle,
  type SliderRange,
} from './point-drag.js';
import { pointsOf } from './points-of.js';
import type { EditableState, SliderState } from './values.js';

/** One value a drag writes: a slider's number, or an editable cell's value or a named part of it. */
export type DragWrite =
  | { slider: SliderState; value: number }
  | {
      editable: EditableState;
      part?: NonNullable<EditableState['parts']>[number];
      value: EditableValue;
    };

/** What drags read of the plot, and write to it. */
export interface DragScene {
  /** What is compiled and running now, or null when nothing is. */
  running(): { plan: Plan; evaluator: Evaluator } | null;
  view(): View;
  /** The cells' layers, drawn now or not, the cell on top first. */
  layers(): ReadonlyMap<string, Layer>;
  /** Whether a cell is drawn now. */
  drawn(cellId: string): boolean;
  /** Whether a cell's `point-draggable` holds now (ticket 2858). */
  draggable(cellId: string): boolean;
  sliders(): Iterable<SliderState>;
  /** The editable cells without a slider or a checkbox, by name. */
  editables(): ReadonlyMap<string, EditableState>;
  /** Whether a drag may change a live cell now (D60 E2). */
  enabled(cellId: string): boolean;
  /** Write values together: every one before anything reads one. */
  write(writes: readonly DragWrite[]): void;
}

/**
 * Ticket 2377 (D60 E3, E4): an editable value a drag may move: a slider,
 * or one real number of an editable literal (with no range). Its range
 * is `SliderRange`'s, so `sliderValueAt` and `solveDrag` take it.
 */
interface DragValue extends SliderRange {
  /** The name `point-drag.ts` gives it: a slider's own, `P[0]`, `re(w)`. */
  name: string;
  symbol: SymbolId;
  cellId: string;
  slider?: SliderState;
  /** A number of an editable literal: its cell and its index among the cell's numbers. */
  editable?: { state: EditableState; index: number };
  /** The real part of an editable complex number: the name of its imaginary part. */
  imaginary?: string;
}

/** A value, the number a drag gives it, and the size of one device pixel in it. */
type DragChange = readonly [value: DragValue, to: number, pixel: number];

export class PointDrags {
  /** The handles and the values they may move, until `reset`. */
  private found: readonly PointHandle[] | null = null;
  private movable: ReadonlyMap<string, DragValue> | null = null;
  private held: PointHandle | null = null;

  constructor(private readonly scene: DragScene) {}

  /** The plan, a layer or a live value's declaration changed: find the handles again. */
  reset(): void {
    this.found = null;
    this.movable = null;
  }

  /**
   * The points a pointer can drag (ticket 0494, `point-drag.ts`): those of
   * a points layer whose `point-draggable` holds now, with a
   * coordinate that is an editable value or is computed from one (ticket
   * 0720; D60 E3, E4, ticket 2377).
   */
  handles(): readonly PointHandle[] {
    return (this.found ??= this.findHandles());
  }

  /**
   * Why no point of a cell has a handle, where `point-draggable` holds;
   * undefined where one has, or where the cell draws no point. Read from
   * the plan, so it is known before the points' renderer has loaded.
   */
  fixed(cellId: string, drags?: readonly string[]): string | undefined {
    return this.unmovable(cellId, drags)?.why;
  }

  /**
   * `fixed`, for a diagnostic (ticket 2866): the reason as a message of
   * its own, and the limit of the implementation when it is one. `plan`
   * is the program being started, before it runs.
   */
  unmovable(
    cellId: string,
    drags?: readonly string[],
    plan: Plan | undefined = this.scene.running()?.plan
  ): { why: string; message: string; limit?: LimitId } | undefined {
    const drawn = plan?.cells[cellId]?.drawing.drawable.kind;
    if (!plan || (drawn !== 'point' && drawn !== 'point-set')) return undefined;
    const editableOf = this.editableSlots(plan);
    if (pointHandles(plan, editableOf, new Set([cellId])).length > 0) {
      if (!drags) return undefined;
      const only = new Map([[cellId, this.namesIn(drags)]]);
      if (pointHandles(plan, editableOf, new Set([cellId]), only).length > 0) return undefined;
      const why = 'the points read none of the values that `point-drags` lists';
      return { why, message: `no drag can move these points: ${why}` };
    }
    const values = this.values();
    const computed = plan.stages.some(
      s =>
        'cellId' in s &&
        s.cellId === cellId &&
        s.kind !== 'cpu-points' &&
        'triggers' in s &&
        s.triggers.some(t => t.kind === 'uniform' && t.symbols.some(y => values.has(dragName(y))))
    );
    if (computed) {
      return {
        why: 'the points are computed as a set, which cannot be dragged yet. Draw the editable points themselves, such as `L`',
        message: limitMessage('drag-computed-points'),
        limit: 'drag-computed-points',
      };
    }
    const why =
      'the points read no editable value. Set `"editable": true` on the cell that defines them, or use a slider';
    return { why, message: `no drag can move these points: ${why}` };
  }

  /** Whether a handle moves a number of the editable cell `cellId`, directly or by a solve. */
  moves(cellId: string): boolean {
    return this.handles().some(h =>
      this.valuesOf(h).some(v => v.editable !== undefined && v.cellId === cellId)
    );
  }

  /** The draggable point drawn under (x, y), canvas CSS px (ticket 0494). */
  grab(x: number, y: number, touch: boolean): (PointPick & { target: PointHandle }) | null {
    const { scene } = this;
    const running = scene.running();
    const handles = this.handles();
    if (!running || handles.length === 0) return null;
    const { offsets } = slotLayout(running.plan);
    const read = (a: HandleAxis): number => readAxis(a, running.evaluator.slots, offsets);
    const { viewport, plotRect: rect } = scene.view();
    const layers = scene.layers();
    const placed: { px: number; py: number; radius: number; handle: PointHandle }[] = [];
    for (const handle of handles) {
      const id = handle.cellId;
      if (!scene.drawn(id)) continue;
      // D60 E2 (ticket 2376): a point whose values are all switched off is not grabbed.
      if (!this.valuesOf(handle).some(v => scene.enabled(v.cellId))) continue;
      const cellLayer = layers.get(id);
      const layer = pointsOf(cellLayer);
      if (!layer) continue;
      if (cellLayer instanceof CompositeLayer && !cellLayer.drawn().includes(layer)) continue;
      const dx = read(handle.x);
      const dy = read(handle.y);
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) continue;
      // A point `display.omit` leaves out is not drawn, so not grabbed.
      const set = layer.lastSet;
      if (set && !set.xs.some((v, i) => v === dx && set.ys[i] === dy)) continue;
      const [px, py] = dataToCanvas(dx, dy, viewport, rect);
      // Markers are clipped to the plot area.
      if (px < rect.x || px > rect.x + rect.width || py < rect.y || py > rect.y + rect.height) {
        continue;
      }
      placed.push({ px, py, radius: grabRadius(layer.markerSize, touch), handle });
    }
    const i = pickHandle(placed, x, y);
    if (i === null) return null;
    const hit = placed[i];
    return { target: hit.handle, x: hit.px, y: hit.py, cursor: handleCursor(hit.handle) };
  }

  /** The point under (x, y) as a pick's hit. */
  hitAt(x: number, y: number): PickHit | null {
    const grabbed = this.grab(x, y, false);
    if (!grabbed) return null;
    const { cellId, index } = grabbed.target;
    const { viewport, plotRect } = this.scene.view();
    const [px, py] = canvasToData(grabbed.x, grabbed.y, viewport, plotRect);
    return { cellId, member: index, kind: 'drawing', point: [px, py] };
  }

  /** Whether a point is being dragged, from its first move (ticket 2691). */
  get dragging(): boolean {
    return this.held !== null;
  }

  /** The point being dragged, where it is now; null when none is, or it is no longer drawn. */
  dragged(): PickHit | null {
    const running = this.scene.running();
    if (!this.held || !running) return null;
    const { cellId, index, x, y } = this.held;
    if (!this.scene.layers().has(cellId)) return null;
    const { offsets } = slotLayout(running.plan);
    const { slots } = running.evaluator;
    const point: [number, number] = [readAxis(x, slots, offsets), readAxis(y, slots, offsets)];
    if (!point.every(Number.isFinite)) return null;
    return { cellId, member: index, kind: 'drawing', point };
  }

  /** A drag of `handle` begins, or goes on. */
  hold(handle: PointHandle): void {
    this.held = handle;
  }

  /** The drag ended: the point let go, where it is. */
  release(): PickHit | null {
    const hit = this.dragged();
    this.held = null;
    return hit;
  }

  /**
   * Drag `handle`'s point to (x, y), canvas CSS px (ticket 0494): each
   * coordinate that is an editable value (a slider, or a number of an
   * editable literal, D60 E3) takes the data value there, clamped and
   * snapped to its range and step (`write`), so the `value` event
   * fires and nothing compiles. When both coordinates are the same value,
   * x drives it. A point with a computed coordinate (ticket 0720,
   * `handle.solve`; D60 E4) solves for the values it reads with
   * `solveDrag`, reading trial positions through the evaluator's
   * `slotsAt` (the uniform stage's kernel on a copy of the slots), then
   * sets each, snapped, the same way.
   */
  moveTo(handle: PointHandle, x: number, y: number): void {
    const { viewport, plotRect } = this.scene.view();
    const [dx, dy] = canvasToData(x, y, viewport, plotRect);
    if (handle.solve) {
      this.solveTo(handle, handle.solve, dx, dy);
      return;
    }
    const values = this.values();
    const [pxX, pxY] = this.pixelSize();
    const changes: DragChange[] = [];
    const xv = handle.x.editable === undefined ? undefined : values.get(handle.x.editable);
    const yv = handle.y.editable === undefined ? undefined : values.get(handle.y.editable);
    if (xv) changes.push([xv, dx, pxX]);
    if (yv && yv !== xv) changes.push([yv, dy, pxY]);
    this.write(changes);
  }

  private findHandles(): PointHandle[] {
    const { scene } = this;
    const cells = new Set<string>();
    const drags = new Map<string, readonly string[]>();
    for (const [id, cellLayer] of scene.layers()) {
      const layer = pointsOf(cellLayer);
      if (!layer || !scene.draggable(id)) continue;
      cells.add(id);
      // Ticket 2219: `point-drags` names a slider, or an editable value
      // (ticket 2377), which stands for each of its numbers.
      if (layer.drags) drags.set(id, this.namesIn(layer.drags));
    }
    const plan = scene.running()?.plan;
    if (!plan || cells.size === 0) return [];
    return pointHandles(plan, this.editableSlots(plan), cells, drags);
  }

  /** The name of the value a drag may move that a slot holds. */
  private editableSlots(plan: Plan): (slot: string) => string | undefined {
    const values = this.values();
    const valueOfSlot = new Map<string, string>();
    for (const slot of plan.slots) {
      if (slot.source.kind !== 'slider') continue;
      const name = dragName(slot.source.symbol);
      if (values.has(name)) valueOfSlot.set(slot.id, name);
    }
    return slot => valueOfSlot.get(slot);
  }

  /** `point-drags` as the names of the numbers it stands for. */
  private namesIn(drags: readonly string[]): string[] {
    const values = this.values();
    return drags.flatMap(n => this.namesOf(n, values));
  }

  /**
   * Ticket 2377 (D60 E3, E4): the editable values a drag may move, by
   * the name `point-drag.ts` gives them: every slider but a checkbox, and
   * every real number of an editable literal (`P[0]`, `re(w)`, `L[2][1]`),
   * which has no range. A boolean is never dragged.
   */
  private values(): ReadonlyMap<string, DragValue> {
    if (this.movable) return this.movable;
    const out = new Map<string, DragValue>();
    for (const sl of this.scene.sliders()) {
      if (sl.checkbox) continue;
      out.set(sl.name, {
        name: sl.name,
        symbol: symbolId(`def:${sl.name}`),
        cellId: sl.cellId,
        min: sl.min,
        max: sl.max,
        ...(sl.step !== undefined ? { step: sl.step } : {}),
        slider: sl,
      });
    }
    const plan = this.scene.running()?.plan;
    for (const e of this.scene.editables().values()) {
      const entry = plan?.editables?.[e.cellId];
      if (!entry) continue;
      const kinds = numberKinds(entry.type);
      entry.numbers.forEach((n, index) => {
        const kind = kinds[index];
        // A pointer moves neither a boolean nor a string's text (ticket 2391).
        if (kind === 'boolean' || kind === 'string') return;
        const name = dragName(n.symbol);
        const value: DragValue = {
          name,
          symbol: n.symbol,
          cellId: e.cellId,
          min: n.min ?? -Infinity,
          max: n.max ?? Infinity,
          ...(n.step !== undefined ? { step: n.step } : {}),
          editable: { state: e, index },
        };
        if (kind === 're') value.imaginary = dragName(entry.numbers[index + 1].symbol);
        out.set(name, value);
      });
    }
    return (this.movable = out);
  }

  /** A `point-drags` name's values: a slider's own, or each number of an editable value. */
  private namesOf(name: string, values: ReadonlyMap<string, DragValue>): string[] {
    const e = this.scene.editables().get(name);
    if (e === undefined) return [name];
    return [...values.values()].filter(v => v.editable?.state === e).map(v => v.name);
  }

  /** The editable values a drag of `handle` may move (ticket 0720, 2377). */
  private valuesOf(handle: PointHandle): DragValue[] {
    const values = this.values();
    const names = handle.solve ?? [handle.x.editable, handle.y.editable];
    return names.flatMap(n => (n === undefined ? [] : (values.get(n) ?? [])));
  }

  /** An editable value's current number (ticket 2377). */
  private now(v: DragValue): number {
    if (v.slider) return v.slider.value;
    return this.numbersNow(v.cellId)?.[v.editable!.index] ?? NaN;
  }

  /** The numbers of the editable cell `cellId` now, in the plan's order. */
  private numbersNow(cellId: string): number[] | undefined {
    const running = this.scene.running();
    const entry = running?.plan.editables?.[cellId];
    const value = running?.evaluator.editable(cellId);
    return entry && value !== undefined ? editableNumbers(entry.type, value) : undefined;
  }

  /**
   * Write what a drag sets (ticket 0494, 0720, 2377): each value takes
   * its number, clamped and snapped to its range and step. The numbers of
   * one editable literal are written together, so its cell's `value` event
   * fires once with the whole value (a list's, for a member). A value
   * whose controls are off (D60 E2), or a number that is not finite, is
   * left as it is. Nothing compiles.
   *
   * Ticket 2420: a value with no `step` is rounded to the precision of one
   * device pixel (`sliderValueAt`). A value the drag did not change keeps
   * its digits.
   */
  private write(changes: readonly DragChange[]): void {
    type Cell = { state: EditableState; numbers: number[]; changed: Set<number> };
    const { scene } = this;
    const cells = new Map<string, Cell>();
    const writes: DragWrite[] = [];
    for (const [v, x, pixel] of changes) {
      if (!Number.isFinite(x) || !scene.enabled(v.cellId)) continue;
      if (v.slider) {
        if (x === v.slider.value) continue;
        const value = sliderValueAt(x, v, pixel);
        if (value !== v.slider.value) writes.push({ slider: v.slider, value });
        continue;
      }
      const { state, index } = v.editable!;
      let cell = cells.get(v.cellId);
      if (!cell) {
        const numbers = this.numbersNow(v.cellId);
        if (!numbers) continue;
        cell = { state, numbers, changed: new Set() };
        cells.set(v.cellId, cell);
      }
      if (x === cell.numbers[index]) continue;
      const next = sliderValueAt(x, v, pixel);
      if (next !== cell.numbers[index]) {
        cell.numbers[index] = next;
        cell.changed.add(index);
      }
    }
    const plan = scene.running()?.plan;
    for (const [cellId, { state, numbers, changed }] of cells) {
      const type = plan?.editables?.[cellId]?.type;
      if (changed.size === 0 || !type) continue;
      const value = editableFromNumbers(type, numbers);
      // A drag that moves one name of a destructure sets that name, as
      // `setValue('a', …)` does (owner, 2026-12-17).
      const part = state.parts?.find(p => holdsNumbers(type, p.path, changed));
      writes.push(
        part
          ? { editable: state, part, value: valueAt(value, part.path) }
          : { editable: state, value }
      );
    }
    if (writes.length > 0) scene.write(writes);
  }

  /**
   * Ticket 2420: the data size of one device pixel along x and y at the
   * current view, the precision a drag writes a coordinate to.
   */
  private pixelSize(): [number, number] {
    const { viewport, plotRect, dpr } = this.scene.view();
    const { xRange, yRange } = viewport;
    return [
      Math.abs(xRange[1] - xRange[0]) / (plotRect.width * dpr),
      Math.abs(yRange[1] - yRange[0]) / (plotRect.height * dpr),
    ];
  }

  /**
   * Ticket 0720: drag a computed point's values `names` toward (dx, dy),
   * data units. Ticket 2377 (D60 E3): a drawn editable complex number
   * (`w`, its real and imaginary parts) is written directly when the
   * point is those parts, with no solve.
   */
  private solveTo(handle: PointHandle, names: readonly string[], dx: number, dy: number): void {
    const { scene } = this;
    const running = scene.running();
    const all = this.values();
    const values = names.flatMap(n => all.get(n) ?? []);
    if (!running || values.length !== names.length || !Number.isFinite(dx + dy)) return;
    const { offsets } = slotLayout(running.plan);
    const symbols = values.map(v => v.symbol);
    const coordinate = (a: HandleAxis, slots: Float64Array, trial: readonly number[]) =>
      a.editable !== undefined ? trial[names.indexOf(a.editable)] : readAxis(a, slots, offsets);
    // Ticket 2512: a trial computes only the slots the point reads.
    const want = [handle.x.value, handle.y.value].flatMap(v => (v.kind === 'slot' ? [v.slot] : []));
    const at = (trial: readonly number[]): [number, number] => {
      const slots = running.evaluator.slotsAt(new Map(symbols.map((s, i) => [s, trial[i]])), want);
      return [coordinate(handle.x, slots, trial), coordinate(handle.y, slots, trial)];
    };
    const { viewport, plotRect, dpr } = scene.view();
    const [px, py] = dataToCanvas(dx, dy, viewport, plotRect);
    const [qx, qy] = dataToCanvas(dx + 1, dy + 1, viewport, plotRect);
    const scale = [Math.abs(qx - px), Math.abs(qy - py)] as const;
    const pixel = this.pixelSize();
    const direct = complexParts(handle, values);
    if (direct) {
      const trial = values.map(v => (v === direct[0] ? dx : dy));
      const [ax, ay] = at(trial);
      if (Math.hypot((ax - dx) * scale[0], (ay - dy) * scale[1]) <= DRAG_SOLVE_TOLERANCE_PX) {
        this.write(values.map((v, i) => [v, trial[i], pixel[v === direct[0] ? 0 : 1]] as const));
        return;
      }
    }
    // D60 E2 (ticket 2376): a value whose controls are off holds still.
    const start = values.map(v => this.now(v));
    const enabled = values.map(v => scene.enabled(v.cellId));
    const solved = solveDrag({
      at,
      start,
      ranges: values.map((v, i) => (enabled[i] ? v : { min: start[i], max: start[i] })),
      target: [dx, dy],
      scale,
    });
    // Ticket 2420: each value to the precision one device pixel of the
    // point's motion gives it; a value that does not move the point takes
    // the finer axis's pixel.
    const sizes = solvedPixelSizes({ at, ranges: values, scale }, solved, dpr, Math.min(...pixel));
    this.write(values.map((v, i) => [v, solved[i], sizes[i]] as const));
  }
}

/** The name a drag gives the editable number `symbol`: its definition's name. */
function dragName(symbol: SymbolId): string {
  return String(symbol).replace(/^def:/, '');
}

/**
 * Ticket 2377 (D60 E3): the real and imaginary parts of one editable
 * complex number, when a complex point's drag solves for exactly those,
 * so the drag may write them directly; `undefined` otherwise.
 */
function complexParts(
  handle: PointHandle,
  values: readonly DragValue[]
): readonly [DragValue, DragValue] | undefined {
  if (handle.x.part !== 0 || values.length !== 2) return undefined;
  const re = values.find(v => v.imaginary !== undefined);
  const im = values.find(v => v.name === re?.imaginary);
  return re && im ? [re, im] : undefined;
}
