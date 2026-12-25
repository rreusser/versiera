/**
 * Ticket 0211 (ADR D30 §2): ℂ-correct dispatch in the type phase, and the
 * `select` phase that computes a node with the real algorithm where that
 * draws the same (case A, case B), over ℂ otherwise.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { StageCode } from '../compiler/stage-codegen.js';
import { analyze, analyzeAndPlan } from './analyze.js';
import { describeAlgorithms, type NodeAlgorithm } from './algorithms.js';
import type { CellInput, ProgramInput } from './input.js';
import type { Node } from './ir.js';
import { children, statementRoots } from './ir.js';
import type { Typed } from './type.js';

const registry = composeRegistry([]);
const ctx = { registry };

type Cell = string | Omit<CellInput, 'id'>;

const input = (cells: Record<string, Cell>, options = {}): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
  options,
});

/**
 * The CAS off: `sqrt(x)^2` is the ℂ path D30 example 2 describes; the CAS
 * would rewrite it to `x` (ticket 0220).
 */
const asWritten = { simplify: false };

/** The cell's call nodes, in tree order, after `select`. */
function calls(cells: Record<string, Cell>, cellId: string, options = {}): Node<Typed>[] {
  const { program } = analyzeAndPlan(input(cells, options), ctx).value;
  const stmt = program.cells.get(cellId);
  if (!stmt) throw new Error(`no cell ${cellId}`);
  const out: Node<Typed>[] = [];
  const visit = (n: Node<Typed>) => {
    if (n.op === 'ref') {
      const body = program.definitions.get(n.symbol);
      if (body) visit(body);
    }
    if (n.op === 'call' || n.op === 'power') out.push(n);
    children(n).forEach(visit);
  };
  statementRoots(stmt).forEach(visit);
  return out;
}

const modes = (cells: Record<string, Cell>, cellId: string, options = {}) =>
  calls(cells, cellId, options).map(n => n.ann.mode);

function code(cells: Record<string, Cell>, options = {}): StageCode[] {
  const out = compileProgram(input(cells, options), ctx);
  return Object.values(out.value.code);
}
const js = (c: StageCode[]) => c.flatMap(s => (s.kind === 'js' ? [s.source] : []));
const wgsl = (c: StageCode[]) => c.flatMap(s => (s.kind === 'wgsl' ? [s.module] : []));

test('select: the type phase is ℂ-correct, and records the ℂ signature in match', t => {
  const typed = analyze(input({ c: 'y = sqrt(x)' }), ctx).value;
  const stmt = typed.cells.get('c');
  if (stmt?.form !== 'relation') throw new Error('relation');
  t.equal(stmt.right.ann.type, 'complex', 'sqrt(x) is complex: x may be negative');
  t.deepEqual(stmt.right.ann.match?.signature.argTypes, ['complex'], 'match is sqrt(complex)');
  t.deepEqual(stmt.right.ann.match?.coercions, ['complex'], 'x is promoted');
  const inside = analyze(input({ c: 'y = sqrt(x^2 + 1)' }), ctx).value.cells.get('c');
  if (inside?.form !== 'relation') throw new Error('relation');
  t.equal(inside.right.ann.type, 'real', 'sqrt(x^2 + 1) is real (case A)');
  t.end();
});

test('select: D30 worked examples 1–6, 10 and 12', t => {
  t.deepEqual(modes({ c: 'y = sqrt(x)' }, 'c'), ['real-or-nan'], '1: case B');
  t.deepEqual(
    modes({ c: 'y = sqrt(x)^2' }, 'c', asWritten),
    ['complex', 'complex'],
    '2: ^2 is not strict'
  );
  t.deepEqual(modes({ c: 'y = re(sqrt(x))' }, 'c'), ['complex', 'complex'], '3: re is not strict');
  const slider = { source: 'a := 1', slider: { min: 0, max: 10 } };
  t.deepEqual(modes({ a: slider, c: 'y = sqrt(a)' }, 'c'), ['real'], '4: a in [0, 10]: case A');
  const wide = { source: 'a := 1', slider: { min: -1, max: 10 } };
  t.deepEqual(modes({ a: wide, c: 'y = sqrt(a)' }, 'c'), ['real-or-nan'], '4: a in [−1, 10]: B');
  t.deepEqual(modes({ c: 'y = sqrt(x^2 + 1)' }, 'c'), ['real', 'real'], '5: case A');
  t.deepEqual(modes({ c: 'y = log(abs(x))' }, 'c'), ['real', 'real'], '6: case A (log includes 0)');
  const shared = { g: 'g := sqrt(x)', c: 'y = g', d: 'y = g^2' };
  t.deepEqual(modes(shared, 'c'), ['complex'], '10: g has a non-strict use, so it is ℂ for both');
  t.deepEqual(modes({ g: 'g := sqrt(x)', c: 'y = g' }, 'c'), ['real-or-nan'], '10: alone, B');
  t.deepEqual(
    modes({ a: slider, c: 'y = sqrt(x) * a' }, 'c'),
    ['complex'],
    '12: a may be 0, so · is not strict'
  );
  const positive = { source: 'a := 1', slider: { min: 1, max: 10 } };
  t.deepEqual(modes({ a: positive, c: 'y = sqrt(x) * a' }, 'c'), ['real-or-nan'], 'a ≥ 1: B');
  t.deepEqual(modes({ c: 'y = -sqrt(4 - x * x)' }, 'c'), ['real-or-nan', 'real'], '−u is strict');
  t.deepEqual(modes({ c: 'y = sqrt(sqrt(x) - 1)' }, 'c'), ['real-or-nan', 'real-or-nan'], 'nested');
  t.deepEqual(modes({ c: 'y = x^0.5' }, 'c'), ['real-or-nan'], 'x ** 0.5: B');
  t.deepEqual(modes({ c: 'y = exp(sqrt(x))' }, 'c'), ['complex', 'complex'], 'exp is not strict');
  t.end();
});

test('select: other uses keep a node over ℂ', t => {
  const g = { g: 'g := sqrt(x)', d: 'y = g' };
  t.equal(modes(g, 'd')[0], 'real-or-nan', 'a curve root drops');
  t.equal(
    modes({ ...g, e: '(g, 1)' }, 'd')[0],
    'complex',
    'a point reading g is another use: g is ℂ for the curve too'
  );
  t.deepEqual(modes({ c: 'sqrt(z)' }, 'c'), ['complex'], 'a complex field is not a dropping use');
  t.deepEqual(
    modes({ c: '{ (t, sqrt(t)) : -1 <= t <= 1 }' }, 'c'),
    ['complex'],
    'a parametric coordinate is not a dropping use (D30 lists three)'
  );
  t.end();
});

test('select: real paths keep their code; complex paths call the complex signature', t => {
  t.deepEqual(js(code({ c: 'y = sin(x)' })), ['(t, u) => {\n  return sin(t);\n}'], 'sin(x)');
  t.deepEqual(
    js(code({ c: 'x^2 + y^2 = 1' })),
    ['(px, py, u) => {\n  return (((px ** 2) + (py ** 2)) + -1);\n}'],
    'an implicit circle'
  );
  t.deepEqual(
    js(code({ c: 'y = sqrt(x)' })),
    ['(t, u) => {\n  return sqrt(t);\n}'],
    'B: real sqrt'
  );
  t.deepEqual(
    js(code({ c: 'y = sqrt(x^2 + 1)' })),
    ['(t, u) => {\n  return sqrt((1 + (t ** 2)));\n}'],
    'A: real sqrt'
  );
  const squared = js(code({ c: 'y = sqrt(x)^2' }, asWritten))[0];
  // The square of a complex value is written inline on its parts (ticket
  // 0980); `sqrt` has no inline form and keeps its complex binding.
  t.ok(
    squared.includes('sqrt$complex(t)') && !squared.includes('sqrt(t)'),
    `ℂ: the complex signatures (${squared})`
  );
  const real = js(code({ c: 'y = re(sqrt(x))' }))[0];
  t.ok(real.includes('sqrt$complex(t)') && !real.includes('re$complex'), `re(sqrt(x)) (${real})`);
  t.deepEqual(
    wgsl(code({ c: 'sin(x) * y' })),
    ['fn versiera_field(p: vec2<f32>) -> f32 {\n  return (sin(p.x) * p.y);\n}\n'],
    'a real field'
  );
  t.end();
});

test('select: WGSL guards (D30 §6)', t => {
  t.deepEqual(
    wgsl(code({ c: 'sqrt(x * y)' })),
    [
      'fn versiera_field(p: vec2<f32>) -> f32 {\n' +
        '  let _g0 = (p.x * p.y);\n' +
        '  return select(3.4028234e38, sqrt(_g0), ((_g0) >= 0.0));\n}\n',
    ],
    'case B: the in-domain test is the flag'
  );
  const pow = wgsl(code({ c: 'x^y' }))[0];
  t.ok(pow.includes('((p.x) >= 0.0 || floor(p.y) == (p.y))'), 'pow: its declared guard');
  const inside = wgsl(code({ c: 'sqrt(x^2 + y^2)' }))[0];
  t.notOk(inside.includes('select(3.4028234e38'), 'case A: no guard');
  const slot = wgsl(
    code({ a: { source: 'a := 1', slider: { min: -1, max: 1 } }, c: 'sqrt(a) + x * y' })
  )[0];
  t.ok(
    slot.includes('select(3.4028234e38, (U.u_d0 + (p.x * p.y)), (abs(U.u_d0) < 3.4028234e38))'),
    'an ℝ⊥ uniform slot is tested against the marker the evaluator writes for NaN'
  );
  t.ok(
    wgsl(code({ c: 'sqrt(x * y)^2' }, asWritten))[0].includes('cmul('),
    'an integer power of a complex base is cmul, so it is exact (D30 §4)'
  );
  t.end();
});

test('select: a function with no complex signature reads a partial argument in ℝ (P3)', t => {
  const r = compileProgram(input({ c: 'y = log10(sqrt(x))', d: 'y = (sqrt(x) > 1)' }), ctx);
  t.notOk(
    r.diagnostics.some(d => d.severity === 'error'),
    'no error: log10(complex) has no signature, and sqrt(x) is partial'
  );
  const info = (id: string) =>
    r.diagnostics.find(d => d.cellId === id && d.severity === 'info' && d.phase === 'type')
      ?.message;
  t.equal(
    info('c'),
    '`log10` has no complex implementation, so `log10(sqrt(x))` is computed in ℝ and is not drawn where `sqrt(x)` is not real'
  );
  t.equal(info('d'), '`sqrt(x) > 1` is false where `sqrt(x)` is not real');
  t.deepEqual(modes({ c: 'y = log10(sqrt(x))' }, 'c'), ['real', 'real-or-nan'], 'sqrt is ℝ⊥');
  const field = wgsl(code({ c: 'log10(sqrt(x * y))' }))[0];
  // `log10` includes 0 (ticket 2201), where `sqrt` can land, so the
  // guard on `sqrt`'s argument covers both: log10(0) is −∞ on JS too.
  t.ok(
    field.includes('select(3.4028234e38, ') &&
      field.includes('(_g0) >= 0.0') &&
      !field.includes('> 0.0'),
    `the WGSL guard covers sqrt, and log10 needs none, as NaN does on JS: ${field}`
  );
  t.end();
});

test('select: asin has a complex signature (ticket 1098), so asin(sqrt(x)) is ℝ⊥ through it', t => {
  const r = compileProgram(input({ c: 'y = asin(sqrt(x))' }), ctx);
  t.notOk(
    r.diagnostics.some(d => d.message.includes('no complex implementation')),
    'no "no complex implementation" note: asin is ℂ-correct now'
  );
  t.deepEqual(modes({ c: 'y = asin(sqrt(x))' }, 'c'), ['real-or-nan', 'real-or-nan'], 'both ℝ⊥');
  t.end();
});

test('select: the forced all-ℂ plan (the equivalence test’s reference)', t => {
  const all = { allComplex: true };
  t.ok(js(code({ c: 'y = sqrt(x)' }, all))[0].includes('sqrt$complex(t)'), 'no case B');
  t.ok(js(code({ c: 'y = sqrt(x^2 + 1)' }, all))[0].includes('sqrt$complex('), 'no case A');
  t.deepEqual(
    js(code({ c: 'y = sin(x)' }, all)),
    ['(t, u) => {\n  return sin(t);\n}'],
    'a function with no real domain is untouched'
  );
  t.end();
});

test('select: describeAlgorithms names each algorithm and why (D30 §7)', t => {
  const of = (cells: Record<string, Cell>, id: string, options = {}): NodeAlgorithm[] =>
    describeAlgorithms(input(cells, options), ctx, id) ?? [];
  const b = of({ c: 'y = sqrt(x)' }, 'c');
  t.deepEqual(
    b.map(a => [a.text, a.function, a.algorithm]),
    [['sqrt(x)', 'sqrt', 'real-or-nan']]
  );
  t.match(b[0].reason, /every use drops a value that is not real/);
  t.deepEqual(
    of({ c: 'y = sqrt(x)^2' }, 'c', asWritten).map(a => [a.text, a.algorithm]),
    [
      ['sqrt(x)^2', 'complex'],
      ['sqrt(x)', 'complex'],
    ]
  );
  const a = of({ c: 'y = sqrt(x^2 + 1)' }, 'c');
  t.deepEqual(
    a.map(x => [x.text, x.algorithm]),
    [
      ['sqrt(x^2 + 1)', 'real'],
      ['x^2', 'real'],
    ]
  );
  t.match(a[0].reason, /inside its real domain/);
  t.equal(describeAlgorithms(input({ c: 'y = sqrt(x)' }), ctx, 'nope'), undefined, 'unknown id');
  t.end();
});

test('select: panning never changes an algorithm (D30 §3)', t => {
  // The program input has no view range at all: only slider ranges reach a
  // constraint. Two slider values in one range select the same algorithms.
  const at = (value: string) =>
    modes({ a: { source: value, slider: { min: -1, max: 1 } }, c: 'y = sqrt(a) * x' }, 'c');
  t.deepEqual(at('a := 0.5'), at('a := -0.5'), 'the slider value is not a constraint');
  t.end();
});
