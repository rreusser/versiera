/**
 * Ticket 1338: chained comparisons everywhere (D53 §3), and the interval
 * clause `lo <= t <= hi` that binds a continuous parameter in a
 * set-builder, beside the old `t in a..b`.
 */

import test from 'tape';
import { parse } from './parse.js';
import { tokenize } from './tokenize.js';
import { ParserError } from './error.js';
import { serialize } from './serialize.js';
import { isBindingNode, isSetBuilderNode, type AST, type RangeNode } from './ast.js';
import { createMath } from '../api/math.js';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from '../analysis/analyze.js';
import { compileProgram } from '../compiler/program.js';
import type { CellInput } from '../analysis/input.js';
import type { SymbolId } from '../analysis/symbols.js';
import { createEvaluatorFromKernels } from '../evaluator/evaluator.js';
import type { ViewRanges } from '../evaluator/view-ranges.js';
import { referenceKernels } from '../evaluator/interpret.js';
import type { StageKernels } from '../evaluator/kernels.js';
import { OPEN_END_FRACTION, insetOpenEnds } from '../evaluator/sample-parametric.js';

const p = (src: string): AST => parse(tokenize(src));
const top = (src: string): AST => {
  const ast = p(src);
  return ast.type === 'ExpressionStatement' ? ast.expression : ast;
};
function parseError(src: string): ParserError {
  try {
    p(src);
  } catch (e) {
    if (e instanceof ParserError) return e;
    throw e;
  }
  throw new Error(`${src} parsed`);
}

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

test('1338 chained comparisons evaluate as `&&` of their links', t => {
  const math = createMath();
  const value = (src: string) => math.compile(src)({});
  t.equal(value('1 < 2 < 3'), value('true'), '1 < 2 < 3 is true');
  t.equal(value('3 > 2 >= 2'), value('true'), '3 > 2 >= 2 is true');
  t.equal(value('1 < 3 < 2'), value('false'), '1 < 3 < 2 is false');
  t.equal(value('1 <= 1 < 2 <= 2'), value('true'), 'four operands');
  t.equal(value('2 == 2 == 2'), value('true'), '== chains with ==');
  t.equal(math.compile('0 <= x < 1')({ x: 0.5 }), value('true'));
  t.equal(math.compile('0 <= x < 1')({ x: 1 }), value('false'));
  t.end();
});

test('1338 a chain that turns around is a syntax error that suggests `&&`', t => {
  for (const src of ['a < b > c', '1 >= 2 <= 3', 'a <= b >= c']) {
    t.equal(parseError(src).code, 'mixed-comparison', src);
  }
  t.end();
});

test('1338 what does not chain parses as before', t => {
  t.equal(serialize(p('(a < b) < c')), '(a < b) < c', 'a parenthesized comparison stays one');
  t.equal(top('a < b == c').type, 'Comparison', '`<` then `==`: (a < b) == c');
  t.equal(top('a != b != c').type, 'Comparison', '`!=` never chains');
  t.equal(top('a < b && c').type, 'LogicalAnd');
  t.end();
});

test('1338 a chain shares its middle operand, and reads as written', t => {
  const chain = top('a < f(x) <= c');
  t.ok(chain.type === 'LogicalAnd' && chain.chain === true, 'a chained LogicalAnd');
  if (chain.type === 'LogicalAnd') {
    const [l, r] = chain.terms;
    t.ok(l.type === 'Comparison' && r.type === 'Comparison' && l.right === r.left, 'one node');
  }
  for (const src of ['a < b <= c', '0 <= x < 1', 'a == b == c', 'a < b < c && d', '3 > 2 >= 2']) {
    t.equal(serialize(p(src)), src, src);
    t.equal(p(serialize(p(src))).hash, p(src).hash, `${src} hash`);
  }
  t.notEqual(p('a < b <= c').hash, p('a < b && b <= c').hash, 'a chain is not the written `&&`');
  t.end();
});

test('2745 a long chain is one node, built where it ends', t => {
  // The node was built again at each operator: 3200 comparisons took three seconds.
  const n = 4000;
  const src = `x < ${Array.from({ length: n }, (_, k) => k + 1).join(' <= ')}`;
  const chain = top(src);
  t.ok(chain.type === 'LogicalAnd' && chain.chain === true, 'a chained LogicalAnd');
  if (chain.type === 'LogicalAnd') {
    t.equal(chain.terms.length, n, 'a comparison for each operator');
    const [first, second] = chain.terms;
    t.ok(
      first.type === 'Comparison' && second.type === 'Comparison' && first.right === second.left,
      'each middle operand is one node'
    );
    t.deepEqual(first.range, [0, 5], 'the first comparison spans its two operands');
    t.deepEqual(chain.range, [0, src.length], 'and the chain all of them');
  }
  // What ends a chain reads it as the node: `&&`, the end of an operand, `!=`.
  for (const src of ['a < b < c < d && e', 'e || a < b <= c < d', 'a < b < c < d != e']) {
    t.equal(serialize(p(src)), src, src);
  }
  t.match(parseError('a < b < c > d').message, /&&/, 'a chain of three that turns around');
  t.end();
});

test('1338 the middle of a chain is computed once in compiled code', t => {
  const ctx = context();
  const r = compileProgram(
    {
      cells: [{ id: 'c', source: 'y = sin(x)', display: { omit: '0 < cos(x) < 1' } }],
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    [],
    'display.omit takes a chain'
  );
  const code = JSON.stringify(r.value.code);
  t.equal((code.match(/cos\(/g) ?? []).length, 1, `cos once: ${code.match(/\$omit[^}]*/)?.[0]}`);
  t.end();
});

test('1338 the interval clause binds a continuous parameter', t => {
  const set = top('{ (t, 1/t) : 0 < t <= 5 }');
  t.ok(isSetBuilderNode(set), 'a set-builder');
  if (!isSetBuilderNode(set)) return t.end();
  const [b] = set.bindings;
  t.ok(isBindingNode(b) && b.variable.name === 't', 'binds t');
  t.deepEqual(b.interval, { openStart: true, openEnd: false });
  t.equal((b.domain as RangeNode).step, undefined, 'no step');
  t.equal(serialize(set), '{ (t, 1 / t) : 0 < t <= 5 }');
  t.equal(top(serialize(set)).hash, set.hash, 'round trip');
  t.notEqual(
    top('{ t : 0 <= t <= 1 }').hash,
    top('{ t : t in 0..1 }').hash,
    'an interval and a range are different values (ticket 1340)'
  );
  // `i` never names a parameter (D53 §3).
  t.equal(parseError('{ (0, 0) : 0 <= i <= 1 }').code, 'i-taken');
  t.end();
});

/** A plan as JSON, with the clause's text (its only difference) normalized. */
function planJson(source: string): string {
  const r = analyzeAndPlan(
    { cells: [{ id: 'c', source }], axes: ['x', 'y'], complex: 'z' },
    context()
  );
  // The clause's text and the source offsets are the only differences.
  return JSON.stringify(r.value.plan)
    .replace(/0 <= t <= 2 \* pi|t in 0\.\.2 \* pi/g, 'CLAUSE')
    .replace(/"range":\[\d+,\d+\]/g, '"range":[]');
}

test('1340 a closed interval is a curve; `t in a..b` is points (D53 §2)', t => {
  const a = planJson('{ (cos(t), sin(t)) : 0 <= t <= 2*pi }');
  const b = planJson('{ (cos(t), sin(t)) : t in 0..2*pi }');
  t.notEqual(a, b, 'different plans');
  t.ok(b.includes('"step"'), 'the range is stepped by 1');
  t.notOk(
    a.includes('openStart') || a.includes('openEnd'),
    'no open-end flag on a closed interval'
  );
  t.end();
});

test('1338 an interval clause mixes with stepped bindings', t => {
  const r = analyzeAndPlan(
    {
      cells: [{ id: 'c', source: '{ (t, k * t) : 0 <= t <= 1, k in 1..3..1 }' }],
      axes: ['x', 'y'],
      complex: 'z',
    },
    context()
  );
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    []
  );
  const d = r.value.plan.cells.c.drawing.drawable;
  t.equal(d.kind, 'parametric-curve', 'one curve per k');
  t.match(d.reason, /0 <= t <= 1/, `describe words the interval: ${d.reason}`);
  t.end();
});

test('1338 a non-binding clause is a condition (ticket 1344)', t => {
  const plan = (source: string) =>
    analyzeAndPlan({ cells: [{ id: 'c', source }], axes: ['x', 'y'], complex: 'z' }, context());
  // A chain on a name another clause binds is a condition (D53 §3).
  const kept = plan('{ (k, k) : k in 1..10..1, 2 <= k <= 5 }');
  t.deepEqual(
    kept.diagnostics.filter(d => d.severity === 'error').map(d => d.message),
    [],
    'a chain on a bound name keeps members'
  );
  t.equal(kept.value.plan.display.c?.omit?.kind, 'sample', 'drawn with its condition as an omit');
  // One end alone binds nothing (ticket 2786).
  const [e] = plan('{ (t, t) : t >= 0 }').diagnostics.filter(d => d.severity === 'error');
  t.equal(e?.code, 'interval-end', 'it asks for the other end');
  t.end();
});

const SCREEN: ViewRanges = {
  ranges: { ['axis:x' as SymbolId]: [-1, 6], ['axis:y' as SymbolId]: [-1, 10] },
  pixels: { ['axis:x' as SymbolId]: 700, ['axis:y' as SymbolId]: 500 },
};

/** Run cell `c` through the reference kernels, recording every parameter value evaluated. */
function sampled(source: string): { ts: number[]; xs: Float64Array } {
  const ctx = context();
  const cells: CellInput[] = [{ id: 'c', source }];
  const r = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
  const kernels = referenceKernels(r.value.plan, r.value.program, ctx);
  const ts: number[] = [];
  const recording: StageKernels = Object.fromEntries(
    Object.entries(kernels).map(([id, k]) => [
      id,
      k.kind === 'sweep'
        ? {
            ...k,
            run: (b: Float64Array, u: Float64Array, out: Float64Array) => {
              ts.push(b[0]);
              k.run(b, u, out);
            },
          }
        : k,
    ])
  ) as StageKernels;
  const ev = createEvaluatorFromKernels(r.value.plan, recording);
  const id = ev.plan.cells.c.stages.at(-1)!;
  const out = ev.run(ev.all(), SCREEN).sets[id];
  return { ts, xs: out.xs };
}

test('1338 `0 < t` never evaluates the element at 0; `<=` reaches its end', t => {
  const open = sampled('{ (t, 1/t) : 0 < t <= 5 }');
  t.ok(open.ts.length > 10, `${open.ts.length} evaluations`);
  t.ok(
    open.ts.every(v => v > 0),
    `never at t = 0 (smallest ${Math.min(...open.ts)})`
  );
  t.ok(open.ts.includes(5), 'the closed end 5 is evaluated exactly');
  t.ok(
    open.xs[0] > 0 && open.xs[0] < 5 * OPEN_END_FRACTION,
    `the first vertex is just inside: ${open.xs[0]}`
  );

  const closed = sampled('{ (t, t * t) : 0 <= t < 5 }');
  t.ok(closed.ts.includes(0), 'the closed end 0 is evaluated exactly');
  t.ok(
    closed.ts.every(v => v < 5),
    'never at the open end 5'
  );

  // `t in 0..5` is the whole numbers 0..5 (ticket 1340).
  const range = sampled('{ (t, t * t) : t in 0..5 }');
  t.deepEqual(range.ts, [0, 1, 2, 3, 4, 5], 'a range is its whole numbers');
  t.end();
});

test('1338 insetOpenEnds moves only open ends, by a fraction of one interval', t => {
  t.deepEqual(insetOpenEnds([0, 10], {}, 100), [0, 10]);
  t.deepEqual(insetOpenEnds([0, 10], { openStart: true }, 100), [0.1 * OPEN_END_FRACTION, 10]);
  t.deepEqual(insetOpenEnds([0, 10], { openEnd: true }, 100), [0, 10 - 0.1 * OPEN_END_FRACTION]);
  t.deepEqual(insetOpenEnds([NaN, 1], { openStart: true }, 10), [NaN, 1]);
  t.end();
});
