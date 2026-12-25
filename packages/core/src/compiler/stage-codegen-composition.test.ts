/**
 * Ticket 0831: a definition composed with itself (`g2(w) := g(g(w))`,
 * `g4(w) := g2(g2(w))`, …) generates code that grows linearly in the
 * depth. A shader integer power is repeated multiplication (`cmul(b, b)`,
 * `(b * b)`), which wrote its base once per factor, so `g(w) := w^2 + c`
 * doubled the WGSL at every level (3 MB at depth 16); the base is now a
 * `let`. The values are checked against the iteration computed directly.
 */

import test from 'tape';
import type { CellInput } from '../analysis/input.js';
import { slotLayout } from '../analysis/slot-layout.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from './program.js';
import type { CompiledPlan, StageCode } from './stage-codegen.js';
import { parseWgsl } from './wgsl-interpreter.js';
import { kernelBindings } from '../evaluator/kernels.js';

const ctx = { registry: composeRegistry([]) };
const A = -0.8;
const B = 0.156;
const DEPTHS = [1, 2, 4, 8, 16] as const;

/** `a`, `b` sliders, `g1(w) := body`, `gN(w) := gN/2(gN/2(w))` up to `depth`, then `drawn(gN)`. */
function cells(body: string, depth: number, drawn: (g: string) => string): CellInput[] {
  const out: CellInput[] = [
    { id: 'a', source: `a := ${A}`, slider: { min: -1, max: 0.4 } },
    { id: 'b', source: `b := ${B}`, slider: { min: -0.8, max: 0.8 } },
    { id: 'g1', source: `g1(w) := ${body}` },
  ];
  for (let k = 2; k <= depth; k *= 2) {
    out.push({ id: `g${k}`, source: `g${k}(w) := g${k / 2}(g${k / 2}(w))` });
  }
  out.push({ id: 'f', source: drawn(`g${depth}`) });
  return out;
}

function compile(input: CellInput[]): CompiledPlan {
  const r = compileProgram({ cells: input, axes: ['x', 'y'], complex: 'z' }, ctx);
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(d => d.message).join('; '));
  return r.value;
}

function stageOf(compiled: CompiledPlan): StageCode {
  return compiled.code[compiled.plan.cells.f.stages[0]];
}

/**
 * The drawn stage's code, as the ticket measured it (its JSON). A field's
 * value for picking (`probe`, ticket 2313) is a second program, measured
 * on its own (`probeSize`).
 */
const size = (compiled: CompiledPlan) =>
  JSON.stringify({ ...stageOf(compiled), probe: undefined }).length;
const probeSize = (compiled: CompiledPlan) => {
  const code = stageOf(compiled);
  return code.kind === 'wgsl' ? (code.probe?.length ?? 0) : 0;
};

function instantiate(source: string): (...args: unknown[]) => unknown {
  const bindings = kernelBindings(ctx.registry);
  const names = Object.keys(bindings).filter(n => /^[A-Za-z_$][\w$]*$/.test(n));
  return new Function(...names, `return ${source};`)(...names.map(n => bindings[n]));
}

/** Slot values as the evaluator holds them: sliders at their defaults, derived slots computed. */
function slotValues(compiled: CompiledPlan): Float64Array {
  const { plan, code } = compiled;
  const { offsets, length } = slotLayout(plan);
  const u = new Float64Array(length);
  for (const s of plan.slots) {
    if (s.source.kind === 'slider') u[offsets[s.id]] = s.source.default;
  }
  for (const stage of plan.stages) {
    const c = code[stage.id];
    if (stage.kind === 'cpu-uniforms' && c.kind === 'js') instantiate(c.source)(u);
  }
  return u;
}

/** The WGSL uniforms (`U.u_…`) for those slot values. */
function uniforms(compiled: CompiledPlan): Record<string, number | { x: number; y: number }> {
  const u = slotValues(compiled);
  const { offsets } = slotLayout(compiled.plan);
  const out: Record<string, number | { x: number; y: number }> = {};
  for (const s of compiled.plan.slots) {
    const o = offsets[s.id];
    out[s.id] = s.type === 'complex' ? { x: u[o], y: u[o + 1] } : u[o];
  }
  return out;
}

/** `(re, im)` after `depth` steps of `w ↦ w² + a + b·i`. */
function julia(re: number, im: number, depth: number): [number, number] {
  for (let k = 0; k < depth; k++) [re, im] = [re * re - im * im + A, 2 * re * im + B];
  return [re, im];
}

/** Grows at most linearly: each added level costs no more than the levels before it did. */
function linear(t: test.Test, sizes: number[], what: string): void {
  const perLevel = sizes.slice(1).map((s, i) => (s - sizes[i]) / (DEPTHS[i + 1] - DEPTHS[i]));
  const first = Math.max(perLevel[0], 1);
  t.ok(
    perLevel.every(p => p <= 1.5 * first + 16),
    `${what}: the code per level stays flat (${sizes.join(', ')} characters at ${DEPTHS.join(', ')})`
  );
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

// Points in the filled Julia set of -0.8 + 0.156i, whose orbits stay bounded.
const POINTS: [number, number][] = [
  [0, 0],
  [0.1, 0.05],
  [-0.2, 0.1],
  [0.3, -0.15],
];

test('0831: a complex definition composed with itself, WGSL field, linear in depth', t => {
  const sizes: number[] = [];
  const probes: number[] = [];
  for (const depth of DEPTHS) {
    const compiled = compile(cells('w^2 + a + b*i', depth, g => `abs(${g}(z))`));
    const code = stageOf(compiled);
    if (code.kind !== 'wgsl') throw new Error('not a field');
    sizes.push(size(compiled));
    probes.push(probeSize(compiled));
    const module = parseWgsl(code.module);
    const U = uniforms(compiled);
    let bad = 0;
    for (const [x, y] of POINTS) {
      const [re, im] = julia(x, y, depth);
      const v = module.call('versiera_field', [{ x, y }], U) as number;
      if (!near(v, Math.hypot(re, im))) bad++;
    }
    t.equal(bad, 0, `depth ${depth}: |g${depth}(z)| agrees with the iteration`);
  }
  linear(t, sizes, 'abs(gN(z))');
  t.ok(sizes[sizes.length - 1] < 4000, `depth 16 is a few kB, not 3 MB (${sizes.at(-1)})`);
  linear(t, probes, 'abs(gN(z)), its value on the CPU');
  t.ok(probes[probes.length - 1] < 8000, `its probe too (${probes.at(-1)})`);
  t.end();
});

test('0831: the reproduction, log(log(abs(g16(z)) + 1) + 1), compiles quickly and small', t => {
  const start = performance.now();
  const compiled = compile(cells('w^2 + a + b*i', 16, g => `log(log(abs(${g}(z)) + 1) + 1)`));
  const ms = performance.now() - start;
  t.ok(size(compiled) < 4000, `${size(compiled)} characters (3 015 394 before)`);
  t.ok(ms < 2000, `compiles in ${ms.toFixed(0)} ms`);
  const code = stageOf(compiled);
  t.ok(code.kind === 'wgsl' && /let _t\d+ = /.test(code.module), 'each level is a let');
  t.end();
});

test('0831: a real definition composed with itself, WGSL field, linear in depth', t => {
  const sizes: number[] = [];
  for (const depth of DEPTHS) {
    const compiled = compile(cells('w^2 + a + b', depth, g => `${g}(x) - y`));
    const code = stageOf(compiled);
    if (code.kind !== 'wgsl') throw new Error('not a field');
    sizes.push(size(compiled));
    const module = parseWgsl(code.module);
    const U = uniforms(compiled);
    let bad = 0;
    for (const [x, y] of POINTS) {
      let w = x;
      for (let k = 0; k < depth; k++) w = w * w + A + B;
      const v = module.call('versiera_field', [{ x, y }], U) as number;
      if (!near(v, w - y)) bad++;
    }
    t.equal(bad, 0, `depth ${depth}: g${depth}(x) - y agrees with the iteration`);
  }
  linear(t, sizes, 'gN(x) - y');
  t.end();
});

test('0831: a complex definition composed with itself, JS curve, linear in depth', t => {
  const sizes: number[] = [];
  for (const depth of DEPTHS) {
    const compiled = compile(cells('w^2 + a + b*i', depth, g => `y = abs(${g}(x + 0.1*i))`));
    const code = stageOf(compiled);
    if (code.kind !== 'js') throw new Error('not a JS stage');
    sizes.push(size(compiled));
    const f = instantiate(code.source) as (t: number, u: Float64Array) => number;
    const u = slotValues(compiled);
    let bad = 0;
    for (const [x] of POINTS) {
      const [re, im] = julia(x, 0.1, depth);
      if (!near(f(x, u), Math.hypot(re, im))) bad++;
    }
    t.equal(bad, 0, `depth ${depth}: |g${depth}(x + 0.1i)| agrees with the iteration`);
  }
  linear(t, sizes, 'abs(gN(x + 0.1i))');
  t.end();
});
