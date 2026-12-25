/**
 * A function's body is built once for equal arguments under one written
 * call (ticket 2600): functions that each call the one before twice plan
 * in time linear in their number, and draw what they did.
 */
import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { analyzeAndPlan } from './analyze.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import {
  callList,
  checkLists,
  children,
  pickCount,
  pickList,
  statementRoots,
  walkNodes,
  type Node,
} from './ir.js';
import { nodeText } from './node-text.js';
import { firstMissingIn, partiallyDefinedIn } from './realness.js';
import { slotLayout } from './slot-layout.js';

const ctx = { registry: composeRegistry([]) };

function compile(cells: readonly string[]) {
  const r = compileProgram(
    { cells: cells.map((source, i) => ({ id: `c${i}`, source })), axes: ['x', 'y'], complex: 'z' },
    ctx
  );
  const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
  return { errors, value: r.value!, diagnostics: r.diagnostics };
}

/** The first drawing's values at x = 1 … 2, through its kernel. */
function curve(cells: readonly string[]): number[] {
  const { value, errors } = compile(cells);
  if (errors.length > 0) throw new Error(errors[0]);
  const ev = createEvaluator(value, ctx);
  const [x, y] = ev.plan.axes;
  const out = ev.run(ev.all(), {
    ranges: { [x]: [1, 2], [y]: [0, 10] },
    pixels: { [x]: 100, [y]: 100 },
  });
  const { xs, ys } = Object.values(out.curves)[0];
  return [...xs].flatMap((v, i) => [v, ys[i]]);
}

const chain = (n: number, first: string, next: (f: string) => string) => [
  `f0(x) := ${first}`,
  ...Array.from({ length: n }, (_, k) => `f${k + 1}(x) := ${next(`f${k}`)}`),
  `y = f${n}(x)`,
];

test('2600: forty functions that call the one before twice plan, and are right', t => {
  // 2⁴⁰ bodies, when each call builds its own.
  const points = curve(chain(40, 'x', f => `${f}(x) + 1 / ${f}(x)`));
  let worst = 0;
  for (let i = 0; i < points.length; i += 2) {
    let v = points[i];
    for (let k = 0; k < 40; k++) v += 1 / v;
    worst = Math.max(worst, Math.abs(points[i + 1] / v - 1));
  }
  t.ok(points.length > 2 && worst < 1e-6, `the recursion's values (${worst.toExponential(1)})`);
  t.deepEqual(
    compile(chain(40, 'x', f => `${f}(x + 1) - ${f}(x + 1) / 3`)).errors,
    [],
    'and where the argument is written out twice'
  );
  t.end();
});

test('2600: a body is not shared where that would change what is drawn', t => {
  const count = (cells: string[]) => {
    const { value, errors } = compile(cells);
    t.deepEqual(errors, [], cells.at(-1));
    const d = value.plan.cells[`c${cells.length - 1}`].drawing.drawable;
    return 'reason' in d ? d.reason : '';
  };
  const set = ['g(t) := {1, 2} * t', 'h(t) := g(t) + g(t)', 'y = h(x)'];
  const direct = ['y = {1, 2} * x + {1, 2} * x'];
  t.ok(/set of \d+ curves/.test(count(set)), "a function's set is read once per member");
  t.notEqual(count(direct), '', 'as it is when written out');
  // The missing value of an `if` and a number that looks the same are two arguments.
  const missing = curve([
    'g(t) := t',
    'h(t) := g(if(t > 5, 1)) + 0 * g(0 / 0)',
    'k(t) := if(t > 5, h(t), t)',
    'y = k(x)',
  ]);
  t.ok(missing.length > 2 && missing.every(Number.isFinite), 'a missing value stays its own');
  t.end();
});

test('2600: a message names a call that is not real once', t => {
  const { diagnostics } = compile([
    'g(t) := if(t > 0, sqrt(t))',
    'h(t) := g(t) + g(t)',
    'y = h(x)',
  ]);
  const message = diagnostics.find(d => d.code === 'partly-drawn')?.message ?? '';
  t.equal(message.split('is not real where').length, 2, message);
  const direct = compile(['y = sqrt(x) + sqrt(x) * x']).diagnostics;
  const said = direct.find(d => d.code === 'partly-drawn')?.message ?? '';
  t.equal(said.split('is not real where').length, 2, `written twice: ${said}`);
  t.end();
});

test('2600: the code of a chain of functions is that of a chain of names', t => {
  const named = [
    'a0 := sin(x) + 2',
    ...Array.from({ length: 8 }, (_, k) => `a${k + 1} := a${k} + 1 / a${k}`),
    'y = a8',
  ];
  const source = (cells: readonly string[]) =>
    Object.values(compile(cells).value.code).map(c => ('source' in c ? c.source : ''));
  const functions = source(chain(8, 'sin(x) + 2', f => `${f}(x) + 1 / ${f}(x)`));
  t.ok(
    functions.some(s => s.includes('sin')),
    'there is code to compare'
  );
  t.deepEqual(functions, source(named), 'the emitted JavaScript');
  t.end();
});

test('2600: a value two slots read and a list holds is computed into one slot', t => {
  const long = Array.from({ length: 12 }, (_, k) => `sin(${k + 1} * a) / ${k + 2}`).join(' + ');
  const cells = [
    { id: 's', source: 's := 1', slider: { min: 0, max: 4 } },
    { id: 'g', source: `g(a) := ${long}` },
    { id: 'h', source: 'h(a) := g(a) * g(a + 1) + g(a)' },
    { id: 'L', source: 'L(a) := [h(a) + g(a), g(a + 1), g(a)]' },
    { id: 'M', source: 'M := L(s)' },
    { id: 'y', source: 'y = h(s) * x + sum(M[q] * x^q, q in 0..2)' },
  ];
  const { value, diagnostics } = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  t.deepEqual(
    diagnostics.filter(d => d.severity === 'error').map(d => d.message),
    [],
    'it compiles'
  );
  const derived = value.plan.slots.flatMap(s =>
    s.source.kind === 'derived' ? [value.program.node(s.source.node).hash] : []
  );
  t.ok(derived.length > 2, `${derived.length} slots`);
  t.equal(new Set(derived).size, derived.length, 'each holds a value of its own');
  t.end();
});

test('2733: codegen asks a question of a shared body once per node, not once per path', t => {
  // 2⁴⁰ paths lead to `x` in f40's body, and each case below ran a walk that followed
  // them all: at twenty-two functions they took 0.4 s and 0.7 s, doubling with each one more.
  const functions = chain(40, 'x', f => `${f}(x) + 1 / ${f}(x)`).slice(0, -1);
  const withFunctions = (last: Record<string, unknown>) =>
    compileProgram(
      {
        cells: [
          ...functions.map((source, i) => ({ id: `c${i}`, source })),
          { id: 'last', ...last },
        ],
        axes: ['x', 'y'],
        complex: 'z',
      } as Parameters<typeof compileProgram>[0],
      ctx
    );
  const errors = (r: ReturnType<typeof withFunctions>) =>
    r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);

  // A fill computed per pixel: whether it reads `value` is asked of its whole body.
  const fill = withFunctions({
    source: 'polygon([(0, 0), (1, 0), (0, 1)])',
    display: { 'polygon-fill-opacity': '1 / f40(x * y + 2)' },
    perSample: { polygon: ['polygon-fill-opacity'] },
    perPixel: { polygon: ['polygon-fill-opacity'] },
  });
  t.deepEqual(errors(fill), [], 'a fill plans');
  const [shader] = Object.values(fill.value!.fills ?? {});
  t.match(shader?.module ?? '', /fn versiera_field_polygon_fill_opacity/, 'and has its shader');

  // An `if` in a shader: what its values share with the rest is looked for under each.
  const field = withFunctions({ source: 'if(x > y, f40(x), f40(y)) + f40(x + y)' });
  t.deepEqual(errors(field), [], 'a field with the body under an `if` plans');
  const wgsl = Object.values(field.value!.code).find(c => c.kind === 'wgsl');
  t.match(wgsl && 'module' in wgsl ? wgsl.module : '', /if \(/, 'and branches on it');
  t.end();
});

test('2734: points that each read the one before twice plan, and are right', t => {
  // A point's name is its definition's body where it is read. Built again
  // at each read, forty of these are 2⁴⁰ bodies: thirteen took 22 s.
  const n = 40;
  const cells = [
    { id: 'a', source: 'a := 0.5', slider: { min: 0, max: 1 } },
    { id: 'p0', source: 'p0 := (a, 1)' },
    ...Array.from({ length: n }, (_, k) => ({
      id: `p${k + 1}`,
      source: `p${k + 1} := p${k} * 0.9 + (p${k}[1], -p${k}[0]) / 3`,
    })),
    { id: 'drawn', source: `p${n}` },
  ];
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
    [],
    'forty points plan'
  );
  const { plan } = r.value!;
  const stage = plan.stages.find(s => s.kind === 'cpu-points');
  const point = stage?.kind === 'cpu-points' ? stage.points[0] : undefined;
  if (!point || !('x' in point) || point.x.kind !== 'slot' || point.y.kind !== 'slot') {
    throw new Error('no point of two slots');
  }
  const ev = createEvaluator(r.value!, ctx);
  const [h, v] = ev.plan.axes;
  ev.run(ev.all(), { ranges: { [h]: [-1, 1], [v]: [-1, 1] }, pixels: { [h]: 100, [v]: 100 } });
  const { offsets } = slotLayout(plan);
  let [x, y] = [0.5, 1];
  for (let k = 0; k < n; k++) [x, y] = [x * 0.9 + y / 3, y * 0.9 - x / 3];
  const got = [ev.slots[offsets[point.x.slot]], ev.slots[offsets[point.y.slot]]];
  t.ok(
    Math.abs(got[0] / x - 1) < 1e-9 && Math.abs(got[1] / y - 1) < 1e-9,
    `the last point is where the recursion puts it (${got.join(', ')})`
  );

  // De Casteljau by hand: each level's points read two of the level below.
  const levels = 16;
  const bezier = [
    { id: 'a', source: 'a := 0.3', slider: { min: 0, max: 1 } },
    ...Array.from({ length: levels + 1 }, (_, k) => ({
      id: `q0x${k}`,
      source: `q0x${k} := (${k}, sin(${k} * a))`,
    })),
    ...Array.from({ length: levels }, (_, l) =>
      Array.from({ length: levels - l }, (_, k) => ({
        id: `q${l + 1}x${k}`,
        source: `q${l + 1}x${k} := q${l}x${k} * (1 - a) + q${l}x${k + 1} * a`,
      }))
    ).flat(),
    { id: 'drawn', source: `q${levels}x0` },
  ];
  const b = compileProgram({ cells: bezier, axes: ['x', 'y'], complex: 'z' }, ctx);
  t.deepEqual(
    b.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
    [],
    'sixteen levels of de Casteljau plan'
  );

  // A point read under a function's call is that call's own (ticket 2600):
  // the two calls below still draw two different points.
  const under = compile(['c := (1, 2)', 'shift(d) := c + (d, 0) + c', 'shift(1)', 'shift(5)']);
  t.deepEqual(under.errors, [], 'a point read twice in a function called twice plans');
  const drawn = under.value.plan.stages.flatMap(s => (s.kind === 'cpu-points' ? s.points : []));
  t.deepEqual(
    drawn.map(p => ('x' in p && p.x.kind === 'constant' ? p.x.value : undefined)),
    [3, 7],
    'and each call has its own value'
  );
  t.end();
});

test('2734: a range that reads a range is counted without a node for each value', t => {
  // 1.8e9 values of `v` in all. Counting them built a node for each.
  const r = compileProgram(
    {
      cells: [{ id: 'c', source: '{ (u, v) : u in 1..60000, v in 1..u }' }],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
    [],
    'sixty thousand ranges, each as long as its number, plan'
  );
  // The count is what the sweep runs to: the longest inner range.
  const counts = (v: typeof r.value) =>
    v!.plan.stages.flatMap(s =>
      s.kind === 'cpu-sample-sweep' ? s.parameters.map(p => p.count) : []
    );
  t.deepEqual(counts(r.value), [60000, 60000], 'the longest of them has sixty thousand');
  t.deepEqual(
    counts(compile(['{ (u, v) : u in 1..4, v in 2..u }']).value),
    [4, 3],
    'and `v in 2..u` under `u in 1..4` has three at most'
  );
  t.end();
});

test('2734: whether a chain of names may have no value is asked of each name once', t => {
  // `1 / a` is a power, and the JS of a power asks whether its base may
  // have no value: a walk of what the base reads. One walk a link of a
  // chain of 1600 names was 70% of its compile.
  const n = 400;
  const cells = [
    { id: 'a0', source: 'a0 := x' },
    ...Array.from({ length: n }, (_, k) => ({
      id: `a${k + 1}`,
      source: `a${k + 1} := a${k} + 1 / a${k}`,
    })),
    { id: 'curve', source: `y = a${n}` },
  ];
  const { program } = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx).value;
  let asked = 0;
  const mayHaveNoValue = partiallyDefinedIn(symbol => {
    asked++;
    return program.definitions.get(symbol);
  });
  // From the end of the chain first, and from nodes that are not names:
  // the order that kept nothing.
  const bodies = [...program.definitions.values()].reverse();
  t.ok(bodies.length >= n, `${bodies.length} definitions`);
  t.notOk(bodies.some(mayHaveNoValue), 'none may have no value');
  t.ok(asked <= 2 * bodies.length, `${asked} definitions read for ${bodies.length} questions`);

  // And one that may: a missing last value of `if`, far down the chain.
  const partial = analyzeAndPlan(
    {
      cells: [
        { id: 'g', source: 'g := if(x > 0, x)' },
        { id: 'a0', source: 'a0 := g' },
        ...cells.slice(1),
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  ).value.program;
  const may = partiallyDefinedIn(symbol => partial.definitions.get(symbol));
  const named = [...partial.definitions].flatMap(([symbol, body]) =>
    /^def:(g|a\d+)$/.test(symbol) ? [body] : []
  );
  t.ok(
    named.length === n + 2 && named.reverse().every(may),
    'every name of a chain that starts at an `if` with no last value may have none'
  );
  t.end();
});

/** `n` values that follow a slider, and each sum of the first `k + 1` of them, drawn. */
const runningSum = (n: number, term = 'L[j]') => [
  { id: 'a', source: 'a := 0.5', slider: { min: 0, max: 1 } },
  { id: 'L', source: `L := [ sin(k * a) : k in 1..${n} ]` },
  { id: 'P', source: `P := [ sum(${term}, j in 0..k) : k in 0..${n - 1} ]` },
  { id: 'drawn', source: `{ (k, P[k]) : k in 0..${n - 1} }` },
];

/** A program's distinct nodes after analysis, with their operands in all. */
function sizeOf(cells: { id: string; source: string; slider?: { min: number; max: number } }[]) {
  const { program } = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx).value;
  const roots: Node<object>[] = [...program.definitions.values()];
  for (const statement of program.cells.values()) roots.push(...statementRoots(statement));
  const all: Node<object>[] = [];
  let edges = 0;
  walkNodes(roots, n => {
    all.push(n);
    edges += children(n).length;
    return children(n);
  });
  return { program, all, edges };
}

test('2735: a list read at one index by every member of another is one pick', t => {
  // `L[j]` is a pick of `L`'s n members. Built once for each of the n sums,
  // the program had n² operands (200 values: 41805), and every phase
  // after `elaborate` takes its time an operand.
  const n = 200;
  const { all, edges } = sizeOf(runningSum(n));
  const wide = all.filter(node => node.op === 'pick' && pickCount(node) === n);
  t.equal(wide.length, 2, 'two picks of n members: `L[j]`, and `P[k]` where it is drawn');
  t.ok(edges < 12 * n, `${edges} operands for ${n} sums of ${n} values, ${all.length} nodes`);
  const twice = sizeOf(runningSum(2 * n));
  t.ok(
    twice.edges < 2.1 * edges,
    `and ${twice.edges} for twice as many: in proportion, not its square`
  );

  // The sums are the sums.
  const r = compileProgram({ cells: runningSum(40), axes: ['x', 'y'], complex: 'z' }, ctx);
  const ev = createEvaluator(r.value!, ctx);
  const [h, v] = ev.plan.axes;
  const out = ev.run(ev.all(), {
    ranges: { [h]: [-1, 1], [v]: [-1, 1] },
    pixels: { [h]: 100, [v]: 100 },
  });
  const [{ ys }] = Object.values(out.sets);
  let sum = 0;
  const worst = Math.max(
    ...Array.from(ys, (y, k) => Math.abs(y - (sum += Math.sin((k + 1) * 0.5))))
  );
  t.ok(ys.length === 40 && worst < 1e-12, `each is the sum of the first values (${worst})`);

  // One node for one index only: another index, or the same one under
  // another call of a function, is another read.
  const apart = compileProgram(
    {
      cells: [
        { id: 'b', source: 'b := 1', slider: { min: 0, max: 3, step: 1 } },
        { id: 'L', source: 'L := [ 10 * k + b : k in 1..5 ]' },
        { id: 'g', source: 'g(d) := sum(L[j + d], j in 0..1)' },
        { id: 'p', source: '(L[b] + L[b], L[b + 1])' },
        { id: 'q', source: '(g(0), g(b))' },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.deepEqual(
    apart.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
    [],
    'reads at several indexes plan'
  );
  const points = createEvaluator(apart.value!, ctx);
  points.run(points.all(), {
    ranges: { [h]: [-1, 1], [v]: [-1, 1] },
    pixels: { [h]: 100, [v]: 100 },
  });
  const { offsets } = slotLayout(apart.value!.plan);
  const coordinates = apart.value!.plan.stages.flatMap(s =>
    s.kind === 'cpu-points' ? s.points.flatMap(p => ('x' in p ? [p.x, p.y] : [])) : []
  );
  t.deepEqual(
    coordinates.map(c => (c.kind === 'slot' ? points.slots[offsets[c.slot]] : undefined)),
    [42, 31, 32, 52],
    "`L[b]` twice, `L[b + 1]`, and a function's sum at two shifts"
  );
  t.end();
});

test('2735: whether the terms of n sums may have no value is asked of their list once', t => {
  // The n sums share one term, a pick of n members. The type phase asks
  // of each sum whether a term may have no value (D45 B9): n walks of n
  // members, a third of the compile once the picks were one node.
  const n = 200;
  const { program, all } = sizeOf(runningSum(n));
  const sums = all.filter(node => node.op === 'reduce');
  t.equal(sums.length, n, `${n} sums`);
  let asked = 0;
  const definition = (symbol: Parameters<typeof program.definitions.get>[0]) => {
    asked++;
    return program.definitions.get(symbol);
  };
  const firstMissing = firstMissingIn<object>();
  t.notOk(
    sums.some(s => s.op === 'reduce' && firstMissing(s.body, definition)),
    'no term may have no value'
  );
  t.ok(asked <= 2 * n, `${asked} definitions read for ${n} sums of ${n} values`);

  // One that may is found at every ask, through a name too, and a sum of
  // such terms is still refused.
  const partial = sizeOf([
    { id: 'g', source: 'g := if(x > 0, x)' },
    { id: 'h', source: 'h := g + 1' },
    { id: 'curve', source: 'y = h + g' },
  ]).program;
  const missing = firstMissingIn<object>();
  const bodies = [...partial.definitions].flatMap(([symbol, body]) =>
    /^def:[gh]$/.test(symbol) ? [body] : []
  );
  t.ok(
    bodies.length === 2 &&
      [...bodies, ...bodies].every(b => missing(b, s => partial.definitions.get(s))),
    'an `if` with no last value is found under each name, each time it is asked'
  );
  const r = compileProgram(
    { cells: runningSum(4, 'if(L[j] > 0, L[j])'), axes: ['x', 'y'], complex: 'z' },
    ctx
  );
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error').map(d => d.code),
    ['choice-values'],
    'and the sums are refused'
  );
  t.end();
});

/** `n` values that follow a slider and their transform, the size of each coefficient drawn. */
const transformed = (n: number, fn = 'fft') => [
  { id: 'a', source: 'a := 0.5', slider: { min: 0, max: 1 } },
  { id: 'L', source: `L := [ sin(k * a) : k in 1..${n} ]` },
  { id: 'F', source: `F := ${fn}(L)` },
  { id: 'drawn', source: `{ (k, abs(F[k])) : k in 0..${n - 1} }` },
];

test('2736: the members of fft(L) read one list', t => {
  // Member k of `fft(L)` is the call `fft(k, …)` on L's n members. With the
  // members written in each call, n calls held n operands each (256
  // values: 66822), and the kernel wrote the n values n times.
  const n = 128;
  for (const fn of ['fft', 'ifft']) {
    const { all, edges } = sizeOf(transformed(n, fn));
    const calls = all.filter(node => node.op === 'call' && node.args.some(a => a.op === 'list'));
    const lists = new Set(calls.map(c => (c.op === 'call' ? callList(c.args) : undefined)));
    t.equal(lists.size, 1, `${fn}: one list`);
    t.ok(
      calls.length === n && calls.every(c => c.op === 'call' && c.args.length === 2),
      `${fn}: ${calls.length} calls of an index and the list`
    );
    t.ok(edges < 12 * n, `${fn}: ${edges} operands for ${n} coefficients of ${n} values`);
    const twice = sizeOf(transformed(2 * n, fn));
    t.ok(twice.edges < 2.1 * edges, `${fn}: and ${twice.edges} for twice as many`);
  }
  const code = (m: number) =>
    JSON.stringify(
      compileProgram({ cells: transformed(m), axes: ['x', 'y'], complex: 'z' }, ctx).value!.code
    ).length;
  const [small, large] = [code(n), code(2 * n)];
  t.ok(large < 2.2 * small, `the code too: ${small} characters, ${large} for twice as many`);

  // The coefficients are the transform's.
  const m = 12;
  const r = compileProgram({ cells: transformed(m), axes: ['x', 'y'], complex: 'z' }, ctx);
  const ev = createEvaluator(r.value!, ctx);
  const [h, v] = ev.plan.axes;
  const out = ev.run(ev.all(), {
    ranges: { [h]: [-1, 1], [v]: [-1, 1] },
    pixels: { [h]: 100, [v]: 100 },
  });
  const [{ ys }] = Object.values(out.sets);
  const xs = Array.from({ length: m }, (_, j) => Math.sin((j + 1) * 0.5));
  const worst = Math.max(
    ...Array.from(ys, (y, k) => {
      let [re, im] = [0, 0];
      xs.forEach((x, j) => {
        re += x * Math.cos((2 * Math.PI * j * k) / m);
        im -= x * Math.sin((2 * Math.PI * j * k) / m);
      });
      return Math.abs(y - Math.hypot(re, im));
    })
  );
  t.ok(ys.length === m && worst < 1e-12, `each is the size of its coefficient (${worst})`);
  t.end();
});

test('2736: the CAS rewrites the members of a list a call takes, once for its readers', t => {
  // As they were rewritten as each call's own arguments. Two cells read
  // the transform, and after the pass they read one list still.
  const cells = [
    { id: 'a', source: 'a := 0.5', slider: { min: 0, max: 1 } },
    { id: 'L', source: 'L := [ a + a, a * a / a, 3 + a - 3, a ]' },
    { id: 'F', source: 'F := fft(L)' },
    { id: 'p', source: '(abs(F[0]), abs(F[1]))' },
    { id: 'q', source: '(re(F[2]), im(F[3]))' },
  ];
  const { program, all } = sizeOf(cells);
  const lists = all.filter(node => node.op === 'list');
  t.deepEqual(
    lists.map(l => nodeText(l, program.symbols)),
    ['2 * a, a, a, a'],
    'one list, of the rewritten members'
  );
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const source = JSON.stringify(r.value!.code);
  t.ok(source.includes('[(2 * u_a), u_a, u_a, u_a]'), 'written once, as an array');
  t.ok(source.includes('fft$variadic(1, ..._t0)'), 'which each coefficient is called with');
  t.end();
});

/** `n` values that follow a slider, and `n` reads of them at an index of each read's own. */
const readAt = (n: number, member: string) => [
  { id: 'a', source: 'a := 0.5', slider: { min: 0, max: 1 } },
  { id: 'L', source: `L := [ sin(k * a) : k in 1..${n} ]` },
  { id: 'P', source: `P := [ ${member} : k in 0..${n - 1} ]` },
  { id: 'drawn', source: `{ (k, P[k]) : k in 0..${n - 1} }` },
];
const CONVOLUTION = 'sum(L[j] * L[k - j], j in 0..k)';
const COMPUTED_INDEX = 'L[floor(k * a + 1)]';

test('2736: n reads of one list, each at its own index, read one list', t => {
  // `L[k - j]` is another node for each `k`, so sharing a read (ticket
  // 2735) left n picks of n members: 400 values were 166,406 operands.
  const n = 200;
  for (const [name, member] of [
    ['a convolution', CONVOLUTION],
    ['a computed index', COMPUTED_INDEX],
  ]) {
    const { all, edges } = sizeOf(readAt(n, member));
    const picks = all.filter(node => node.op === 'pick' && pickCount(node) === n);
    const lists = new Set(picks.map(p => (p.op === 'pick' ? pickList(p) : undefined)));
    t.ok(picks.length > n, `${name}: ${picks.length} picks of ${n} members`);
    t.ok(!lists.has(undefined) && lists.size === 2, `${name}: of two lists, L's and P's`);
    t.ok(edges < 20 * n, `${name}: ${edges} operands, ${all.length} nodes`);
    const twice = sizeOf(readAt(2 * n, member));
    t.ok(twice.edges < 2.1 * edges, `${name}: and ${twice.edges} for twice as many`);
  }

  // The values are the values.
  const m = 30;
  const xs = Array.from({ length: m }, (_, j) => Math.sin((j + 1) * 0.5));
  const drawn = (member: string) => {
    const r = compileProgram({ cells: readAt(m, member), axes: ['x', 'y'], complex: 'z' }, ctx);
    const ev = createEvaluator(r.value!, ctx);
    const [h, v] = ev.plan.axes;
    const run = (stages: readonly string[]) =>
      Array.from(
        Object.values(
          ev.run(stages, { ranges: { [h]: [-1, 1], [v]: [-1, 1] }, pixels: { [h]: 100, [v]: 100 } })
            .sets
        )[0].ys
      );
    const slider = ev.plan.slots.flatMap(s => (s.source.kind === 'slider' ? [s.source] : []))[0];
    return { first: run(ev.all()), moved: run(ev.setUniform(slider.symbol, 1)) };
  };
  const convolved = drawn(CONVOLUTION).first;
  const worst = Math.max(
    ...convolved.map((y, k) => {
      let sum = 0;
      for (let j = 0; j <= k; j++) sum += xs[j] * xs[k - j];
      return Math.abs(y - sum);
    })
  );
  t.ok(convolved.length === m && worst < 1e-12, `each sum is the convolution's (${worst})`);
  const { first, moved } = drawn(COMPUTED_INDEX);
  const at = (a: number) =>
    Array.from({ length: m }, (_, k) => Math.sin((Math.floor(k * a + 1) + 1) * a));
  const off = (ys: number[], want: number[]) =>
    Math.max(...ys.map((y, k) => (Number.isNaN(want[k]) ? 0 : Math.abs(y - want[k]))));
  t.ok(first.length === m && off(first, at(0.5)) < 1e-12, 'each read is the member at its index');
  // Past the last member there is no value, and no point is drawn.
  t.ok(
    moved.length === m - 1 && off(moved, at(1)) < 1e-12,
    'and after the slider moves, where the last read is past the end'
  );

  // A list of two members, and a choice by a condition, are picks of
  // members written out.
  const small = sizeOf([
    { id: 'a', source: 'a := 0.5', slider: { min: 0, max: 1 } },
    { id: 'p', source: '([a, 2 * a][floor(a)], if(a > 0, 1, 2))' },
    { id: 'q', source: '([a, 2 * a, 3 * a][floor(a)], 1)' },
    { id: 'r', source: '[(a, 1), (2, a), (3, 3)][floor(a)]' },
  ]).all;
  const shapes = small.flatMap(node =>
    node.op === 'pick' ? [pickList(node) ? `list of ${pickCount(node)}` : `${pickCount(node)}`] : []
  );
  t.deepEqual(
    shapes.sort(),
    ['2', '2', 'list of 3', 'list of 3', 'list of 3'],
    'two members and a condition stay written out; three members, and each number of a pair, are a list'
  );
  t.end();
});

test('2736: a list anywhere but under a pick or a call is an error, not a number', t => {
  let id = 0;
  const node = (body: Record<string, unknown>) =>
    ({
      id: id++,
      origin: { cellId: 'c' },
      hash: `h${id}`,
      ann: {},
      ...body,
    }) as unknown as Node<object>;
  const one = () => node({ op: 'literal', value: 1 });
  const list = () => node({ op: 'list', members: [one(), one(), one()] });
  const fn = 'lib:fft';
  t.doesNotThrow(
    () => checkLists([node({ op: 'pick', terms: [one(), list()] })]),
    'a pick’s members'
  );
  t.doesNotThrow(
    () => checkLists([node({ op: 'call', fn, args: [one(), list()] })]),
    'a call’s last argument'
  );
  const misplaced = /internal error: list node \d+ .*only the last operand of a pick or of a call/;
  t.throws(() => checkLists([list()]), misplaced, 'a whole value');
  t.throws(() => checkLists([node({ op: 'sum', terms: [one(), list()] })]), misplaced, 'a term');
  t.throws(
    () => checkLists([node({ op: 'pick', terms: [one(), list(), one()] })]),
    misplaced,
    'one member among others'
  );
  t.throws(() => checkLists([node({ op: 'pick', terms: [list(), one()] })]), misplaced, 'an index');
  t.throws(
    () => checkLists([node({ op: 'call', fn, args: [list()] })]),
    misplaced,
    'the only argument'
  );
  t.throws(
    () => checkLists([node({ op: 'call', fn, args: [list(), one()] })]),
    misplaced,
    'an argument that is not the last'
  );
  t.throws(
    () =>
      checkLists([node({ op: 'pick', terms: [one(), node({ op: 'list', members: [list()] })] })]),
    misplaced,
    'a member of a list'
  );
  t.end();
});

// ---- Ticket 2742: the second pass over compile time ----------------------

const sliderA = { id: 'a', source: 'a := 0.5', slider: { min: 0, max: 1 } };
const plain = (sources: readonly string[]) => sources.map((source, i) => ({ id: `c${i}`, source }));
type Cells = readonly { id: string; source: string; slider?: { min: number; max: number } }[];
const planned = (cells: Cells) => {
  const r = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
  return { errors, value: r.value!, diagnostics: r.diagnostics };
};
/** The points a program draws, as numbers, after one run. */
const pointsOf = (cells: Cells): [number, number][] => {
  const { value, errors } = planned(cells);
  if (errors.length > 0) throw new Error(errors[0]);
  const ev = createEvaluator(value, ctx);
  const [h, v] = ev.plan.axes;
  ev.run(ev.all(), { ranges: { [h]: [-1, 1], [v]: [-1, 1] }, pixels: { [h]: 100, [v]: 100 } });
  const { offsets } = slotLayout(value.plan);
  const read = (c: { kind: string; slot?: unknown; value?: unknown }) =>
    c.kind === 'slot' ? ev.slots[offsets[c.slot as never]] : (c.value as number);
  return value.plan.stages.flatMap(s =>
    s.kind === 'cpu-points'
      ? s.points.flatMap(p => ('x' in p ? [[read(p.x), read(p.y)] as [number, number]] : []))
      : []
  );
};
/** How many nodes the analyzed program has. */
const nodeCount = (cells: Cells): number => {
  const { program } = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx).value;
  const roots: Node<unknown>[] = [...program.definitions.values()];
  for (const stmt of program.cells.values()) roots.push(...statementRoots(stmt));
  let count = 0;
  walkNodes(roots, n => {
    count++;
    return children(n);
  });
  return count;
};

test('2742: sum loops nested in each other are read once a level', t => {
  // A sum over a range read its body twice (once to see whether it is a
  // tuple, once to add it up): 2ⁿ bodies for n loops, 49 ms at twelve.
  const n = 30;
  const nested = (body: string) =>
    Array.from({ length: n }, (_, k) => k).reduce((b, k) => `sum(${b}, k${k} in 1..2)`, body);
  const points = curve([`y = ${nested('x')} / ${2 ** n}`]);
  let worst = 0;
  for (let i = 0; i < points.length; i += 2) {
    worst = Math.max(worst, Math.abs(points[i + 1] - points[i]));
  }
  t.ok(points.length > 0 && worst < 1e-9, `thirty loops of two steps are 2³⁰ times x (${worst})`);
  // A tuple body is still a tuple's sum.
  t.deepEqual(pointsOf(plain(['sum((k, 2 * k), k in 1..3)'])), [[6, 12]], 'a sum of points');
  t.end();
});

test('2742: an index that is itself an index is built once a level', t => {
  // The index was built where it was tested and again where it was used:
  // 2ⁿ for `L[L[…]]` n deep, 67 ms at fourteen and 109 s at twenty-five.
  const n = 40;
  const cells = [
    sliderA,
    { id: 'L', source: 'L := [2, 0, 1, 2]' },
    { id: 'P', source: `(a, ${'L['.repeat(n)}floor(3 * a)${']'.repeat(n)})` },
  ];
  // From 1: 0, 2, 1, 0, …; forty steps end on the first of the three.
  t.deepEqual(pointsOf(cells), [[0.5, 0]], 'forty picks, each by the one inside it');
  t.end();
});

test('2742: a chain of definitions that each read a list twice is built once a link', t => {
  // `L1 := L0 / 2 + 1 / (2 + L0)` is read once per member where a list
  // reads it, and was built again at each read: 2ⁿ for a chain of n (9 s
  // at thirteen); and each cell of the chain, a list itself, built every
  // definition under it again for each of its members.
  const n = 40;
  const cells = [
    sliderA,
    { id: 'L0', source: 'L0 := [ sin(k * a) : k in 1..4 ]' },
    ...Array.from({ length: n }, (_, j) => ({
      id: `L${j + 1}`,
      source: `L${j + 1} := L${j} / 2 + 1 / (2 + L${j})`,
    })),
    ...[0, 1, 2, 3].map(k => ({ id: `P${k}`, source: `(${k}, L${n}[${k}])` })),
  ];
  const got = pointsOf(cells);
  const want = [1, 2, 3, 4].map((k, i) => {
    let v = Math.sin(k * 0.5);
    for (let j = 0; j < n; j++) v = v / 2 + 1 / (2 + v);
    return [i, v];
  });
  t.equal(got.length, 4, 'four points');
  t.ok(
    got.every(([x, y], i) => x === want[i][0] && Math.abs(y - want[i][1]) < 1e-12),
    `each where forty steps put it (${got.map(p => p[1]).join(', ')})`
  );
  const count = nodeCount(cells);
  t.ok(count < 40 * n, `${count} nodes for forty links of four members`);
  // Two lists read by one definition still pair by position, and a set
  // is still a factor of its own.
  t.deepEqual(
    pointsOf(plain(['A := [1, 2]', 'B := [10, 20]', 'd := A + B', 'e := d * 2', '(A, e)'])),
    [
      [1, 22],
      [2, 44],
    ],
    'definitions over two lists pair their members'
  );
  t.deepEqual(
    pointsOf(plain(['A := [1, 2]', 'd := 2 * A', 'e := d + 1', '[ (p, e) : p in [5, 6] ]']))
      .map(p => p.join(','))
      .sort(),
    ['5,3', '5,5', '6,3', '6,5'],
    'and one read under a list written apart is every pair'
  );
  t.end();
});

test('2742: functions that each call the one before are checked once each', t => {
  // Each definition is checked once with placeholder arguments, and that
  // check built every function below it again: n² bodies for n functions.
  const n = 150;
  const cells = plain(chain(n, 'x', f => `${f}(x) / 2 + 1 / ${f}(x)`));
  const points = curve(cells.map(c => c.source));
  // Heron's iteration: the square root of two, from any start in 1 … 2.
  t.ok(
    points.length > 0 && points.every((v, i) => i % 2 === 0 || Math.abs(v - Math.SQRT2) < 1e-12),
    'a hundred and fifty functions of one call each draw their limit'
  );
  // What a check reports is reported as it was. A mistake in a function
  // is its own cell's, once, and the cells that call it only depend on it.
  const wrong = planned(
    plain(['f0(x) := (1, 2)[5] + x', 'f1(x) := f0(x) + 1', 'f2(x) := f1(x) + f1(x)', 'y = f2(x)'])
  );
  t.deepEqual(
    wrong.diagnostics.filter(d => d.severity === 'error').map(d => d.cellId),
    ['c0'],
    'a mistake in a function called through others is reported once, at the function'
  );
  // One that only a call's argument makes is the calling cell's, and names the function.
  const mixed = planned(
    plain(['f0(x) := x + (1, 2)', 'f1(x) := f0(x) + 1', 'f2(x) := f1(x) + f1(x)', 'y = f2(x)'])
  );
  t.deepEqual(
    mixed.diagnostics.filter(d => d.severity === 'error').map(d => d.cellId),
    ['c3'],
    'a number given where a point is added is reported once, at the cell that drew it'
  );
  t.ok(/\(in f0\)/.test(mixed.errors[0] ?? ''), `which names the function (${mixed.errors[0]})`);
  // A recursion is still the cycle it was.
  const loop = planned(plain(['f(x) := g(x) + 1', 'g(x) := f(x) * 2', 'y = f(x)']));
  t.ok(loop.errors.length > 0, 'two functions that call each other are an error');
  t.end();
});

test('2742: drawings that read a chain of named points share what the CAS makes of it', t => {
  // The CAS pass worked a tree at a time, and a drawn coordinate is a tree
  // as deep as the points it reads: n segments along a chain of n
  // midpoints were n² nodes after it (14,863 at a hundred), from 410.
  const midpoints = (n: number): Cells => [
    sliderA,
    { id: 'M0', source: 'M0 := (a, 0)' },
    { id: 'M1', source: 'M1 := (0, 1)' },
    ...Array.from({ length: n }, (_, k) => [
      { id: `M${k + 2}`, source: `M${k + 2} := (M${k} + M${k + 1}) / 2` },
      { id: `s${k}`, source: `segment(M${k}, M${k + 2})` },
    ]).flat(),
  ];
  const [small, large] = [nodeCount(midpoints(40)), nodeCount(midpoints(80))];
  t.ok(large < 2.5 * small, `eighty midpoints are ${large} nodes, forty are ${small}`);
  t.deepEqual(planned(midpoints(80)).errors, [], 'and they plan');
  // The last midpoint is where the recursion puts it.
  const n = 12;
  const got = pointsOf([...midpoints(n), { id: 'last', source: `M${n + 1}` }]).at(-1)!;
  let [p, q] = [
    [0.5, 0],
    [0, 1],
  ];
  for (let k = 0; k < n; k++) [p, q] = [q, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]];
  t.ok(
    Math.abs(got[0] - q[0]) < 1e-12 && Math.abs(got[1] - q[1]) < 1e-12,
    `the last midpoint (${got.join(', ')})`
  );
  t.end();
});

test('2742: a long program is ordered, and a long cycle reported, in one pass', t => {
  // The ready list was sorted and shifted at each cell, a cycle's members
  // were each found by a scan of the cells, and its text joined for each.
  const n = 3000;
  const chainOf = Array.from({ length: n }, (_, k) => ({
    id: `d${k + 1}`,
    source: `d${k + 1} := d${k} + 1`,
  }));
  // Written last first: every cell waits for the one after it.
  const backwards = [...chainOf].reverse();
  const r = planned([
    { id: 'd0', source: 'd0 := 0' },
    ...backwards,
    { id: 'P', source: `(d${n}, 1)` },
  ]);
  t.deepEqual(r.errors, [], 'three thousand definitions written backwards plan');
  t.deepEqual(
    pointsOf([{ id: 'd0', source: 'd0 := 0' }, ...backwards, { id: 'P', source: `(d${n}, 1)` }]),
    [[n, 1]],
    'and the last is the count of them'
  );
  const m = 300;
  const cycle = planned(
    Array.from({ length: m }, (_, k) => ({
      id: `e${k}`,
      source: `e${k} := e${(k + 1) % m} + 1`,
    }))
  );
  const errors = cycle.diagnostics.filter(d => d.severity === 'error');
  t.equal(new Set(errors.map(d => d.cellId)).size, m, 'each cell of a cycle of 300 has its error');
  t.ok(
    errors.every(d => /e0\b/.test(d.message) && /e299\b/.test(d.message)),
    'which names the whole circle'
  );
  t.end();
});

// ---- Ticket 2745: the third pass over compile time -----------------------

test('2745: a function of a difference, nested, asks each type once', t => {
  // A product asked for its factors' shader types twice, and `1 - u` is a
  // sum with the product `-1 * u`: 2ⁿ questions for n levels, 1.8 s at 22.
  const n = 60;
  const nested = `${'sin(1 - '.repeat(n)}x${')'.repeat(n)}`;
  const points = curve([`y = ${nested}`]);
  let worst = 0;
  for (let i = 0; i < points.length; i += 2) {
    let want = points[i];
    for (let k = 0; k < n; k++) want = Math.sin(1 - want);
    worst = Math.max(worst, Math.abs(points[i + 1] - want));
  }
  t.ok(points.length > 0 && worst < 1e-12, `sixty levels are what sixty steps give (${worst})`);
  for (const field of [nested.replace('x', 'x * y'), nested.replace('x', 'z')]) {
    t.deepEqual(compile([field]).errors, [], 'and a field of them plans');
  }
  t.end();
});

test('2745: a name a comprehension defines is built once where it is read twice', t => {
  // `w1 := w0 / 2 + 1 / (1 + w0^2)` read `w0` twice and built it twice:
  // 2ⁿ for n clauses, 2.6 s at thirteen.
  const n = 40;
  const clauses = Array.from(
    { length: n },
    (_, k) => `w${k + 1} := w${k} / 2 + 1 / (1 + w${k}^2)`
  ).join(', ');
  const got = pointsOf([
    sliderA,
    { id: 'S', source: `S := [ w${n} : k in 1..3, w0 := k * a, ${clauses} ]` },
    { id: 'P', source: '(S[0], S[1])' },
    { id: 'Q', source: '(S[2], a)' },
  ]).flat();
  const want = [1, 2, 3].map(k => {
    let w = k * 0.5;
    for (let j = 0; j < n; j++) w = w / 2 + 1 / (1 + w * w);
    return w;
  });
  t.ok(
    got.length === 4 && want.every((w, i) => Math.abs(got[i] - w) < 1e-12),
    `forty clauses, each of the one before (${got.join(', ')})`
  );
  // `(u, v) := e` built `e` once for `u` and once for `v`.
  const pairs = Array.from(
    { length: n },
    (_, k) => `(u${k + 1}, v${k + 1}) := (u${k} / 2 + v${k} / 3, u${k} / 3 - v${k} / 2)`
  ).join(', ');
  const [p] = pointsOf([
    sliderA,
    { id: 'S', source: `S := [ (u${n}, v${n}) : k in 1..1, (u0, v0) := (k * a, 1), ${pairs} ]` },
    { id: 'P', source: 'S[0]' },
  ]);
  let [u, v] = [0.5, 1];
  for (let j = 0; j < n; j++) [u, v] = [u / 2 + v / 3, u / 3 - v / 2];
  t.ok(
    Math.abs(p[0] - u) < 1e-12 && Math.abs(p[1] - v) < 1e-12,
    `and forty pairs (${p.join(', ')})`
  );
  // A name read under two members is each member's own.
  t.deepEqual(
    pointsOf([
      { id: 'S', source: 'S := [ w + j : k in 1..2, j in 1..2, w := 10 * k ]' },
      { id: 'P', source: '(S[0], S[1])' },
      { id: 'Q', source: '(S[2], S[3])' },
    ]),
    [
      [11, 12],
      [21, 22],
    ],
    'a clause read at each member is that member\u2019s'
  );
  t.end();
});

test('2745: a chain of conditions is decided once a link', t => {
  // Each `if` asked whether its condition is known now, and the question
  // went down the chain to the axis: n² nodes, and past 1600 definitions
  // an error that the expression nests too deep.
  const n = 3000;
  const cells = [
    'a0 := x',
    ...Array.from({ length: n }, (_, k) => `a${k + 1} := if(a${k} > 0, a${k} + 1, a${k} / 2 - 1)`),
    `y = a${n}`,
  ];
  t.deepEqual(compile(cells).errors, [], 'three thousand conditions plan');
  const points = curve(cells);
  let [seen, off] = [0, 0];
  for (let i = 0; i < points.length; i += 2) {
    if (!(points[i] > 0)) continue;
    seen++;
    if (Math.abs(points[i + 1] - points[i] - n) > 1e-9) off++;
  }
  t.ok(seen > 10 && off === 0, 'and where x is positive each adds one');
  // A condition that is known now still chooses its branch now.
  t.deepEqual(
    pointsOf(plain(['b := 2', 'c := if(b > 1, 5, 7)', 'd := if(c > 6, 1, 2)', '(c, d)'])),
    [[5, 2]],
    'a condition of constants is decided'
  );
  t.end();
});

// ---- Ticket 2746 -------------------------------------------------------------

test('2746: a derivative taken again collects its terms', t => {
  // The n-th derivative of sin(x^2) is P sin(x^2) + Q cos(x^2), with
  // P' - 2xQ and Q' + 2xP the next: n + 1 terms, by hand.
  const want = (n: number, x: number): number => {
    let [p, q] = [[1], [0]];
    const ddx = (c: number[]) => c.slice(1).map((v, k) => v * (k + 1));
    const times2x = (c: number[]) => [0, ...c.map(v => 2 * v)];
    const add = (a: number[], b: number[]) =>
      Array.from({ length: Math.max(a.length, b.length) }, (_, k) => (a[k] ?? 0) + (b[k] ?? 0));
    for (let k = 0; k < n; k++) {
      [p, q] = [
        add(
          ddx(p),
          times2x(q).map(v => -v)
        ),
        add(ddx(q), times2x(p)),
      ];
    }
    const at = (c: number[]) => c.reduce((s, v, k) => s + v * x ** k, 0);
    return at(p) * Math.sin(x * x) + at(q) * Math.cos(x * x);
  };
  const cells = (n: number, f: string, end: string) => [
    { id: 'f0', source: `f0(x) := ${f}` },
    ...Array.from({ length: n }, (_, k) => ({
      id: `f${k + 1}`,
      source: `f${k + 1} := diff(f${k})`,
    })),
    { id: 'end', source: end },
  ];
  for (const n of [2, 5, 12]) {
    const [[x, got]] = pointsOf(cells(n, 'sin(x^2)', `(0.7, f${n}(0.7))`));
    const w = want(n, x);
    t.ok(Math.abs(got - w) <= 1e-9 * Math.abs(w), `derivative ${n} of sin(x^2): ${got}, ${w}`);
  }
  // Each step once doubled the program: 2851 nodes at eleven.
  const sizes = [6, 12].map(n => nodeCount(cells(n, 'sin(x^2)', `y = f${n}(x)`)));
  t.ok(
    sizes[1] < 2 * sizes[0] && sizes[1] < 100,
    `twelve are a few more nodes than six (${sizes})`
  );
  const quotient = [6, 12].map(n => nodeCount(cells(n, 'x / (1 + x^2)', `y = f${n}(x)`)));
  t.ok(quotient[1] < 2 * quotient[0] && quotient[1] < 150, `and of a quotient (${quotient})`);
  // What the product rule gives twice is one term: (x sin x)'' = 2 cos x - x sin x.
  const twice = compile(['f(x) := x * sin(x)', 'g := diff(f)', 'h := diff(g)', 'y = h(x)']);
  t.deepEqual(twice.errors, [], 'the second derivative of x sin(x) compiles');
  const [[, y]] = pointsOf(cells(2, 'x * sin(x)', '(1.3, f2(1.3))'));
  t.ok(Math.abs(y - (2 * Math.cos(1.3) - 1.3 * Math.sin(1.3))) < 1e-12, `and is right (${y})`);
  const code = Object.values(twice.value!.code).flatMap(c => ('source' in c ? [c.source] : []));
  t.equal(code.join('').split('cos(').length - 1, 1, 'with cos(x) once, where it was twice');
  // A long sum under a derivative is not copied into each sum that reads it.
  const chain = (n: number) => [
    { id: 'a0', source: 'a0(x) := x' },
    ...Array.from({ length: n }, (_, k) => ({
      id: `a${k + 1}`,
      source: `a${k + 1}(x) := a${k}(x) + sin(${k + 2} * x)`,
    })),
    { id: 'd', source: `d := diff(a${n})` },
    { id: 'end', source: 'y = d(x)' },
  ];
  const [short, long] = [nodeCount(chain(100)), nodeCount(chain(200))];
  t.ok(long < 2.5 * short, `a chain of sums twice as long is twice the nodes (${short}, ${long})`);
  t.end();
});

test('2815: a function nested in itself, and conditions read twice, compile once per node', t => {
  // 2⁴⁰ paths lead to the innermost argument of each program. Each ran a walk that
  // followed them all: at twenty-four levels they took about 2 s, doubling with each one more.
  const deep = 40;
  const f = 'f(t) := 3 * t * (1 - t)';
  const again = (x: string) => 'f('.repeat(deep) + x + ')'.repeat(deep);
  const conditions = [
    'c0 := x > 0',
    ...Array.from(
      { length: deep },
      (_, k) => `c${k + 1} := (c${k} && y > ${k}) || (!c${k} && x > ${k})`
    ),
  ];
  const programs: Record<string, { cells: string[]; cell?: Record<string, unknown> }> = {
    'a curve': { cells: [f, `y = ${again('x')}`] },
    'an equation in a name for x': { cells: [f, 'q := x', `x = ${again('q')}`] },
    'an argument of a set': {
      cells: [f, 'g(p) := { circle((k, p), 1) : k in 0..3 }', `g(${again('0.3')})`],
    },
    'a region': { cells: [...conditions, `c${deep}`] },
    'a region with a dashed outline': {
      cells: [...conditions, `c${deep}`],
      cell: { boundaryLines: true },
    },
  };
  for (const [name, { cells, cell }] of Object.entries(programs)) {
    const r = compileProgram(
      {
        cells: cells.map((source, i) => ({
          id: `c${i}`,
          source,
          ...(i === cells.length - 1 ? cell : {}),
        })),
        axes: ['x', 'y'],
        complex: 'z',
      },
      ctx
    );
    t.deepEqual(
      r.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
      [],
      `${name}: compiles`
    );
  }
  t.end();
});
