/**
 * Ticket 2458: tick labels never overlap and none is cut. The step grows
 * until its labels have room, the left margin grows for a wide y label,
 * and an x label at the canvas's edge moves in.
 */

import test from 'tape';
import { fittedTicks, formatTick, niceTicks, tickLabel } from '../src/render/axes/ticks.js';
import { FADE_START_PX, fadeStart, fadedTicks } from '../src/render/axes/grid-fade.js';
import {
  labelRoom,
  leftMarginFor,
  xLabelMiddle,
  type AxisBand,
} from '../src/render/axes/layout.js';
import { View } from '../src/render/view.js';
import type { TickResult } from '../src/render/axes/ticks.js';

/** About the label font's digit width. */
const widthOf = (s: string, size: number) => 0.56 * size * s.length;
const widest = (t: TickResult, size: number) =>
  Math.max(0, ...t.ticks.map(v => widthOf(tickLabel(t, v), size)));
const roomFor = (axis: AxisBand, size: number) => (t: TickResult) =>
  labelRoom(axis, widest(t, size), size);

test('2458: labels that fit keep the ladder as it was', t => {
  for (const [lo, hi, px] of [
    [-6.3, 6.3, 340],
    [-1.6, 1.6, 240],
    [0, 12, 340],
  ]) {
    t.deepEqual(
      fittedTicks([lo, hi], null, px, 8, roomFor('x', 13)),
      niceTicks(lo, hi, 8),
      `[${lo}, ${hi}] over ${px} px`
    );
  }
  t.end();
});

test('2458: the step grows until the labels have room', t => {
  const cases: [string, AxisBand, [number, number], number | null, number, number][] = [
    ['a range near 1e6', 'x', [1000000, 1000004], null, 340, 13],
    ['text-scale 2 up', 'y', [-1.2, 1.2], null, 200, 26],
    ['a small plot up', 'y', [-1.2, 1.2], null, 110, 13],
    ['a fixed step, large labels', 'x', [-60, 60], Math.PI / 2, 340, 26],
    ['hardly any room', 'x', [1000000, 1000004], null, 40, 13],
  ];
  for (const [name, axis, range, step, px, size] of cases) {
    const r = fittedTicks(range, step, px, 8, roomFor(axis, size));
    const gap = (r.step * px) / (range[1] - range[0]);
    t.ok(r.ticks.length >= 1, `${name}: labeled (${r.ticks.length} ticks)`);
    t.ok(r.ticks.length === 1 || gap >= roomFor(axis, size)(r), `${name}: apart`);
  }
  t.end();
});

test('2458: a fading grid starts later when its labels need more room', t => {
  t.equal(fadeStart([-16, 16], null, 340, roomFor('x', 13)), FADE_START_PX, 'they fit: as before');
  const range: [number, number] = [1000000, 1000040];
  const start = fadeStart(range, null, 340, roomFor('x', 13));
  const r = fadedTicks(range, null, 340, start);
  t.ok(start > FADE_START_PX && start >= roomFor('x', 13)(r), 'room for what is drawn');
  t.end();
});

test('2458: steps below 1e-6 label each tick with its own value', t => {
  const labels = (lo: number, hi: number) => {
    const r = niceTicks(lo, hi, 4);
    return r.ticks.map(v => tickLabel(r, v));
  };
  t.deepEqual(labels(-2e-7, 2e-7), ['-2e-7', '-1e-7', '0', '1e-7', '2e-7']);
  t.deepEqual(labels(1e-6, 1.3e-6), ['1e-6', '1.1e-6', '1.2e-6', '1.3e-6']);
  t.deepEqual(labels(1, 1 + 3e-8), ['1', '1.00000001', '1.00000002', '1.00000003']);
  t.equal(formatTick(0.000015, 6), '0.000015', 'six decimals are written out');
  t.end();
});

test('2582: labels take their digits from the step, at any magnitude', t => {
  const labels = (lo: number, hi: number, count = 4) => {
    const r = niceTicks(lo, hi, count);
    return r.ticks.map(v => tickLabel(r, v)).join(' ');
  };
  t.equal(labels(3e-20, 6.6e-20, 8), '3.5e-20 4e-20 4.5e-20 5e-20 5.5e-20 6e-20 6.5e-20');
  t.equal(labels(-1e23, 1e23, 8), '-1e23 -8e22 -6e22 -4e22 -2e22 0 2e22 4e22 6e22 8e22 1e23');
  t.equal(labels(-5e17, 5e17), '-4e17 -2e17 0 2e17 4e17');
  t.equal(labels(0, 2e6), '0 500000 1000000 1500000 2000000', 'ten characters are written out');
  t.equal(labels(1e10, 1e10 + 4), '10000000000 10000000001 10000000002 10000000003 10000000004');
  const wide = niceTicks(-5e17, 5e17, 8);
  const at18 = fittedTicks([-5e17, 5e17], null, 540, 8, roomFor('x', 13));
  t.equal(at18.ticks.length, wide.ticks.length, 'and 1e18 wide has room for all of its labels');
  t.equal(formatTick(-0.2, 0), '0');
  t.equal(formatTick(1200, -2), '1200');
  t.end();
});

test('2582: over 20 thousand views no label repeats and each reads back as its tick', t => {
  // The accuracy survey's views (spikes/accuracy-2026-12/view/ticks-enum.ts).
  const centers = [
    0,
    1,
    -1,
    0.1,
    1 / 3,
    3,
    123.456,
    1234567.89,
    1e9,
    1e12,
    1e15,
    1e17,
    1e21,
    1e100,
    1e300,
    1e-5,
    1e-10,
    1e-20,
    1e-100,
    1e-300,
    Math.PI,
    -2.5e7,
  ];
  const room = roomFor('x', 12);
  let views = 0;
  const repeated: string[] = [];
  const wrong: string[] = [];
  for (const c of centers) {
    for (let e = -300; e <= 300; e++) {
      for (const m of [1, 2.2, 4.7]) {
        const w = m * 10 ** e;
        const range: [number, number] = [c - w / 2, c + w / 2];
        if (!(range[0] < range[1])) continue;
        for (const r of [
          fittedTicks(range, null, 540, 8, room),
          fadedTicks(range, null, 540, fadeStart(range, null, 540, room)),
        ]) {
          views++;
          const text = r.ticks.map(v => tickLabel(r, v));
          if (new Set(text).size !== text.length) repeated.push(`${c} ± ${w / 2}: ${text}`);
          if (r.ticks.some((v, i) => !(Math.abs(Number(text[i]) - v) <= r.step / 2)))
            wrong.push(`${c} ± ${w / 2}: ${text}`);
        }
      }
    }
  }
  t.ok(views > 20000, `${views} tick sets`);
  t.deepEqual(repeated.slice(0, 3), [], 'no label twice on an axis');
  t.deepEqual(wrong.slice(0, 3), [], 'each label within half a step of its tick');
  t.end();
});

test('2458: the margin and the edge', t => {
  const m = { labelSize: 13, labelsVisible: true, tickLength: 6 };
  t.equal(leftMarginFor(55, 40, m, 400), 55, 'a label that fits keeps the margin');
  const wide = leftMarginFor(55, 60, m, 400);
  t.ok(wide >= 70, 'a wider one fits');
  t.equal(leftMarginFor(55, 63, m, 400), wide, 'in whole ems');
  t.equal(leftMarginFor(55, 500, m, 400), 200, 'at most half the canvas');
  t.equal(leftMarginFor(12, 60, { ...m, labelsVisible: false }, 400), 12, 'no labels, no room');
  t.equal(xLabelMiddle(388, 50, 400), 375, 'at the edge: moved in');
  t.equal(xLabelMiddle(200, 50, 400), 200, 'elsewhere: on its tick');
  t.end();
});

test('2458: a label moved in from the edge stays clear of its neighbor', t => {
  const size = 13;
  let closest = Infinity;
  for (let px = 120; px < 700; px += 7) {
    for (const span of [2, 3.1, 4, 7.3, 11]) {
      const range: [number, number] = [1000000, 1000000 + span];
      const r = fittedTicks(range, null, px, 8, roomFor('x', size));
      const boxes = r.ticks.map(v => {
        const w = widthOf(tickLabel(r, v), size);
        const at = 55 + ((v - range[0]) / span) * px;
        const middle = xLabelMiddle(at, w, 55 + px + size);
        return [middle - w / 2, middle + w / 2];
      });
      for (let i = 1; i < boxes.length; i++)
        closest = Math.min(closest, boxes[i][0] - boxes[i - 1][1]);
    }
  }
  t.ok(closest >= 0.4 * size - 1e-6, `the closest two are ${closest.toFixed(1)} px apart`);
  t.end();
});

test('2458: the view keeps its left margin fitted as it moves', t => {
  const g = globalThis as unknown as { window?: unknown };
  const had = g.window;
  g.window ??= { devicePixelRatio: 1 };
  const box = { width: 400, height: 300 };
  const view = new View({ getBoundingClientRect: () => box } as unknown as HTMLElement);
  const margins = { left: 50, right: 10, top: 10, bottom: 40 };
  // Wide labels past y = 10.
  const leftFor = (y: readonly [number, number]) => (y[1] > 10 ? 90 : 50);
  view.setMargins(margins, leftFor);
  view.apply({ xRange: [0, 1], yRange: [0, 5] });
  t.equal(view.plotRect.x, 50, 'the usual margin');
  let seen = 0;
  view.subscribe(() => (seen = view.plotRect.x));
  view.pan(0, 350);
  t.equal(seen, 90, 'panned to wide labels: listeners see it grown');
  t.equal(view.plotRect.width, 300, 'and the plot narrower');
  view.pan(0, -350);
  t.equal(view.plotRect.x, 50, 'and back');

  // With aspect 1 the margin moves the y range it is read from.
  view.apply({ xRange: [0, 14], yRange: [0, 1], aspect: 1 });
  const { xRange, yRange } = view.viewport;
  const r = view.plotRect;
  const scale = (a: [number, number], px: number) => px / (a[1] - a[0]);
  t.ok(Math.abs(scale(xRange, r.width) - scale(yRange, r.height)) < 1e-9, 'aspect kept');
  t.ok(view.plotRect.x >= leftFor(yRange), 'and the margin fits');
  g.window = had;
  t.end();
});

test('2572: a zoom that changes the left margin keeps its anchor', t => {
  const g = globalThis as unknown as { window?: unknown };
  const had = g.window;
  g.window ??= { devicePixelRatio: 1 };
  const box = { width: 400, height: 300 };
  const view = new View({ getBoundingClientRect: () => box } as unknown as HTMLElement);
  // A label one more digit wide for every decade zoomed in.
  const leftFor = (y: readonly [number, number]) =>
    50 + 7 * Math.max(0, Math.ceil(-Math.log10(y[1] - y[0])));
  const under = (px: number, py: number): [number, number] => {
    const r = view.plotRect;
    const { xRange, yRange } = view.viewport;
    return [
      xRange[0] + ((px - r.x) / r.width) * (xRange[1] - xRange[0]),
      yRange[0] + ((r.y + r.height - py) / r.height) * (yRange[1] - yRange[0]),
    ];
  };
  for (const aspect of [undefined, 1]) {
    view.setMargins({ left: 50, right: 10, top: 10, bottom: 40 }, leftFor);
    view.apply({ xRange: [-5, 5], yRange: [-3.5, 3.5], aspect });
    const [px, py] = [231, 97];
    const [ax, ay] = under(px, py);
    const left0 = view.plotRect.x;
    let seen = 0;
    const off = view.subscribe(() => seen++);
    for (let i = 0; i < 60; i++) view.zoomAt(1.2, px, py);
    off();
    const [bx, by] = under(px, py);
    const pxPerUnit = view.plotRect.width / (view.viewport.xRange[1] - view.viewport.xRange[0]);
    const tag = aspect ? 'aspect 1' : 'free';
    t.ok(view.plotRect.x > left0, `${tag}: the margin grew (${left0} to ${view.plotRect.x})`);
    t.ok(Math.abs(bx - ax) * pxPerUnit < 0.01, `${tag}: x under the cursor stays`);
    t.ok(Math.abs(by - ay) * pxPerUnit < 0.01, `${tag}: and y`);
    t.equal(seen, 60, `${tag}: listeners told once a step`);
  }
  g.window = had;
  t.end();
});
