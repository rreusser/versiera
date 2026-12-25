/**
 * Ticket 1346, D53 §7 and D54 §1: a collection whose members read the
 * axes is a family, each member drawn as it would be alone. Graphs and
 * implicit curves are drawn once per member into one buffer with breaks;
 * fields and regions are the `family-of-fields` limit.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { loadContour } from '../evaluator/contour-load.js';
import type { CellInput, Diagnostic, PerSample, ProgramInput } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const VIEW = {
  ranges: { [X]: [-4, 4] as [number, number], [Y]: [-4, 4] as [number, number] },
  pixels: { [X]: 200, [Y]: 200 },
};

const PER_SAMPLE: PerSample = {
  'explicit-curve': ['lineWidth', 'opacity'],
  'implicit-curve': ['lineWidth', 'opacity'],
  'parametric-curve': ['lineWidth', 'opacity'],
};

const BASE: Record<string, string> = {
  ca: 'a := {1, 2, 3}',
  cc: 'c := {4, 5}',
  cm: 'm := [1, 2, 3]',
  cb: 'b := [4, 5, 6]',
  cr: 'r := {1, 2, 3}',
  cf: 'family := { y = k*x : k in 1..3 }',
};

const input = (out: Omit<CellInput, 'id'>): ProgramInput => ({
  cells: [
    ...Object.entries(BASE).map(([id, source]) => ({ id, source })),
    { id: 'out', perSample: PER_SAMPLE, ...out },
  ],
  axes: ['x', 'y'],
  complex: 'z',
});

const errorsOn = (diagnostics: readonly Diagnostic[]) =>
  diagnostics.filter(d => d.cellId === 'out' && d.severity === 'error');

/** Cell `out`'s curves: the number of pieces and its output. */
function drawn(out: Omit<CellInput, 'id'>) {
  const r = compileProgram(input(out), ctx);
  const ev = createEvaluator(r.value, ctx);
  const ran = ev.run(ev.all(), VIEW);
  const stage = r.value.plan.cells.out?.stages.at(-1);
  const o =
    stage === undefined ? undefined : (ran.curves[stage] ?? ran.contours[stage] ?? ran.sets[stage]);
  const starts = o ? [0, ...(o.breakBefore ?? []).filter(b => b > 0)] : [];
  return { r, o, starts, reason: r.value.plan.cells.out?.drawing.drawable.reason ?? '' };
}

test('1346: every line of "What must work" draws its number of curves', async t => {
  await loadContour();
  const cases: [string, number, RegExp][] = [
    ['y = m*x + b', 3, /^a list of 3 curves: `y = m\*x \+ b` for each position of m and b$/],
    ['y = a*x + c', 6, /^a set of 6 curves: `y = a\*x \+ c` for each member of a and c$/],
    ['sin(a * x)', 3, /^a set of 3 curves/],
    ['x^2 + y^2 = a^2', 3, /^a set of 3 curves/],
    ['{ y = p*x + q : p in a, q in a }', 9, /^a set of 9 curves.*for each value of p and q$/],
    ['[ y = s*x + t : s in m, t in b ]', 9, /^a list of 9 curves/],
    ['{ sin(k * x) : k in 1..4 }', 4, /^a set of 4 curves/],
    ['{ y = k*x : k in -2..2..0.5 }', 9, /^a set of 9 curves/],
    [
      '{ (r*cos(t), r*sin(t)) : 0 <= t <= 2*pi }',
      3,
      /^a set of 3 curves over 0 <= t <= 2 \* pi, one per r = 1, 2, 3$/,
    ],
    ['family', 3, /^a set of 3 curves: `family` for each value of k$/],
  ];
  for (const [source, n, reason] of cases) {
    const { r, starts } = drawn({ source });
    t.deepEqual(errorsOn(r.diagnostics), [], `${source}: no error`);
    t.equal(starts.length, n, `${source}: ${n} curves`);
    t.match(drawn({ source }).reason, reason, `${source}: ${drawn({ source }).reason}`);
  }
  t.end();
});

/** Each line's slope and intercept, from its first two samples. */
function lines(source: string): [number, number][] {
  const { o, starts } = drawn({ source });
  return starts.map(s => {
    const [x1, x2, y1, y2] = [o!.xs[s], o!.xs[s + 1], o!.ys[s], o!.ys[s + 1]];
    const m = (y2 - y1) / (x2 - x1);
    return [Math.round(m * 1000) / 1000, Math.round((y1 - m * x1) * 1000) / 1000];
  });
}

test('1346: lists pair by position, sets multiply, in order', t => {
  t.deepEqual(lines('y = m*x + b'), [
    [1, 4],
    [2, 5],
    [3, 6],
  ]);
  t.deepEqual(lines('y = a*x + c'), [
    [1, 4],
    [1, 5],
    [2, 4],
    [2, 5],
    [3, 4],
    [3, 5],
  ]);
  t.end();
});

test('1346: a display expression reads the member, on graphs and implicit curves', async t => {
  await loadContour();
  for (const source of ['y = a*x + c', 'x^2 + y^2 = a*c']) {
    const { r, o, starts } = drawn({
      source,
      display: { opacity: 'a / 3', lineWidth: 'c - 3' },
    });
    t.deepEqual(errorsOn(r.diagnostics), [], `${source}: no error`);
    t.equal(r.value.plan.display.out.opacity.kind, 'sample', `${source}: per member`);
    const at = (name: string) => starts.map(s => Math.round(o!.attributes![name][s] * 1000) / 1000);
    t.deepEqual(at('lineWidth'), [1, 2, 1, 2, 1, 2], `${source}: a width per member`);
    t.deepEqual(
      at('opacity'),
      [0.333, 0.333, 0.667, 0.667, 1, 1],
      `${source}: an opacity per member`
    );
  }
  t.end();
});

test('1346: a set of fields or regions is not-supported, never a type error', t => {
  for (const source of ['a*x + y', 'y < a*x', 'x^2 + y^2 < a']) {
    const errs = errorsOn(compileProgram(input({ source }), ctx).diagnostics);
    t.equal(errs.length, 1, `${source}: one error`);
    t.equal(errs[0]?.code, 'not-supported', `${source}: not-supported`);
    t.match(errs[0]?.message ?? '', /fields or regions/, `${source}: ${errs[0]?.message}`);
  }
  t.end();
});

test('1346: a relation between two sets with no axis is a set of booleans, not drawn', t => {
  const r = compileProgram(input({ source: 'a = c' }), ctx);
  t.deepEqual(errorsOn(r.diagnostics), [], 'no error');
  t.match(
    r.value.plan.cells.out?.drawing.drawable.reason ?? '',
    /^a set of booleans, one per member of a and c/,
    'says what it is'
  );
  t.end();
});

test('1346: a family follows a slider without a new shader', t => {
  const r = compileProgram(
    {
      cells: [
        { id: 'k', source: 'k := 1', slider: { min: 0, max: 2 } },
        { id: 'a', source: 'a := { j : j in 1..50 }' },
        { id: 'out', source: 'y = k * a * x / 50' },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    } as ProgramInput,
    ctx
  );
  t.deepEqual(errorsOn(r.diagnostics), [], 'no error');
  const ev = createEvaluator(r.value, ctx);
  const first = ev.run(ev.all(), VIEW);
  const stage = r.value.plan.cells.out!.stages.at(-1)!;
  const moved = ev.run(ev.setUniform(symbolId('def:k'), 2), VIEW);
  t.equal((first.curves[stage].breakBefore ?? []).length, 49, '50 lines');
  t.ok(moved.curves[stage], 'recomputed on the move');
  const i = first.curves[stage].xs.findIndex(v => v > 1);
  t.ok(
    Math.abs(moved.curves[stage].ys[i] - 2 * first.curves[stage].ys[i]) < 1e-9,
    'the slider scales every line'
  );
  t.end();
});

/** Each curve's value at its last sample, x = 4, without those that have none. */
const atEnd = (source: string, defs: Record<string, string> = {}) => {
  const cells = Object.entries(defs).map(([id, text]) => ({ id, source: text }));
  const r = compileProgram(
    { cells: [...cells, { id: 'out', source }], axes: ['x', 'y'], complex: 'z' },
    ctx
  );
  const ev = createEvaluator(r.value, ctx);
  // With no pixel scale, the curve ends at the view's edge.
  const stage = r.value.plan.cells.out?.stages.at(-1);
  const o = stage && ev.run(ev.all(), { ranges: VIEW.ranges }).curves[stage];
  const { xs = [], ys = [] } = (o || {}) as { xs?: ArrayLike<number>; ys?: ArrayLike<number> };
  const ends = Array.from(xs)
    .flatMap((x, i) => (i === xs.length - 1 || xs[i + 1] < x ? [ys[i]] : []))
    .filter(y => !Number.isNaN(y))
    .map(y => Math.round(y * 100) / 100);
  return { errors: errorsOn(r.diagnostics).map(d => d.message), ends };
};

test('1402: a graph over members of any kind draws each', t => {
  const P = { p: 'P := {(3, 4), (6, 8)}' };
  const cases: [string, number[], Record<string, string>?][] = [
    // Points: one parameter per component.
    ['y = abs(P) * x', [20, 40], P],
    ['{ y = abs(q) * x : q in P }', [20, 40], P],
    ['{ y = q[0]*x + q[1] : q in P }', [16, 32], P],
    ['{ y = u*x + v : (u, v) in P }', [16, 32], P],
    ['{ y = q[0]*x : q in P, q[0] > 3 }', [24], P],
    ['{ y = q[0][1]*x + q[1] : q in [((1, 2), 3), ((4, 5), 6)] }', [11, 26]],
    ['y = abs(Q) * x + e2', [21, 42], { q: 'Q := [(3, 4), (6, 8)]', e: 'e2 := [1, 2]' }],
    // Complex numbers keep their imaginary parts.
    ['y = abs(W) * x', [4, 8, 20], { w: 'W := [1, 2*i, 3 + 4*i]' }],
    ['{ y = re(w)*x + im(w) : w in [i, 1 + i] }', [1, 5]],
    ['{ y = abs(w)*k*x : w in [i, 3 + 4*i], k in 1..2 }', [4, 8, 20, 40]],
    // Strings.
    ["{ y = if(s == 'a', 1, 2)*x : s in ['a', 'b'] }", [4, 8]],
    // Lists, at any depth, of one length or several.
    ['y = [[1, 2], [3, 4]] * x', [4, 8, 12, 16]],
    ['y = [[1, 2], [3]] * x', [4, 8, 12]],
    ['y = [[[1, 2], [3, 4]], [[5, 6], [7, 8]]] * x', [4, 8, 12, 16, 20, 24, 28, 32]],
    ['{ y = sum(l)*x : l in [[1, 2], [3, 4, 5]] }', [12, 48]],
    ['{ y = k*x + [k, 10*k] : k in 1..2 }', [5, 14, 10, 28]],
    // Members that read the axes.
    ['{ y = g*k : g in [x^2, x], k in 1..2 }', [16, 32, 4, 8]],
    ['[x^2, x]', [16, 4]],
    ['{x^2, x}', [16, 4]],
    ['[1, x]', [1, 4]],
    ['[[x^2, x], [1, 2]]', [16, 4, 1, 2]],
  ];
  for (const [source, want, defs] of cases) {
    const { errors, ends } = atEnd(source, defs);
    t.deepEqual(errors, [], `${source}: no error`);
    t.deepEqual(ends, want, source);
  }
  t.end();
});

test('1402: graphs joined to a length that follows a slider draw each', t => {
  const r = compileProgram(
    {
      cells: [
        { id: 'n', source: 'n := 3', slider: { min: 1, max: 9, step: 1 } },
        { id: 'l', source: 'L := join([x, x^2], [k*x : k in 1..n])' },
        { id: 'out', source: 'L' },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.deepEqual(errorsOn(r.diagnostics), []);
  const ev = createEvaluator(r.value, ctx);
  const curve = ev.run(ev.all(), VIEW).curves[r.value.plan.cells.out.stages.at(-1)!];
  t.equal(1 + (curve.breakBefore ?? []).filter(b => b > 0).length, 5, 'two and n = 3 curves');
  t.end();
});

test('1402: equations written out one by one draw each', async t => {
  await loadContour();
  const cases: [string, number, string][] = [
    ['[x = 1, y = x^2]', 2, 'a list of 2 curves: `[x = 1, y = x^2]` for each member'],
    ['{x = 1, x = 2, x = 3}', 3, 'a set of 3 curves: `{x = 1, x = 2, x = 3}` for each member'],
    ['{ q : q in [x = 1, x = 2] }', 2, ''],
    ['[[x = 1, x = 2], [x = 3]]', 3, ''],
    ['abs((x, y) - [(-2, 0), (2, 0)]) = 1', 2, ''],
  ];
  for (const [source, n, reason] of cases) {
    const d = drawn({ source });
    t.deepEqual(errorsOn(d.r.diagnostics), [], `${source}: no error`);
    t.equal(d.starts.length, n, `${source}: ${n} curves`);
    if (reason) t.equal(d.reason, reason);
  }
  const { r } = drawn({ source: '[x < 1, x = 2]' });
  t.match(errorsOn(r.diagnostics)[0]?.message ?? '', /fields or regions/, 'regions are a limit');
  t.end();
});

test('2757: a family of implicit curves with no members draws nothing', async t => {
  await loadContour();
  const empty: [string, string[]][] = [
    ['x^2 + y^2 = {}', []],
    ['x^2 + y^2 = []', []],
    ['{ x^2 + y^2 = q^2 : q in 1..n }', ['n := 0']],
    ['x^2 + y^2 = s^2', ['n := 0', 's := 1..n']],
  ];
  for (const [source, defs] of empty) {
    const r = compileProgram(
      {
        cells: [...defs.map((d, k) => ({ id: `d${k}`, source: d })), { id: 'out', source }],
        axes: ['x', 'y'],
        complex: 'z',
      },
      ctx
    );
    t.deepEqual(errorsOn(r.diagnostics), [], `${source}: no error`);
    const ev = createEvaluator(r.value, ctx);
    const stage = r.value.plan.cells.out.stages.at(-1)!;
    const ran = { o: undefined as ReturnType<typeof ev.run>['contours'][typeof stage] | undefined };
    t.doesNotThrow(() => (ran.o = ev.run(ev.all(), VIEW).contours[stage]), `${source}: runs`);
    t.equal(ran.o?.xs.length, 0, `${source}: no vertex`);
    t.deepEqual(ran.o?.breakBefore, [], `${source}: no piece`);
    t.equal(ran.o?.members?.length, 0, `${source}: no member`);
  }
  t.end();
});

test('1402: a display expression reads the point a graph is drawn for', t => {
  const widths: [string, string][] = [
    ['y = abs(P) * x', 'abs(P)'],
    ['{ y = abs(q) * x : q in P }', 'q[0]'],
    ['{ y = u * x + v : (u, v) in P }', 'u'],
    ['{ y = m * x : k in 1..2, m := 2*k }', 'm'],
    ['{ (u + t, v) : (u, v) in P, 0 <= t <= 1 }', 'v'],
    ['{ y = abs(w) * x : w in [1, 2*i] }', 'abs(w)'],
    ['{ y = q[0] * x : q in [[1, 2], [3, 4]] }', 'q[1]'],
    ['abs((x, y) - P) = 1', 'abs(P)'],
  ];
  for (const [source, lineWidth] of widths) {
    const r = compileProgram(
      {
        cells: [
          { id: 'p', source: 'P := [(3, 4), (6, 8)]' },
          { id: 'out', source, perSample: PER_SAMPLE, display: { lineWidth } },
        ],
        axes: ['x', 'y'],
        complex: 'z',
      },
      ctx
    );
    t.deepEqual(
      errorsOn(r.diagnostics).map(d => d.message),
      [],
      `${source}, ${lineWidth}`
    );
  }
  const points = compileProgram(
    {
      cells: [
        {
          id: 'out',
          source: '{ (u, v) : (u, v) in [(3, 4), (6, 8)] }',
          perSample: { 'point-set': ['pointSize'] },
          display: { pointSize: 'u' },
        },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.equal(
    points.diagnostics.find(d => d.severity !== 'info')?.code,
    'display-not-per-sample',
    'a pattern over listed points says what `q` would'
  );
  t.match(
    drawn({ source: '{ y = abs(q) * x : q in [(3, 4), (6, 8)] }' }).reason,
    /for each value of q$/,
    'described by the name, not its components'
  );
  t.end();
});
