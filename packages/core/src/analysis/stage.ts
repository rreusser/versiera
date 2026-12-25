/**
 * Phase 10: stage (docs/compiler.md §2.10, ADR D29 O3, O5).
 *
 * Cuts the folded, drawn program into a `Plan`: the CPU and GPU stages
 * that compute each drawing, the uniform slots they read, and what
 * re-runs each one. A pure graph cut over the annotations: rate says what
 * is hoisted and what triggers a stage, capability says where it can run.
 *
 * In order: every cell's stages are drafted (`stage-drafts.ts`), then its
 * display properties (`stage-display.ts`), hoisting slots on the way
 * (`stage-slots.ts`); then the slots are named, and the stages made
 * (`stage-build.ts`).
 *
 * Per drawn cell:
 *
 * 1. **Hoist uniforms.** Every maximal uniform subtree of the cell's
 *    expression becomes a slot (O5). A bare slider or host `ref` is its
 *    own slot (`u_a`, `u_time`), written straight from `setValue` or the
 *    host loop. Any other uniform subtree is a `derived` slot (`u_d0`),
 *    computed by the program's single `cpu-uniforms` stage; equal subtrees
 *    (same hash) share one. The walk goes through refs to sample-rate
 *    definitions into their bodies, which is where their uniforms are.
 *    A boolean uniform (`a > 1`) is not a slot (slots are ℝ or ℂ); its
 *    numeric uniform children are.
 * 2. **Curve** (`explicit-curve`): one `cpu-sample-curve` stage, whatever
 *    the expression's capability, provided it can run on `js`. Triggers:
 *    `uniform` on the sliders and host values it reads, `view` on its
 *    independent axis.
 * 3. **Field** (`complex-field`, `scalar-field`): one `gpu-field` stage.
 *    A per-sample subtree with no WGSL implementation is baked (ticket
 *    0059): the maximal such subtree that is real, `js`-capable and
 *    depends on one axis becomes a `cpu-bake-1d` stage before the field,
 *    and the shader samples its lookup texture. One that depends on both
 *    axes (or is not real) is a `plan` error naming the function, and the
 *    cell draws nothing. Triggers: `uniform` on its reads and `view` on
 *    both axes, both redraw-only; a bake's are `view` on its axis and
 *    `uniform` on its own reads.
 * 4. Any stage that reads `time` also gets a `frame` trigger, and
 *    `Plan.continuous` is true.
 * 5. **Implicit curve** (`implicit-curve`, ticket 0073): one `cpu-contour`
 *    stage over the drawable's synthesized `left − right`, provided it can
 *    run on `js` (it is contoured on the CPU). Triggers: `uniform` on its
 *    reads and `view` on both axes.
 *
 * 6. **Point** and finite **point set** (ticket 0077): one
 *    `cpu-points` stage with nothing to compile. Each coordinate is a
 *    constant or a uniform slot, so a slider moves the point with no new
 *    plan; a derived one comes from the `cpu-uniforms` stage, which the
 *    cell then lists first. Triggers: `uniform` on what the points read.
 * 7. **Set-builder** (`point-set` with parameters, `parametric-curve`,
 *    `parametric-region`):
 *    one `cpu-sample-sweep` stage over the element, its
 *    ranges' ends as constants or slots. Triggers: `uniform` on what the
 *    element and the ranges read, never `view`: a parameter's range does
 *    not move when the view pans.
 * 8. **Drawing** (D34, ticket 0465): one drawing or a finite set of them
 *    is one `cpu-drawings` stage with nothing to compile, its arguments
 *    constants or slots as a point's are (step 6). A set-builder of
 *    drawings is a `cpu-sample-sweep` stage whose kernel writes every
 *    argument of the element (`drawings` output); `polygon(S)` over a
 *    set-builder is a sweep whose points are the vertices (`vertices`).
 *
 * Constant nodes appear in no stage's work: `fold` already made every
 * maximal constant subtree a literal inside the expression that uses it.
 *
 * It replaced the old planner's per-cell strategy selection, which
 * ticket 0060 deleted. What the planner chose for the docs corpus and its
 * test inputs is recorded, and `stage-recorded.test.ts` compares against
 * it, naming each intended difference.
 */

import { blocked } from './blocked.js';
import type { Capable } from './capability.js';
import type { ValueShape } from './cell-value.js';
import type { DrawnProgram } from './drawable.js';
import { emptiedByOf } from './emptied-by.js';
import type { Diagnostic, PhaseResult, SourceRange } from './input.js';
import { checkProgramLists, children, definitionBody, walkNodes, type Node } from './ir.js';
import { editablePlans } from './live-cells.js';
import type { CellPlan, Plan, Stage, ValueTree } from './plan.js';
import { planNodes } from './plan-nodes.js';
import { readsOf } from './rate.js';
import { StageBuilder } from './stage-build.js';
import { displayReads, draftDisplay, planDisplay, planFits } from './stage-display.js';
import { draftDrawings, type StageDraft, type Staging } from './stage-drafts.js';
import { SlotDrafts, symbolKey, type Slots, type ValueDraft } from './stage-slots.js';
import { symbolId, type SymbolId, type SymbolTable } from './symbols.js';
import { VIEW_HOSTS } from './view.js';

export function stage(program: DrawnProgram, shape?: ValueShape): PhaseResult<Plan> {
  const { symbols } = program;
  // Ticket 2736: a list where none may be is an error here, not a slot.
  checkProgramLists(program);
  const axes = viewAxes(symbols);
  const time = timeSymbol(symbols);
  const diagnostics: Diagnostic[] = [];
  const hoisting = new SlotDrafts(program);
  const staging: Staging = { program, slots: hoisting, diagnostics };

  const value = shape && draftValue(staging, shape);
  const drafts = draftDrawings(staging);
  const display = draftDisplay(staging, drafts.stages);
  const lengths = draftLengths(staging);
  const steps = draftSteps(staging, drafts.stages);

  const slots = hoisting.name(drafts.stages.flatMap(memberSymbols));
  const builder = new StageBuilder(program, slots, display, axes, time);
  builder.build(drafts);
  const { stages } = builder;
  const hoisted = slots.hoisted();
  const anchored = readWindow(stages);

  const cells: Record<string, CellPlan> = {};
  for (const [cellId, drawn] of program.drawings) {
    // Which properties are defaults is said by `Plan.display` (ticket 2062).
    const { defaulted: _defaulted, ...drawing } = drawn;
    const own = builder.stagesOf(cellId);
    const emptiedBy = emptiedByOf(drawing.drawable, program, hoisted);
    const paired = lengths.get(cellId);
    const zeroSteps = steps.get(cellId);
    cells[cellId] = {
      cellId,
      drawing,
      stages: [...own],
      ...(emptiedBy.length > 0 ? { emptiedBy } : {}),
      ...(zeroSteps ? { reduceSteps: zeroSteps.map(v => slots.value(v)) } : {}),
      ...(paired ? { pairedLengths: lengthsPlan(paired, slots) } : {}),
      ...(own.some(id => anchored.has(id)) ? { anchored: true as const } : {}),
    };
  }
  const fits = planFits(display, slots);
  const editables = editablePlans(program);

  return {
    value: {
      version: 1,
      axes,
      slots: slots.all,
      stages,
      cells,
      display: planDisplay(display, slots, id => builder.displayStageOf(id), program.drawings),
      hoisted,
      ...(value ? { value: valueTree(value, slots) } : {}),
      ...(Object.keys(fits).length > 0 ? { fits } : {}),
      ...(Object.keys(editables).length > 0 ? { editables } : {}),
      ...(program.texts ? { texts: program.texts } : {}),
      // A display value that is `time` itself is a slot no stage reads.
      continuous:
        stages.some(s => s.triggers.some(t => t.kind === 'frame')) ||
        (time !== undefined && displayReads(display, symbolKey(time))),
      nodes: planNodes(program),
    },
    diagnostics,
  };
}

function viewAxes(symbols: SymbolTable): SymbolId[] {
  return symbols
    .all()
    .flatMap(s => (s.kind === 'axis' && s.cellId === undefined ? [s] : []))
    .sort((a, b) => a.index - b.index)
    .map(s => s.id);
}

function timeSymbol(symbols: SymbolTable): SymbolId | undefined {
  return symbols.all().find(s => s.kind === 'host' && s.name === 'time')?.id;
}

/** A family's parameters (ticket 1346): slots its stage writes per member. */
function memberSymbols(draft: StageDraft): readonly SymbolId[] {
  if (draft.kind !== 'curve' && draft.kind !== 'contour') return [];
  return (draft.family ?? []).flatMap(b => (b.kind === 'stepped' ? [b.symbol] : b.symbols));
}

/** `Plan.value` before ids (ticket 2826). */
type TreeDraft = ValueDraft | { kind: 'tuple' | 'list' | 'set'; items: readonly TreeDraft[] };

/** The value of the cell the caller asked for, or undefined where a number of it has none. */
function draftValue(staging: Staging, shape: ValueShape): TreeDraft | undefined {
  const { program, slots, diagnostics } = staging;
  if (shape.kind === 'string') return undefined;
  if (shape.kind !== 'number') {
    const items = shape.items.map(s => draftValue(staging, s));
    return items.every(i => i !== undefined) ? { kind: shape.kind, items } : undefined;
  }
  const node = program.definitions.get(shape.symbol);
  if (!node) return undefined;
  if (node.op === 'literal' && typeof node.value === 'boolean') {
    return { kind: 'constant', value: Number(node.value) };
  }
  if (!node.ann.capability.targets.includes('js')) {
    diagnostics.push(blocked(node.origin.cellId, node, 'js', 'this value needs it there', program));
    return undefined;
  }
  return slots.value(node);
}

function valueTree(draft: TreeDraft, slots: Slots): ValueTree {
  return 'items' in draft
    ? { kind: draft.kind, items: draft.items.map(d => valueTree(d, slots)) }
    : slots.value(draft);
}

/**
 * Paired lists whose lengths follow sliders (ticket 1382): each length
 * a constant or a slot, so the evaluator can say where they differ.
 */
interface LengthsDraft {
  text: string;
  range?: SourceRange;
  lists: { name: string; count: number | string }[];
  reads: Set<SymbolId>;
}

function draftLengths({ program, slots }: Staging): Map<string, LengthsDraft> {
  const out = new Map<string, LengthsDraft>();
  for (const [id, stmt] of program.cells) {
    const lengths =
      stmt.form === 'points' || stmt.form === 'drawing'
        ? stmt.lengths
        : stmt.form === 'relation' || stmt.form === 'expression'
          ? stmt.family?.lengths
          : undefined;
    if (!lengths || !program.drawings.has(id)) continue;
    if (lengths.lists.some(l => l.count.ann.rate.kind === 'sample')) continue;
    const reads = new Set<SymbolId>();
    const lists = lengths.lists.map(({ name, count }) => {
      if (count.op === 'literal' && typeof count.value === 'number') {
        return { name, count: count.value };
      }
      for (const r of readsOf(count.ann.rate)) reads.add(r);
      return { name, count: slots.hoist(count) };
    });
    if (lists.every(l => typeof l.count === 'number')) continue;
    out.set(id, {
      text: lengths.text,
      ...(lengths.range ? { range: lengths.range } : {}),
      lists,
      reads,
    });
  }
  return out;
}

function lengthsPlan(draft: LengthsDraft, slots: Slots): CellPlan['pairedLengths'] {
  return {
    text: draft.text,
    ...(draft.range ? { range: draft.range } : {}),
    lists: draft.lists.map(({ name, count }) => ({
      name,
      length:
        typeof count === 'number'
          ? { kind: 'constant' as const, value: count }
          : { kind: 'slot' as const, slot: slots.id(count) },
    })),
    reads: [...draft.reads].sort(),
  };
}

/**
 * The steps of the sums and products a drawn cell reads (D53 §2, ticket
 * 1948): a step that is 0 only once evaluated (a slider, a named
 * constant) leaves the sum `NaN`, and the evaluator says why. A step
 * already in a slot is read from it; one inside a larger uniform value
 * gets a derived slot of its own, which no stage's kernel reads.
 */
function draftSteps(
  { program, slots }: Staging,
  drafts: readonly StageDraft[]
): Map<string, ValueDraft[]> {
  const out = new Map<string, ValueDraft[]>();
  for (const draft of drafts) {
    const steps: ValueDraft[] = [];
    walkNodes(computedBy(draft, program), node => {
      if (node.op === 'reduce' && node.bounds.length === 3) {
        const step = node.bounds[2];
        if (step.op === 'literal') {
          if (step.value === 0) steps.push({ kind: 'constant', value: 0 });
        } else if (
          step.ann.rate.kind === 'uniform' &&
          step.ann.type !== 'boolean' &&
          slots.canHoist(step)
        ) {
          const key = slots.hoist(step);
          if (!steps.some(s => s.kind === 'key' && s.key === key)) steps.push({ kind: 'key', key });
        }
      }
      const body = definitionBody(node, program);
      return body ? [body] : children(node);
    });
    if (steps.length > 0) {
      out.set(draft.cellId, [...(out.get(draft.cellId) ?? []), ...steps]);
    }
  }
  return out;
}

/** The roots a stage computes, its display properties aside. */
function computedBy(draft: StageDraft, program: DrawnProgram): readonly Node<Capable>[] {
  if (draft.kind === 'shader') return [];
  if (draft.kind !== 'sweep') return [draft.expr];
  return [...draft.nodes, ...(draft.flow?.field ?? []).map(id => program.node(id))];
}

/**
 * The stages a change of the window's corners re-runs, whose cells it
 * places (D50 F6, ticket 1301). Not `cpu-uniforms` (ticket 2504): it
 * computes every named value at once, so its triggers are the union of
 * theirs, and a cell that reads `B` is not placed by the window because
 * some other cell reads `view(0, 1)`. A cell's own stages carry the window
 * whenever a value they read does.
 */
function readWindow(stages: readonly Stage[]): ReadonlySet<string> {
  const corners = new Set(VIEW_HOSTS.map(name => symbolId(`host:${name}`) as SymbolId));
  return new Set(
    stages
      .filter(
        s =>
          s.kind !== 'cpu-uniforms' &&
          s.triggers.some(tr => tr.kind === 'uniform' && tr.symbols.some(x => corners.has(x)))
      )
      .map(s => s.id)
  );
}
