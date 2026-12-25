/**
 * Ticket 0053: on every docs example, the analysis layer's drawable
 * phase (docs/compiler.md §2.8) infers what the old planner inferred
 * (ticket 0035): the same kind, the same reason (the text `describe()`
 * shows), the same axes, and the same drawable problems. The planner's
 * own test inputs get the same comparison in packages/core
 * (analysis/drawable-recorded.test.ts).
 *
 * Ticket 0060 deleted the planner: its side is `recorded/drawables.json`
 * (see `recorded.ts`).
 *
 * Two differences are allowed. The planner left an unknown callee to
 * codegen and still inferred a drawing, while `resolve` excludes the
 * cell; both pipelines report an error for that cell. And since ticket
 * 0211 computes over ℂ by default, a right-hand side that may leave a
 * function's real domain (`sqrt(4 - x * x)`) is `partial`: the same
 * drawing, whose reason adds ", drawn where it is real" (reported as a
 * comment).
 */

import test from 'tape';
import { OperationRegistry, createBuiltinRealLibrary, createComplexLibrary } from '@versiera/core';
import {
  EXCLUDED_REASON,
  analyze,
  type CellInput,
  type Drawable as NewDrawable,
  type SymbolTable,
} from '@versiera/core/analysis';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { parsePlotSpec } from '@versiera/plot';
import { isShaderCell, isTextCell, identifyCells } from '@versiera/plot/internals';
import { corpusFiles } from './corpus-files.js';
import { loadRecorded } from './recorded.js';

interface Summary {
  kind: string;
  reason: string;
  independent?: string;
  dependent?: string;
  independentAxis?: number;
  axes?: string[];
}

/** What the planner gave one cell: its drawing, error messages and drawable problems. */
interface Recorded {
  drawing: Summary;
  errors: string[];
  problems: string[];
}

const RECORDED = loadRecorded<Recorded | null>('drawables');

/** What a drawing of a `partial` value appends to its reason (tickets 0213, 0211). */
const WHERE_REAL = ', drawn where it is real';

function newSummary(d: NewDrawable, symbols: SymbolTable): Summary {
  const n = (id: Parameters<SymbolTable['get']>[0]) => symbols.get(id).name;
  switch (d.kind) {
    case 'explicit-curve':
      return {
        kind: d.kind,
        reason: d.reason,
        independent: n(d.independent),
        dependent: n(d.dependent),
        independentAxis: d.independentAxis,
      };
    case 'implicit-curve':
      return { kind: d.kind, reason: d.reason, axes: d.axes.map(n) };
    default:
      return { kind: d.kind, reason: d.reason };
  }
}

const isDrawableProblem = (d: { severity: string; phase: string }) =>
  (d.phase === 'type' && d.severity === 'error') ||
  (d.phase === 'plan' && d.severity === 'warning');

const key = (d: { severity: string; phase: string; message: string }) =>
  `${d.severity}/${d.phase}: ${d.message}`;

const files = corpusFiles();

for (const { slug, load } of files) {
  // An example added after ticket 0060 deleted the planner has no recorded
  // baseline; corpus.test.ts and the new pipeline's own tests cover it.
  if (!(slug in RECORDED)) continue;
  test(`drawable equivalence: ${slug}`, t => {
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
      // A slider changes a definition's rate, never the axes a cell reads,
      // so drawings do not depend on it.
      newCells.push({ id: cell.id, source: cell.value });
    }
    const fresh = analyze(
      {
        cells: newCells,
        axes: spec.view?.axes ?? ['x', 'y'],
        complex: spec.view?.complex === undefined ? 'z' : spec.view.complex,
      },
      { registry }
    );

    // Ids are positional: a cell added in front of a recorded one moves
    // it, and the recording is re-keyed by hand (it cannot be re-recorded).
    const ids = new Set(newCells.map(c => c.id));
    for (const id of Object.keys(recorded)) {
      if (!ids.has(id)) t.fail(`${id} is recorded, but no cell has that id: re-key the recording`);
    }
    for (const { id, source } of newCells) {
      const label = `\`${source}\``;
      const old = recorded[id];
      const drawing = fresh.value.drawings.get(id);
      if (!old) {
        // A cell added after ticket 0060 deleted the planner (a label, say).
        t.comment(`${label}: added after the recording, not compared`);
        continue;
      }
      if (!drawing) {
        t.fail(`${label}: a drawing from each pipeline`);
        continue;
      }
      const after = drawing.drawable;
      const before = old.drawing;
      if (after.reason === EXCLUDED_REASON && before.reason !== EXCLUDED_REASON) {
        t.ok(
          old.errors.length > 0,
          `${label}: excluded by the new pipeline, an error in the old one`
        );
        continue;
      }
      const summary = newSummary(after, fresh.value.symbols);
      if (summary.reason === `${before.reason}${WHERE_REAL}`) {
        t.comment(`${label}: partial since ticket 0211, reason ends "${WHERE_REAL}"`);
        summary.reason = before.reason;
      }
      t.deepEqual(summary, before, `${label}: ${after.kind}, "${after.reason}"`);
      t.equal(
        drawing.displayType,
        after.kind === 'none' ? null : (drawing.choices?.[0] ?? null),
        `${label}: the default display.type`
      );
      t.deepEqual(
        fresh.diagnostics
          .filter(d => d.cellId === id && isDrawableProblem(d))
          .map(key)
          .sort(),
        old.problems,
        `${label}: the same problems`
      );
    }
    t.end();
  });
}
