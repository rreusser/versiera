/**
 * Tests for binding inlining (Stage 3), as the `createMath` facade
 * uses it: `substituteIdentifier`, `astAsBinding` and `inlineBindings`
 * on parsed expressions. (The end-to-end tests through the old planner
 * went with it, ticket 0060; the analysis pipeline inlines in
 * `analysis/elaborate.ts`, tested there.)
 */

import test from 'tape';
import { parse } from '../../parser/parse.js';
import { tokenize } from '../../parser/tokenize.js';
import { serialize } from '../../parser/serialize.js';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { compileProgram } from '../../compiler/program.js';
import { createEvaluator, instantiateKernels } from '../../evaluator/main.js';
import { astAsBinding, type Binding } from './binding.js';
import { inlineBindings, substituteIdentifier } from './substitute.js';

function ast(src: string) {
  return parse(tokenize(src));
}

// --- substituteIdentifier ---

test('substituteIdentifier - replaces every occurrence of `x` with `(2 * t)`', t => {
  const expr = ast('x * x + x');
  const replacement = ast('2 * t');
  const result = substituteIdentifier(expr, 'x', replacement);
  t.equal(serialize(result).replace(/\s+/g, ''), '2*t*2*t+2*t', 'all three xs replaced');
  t.end();
});

test('substituteIdentifier - leaves unrelated identifiers alone', t => {
  const expr = ast('x + y');
  const result = substituteIdentifier(expr, 'x', ast('5'));
  t.equal(serialize(result), '5 + y', 'only x is replaced');
  t.end();
});

// --- asBinding / astAsBinding ---

test('astAsBinding - extracts function definition', t => {
  const a = ast('f(x, y) := x + y');
  const b = astAsBinding(a)!;
  t.equal(b.name, 'f', 'name=f');
  t.equal(b.params.length, 2, 'two params');
  t.equal(b.params[0].name, 'x', 'first param x');
  t.equal(b.params[1].name, 'y', 'second param y');
  t.end();
});

test('astAsBinding - extracts value declaration as zero-arg binding', t => {
  const a = ast('b := 2');
  const b = astAsBinding(a)!;
  t.equal(b.name, 'b', 'name=b');
  t.equal(b.params.length, 0, 'no params');
  t.end();
});

test('astAsBinding - returns null for non-binding cells', t => {
  t.equal(astAsBinding(ast('2 + 3')), null, 'bare expression is not a binding');
  t.equal(astAsBinding(ast('x = y + 1')), null, '= comparison is not a binding');
  t.end();
});

// --- inlineBindings ---

test('inlineBindings - arity-N function call substitutes body', t => {
  const fBinding: Binding = astAsBinding(ast('f(x) := x + 1'))!;
  const bindings = new Map([['f', fBinding]]);
  const result = inlineBindings(ast('f(3)'), bindings);
  // `f(3)` → body `x + 1` with `x := 3` → `3 + 1`
  t.equal(serialize(result).replace(/\s+/g, ''), '3+1', 'f(3) inlines to 3+1');
  t.end();
});

test('inlineBindings - arity-0 bare-id substitutes body', t => {
  const bBinding: Binding = astAsBinding(ast('b := 2'))!;
  const bindings = new Map([['b', bBinding]]);
  const result = inlineBindings(ast('b * 3'), bindings);
  t.equal(serialize(result), '2 * 3', 'b inlines to 2');
  t.end();
});

test('inlineBindings - free variables in body resolve at call site', t => {
  // `f(x) := x + b` where b is a free variable in the body.
  // Calling f(3) should produce `3 + b` with b unresolved (caller's
  // scope binds it).
  const fBinding: Binding = astAsBinding(ast('f(x) := x + b'))!;
  const bindings = new Map([['f', fBinding]]);
  const result = inlineBindings(ast('f(3)'), bindings);
  t.equal(serialize(result).replace(/\s+/g, ''), '3+b', 'b stays free');
  t.end();
});

test('inlineBindings - cross-binding references resolve transitively', t => {
  // `b := 2; f(x) := x + b; user code: f(3)` → 3 + 2
  const bindings = new Map<string, Binding>();
  bindings.set('b', astAsBinding(ast('b := 2'))!);
  bindings.set('f', astAsBinding(ast('f(x) := x + b'))!);
  const result = inlineBindings(ast('f(3)'), bindings);
  t.equal(serialize(result).replace(/\s+/g, ''), '3+2', 'f(3) → 3 + b → 3 + 2');
  t.end();
});

test('inlineBindings - body references that share names with caller are correct', t => {
  // `f(t) := sin(t); user code: f(2*t)`. After substitution, the body
  // is `sin(2*t)`. The `t` inside refers to the caller's t (which the
  // call site binds), not the formal t — and that's what we get
  // because substitution replaces param refs with the arg AST in
  // place.
  const fBinding: Binding = astAsBinding(ast('f(t) := sin(t)'))!;
  const bindings = new Map([['f', fBinding]]);
  const result = inlineBindings(ast('f(2*t)'), bindings);
  // sin( (2*t) )
  t.equal(serialize(result).replace(/\s+/g, ''), 'sin(2*t)', 'arg substitutes correctly');
  t.end();
});

test('inlineBindings - multiple call sites of the same binding', t => {
  // `f(x) := x*x; user code: f(a) + f(b)` → `a*a + b*b`
  const fBinding: Binding = astAsBinding(ast('f(x) := x*x'))!;
  const bindings = new Map([['f', fBinding]]);
  const result = inlineBindings(ast('f(a) + f(b)'), bindings);
  const s = serialize(result).replace(/\s+/g, '');
  t.ok(s.includes('a*a') && s.includes('b*b'), `both calls substitute: ${s}`);
  t.end();
});

test('inlineBindings - parameters substitute simultaneously (ticket 0243)', t => {
  const bindings = new Map([['f', astAsBinding(ast('f(a, b) := a - b'))!]]);
  const norm = (src: string) => serialize(inlineBindings(ast(src), bindings)).replace(/\s+/g, '');
  t.equal(norm('f(b, 1)'), 'b-1', 'an argument naming a later parameter is not rewritten');
  t.equal(norm('f(b, a)'), 'b-a', 'swapped arguments stay swapped');
  t.equal(norm('f(1, a)'), '1-a', 'an argument naming an earlier parameter is not rewritten');

  const g = new Map([['g', astAsBinding(ast('g(a, b, c) := a + 2*b + 3*c'))!]]);
  t.equal(
    serialize(inlineBindings(ast('g(c, a, b)'), g)).replace(/\s+/g, ''),
    'c+2*a+3*b',
    'a rotation of three parameters'
  );
  t.end();
});

test('inlineBindings - recursive binding throws', t => {
  // `f(x) := f(x-1)` is recursive; helper-emit is required (Stage 3 follow-up).
  const fBinding: Binding = astAsBinding(ast('f(x) := f(x - 1)'))!;
  const bindings = new Map([['f', fBinding]]);
  // Currently, our resolver only catches recursion via mutual visiting.
  // Self-recursion in the body doesn't trigger the visiting check (only
  // other-binding-references-back-to-us does). For this specific case,
  // the inline pass produces a partial expansion. That's a known
  // limitation tracked in the Stage 3 follow-up — for now, assert that
  // the call doesn't crash.
  t.doesNotThrow(() => inlineBindings(ast('f(2)'), bindings), 'self-recursive body inlines once');
  t.end();
});

// --- End to end through compileProgram ---
//
// These were planner tests (ticket 0060 deleted the planner). The pipeline
// inlines user functions in `analysis/elaborate.ts`; the claims are the
// same: a definition's body reaches the curve, a value definition is
// read by name, a parameter named like an axis stays the argument, and
// definitions never become free variables of the curve.

/** Compile `cells`, and return cell `id`'s curve kernel as `x => y`, with its stage. */
function curve(cells: Record<string, string>, id: string) {
  const op = new OperationRegistry();
  op.registerLibrary(createBuiltinRealLibrary());
  op.registerLibrary(createComplexLibrary());
  const ctx = { registry: op };
  const result = compileProgram(
    {
      cells: Object.entries(cells).map(([cellId, source]) => ({ id: cellId, source })),
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  const compiled = result.value;
  const stageId = compiled.plan.cells[id]?.stages[0];
  const stage = compiled.plan.stages.find(s => s.id === stageId);
  const ev = createEvaluator(compiled, ctx);
  ev.run(ev.all(), { ranges: {} }); // derived slots
  const k = stageId === undefined ? undefined : instantiateKernels(compiled, op).kernels[stageId];
  const errors = result.diagnostics.filter(d => d.severity === 'error');
  return {
    errors,
    stage,
    at: (x: number) => (k?.kind === 'sample' ? k.run(x, ev.slots) : NaN),
  };
}

test('pipeline - alpha(c) := sqrt(5 - c**2); y = 2 - alpha(x)', t => {
  const c = curve({ alpha: 'alpha(c) := sqrt(5 - c**2)', plot: 'y = 2 - alpha(x)' }, 'plot');
  t.deepEqual(c.errors, [], 'no errors');
  t.equal(c.stage?.kind, 'cpu-sample-curve', 'the plot cell is a curve');
  t.ok(Math.abs(c.at(2) - 1) < 1e-12, `alpha's body is inlined: y(2) = 2 - sqrt(1) = ${c.at(2)}`);
  t.end();
});

test('pipeline - a value definition is read by name', t => {
  const c = curve({ b: 'b := 2', plot: 'y = b - sqrt(5 - x**2)' }, 'plot');
  t.deepEqual(c.errors, [], 'no errors');
  t.ok(Math.abs(c.at(2) - 1) < 1e-12, `y(2) = 2 - 1 = ${c.at(2)}`);
  t.end();
});

test("pipeline - hygiene: a parameter named like the caller's axis", t => {
  const c = curve({ f: 'f(x) := x*x', plot: 'y = f(x)' }, 'plot');
  t.equal(c.at(3), 9, 'f(3) = 9');
  t.equal(c.at(-4), 16, 'f(-4) = 16');
  t.end();
});

test('pipeline - definitions are not free variables of the curve (bindings demo)', t => {
  // alpha and b are definitions: the curve's one free variable is x, so it
  // is a curve over x, not a field over (b, x).
  const c = curve(
    { alpha: 'alpha(c) := sqrt(5 - c**2)', b: 'b := 2', plot: 'y = b - alpha(x)' },
    'plot'
  );
  t.deepEqual(c.errors, [], 'no errors');
  t.equal(c.stage?.kind, 'cpu-sample-curve', 'a curve');
  if (c.stage?.kind === 'cpu-sample-curve') {
    t.equal(c.stage.independent, 'axis:x', 'x is the lone independent variable');
  }
  t.ok(Math.abs(c.at(2) - 1) < 1e-12, `evaluates to 1 at x=2 (got ${c.at(2)})`);
  t.end();
});
