/**
 * Ticket 0054: on every docs example, the analysis layer's `stage`
 * (docs/compiler.md §2.10) runs each cell where the old planner ran it:
 *
 * - a complex field the planner compiles to `wgsl` (its per-cell target,
 *   ticket 0036) is one `gpu-field` stage reading the same sliders, under
 *   the same slot ids when no derived slot is involved;
 * - an explicit curve the planner precomputes on the CPU is one
 *   `cpu-sample-curve` stage over the same independent axis;
 * - a cell that draws nothing has no stage, and fails in both pipelines
 *   or in neither, by an error diagnostic of its own (each cell of a
 *   definition cycle has one: ticket 0282).
 *
 * Intended differences, reported as comments: a scalar field is a
 * `gpu-field` stage (the planner chose `cpu-precompute`; no renderer
 * either way until ticket 0074), an implicit curve is a `cpu-contour`
 * stage (ticket 0073), and a uniform subtree other than a bare slider is a
 * derived slot computed on the CPU (O5). The planner's own test inputs get
 * the same comparison in packages/core
 * (analysis/stage-recorded.test.ts).
 *
 * Ticket 0060 deleted the planner: its side is `recorded/stages.json`
 * (see `recorded.ts`).
 *
 * Each plan is also checked against the ticket's acceptance: it survives a
 * JSON round trip, no stage evaluates a constant node, and every trigger
 * is `uniform`, `view` or `frame` (never a recompile).
 */

import test from 'tape';
import { OperationRegistry, createBuiltinRealLibrary, createComplexLibrary } from '@versiera/core';
import {
  analyzeAndPlan,
  children,
  type Capable,
  type CellInput,
  type DrawnProgram,
  type Node,
  type NodeId,
  type Plan,
  type Stage,
  type SymbolId,
  sweepComponents,
} from '@versiera/core/analysis';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { parsePlotSpec } from '@versiera/plot';
import { isShaderCell, isTextCell, identifyCells } from '@versiera/plot/internals';
import { corpusFiles } from './corpus-files.js';
import { loadRecorded } from './recorded.js';

type Summary =
  | { stage: 'none' | 'error' }
  /** Anything else either pipeline chose: never equal to the other's. */
  | { stage: 'unexpected'; detail: string }
  | { stage: 'cpu-sample-curve'; independent: string }
  | { stage: 'gpu-field'; valueType: 'real' | 'complex' | 'boolean'; sliders: string[] }
  | { stage: 'cpu-contour' };

/** What the planner decided for a cell, and its shader's uniform slots. */
interface Recorded {
  summary: Summary | 'scalar-field' | 'implicit-curve';
  slots: string[];
}

const RECORDED = loadRecorded<Recorded>('stages');

function newSummary(
  plan: Plan,
  program: DrawnProgram,
  id: string,
  hasError: boolean
): { summary: Summary; stage?: Stage } {
  const cell = plan.cells[id];
  if (!cell || cell.stages.length === 0) {
    // A cell fails by its own diagnostics only (ticket 0282).
    return { summary: { stage: hasError ? 'error' : 'none' } };
  }
  const stage = plan.stages.find(s => s.id === cell.stages[0])!;
  const name = (s: SymbolId) => program.symbols.get(s).name;
  switch (stage.kind) {
    case 'cpu-sample-curve':
      return { summary: { stage: stage.kind, independent: name(stage.independent) }, stage };
    case 'cpu-contour':
      return { summary: { stage: stage.kind }, stage };
    case 'gpu-field': {
      const sliders = stage.triggers
        .flatMap(t => (t.kind === 'uniform' ? t.symbols : []))
        .filter(s => {
          const sym = program.symbols.get(s);
          return sym.kind === 'definition' && sym.slider !== undefined;
        })
        .map(name)
        .sort();
      return { summary: { stage: stage.kind, valueType: stage.valueType, sliders }, stage };
    }
    default:
      return { summary: { stage: 'unexpected', detail: stage.kind } };
  }
}

/** The nodes a stage evaluates at run time: through definition refs, stopping at hoisted slots. */
function stageWork(program: DrawnProgram, plan: Plan, root: NodeId): Node<Capable>[] {
  const out: Node<Capable>[] = [];
  const seen = new Set<NodeId>();
  const walk = (n: Node<Capable>) => {
    if (seen.has(n.id) || plan.hoisted[n.id] !== undefined) return;
    seen.add(n.id);
    out.push(n);
    if (n.op === 'ref') {
      const s = program.symbols.get(n.symbol);
      if (s.kind === 'definition' && !s.slider) walk(program.definitions.get(n.symbol)!);
    }
    for (const c of children(n)) walk(c);
  };
  walk(program.node(root));
  return out;
}

const files = corpusFiles();

for (const { slug, load } of files) {
  // An example added after ticket 0060 deleted the planner has no recorded
  // baseline; corpus.test.ts and the new pipeline's own tests cover it.
  if (!(slug in RECORDED)) continue;
  test(`staging equivalence: ${slug}`, t => {
    const example = load();
    const spec = parsePlotSpec(example.definition);
    const registry = new OperationRegistry();
    registry.registerLibrary(createBuiltinRealLibrary());
    registry.registerLibrary(createComplexLibrary());
    registry.registerLibrary(createExtendedLibrary());

    const recorded = RECORDED[slug] ?? {};
    const newCells: CellInput[] = [];
    for (const cell of identifyCells(spec.cells ?? [])) {
      if (isTextCell(cell) || isShaderCell(cell)) continue;
      newCells.push(
        cell.slider
          ? {
              id: cell.id,
              source: cell.value,
              slider: { min: cell.slider.min ?? 0, max: cell.slider.max ?? 1 },
            }
          : { id: cell.id, source: cell.value }
      );
    }
    const fresh = analyzeAndPlan(
      {
        cells: newCells,
        axes: spec.view?.axes ?? ['x', 'y'],
        complex: spec.view?.complex === undefined ? 'z' : spec.view.complex,
      },
      { registry }
    );
    const { plan, program } = fresh.value;
    // Ids are positional: a cell added in front of a recorded one moves
    // it, and the recording is re-keyed by hand (it cannot be re-recorded).
    const ids = new Set(newCells.map(c => c.id));
    for (const id of Object.keys(recorded)) {
      if (!ids.has(id)) t.fail(`${id} is recorded, but no cell has that id: re-key the recording`);
    }
    for (const { id, source } of newCells) {
      const label = `\`${source}\``;
      const hasError = fresh.diagnostics.some(d => d.cellId === id && d.severity === 'error');
      if (!recorded[id]) {
        // A cell added after ticket 0060 deleted the planner (a label, say).
        t.comment(`${label}: added after the recording, not compared`);
        continue;
      }
      const before = recorded[id].summary;
      const { summary: after, stage } = newSummary(plan, program, id, hasError);
      if (before === 'scalar-field') {
        t.deepEqual(after.stage, 'gpu-field', `${label}: a scalar field is a gpu-field stage`);
        t.comment(`${label}: intended: the planner chose cpu-precompute (ticket 0074)`);
        continue;
      }
      if (before === 'implicit-curve') {
        t.deepEqual(after, { stage: 'cpu-contour' }, `${label}: an implicit curve is contoured`);
        t.comment(
          `${label}: intended: the planner chose cpu-precompute; cpu-contour is ticket 0073's`
        );
        continue;
      }
      t.deepEqual(after, before, `${label}: ${after.stage}`);
      if (stage?.kind === 'gpu-field') {
        const oldSlots = recorded[id].slots;
        const derived = stage.uniforms.some(
          u => plan.slots.find(s => s.id === u)?.source.kind === 'derived'
        );
        if (!derived) {
          t.deepEqual([...stage.uniforms], oldSlots, `${label}: the same uniform slots`);
        } else {
          t.comment(
            `${label}: intended: derived slots ${stage.uniforms.join(', ')} (O5); ` +
              `the planner computes with ${oldSlots.join(', ')} in the shader`
          );
        }
      }
    }

    // Acceptance, on every example.
    t.deepEqual(JSON.parse(JSON.stringify(plan)), plan, 'the plan is plain JSON');
    for (const s of plan.stages) {
      // No IR to fold (D31, 0077, 0465).
      if (s.kind === 'gpu-shader' || s.kind === 'cpu-points' || s.kind === 'cpu-drawings') continue;
      const roots =
        s.kind === 'cpu-uniforms'
          ? s.computes.map(c => c.expr)
          : s.kind === 'cpu-sample-sweep'
            ? sweepComponents(s).map(c => c.node)
            : [s.expr];
      const unfolded = roots
        .flatMap(r => stageWork(program, plan, r))
        .filter(n => n.ann.rate.kind === 'constant' && n.op !== 'literal');
      t.deepEqual(
        unfolded.map(n => plan.nodes[n.id]?.text ?? n.op),
        [],
        `${s.id}: no constant node at run time`
      );
      t.ok(
        s.triggers.every(x => x.kind === 'uniform' || x.kind === 'view' || x.kind === 'frame'),
        `${s.id}: triggers are uniform, view or frame`
      );
    }
    t.end();
  });
}
