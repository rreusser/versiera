/**
 * Tickets 0056, 0302: the evaluator (docs/compiler.md §6).
 *
 * Most tests run `referenceKernels` (the IR interpreter), which isolates
 * the evaluator from codegen; `instantiateKernels` is tested on
 * hand-written JS sources of the shape §2.11 specifies, and the last tests
 * run `createEvaluator(compileProgram(...))` against the reference.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from '../analysis/analyze.js';
import type { CellInput } from '../analysis/input.js';
import type { Plan, SlotId, Stage, StageId } from '../analysis/plan.js';
import { slotLayout } from '../analysis/slot-layout.js';
import type { SymbolId } from '../analysis/symbols.js';
import { sampleFunction1D } from '../sampling/sample-1d.js';
import { CURVE_EXTRA_EVALS, CURVE_GRID_SAMPLES } from './curve-stage.js';
import { createEvaluator, createEvaluatorFromKernels } from './evaluator.js';
import { loadContour } from './contour-load.js';
import { refineCurve, sampleGrid } from './sample-curve.js';
import { referenceKernels } from './interpret.js';
import type { CompiledPlan, UniformLayout } from '../compiler/stage-codegen.js';
import { compileProgram } from '../compiler/program.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

const sym = (s: string) => s as SymbolId;
const X = sym('axis:x');
const Y = sym('axis:y');
const VIEW = { ranges: { [X]: [-3, 3], [Y]: [-2, 2] } as Record<SymbolId, [number, number]> };

/** Cells by id; an entry `[source, default-slider]` makes a slider. */
function build(cells: Record<string, string | [string, true]>) {
  const ctx = context();
  const input: CellInput[] = Object.entries(cells).map(([id, c]) =>
    Array.isArray(c) ? { id, source: c[0], slider: { min: 0, max: 10 } } : { id, source: c }
  );
  const r = analyzeAndPlan({ cells: input, axes: ['x', 'y'], complex: 'z' }, ctx);
  const { plan, program } = r.value;
  const errors = r.diagnostics.filter(d => d.severity === 'error');
  return { ctx, plan, program, errors };
}

function evaluator(cells: Record<string, string | [string, true]>, layouts = {}) {
  const b = build(cells);
  const ev = createEvaluatorFromKernels(b.plan, referenceKernels(b.plan, b.program, b.ctx), {
    layouts,
  });
  return { ...b, ev };
}

/** The stage that draws a cell. */
function stageOf(plan: Plan, cellId: string): Stage {
  const id = plan.cells[cellId].stages[0];
  return plan.stages.find(s => s.id === id)!;
}

/** §5's layout, as ticket 0055 specifies it: vec2 slots first, then f32, each by slot id. */
function layoutFor(plan: Plan, stage: Stage): UniformLayout {
  if (stage.kind !== 'gpu-field') throw new Error('not a field');
  const type = new Map(plan.slots.map(s => [s.id, s.type]));
  const vec = stage.uniforms.filter(s => type.get(s) === 'complex');
  const f32 = stage.uniforms.filter(s => type.get(s) !== 'complex');
  const fields: UniformLayout['fields'][number][] = [];
  let offset = 0;
  for (const slot of [...vec].sort()) {
    fields.push({ slot, name: slot, type: 'vec2<f32>', offset });
    offset += 8;
  }
  for (const slot of [...f32].sort()) {
    fields.push({ slot, name: slot, type: 'f32', offset });
    offset += 4;
  }
  return { group: 1, binding: 0, size: Math.ceil(offset / 16) * 16, fields };
}

const close = (a: number, b: number) =>
  (Number.isNaN(a) && Number.isNaN(b)) ||
  a === b ||
  Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b));

test('evaluator: a curve samples its expression over the view, at the slider default', t => {
  const { plan, ev, errors } = evaluator({ a: ['a := 2', true], c: 'y = a * sin(x)' });
  t.deepEqual(errors, []);
  const s = stageOf(plan, 'c');
  const out = ev.run(ev.all(), { ...VIEW, samples: 7 });
  const curve = out.curves[s.id];
  t.equal(curve.cellId, 'c');
  t.equal(curve.xs.length, 7);
  t.deepEqual([curve.xs[0], curve.xs[6]], [-3, 3], 'the view range, inclusive');
  t.ok(
    [...curve.ys].every((y, i) => close(y, 2 * Math.sin(curve.xs[i]))),
    'y = 2 sin(x) at every sample'
  );
  t.equal(ev.value(sym('def:a')), 2, 'sliders start at their defaults');
  t.end();
});

test('evaluator: a slider change re-runs only the stages that read it', t => {
  const { plan, ev } = evaluator({
    a: ['a := 2', true],
    b: ['b := 3', true],
    ca: 'y = a * x',
    cb: 'y = b * x',
    both: 'y = a * b * x',
    none: 'y = x^2',
  });
  const id = (c: string) => stageOf(plan, c).id;
  ev.run(ev.all(), VIEW);
  const before = { ...ev.runs };

  const rerun = ev.setUniform(sym('def:a'), 5);
  t.deepEqual([...rerun].sort(), [id('ca'), id('both')].sort(), 'the plan names a’s readers');
  const out = ev.run(rerun, VIEW);
  t.deepEqual(Object.keys(out.curves).sort(), [id('ca'), id('both')].sort());
  t.equal(ev.runs[id('ca')], before[id('ca')] + 1, 'ca re-ran once');
  t.equal(ev.runs[id('both')], before[id('both')] + 1, 'both re-ran once');
  t.equal(ev.runs[id('cb')], before[id('cb')], 'cb did not run');
  t.equal(ev.runs[id('none')], before[id('none')], 'none did not run');
  const ca = out.curves[id('ca')];
  t.ok(close(ca.ys[ca.ys.length - 1], 5 * 3), 'the new value is read');
  const both = out.curves[id('both')];
  t.ok(close(both.ys[0], 5 * 3 * -3), 'a*b*x with a = 5, b = 3');

  t.deepEqual(ev.setUniform(sym('def:a'), 5), [], 'the same value re-runs nothing');
  t.deepEqual(ev.setUniform(sym('def:nope'), 1), [], 'an unread symbol re-runs nothing');
  t.end();
});

test('evaluator: a derived slot is recomputed by cpu-uniforms before its readers', t => {
  const { plan, ev } = evaluator({ a: ['a := 1', true], c: 'y = sin(x) * (a + 1)' });
  const uniforms = plan.stages.find(s => s.kind === 'cpu-uniforms');
  t.ok(uniforms, 'a + 1 is a derived slot');
  const curve = stageOf(plan, 'c');
  t.deepEqual(ev.setUniform(sym('def:a'), 4), [uniforms!.id, curve.id], 'plan order');
  const out = ev.run(ev.setUniform(sym('def:a'), 3), VIEW);
  t.deepEqual(out.ran, [uniforms!.id, curve.id]);
  const c = out.curves[curve.id];
  t.ok(
    [...c.ys].every((y, i) => close(y, Math.sin(c.xs[i]) * 4)),
    'reads the derived slot a + 1 = 4'
  );
  t.end();
});

test('evaluator: slotsAt computes derived slots at trial slider values, without side effects (ticket 0720)', t => {
  const { plan, ev } = evaluator({
    a: ['a := 1', true],
    b: ['b := 2', true],
    P: '(2 * a, a + b)',
  });
  const { offsets } = slotLayout(plan);
  const derived = plan.slots.filter(s => s.source.kind === 'derived');
  t.equal(derived.length, 2, '2 * a and a + b are derived slots');
  const readsBySlot = new Map(
    derived.map(s => [s.id, s.source.kind === 'derived' ? s.source.reads : []])
  );
  const points = plan.stages.find(s => s.kind === 'cpu-points')!;
  if (points.kind !== 'cpu-points') throw new Error('unreachable');
  const p = points.points[0];
  if (!('x' in p) || p.x.kind !== 'slot' || p.y.kind !== 'slot') throw new Error('no slots');
  t.deepEqual(readsBySlot.get(p.x.slot), [sym('def:a')], '2 * a reads a');
  t.deepEqual(readsBySlot.get(p.y.slot), [sym('def:a'), sym('def:b')], 'a + b reads a and b');

  ev.run(ev.all(), VIEW);
  const before = { ...ev.runs };
  const live = ev.slots.slice();
  const trial = ev.slotsAt(new Map([[sym('def:a'), 3]]));
  t.equal(trial[offsets[p.x.slot]], 6, '2 * a at a = 3');
  t.equal(trial[offsets[p.y.slot]], 5, 'a + b at a = 3, b = 2 (b unchanged)');
  t.deepEqual([...ev.slots], [...live], 'the live slots are unchanged');
  t.deepEqual(ev.runs, before, 'no stage ran');
  const clamped = ev.slotsAt(
    new Map([
      [sym('def:a'), 99],
      [sym('def:nope'), 1],
    ])
  );
  t.equal(
    clamped[offsets[p.x.slot]],
    20,
    'clamped to the range [0, 10]; an unread symbol is ignored'
  );
  t.end();
});

test('evaluator: a view change re-samples only curves along the changed axis', t => {
  const { plan, ev, errors } = evaluator({
    a: ['a := 1', true],
    alongX: 'y = a * x^2',
    alongY: 'x = sin(y)',
    field: 'sin(x * y * a)',
  });
  t.deepEqual(errors, []);
  const along = (c: string) => stageOf(plan, c).id;
  ev.run(ev.all(), VIEW);
  const before = { ...ev.runs };

  const rerun = ev.onView([Y]);
  t.ok(rerun.includes(along('alongY')), 'the curve in y re-samples');
  t.ok(!rerun.includes(along('alongX')), 'the curve in x does not');
  t.ok(rerun.includes(along('field')), 'the field redraws');
  const out = ev.run(rerun, { ranges: { ...VIEW.ranges, [Y]: [0, 1] } });
  t.equal(ev.runs[along('alongX')], before[along('alongX')], 'alongX did not run');
  t.equal(ev.runs[along('alongY')], before[along('alongY')] + 1, 'alongY ran once');
  const c = out.curves[along('alongY')];
  t.equal(c.independent, Y);
  t.deepEqual([c.xs[0], c.xs[c.xs.length - 1]], [0, 1], 'sampled over the new y range');
  t.ok(close(c.ys[c.ys.length - 1], Math.sin(1)), 'x = sin(y)');
  t.ok(out.fields[along('field')], 'the field is in the outputs, to redraw');
  t.end();
});

test('evaluator: an animation frame updates time without re-sampling unrelated curves', t => {
  const { plan, ev } = evaluator({
    moving: 'y = sin(x + @time)',
    still: 'y = cos(x)',
    pulse: 'sin(x * y + @time)',
  });
  t.ok(plan.continuous);
  const id = (c: string) => stageOf(plan, c).id;
  ev.run(ev.all(), VIEW);
  const before = { ...ev.runs };
  const rerun = ev.onFrame(1.5);
  t.deepEqual([...rerun].sort(), [id('moving'), id('pulse')].sort(), 'only time’s readers');
  t.equal(ev.value(sym('host:time')), 1.5, 'u_time is written');
  const out = ev.run(rerun, VIEW);
  t.equal(ev.runs[id('still')], before[id('still')], 'still did not re-sample');
  t.equal(ev.runs[id('moving')], before[id('moving')] + 1);
  const m = out.curves[id('moving')];
  t.ok(close(m.ys[0], Math.sin(-3 + 1.5)), 'reads time = 1.5');

  const quiet = evaluator({ still: 'y = cos(x)' }).ev;
  t.deepEqual(quiet.onFrame(2), [], 'no frame stages without time');
  t.end();
});

test('evaluator: host values are uniforms', t => {
  const { plan, ev } = evaluator({ c: 'y = x * @width' });
  const id = stageOf(plan, 'c').id;
  t.equal(ev.value(sym('host:width')), 0, 'host values start at 0');
  t.deepEqual(ev.setUniform(sym('host:width'), 800), [id]);
  const out = ev.run([id], VIEW);
  t.ok(close(out.curves[id].ys[0], -3 * 800));
  t.end();
});

test('evaluator: field uniforms pack per the §5 layout', t => {
  const b = build({ a: ['a := 1.25', true], f: '(z - a) / (z + a) * exp(i * a)' });
  t.deepEqual(b.errors, []);
  const field = stageOf(b.plan, 'f');
  if (field.kind !== 'gpu-field') return t.fail('expected a gpu-field');
  const layout = layoutFor(b.plan, field);
  const ev = createEvaluatorFromKernels(b.plan, referenceKernels(b.plan, b.program, b.ctx), {
    layouts: { [field.id]: layout },
  });
  const complexSlots = b.plan.slots.filter(s => s.type === 'complex').map(s => s.id);
  t.ok(complexSlots.length > 0, 'exp(i * a) is a complex derived slot');
  t.ok(field.uniforms.includes('u_a' as SlotId), 'the field reads u_a');

  let sawExp = 0;
  const check = (a: number, label: string) => {
    const out = ev.run(label === 'initial' ? ev.all() : ev.setUniform(sym('def:a'), a), VIEW);
    const buf = out.fields[field.id].uniforms!;
    t.equal(buf.byteLength, layout.size, `${label}: the struct's size`);
    t.equal(buf.byteLength % 16, 0, `${label}: a multiple of 16`);
    const f32 = new Float32Array(buf);
    for (const f of layout.fields) {
      const at = f.offset / 4;
      if (f.slot === 'u_a') {
        t.equal(f32[at], Math.fround(a), `${label}: u_a = a`);
      } else if (f.type === 'vec2<f32>') {
        const want = [Math.fround(Math.cos(a)), Math.fround(Math.sin(a))];
        // The derived complex slot exp(i*a) packs as (re, im); others are checked by value below.
        const slot = b.plan.slots.find(s => s.id === f.slot)!;
        if (slot.source.kind === 'derived' && b.plan.nodes[slot.source.node].text.includes('exp')) {
          t.deepEqual([f32[at], f32[at + 1]], want, `${label}: ${f.slot} = exp(i a)`);
          sawExp++;
        }
      }
    }
    // Every byte matches the CPU mirror.
    const { offsets } = slotLayout(b.plan);
    for (const f of layout.fields) {
      t.equal(f32[f.offset / 4], Math.fround(ev.slots[offsets[f.slot!]]), `${label}: ${f.name}`);
    }
  };
  check(1.25, 'initial');
  check(0.5, 'after setUniform');
  t.equal(sawExp, 2, 'the exp(i a) field was checked both times');
  t.equal(ev.packUniforms(field.id).byteLength, layout.size, 'packUniforms alone');
  t.end();
});

test('createEvaluator: JS stage sources bind the registry’s runtime bindings only', t => {
  const b = build({ a: ['a := 2', true], c: 'y = a * sin(x)', f: 'z * a' });
  const curve = stageOf(b.plan, 'c');
  const field = stageOf(b.plan, 'f');
  const { offsets } = slotLayout(b.plan);
  const compiled: CompiledPlan = {
    plan: b.plan,
    code: {
      // As §2.11's JS kernel: `sin` resolves through runtimeBindings().
      [curve.id]: { kind: 'js', stage: curve.id, source: `(t, u) => u[${offsets.u_a}] * sin(t)` },
      [field.id]: {
        kind: 'wgsl',
        stage: field.id,
        module: '',
        entry: 'versiera_field',
        uniformLayout: layoutFor(b.plan, field),
        textures: [],
      },
    },
  };
  const ev = createEvaluator(compiled, b.ctx);
  t.deepEqual(ev.diagnostics, []);
  const out = ev.run(ev.all(), VIEW);
  const c = out.curves[curve.id];
  t.ok(
    [...c.ys].every((y, i) => close(y, 2 * Math.sin(c.xs[i]))),
    'the source runs'
  );
  t.equal(new Float32Array(out.fields[field.id].uniforms!)[0], 2, 'the wgsl layout is used');

  const broken = createEvaluator(
    {
      plan: b.plan,
      code: { [curve.id]: { kind: 'js', stage: curve.id, source: '(t, u) => ) nope' } },
    },
    b.ctx
  );
  t.equal(broken.diagnostics.length, 1, 'a bad source is a diagnostic, not a throw');
  t.equal(broken.diagnostics[0].phase, 'codegen');
  t.equal(broken.diagnostics[0].cellId, 'c');
  t.deepEqual(broken.run(broken.all(), VIEW).curves, {}, 'its stage is skipped');

  const unbound = createEvaluator(
    {
      plan: b.plan,
      code: { [curve.id]: { kind: 'js', stage: curve.id, source: '(t) => Math.sin(t) + window' } },
    },
    b.ctx
  );
  t.throws(
    () => unbound.run(unbound.all(), VIEW),
    /window/,
    'a name outside the bindings is not supplied'
  );
  t.end();
});

/**
 * The old path, as the old planner ran it: the cell's JS sampled by
 * `sampleFunction1D` as `evaluatePlan` did. The planner compiled each of
 * these cells to the JS formula written beside it in `cases` below (with
 * a slider's value inlined), so the formula is recorded there by hand
 * (ticket 0060 deleted the planner).
 */
function oldSamples(
  js: (x: number, v: Record<string, number>) => number,
  values: Record<string, number>,
  range: [number, number],
  samples: number
) {
  return sampleFunction1D(x => js(x, values), range, samples);
}

test('evaluator: curve samples equal the old evaluatePlan, also after setUniform', t => {
  const cases: {
    cells: Record<string, string>;
    sliders: string[];
    curve: string;
    /** The planner's JS for `curve`, with the definitions' values in `v`. */
    js: (x: number, v: Record<string, number>) => number;
    values: Record<string, number>;
  }[] = [
    {
      cells: { k: 'k := 3', decay: 'decay := 0.2', wave: 'y = exp(-decay * x^2) * sin(k * x)' },
      sliders: ['k'],
      curve: 'wave',
      js: (x, v) => Math.exp(-v.decay * Math.pow(x, 2)) * Math.sin(v.k * x),
      values: { k: 3, decay: 0.2 },
    },
    {
      cells: { c: 'y = sqrt(4 - x*x)' },
      sliders: [],
      curve: 'c',
      js: x => Math.sqrt(4 - x * x),
      values: {},
    },
    {
      cells: { a: 'a := 2', c: 'y = log(x) / (a + 1)' },
      sliders: ['a'],
      curve: 'c',
      js: (x, v) => Math.log(x) / (v.a + 1),
      values: { a: 2 },
    },
    {
      cells: { f: 'f(t) := t^2 - 1', c: 'y = f(x) * f(2)' },
      sliders: [],
      curve: 'c',
      js: x => (Math.pow(x, 2) - 1) * (Math.pow(2, 2) - 1),
      values: {},
    },
  ];
  const range: [number, number] = [-3, 3];
  for (const { cells, sliders, curve, js, values } of cases) {
    const ctx = context();
    const input: CellInput[] = Object.entries(cells).map(([id, source]) =>
      sliders.includes(id) ? { id, source, slider: { min: 0, max: 10 } } : { id, source }
    );
    const { plan, program } = analyzeAndPlan(
      { cells: input, axes: ['x', 'y'], complex: 'z' },
      ctx
    ).value;
    const ev = createEvaluatorFromKernels(plan, referenceKernels(plan, program, ctx));
    const s = stageOf(plan, curve);
    const compare = (label: string, v: Record<string, number>, ids: readonly StageId[]) => {
      const got = ev.run(ids, { ranges: { [X]: range }, samples: 200 }).curves[s.id];
      const want = oldSamples(js, v, range, 200);
      t.equal(got.xs.length, want.xs.length, `${cells[curve]} ${label}: sample count`);
      const bad = [...want.ys].findIndex(
        (y, i) => !close(got.xs[i], want.xs[i]) || !close(got.ys[i], y)
      );
      t.equal(bad, -1, `${cells[curve]} ${label}: every sample matches`);
    };
    compare('at defaults', values, ev.all());
    for (const name of sliders) {
      const v = 1.75;
      compare(`after setUniform(${name}, ${v})`, { ...values, [name]: v }, [
        ...ev.setUniform(sym(`def:${name}`), v),
      ]);
    }
  }
  t.end();
});

test('evaluator: setUniform clamps a slider to its [min, max] (ticket 0302)', t => {
  // Codegen trusts the range: with a in [0, 10], sqrt(a) needs no guard.
  const { plan, ev } = evaluator({ a: ['a := 2', true], c: 'y = sqrt(a) * x' });
  const id = stageOf(plan, 'c').id;
  t.ok(ev.setUniform(sym('def:a'), -4).includes(id), 'a change re-runs the reader');
  t.equal(ev.value(sym('def:a')), 0, 'below min: clamped to min');
  t.deepEqual(ev.setUniform(sym('def:a'), -1), [], 'clamps to the value it has: no re-run');
  const rerun = ev.setUniform(sym('def:a'), 25);
  t.equal(ev.value(sym('def:a')), 10, 'above max: clamped to max');
  const c = ev.run(rerun, VIEW).curves[id];
  t.ok(close(c.ys[c.ys.length - 1], Math.sqrt(10) * 3), 'the kernel reads the clamped value');
  t.end();
});

/**
 * Generated kernels (ticket 0055) against the reference interpreter, at
 * defaults and after moving each slider; the field uniform bytes against
 * codegen's own `uniformLayout`.
 */
test('evaluator: slotsAt with the slots wanted computes only those and what they read (ticket 2512)', t => {
  const ctx = context();
  const program = {
    cells: [
      { id: 'a', source: 'a := 1', slider: { min: 0, max: 10 } },
      { id: 'k', source: 'k := 1', slider: { min: 0, max: 2 } },
      { id: 'L', source: 'L := [a, 2 * a, 3 * a]' },
      { id: 'P', source: '(L[k], a + 1)' },
      { id: 'q', source: 'q := a * 7' },
      { id: 'c', source: 'y = q * x' },
    ] as CellInput[],
    axes: ['x', 'y'],
    complex: 'z',
  };
  const compiled = compileProgram(program, ctx);
  t.deepEqual(
    compiled.diagnostics.filter(d => d.severity === 'error'),
    [],
    'compiles'
  );
  const ref = analyzeAndPlan(program, ctx).value;
  const evs = {
    compiled: createEvaluator(compiled.value, ctx),
    reference: createEvaluatorFromKernels(ref.plan, referenceKernels(ref.plan, ref.program, ctx)),
  };
  for (const [label, ev] of Object.entries(evs)) {
    const plan = label === 'compiled' ? compiled.value.plan : ref.plan;
    const { offsets } = slotLayout(plan);
    const points = plan.stages.find(s => s.kind === 'cpu-points');
    if (points?.kind !== 'cpu-points') throw new Error('no points');
    const p = points.points[0];
    if (!('x' in p) || p.x.kind !== 'slot' || p.y.kind !== 'slot') throw new Error('no slots');
    ev.run(ev.all(), VIEW);
    const at = new Map([
      [sym('def:a'), 3],
      [sym('def:k'), 2],
    ]);
    const whole = ev.slotsAt(at);
    const some = ev.slotsAt(at, [p.x.slot, p.y.slot]);
    t.equal(some[offsets[p.x.slot]], 9, `${label}: L[k] at a = 3, k = 2 reads L (3 * a)`);
    t.equal(some[offsets[p.y.slot]], 4, `${label}: a + 1 at a = 3`);
    t.equal(some[offsets[p.x.slot]], whole[offsets[p.x.slot]], `${label}: as the whole stage`);
    const unread = plan.slots.filter(
      s => s.source.kind === 'derived' && whole[offsets[s.id]] !== some[offsets[s.id]]
    );
    t.ok(
      unread.length > 0 && unread.every(s => some[offsets[s.id]] === ev.slots[offsets[s.id]]),
      `${label}: a slot the point does not read keeps its live value`
    );
  }
  t.end();
});

test('evaluator: the per-slot kernel holds only what a drag asks for (ticket 2734)', t => {
  const ctx = context();
  const compile = (cells: CellInput[]) => {
    const compiled = compileProgram({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
    const errors = compiled.diagnostics.filter(d => d.severity === 'error');
    if (errors.length > 0) throw new Error(errors[0].message);
    const { plan, code } = compiled.value;
    const stage = plan.stages.find(s => s.kind === 'cpu-uniforms');
    if (stage?.kind !== 'cpu-uniforms') throw new Error('no uniforms stage');
    const points = plan.stages.flatMap(s => (s.kind === 'cpu-points' ? s.points : []));
    const want = points.flatMap(p =>
      'x' in p ? [p.x, p.y].flatMap(v => (v.kind === 'slot' ? [v.slot] : [])) : []
    );
    const ev = createEvaluator(compiled.value, ctx);
    ev.run(ev.all(), VIEW);
    const kernel = code[stage.id];
    const select = kernel.kind === 'js' ? kernel.select : undefined;
    return { plan, stage, select, ev, want, ...slotLayout(plan) };
  };
  const a = { id: 'a', source: 'a := 1', slider: { min: 0, max: 10 } };

  // Slots nothing drags: curves read them, no point does.
  const curves = compile([
    a,
    { id: 'f', source: 'y = sin(a) * x' },
    { id: 'g', source: 'y = cos(a) + x' },
  ]);
  t.ok(curves.stage.computes.length > 1, 'a stage of several slots');
  t.equal(curves.select, undefined, 'no per-slot kernel where no point reads the stage');

  // A point beside them: blocks for its coordinates only.
  const one = compile([
    a,
    { id: 'f', source: 'y = sin(a) * x' },
    { id: 'g', source: 'y = cos(a) + x' },
    { id: 'P', source: '(a ** 2, a + 1)' },
  ]);
  t.deepEqual(
    one.select?.slots?.map(j => one.stage.computes[j].slot).sort(),
    [...one.want].sort(),
    'the kernel has the slots the point is'
  );
  t.equal(one.select?.source.match(/\$need\[/g)?.length, 2, 'and a block for each, no other');
  const at = new Map([[sym('def:a'), 3]]);
  const some = one.ev.slotsAt(at, one.want);
  t.deepEqual(
    one.want.map(s => some[one.offsets[s]]),
    [9, 4],
    'a trial computes them'
  );
  // A slot with no block is still computed when asked for: by the whole kernel.
  const other = one.stage.computes.find(c => !one.want.includes(c.slot))!.slot;
  const whole = one.ev.slotsAt(at);
  t.notEqual(whole[one.offsets[other]], one.ev.slots[one.offsets[other]], 'the slot moves with a');
  t.equal(
    one.ev.slotsAt(at, [other])[one.offsets[other]],
    whole[one.offsets[other]],
    'a slot the kernel has no block for is computed by the whole stage'
  );

  // A point that reads most of a long stage: the whole kernel, which
  // computes what the slots share once.
  const n = 80;
  const chain = compile([
    a,
    { id: 'L', source: `L := [sin(a * k) : k in 1..${n}]` },
    { id: 'S', source: `S := sum(L[k], k in 0..${n - 1})` },
    { id: 'P', source: '(S, a)' },
    { id: 'f', source: 'y = S * x' },
  ]);
  t.ok(chain.stage.computes.length > n, `a stage of ${chain.stage.computes.length} slots`);
  t.equal(chain.select, undefined, 'no blocks for a point that reads most of them');
  const trial = chain.ev.slotsAt(at, chain.want);
  const all = chain.ev.slotsAt(at);
  t.deepEqual(
    chain.want.map(s => trial[chain.offsets[s]]),
    chain.want.map(s => all[chain.offsets[s]]),
    'its trial is the whole stage'
  );
  t.ok(
    Math.abs(
      trial[chain.offsets[chain.want[0]]] -
        Array.from({ length: n }, (_, k) => Math.sin(3 * (k + 1))).reduce((x, y) => x + y, 0)
    ) < 1e-9,
    'and the sum at a = 3'
  );

  // Points along a long chain (ticket 2742), each a slot that reads the
  // one before: the far ones read hundreds of slots each, less than half
  // of the stage. A block for each was n² slots followed and n² lines of
  // kernel; past 512 slots a point is left to the whole kernel, and the
  // near ones keep their blocks.
  const m = 1400;
  const far = compile([
    a,
    ...Array.from({ length: m }, (_, k) => ({
      id: `c${k + 1}`,
      source: `c${k + 1} := sin(${k === 0 ? 'a' : `c${k}`}) + a`,
    })),
    ...Array.from({ length: m }, (_, k) => ({ id: `P${k + 1}`, source: `(${k}, c${k + 1})` })),
  ]);
  t.ok(far.stage.computes.length >= m, `a stage of ${far.stage.computes.length} slots`);
  const blocks = far.select?.slots?.length ?? 0;
  // Two slots a link: the points that read at most 512 of them, and what those read.
  t.ok(blocks >= 512 && blocks <= 1100, `${blocks} blocks: the near points', not the far ones'`);
  const last = far.want[far.want.length - 1];
  const moved = far.ev.slotsAt(at, [far.want[2], last]);
  const every = far.ev.slotsAt(at);
  t.equal(
    moved[far.offsets[far.want[2]]],
    every[far.offsets[far.want[2]]],
    'a near point by its block'
  );
  let v = 3;
  for (let k = 0; k < m; k++) v = Math.sin(v) + 3;
  t.ok(
    Math.abs(moved[far.offsets[last]] - v) < 1e-9,
    'and the far one, by the whole stage, is where the chain puts it at a = 3'
  );
  t.end();
});

test('createEvaluator(compileProgram(...)) agrees with referenceKernels (ticket 0302)', t => {
  const cases: { cells: Record<string, string>; sliders: string[] }[] = [
    {
      cells: { k: 'k := 3', d: 'd := 0.2', wave: 'y = exp(-d * x^2) * sin(k * x)' },
      sliders: ['k', 'd'],
    },
    { cells: { a: 'a := 2', c: 'y = log(x) / (a + 1)', g: 'x = a * cos(y)' }, sliders: ['a'] },
    { cells: { a: 'a := 1.5', c: 'y = abs(x + a * i)' }, sliders: ['a'] },
    {
      cells: { a: 'a := 0.5', f: '(z - a) / (z + a) * exp(i * a)', c: 'y = a * x' },
      sliders: ['a'],
    },
  ];
  for (const { cells, sliders } of cases) {
    const ctx = context();
    const input: CellInput[] = Object.entries(cells).map(([id, source]) =>
      sliders.includes(id) ? { id, source, slider: { min: 0, max: 10 } } : { id, source }
    );
    const program = { cells: input, axes: ['x', 'y'], complex: 'z' };
    const compiled = compileProgram(program, ctx);
    t.deepEqual(
      compiled.diagnostics.filter(d => d.severity === 'error'),
      [],
      'compiles'
    );
    const ev = createEvaluator(compiled.value, ctx);
    t.deepEqual(ev.diagnostics, [], 'every kernel instantiates');
    const ref = analyzeAndPlan(program, ctx).value;
    const refEv = createEvaluatorFromKernels(
      ref.plan,
      referenceKernels(ref.plan, ref.program, ctx)
    );
    const compare = (label: string, a: ReturnType<typeof ev.run>, b: ReturnType<typeof ev.run>) => {
      t.deepEqual(Object.keys(a.curves).sort(), Object.keys(b.curves).sort(), `${label}: curves`);
      for (const [id, c] of Object.entries(a.curves)) {
        const r = b.curves[id];
        const bad = [...c.ys].findIndex((y, i) => !close(c.xs[i], r.xs[i]) || !close(y, r.ys[i]));
        t.equal(bad, -1, `${label}: ${c.cellId} matches the reference`);
      }
      for (const [id, f] of Object.entries(a.fields)) {
        const code = compiled.value.code[id];
        if (code.kind !== 'wgsl' || !f.uniforms) continue;
        const f32 = new Float32Array(f.uniforms);
        const { offsets } = slotLayout(compiled.value.plan);
        for (const field of code.uniformLayout.fields) {
          const o = offsets[field.slot!];
          t.equal(f32[field.offset / 4], Math.fround(ev.slots[o]), `${label}: ${field.name}`);
          if (field.type === 'vec2<f32>') {
            t.equal(
              f32[field.offset / 4 + 1],
              Math.fround(ev.slots[o + 1]),
              `${label}: ${field.name}.y`
            );
          }
        }
      }
    };
    compare(Object.values(cells).join('; '), ev.run(ev.all(), VIEW), refEv.run(refEv.all(), VIEW));
    for (const name of sliders) {
      const v = 3.25;
      compare(
        `${name} = ${v}`,
        ev.run(ev.setUniform(sym(`def:${name}`), v), VIEW),
        refEv.run(refEv.setUniform(sym(`def:${name}`), v), VIEW)
      );
    }
  }
  t.end();
});

test('referenceKernels binds a family member as the generated kernels do (ticket 2089)', t => {
  const view = { ranges: { [X]: [0, 5], [Y]: [-2, 2] } as Record<SymbolId, [number, number]> };
  for (const c of ['y = sqrt(x - a)', 'y = if(x > a, sqrt(x - a))']) {
    const ctx = context();
    const program = {
      cells: [
        { id: 'a', source: 'a := { j : j in 1..3 }' },
        { id: 'c', source: c },
      ],
      axes: ['x', 'y'],
      complex: 'z',
    };
    const compiled = compileProgram(program, ctx);
    const ev = createEvaluator(compiled.value, ctx);
    const ref = analyzeAndPlan(program, ctx).value;
    const refEv = createEvaluatorFromKernels(
      ref.plan,
      referenceKernels(ref.plan, ref.program, ctx)
    );
    const [a] = Object.values(ev.run(ev.all(), view).curves);
    const [r] = Object.values(refEv.run(refEv.all(), view).curves);
    t.equal(r.xs.length, a.xs.length, `${c}: as many samples`);
    t.deepEqual(r.breakBefore, a.breakBefore, `${c}: three curves, joined the same way`);
    t.ok(a.breakBefore?.length === 2, `${c}: three curves`);
    const bad = [...a.ys].findIndex((y, i) => !close(a.xs[i], r.xs[i]) || !close(y, r.ys[i]));
    t.equal(bad, -1, `${c}: the same samples`);
    t.ok(
      [...r.ys].some(y => Number.isFinite(y)),
      `${c}: the reference draws`
    );
  }
  t.end();
});

/** A 640×480 plot of x ∈ [-5, 5], y ∈ [-5, 5], as sample-curve.test.ts assumes. */
const SCREEN = {
  ranges: { [X]: [-5, 5], [Y]: [-5, 5] } as Record<SymbolId, [number, number]>,
  pixels: { [X]: 640, [Y]: 480 } as Record<SymbolId, number>,
};

test('evaluator: with pixels, a curve is sampled adaptively over the 3× window (ticket 0301)', t => {
  const { plan, ev } = evaluator({ c: 'y = tan(x)' });
  const id = stageOf(plan, 'c').id;
  const c = ev.run([id], SCREEN).curves[id];
  t.deepEqual(c.window, [-15, 15], 'the window is three visible widths');
  // The same sampler, called as the plot's Function1DLayer does.
  const grid = sampleGrid(Math.tan, [-15, 15], CURVE_GRID_SAMPLES);
  const want = refineCurve(Math.tan, grid, {
    maxExtraEvals: CURVE_EXTRA_EVALS,
    pxPerX: 64,
    pxPerY: 48,
    yCenter: 0,
    ySpan: 10,
  });
  t.deepEqual([...c.xs], [...want.xs], 'xs point for point');
  t.deepEqual([...c.ys], [...want.ys], 'ys point for point');
  t.deepEqual(c.breakBefore, want.breakBefore, 'breaks');
  t.deepEqual(c.poles, want.poles, 'poles');
  t.equal(c.breakBefore!.length, 10, 'a break at each of the ten poles in the window');
  t.ok([...c.ys].every(Number.isFinite), 'adaptive ys are all finite');
  t.equal(c.grid!.xs.length, CURVE_GRID_SAMPLES, 'the grid comes back for the auto-fit');
  t.end();
});

test('evaluator: fit refines at the grid’s own scale; onViewChange then asks for a re-refine', t => {
  const { plan, ev } = evaluator({ c: 'y = 100 * sin(x)' });
  const id = stageOf(plan, 'c').id;
  const fitted = ev.run([id], { ...SCREEN, fit: [Y] }).curves[id];
  const grid = sampleGrid(x => 100 * Math.sin(x), [-15, 15], CURVE_GRID_SAMPLES);
  let lo = Infinity;
  let hi = -Infinity;
  grid.xs.forEach((x, i) => {
    if (x >= -5 && x <= 5) {
      lo = Math.min(lo, grid.ys[i]);
      hi = Math.max(hi, grid.ys[i]);
    }
  });
  const want = refineCurve(x => 100 * Math.sin(x), grid, {
    maxExtraEvals: CURVE_EXTRA_EVALS,
    pxPerX: 64,
    pxPerY: 480 / (hi - lo),
    yCenter: (lo + hi) / 2,
    ySpan: hi - lo,
  });
  t.deepEqual([...fitted.xs], [...want.xs], 'refined at the in-window grid range');
  // The view keeps y ∈ [-5, 5] (a pinned range): 20× off the provisional scale.
  t.deepEqual(ev.onViewChange(SCREEN), [id], 'the dependent span moved > 4×: re-run');
  ev.run([id], SCREEN);
  t.deepEqual(ev.onViewChange(SCREEN), [], 'then settled');
  t.end();
});

test('evaluator: onViewRest names the curves sampled for another view (2575)', t => {
  const { plan, ev } = evaluator({ c: 'y = sin(x)', d: 'x = cos(y)' });
  const c = stageOf(plan, 'c').id;
  const d = stageOf(plan, 'd').id;
  const view = (x: [number, number], y: [number, number] = [-5, 5], width = 640) => ({
    ranges: { [X]: x, [Y]: y } as Record<SymbolId, [number, number]>,
    pixels: { [X]: width, [Y]: 480 } as Record<SymbolId, number>,
  });
  const at = view([-5, 5]);
  ev.run([c, d], at);
  t.deepEqual(ev.onViewRest(at), [], 'the view they were sampled for');
  for (const [name, moved] of [
    ['a zoom by 1.5', view([-3.3, 3.3], [-3.3, 3.3])],
    ['a pan', view([-4, 6])],
    ['a wider plot', view([-5, 5], [-5, 5], 700)],
  ] as const) {
    t.deepEqual(ev.onViewChange(moved), [], `${name}: no run while the view moves`);
    t.deepEqual([...ev.onViewRest(moved)].sort(), [c, d].sort(), `${name}: both, at rest`);
  }
  const zoomed = view([-3.3, 3.3]);
  ev.run([c], zoomed);
  t.deepEqual(ev.onViewRest(zoomed), [d], 'the one sampled again is done');
  ev.run([c, d], { ...at, fit: [Y] });
  t.deepEqual(ev.onViewRest(at), [c], 'c was refined at the scale of its own values');
  t.end();
});

test('evaluator: onViewRest names a contour made for another view (2575)', async t => {
  await loadContour();
  const { plan, ev } = evaluator({ c: 'x^2 + y^2 = 4' });
  const c = stageOf(plan, 'c').id;
  const view = (x: [number, number]) => ({
    ranges: { [X]: x, [Y]: [-5, 5] } as Record<SymbolId, [number, number]>,
    pixels: { [X]: 640, [Y]: 480 } as Record<SymbolId, number>,
  });
  ev.run([c], view([-5, 5]));
  t.deepEqual(ev.onViewRest(view([-5, 5])), [], 'the view it was contoured for');
  t.deepEqual(ev.onViewChange(view([-4, 6])), [], 'a pan: no run while the view moves');
  t.deepEqual(ev.onViewRest(view([-4, 6])), [c], 'at rest');
  t.end();
});

test('evaluator: onViewChange is the window policy (tickets 0070, 0301)', t => {
  const { plan, ev } = evaluator({ c: 'y = sin(x)', d: 'x = cos(y)' });
  const c = stageOf(plan, 'c').id;
  const d = stageOf(plan, 'd').id;
  const view = (x: [number, number], y: [number, number] = [-5, 5]) => ({
    ranges: { [X]: x, [Y]: y } as Record<SymbolId, [number, number]>,
    pixels: SCREEN.pixels,
  });
  t.deepEqual([...ev.onViewChange(view([-5, 5]))].sort(), [c, d].sort(), 'never sampled: stale');
  ev.run([c, d], view([-5, 5]));
  t.deepEqual(ev.onViewChange(view([-5, 5])), [], 'the same view: nothing');
  t.deepEqual(ev.onViewChange(view([4, 14])), [], 'a pan inside the window: nothing');
  t.deepEqual(ev.onViewChange(view([6, 16])), [c], 'x leaves c’s window: c only');
  t.deepEqual(ev.onViewChange(view([-2.6, 2.6])), [], 'zoom in less than 2×: nothing');
  t.deepEqual(ev.onViewChange(view([-2, 2])), [c], 'zoom in 2.5× on x: c (d’s x span 0.4×: kept)');
  t.deepEqual(ev.onViewChange(view([-5, 5], [-11, 11])), [], 'y span 2.2×: nothing');
  t.deepEqual(
    [...ev.onViewChange(view([-5, 5], [-25, 25]))].sort(),
    [c, d].sort(),
    'y span 5×: c’s tolerances, and d’s window'
  );
  t.end();
});
