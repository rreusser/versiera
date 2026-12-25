/**
 * Ticket 1341: tuples are values (D52 §3). A tuple can be named, passed,
 * returned, added, scaled, compared, indexed and destructured; a tuple
 * that is not a 2-tuple of numbers draws nothing and is not an error.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, DiagnosticCode } from './input.js';
import type { Plan, Stage } from './plan.js';
import { slotLayout } from './slot-layout.js';
import { referenceKernels } from '../evaluator/interpret.js';
import type { SweepKernel } from '../evaluator/kernels.js';
import { codegenPlan } from '../compiler/stage-codegen.js';
import { createMath } from '../api/math.js';
import { serialize } from '../parser/serialize.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

function run(cells: CellInput[] | Record<string, string>, complex: string | null = 'z') {
  const ctx = context();
  const list = Array.isArray(cells)
    ? cells
    : Object.entries(cells).map(([id, source]) => ({ id, source }));
  return { ...analyzeAndPlan({ cells: list, axes: ['x', 'y'], complex }, ctx), ctx };
}

type Run = ReturnType<typeof run>;

const problems = (r: Run) =>
  r.diagnostics
    .filter(d => d.severity === 'error' || d.severity === 'warning')
    .map(d => `${d.cellId}: ${d.message}`);

/** A point cell's coordinates, which fold to constants. */
function pointOf(plan: Plan, cellId: string): number[][] {
  const s = plan.stages.find(x => x.kind === 'cpu-points' && x.cellId === cellId);
  if (s?.kind !== 'cpu-points') throw new Error(`no points stage for ${cellId}`);
  return s.points.map(p => {
    if (!('x' in p)) throw new Error('a pair');
    return [p.x, p.y].map(c =>
      c.kind === 'constant' && typeof c.value === 'number' ? c.value : NaN
    );
  });
}

/** An expression cell folded to a literal. */
function literalOf(r: Run, cellId: string): unknown {
  const stmt = r.value.program.cells.get(cellId);
  if (stmt?.form !== 'expression') return `form ${stmt?.form}`;
  return stmt.body.op === 'literal' ? stmt.body.value : `op ${stmt.body.op}`;
}

/** The ticket's "What must work", as cells. */
const MUST_WORK: Record<string, string> = {
  p: 'p := (1, 2)',
  drawP: 'p',
  q: 'q := p + (1, 0)',
  drawQ: 'q',
  twice: '2 * p',
  half: 'p / 2',
  neg: '-p',
  diff: 'p - q',
  eq: 'p == q',
  ne: 'p != q',
  first: 'p[0]',
  second: 'p[1]',
  uv: '(u, v) := p',
  readU: 'u + 10 * v',
  mid: 'mid(a, b) := (a + b) / 2',
  drawMid: 'mid(p, q)',
  rot: 'rot(p, th) := (p[0]*cos(th) - p[1]*sin(th), p[0]*sin(th) + p[1]*cos(th))',
  arc: '{ rot((1, 0), t) : 0 <= t <= pi }',
  three: '{ p, q, mid(p, q) }',
  s: 's := (1, 2, 3, 4)',
  third: 's[2]',
  one: '(1,)',
};

test('1341: every line of "What must work" plans without a problem', t => {
  const r = run(MUST_WORK);
  t.deepEqual(problems(r), [], 'no errors or warnings');
  t.end();
});

test('1341: what each line draws or computes', t => {
  const r = run(MUST_WORK);
  const { plan } = r.value;
  t.deepEqual(pointOf(plan, 'drawP'), [[1, 2]], 'p draws (1, 2)');
  t.deepEqual(pointOf(plan, 'drawQ'), [[2, 2]], 'q is (2, 2)');
  t.deepEqual(pointOf(plan, 'twice'), [[2, 4]], '2 * p');
  t.deepEqual(pointOf(plan, 'half'), [[0.5, 1]], 'p / 2');
  t.deepEqual(pointOf(plan, 'neg'), [[-1, -2]], '-p');
  t.deepEqual(pointOf(plan, 'diff'), [[-1, 0]], 'p - q');
  t.deepEqual(pointOf(plan, 'drawMid'), [[1.5, 2]], 'mid(p, q) is (1.5, 2)');
  t.deepEqual(
    pointOf(plan, 'three'),
    [
      [1, 2],
      [2, 2],
      [1.5, 2],
    ],
    'three points'
  );
  t.equal(literalOf(r, 'eq'), false, 'p == q is false');
  t.equal(literalOf(r, 'ne'), true, 'p != q is true');
  t.equal(literalOf(r, 'first'), 1, 'p[0]');
  t.equal(literalOf(r, 'second'), 2, 'p[1]');
  t.equal(literalOf(r, 'readU'), 21, 'u = 1 and v = 2');
  t.equal(literalOf(r, 'third'), 3, 's[2]');

  const kinds = (id: string) => plan.cells[id].drawing.drawable.kind;
  for (const id of ['p', 'q', 'uv', 'mid', 'rot', 's', 'one'])
    t.equal(kinds(id), 'none', `${id} draws nothing`);
  t.match(plan.cells.p.drawing.drawable.reason ?? '', /defines p, a 2-tuple/, 'p says what it is');
  t.match(plan.cells.one.drawing.drawable.reason ?? '', /a 1-tuple/, '(1,) says what it is');
  t.match(plan.cells.uv.drawing.drawable.reason ?? '', /defines u, v from a 2-tuple/, 'u and v');
  t.end();
});

test('1341: a function of a tuple draws a half circle', t => {
  const r = run(MUST_WORK);
  const { plan, program } = r.value;
  t.equal(plan.cells.arc.drawing.drawable.kind, 'parametric-curve', 'a curve');
  const s = plan.stages.find(x => x.kind === 'cpu-sample-sweep' && x.cellId === 'arc') as Extract<
    Stage,
    { kind: 'cpu-sample-sweep' }
  >;
  const k = referenceKernels(plan, program, r.ctx)[s.id];
  if (k?.kind !== 'sweep') return t.fail('a sweep kernel');
  const u = new Float64Array(slotLayout(plan).length);
  for (const th of [0, 0.7, Math.PI / 2, 3]) {
    const out = new Float64Array(2);
    (k.run as SweepKernel)(new Float64Array([th]), u, out);
    t.ok(
      Math.abs(out[0] - Math.cos(th)) < 1e-12 && Math.abs(out[1] - Math.sin(th)) < 1e-12,
      `t = ${th}: (cos t, sin t)`
    );
  }
  t.end();
});

test('1341: the type errors name the lengths or types', t => {
  const cases: [string, string[], DiagnosticCode][] = [
    ['lengths', ['(1, 2) + (1, 2, 3)'], 'tuple-arithmetic'],
    ['product', ['(1, 2) * (3, 4)'], 'tuple-arithmetic'],
    ['number', ['(1, 2) + 3'], 'tuple-arithmetic'],
    ['index past the end', ['p := (1, 2)', 'p[2]'], 'member-index'],
    ['negative index', ['p := (1, 2)', 'p[-1]'], 'member-index'],
    ['fractional index', ['p := (1, 2)', 'p[0.5]'], 'member-index'],
    ['too many names', ['p := (1, 2)', '(a, b, c) := p'], 'names-mismatch'],
    ['a point and a complex number', ['(1, 2) + 3i'], 'tuple-arithmetic'],
  ];
  for (const [label, sources, code] of cases) {
    const r = run(sources.map((source, i) => ({ id: `c${i}`, source })));
    const last = `c${sources.length - 1}`;
    const d = r.diagnostics.find(x => x.cellId === last && x.severity === 'error');
    t.equal(d?.phase, 'type', `${label}: a type error`);
    t.equal(d?.code, code, `${label}: ${d?.message}`);
  }
  // `sin(p)` has no meaning without a complex plane.
  const real = run({ p: 'p := (1, 2)', c: 'sin(p)' }, null);
  const d = real.diagnostics.find(x => x.cellId === 'c' && x.severity === 'error');
  t.equal(d?.code, 'number-needed', 'sin(p) with no complex plane');
  t.equal(d?.phase, 'type', 'a type error');
  t.end();
});

test('1372: p[k] with k computed reads the component when it runs', t => {
  const r = run({ p: 'p := (1, 2)', k: 'k := 1', c: 'p[k]', d: 'p[k + 1]' });
  t.deepEqual(problems(r), [], 'no problems');
  const value = (id: string) => {
    const stmt = r.value.program.cells.get(id);
    return stmt?.form === 'expression' && stmt.body.op === 'literal' ? stmt.body.value : undefined;
  };
  t.equal(value('c'), 2, 'p[k] is 2');
  t.ok(Number.isNaN(value('d') as number), 'p[k + 1] is past the end: NaN (D10)');
  t.end();
});

test('1341: a point and a complex number (D52 §3)', t => {
  // A user function's number parameter receives a 2-tuple as x + y i.
  const r = run({
    f: 'f(w) := w^2',
    c: 'f((1, 2)) == -3 + 4i',
    g: 'g(p) := p[0] + 10 * p[1]',
    d: 'g(1 + 2i)',
    e: 'sin((1, 2)) == sin(1 + 2i)',
    w: 'w := 3 + 4i',
    k: 'w[0] + 10 * w[1]',
  });
  t.deepEqual(problems(r), [], 'no problems');
  t.equal(literalOf(r, 'c'), true, '(1 + 2i)^2 = -3 + 4i');
  t.equal(literalOf(r, 'd'), 21, 'p[0] and p[1] of a complex number are re and im');
  t.equal(literalOf(r, 'e'), true, 'a library function reads a 2-tuple as complex');
  t.equal(literalOf(r, 'k'), 43, 'w[0] is re(w), w[1] is im(w)');
  t.end();
});

test('1341: a tuple definition is read where it is used: rates, order and cycles', t => {
  // Rates: only the component that reads an axis is per-sample.
  const r = run({ p: 'p := (a, x)', a: 'a := 2', c: 'y = p[0] * p[1]', d: 'y = p[0]' });
  t.deepEqual(problems(r), [], 'no problems');
  const stmt = r.value.program.cells.get('d');
  t.equal(stmt?.form === 'relation' && stmt.right.op, 'literal', 'p[0] folds to a constant');
  t.equal(r.value.plan.cells.c.drawing.drawable.kind, 'explicit-curve', 'p[1] reads x');

  // Order: a cell that reads p depends on p's cell.
  const g = r.value.program.graph;
  t.ok(g.dependsOn('c').includes('p'), 'c depends on p');
  t.ok(g.dependsOn('p').includes('a'), 'p depends on a');

  // A cycle through a tuple definition.
  const cyc = run({ p: 'p := (q[0], 1)', q: 'q := p + (1, 1)' });
  t.ok(
    cyc.diagnostics.some(
      d => d.cellId === 'p' && (d.code === 'cycle' || d.code === 'cycle-member')
    ),
    'p and q are a cycle'
  );
  // An error in a tuple definition reaches its readers.
  const bad = run({ p: 'p := (1, 2) + 3', c: 'p' });
  t.ok(
    bad.diagnostics.some(d => d.cellId === 'c' && d.code === 'depends-on-error'),
    'the reader says p has an error'
  );
  t.end();
});

test('1341: sliders in a named point stay sliders', t => {
  const r = run([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'b', source: 'b := 2', slider: { min: 0, max: 2 } },
    { id: 'p', source: 'p := (a, b)' },
    { id: 'c', source: 'p' },
    { id: 'm', source: 'p + (1, 0)' },
  ]);
  t.deepEqual(problems(r), [], 'no problems');
  const s = r.value.plan.stages.find(x => x.kind === 'cpu-points' && x.cellId === 'c');
  if (s?.kind !== 'cpu-points') return t.fail('a points stage');
  const [pt] = s.points;
  if (!('x' in pt)) return t.fail('a pair');
  t.deepEqual(pt.x, { kind: 'slot', slot: 'u_a' }, 'x is the slider a');
  t.deepEqual(pt.y, { kind: 'slot', slot: 'u_b' }, 'y is the slider b');
  t.end();
});

test('1341: a definition read by five cells is computed once per stage', t => {
  const cells: CellInput[] = [
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'q', source: 'q := (sin(a) * 3, cos(a))' },
  ];
  for (let i = 0; i < 5; i++) cells.push({ id: `c${i}`, source: `y = q[0] * x + ${i}` });
  const r = run(cells);
  t.deepEqual(problems(r), [], 'no problems');
  const derived = r.value.plan.slots.filter(s => s.source.kind === 'derived');
  t.equal(derived.length, 1, 'sin(a) * 3 is one derived uniform slot, shared by five cells');
  const compiled = codegenPlan(r.value.plan, r.value.program, r.ctx);
  t.deepEqual(compiled.diagnostics, [], 'codegen');
  t.end();
});

test('1341: serialize and hash of tuples, indexes and destructuring', t => {
  const m = createMath();
  for (const src of [
    '(1, 2)[0]',
    'f((1, 2), (3, 4))',
    '((1, 2), 3)',
    '(u, v) := p',
    '(u,) := p',
    '-p[1]',
    'p[0]^2',
    'F((c, n)) := (c^2 + z, n + 1)',
    'g(((a, b), n), t) := a * b + n * t',
  ]) {
    const a = m.parse(src);
    t.equal(m.parse(serialize(a)).hash, a.hash, `${src} round-trips`);
  }
  t.notEqual(m.parse('(1, 2)[0]').hash, m.parse('(1, 2)[1]').hash, 'the index is hashed');
  t.notEqual(
    m.parse('(u, v) := p').hash,
    m.parse('(v, u) := p').hash,
    'the names are hashed in order'
  );
  // A pattern parameter (ticket 2477): its names are read in the body as
  // components, and the definition prints and hashes as written.
  const F = m.parse('F((c, n)) := c - n');
  t.equal(serialize(F), 'F((c, n)) := c - n', 'a pattern parameter prints as written');
  t.notEqual(F.hash, m.parse('F((n, c)) := c - n').hash, 'the pattern is hashed in order');
  t.end();
});

test('2477: a pattern parameter reads its argument by position', t => {
  const r = run({
    f: 'f((a, b)) := a - 10 * b',
    h: 'h((a, k)) := a + sum(k^2, k in 1..3)',
    one: 'one((a,)) := a',
    P: 'P := (1, 2)',
    c1: 'f((3, 4))',
    c2: 'h((5, 100))',
    c3: 'f(P) + one((7,))',
  });
  t.deepEqual(problems(r), []);
  t.equal(literalOf(r, 'c1'), 3 - 40, 'by position');
  t.equal(literalOf(r, 'c2'), 5 + 14, 'a sum binds k again');
  t.equal(literalOf(r, 'c3'), 1 - 20 + 7, 'a named tuple, and a pattern of one');
  const wrong = run({ f: 'f((a, b)) := a - b', c: 'f((1, 2, 3))' });
  t.match(
    problems(wrong).join('; '),
    /`\(a, b\)` names 2 components, and f's argument is a 3-tuple/
  );
  t.throws(
    () => createMath().parse('f((a, a)) := a'),
    { code: 'name-twice' },
    'a name given twice'
  );
  t.end();
});

// Ticket 2173: a function checked with placeholder arguments checks the
// functions it calls the same way. `f(P) := d(P, G)` with `G` a tuple was
// an error on `f`'s own cell, `p - q` "adds a number and a 2-tuple": the
// placeholder for `P` reached `d` as a number. A call that really mixes
// them is still an error, at the call.
test('tuple: a parameter passed on to another function is not a number', t => {
  const base = { G: 'G := (1, 2)', d: 'd(p, q) := (p - q)[0]' };
  for (const body of ['d(P, G)', 'd(G, P)', 'd(P, (1, 2))']) {
    const r = run({ ...base, f: `f(P) := ${body}`, c: 'f((3, 4))' });
    t.deepEqual(problems(r), [], `f(P) := ${body}`);
  }
  t.equal(
    literalOf(run({ ...base, f: 'f(P) := d(P, G)', c: 'f((3, 4))' }), 'c'),
    2,
    'f((3, 4)) is 3 - 1'
  );
  const bad = problems(run({ ...base, f: 'f(P) := d(P, G)', c: 'f(3)' }));
  t.ok(
    bad.length > 0 && bad.every(p => !p.startsWith('f:')),
    `a number for P is an error at the call, not on f: ${bad.join(' | ')}`
  );
  t.end();
});

// Ticket 2172: `sum(body, k in a..b)` with a tuple body adds the tuples
// componentwise, as the list form `sum([body : k in a..b])` does (D53 §6).
// It was "`P[k] * 2` is a 2-tuple, where a number is needed".
test('tuple: a sum over a range of points is a point', t => {
  const P = 'P := [(0, 0), (1, 2), (3, 2), (4, 0)]';
  const r = run({ P, c: 'sum(P[k] * 2, k in 0..3)' });
  t.deepEqual(problems(r), [], 'no problems');
  t.deepEqual(pointOf(r.value.plan, 'c'), [[16, 8]], '2 · ((0, 0) + (1, 2) + (3, 2) + (4, 0))');
  const curve = run({
    P,
    n: 'n := 3',
    c: '{ sum(t^k * (1 - t)^(n - k) * P[k], k in 0..n) : 0 <= t <= 1 }',
  });
  t.deepEqual(problems(curve), [], 'a curve whose point is such a sum');
  t.end();
});

// Ticket 2172: a function that reads `length` of its parameter is checked
// with a placeholder number for it, which is not a list; the calls are
// checked with what they pass.
test('tuple: length of a parameter in a function', t => {
  const base = {
    s: 's := 0.5',
    P: 'P := [(0, 0), (1, 2), (3, 2), (4, 0)]',
    step: 'step(L) := [ (1 - s) * L[k] + s * L[k + 1] : k in 0..length(L) - 2 ]',
  };
  t.deepEqual(problems(run({ ...base, c: 'step(step(step(P)))' })), [], 'step(step(step(P)))');
  const bad = problems(run({ ...base, c: 'step(3)' }));
  t.ok(
    bad.length > 0 && bad.every(p => p.startsWith('c:')),
    `a number for L is an error at the call: ${bad.join(' | ')}`
  );
  t.end();
});

// Ticket 2172: a list a function returns, whose length is an argument
// holding a slider, is a list of points (it was "a list of 2-tuples; it has
// no drawing"); `step(P, 3)` and a function reading `n` itself drew.
test('tuple: a list whose length is a function argument is drawn', t => {
  const r = run([
    { id: 's', source: 's := 0.5', slider: { min: 0, max: 1 } },
    { id: 'n', source: 'n := 3', slider: { min: 1, max: 6, step: 1 } },
    { id: 'P', source: 'P := [ (k, k^2) : k in 0..n ]' },
    { id: 'step', source: 'step(L, m) := [ (1 - s) * L[k] + s * L[k + 1] : k in 0..m - 1 ]' },
    { id: 'c', source: 'step(P, n)' },
  ] as CellInput[]);
  t.deepEqual(problems(r), [], 'no problems');
  const info = r.diagnostics.filter(d => d.cellId === 'c').map(d => d.message);
  t.ok(
    info.some(m => m.startsWith('a list of points')),
    info.join(' | ')
  );
  t.end();
});

/** A tuple that holds a tuple (D52 §3, ticket 1912). */
const NESTED = {
  t: 't := ((1, 2), 3)',
  s: 's := ((4, 5), 6)',
  P: 'P := [(1, 2), (4, 5)]',
  N: 'N := [3, 6]',
  L: 'L := [((1, 2), 3), ((4, 5), 6)]',
};

/** Every number of `source`, a tuple in the shape `((·, ·), ·)`, and its problems. */
function nested(source: string): unknown[] {
  const r = run({
    ...NESTED,
    v: `v := ${source}`,
    a: 'v[0][0]',
    b: 'v[0][1]',
    c: 'v[1]',
  });
  return problems(r).length > 0 ? problems(r) : ['a', 'b', 'c'].map(id => literalOf(r, id));
}

test('1912: a tuple that holds a tuple is a value: arithmetic at every depth', t => {
  t.deepEqual(nested('t'), [1, 2, 3], 'named');
  t.deepEqual(nested('t + s'), [5, 7, 9], 't + s');
  t.deepEqual(nested('2 * t'), [2, 4, 6], '2 * t');
  t.deepEqual(nested('-t'), [-1, -2, -3], '-t');
  t.deepEqual(nested('t - s'), [-3, -3, -3], 't - s');
  t.deepEqual(nested('t / 2'), [0.5, 1, 1.5], 't / 2');
  t.deepEqual(nested('L[1]'), [4, 5, 6], 'a member of a list');
  t.deepEqual(nested('sum(L)'), [5, 7, 9], 'a sum of them');
  t.deepEqual(nested('sum(m, m in L)'), [5, 7, 9], 'a sum with a name');
  t.deepEqual(nested('(P, N)[1]'), [4, 5, 6], '(P, N) is the list of pairs');
  t.deepEqual(nested('(P, 0)[1]'), [4, 5, 0], '(P, 0)');
  t.deepEqual(nested('if(1 < 2, t, s)'), [1, 2, 3], 'a branch');
  const r = run({
    ...NESTED,
    f: 'f(q) := q[0]',
    ft: 'f(t)',
    g: 'g((p, n)) := (p / 2, n + 1)',
    it: 'iterate(g, ((4, 8), 0), 2)[0]',
    G: 'G(((a, b), n)) := (a + n, b)',
    Gt: 'G(t)',
    eq: 't == s',
    same: 't == t',
    n: 'length(t)',
  });
  t.deepEqual(problems(r), [], 'passed, returned, compared, iterated');
  t.deepEqual(pointOf(r.value.plan, 'ft'), [[1, 2]], 'f(t) is the point (1, 2)');
  t.deepEqual(pointOf(r.value.plan, 'Gt'), [[4, 2]], 'a pattern parameter that nests');
  t.equal(literalOf(r, 'eq'), false, 't == s');
  t.equal(literalOf(r, 'same'), true, 't == t');
  t.equal(literalOf(r, 'n'), 2, 'length(t) counts components');
  t.end();
});

test('1912: a component behaves as the value written alone', t => {
  const r = run({
    ...NESTED,
    written: '(1, 2)',
    read: 't[0]',
    moved: 't[0] + (1, 0)',
    names: '(p, n) := t',
    p: 'p',
    pn: 'p * n',
    clause: '{ p : (p, n) in L }',
    long: '{ p : m in L, (p, n) := m }',
  });
  t.deepEqual(problems(r), []);
  const { plan } = r.value;
  for (const id of ['read', 'p']) {
    t.deepEqual(pointOf(plan, id), [[1, 2]], `${id} is the point (1, 2)`);
    t.equal(plan.cells[id].drawing.drawable.reason, plan.cells.written.drawing.drawable.reason);
  }
  t.deepEqual(pointOf(plan, 'moved'), [[2, 2]]);
  t.deepEqual(pointOf(plan, 'pn'), [[3, 6]], 'a point times its number');
  t.deepEqual(pointOf(plan, 'clause'), [[1, 2], [4, 5]]); // prettier-ignore
  t.deepEqual(pointOf(plan, 'long'), pointOf(plan, 'clause'));
  t.end();
});

test('1912: a list of points with a number each is drawn through a pattern', t => {
  for (const c of [
    '{ circle(p, r) : (p, r) in L }',
    '{ circle((a, b), r) : (a, b, r) in [(1, 2, 3), (4, 5, 6)] }',
  ]) {
    t.deepEqual(problems(run({ ...NESTED, c })), [], c);
  }
  const says = (source: string) =>
    run({ ...NESTED, c: source }).value.plan.cells.c.drawing.drawable.reason;
  t.equal(
    says('{ circle(p, r) : (p, r) in L }'),
    'a set of 2 circles, one per (p, r) = ((1, 2), 3), ((4, 5), 6)',
    'the members as written'
  );
  t.match(says('t') ?? '', /^a \(\(·, ·\), ·\) tuple; it has no drawing/);
  t.match(says('(1, 2, 3)') ?? '', /^a 3-tuple; it has no drawing/);
  t.match(says('((1,), (2,))') ?? '', /tuple; it has no drawing/, 'two numbers, and no point');
  t.match(says('L') ?? '', /^a list of 2 \(\(·, ·\), ·\) tuples; it has no drawing/);
  t.end();
});

test('1912: two shapes do not mix', t => {
  const says = (source: string, code: DiagnosticCode) => {
    const found = run({ ...NESTED, c: source }).diagnostics.filter(d => d.severity === 'error');
    t.deepEqual(
      found.map(d => d.code),
      [code],
      source
    );
  };
  says('t + (1, 2, 3)', 'tuple-arithmetic');
  says('[t, (1, 2, 3)]', 'mixed-members');
  says('sum(t)', 'number-needed');
  says('max(t)', 'number-needed');
  says('{ c : c in t }', 'number-needed');
  says('((1, 2), "A")', 'wrong-argument');
  says('(a, b, c) := t', 'names-mismatch');
  says('t[2]', 'member-index');
  says('(P, [1, 2, 3])', 'lengths-differ');
  t.end();
});
