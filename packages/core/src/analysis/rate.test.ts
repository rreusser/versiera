/**
 * Ticket 0051: the rate phase (docs/compiler.md §2.6).
 */

import test from 'tape';
import {
  OperationRegistry,
  type MultiTargetLibrary,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import { parseProgram } from './parse.js';
import { resolve } from './resolve.js';
import { order } from './order.js';
import { elaborate } from './elaborate.js';
import { inferTypes } from './type.js';
import { inferRates, rateAtLeast, type Rate, type Rated } from './rate.js';
import { children, type Node } from './ir.js';
import { symbolId } from './symbols.js';

/** JS-only special functions, as the extended library provides them (evaluation is not exercised here). */
function specialLibrary(): MultiTargetLibrary {
  const jsOnly = (name: string) => ({
    name,
    signatures: [
      {
        argTypes: ['real'],
        returnType: 'real',
        targets: { 'js-runtime': { evaluate: (x: unknown) => x as number } },
      },
    ],
  });
  return { name: 'special', priority: 100, operations: [jsOnly('gamma'), jsOnly('besselj0')] };
}

function compile(cells: Record<string, string> | CellInput[], rest: Partial<ProgramInput> = {}) {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  registry.registerLibrary(specialLibrary());
  const ctx = { registry };
  const input: ProgramInput = {
    cells: Array.isArray(cells)
      ? cells
      : Object.entries(cells).map(([id, source]) => ({ id, source })),
    axes: ['x', 'y'],
    complex: 'z',
    ...rest,
  };
  const parsed = parseProgram(input);
  const resolved = resolve(parsed.value, input, ctx);
  const ordered = order(resolved.value);
  const elaborated = elaborate(ordered.value);
  const typed = inferTypes(elaborated.value, ctx);
  const rated = inferRates(typed.value);
  const earlier: Diagnostic[] = [
    ...parsed.diagnostics,
    ...resolved.diagnostics,
    ...ordered.diagnostics,
    ...elaborated.diagnostics,
    ...typed.diagnostics,
  ];
  return { program: rated.value, diagnostics: rated.diagnostics, earlier, typed: typed.value };
}

type Compiled = ReturnType<typeof compile>;

function body(program: Compiled['program'], cellId: string): Node<Rated> {
  const stmt = program.cells.get(cellId);
  if (!stmt || (stmt.form !== 'expression' && stmt.form !== 'definition')) {
    throw new Error(`no body for ${cellId}`);
  }
  return stmt.body;
}

function allNodes(roots: readonly Node<Rated>[]): Node<Rated>[] {
  const out = new Map<number, Node<Rated>>();
  const visit = (n: Node<Rated>) => {
    if (out.has(n.id)) return;
    out.set(n.id, n);
    children(n).forEach(visit);
  };
  roots.forEach(visit);
  return [...out.values()];
}

function rootsOf(program: Compiled['program']): Node<Rated>[] {
  const roots: Node<Rated>[] = [...program.definitions.values()];
  for (const stmt of program.cells.values()) {
    if (stmt.form === 'expression' || stmt.form === 'definition') roots.push(stmt.body);
    if (stmt.form === 'relation') roots.push(stmt.left, stmt.right);
  }
  return roots;
}

const ids = (...names: string[]) => names.map(symbolId);
const constant: Rate = { kind: 'constant' };
const uniform = (...reads: string[]): Rate => ({ kind: 'uniform', reads: ids(...reads) });
const sample = (axes: string[], reads: string[] = []): Rate => ({
  kind: 'sample',
  axes: ids(...axes),
  reads: ids(...reads),
});

/** The worked example of compiler.md §7, with `a` declared a slider or not. */
function example(slider: boolean) {
  return compile([
    { id: 'm', source: 'm := gamma(3.5)' },
    { id: 'a', source: 'a := 1.3', ...(slider ? { slider: { min: 0, max: 2 } } : {}) },
    { id: 'f', source: 'm * sin(x + a)' },
  ]);
}

test('rate: m constant, slider a uniform, x + a and the product per-sample over {x}', t => {
  const { program, diagnostics, earlier } = example(true);
  t.deepEqual([...earlier, ...diagnostics], []);
  t.deepEqual(body(program, 'm').ann.rate, constant, 'm := gamma(3.5) is constant');
  t.deepEqual(body(program, 'a').ann.rate, constant, "the slider's literal body is constant");

  const product = body(program, 'f');
  t.equal(product.op, 'product');
  if (product.op !== 'product') return t.end();
  const [m, sin] = product.terms;
  t.equal(m.op, 'ref');
  t.deepEqual(m.ann.rate, constant, 'the ref m is constant');
  t.equal(sin.op, 'call');
  if (sin.op !== 'call') return t.end();
  const sum = sin.args[0];
  t.equal(sum.op, 'sum');
  if (sum.op !== 'sum') return t.end();
  const a = sum.terms.find(n => n.op === 'ref' && n.symbol === 'def:a');
  t.deepEqual(a?.ann.rate, uniform('def:a'), 'the ref a is uniform, reading def:a');
  t.deepEqual(sum.ann.rate, sample(['axis:x'], ['def:a']), 'x + a is per-sample over {x}');
  t.deepEqual(sin.ann.rate, sample(['axis:x'], ['def:a']));
  t.deepEqual(product.ann.rate, sample(['axis:x'], ['def:a']), 'the product is over {x}');
  t.end();
});

test('rate: besselj0(x) * sin(y) keeps each factor over its own axis', t => {
  const { program, diagnostics, earlier } = compile({ f: 'besselj0(x) * sin(y)' });
  t.deepEqual([...earlier, ...diagnostics], []);
  const product = body(program, 'f');
  if (product.op !== 'product') throw new Error('expected a product');
  t.deepEqual(product.terms[0].ann.rate, sample(['axis:x']), 'besselj0(x) is over {x}');
  t.deepEqual(product.terms[1].ann.rate, sample(['axis:y']), 'sin(y) is over {y}');
  t.deepEqual(product.ann.rate, sample(['axis:x', 'axis:y']), 'the product is over {x, y}');
  t.end();
});

test('rate: a not declared a slider is constant, so x + a folds to x + 1.3', t => {
  const { program, diagnostics, earlier } = example(false);
  t.deepEqual([...earlier, ...diagnostics], []);
  const product = body(program, 'f');
  if (product.op !== 'product') throw new Error('expected a product');
  const sin = product.terms[1];
  if (sin.op !== 'call') throw new Error('expected a call');
  const sum = sin.args[0];
  if (sum.op !== 'sum') throw new Error('expected a sum');
  const a = sum.terms.find(n => n.op === 'ref' && n.symbol === 'def:a');
  t.deepEqual(a?.ann.rate, constant, 'the ref a is constant');
  const aBody = program.definitions.get(symbolId('def:a'));
  t.equal(aBody?.op, 'literal', "a's body is the literal fold replaces the ref with");
  if (aBody?.op === 'literal') t.equal(aBody.value, 1.3);
  t.deepEqual(sum.ann.rate, sample(['axis:x']), 'x + a reads no slider');
  t.deepEqual(product.ann.rate, sample(['axis:x']));
  t.end();
});

test('rate: a definition computed from a slider is uniform', t => {
  const { program, diagnostics, earlier } = compile([
    { id: 'a', source: 'a := 1.3', slider: { min: 0, max: 2 } },
    { id: 'b', source: 'b := 2 * a' },
    { id: 'c', source: 'c := b + @time' },
    { id: 'u', source: 'b * x' },
  ]);
  t.deepEqual([...earlier, ...diagnostics], []);
  t.deepEqual(body(program, 'b').ann.rate, uniform('def:a'), 'b := 2 * a is uniform');
  t.deepEqual(
    body(program, 'c').ann.rate,
    uniform('def:a', 'host:time'),
    'reads accumulate, sorted'
  );
  const u = body(program, 'u');
  if (u.op !== 'product') throw new Error('expected a product');
  t.deepEqual(u.terms[0].ann.rate, uniform('def:a'), 'a ref to b takes its body rate');
  t.deepEqual(u.ann.rate, sample(['axis:x'], ['def:a']));
  t.end();
});

test('rate: leaves', t => {
  const { program, diagnostics, earlier } = compile({
    l: '2.5',
    p: 'pi',
    x: 'x',
    h: '@width',
    z: 'z',
  });
  t.deepEqual([...earlier, ...diagnostics], []);
  t.deepEqual(body(program, 'l').ann.rate, constant, 'a literal is constant');
  t.deepEqual(body(program, 'p').ann.rate, constant, 'a library constant is constant');
  t.deepEqual(body(program, 'x').ann.rate, sample(['axis:x']), 'an axis is per-sample');
  t.deepEqual(body(program, 'h').ann.rate, uniform('host:width'), 'a host value is uniform');
  t.deepEqual(
    body(program, 'z').ann.rate,
    sample(['axis:x', 'axis:y']),
    'the view variable z = x + i*y is over {x, y}'
  );
  t.end();
});

test('rate: an inlined function is rated per call site', t => {
  const { program, diagnostics, earlier } = compile([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'f', source: 'f(t) := t^2' },
    { id: 'u', source: 'f(x)' },
    { id: 'v', source: 'f(a)' },
    { id: 'w', source: 'f(3)' },
  ]);
  t.deepEqual([...earlier, ...diagnostics], []);
  t.deepEqual(body(program, 'u').ann.rate, sample(['axis:x']));
  t.deepEqual(body(program, 'v').ann.rate, uniform('def:a'));
  t.deepEqual(body(program, 'w').ann.rate, constant);
  t.end();
});

test('rate: the phase is pure and keeps types', t => {
  const { program, typed } = example(true);
  const before = JSON.stringify(body(typed as unknown as Compiled['program'], 'f'));
  inferRates(typed);
  t.equal(JSON.stringify(body(typed as unknown as Compiled['program'], 'f')), before);
  const f = body(program, 'f');
  t.equal(f.ann.type, 'real', 'the type annotation is kept');
  t.ok(f.ann.match, 'and the signature');
  t.equal(program.node(f.id), f, 'node() finds rated nodes');
  t.end();
});

// ─── Property: rate is monotone ──────────────────────────────────────

/** A small deterministic PRNG (mulberry32). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let r = Math.imul(s ^ (s >>> 15), 1 | s);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function randomExpr(next: () => number, leaves: readonly string[], depth: number): string {
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)];
  if (depth <= 0 || next() < 0.3) return pick(leaves);
  const sub = () => randomExpr(next, leaves, depth - 1);
  switch (pick(['+', '*', '-', '/', 'call', 'pow'])) {
    case '+':
      return `(${sub()} + ${sub()})`;
    case '*':
      return `(${sub()} * ${sub()})`;
    case '-':
      return `(${sub()} - ${sub()})`;
    case '/':
      return `(${sub()} / ${sub()})`;
    case 'pow':
      return `(${sub()})^${pick(['2', '3'])}`;
    default:
      return `${pick(['sin', 'cos', 'exp', 'besselj0', 'gamma'])}(${sub()})`;
  }
}

test('rate: monotone — no node has a lower rate than any child (property)', t => {
  let checked = 0;
  let failures = 0;
  for (let seed = 1; seed <= 200; seed++) {
    const next = rng(seed);
    const leaves = ['x', 'y', '@time', '@width', 'pi', '1.5', '2', 'a', 'm'];
    const cells: CellInput[] = [
      { id: 'a', source: 'a := 0.5', slider: { min: 0, max: 1 } },
      { id: 'm', source: `m := ${randomExpr(next, ['1', '2', 'pi', 'a'], 2)}` },
      { id: 'b', source: `b := ${randomExpr(next, leaves, 3)}` },
      { id: 'e1', source: randomExpr(next, [...leaves, 'b'], 4) },
      { id: 'e2', source: randomExpr(next, [...leaves, 'b', 'z'], 4) },
    ];
    const { program } = compile(cells);
    for (const n of allNodes(rootsOf(program))) {
      checked++;
      for (const c of children(n)) {
        if (!rateAtLeast(n.ann.rate, c.ann.rate)) {
          failures++;
          t.fail(`seed ${seed}: node ${n.id} (${n.op}) is below its child ${c.id}`);
        }
      }
      if (n.op === 'ref') {
        const s = program.symbols.get(n.symbol);
        const defBody = program.definitions.get(n.symbol);
        if (s.kind === 'definition' && !s.slider && defBody) {
          t.deepEqual(n.ann.rate, defBody.ann.rate, `seed ${seed}: a ref takes its body's rate`);
        }
      }
    }
  }
  t.ok(checked > 1000, `checked ${checked} nodes`);
  t.equal(failures, 0, 'every node is at least each child');
  t.end();
});
