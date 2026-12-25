/**
 * Ticket 0052: the capability phase (docs/compiler.md §2.7).
 */

import test from 'tape';
import {
  OperationRegistry,
  type MultiTargetLibrary,
  type TargetImplementations,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import { parseProgram } from './parse.js';
import { resolve } from './resolve.js';
import { order } from './order.js';
import { elaborate } from './elaborate.js';
import { inferTypes } from './type.js';
import { inferRates } from './rate.js';
import {
  inferCapability,
  selfTargets,
  targetsOf,
  type Capable,
  type Capability,
} from './capability.js';
import type { Node } from './ir.js';
import { symbolId } from './symbols.js';

const js: TargetImplementations = { 'js-runtime': { evaluate: (x: unknown) => x as number } };
const wgsl: TargetImplementations = { wgsl: { codegen: (x: string) => ({ code: `g(${x})` }) } };

/**
 * Special functions as the extended library provides them: `gamma` and `besselj0` with
 * JavaScript only (evaluation is not exercised here), and `gpuonly`, a
 * function with WGSL only, which nothing can compute on the CPU.
 */
function specialLibrary(): MultiTargetLibrary {
  const op = (name: string, targets: TargetImplementations) => ({
    name,
    signatures: [{ argTypes: ['real'], returnType: 'real', targets }],
  });
  return {
    name: 'special',
    priority: 100,
    operations: [op('gamma', js), op('besselj0', js), op('gpuonly', wgsl)],
  };
}

function compile(cells: Record<string, string> | CellInput[]) {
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
  };
  const parsed = parseProgram(input);
  const resolved = resolve(parsed.value, input, ctx);
  const ordered = order(resolved.value);
  const elaborated = elaborate(ordered.value);
  const typed = inferTypes(elaborated.value, ctx);
  const rated = inferRates(typed.value);
  const capable = inferCapability(rated.value);
  const earlier: Diagnostic[] = [
    ...parsed.diagnostics,
    ...resolved.diagnostics,
    ...ordered.diagnostics,
    ...elaborated.diagnostics,
    ...typed.diagnostics,
    ...rated.diagnostics,
  ];
  return { program: capable.value, diagnostics: capable.diagnostics, earlier, rated: rated.value };
}

type Program = ReturnType<typeof compile>['program'];

function body(program: Program, cellId: string): Node<Capable> {
  const stmt = program.cells.get(cellId);
  if (!stmt || (stmt.form !== 'expression' && stmt.form !== 'definition')) {
    throw new Error(`no body for ${cellId}`);
  }
  return stmt.body;
}

const cap = (n: Node<Capable>): Capability => n.ann.capability;

test('capability: targetsOf maps registry implementations onto js and wgsl', t => {
  t.deepEqual(targetsOf({ 'js-runtime': js['js-runtime'] }), ['js']);
  t.deepEqual(targetsOf({ 'js-eval': { codegen: (x: string) => x } }), ['js']);
  t.deepEqual(targetsOf({ ...js, ...wgsl }), ['js', 'wgsl']);
  t.deepEqual(targetsOf({ latex: { codegen: (x: string) => x } }), []);
  t.end();
});

test('capability: sin(x) runs on js and wgsl; besselj0(x) on js only', t => {
  const { program, diagnostics, earlier } = compile({ s: 'sin(x)', b: 'besselj0(x)' });
  t.deepEqual([...earlier, ...diagnostics], []);
  t.deepEqual(cap(body(program, 's')), { targets: ['js', 'wgsl'], blockedBy: {} });
  const b = body(program, 'b');
  t.deepEqual(cap(b), { targets: ['js'], blockedBy: { wgsl: b.id } }, 'besselj0 blocks itself');
  t.end();
});

test('capability: gamma(3.5) * sin(x) is GPU-capable because the gamma call is constant', t => {
  const { program, diagnostics, earlier } = compile({ f: 'gamma(3.5) * sin(x)' });
  t.deepEqual([...earlier, ...diagnostics], []);
  const f = body(program, 'f');
  if (f.op !== 'product') throw new Error('expected a product');
  const gamma = f.terms[0];
  t.equal(gamma.ann.rate.kind, 'constant');
  t.deepEqual(cap(gamma), { targets: ['js'], blockedBy: { wgsl: gamma.id } });
  t.deepEqual(cap(f), { targets: ['js', 'wgsl'], blockedBy: {} }, 'the product runs on wgsl');
  t.end();
});

test('capability: the worked example of compiler.md §7', t => {
  const { program, diagnostics, earlier } = compile([
    { id: 'm', source: 'm := gamma(3.5)' },
    { id: 'a', source: 'a := 1.3', slider: { min: 0, max: 2 } },
    { id: 'f', source: 'm * besselj0(x) * sin(y + a)' },
  ]);
  t.deepEqual([...earlier, ...diagnostics], []);
  const n1 = body(program, 'm');
  t.deepEqual(cap(n1), { targets: ['js'], blockedBy: { wgsl: n1.id } });
  const f = body(program, 'f');
  if (f.op !== 'product') throw new Error('expected a product');
  const [m, bessel, sin] = f.terms;
  t.deepEqual(cap(m), cap(n1), 'the ref m takes its body capability');
  t.deepEqual(cap(bessel), { targets: ['js'], blockedBy: { wgsl: bessel.id } });
  t.deepEqual(cap(sin), { targets: ['js', 'wgsl'], blockedBy: {} }, 'the slider ref is no barrier');
  t.deepEqual(
    cap(f),
    { targets: ['js'], blockedBy: { wgsl: bessel.id } },
    'the product loses wgsl only through besselj0(x), the deepest sample-rate blocker'
  );
  t.end();
});

test('capability: a sample-rate definition carries its blocker to every use', t => {
  const { program, diagnostics, earlier } = compile({ g: 'g := besselj0(x)', u: 'g * sin(y)' });
  t.deepEqual([...earlier, ...diagnostics], []);
  const g = body(program, 'g');
  const u = body(program, 'u');
  t.deepEqual(cap(u), { targets: ['js'], blockedBy: { wgsl: g.id } }, 'blocked by the call in g');
  t.end();
});

test('capability: constant and uniform nodes intersect all their children', t => {
  const { program, diagnostics, earlier } = compile([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'u', source: 'sin(besselj0(a) + 1)' },
  ]);
  t.deepEqual([...earlier, ...diagnostics], []);
  const u = body(program, 'u');
  t.equal(u.ann.rate.kind, 'uniform');
  if (u.op !== 'call') throw new Error('expected a call');
  const sum = u.args[0];
  if (sum.op !== 'sum') throw new Error('expected a sum');
  const bessel = sum.terms[0];
  t.deepEqual(cap(u), { targets: ['js'], blockedBy: { wgsl: bessel.id } });
  t.end();
});

test('capability: a node no target can run is a diagnostic naming the blocker', t => {
  const { program, diagnostics, earlier } = compile({
    f: 'gpuonly(3) * besselj0(x)',
    d: 'd := 2 * gpuonly(1)',
    e: 'd * sin(x)',
    g: 'w := sin(x) + 1',
    h: 'w * 2',
  });
  t.deepEqual(earlier, []);
  t.notOk(program.cells.has('f'), 'the cell is excluded');
  t.notOk(program.cells.has('e'));
  t.deepEqual(
    diagnostics.map(d => [d.cellId, d.severity, d.phase, d.limit]),
    [
      ['e', 'error', 'plan', 'function-target'],
      ['f', 'error', 'plan', 'function-target'],
    ],
    'a constant the CPU cannot compute blocks every target of its sample-rate parent'
  );
  t.ok(program.cells.has('d'), 'd itself runs on wgsl, so it is not diagnosed here');
  t.deepEqual(cap(body(program, 'd')).targets, ['wgsl']);
  t.ok(program.cells.has('g') && program.cells.has('h'), 'unrelated cells are unaffected');
  t.end();
});

test('capability: dependents of an excluded cell are excluded with a warning', t => {
  const { program, diagnostics } = compile({
    k: 'k := gpuonly(x) * besselj0(x)',
    u: 'k + 1',
    v: 'sin(x)',
  });
  t.deepEqual(
    diagnostics.map(d => [d.cellId, d.severity, d.limit ?? d.code]),
    [
      ['k', 'error', 'function-target'],
      ['u', 'warning', 'depends-on-error'],
    ]
  );
  const said = diagnostics[0]?.message ?? '';
  t.ok(said.includes('`gpuonly`') && said.includes('`besselj0`'), 'both functions are named');
  t.notOk(program.cells.has('k'));
  t.notOk(program.cells.has('u'));
  t.notOk(program.definitions.has(symbolId('def:k')), "k's definition is dropped");
  t.ok(program.cells.has('v'));
  t.end();
});

test('capability: the phase is pure and keeps earlier annotations', t => {
  const { program, rated } = compile({ f: 'gamma(2) * sin(x)' });
  const before = JSON.stringify([...rated.cells]);
  inferCapability(rated);
  t.equal(JSON.stringify([...rated.cells]), before);
  const f = body(program, 'f');
  t.equal(f.ann.type, 'real');
  t.equal(f.ann.rate.kind, 'sample');
  t.ok(f.ann.match);
  t.equal(program.node(f.id), f, 'node() finds capable nodes');
  t.end();
});

test('capability: real arithmetic offers its registry signature targets (ticket 0235)', t => {
  const { program, diagnostics, earlier } = compile({ s: 'x * y + x / y - x ^ 2' });
  t.deepEqual([...earlier, ...diagnostics], []);
  const s = body(program, 's');
  if (s.op !== 'sum') throw new Error('expected a sum');
  const arithmetic = [s, ...s.terms].filter(n => n.op === 'sum' || n.op === 'product');
  t.ok(arithmetic.length >= 2, 'a sum and products');
  for (const n of arithmetic) {
    const match = n.ann.match;
    t.ok(match, `${n.op} has a registry signature`);
    t.deepEqual(
      match?.signature.argTypes.every(a => a === 'real'),
      true,
      'a real signature'
    );
    t.deepEqual(selfTargets(n), ['js', 'wgsl'], `${n.op} reads js and wgsl from it`);
  }
  t.end();
});
