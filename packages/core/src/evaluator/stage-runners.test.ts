/**
 * Ticket 2839: each kind of stage is run by its own runner, here with no
 * evaluator: a compiled plan's stage and kernel, and slot values.
 */

import test from 'tape';
import type { CellInput } from '../analysis/input.js';
import type { Stage } from '../analysis/plan.js';
import type { SymbolId } from '../analysis/symbols.js';
import { compileProgram } from '../compiler/program.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { BakeRunner } from './bake-stage.js';
import { provideContour, ContourRunner } from './contour-stage.js';
import * as contourModule from './contour.js';
import { CURVE_GRID_SAMPLES, CurveRunner } from './curve-stage.js';
import { readDrawings, readPoints } from './listed-values.js';
import { instantiateKernels, type StageKernel } from './kernels.js';
import { SlotValues } from './slot-values.js';
import type { KernelOf, RunContext, StageOf } from './stage-runner.js';
import { startCounting, StageOutcomes } from './stage-outcomes.js';
import { createStepCounter } from './steps.js';
import { SweepRunner } from './sweep-stage.js';
import { UniformsRunner } from './uniforms-stage.js';
import { packLayout } from './pack-uniforms.js';
import type { ViewRanges } from './view-ranges.js';

provideContour(contourModule);
/** `slow` runs in JavaScript only, so a field that calls it reads a table. */
const registry = composeRegistry([
  {
    name: 'slow',
    priority: 100,
    operations: [
      {
        name: 'slow',
        signatures: [
          {
            argTypes: ['real'],
            returnType: 'real',
            targets: { 'js-runtime': { evaluate: (t: unknown) => Math.sin(t as number) } },
          },
        ],
      },
    ],
  },
]);
const X = 'axis:x' as SymbolId;
const Y = 'axis:y' as SymbolId;
const view = (x: [number, number], y: [number, number] = [-2, 2]): ViewRanges => ({
  ranges: { [X]: x, [Y]: y },
  pixels: { [X]: 400, [Y]: 300 },
});

/** The program's one stage of the kind, its kernel (when a kind is asked for), and slots at their defaults. */
function compiled<S extends Stage['kind'], K extends StageKernel['kind']>(
  kind: S,
  kernelKind: K | undefined,
  cells: CellInput[]
): { ctx: RunContext; stage: StageOf<S>; kernel: KernelOf<K> } {
  const { value, diagnostics } = compileProgram(
    { cells, axes: ['x', 'y'], complex: 'z' },
    { registry }
  );
  const errors = diagnostics.filter(d => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map(d => d.message).join('; '));
  const { plan } = value;
  const slots = new SlotValues(plan);
  const stage = plan.stages.find((s): s is StageOf<S> => s.kind === kind);
  const kernel = stage && instantiateKernels(value, registry).kernels[stage.id];
  if (!stage || (kernelKind && kernel?.kind !== kernelKind)) throw new Error(`no ${kind} stage`);
  return { ctx: { plan, slots }, stage, kernel: kernel as KernelOf<K> };
}

const slider = (id: string, value: number): CellInput => ({
  id,
  source: `${id} := ${value}`,
  slider: { min: 0, max: 10 },
});

test('2839: a curve runner samples, and says when a view has outgrown the samples', t => {
  const { ctx, stage, kernel } = compiled('cpu-sample-curve', 'sample', [
    { id: 'c', source: 'y = sin(x)' },
  ]);
  const runner = new CurveRunner(ctx);
  t.ok(runner.outgrown(stage, view([-1, 1])), 'never run: it has no samples');
  const { curve } = runner.run(stage, kernel, view([-1, 1]))!;
  t.ok(curve!.xs.length >= CURVE_GRID_SAMPLES, 'an adaptive grid');
  t.deepEqual(curve!.window, [-3, 3], 'three views wide');
  t.notOk(runner.outgrown(stage, view([0, 2])), 'a pan inside the window');
  t.ok(runner.sampledElsewhere(stage, view([0, 2])), 'which is not the view it was made for');
  t.ok(runner.outgrown(stage, view([2.5, 4.5])), 'a pan past it');
  t.ok(runner.outgrown(stage, view([-0.4, 0.4])), 'a zoom past the grid');
  t.equal(runner.run(stage, kernel, { ranges: {} }), undefined, 'no range: nothing to run over');

  const other = new CurveRunner(ctx);
  other.adopt(stage.id, runner.record(stage.id));
  t.notOk(other.outgrown(stage, view([0, 2])), 'another runner takes over from the record');
  other.adopt(stage.id, {});
  t.ok(other.outgrown(stage, view([0, 2])), 'and from an empty one, knows of no samples');
  t.end();
});

test('2839: a curve runner joins a family’s members, at the slots’ values', t => {
  const { ctx, stage, kernel } = compiled('cpu-sample-curve', 'sample', [
    slider('k', 2),
    { id: 'c', source: 'y = k * {1, 2, 3} + x^2' },
  ]);
  const { curve } = new CurveRunner(ctx).run(stage, kernel, {
    ranges: { [X]: [0, 1] },
    samples: 5,
  })!;
  t.deepEqual([...curve!.members!], [0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2]);
  t.deepEqual(
    [0, 5, 10].map(k => curve!.ys[k]),
    [2, 4, 6],
    'k times each member at x = 0'
  );
  t.end();
});

test('2839: a contour runner refines the view, and a margin around it once it is panned', t => {
  const { ctx, stage, kernel } = compiled('cpu-contour', 'plane', [
    { id: 'c', source: 'x^2 + y^2 = 1' },
  ]);
  const runner = new ContourRunner(ctx);
  t.ok(runner.outgrown(stage, view([-2, 2])), 'never run: it has no lines');
  const seen = runner.run(stage, kernel, { ...view([-2, 2]), trial: [stage.id] })!;
  t.ok(seen.trial && seen.contour!.xs.length > 0, 'a trial gives the lines');
  t.deepEqual(runner.record(stage.id), {}, 'and leaves no record');
  const { contour } = runner.run(stage, kernel, view([-2, 2]))!;
  t.ok(
    contour!.xs.every((x, k) => Math.abs(Math.hypot(x, contour!.ys[k]) - 1) < 1e-6),
    'on the circle'
  );
  t.deepEqual(contour!.window, { x: [-4, 4], y: [-4, 4] }, 'two views wide');
  t.notOk(runner.outgrown(stage, view([-2, 2])), 'the same view');
  t.ok(runner.outgrown(stage, view([3, 7])), 'a pan past the window');
  t.ok(runner.outgrown(stage, view([-0.5, 0.5])), 'a zoom past the grid');

  // As if refinement had stopped at the edge of the view.
  const { contoured } = runner.record(stage.id);
  runner.adopt(stage.id, {
    contoured: { ...contoured!, refined: { x: [-2, 2], y: [-2, 2] } },
  });
  t.ok(runner.outgrown(stage, view([-1.9, 2.1])), 'a pan out of what was refined');
  runner.run(stage, kernel, view([-1.9, 2.1]));
  t.deepEqual(runner.record(stage.id).contoured!.for, [], 'refined past the view: no view’s own');
  t.end();
});

test('2839: a bake runner tabulates its axis, again when a slot it reads moves', t => {
  const { ctx, stage, kernel } = compiled('cpu-bake-1d', 'sample', [
    slider('a', 2),
    { id: 'c', source: 'slow(a * x) + y' },
  ]);
  const runner = new BakeRunner(ctx);
  t.ok(runner.outgrown(stage, view([-1, 1])), 'never run: it has no table');
  const { bake } = runner.run(stage, kernel, view([-1, 1]))!;
  t.deepEqual(runner.window(stage.id), bake!.window, 'the window its reader packs');
  t.deepEqual(bake!.window, [-3, 3], 'three views wide');
  t.notOk(runner.outgrown(stage, view([0, 2])), 'a pan inside it');
  t.ok(runner.outgrown(stage, view([-0.4, 0.4])), 'a zoom past its resolution');
  t.equal(stage.reads.length, 1, 'it reads the slider');
  ctx.slots.values[ctx.slots.offsets[stage.reads[0]]] = 5;
  t.ok(runner.outgrown(stage, view([0, 2])), 'which has moved');
  t.end();
});

test('2839: a sweep runner keeps a curve’s samples while the slots are the same', t => {
  const { ctx, stage, kernel } = compiled('cpu-sample-sweep', 'sweep', [
    slider('k', 1),
    { id: 'c', source: '{(k * cos(t), sin(t)) : 0 <= t <= 6}' },
  ]);
  const runner = new SweepRunner(ctx);
  t.notOk(runner.outgrown(stage, view([-2, 2])), 'never run: there is nothing to refine');
  const first = runner.run(stage, kernel, view([-2, 2]))!.set!;
  t.equal(first.kind, 'lines');
  t.ok(first.evals > 0);
  t.equal(runner.run(stage, kernel, view([-2, 2]))!.set!.evals, 0, 'the same view: no call');
  t.ok(runner.outgrown(stage, view([0.999, 1.001], [-0.001, 0.001])), 'a deep zoom');

  const restore = runner.keep(stage.id);
  const { values, offsets } = ctx.slots;
  const k = offsets[ctx.plan.slots.find(s => s.source.kind === 'slider')!.id];
  values[k] = 2;
  t.ok(runner.run(stage, kernel, view([-2, 2]))!.set!.evals > 0, 'a slider: sampled again');
  values[k] = 1;
  restore();
  t.equal(runner.run(stage, kernel, view([-2, 2]))!.set!.evals, 0, 'put back as it was');
  runner.forget(stage.id);
  t.ok(runner.run(stage, kernel, view([-2, 2]))!.set!.evals > 0, 'or forgotten');

  t.equal(runner.beyond(stage.id, 'here'), 'here');
  t.equal(runner.beyond(stage.id, undefined), 'here', 'holds while the samples are kept');
  t.end();
});

test('2839: points and drawings written one by one are read from the slots', t => {
  const points = compiled('cpu-points', undefined, [
    slider('a', 2),
    { id: 'c', source: '{(a, 1), (0, a), (3, 4)}' },
  ]);
  const set = readPoints(points.stage, points.ctx.slots, x => Number(x === 3));
  t.deepEqual([...set.xs], [2, 0]);
  t.deepEqual([...set.ys], [1, 2], 'without the point `omit` leaves out');

  const drawings = compiled('cpu-drawings', undefined, [
    slider('a', 2),
    { id: 'c', source: 'circle((a, 1), 3)' },
  ]);
  t.deepEqual([...readDrawings(drawings.stage, drawings.ctx.slots).values], [2, 1, 3]);
  t.end();
});

test('2839: a uniforms runner computes only what reads `time`, until it is told to forget', t => {
  const { ctx, stage, kernel } = compiled('cpu-uniforms', 'uniforms', [
    slider('a', 2),
    { id: 'c', source: 'y = a^2 * x + sin(@time)' },
  ]);
  const calls: string[] = [];
  const counted: typeof kernel = {
    kind: 'uniforms',
    run: u => void (calls.push('all'), kernel.run(u)),
    frame: u => void (calls.push('frame'), kernel.frame?.(u)),
  };
  const runner = new UniformsRunner(ctx);
  runner.run(counted);
  t.ok(
    stage.computes.some(c => ctx.slots.at(c.slot) === 4),
    'a² is in its slot'
  );
  runner.run(counted);
  ctx.slots.set('def:a' as SymbolId, 3);
  runner.run(counted);
  runner.forget();
  runner.run(counted);
  t.deepEqual(calls, ['all', 'frame', 'all', 'all']);

  const trial = ctx.slots.values.slice();
  ctx.slots.set('def:a' as SymbolId, 5, trial);
  runner.runOn(stage, kernel, trial);
  t.ok(
    stage.computes.some(c => trial[ctx.slots.offsets[c.slot]] === 25),
    'at a trial position'
  );
  t.ok(
    stage.computes.some(c => ctx.slots.at(c.slot) === 9),
    'which the live slots do not see'
  );
  t.end();
});

test('2839: a run that spent its budget draws nothing, and says so until the next', t => {
  const { ctx, stage, kernel } = compiled('cpu-sample-curve', 'sample', [
    { id: 'c', source: 'y = {1, 2} * x' },
  ]);
  const outcomes = new StageOutcomes(ctx);
  const result = new CurveRunner(ctx).run(stage, kernel, view([-1, 1]))!;
  const steps = createStepCounter();
  t.equal(outcomes.settle(stage.id, result, steps, undefined), result, 'within it: as it is');
  t.deepEqual(outcomes.record(stage.id), {});

  steps.end(1234);
  const cut = outcomes.settle(stage.id, result, steps, 'here')!;
  t.equal(cut.curve!.xs.length, 0, 'past it: no points');
  t.deepEqual(outcomes.record(stage.id), { spent: 1234, beyond: 'here' });
  t.deepEqual(
    outcomes.overBudget().map(d => [d.cellId, d.message.includes('1234')]),
    [['c', true]]
  );

  const restore = outcomes.keep(stage.id);
  startCounting(steps);
  outcomes.settle(stage.id, { ...result, cut: { drawn: 2, of: 9 } }, steps, undefined);
  t.deepEqual(outcomes.cut('c'), { drawn: 2, of: 9 }, 'a family’s own cut');
  t.deepEqual(outcomes.overBudget(), []);
  restore();
  t.deepEqual(outcomes.record(stage.id), { spent: 1234, beyond: 'here' }, 'put back');
  t.end();
});

test('2839: a GPU stage’s uniforms, packed as its layout says', t => {
  const { ctx, stage } = compiled('gpu-field', undefined, [
    slider('a', 2),
    { id: 'c', source: 'sin(a * x) * y' },
  ]);
  const [slot] = stage.uniforms;
  const pack = () =>
    packLayout(
      {
        size: 16,
        fields: [
          { name: 'a', offset: 0, type: 'f32', slot },
          { name: 'w', offset: 8, type: 'vec2<f32>', bake: 'table' },
        ],
      } as never,
      ctx.slots,
      id => (id === 'table' ? [-3, 3] : undefined)
    );
  t.deepEqual([...new Float32Array(pack())], [2, 0, -3, 3]);
  ctx.slots.write(slot, NaN);
  t.ok(Number.isFinite(new Float32Array(pack())[0]), 'not real: a marker, for WGSL has no `NaN`');
  t.end();
});
