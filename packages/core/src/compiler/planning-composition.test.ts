/**
 * Ticket 0961: planning a composed definition (`N8(w) := N4(N4(w))`, …,
 * with `N(w)` reading `w` three times) takes time linear in the depth.
 * Inlining shares an argument, so the IR is a DAG of linear size; the CAS
 * pass lowered it to a tree, folded it, raised it back, and the plan
 * printed every node's text, each walking every path: `newton-fractal`'s
 * field took 3–5 s and one node's text was 112 kB, for 1.7 kB of WGSL.
 *
 * The bounds are structural where they can be (node counts, text length),
 * and the times are generous for a slow CI machine: before the fix depth 8
 * took 4 s on a shared machine, and depth 16 would take hours.
 */

import test from 'tape';
import type { CellInput } from '../analysis/input.js';
import { NODE_TEXT_LIMIT } from '../analysis/node-text.js';
import { createCASContext } from '../cas/context.js';
import { simplify } from '../cas/simplify.js';
import { composeRegistry } from '../registry/compose-registry.js';
import type { AST } from '../parser/ast.js';
import {
  IdentifierNode,
  PowerNode,
  ProductNode,
  SumNode,
  createNumericNode,
} from '../parser/ast.js';
import { compileProgram } from './program.js';
import type { CompiledPlan } from './stage-codegen.js';

const ctx = { registry: composeRegistry([]) };
const NEWTON = 'w - a * (w^3 - 1) / (3 * w^2)';

/** `a` a slider, `g1(w) := body`, `gN(w) := gN/2(gN/2(w))` up to `depth`, then `drawn(gN)`. */
function cells(depth: number, drawn: (g: string) => string): CellInput[] {
  const out: CellInput[] = [
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'C', source: 'C(w) := w * exp(-3 * abs(w^3 - 1))' },
    { id: 'g1', source: `g1(w) := ${NEWTON}` },
  ];
  for (let k = 2; k <= depth; k *= 2) {
    out.push({ id: `g${k}`, source: `g${k}(w) := g${k / 2}(g${k / 2}(w))` });
  }
  out.push({ id: 'f', source: drawn(`g${depth}`) });
  return out;
}

function timed(input: CellInput[]): { compiled: CompiledPlan; ms: number } {
  const start = performance.now();
  const r = compileProgram({ cells: input, axes: ['x', 'y'], complex: 'z' }, ctx);
  const ms = performance.now() - start;
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(d => d.message).join('; '));
  return { compiled: r.value, ms };
}

const nodeCount = (c: CompiledPlan) => Object.keys(c.plan.nodes).length;
const longestText = (c: CompiledPlan) =>
  Math.max(...Object.values(c.plan.nodes).map(n => n.text.length));

test('0961: a composition reading its argument 3 times plans in linear time', t => {
  const depths = [1, 2, 4, 8, 16];
  const counts: number[] = [];
  const times: number[] = [];
  for (const depth of depths) {
    const { compiled, ms } = timed(cells(depth, g => `C(${g}(z))`));
    counts.push(nodeCount(compiled));
    times.push(ms);
    t.ok(
      longestText(compiled) <= NODE_TEXT_LIMIT + 1,
      `depth ${depth}: every node's text is at most ${NODE_TEXT_LIMIT} characters and a …`
    );
  }
  // Exponential growth triples the inlined tree per level: 3^8 from 8 to 16.
  const perLevel = (i: number) => (counts[i] - counts[i - 1]) / (depths[i] - depths[i - 1]);
  t.ok(
    perLevel(4) <= 2 * perLevel(3) + 4,
    `the plan's nodes grow linearly (${counts.join(', ')} at depths ${depths.join(', ')})`
  );
  t.ok(times[3] < 1500, `depth 8 plans in ${times[3].toFixed(0)} ms (4 s before)`);
  t.ok(times[4] < 3000, `depth 16 plans in ${times[4].toFixed(0)} ms`);
  t.end();
});

test("0961: newton-fractal's field, C(N8(z)), plans well under a second", t => {
  const input: CellInput[] = [
    { id: 'a', source: 'a := 1' },
    { id: 'N', source: `N(w) := ${NEWTON}` },
    { id: 'N2', source: 'N2(w) := N(N(w))' },
    { id: 'N4', source: 'N4(w) := N2(N2(w))' },
    { id: 'N8', source: 'N8(w) := N4(N4(w))' },
    { id: 'C', source: 'C(w) := w * exp(-3 * abs(w^3 - 1))' },
    { id: 'f', source: 'C(N8(z))' },
  ];
  const { compiled, ms } = timed(input);
  t.ok(ms < 1500, `plans in ${ms.toFixed(0)} ms (about 8 s before)`);
  t.ok(nodeCount(compiled) < 500, `${nodeCount(compiled)} plan nodes (35 006 before)`);
  t.ok(longestText(compiled) <= NODE_TEXT_LIMIT + 1, 'no node text is 225 kB');
  const text = Object.values(compiled.plan.nodes).find(n => n.text.endsWith('…'))?.text;
  t.ok(
    text?.startsWith('(z - (-1 + z ** 3) / (3 * z ** 2)'),
    `the field's text begins with the first step and ends in … (${text?.slice(0, 40)}…)`
  );
  t.end();
});

test('0961: the CAS folds a shared subtree once', t => {
  // `e_k = e_{k-1} * e_{k-1} + e_{k-1} + 0 * x`: a DAG of 4·40 nodes whose
  // tree has about 3^40 paths. Folded as a tree it would never finish.
  const x = new IdentifierNode('x');
  let e: AST = x;
  for (let k = 0; k < 40; k++) {
    e = new SumNode([new ProductNode([e, e]), e, new ProductNode([createNumericNode(0), x])]);
  }
  const start = performance.now();
  const out = simplify(e, createCASContext(ctx.registry));
  const ms = performance.now() - start;
  t.ok(ms < 3000, `simplified in ${ms.toFixed(0)} ms`);
  t.notEqual(out.hash, e.hash, 'the `0 * x` terms fold away');
  // Each level becomes `e^2 + e` and keeps its sharing.
  const top = out as SumNode;
  t.equal(top.type, 'Sum', 'a sum');
  const square = top.terms.find(term => term.type === 'Power') as PowerNode | undefined;
  t.ok(square && square.terms[0] === top.terms.find(term => term.type !== 'Power'), 'shared');
  t.end();
});
