/**
 * The interval kernel of an implicit curve (`interval-codegen.ts`): what
 * it proves is true, and pruning with it draws the same contour.
 */

import test from 'tape';
import { HOST_NAMES, type ProgramInput } from '../analysis/input.js';
import { slotLayout } from '../analysis/slot-layout.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { contourZero } from '../evaluator/contour.js';
import { createEvaluator, loadContour } from '../evaluator/main.js';
import {
  instantiateKernels,
  type PlaneKernel,
  type PlaneNoZeroKernel,
} from '../evaluator/kernels.js';
import { compileProgram } from './program.js';

const registry = composeRegistry();

/** The plane kernel and interval kernel of `source`, an implicit curve, with the slider `a` at `a`. */
function kernels(source: string, a = 0.7) {
  const input: ProgramInput = {
    cells: [
      { id: 'a', source: 'a := 1', slider: { min: -2, max: 2 } },
      { id: 'b', source: 'b := a^2 + 1' },
      { id: 'g', source: 'g := x^2 - a' },
      { id: 'c', source },
    ],
    axes: ['x', 'y'],
    complex: 'z',
    host: HOST_NAMES,
  };
  const compiled = compileProgram(input, { registry }).value;
  const made = instantiateKernels(compiled, registry).kernels;
  const u = new Float64Array(slotLayout(compiled.plan).length).fill(a);
  for (const k of Object.values(made)) if (k.kind === 'uniforms') k.run(u);
  const stage = compiled.plan.stages.find(s => s.kind === 'cpu-contour');
  const plane = stage && made[stage.id];
  if (!plane || plane.kind !== 'plane') return null;
  const run = plane.run as PlaneKernel;
  const noZero = plane.noZero as PlaneNoZeroKernel | undefined;
  return {
    f: (x: number, y: number) => run(x, y, u),
    noZero:
      noZero && ((xa: number, xb: number, ya: number, yb: number) => noZero(xa, xb, ya, yb, u)),
  };
}

/** A small deterministic generator. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface Lines {
  xs: Float64Array;
  ys: Float64Array;
  breakBefore: readonly number[];
}

/** The largest distance from a vertex of `a` to the polylines of `b`. */
function distance(a: Lines, b: Lines): number {
  if (a.xs.length === 0) return 0;
  if (b.xs.length === 0) return Infinity;
  const breaks = new Set(b.breakBefore);
  let worst = 0;
  for (let i = 0; i < a.xs.length; i++) {
    const px = a.xs[i];
    const py = a.ys[i];
    let best = Infinity;
    for (let j = 0; j < b.xs.length; j++) {
      // The segment j → j + 1, or the point j alone at a polyline's end.
      const joined = j + 1 < b.xs.length && !breaks.has(j + 1);
      const ux = joined ? b.xs[j + 1] - b.xs[j] : 0;
      const uy = joined ? b.ys[j + 1] - b.ys[j] : 0;
      const len = ux * ux + uy * uy;
      const w =
        len > 0 ? Math.min(1, Math.max(0, ((px - b.xs[j]) * ux + (py - b.ys[j]) * uy) / len)) : 0;
      const ex = px - b.xs[j] - w * ux;
      const ey = py - b.ys[j] - w * uy;
      const d = ex * ex + ey * ey;
      if (d < best) best = d;
    }
    if (best > worst) worst = best;
  }
  return Math.sqrt(worst);
}

/** Curves the generator bounds, with operations of every rule. */
const BOUNDED = [
  'x^2 + y^2 = 4',
  'sin(x) = sin(y) + 0.5',
  'sin(x * y) = a',
  'cos(x) * cos(y) = 0.3',
  'tan(x * y) = 1',
  'y^2 / 2 - cos(x) = 0.3',
  '1 / x + 1 / y = 1',
  'y^2 = x^3 - 3 * x',
  'x^(-2) + y = 2',
  'sqrt(x) = y^2',
  'log(x) = y^2 - 1',
  'exp(x) - y = 10',
  'abs(x) + abs(y) = 1',
  'y^3 = floor(x) + 0.5',
  'y^2 = x^1.5 - 1',
  'x^y = 2',
  'max(abs(x), abs(y)) = b',
  'min(x, y) = sin(3 * x) - 0.1',
  'atan(y / x) = a',
  'sinh(x) = cosh(y) - 2',
  'tanh(x * y) = y / 3',
  'y^2 = g',
  'y^2 = 2^(x^2) - 3',
  '(x^2 + y^2 - 1)^3 = x^2 * y^3',
  'sign(x) * y = cbrt(x)',
  'y^2 = x - round(x)',
  'atanh(x) = y^3 + y',
  'acosh(x) = y + 1',
  'log2(x) + log10(y) = 0',
  // Over ℂ: rectangles.
  'abs(z^2 - 1) = 1',
  'abs((z - a) / (z + 1 - 0.5 * i)) = 1',
  'im((z - 1) / (z + 1) * (2 + i)) = 0',
  're(z^3) = 1',
  'abs(1 / z + z) = 2',
  're(conj(z) * z^2) = im(z)',
  're(exp(z)) = 0.5',
  'abs(exp(z) - 1) = b',
  'im(z^(-2)) = 1',
  // A complex root: a number that may not be real (ticket 2766).
  'abs(z - 1) * abs(z + 1) = sqrt(a)',
  'x^2 + y^2 = 3 * sqrt(a)',
];

/** Random boxes per curve (ticket 2450: 4000 took most of this file's 3 s). */
const BOXES = 1000;

test('interval kernel: a box it calls free of zeros has none', t => {
  const next = rng(20261216);
  for (const source of BOUNDED) {
    const k = kernels(source);
    if (!k?.noZero) {
      t.fail(`${source}: no interval kernel`);
      continue;
    }
    let proven = 0;
    let wrong = '';
    for (let n = 0; n < BOXES && !wrong; n++) {
      // Boxes of every size, some far out, some around the origin.
      const size = 10 ** (-3 + 4.5 * next());
      const reach = n % 3 === 0 ? 100 : 6;
      const xa = (next() - 0.5) * 2 * reach;
      const ya = (next() - 0.5) * 2 * reach;
      const xb = xa + size * next();
      const yb = ya + size * next();
      if (!k.noZero(xa, xb, ya, yb)) continue;
      proven++;
      let sign = 0;
      for (let i = 0; i <= 12 && !wrong; i++) {
        for (let j = 0; j <= 12; j++) {
          const v = k.f(xa + ((xb - xa) * i) / 12, ya + ((yb - ya) * j) / 12);
          if (!Number.isFinite(v)) continue;
          const s = v > 0 ? 1 : v < 0 ? -1 : 0;
          if (s === 0 || (sign !== 0 && s !== sign)) {
            wrong = `[${xa}, ${xb}] × [${ya}, ${yb}]`;
            break;
          }
          sign = s;
        }
      }
    }
    t.equal(wrong, '', `${source}: no zero in a proven box`);
    t.ok(proven > BOXES / 20, `${source}: it proves boxes (${proven} of ${BOXES})`);
  }
  t.end();
});

/**
 * Curves dense enough over the view below that pruning proves nothing:
 * 10⁵–10⁶ evaluations each, most of the file's time (ticket 2450). "A
 * dense curve is not pruned" covers them.
 */
const DENSE = new Set(['sin(x * y) = a', 'tan(x * y) = 1', 'y^2 = 2^(x^2) - 3']);

test('interval kernel: pruning draws the same contour', t => {
  for (const source of BOUNDED) {
    if (DENSE.has(source)) continue;
    const k = kernels(source);
    if (!k?.noZero) continue;
    // One off-center view, far enough out that pruning skips most of it
    // (ticket 2450 dropped a second view, [-5, 5]², that caught nothing more).
    for (const [x, y] of [
      [
        [-1.3, 30],
        [-22, 9.1],
      ],
    ] as const) {
      // No `focus`: a contour that takes itself for dense draws only its
      // focus, and unpruned, huge values far from a curve can make it.
      const o = { nx: 150, ny: 130 };
      const plain = contourZero(k.f, x, y, o);
      const pruned = contourZero(k.f, x, y, { ...o, noZero: k.noZero });
      // The same curve: each one's vertices lie on the other's polylines.
      // Not the same vertices: unpruned, the refinement search starts
      // from, and spreads through, cells that hold nothing (where the
      // values are huge, say), and so samples the curve more finely.
      const cell = Math.hypot((x[1] - x[0]) / o.nx, (y[1] - y[0]) / o.ny);
      // Nothing pruned is the same computation: compared outright.
      const unpruned = pruned.evals === plain.evals;
      const same = unpruned
        ? plain.xs.length === pruned.xs.length && plain.xs.every((v, i) => v === pruned.xs[i])
        : Math.max(distance(plain, pruned), distance(pruned, plain)) <= 0.25 * cell &&
          // A touch counted where a box is proven empty was not one.
          pruned.touches <= plain.touches;
      t.ok(
        same,
        `${source} over [${x}] × [${y}]: ${plain.xs.length} points, ${pruned.evals} of ${plain.evals} evaluations`
      );
    }
  }
  t.end();
});

test('interval kernel: none where nothing can be proven', t => {
  // A complex function with no rule, a conditional, a real one with none.
  for (const source of [
    'abs(sqrt(z) - 1) = 1',
    'arg(z^2) = 1',
    'if(x > 0, x, y) = 1',
    'gamma(x) = y',
  ]) {
    const k = kernels(source);
    t.notOk(k?.noZero, `${source}: no interval kernel`);
  }
  // A part with no rule leaves the box unproven, not wrongly proven.
  const k = kernels('y = sin(x) + gamma(x)');
  t.notOk(k?.noZero, 'a sum with an unbounded term has none either');
  t.end();
});

test('2766: a curve that reads a complex number is pruned', t => {
  const source = 'abs(z - 1) * abs(z + 1) = sqrt(a)';
  const k = kernels(source)!;
  const o = { nx: 200, ny: 200 };
  const whole = contourZero(k.f, [-6, 6], [-6, 6], o);
  const pruned = contourZero(k.f, [-6, 6], [-6, 6], { ...o, noZero: k.noZero! });
  t.ok(pruned.xs.length > 100, `the oval is drawn (${pruned.xs.length} points)`);
  t.ok(
    pruned.evals < 0.2 * whole.evals,
    `a fifth of the evaluations or less (${pruned.evals} of ${whole.evals})`
  );
  const none = kernels(source, -0.7)!;
  t.equal(
    contourZero(none.f, [-6, 6], [-6, 6], { ...o, noZero: none.noZero! }).xs.length,
    0,
    'no curve where the number is not real'
  );
  t.end();
});

test('interval kernel: a dense curve is not pruned', t => {
  const k = kernels('sin(x * y) = a')!;
  const o = { nx: 200, ny: 200 };
  const pruned = contourZero(k.f, [-300, 300], [-300, 300], { ...o, noZero: k.noZero! });
  t.ok(
    pruned.intervalEvals > 0 && pruned.intervalEvals < 0.1 * 200 * 200,
    `it stops at the level that proves little (${pruned.intervalEvals} boxes)`
  );
  t.equal(
    pruned.evals,
    contourZero(k.f, [-300, 300], [-300, 300], o).evals,
    'and nothing is pruned'
  );
  const sparse = contourZero(kernels('x^2 + y^2 = 4')!.f, [-5, 5], [-5, 5], {
    ...o,
    noZero: kernels('x^2 + y^2 = 4')!.noZero!,
  });
  t.ok(
    sparse.evals < 0.2 * 201 * 201,
    `a circle evaluates a fifth of the grid or less (${sparse.evals})`
  );
  t.end();
});

/** Real parts that a default cell computes past the real domain of the function inside. */
const PAST_DOMAIN = [
  ...['sqrt', 'log', 'log2', 'log10', 'acosh', 'asin', 'acos', 'atanh'].map(g => `re(${g}(x))`),
  'sin(asin(x))',
  'cos(acos(x))',
  'cosh(acosh(x))',
  'tanh(atanh(x))',
  'exp(log(x))',
  'sqrt(x)^2',
  're(x^0.5)',
  're(x^1.5) + x',
  're(x^a)',
  're(asin(x)^2)',
  're(1 / acosh(x))',
  're(sqrt(x - 1) * sqrt(x - 2))',
];

test('2592: no box is called empty that the curve passes, past a real domain', t => {
  for (const g of PAST_DOMAIN) {
    // `= y` would be drawn as a graph, with no contour.
    const k = kernels(`${g} = sinh(y)`);
    if (!k) {
      t.fail(`${g}: no kernel`);
      continue;
    }
    const sign = Math.sign(k.f(0.5, 6));
    const random = rng(7);
    let lost = 0;
    let points = 0;
    for (let i = 0; i < 400; i++) {
      const x = -5 + 10 * random();
      const y = Math.asinh(-sign * k.f(x, 0)); // f is ±(g − sinh(y))
      // A point of the curve where f changes sign.
      const d = 1e-4 * (1 + Math.abs(y));
      if (!(k.f(x, y - d) * k.f(x, y + d) < 0)) continue;
      points++;
      const r = 10 ** (-4 * random());
      const [u, v] = [random() * r, random() * r];
      if (k.noZero?.(x - u, x - u + r, y - v, y - v + r)) lost++;
    }
    t.ok(points > 50, `${g}: ${points} points of the curve`);
    t.equal(lost, 0, `${g}: none in a box called empty`);
  }
  t.end();
});

test('2592: sin(asin(x))^2 + sin(asin(y))^2 = 9 is the circle of radius 3', t => {
  const k = kernels('sin(asin(x))^2 + sin(asin(y))^2 = 9')!;
  const out = contourZero(k.f, [-5, 5], [-5, 5], { nx: 100, ny: 100, noZero: k.noZero! });
  t.ok(out.xs.length > 100, `${out.xs.length} points`);
  let worst = 0;
  for (let i = 0; i < out.xs.length; i++) {
    worst = Math.max(worst, Math.abs(Math.hypot(out.xs[i], out.ys[i]) - 3));
  }
  t.ok(worst < 1e-2, `on the circle to ${worst.toExponential(1)}`);
  // All of it: its polylines are as long as the circle.
  const breaks = new Set(out.breakBefore);
  let length = 0;
  for (let i = 1; i < out.xs.length; i++) {
    if (!breaks.has(i)) length += Math.hypot(out.xs[i] - out.xs[i - 1], out.ys[i] - out.ys[i - 1]);
  }
  t.ok(Math.abs(length - 6 * Math.PI) < 0.01, `without gaps: ${length.toFixed(3)} long`);
  t.end();
});

test("intervals: a family's members are pruned as single curves are (ticket 2602)", async t => {
  await loadContour();
  const run = (sources: string[]) => {
    const input: ProgramInput = {
      cells: sources.map((source, i) => ({ id: `c${i}`, source })),
      axes: ['x', 'y'],
      complex: 'z',
      host: HOST_NAMES,
    };
    const compiled = compileProgram(input, { registry }).value;
    const ev = createEvaluator(compiled, { registry });
    const [x, y] = compiled.plan.axes;
    const out = ev.run(ev.all(), {
      ranges: { [x]: [-6, 6], [y]: [-4.5, 4.5] },
      pixels: { [x]: 400, [y]: 300 },
    });
    return Object.values(out.contours);
  };
  for (const [name, family, member] of [
    ['a list', ['c := [1, 2, 4]', 'x^2 + y^2 = c^2'], (c: number) => `x^2 + y^2 = (${c})^2`],
    ['a set', ['{ x^2 + y^2 = k^2 : k in [1, 2, 4] }'], (c: number) => `x^2 + y^2 = (${c})^2`],
    // A sum has no bounds: every member is contoured over the whole window.
    [
      'a member with no bounds',
      ['c := [1, 2, 4]', 'sum(sin(j * x) * cos(j * y), j in 1..3) = c / 4'],
      (c: number) => `sum(sin(j * x) * cos(j * y), j in 1..3) = ${c} / 4`,
    ],
  ] as const) {
    const [whole] = run([...family]);
    const parts = [1, 2, 4].map(c => run([member(c)])[0]);
    const joined = (f: (p: (typeof parts)[0]) => Float64Array) => parts.flatMap(p => [...f(p)]);
    t.ok(whole.xs.length > 100, `${name}: drawn`);
    t.deepEqual(
      [...whole.xs],
      joined(p => p.xs),
      `${name}: the x of each member alone`
    );
    t.deepEqual(
      [...whole.ys],
      joined(p => p.ys),
      `${name}: the y of each member alone`
    );
    const alone = parts.reduce((n, p) => n + p.evals, 0);
    t.ok(whole.evals <= 1.1 * alone, `${name}: ${whole.evals} evaluations, ${alone} alone`);
  }
  t.end();
});
