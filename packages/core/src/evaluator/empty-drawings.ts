/**
 * Why a cell draws nothing at the slots' values now: a value that is not
 * real, a range that never ends, lists that do not pair.
 */

import type { Diagnostic } from '../analysis/input.js';
import type { Plan, SlotId, Stage, ValuePlan } from '../analysis/plan.js';
import { nameOf, formatValue, type SlotValues } from './slot-values.js';
import type { RunContext } from './stage-runner.js';

/** ` at a = 1, b = 2`, or nothing. */
const where = (values: string): string => (values ? ` at ${values}` : '');

/** The cells that draw nothing now, each with the value or the range to blame. */
export function emptyDrawings(
  { plan, slots }: RunContext,
  /** The shared values were not all computed: a `NaN` is then not said to be not real. */
  sharedSpent: boolean
): Diagnostic[] {
  return [...(sharedSpent ? [] : notReal(plan, slots)), ...endlessRanges(plan, slots)];
}

function notReal(plan: Plan, slots: SlotValues): Diagnostic[] {
  return Object.values(plan.cells).flatMap((cell): Diagnostic[] => {
    const empty = (cell.emptiedBy ?? []).find(e => Number.isNaN(slots.at(e.slot)));
    if (!empty) return [];
    const what = empty.sources.map(t => `\`${t}\``).join(' or ');
    return [
      {
        severity: 'warning',
        phase: 'plan',
        message: `draws nothing: ${what} is not real${where(slots.describe(empty.reads))}`,
        code: 'draws-nothing-now',
        cellId: cell.cellId,
      },
    ];
  });
}

/**
 * Ranges that never reach their end now (D53 §2, ticket 1370). A step that
 * folds to 0 is an elaboration error; this is one that a slider sets.
 */
function endlessRanges(plan: Plan, slots: SlotValues): Diagnostic[] {
  const source = new Map(plan.slots.map(s => [s.id, s.source]));
  const isZero = (v: ValuePlan) =>
    v.kind === 'constant'
      ? v.value === 0
      : source.get(v.slot)?.kind !== 'member' && slots.at(v.slot) === 0;
  /** "the range's step `h` is 0", or "… `h - 1` is 0 at h = 1". */
  const zeroStep = (slot: SlotId): string => {
    const from = source.get(slot);
    if (from?.kind === 'slider' || from?.kind === 'host') {
      return `the range's step \`${nameOf(from.symbol)}\` is 0`;
    }
    if (from?.kind !== 'derived') return "a range's step is 0";
    const text = plan.nodes[from.node]?.text;
    return `${text ? `the range's step \`${text}\`` : "a range's step"} is 0${where(slots.describe(from.reads))}`;
  };
  const stepsByCell = new Map<string, ValuePlan[]>();
  const addSteps = (cellId: string, steps: readonly ValuePlan[]) =>
    stepsByCell.set(cellId, [...(stepsByCell.get(cellId) ?? []), ...steps]);
  for (const stage of plan.stages) if ('cellId' in stage) addSteps(stage.cellId, stepsOf(stage));
  // A sum's or product's step (ticket 1948) is the cell's, not a stage's.
  for (const cell of Object.values(plan.cells)) {
    if (cell.reduceSteps) addSteps(cell.cellId, cell.reduceSteps);
  }
  /** By cell, what stops its range from ending. */
  const endless = new Map<string, string>();
  for (const [cellId, steps] of stepsByCell) {
    const zero = steps.find(isZero);
    if (zero === undefined) continue;
    const what = zero.kind === 'slot' ? zeroStep(zero.slot) : "a range's step is 0";
    endless.set(cellId, `${what}, so the range never reaches its end`);
  }
  // A range inside a collection (`y = x + {1..3..h}`) runs over its
  // members' places, so its step is only in how many there are.
  for (const stage of plan.stages) {
    if (!('cellId' in stage) || endless.has(stage.cellId)) continue;
    if (rangeEndsOf(stage).some(v => v.kind === 'slot' && slots.at(v.slot) === Infinity)) {
      endless.set(
        stage.cellId,
        'a range never reaches its end, because its step is 0 or its end is infinite'
      );
    }
  }
  return [...endless].map(([cellId, why]) => ({
    severity: 'error',
    phase: 'plan',
    message: `draws nothing: ${why}`,
    code: 'zero-step',
    cellId,
  }));
}

/**
 * A stage's range steps (D53 §2, ticket 1370): a slot a slider moves, or
 * a constant that elaboration could not fold (a named constant, `h := 0`).
 */
function stepsOf(stage: Stage): ValuePlan[] {
  const out: ValuePlan[] = [];
  if (stage.kind === 'cpu-sample-sweep') {
    for (const p of stage.parameters) {
      if (!p.continuous && !p.values && p.step) out.push(p.step);
    }
  }
  if (stage.kind === 'cpu-sample-curve' || stage.kind === 'cpu-contour') {
    for (const b of stage.family?.bindings ?? []) {
      if (b.kind === 'stepped') out.push(b.step);
    }
  }
  return out;
}

/** The ends of a stage's stepped ranges. */
function rangeEndsOf(stage: Stage): ValuePlan[] {
  if (stage.kind === 'cpu-sample-sweep') {
    return stage.parameters.flatMap(p => (p.continuous || p.values ? [] : [p.end]));
  }
  if (stage.kind === 'cpu-sample-curve' || stage.kind === 'cpu-contour') {
    return (stage.family?.bindings ?? []).flatMap(b => (b.kind === 'stepped' ? [b.end] : []));
  }
  return [];
}

/** The cells that pair lists whose lengths differ now. */
export function pairedLengths({ plan, slots }: RunContext): Diagnostic[] {
  return Object.values(plan.cells).flatMap((cell): Diagnostic[] => {
    const paired = cell.pairedLengths;
    if (!paired) return [];
    const lengths = paired.lists.map(l =>
      l.length.kind === 'constant' ? l.length.value : slots.at(l.length.slot)
    );
    if (lengths.every(n => n === lengths[0])) return [];
    const each = paired.lists.map((l, j) => `\`${l.name}\` has ${formatValue(lengths[j])}`);
    return [
      {
        severity: 'error',
        phase: 'type',
        message:
          `\`${paired.text}\` pairs lists of different lengths` +
          `${where(slots.describe(paired.reads))} (${each.join(', ')}), ` +
          'so nothing is drawn; give them the same length',
        code: 'lengths-differ',
        cellId: cell.cellId,
        ...(paired.range ? { range: [paired.range[0], paired.range[1]] } : {}),
      },
    ];
  });
}
