/**
 * Ticket 1356: a set of points over two intervals is a filled region
 * (D54 §1), sampled on a lattice of the parameter rectangle. Headless:
 * the triangles' area, the outline, holes, open ends and sliders.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import type { CellInput } from '../analysis/input.js';
import type { SymbolId } from '../analysis/symbols.js';
import { compileProgram } from '../compiler/program.js';
import { analyzeAndPlan } from '../analysis/analyze.js';
import { createEvaluator, createEvaluatorFromKernels } from './evaluator.js';
import type { SetOutput } from './outputs.js';
import { referenceKernels } from './interpret.js';
import { boundary } from './region.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

const X = 'axis:x' as SymbolId;
const Y = 'axis:y' as SymbolId;
const VIEW = { ranges: { [X]: [-3, 3] as [number, number], [Y]: [-2, 2] as [number, number] } };

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

function cellsOf(cells: Cells): CellInput[] {
  return Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { ...c, id }
  );
}

/** The region of cell `c`, compiled (or with the reference kernels). */
function region(
  cells: Cells,
  how: 'compiled' | 'reference' = 'compiled'
): { out: SetOutput; errors: string[]; set: (name: string, v: number) => SetOutput } {
  const ctx = context();
  const input = { cells: cellsOf(cells), axes: ['x', 'y'], complex: 'z' };
  let ev;
  let errors: string[];
  if (how === 'compiled') {
    const r = compileProgram(input, ctx);
    errors = r.diagnostics.filter(d => d.severity !== 'info').map(d => d.message);
    ev = createEvaluator(r.value, ctx);
  } else {
    const r = analyzeAndPlan(input, ctx);
    errors = r.diagnostics.filter(d => d.severity !== 'info').map(d => d.message);
    ev = createEvaluatorFromKernels(
      r.value.plan,
      referenceKernels(r.value.plan, r.value.program, ctx)
    );
  }
  const id = ev.plan.cells.c.stages.at(-1)!;
  const run = () => ev.run(ev.all(), VIEW).sets[id]!;
  return {
    out: run(),
    errors,
    set: (name, v) => {
      const rerun = ev.setUniform(`def:${name}` as SymbolId, v);
      if (!rerun.includes(id)) throw new Error(`${name} does not re-run the region`);
      return ev.run(rerun, VIEW).sets[id]!;
    },
  };
}

/** The area the triangles cover, counting an overlap once: on a grid of `n` × `n` cells. */
function coveredArea(out: SetOutput, n = 400): number {
  const { hit, w, h } = coverage(out, n, out.extent!);
  return hit.reduce((s, v) => s + v, 0) * w * h;
}

type Box = { x: readonly [number, number]; y: readonly [number, number] };

/** Which cells of an `n` × `n` grid over `box` the triangles cover: a cell by its centre. */
function coverage(out: SetOutput, n: number, box: Box): { hit: Uint8Array; w: number; h: number } {
  const { xs, ys, triangles: t } = out.mesh!;
  const [x0, x1] = box.x;
  const [y0, y1] = box.y;
  const w = (x1 - x0) / n;
  const h = (y1 - y0) / n;
  const hit = new Uint8Array(n * n);
  for (let k = 0; k < t.length; k += 3) {
    const one = { xs, ys, triangles: t.subarray(k, k + 3) };
    const [a, b, c] = [t[k], t[k + 1], t[k + 2]];
    const i0 = Math.max(0, Math.floor((Math.min(xs[a], xs[b], xs[c]) - x0) / w));
    const i1 = Math.min(n - 1, Math.floor((Math.max(xs[a], xs[b], xs[c]) - x0) / w));
    const j0 = Math.max(0, Math.floor((Math.min(ys[a], ys[b], ys[c]) - y0) / h));
    const j1 = Math.min(n - 1, Math.floor((Math.max(ys[a], ys[b], ys[c]) - y0) / h));
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        if (!hit[i * n + j] && inside(one, x0 + (i + 0.5) * w, y0 + (j + 0.5) * h))
          hit[i * n + j] = 1;
      }
    }
  }
  return { hit, w, h };
}

function inside(m: NonNullable<SetOutput['mesh']>, x: number, y: number): boolean {
  const { xs, ys, triangles: t } = m;
  for (let k = 0; k < t.length; k += 3) {
    const [a, b, c] = [t[k], t[k + 1], t[k + 2]];
    const d1 = (xs[b] - xs[a]) * (y - ys[a]) - (ys[b] - ys[a]) * (x - xs[a]);
    const d2 = (xs[c] - xs[b]) * (y - ys[b]) - (ys[c] - ys[b]) * (x - xs[b]);
    const d3 = (xs[a] - xs[c]) * (y - ys[c]) - (ys[a] - ys[c]) * (x - xs[c]);
    if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return true;
  }
  return false;
}

/** The sum of the triangles' areas: an overlap counts twice. */
function meshArea(out: SetOutput): number {
  const { xs, ys, triangles: t } = out.mesh!;
  let area = 0;
  for (let k = 0; k < t.length; k += 3) {
    const [a, b, c] = [t[k], t[k + 1], t[k + 2]];
    area += Math.abs((xs[b] - xs[a]) * (ys[c] - ys[a]) - (xs[c] - xs[a]) * (ys[b] - ys[a])) / 2;
  }
  return area;
}

const DISC = '{ (u*cos(v), u*sin(v)) : 0 <= u <= 1, 0 <= v <= 2*pi }';

test("1356: the ticket's three cells draw filled regions with no diagnostic", t => {
  for (const [source, area] of [
    [DISC, Math.PI],
    ['{ (u + v*i)^2 : 0 <= u <= 1.5, 0 <= v <= 1.5 }', 13.5],
    ['{ (u, v*sin(u)) : 0 <= u <= pi, -1 <= v <= 1 }', 4],
  ] as const) {
    const { out, errors } = region({ c: source });
    t.deepEqual(errors, [], `${source}: no diagnostic`);
    t.equal(out.kind, 'region', 'a region');
    t.ok(Math.abs(meshArea(out) - area) < 2e-3 * area, `area ${meshArea(out)} ≈ ${area}`);
  }
  t.end();
});

test('1356: the outline of the disc is its circle: no radius at the seam, no point at the centre', t => {
  const { out } = region({ c: DISC });
  t.ok(out.xs.length > 90, 'the circle is drawn');
  for (let i = 0; i < out.xs.length; i++) {
    const r = Math.hypot(out.xs[i], out.ys[i]);
    if (Math.abs(r - 1) > 1e-9) return t.fail(`a boundary vertex at radius ${r}`);
  }
  t.equal(out.breakBefore.length, 0, 'one closed line');
  t.equal(out.xs[0], out.xs[out.xs.length - 1], 'closed');
  t.end();
});

test('1356: a map that folds over itself covers its area once, and its outline is the outer circle', t => {
  const { out } = region({ c: '{ (u*cos(v), u*sin(v)) : 0 <= u <= 1, 0 <= v <= 2.5*pi }' });
  t.ok(meshArea(out) > 1.2 * Math.PI, 'the triangles overlap (a quarter of the disc twice)');
  t.ok(Math.abs(coveredArea(out) - Math.PI) < 0.02, `covered once: ${coveredArea(out)} ≈ π`);
  for (let i = 0; i < out.xs.length; i++) {
    const r = Math.hypot(out.xs[i], out.ys[i]);
    if (Math.abs(r - 1) > 1e-9) return t.fail(`a boundary vertex at radius ${r}`);
  }
  t.pass('every boundary vertex is on the circle');
  t.end();
});

test('1356: where the element is undefined there is a hole, with its edge as boundary', t => {
  const { out, errors } = region({
    c: '{ (u, if(u^2 + v^2 > 0.25, v)) : -1 <= u <= 1, -1 <= v <= 1 }',
  });
  t.deepEqual(errors, [], 'no diagnostic (D10)');
  t.notOk(inside(out.mesh!, 0, 0), 'the centre is not filled');
  t.notOk(inside(out.mesh!, 0.3, 0.3), 'nor inside the hole');
  t.ok(inside(out.mesh!, 0.8, 0.8), 'outside it is');
  const inner = [...out.xs.keys()].filter(i => Math.hypot(out.xs[i], out.ys[i]) < 0.6);
  t.ok(inner.length > 20, 'the hole has an outline');
  t.ok(
    Math.abs(coveredArea(out) - (4 - Math.PI * 0.25)) < 0.1,
    `the square less the hole: ${coveredArea(out)}`
  );
  t.end();
});

test('1356: an open end draws the same fill, never evaluated at the end itself', t => {
  const closed = region({ c: '{ (u*cos(v), u*sin(v)) : 0 <= u <= 1, 0 <= v <= pi }' }).out;
  const open = region({
    c: '{ (u*cos(v), u*sin(v)) / u * u : 0 < u <= 1, 0 <= v <= pi }',
  });
  t.deepEqual(open.errors, [], 'no diagnostic');
  t.ok(Math.abs(meshArea(open.out) - meshArea(closed)) < 1e-3, 'the same area');
  t.equal(
    open.out.mesh!.triangles.length,
    closed.mesh!.triangles.length,
    'the same triangles: u = 0 would be 0/0 and leave a hole'
  );
  t.end();
});

test('1356: a slider in the element or in an end re-runs the lattice', t => {
  const r = region({
    a: { source: 'a := 2', slider: { min: 1, max: 4 } },
    b: { source: 'b := 1', slider: { min: 0.5, max: 2 } },
    c: '{ (u + v*i)^a : 0 <= u <= b, 0 <= v <= 1 }',
  });
  const before = meshArea(r.out);
  const after = meshArea(r.set('a', 3));
  t.notEqual(before, after, 'the exponent moves the region');
  const wider = r.set('b', 2);
  t.ok(wider.extent!.x[1] > r.out.extent!.x[1], 'the end moves it');
  t.end();
});

test('1356: an interval whose upper end is below its lower end has no members', t => {
  const { out } = region({ c: '{ (u, v) : 1 <= u <= 0, 0 <= v <= 1 }' });
  t.equal(out.mesh!.triangles.length, 0, 'no triangles');
  t.equal(out.xs.length, 0, 'no outline');
  t.equal(out.extent, null, 'no extent');
  t.end();
});

test('1356: the compiled and the reference kernels draw the same region', t => {
  const source = '{ (u + v*i)^1.5 : 0 <= u <= 1, 0 <= v <= 1 }';
  const a = region({ c: source }).out;
  const b = region({ c: source }, 'reference').out;
  t.equal(a.mesh!.triangles.length, b.mesh!.triangles.length, 'the same triangles');
  t.ok(Math.abs(meshArea(a) - meshArea(b)) < 1e-9, 'the same area');
  t.equal(a.xs.length, b.xs.length, 'the same outline');
  t.end();
});

test('1356: a triangle whose range reads the other parameter fills the triangle', t => {
  const { out, errors } = region({ c: '{ (t, s) : 0 <= t <= 1, 0 <= s <= t }' });
  t.deepEqual(errors, [], 'no diagnostic');
  t.ok(Math.abs(meshArea(out) - 0.5) < 1e-6, `area ${meshArea(out)} = 1/2`);
  t.end();
});

test('1356: boundary of two triangles that share an edge is the square, not the diagonal', t => {
  const lines = boundary([0, 1, 1, 0], [0, 0, 1, 1], [0, 1, 2, 0, 2, 3]);
  t.equal(lines.length, 1, 'one line');
  t.equal(lines[0].length, 5, 'four edges, closed');
  t.notOk(
    lines[0].some(
      (v, k) => k > 0 && ((v === 0 && lines[0][k - 1] === 2) || (v === 2 && lines[0][k - 1] === 0))
    ),
    'not the diagonal'
  );
  t.end();
});

test('2580: the outline is the same at any size', t => {
  for (const s of [1e-299, 1e-160, 1e160, 1e299]) {
    const at = (v: number[]) => v.map(x => x * s);
    const lines = boundary(at([0, 1, 1, 0]), at([0, 0, 1, 1]), [0, 1, 2, 0, 2, 3]);
    t.deepEqual(
      lines.map(l => l.length),
      [5],
      `a square ${s} across: four edges, closed`
    );
  }
  t.end();
});

const DENSITY = 'f(t) := exp(-t^2 / 2) / sqrt(2 * pi)';
const SLIDER_A = { source: 'a := 1', slider: { min: 0, max: 3.5 } };

/** The cells of an `n` × `n` grid over `box` that one region covers and the other does not. */
function mismatch(p: SetOutput, q: SetOutput, n: number, box: Box): number {
  const a = coverage(p, n, box).hit;
  const b = coverage(q, n, box).hit;
  let k = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) k++;
  return k;
}

test('1403: the area under a curve, `{ (x, y) : -a <= x <= a, 0 <= y <= f(x) }`, is a filled region', t => {
  const r = region({ a: SLIDER_A, f: DENSITY, c: '{ (x, y) : -a <= x <= a, 0 <= y <= f(x) }' });
  t.deepEqual(r.errors, [], 'no diagnostic');
  t.equal(r.out.kind, 'region', 'a region');
  // erf(1/√2) and erf(2/√2): the 68–95 rule.
  t.ok(Math.abs(meshArea(r.out) - 0.682689) < 1e-4, `area ${meshArea(r.out)} ≈ 0.6827`);
  const two = r.set('a', 2);
  t.ok(Math.abs(meshArea(two) - 0.9545) < 1e-4, `a = 2: area ${meshArea(two)} ≈ 0.9545`);
  t.deepEqual(two.extent!.x, [-2, 2], 'from -a to a');
  t.end();
});

test('1403: the two spellings of the area under a positive curve draw the same region', t => {
  const cells = (c: string) => ({ a: SLIDER_A, f: DENSITY, c });
  const y = region(cells('{ (x, y) : -a <= x <= a, 0 <= y <= f(x) }')).out;
  const s = region(cells('{ (x, s * f(x)) : -a <= x <= a, 0 <= s <= 1 }')).out;
  t.ok(Math.abs(meshArea(y) - meshArea(s)) < 1e-12, 'the same area');
  t.equal(y.mesh!.triangles.length, s.mesh!.triangles.length, 'the same triangles');
  t.deepEqual(y.extent, s.extent, 'the same extent');
  const box = { x: [-1.2, 1.2], y: [-0.1, 0.5] } as const;
  t.equal(mismatch(y, s, 300, box), 0, 'no pixel of a 300 × 300 grid differs');
  t.end();
});

test('1403: an interval whose upper end is below its lower end is empty: the first lobe of sin only', t => {
  const lobe = region({ c: '{ (x, y) : 0 <= x <= 2*pi, 0 <= y <= sin(x) }' });
  t.deepEqual(lobe.errors, [], 'no diagnostic');
  const area = meshArea(lobe.out);
  t.ok(Math.abs(area - 2) < 1e-3, `area ${area} ≈ 2, the first lobe`);
  const [, right] = lobe.out.extent!.x;
  t.ok(Math.abs(right - Math.PI) < 1e-6, `the fill ends where the ends cross, at ${right} ≈ π`);
  t.ok(lobe.out.extent!.y[0] > -1e-9, 'nothing below the axis');
  // The rectangle spelling fills both lobes.
  const both = region({ c: '{ (x, s * sin(x)) : 0 <= x <= 2*pi, 0 <= s <= 1 }' }).out;
  t.ok(Math.abs(meshArea(both) - 4) < 4e-3, `the rectangle spelling fills both: ${meshArea(both)}`);
  t.end();
});

test('1403: between two curves that cross, written with min and max', t => {
  const { out, errors } = region({
    c: '{ (x, y) : 0 <= x <= 2*pi, min(sin(x), cos(x)) <= y <= max(sin(x), cos(x)) }',
  });
  t.deepEqual(errors, [], 'no diagnostic');
  const area = meshArea(out);
  // ∫ |sin − cos| over a period is 4√2.
  // The kinks where the curves cross fall between samples: a chord off.
  t.ok(Math.abs(area - 4 * Math.SQRT2) < 5e-3, `area ${area} ≈ 4√2`);
  t.notOk(inside(out.mesh!, 2, 1.5), 'nothing above both curves');
  t.ok(inside(out.mesh!, 2, 0), 'between them');
  t.ok(inside(out.mesh!, 5, 0), 'between them after they cross');
  t.end();
});

test('2508: a region whose caller draws no outline leaves it out, and keeps its triangles', t => {
  const ctx = context();
  const r = compileProgram({ cells: cellsOf({ c: DISC }), axes: ['x', 'y'], complex: 'z' }, ctx);
  const ev = createEvaluator(r.value, ctx);
  const id = ev.plan.cells.c.stages.at(-1)!;
  const drawn = ev.run([id], VIEW).sets[id]!;
  const bare = ev.run([id], { ...VIEW, noOutline: [id] }).sets[id]!;
  t.ok(drawn.xs.length > 90, 'with an outline: the circle');
  t.deepEqual(
    [bare.xs.length, bare.ys.length, bare.breakBefore.length],
    [0, 0, 0],
    'without: none'
  );
  t.deepEqual(
    Array.from(bare.mesh!.triangles),
    Array.from(drawn.mesh!.triangles),
    'the same triangles'
  );
  t.deepEqual(bare.extent, drawn.extent, 'the same extent');
  t.end();
});
