/**
 * Ticket 0519, ADR D38 §4: computing a display expression in ℝ⊥ never
 * changes what it gives the drawing. A display root is a dropping
 * consumer: its realness test makes a non-real value and `NaN` the same,
 * undefined. So the attribute values under the chosen plan must equal
 * those under D30's forced all-ℂ plan (`options.allComplex`) followed by
 * the realness test, sample for sample: undefined in both or in neither,
 * and equal where defined.
 *
 * D38's worked examples 1, 2, 4, 11 and 12 are curves, sampled through
 * the evaluator and through the reference interpreter. Example 6 is a
 * field's opacity, run through the WGSL interpreter, whose out-of-domain
 * built-ins return finite garbage, so the chosen plan's guard, not `NaN`,
 * must give the not-drawn marker.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { referenceKernels } from '../evaluator/interpret.js';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, ProgramInput } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
// As the plot declares them (ticket 0400).
const PER_SAMPLE = {
  'explicit-curve': ['lineWidth'],
  'implicit-curve': ['lineWidth'],
  'scalar-field': ['opacity'],
  'complex-field': ['opacity'],
};
const X = symbolId('axis:x');
const Y = symbolId('axis:y');

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells, allComplex: boolean, simplify: boolean): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string'
      ? { id, source: c, perSample: PER_SAMPLE }
      : { id, ...c, perSample: PER_SAMPLE }
  ),
  axes: ['x', 'y'],
  complex: 'z',
  options: { allComplex, simplify },
});

function compile(cells: Cells, allComplex: boolean, simplify = !allComplex): CompiledPlan {
  const out = compileProgram(input(cells, allComplex, simplify), ctx);
  const errors = out.diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(e => e.message).join('; '));
  return out.value;
}

/** Each curve's samples and attributes, by cell. */
function curves(compiled: CompiledPlan) {
  const ev = createEvaluator(compiled, ctx);
  const out = ev.run(ev.all(), { ranges: { [X]: [-3, 3], [Y]: [-3, 3] }, samples: 61 });
  return Object.fromEntries(
    Object.values(out.curves).map(c => [
      c.cellId,
      {
        xs: [...c.xs],
        attributes: Object.fromEntries(
          Object.entries(c.attributes ?? {}).map(([k, v]) => [k, [...v]])
        ),
      },
    ])
  );
}

const defined = (v: number) => Number.isFinite(v) && Math.abs(v) < 3e38;
const close = (a: number, b: number, tol = 1e-9) =>
  Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

/** The first sample where the two differ, or null. */
function firstDifference(a: readonly number[], b: readonly number[], tol = 1e-9): string | null {
  if (a.length !== b.length) return `${a.length} vs ${b.length} samples`;
  for (let i = 0; i < a.length; i++) {
    if (defined(a[i]) !== defined(b[i])) return `sample ${i}: ${a[i]} vs ${b[i]}`;
    if (defined(a[i]) && !close(a[i], b[i], tol)) return `sample ${i}: ${a[i]} vs ${b[i]}`;
  }
  return null;
}

const CURVES: { name: string; cells: Cells; property: string }[] = [
  {
    name: '1: y = sin(x), lineWidth sqrt(x)',
    cells: { c: { source: 'y = sin(x)', display: { lineWidth: 'sqrt(x)' } } },
    property: 'lineWidth',
  },
  {
    name: '2: y = sin(x), lineWidth 1 + sqrt(x)',
    cells: { c: { source: 'y = sin(x)', display: { lineWidth: '1 + sqrt(x)' } } },
    property: 'lineWidth',
  },
  {
    name: '4: y = sin(x), lineWidth log(x)',
    cells: { c: { source: 'y = sin(x)', display: { lineWidth: 'log(x)' } } },
    property: 'lineWidth',
  },
  {
    name: '11: g := sqrt(x), y = g, lineWidth g',
    cells: { g: 'g := sqrt(x)', c: { source: 'y = g', display: { lineWidth: 'g' } } },
    property: 'lineWidth',
  },
  {
    name: '12: g := sqrt(x), y = g^2, lineWidth 1 + g',
    cells: { g: 'g := sqrt(x)', c: { source: 'y = g^2', display: { lineWidth: '1 + g' } } },
    property: 'lineWidth',
  },
];

for (const { name, cells, property } of CURVES) {
  test(`display equivalence, JS: ${name}`, t => {
    const reference = curves(compile(cells, true)).c;
    for (const simplify of [true, false]) {
      const chosen = curves(compile(cells, false, simplify)).c;
      const at = `CAS ${simplify ? 'on' : 'off'}`;
      t.deepEqual(chosen.xs, reference.xs, `${at}: the same samples`);
      const a = chosen.attributes[property];
      const b = reference.attributes[property];
      t.ok(a && b, `${at}: both compute ${property}`);
      t.equal(
        firstDifference(a ?? [], b ?? []),
        null,
        `${at}: the same ${property} (${(b ?? []).filter(defined).length} of ${b?.length} defined)`
      );
    }

    // The reference interpreter follows the chosen algorithms too.
    const planned = analyzeAndPlan(input(cells, false, true), ctx).value;
    const ref = referenceKernels(planned.plan, planned.program, ctx);
    const kernel = Object.values(ref).find(k => k.kind === 'sample');
    if (!kernel || kernel.kind !== 'sample') throw new Error('no curve kernel');
    const attr = kernel.attributes?.find(a => a.property === property);
    t.ok(attr, 'the reference kernel has the attribute');
    const u = new Float64Array(8);
    // The drawn value (ticket 0562) is not read here.
    const ys = reference.xs.map(x => attr!.run(x, NaN, u));
    t.equal(
      firstDifference(ys, reference.attributes[property]),
      null,
      'reference interpreter = all-ℂ'
    );
    t.end();
  });
}

test('display equivalence: what example 1 and 12 give, in numbers', t => {
  const one = curves(compile(CURVES[0].cells, false)).c;
  t.ok(
    one.xs.every((x, i) => {
      const w = one.attributes.lineWidth[i];
      return x < 0 ? Number.isNaN(w) : close(w, Math.sqrt(x));
    }),
    '1: √x for x ≥ 0, undefined (NaN) for x < 0'
  );
  const twelve = curves(compile(CURVES[4].cells, false)).c;
  t.ok(
    twelve.xs.every((x, i) => {
      const w = twelve.attributes.lineWidth[i];
      return x < 0 ? Number.isNaN(w) : close(w, 1 + Math.sqrt(x));
    }),
    '12: 1 + √x for x ≥ 0, undefined where 1 + i√|x| is not real'
  );
  t.end();
});

// ── WGSL: example 6, a field's opacity ──

const GRID = Array.from({ length: 13 }, (_, i) => -3 + i * 0.5);

function opacity(compiled: CompiledPlan): number[] {
  const stage = Object.values(compiled.code).find(c => c.kind === 'wgsl');
  if (!stage || stage.kind !== 'wgsl') throw new Error('no field stage');
  const module = parseWgsl(stage.module);
  const out: number[] = [];
  for (const x of GRID) {
    for (const y of GRID) out.push(module.call('versiera_field_opacity', [{ x, y }]) as number);
  }
  return out;
}

test('display equivalence, WGSL: 6: sin(x) * y, opacity sqrt(x)', t => {
  const cells: Cells = { c: { source: 'sin(x) * y', display: { opacity: 'sqrt(x)' } } };
  const reference = opacity(compile(cells, true));
  const chosen = opacity(compile(cells, false));
  t.equal(
    firstDifference(chosen, reference, 1e-5),
    null,
    `the same opacity (${reference.filter(defined).length} of ${reference.length} defined)`
  );
  t.equal(reference.filter(v => !defined(v)).length, 6 * 13, 'x < 0 is undefined: 6 columns');
  t.end();
});
