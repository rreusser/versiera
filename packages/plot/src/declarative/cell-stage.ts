/** A cell's stage of the compiled program, as its layer takes it. */

import {
  slotLayout,
  stageScreen,
  type Drawable,
  type Plan,
  type SlotId,
  type Stage,
  type StageId,
} from '@versiera/core/analysis';
import type { CompiledPlan, Evaluator } from '@versiera/core/evaluator';
import type { EvaluationClient } from '@versiera/core/worker';
import type { CellStage } from './layer.js';

/**
 * What a stage holds that is no constant of its picture: its own names,
 * what makes it run, the slots it reads (their values are in the key), and
 * the nodes it computes, whose ids change with any other cell's text and
 * whose code is in the key.
 */
const NOT_CONSTANTS: ReadonlySet<string> = new Set([
  ...['id', 'cellId', 'triggers', 'reads', 'uniforms'],
  ...['expr', 'element', 'attributes', 'fill', 'omit', 'lifted'],
]);

/**
 * The constants of a stage's picture that live in the plan, not in code
 * (ticket 0547): a sweep's ranges (`n in 1..5..1` and `n in 1..5..0.5`
 * compile to the same kernel), the members a family is drawn over, a
 * listed set's points, a drawing's items, a shader's constants (D31 S2).
 * Everything the stage holds but `NOT_CONSTANTS`, so a constant it gains
 * is in the key without being named here (ticket 2562).
 */
function stageConstants(stage: CellStage['stage']): string {
  // A field's are all in its module's text.
  if (stage.kind === 'gpu-field') return '';
  const rest: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(stage)) {
    if (!NOT_CONSTANTS.has(name)) rest[name] = value;
  }
  if (stage.kind === 'cpu-sample-sweep') {
    const { drawing, flow } = stage;
    if (drawing) {
      const { positions: _positions, reals: _reals, holes: _holes, ...written } = drawing;
      rest.drawing = written;
    }
    if (flow) {
      const { field: _field, begin: _begin, project: _project, ...written } = flow;
      rest.flow = written;
    }
  }
  return JSON.stringify(rest);
}

interface PlanIndex {
  stages: ReadonlyMap<StageId, Stage>;
  /** Where each slot is in the evaluator's array, and which take two entries. */
  offsets: Readonly<Record<SlotId, number>>;
  complex: ReadonlySet<SlotId>;
}
const indexes = new WeakMap<Plan, PlanIndex>();

/** A plan's stages and slots by id, made once: a slider remakes the stage of every cell it moves. */
function planIndex(plan: Plan): PlanIndex {
  let index = indexes.get(plan);
  if (!index) {
    index = {
      stages: new Map(plan.stages.map(s => [s.id, s])),
      offsets: slotLayout(plan).offsets,
      complex: new Set(plan.slots.filter(s => s.type === 'complex').map(s => s.id)),
    };
    indexes.set(plan, index);
  }
  return index;
}

/**
 * A cell's `CellStage` on the current evaluator. Its key is the stage's
 * generated code, the values of the slots it reads and the colors its
 * output is colored by, so a layer can tell a recompile that changes
 * nothing from one that does.
 */
export function cellStage(
  evaluator: Evaluator,
  client: EvaluationClient,
  compiled: CompiledPlan,
  stageId: StageId,
  drawable: Drawable
): CellStage {
  const plan = compiled.plan;
  const { stages, offsets, complex } = planIndex(plan);
  const stage = stages.get(stageId)!;
  const code = compiled.code[stageId];
  const reads =
    stage.kind === 'gpu-field' || stage.kind === 'gpu-shader' ? stage.uniforms : stage.reads;
  const values = reads.map(slot => {
    const o = offsets[slot];
    return complex.has(slot)
      ? `${evaluator.slots[o]},${evaluator.slots[o + 1]}`
      : `${evaluator.slots[o]}`;
  });
  // A curve's display attributes (ticket 0065) are part of its picture.
  const attributes =
    code?.kind === 'js' && code.attributes
      ? code.attributes.map(a => `\u0000${a.property}=${a.source}`).join('')
      : '';
  const fill = compiled.fills?.[stageId];
  const text =
    (code === undefined ? '' : code.kind === 'js' ? code.source + attributes : code.module) +
    (fill ? `\u0000${fill.module}` : '');
  const shape = stageConstants(stage);
  // A color per sample (ticket 1315) is computed from the output when it
  // is uploaded: its tree (a map's name, a `color(s)` constant) and its
  // fitted calls' written ends are part of the picture (ticket 2066).
  const fits = ('cellId' in stage ? plan.fits?.[stage.cellId] : undefined) ?? [];
  const display = 'cellId' in stage ? plan.display[stage.cellId] : undefined;
  const colors = display
    ? Object.keys(display)
        .sort()
        .flatMap(property => {
          const p = display[property];
          return p.kind === 'color' && p.rate === 'sample'
            ? [`${property}=${JSON.stringify(p.tree)}`]
            : [];
        })
    : [];
  const colorKey =
    colors.length > 0 ? `\u0000${colors.join('\u0000')}\u0000${JSON.stringify(fits)}` : '';
  return {
    evaluator,
    client,
    stage,
    code,
    drawable,
    axes: plan.axes,
    screen: stageScreen(stage, plan),
    fits,
    ...(fill ? { fill } : {}),
    key: `${shape}\u0000${text}\u0000${values.join(';')}${colorKey}`,
  };
}
