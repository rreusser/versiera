/**
 * Ticket 2576: a parametric curve refined where a view looks closely, and
 * when the evaluator asks for it.
 */

import test from 'tape';
import type { SymbolId } from '../analysis/symbols.js';
import { compileProgram } from '../compiler/program.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { createEvaluator } from './evaluator.js';
import type { ViewRanges } from './view-ranges.js';
import { refineForView, type PlaneWindow } from './refine-for-view.js';
import { sampleParametric, type PlaneCurve } from './sample-parametric.js';

const X = 'axis:x' as SymbolId;
const Y = 'axis:y' as SymbolId;

/** A plot 600 by 450 pixels, `width` wide, centered at `(x, y)`. */
function looking(width: number, x = 0, y = 0): PlaneWindow {
  const s = 600 / width;
  const h = (width * 450) / 600;
  return {
    x: [x - width / 2, x + width / 2],
    y: [y - h / 2, y + h / 2],
    scale: [s, s],
  };
}
const screen = (w: PlaneWindow): ViewRanges => ({
  ranges: { [X]: w.x, [Y]: w.y },
  pixels: { [X]: 600, [Y]: 450 },
});

const rose: PlaneCurve = (t, out) => {
  out[0] = Math.cos(7 * t) * Math.cos(t);
  out[1] = Math.cos(7 * t) * Math.sin(t);
};
const sampled = (f: PlaneCurve, range: [number, number]) =>
  sampleParametric(f, range, { gridSamples: 256, maxExtraEvals: 16384 - 256 });

function evaluator(source: string) {
  const registry = composeRegistry([]);
  const cells = [
    { id: 'r', source: 'r := 1', slider: { min: 0.5, max: 3 } },
    { id: 'c', source },
  ];
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, { registry });
  const ev = createEvaluator(r.value, { registry });
  return { ev, id: ev.plan.cells.c.stages.at(-1)! };
}

test('2576: the rose at 1e-3 wide is within half a pixel of the curve', t => {
  const base = sampled(rose, [0, Math.PI]);
  const w = looking(1e-3);
  const s = refineForView(rose, base, w, 16384);
  const p = new Float64Array(2);
  let worst = 0;
  let seen = 0;
  for (let i = 0; i + 1 < s.ts.length; i++) {
    const inView = [i, i + 1].some(
      k => s.xs[k] > w.x[0] && s.xs[k] < w.x[1] && s.ys[k] > w.y[0] && s.ys[k] < w.y[1]
    );
    if (!inView) continue;
    seen++;
    const [dx, dy] = [s.xs[i + 1] - s.xs[i], s.ys[i + 1] - s.ys[i]];
    const length = Math.hypot(dx, dy);
    for (const u of [0.25, 0.5, 0.75]) {
      rose(s.ts[i] + (s.ts[i + 1] - s.ts[i]) * u, p);
      const off = Math.abs((p[0] - s.xs[i]) * dy - (p[1] - s.ys[i]) * dx) / length;
      worst = Math.max(worst, off * w.scale[0]);
    }
  }
  t.ok(seen >= 7, `${seen} segments in the view`);
  t.ok(worst < 0.5, `worst ${worst.toFixed(3)} px off`);
  t.ok(s.evals < 200, `${s.evals} evaluations`);
  t.end();
});

test('2576: added points are marked, in order, and a curve out of view costs nothing', t => {
  const base = sampled(rose, [0, Math.PI]);
  const s = refineForView(rose, base, looking(1e-3), 16384);
  t.ok(
    Array.from(s.ts).every((v, i) => i === 0 || v > s.ts[i - 1]),
    'the parameter increases'
  );
  t.deepEqual(
    Array.from(s.ts).filter((_, i) => !s.added![i]),
    Array.from(base.ts),
    'without the added points it is the base'
  );
  t.equal(refineForView(rose, base, looking(1e-3, 5, 5), 16384).evals, 0, 'nothing in view');
  t.end();
});

test('2576: a jump in the view stays a break', t => {
  const step: PlaneCurve = (u, out) => {
    out[0] = u;
    out[1] = Math.floor(u * 1000) / 1000;
  };
  const s = refineForView(step, sampled(step, [0, 10]), looking(0.01, 2.0005, 2), 16384);
  const breaks = new Set(s.breakBefore);
  let joined = 0;
  for (let i = 1; i < s.ts.length; i++) {
    if (breaks.has(i) || s.xs[i] < 1.996 || s.xs[i] > 2.004) continue;
    if (Math.abs(s.ys[i] - s.ys[i - 1]) > 1e-9) joined++;
  }
  t.equal(joined, 0, 'no riser is drawn');
  t.end();
});

test('2576: more curve than the budget follows keeps the samples it had', t => {
  const turns: PlaneCurve = (u, out) => {
    out[0] = Math.cos(u);
    out[1] = Math.sin(u);
  };
  const base = sampled(turns, [0, 1e5]);
  const s = refineForView(turns, base, looking(1e-4, 1, 0), 4096);
  t.equal(s.ts.length, base.ts.length, 'no chords between points many turns apart');
  t.ok(s.evals <= 4096, 'within the budget');
  t.end();
});

test('2576: the evaluator samples a curve for the view only where the view outgrows it', t => {
  const { ev, id } = evaluator('{ (r*cos(t), r*sin(t)) : 0 <= t <= 2*pi }');
  const whole = screen(looking(3));
  const full = ev.run(ev.all(), whole).sets[id];
  t.equal(full.evals, 257, 'a whole view costs what it did');
  t.deepEqual(ev.onViewChange(screen(looking(2, 0.5, 0))), [], 'a small zoom runs nothing');
  t.deepEqual(ev.onViewRest(screen(looking(2, 0.5, 0))), [], 'nor does its rest');

  const near = looking(1e-3, 1, 0);
  t.deepEqual(ev.onViewChange(screen(near)), [id], 'a deep zoom samples it again');
  const fine = ev.run([id], screen(near)).sets[id];
  t.ok(fine.evals < 257, `only where it looks (${fine.evals} evaluations)`);
  t.deepEqual(fine.extent, full.extent, 'the extent is the same for every view');

  const panned = screen(looking(1e-3, 1, 5e-4));
  t.deepEqual(ev.onViewChange(panned), [], 'a pan inside the window runs nothing');
  t.deepEqual(ev.onViewRest(panned), [id], 'its rest samples for where it ended');
  t.deepEqual(ev.onViewChange(screen(looking(1e-3, 1, 5e-3))), [id], 'past it, at once');
  t.deepEqual(ev.onViewChange(screen(looking(4e-4, 1, 0))), [id], 'so does twice the zoom');

  t.deepEqual(ev.onViewRest(whole), [id], 'back out, the whole curve');
  const back = ev.run([id], whole).sets[id];
  t.deepEqual(Array.from(back.xs), Array.from(full.xs), 'is the one it began with');
  t.equal(back.evals, 0, 'and was kept');

  const moved = ev.run(ev.setUniform('def:r' as SymbolId, 2), screen(looking(1e-3, 2, 0)));
  const far = moved.sets[id];
  t.ok(
    far.xs.every((x, i) => Math.abs(Math.hypot(x, far.ys[i]) - 2) < 1e-12),
    'a slider moves the curve under a deep view'
  );
  t.end();
});
