/**
 * Ticket 0062 (vision goal 2, docs/compiler.md §8): the CAS is an
 * optimization, never required for correctness. Every guide figure and
 * fixture is compiled and evaluated headless with `options.simplify` on
 * and off (the gallery's large programs are left to the docs' smoke run,
 * D23 A4 T6, ticket 2450: a handful of them cost seconds each):
 *
 * - both compile with the same error diagnostics (none, unless the example
 *   has `expectError: true`) and the same stages per cell;
 * - every generated kernel instantiates both ways;
 * - every curve the evaluator samples (generated JS, a uniform grid) has
 *   the same samples within tolerance;
 * - every drawn expression (curve, contour `left − right`, GPU field)
 *   evaluates to the same value within tolerance at a grid of points,
 *   through an interpreter over each side's folded IR, so GPU fields are
 *   compared too.
 *
 * Where the CAS changes a value it is reported by name: that is a
 * correctness dependency on simplification, which ticket 0062 says to fix
 * or file.
 */

import test from 'tape';
import {
  OperationRegistry,
  codegenPlan,
  createBuiltinRealLibrary,
  createComplexLibrary,
  type CompiledPlan,
} from '@versiera/core';
import {
  HOST_NAMES,
  analyzeAndPlan,
  callArguments,
  children,
  listMisplaced,
  pickCount,
  pickList,
  type CellInput,
  type DrawnProgram,
  type Node,
  type NodeId,
  type Plan,
  type ProgramInput,
  type SymbolId,
  viewAxisOf,
} from '@versiera/core/analysis';
import { createEvaluator } from '@versiera/core/evaluator';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { parsePlotSpec } from '@versiera/plot';
import {
  isShaderCell,
  isTextCell,
  identifyCells,
  DEFAULT_STYLE,
  programTheme,
} from '@versiera/plot/internals';
import { corpusFiles } from './corpus-files.js';

const RANGE: [number, number] = [-3.7, 4.1];
const SAMPLES = 200;
/** Grid points per axis for the interpreter comparison (off the integers, to miss most poles). */
const GRID = 11;
const HOST: Record<string, number> = { width: 800, height: 600, pixelRatio: 2, time: 1.25 };

/** One registry for every case: nothing registers into it after setup. */
const CONTEXT = (() => {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  registry.registerLibrary(createExtendedLibrary());
  return { registry };
})();

type Complex = { re: number; im: number };
type Value = number | Complex | boolean;

const closeNumber = (a: number, b: number) =>
  (Number.isNaN(a) && Number.isNaN(b)) ||
  a === b ||
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

const asComplex = (v: Value): Complex =>
  typeof v === 'number' ? { re: v, im: 0 } : typeof v === 'boolean' ? { re: Number(v), im: 0 } : v;

const closeValue = (a: Value, b: Value) => {
  const x = asComplex(a);
  const y = asComplex(b);
  // An undefined complex value may be NaN in one part only: compare finiteness first.
  const finite = (z: Complex) => Number.isFinite(z.re) && Number.isFinite(z.im);
  if (!finite(x) || !finite(y)) return finite(x) === finite(y);
  return closeNumber(x.re, y.re) && closeNumber(x.im, y.im);
};

const show = (v: Value) => (typeof v === 'object' ? `${v.re} + ${v.im}i` : String(v));

/**
 * Evaluate a node of a folded program at a point (axis symbol → value).
 * A node whose `type` phase chose a complex signature (D30's ℂ-correct
 * meaning, `ann.match`) computes over ℂ with its real arguments promoted,
 * so `sqrt(x)^2` as written is `x` for x < 0 too, as the CAS's rewrite
 * says (ticket 0220).
 */
function interpreter(program: DrawnProgram, registry: OperationRegistry) {
  const { symbols } = program;
  const typeOf = (v: Value) =>
    typeof v === 'number' ? 'real' : typeof v === 'boolean' ? 'boolean' : 'complex';
  const call = (name: string, args: readonly Value[]): Value => {
    const op = registry.findOperation(name, args.map(typeOf) as never);
    if (!op) return NaN;
    const r: unknown = op.evaluate(...args);
    if (typeof r === 'number' || typeof r === 'boolean') return r;
    if (r && typeof r === 'object' && typeof (r as Complex).re === 'number') {
      return { re: (r as Complex).re, im: (r as Complex).im };
    }
    return NaN;
  };
  const overC = (node: Node<unknown>) =>
    (
      node.ann as { match?: { signature: { argTypes: readonly string[] } } }
    ).match?.signature.argTypes.every(t => t === 'complex') ?? false;
  // The program is a graph: `N(N(N(u)))` with `N` using its argument
  // twice shares each inner call. One memo per point keeps the walk linear
  // in the graph instead of exponential in its depth (ticket 2319).
  const memo = new WeakMap<ReadonlyMap<SymbolId, number>, Map<Node<unknown>, Value>>();
  const evaluate = (node: Node<unknown>, at: ReadonlyMap<SymbolId, number>): Value => {
    let seen = memo.get(at);
    if (!seen) memo.set(at, (seen = new Map()));
    const hit = seen.get(node);
    if (hit !== undefined) return hit;
    const value = evaluateNode(node, at);
    seen.set(node, value);
    return value;
  };
  const evaluateNode = (node: Node<unknown>, at: ReadonlyMap<SymbolId, number>): Value => {
    const kids = () => {
      // A call's list is its last arguments (ticket 2736).
      const operands = node.op === 'call' ? callArguments(node.args) : children(node);
      const vs = operands.map(c => evaluate(c, at));
      return overC(node) ? vs.map(v => (typeof v === 'number' ? { re: v, im: 0 } : v)) : vs;
    };
    switch (node.op) {
      case 'literal':
        return node.value;
      case 'ref': {
        const s = symbols.get(node.symbol);
        if (s.kind === 'axis' || s.kind === 'bound') return at.get(s.id) ?? NaN;
        if (s.kind === 'host') return HOST[s.name] ?? NaN;
        if (s.kind === 'library-constant') return s.value;
        const body = program.definitions.get(node.symbol);
        return body ? evaluate(body, at) : NaN;
      }
      case 'call':
        return call(symbols.get(node.fn).name, kids());
      case 'sum':
      case 'product': {
        const vs = kids();
        const name = node.op === 'sum' ? 'add' : 'multiply';
        return vs.slice(1).reduce<Value>((acc, v) => call(name, [acc, v]), vs[0]);
      }
      case 'power': {
        const vs = kids();
        let acc = vs[vs.length - 1];
        for (let k = vs.length - 2; k >= 0; k--) acc = call('pow', [vs[k], acc]);
        return acc;
      }
      case 'not':
        return !evaluate(node.arg, at);
      case 'and':
        return kids().every(Boolean);
      case 'or':
        return kids().some(Boolean);
      case 'compare': {
        const l = evaluate(node.left, at);
        const r = evaluate(node.right, at);
        if (typeof l !== 'number' || typeof r !== 'number') return NaN;
        switch (node.cmp) {
          case '<':
            return l < r;
          case '<=':
            return l <= r;
          case '>':
            return l > r;
          case '>=':
            return l >= r;
          case '==':
            return l === r;
          case '!=':
            return l !== r;
          default:
            return NaN;
        }
      }
      case 'reduce': {
        // D53 §2, §6 (tickets 1010, 1369): the index over a + i*h up to b.
        const [a, b, h = 1] = node.bounds.map(n => evaluate(n, at));
        if (typeof a !== 'number' || typeof b !== 'number' || typeof h !== 'number') return NaN;
        const q = (b - a) / h;
        const count = q < 0 ? 0 : Math.floor(q + 1e-9 * Math.max(1, q)) + 1;
        // `min` and `max` (ticket 1372): the first term, then the rest; NaN of none.
        const extreme = node.reducer === 'min' || node.reducer === 'max';
        const name = extreme ? node.reducer : node.reducer === 'sum' ? 'add' : 'multiply';
        let acc: Value = extreme ? NaN : node.reducer === 'sum' ? 0 : 1;
        for (let i = 0; i < count; i++) {
          // A new point per term, so the memo never returns another term's value.
          const inner = new Map(at);
          inner.set(node.symbol, a + i * h);
          const v = evaluate(node.body, inner);
          acc = extreme && i === 0 ? v : call(name, [acc, v]);
        }
        return acc;
      }
      case 'pick': {
        // Ticket 1372: member `i`, or NaN off 0..n-1.
        const i = evaluate(node.terms[0], at);
        const n = pickCount(node);
        if (typeof i !== 'number' || !Number.isInteger(i) || i < 0 || i >= n) return NaN;
        const list = pickList(node);
        return evaluate(list ? list.members[i] : node.terms[i + 1], at);
      }
      case 'list':
        // Read by its pick or its call only: never a value.
        return listMisplaced(node, 'was evaluated as a number');
      case 'flow':
        // Ticket 1347: integrated by the evaluator; this check skips it.
        return NaN;
      case 'iterate':
        // Ticket 2160: a loop the evaluator runs; this check skips it.
        return NaN;
    }
  };
  return (id: NodeId, at: ReadonlyMap<SymbolId, number>) => evaluate(program.node(id), at);
}

/** Each drawn stage's expression and the axes it reads. */
function drawnExpressions(plan: Plan): Map<string, { expr: NodeId; axes: readonly SymbolId[] }> {
  const out = new Map<string, { expr: NodeId; axes: readonly SymbolId[] }>();
  for (const s of plan.stages) {
    if (s.kind === 'cpu-sample-curve') out.set(s.cellId, { expr: s.expr, axes: [s.independent] });
    else if (s.kind === 'cpu-contour') out.set(s.cellId, { expr: s.expr, axes: s.axes });
    else if (s.kind === 'gpu-field') out.set(s.cellId, { expr: s.expr, axes: [] });
  }
  return out;
}

const files = corpusFiles().filter(f => f.home !== 'examples');

let pointsCompared = 0;
let curvesCompared = 0;
let rewritten = 0;

for (const { slug, load } of files) {
  test(`CAS optional: ${slug}`, t => {
    const example = load();
    const spec = parsePlotSpec(example.definition);
    const cells: CellInput[] = identifyCells(spec.cells ?? []).flatMap(c =>
      isTextCell(c) || isShaderCell(c)
        ? []
        : [
            c.slider
              ? {
                  id: c.id,
                  source: c.value,
                  slider: { min: c.slider.min ?? 0, max: c.slider.max ?? 1 },
                }
              : {
                  id: c.id,
                  source: c.value,
                  // A cell's own screen variables (D33 §2, ticket 0388).
                  ...(Array.isArray(c.display?.axes)
                    ? { axes: c.display.axes as readonly string[] }
                    : {}),
                },
          ]
    );
    const text = new Map(cells.map(c => [c.id, c.source]));
    const base: ProgramInput = {
      cells,
      axes: spec.view?.axes ?? ['x', 'y'],
      complex: spec.view?.complex === undefined ? 'z' : spec.view.complex,
      host: HOST_NAMES,
      ...programTheme(DEFAULT_STYLE.light),
    };
    const ctx = CONTEXT;
    const side = (simplify: boolean) => {
      const input = { ...base, options: { simplify } };
      // One analysis per side: `compileProgram` is these two calls.
      const r = analyzeAndPlan(input, ctx);
      const compiled: CompiledPlan = codegenPlan(r.value.plan, r.value.program, ctx).value;
      const errors = r.diagnostics
        .filter(d => d.severity === 'error')
        .map(d => `${d.cellId}: ${d.message}`)
        .sort();
      return { compiled, program: r.value.program, plan: r.value.plan, errors };
    };
    const on = side(true);
    const off = side(false);

    t.deepEqual(on.errors, off.errors, 'the same errors with the CAS on and off');
    if (example.meta.expectError !== true)
      t.deepEqual(off.errors, [], 'no errors with the CAS off');

    const kinds = (p: Plan) =>
      Object.fromEntries(
        Object.entries(p.cells).map(([id, c]) => [
          id,
          c.stages.map(s => p.stages.find(x => x.id === s)?.kind),
        ])
      );
    t.deepEqual(kinds(on.plan), kinds(off.plan), 'the same stages per cell');

    // The evaluator, on generated code, both ways.
    const evOn = createEvaluator(on.compiled, ctx);
    const evOff = createEvaluator(off.compiled, ctx);
    t.deepEqual(evOn.diagnostics, [], 'every kernel instantiates with the CAS on');
    t.deepEqual(evOff.diagnostics, [], 'every kernel instantiates with the CAS off');
    const curveStages = on.plan.stages.flatMap(s => (s.kind === 'cpu-sample-curve' ? [s] : []));
    for (const stage of curveStages) {
      const other = off.plan.stages.find(
        s => s.kind === 'cpu-sample-curve' && s.cellId === stage.cellId
      );
      if (!other) continue;
      // Ranges are per screen direction (D33 §2): keyed by the view axis.
      const view = {
        ranges: { [viewAxisOf(stage, on.plan, stage.independent)]: RANGE },
        samples: SAMPLES,
      };
      const a = evOn.run(evOn.all(), view).curves[stage.id];
      const b = evOff.run(evOff.all(), view).curves[other.id];
      const label = `\`${text.get(stage.cellId)}\``;
      if (a.xs.length !== b.xs.length) {
        t.fail(`${label}: ${a.xs.length} samples with the CAS on, ${b.xs.length} off`);
        continue;
      }
      const bad = [...a.ys].findIndex(
        (y, i) => !closeNumber(a.xs[i], b.xs[i]) || !closeNumber(y, b.ys[i])
      );
      t.equal(
        bad,
        -1,
        bad < 0
          ? `${label}: the same curve samples`
          : `${label}: at x=${a.xs[bad]}, ${a.ys[bad]} with the CAS on, ${b.ys[bad]} off`
      );
      curvesCompared++;
    }

    // Every drawn expression at a grid of points, through the IR.
    const evalOn = interpreter(on.program, ctx.registry);
    const evalOff = interpreter(off.program, ctx.registry);
    const exprOn = drawnExpressions(on.plan);
    const exprOff = drawnExpressions(off.plan);
    const axisIds = base.axes.map(a => `axis:${a}` as SymbolId);
    const step = (RANGE[1] - RANGE[0]) / (GRID - 1);
    for (const [cellId, { expr }] of exprOn) {
      const other = exprOff.get(cellId);
      if (!other) continue;
      if (on.program.node(expr).hash !== off.program.node(other.expr).hash) rewritten++;
      const label = `\`${text.get(cellId)}\``;
      let mismatch: string | undefined;
      for (let i = 0; i < GRID && !mismatch; i++) {
        for (let j = 0; j < GRID && !mismatch; j++) {
          const at = new Map<SymbolId, number>([
            [axisIds[0], RANGE[0] + i * step],
            [axisIds[1], RANGE[0] + j * step],
          ]);
          const a = evalOn(expr, at);
          const b = evalOff(other.expr, at);
          pointsCompared++;
          if (!closeValue(a, b)) {
            mismatch = `${label}: at (${[...at.values()].join(', ')}), ${show(a)} with the CAS on, ${show(b)} off`;
          }
        }
      }
      if (mismatch) t.fail(mismatch);
    }
    t.end();
  });
}

test('CAS optional: the corpus compares values both ways', t => {
  t.ok(curvesCompared > 10, `${curvesCompared} curves sampled both ways`);
  t.ok(pointsCompared > 1000, `${pointsCompared} points compared`);
  t.comment(`${rewritten} drawn expressions differ with the CAS on`);
  t.end();
});
