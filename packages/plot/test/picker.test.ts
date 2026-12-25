/**
 * What follows the pointer, with no plot and no GPU: `Picker` (when a pick
 * draws the pick pass, and what it reads from it; D59 P1, P2), `HoverEvents`
 * (D59 P3) and `PointerReadout` (D59 P4). Reading an image is pick.test.ts.
 */

import test from 'tape';
import type { Layer, PickEntries } from '../src/declarative/layer.js';
import { HoverEvents, type PointerScene } from '../src/declarative/hover.js';
import type { PickHit } from '../src/declarative/pick.js';
import { Picker, type PickScene } from '../src/declarative/picker.js';
import { PointerReadout } from '../src/declarative/pointer-readout.js';
import type { Readout, ReadoutLayer } from '../src/declarative/readout-layer.js';
import type { View } from '../src/render/view.js';
import type { PickGroup, PixelRect } from '../src/render/webgpu/pick-pass.js';
import { settle } from './gpu-stub.js';

/** A 40 × 20 canvas at 2 device px a CSS px, all of it plot, over [0, 20] × [0, 10]. */
const view = {
  dpr: 2,
  cssWidth: 20,
  cssHeight: 10,
  viewport: { xRange: [0, 20], yRange: [0, 10] },
  plotRect: { x: 0, y: 0, width: 20, height: 10 },
} as unknown as View;

const hitOf = (cellId: string, x: number, y = 0): PickHit => ({
  cellId,
  member: 0,
  kind: 'drawing',
  point: [x, y],
});

/** A picker whose cells `a` and `b` (on top) each cover the canvas right of a column, device px. */
function scene(cover: Record<string, number> = { a: 0, b: 20 }) {
  const at = { frame: 1, asked: false, moving: false, lost: false, handle: null as PickHit | null };
  const windows: PixelRect[] = [];
  let entry = 0;
  let covered: number[] = [];
  const layers = new Map(
    Object.entries(cover).map(([id, from]) => [
      id,
      {
        clipToPlotRect: true,
        drawPick: (_pass: unknown, _frame: unknown, entries: PickEntries) => {
          entry = entries.add();
          covered.push(from);
        },
      } as unknown as Layer,
    ])
  );
  /** Runs when an image is read back. */
  const hooks = { read: () => {} };
  const s: PickScene = {
    device: () => (at.lost ? null : ({} as GPUDevice)),
    canvas: () => ({ width: 40, height: 20 }),
    view: () => view,
    plotArea: () => ({ x: 0, y: 0, width: 40, height: 20 }),
    drawn: () => [...layers],
    layer: id => layers.get(id),
    moving: () => at.moving,
    handleAt: () => at.handle,
    frames: {
      get scene() {
        return at.frame;
      },
      shows: f => f === at.frame && !at.asked,
      nextFrame: async () => {
        if (at.asked) at.frame++;
        at.asked = false;
      },
    },
  };
  const picker = new Picker(s, () => ({
    destroy: () => {},
    capture: async (_w: number, _h: number, rect: PixelRect, groups: readonly PickGroup[]) => {
      windows.push(rect);
      const images = groups.map(draw => {
        covered = [];
        draw({ setScissorRect: () => {} } as unknown as GPURenderPassEncoder, rect);
        const data = new Uint32Array(rect.width * rect.height * 2);
        for (let i = 0; i < rect.width * rect.height; i++) {
          const x = rect.x + (i % rect.width);
          covered.forEach((from, k) => {
            // A fill (class 2) of member 0.
            if (x >= from) data[2 * i] = (entry - covered.length + 1 + k) * 4 + 2;
          });
        }
        return { rect, rowWords: rect.width * 2, data };
      });
      await Promise.resolve();
      hooks.read();
      return images;
    },
  }));
  return { picker, at, windows, hooks, layers };
}

test('picker: at rest one image serves every pick, until the scene changes', async t => {
  const { picker, at, windows } = scene();
  const [left, right] = await Promise.all([picker.pick(5, 5), picker.pick(15, 5)]);
  t.deepEqual([left?.cellId, right?.cellId], ['a', 'b'], 'the cell on top wins');
  t.deepEqual(left?.point, [5.25, 4.75], 'at the middle of the pixel hit');
  t.deepEqual(windows, [{ x: 0, y: 0, width: 40, height: 20 }], 'drawn once, whole');
  await picker.pick(3, 3);
  t.equal(windows.length, 1);
  at.asked = true;
  await picker.pick(3, 3);
  t.equal(windows.length, 2, 'a change asked for: another');
});

test('picker: while the view moves, each pick draws a window', async t => {
  const { picker, at, windows } = scene();
  at.moving = true;
  await picker.pick(5, 5, { radius: 1 });
  await picker.pick(5, 5, { radius: 1 });
  t.equal(windows.length, 2);
  t.ok(windows[0].width < 10, 'a small one');
  t.equal(await picker.pick(100, 5), null, 'off the canvas: nothing');
  t.equal(windows.length, 2, 'and nothing drawn');
});

test('picker: a plot that keeps changing is answered from the third image (ticket 2691)', async t => {
  const { picker, at, windows, hooks } = scene();
  hooks.read = () => at.frame++;
  t.equal((await picker.pick(15, 5))?.cellId, 'b');
  t.equal(windows.length, 3);
});

test('picker: a point that can be dragged wins, and a lost device has nothing', async t => {
  const { picker, at, windows } = scene();
  at.handle = hitOf('b', 1);
  t.equal(await picker.pick(5, 5), at.handle);
  t.equal(windows.length, 0, 'with no pass drawn');
  t.deepEqual(
    (await picker.pickAll(15, 5)).map(h => [h.cellId, h.point[0]]),
    [
      ['b', 1],
      ['a', 15.25],
    ],
    'pickAll: it first, and its drawing not again'
  );
  at.handle = null;
  at.lost = true;
  t.equal(await picker.pick(5, 5), null);
  t.deepEqual(await picker.pickAll(5, 5), []);
});

test("picker: the cell's layer refines the hit (ticket 2313)", async t => {
  const { picker, layers } = scene();
  layers.get('a')!.locate = q => ({ point: [q.at[0], 1], parameter: q.scale[0] });
  const hit = await picker.pick(5.1, 5);
  t.deepEqual(hit?.point, [5.1, 1], 'from the pointer itself, over the pixel hit');
  t.equal(hit?.parameter, 1, 'a pixel a unit');
});

/** A pointer scene whose picks the test answers. */
function pointer() {
  const picks: { at: [number, number]; radius?: number; answer: (h: PickHit | null) => void }[] =
    [];
  const state = { held: null as PickHit | null, destroyed: false };
  const s: PointerScene = {
    pick: (x, y, o) => new Promise(answer => picks.push({ at: [x, y], radius: o.radius, answer })),
    dragging: () => state.held !== null,
    dragged: () => state.held,
    destroyed: () => state.destroyed,
  };
  const answer = async (h: PickHit | null) => {
    picks.at(-1)!.answer(h);
    await settle();
  };
  return { picks, state, scene: s, answer };
}

test('hover: one pick at a time, and an event when what is there changes', async t => {
  const p = pointer();
  const hover = new HoverEvents(p.scene);
  hover.moved(1, 1);
  t.equal(p.picks.length, 0, 'no listener, no pick');
  const heard: (string | null)[] = [];
  hover.listeners.add(h => heard.push(h && h.cellId));
  hover.moved(1, 1);
  hover.moved(2, 2);
  hover.moved(3, 3);
  t.equal(p.picks.length, 1);
  await p.answer(hitOf('a', 1));
  t.deepEqual(p.picks[1].at, [3, 3], 'the next is where the pointer is by then');
  await p.answer(hitOf('a', 1));
  t.deepEqual(heard, ['a'], 'the same hit is not news');
  hover.moved(4, 4);
  hover.left();
  await p.answer(hitOf('b', 1));
  t.deepEqual(heard, ['a', null], 'a pick answered after the pointer left is dropped');
  p.state.held = hitOf('P', 2);
  hover.moved(5, 5);
  t.deepEqual(heard, ['a', null, 'P'], 'a dragged point is what is under the pointer');
  t.equal(p.picks.length, 3, 'with no pick');
});

test('readout: what it shows as the pointer, the plot and a dragged point move', async t => {
  const p = pointer();
  const shown: (string | null)[] = [];
  const on = { some: false };
  let made = 0;
  const readout = new PointerReadout({
    ...p.scene,
    view: () => view,
    some: when => on.some || when === 'ever',
    on: cellId => cellId !== 'off',
    describe: (hit, at) => ({ lines: [`${hit.cellId} by ${at}`], at }) as Readout,
    makeLayer: () => {
      made++;
      return {
        setView: () => {},
        prepare: () => {},
        destroy: () => {},
        show: (r: Readout | null) => shown.push(r && r.lines[0]) > 0,
      } as unknown as ReadoutLayer;
    },
    redraw: () => {},
  });
  readout.moved(4, 5);
  t.deepEqual([p.picks.length, made], [0, 0], 'no drawing has one: no pick, no layer');
  readout.prepare();
  t.equal(made, 1, 'one that may show later has its layer built ahead');

  on.some = true;
  readout.moved(4, 5);
  readout.moved(6, 5);
  t.ok(readout.busy);
  await p.answer(hitOf('a', 4));
  t.equal(p.picks.length, 2, 'one pick at a time, and again for a move meanwhile');
  await p.answer(hitOf('off', 6));
  t.deepEqual(shown, ['a by 4,5', null], 'a drawing with none shows none');
  t.notOk(readout.busy);

  shown.length = 0;
  readout.tapped(8, 5, hitOf('a', 8));
  t.equal(p.picks.at(-1)!.radius, 12, "a finger's reach");
  await p.answer(hitOf('a', 8));
  p.state.held = hitOf('P', 10, 5);
  readout.update();
  t.deepEqual(shown, ['a by 8,5', 'P by 10,5'], 'a dragged point needs no pick');
  p.state.held = hitOf('P', 30, 5);
  readout.update();
  t.equal(shown.at(-1), null, 'and has none past the plot area');
  const dropped = hitOf('P', 12, 5);
  p.state.held = null;
  readout.dropped(dropped);
  t.deepEqual(p.picks.at(-1)!.at, [12, 5], "a tap's readout stays with the point dropped");
  readout.left();
  await p.answer(dropped);
  t.equal(shown.at(-1), null);
});
