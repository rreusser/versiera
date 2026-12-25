/**
 * Ticket 0055: the code `codegenPlan` writes for each stage against the
 * code the old planner compiled per cell, on the planner's test inputs.
 * The docs corpus gets the same comparison in
 * packages/docs/test/codegen-equivalence.test.ts, with the extended library loaded.
 *
 * - **Curves.** The new `(t, u)` kernel, with the slots at the sliders'
 *   defaults and the derived slots computed by the `cpu-uniforms` kernel,
 *   gives the same value as the planner's JS (which inlines each slider's
 *   value) at sample points. Where the planner's code cannot run (complex
 *   arithmetic with JS `+`), the difference is intended and reported.
 * - **Fields.** The module declares exactly the plan's uniform slots and
 *   reads only those; every function it calls is a WGSL built-in or a
 *   helper it defines; the helpers are the planner's, collected the same
 *   way. Text differences from the planner's expression are reported as
 *   comments (compiler.md §2.11, "Details settled by ticket 0055").
 *
 * Ticket 0060 deleted the planner. Its side is recorded in
 * `recorded/stage-code.json` (per case, per cell: target, code, helpers
 * and, for a curve, its JS at the samples, with `NaN` as a string and
 * no number as null), written from the last commit that had the
 * planner. Change an entry only for an intended change, naming its ticket.
 */

import test from 'tape';
import { readFileSync } from 'node:fs';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import type { CellInput } from '../analysis/input.js';
import { compileProgram } from './program.js';
import type { CompiledPlan } from './stage-codegen.js';
import { slotLayout } from '../analysis/slot-layout.js';
import { kernelBindings } from '../evaluator/kernels.js';

interface Case {
  cells: Record<string, string>;
  sliders?: string[];
  axes?: string[];
  complex?: string | null;
}

const CASES: Case[] = [
  { cells: { f: 'f(t) := sin(t) / t', m: 'm := 4', g: 'g := sin(x)', c: 'y = m * f(x)' } },
  { cells: { eq: 'y = sin(x)', bare: 'sin(x)', c: 'x = cos(y)' } },
  { cells: { curve: 'y = f(x + 1)', f: 'f(t) := exp(-t * t)', k: 'k := 3' } },
  { cells: { field: '1 / z', scalar: 'x * y', g: 'z ** 3', h: 'z * z * z' } },
  { cells: { a: 'a := 1 + 2i', c: 'y = re(a * x)' } },
  { cells: { c: 'v = sin(u)', d: 'cos(u)' }, axes: ['u', 'v'], complex: null },
  { cells: { f: '(z - 1) / (z + 1)', g: 'exp(z) / (1 + z * z)', h: 'sqrt(z) + log(z)' } },
  { cells: { a: 'a := -1 + 0.5i', f: '(z - a) / (z + a)' } },
  { cells: { f: 'x + 1i * y', g: 'abs(z)', h: 'floor(z)' } },
  { cells: { b: 'b := 0.5', f: '(z * z - b * i) / (z * z + 1)' } },
  { cells: { w: 'w := x + 1', c: 'y = w * w', s: 'w * y' } },
  { cells: { q: 'y = sqrt(x ** 2)', p: 'y = x ** 3 - 2 ** x' } },
  { cells: { c: 'y = abs(x + i)', d: 'y = (x > 0 && x < 1)' } },
  { cells: { a: 'a := 0.5', f: '(z - a) / (z + a)' }, sliders: ['a'] },
  {
    cells: { a: 'a := 0.5', b: 'b := 2', f: 'z * z - a', c: 'y = a * sin(b * x)' },
    sliders: ['a', 'b'],
  },
  { cells: { a: 'a := 1', k: 'k := 2 * a', f: 'z / k + a', c: 'y = x * k + a' }, sliders: ['a'] },
  {
    cells: { a: 'a := 1', f: 'z + 2', c: 'y = x * a', d: 'y = sin(x + a) * cos(x - a)' },
    sliders: ['a'],
  },
  { cells: { fn: 'fn := 1', f: 'z * fn' }, sliders: ['fn'] },
  { cells: { b: 'b := 0.3', f: 'z - b * i' }, sliders: ['b'] },
];

const SAMPLES = Array.from({ length: 23 }, (_, i) => -3.7 + (i * 7.8) / 22);

/** WGSL built-ins and keywords a module may call without defining. */
const WGSL_BUILTINS = new Set(
  (
    'abs acos acosh asin asinh atan atan2 atanh ceil clamp cos cosh cross degrees distance dot ' +
    'exp exp2 floor fma fract inverseSqrt ldexp length log log2 max min mix modf normalize pow ' +
    'radians round select sign sin sinh smoothstep sqrt step tan tanh trunc vec2 vec3 vec4 f32 ' +
    'i32 u32 bool if return while for switch'
  ).split(' ')
);

function libraries(): OperationRegistry {
  const ops = new OperationRegistry();
  ops.registerLibrary(createBuiltinRealLibrary());
  ops.registerLibrary(createComplexLibrary());
  return ops;
}

function instantiate(source: string, registry: OperationRegistry): (...a: unknown[]) => unknown {
  const bindings = kernelBindings(registry);
  const names = Object.keys(bindings).filter(n => /^[A-Za-z_$][\w$]*$/.test(n));
  return new Function(...names, `return ${source};`)(...names.map(n => bindings[n]));
}

function slotValues(compiled: CompiledPlan, registry: OperationRegistry): Float64Array {
  const { plan, code } = compiled;
  const { offsets, length } = slotLayout(plan);
  const u = new Float64Array(length);
  for (const s of plan.slots) {
    if (s.source.kind === 'slider') u[offsets[s.id]] = s.source.default;
  }
  for (const stage of plan.stages) {
    const c = code[stage.id];
    if (stage.kind === 'cpu-uniforms' && c.kind === 'js') instantiate(c.source, registry)(u);
  }
  return u;
}

const close = (a: unknown, b: number) =>
  typeof a === 'number' &&
  ((Number.isNaN(a) && Number.isNaN(b)) ||
    a === b ||
    Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)));

/** The planner's per-cell output; `values` (for a curve) is its JS at `SAMPLES`. */
interface Recorded {
  target: string;
  code: string;
  helpers: string[];
  values?: (number | string | null)[];
}

const RECORDED = JSON.parse(
  readFileSync(new URL('./recorded/stage-code.json', import.meta.url), 'utf8')
) as Record<string, Record<string, Recorded | null>>;

/** The case's key in the recorded file. */
function caseKey(c: Case): string {
  let k = Object.entries(c.cells)
    .map(([id, s]) => `${id}: ${s}`)
    .join('; ');
  if (c.axes) k += ` | axes ${c.axes.join(',')}`;
  if (c.complex !== undefined) k += ` | complex ${c.complex}`;
  if (c.sliders?.length) k += ` | sliders ${c.sliders.join(',')}`;
  return k;
}

/** A recorded value: `NaN` and the infinities are strings, no number is null. */
const decode = (v: number | string | null): unknown => (v === null ? undefined : Number(v));

function compare(t: test.Test, c: Case): void {
  const registry = libraries();
  const sliders = new Set(c.sliders ?? []);
  const recorded = RECORDED[caseKey(c)];
  if (!recorded) {
    t.fail(`${caseKey(c)}: nothing recorded`);
    return;
  }
  const cells: CellInput[] = Object.entries(c.cells).map(([id, source]) =>
    sliders.has(id) ? { id, source, slider: { min: -10, max: 10 } } : { id, source }
  );
  const result = compileProgram(
    { cells, axes: c.axes ?? ['x', 'y'], complex: c.complex === undefined ? 'z' : c.complex },
    { registry }
  );
  const compiled = result.value;
  t.deepEqual(
    result.diagnostics.filter(d => d.phase === 'codegen').map(d => d.message),
    [],
    `${Object.values(c.cells).join(' | ')}: no codegen diagnostic`
  );
  const u = slotValues(compiled, registry);

  for (const [id, src] of Object.entries(c.cells)) {
    const label = `\`${src}\``;
    const stageId = compiled.plan.cells[id]?.stages[0];
    const stage = compiled.plan.stages.find(s => s.id === stageId);
    const code = stageId === undefined ? undefined : compiled.code[stageId];
    const before = recorded[id];
    if (!stage || !code || !before) continue;

    if (stage.kind === 'cpu-sample-curve' && code.kind === 'js') {
      const kernel = instantiate(code.source, registry);
      // As the plot read a sample (`compileFunction1D`): `Number(y)`.
      const oldValues = (before.values ?? []).map(decode);
      const newValues = SAMPLES.map(x => kernel(x, u) as number);
      const oldBroken =
        oldValues.some(v => typeof v !== 'number') ||
        (oldValues.every(v => Number.isNaN(v)) && !newValues.every(v => Number.isNaN(v)));
      if (oldBroken) {
        t.ok(
          newValues.every(v => typeof v === 'number' && !Number.isNaN(v)),
          `${label}: the kernel returns numbers`
        );
        t.comment(
          `${label}: intended: the planner's \`${before.code}\` does not run ` +
            `(complex values through JS operators: NaN or no number); the kernel is \`${code.source.replace(/\s+/g, ' ')}\``
        );
        continue;
      }
      const bad = SAMPLES.filter((_, i) => !close(newValues[i], oldValues[i] as number));
      t.deepEqual(
        bad,
        [],
        `${label}: the kernel equals the planner's JS at ${SAMPLES.length} samples`
      );
    }

    if (stage.kind === 'gpu-field' && code.kind === 'wgsl') {
      const fields = code.uniformLayout.fields.map(f => f.slot);
      t.deepEqual(fields, [...stage.uniforms], `${label}: the struct is the plan's uniforms`);
      const read = [...new Set([...code.module.matchAll(/\bU\.(\w+)/g)].map(m => m[1]))].sort();
      t.deepEqual(read, [...stage.uniforms].sort(), `${label}: it reads exactly those slots`);
      const defined = new Set([...code.module.matchAll(/\bfn\s+(\w+)/g)].map(m => m[1]));
      const called = [...code.module.matchAll(/(?<![@\w.])([A-Za-z_]\w*)\s*(?:<[^>]*>)?\s*\(/g)]
        .map(m => m[1])
        .filter(n => n !== 'fn' && !defined.has(n) && !WGSL_BUILTINS.has(n));
      t.deepEqual(called, [], `${label}: every call is a built-in or a helper it defines`);
      if (before.target === 'wgsl') {
        const oldHelpers = [...before.helpers].sort();
        const newHelpers = [...defined].filter(n => n !== 'versiera_field').sort();
        if (JSON.stringify(oldHelpers) === JSON.stringify(newHelpers)) {
          t.pass(`${label}: the planner's helpers`);
        } else {
          t.comment(`${label}: helpers ${newHelpers.join(', ')}; planner ${oldHelpers.join(', ')}`);
        }
        const value = /return (.*);\n}\n$/.exec(code.module)?.[1];
        if (value !== before.code) {
          t.comment(`${label}: WGSL \`${value}\`; planner \`${before.code}\``);
        }
      } else {
        t.comment(`${label}: intended: the planner compiled this field to ${before.target}`);
      }
    }
  }
}

test("codegen equivalence: stage code matches the planner's recorded per-cell code", t => {
  for (const c of CASES) compare(t, c);
  t.end();
});
