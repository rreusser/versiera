/**
 * The "Where a drawing is computed" page (`guide/cpu-and-gpu.md`, ticket
 * 2750) against the planner and the samplers.
 *
 * 1. Every row of the page's table whose first column is one cell's
 *    source is planned, and its stages must be those its "Computed on"
 *    column names: `CPU` (only `cpu-*` stages, or none: a constant folds),
 *    `GPU` (one `gpu-field` and no table), `CPU and GPU` (a `cpu-bake-1d`
 *    table read by a `gpu-field`), `CPU or GPU` (a `cpu-contour` whose
 *    code also has the per-pixel form, `StageCode.field`).
 * 2. The numbers the page quotes are the samplers' constants.
 *
 * So a change to where a drawing is computed, or to how densely, fails
 * here until the page follows.
 */
import test from 'tape';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileProgram, composeRegistry } from '@versiera/core';
import {
  BAKE_MAX_RESOLUTION,
  BAKE_MIN_RESOLUTION,
  BAKE_SAMPLES_PER_PX,
  CONTOUR_CELL_PX,
  CONTOUR_MAX_CELLS,
  CONTOUR_WINDOW_FACTOR,
  CURVE_EXTRA_EVALS,
  CURVE_GRID_SAMPLES,
  FAMILY_MAX_MEMBERS,
  POINTS_MAX_EVALS,
  REFINE_STEPS,
  SAMPLE_WINDOW_FACTOR,
  SWEEP_CURVE_EVALS,
  SWEEP_GRID_SAMPLES,
  SWEEP_MAX_EVALS,
} from '@versiera/core/evaluator';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { programInputOf } from './corpus-program.js';

const PAGE = join(dirname(fileURLToPath(import.meta.url)), '..', 'guide', 'cpu-and-gpu.md');
const page = readFileSync(PAGE, 'utf8');
const ctx = { registry: composeRegistry([createExtendedLibrary()]) };

interface Row {
  line: number;
  source: string;
  place: string;
}

/** The table's rows whose first column is one code span: a cell to plan. */
function rows(markdown: string): Row[] {
  const out: Row[] = [];
  markdown.split('\n').forEach((text, i) => {
    if (!text.startsWith('| `')) return;
    const cells = text
      .slice(1, -1)
      .split(' | ')
      .map(c => c.trim());
    const code = /^`([^`]+)`$/.exec(cells[0]);
    if (code && cells.length === 4) out.push({ line: i + 1, source: code[1], place: cells[2] });
  });
  return out;
}

test('cpu-and-gpu: each row of the table is computed where its column says', t => {
  const table = rows(page);
  t.ok(table.length >= 10, `the table has ${table.length} rows to plan`);
  const places = new Set(table.map(r => r.place));
  for (const place of ['CPU', 'GPU', 'CPU and GPU', 'CPU or GPU']) {
    t.ok(places.has(place), `a row is computed on "${place}"`);
  }
  for (const row of table) {
    const compiled = compileProgram(
      programInputOf({ definition: { cells: [{ value: row.source }] } }),
      ctx
    );
    const errors = compiled.diagnostics.filter(d => d.severity === 'error');
    const where = `guide/cpu-and-gpu.md:${row.line}: \`${row.source}\``;
    t.deepEqual(
      errors.map(d => d.message),
      [],
      `${where} plans`
    );
    if (!compiled.value) continue;
    const { plan, code } = compiled.value;
    const kinds = plan.stages.map(s => s.kind);
    switch (row.place) {
      case 'CPU': {
        t.ok(
          kinds.every(k => k.startsWith('cpu-') && k !== 'cpu-bake-1d'),
          `${where} has CPU stages only: ${kinds.join(', ') || 'none'}`
        );
        const contour = plan.stages.find(s => s.kind === 'cpu-contour');
        t.notOk(contour, `${where} is not an implicit curve, which has a row of its own`);
        break;
      }
      case 'GPU':
        t.deepEqual(kinds, ['gpu-field'], `${where} is one field stage`);
        break;
      case 'CPU and GPU':
        t.deepEqual(kinds, ['cpu-bake-1d', 'gpu-field'], `${where} is a table, then a field`);
        break;
      case 'CPU or GPU': {
        t.deepEqual(kinds, ['cpu-contour'], `${where} is a contour`);
        const stageCode = code[plan.stages[0].id];
        t.ok(
          stageCode?.kind === 'js' && stageCode.field !== undefined,
          `${where} has a per-pixel form for when it is dense`
        );
        break;
      }
      default:
        t.fail(`${where}: "${row.place}" is not a place this test knows`);
    }
  }
  t.end();
});

test('cpu-and-gpu: the numbers on the page are the samplers', t => {
  const quoted: [string, number, RegExp][] = [
    ['CURVE_GRID_SAMPLES', CURVE_GRID_SAMPLES, /at (\d+) evenly spaced points/],
    ['SAMPLE_WINDOW_FACTOR', SAMPLE_WINDOW_FACTOR, /points across (\w+) widths of the view/],
    [
      'CURVE_GRID_SAMPLES / SAMPLE_WINDOW_FACTOR',
      CURVE_GRID_SAMPLES / SAMPLE_WINDOW_FACTOR,
      /which is (\d+)\s+across the view itself/,
    ],
    ['CURVE_EXTRA_EVALS', CURVE_EXTRA_EVALS, /Up to (\d+) more points/],
    ['SWEEP_GRID_SAMPLES', SWEEP_GRID_SAMPLES, /not over the view: (\d+) points/],
    ['SWEEP_CURVE_EVALS', SWEEP_CURVE_EVALS, /up to (\d+) for one curve/],
    ['SWEEP_MAX_EVALS', SWEEP_MAX_EVALS, /and (\d+) for one cell/],
    ['POINTS_MAX_EVALS', POINTS_MAX_EVALS, /draws its first (\d+) points/],
    ['FAMILY_MAX_MEMBERS', FAMILY_MAX_MEMBERS, /draws at most (\d+) members/],
    ['CONTOUR_CELL_PX', CONTOUR_CELL_PX, /whose cells are (\d+) pixels wide/],
    ['CONTOUR_MAX_CELLS', CONTOUR_MAX_CELLS, /at most (\d+) cells a side/],
    ['CONTOUR_WINDOW_FACTOR', CONTOUR_WINDOW_FACTOR, /a side, over\s+(\w+) the view/],
    ['2 ** REFINE_STEPS', 2 ** REFINE_STEPS, /the crossing to 1\/(\d+) of the edge/],
    ['BAKE_SAMPLES_PER_PX', BAKE_SAMPLES_PER_PX, /along that axis: (\w+) samples for each pixel/],
    ['BAKE_MIN_RESOLUTION', BAKE_MIN_RESOLUTION, /from (\d+) to\s+\d+ samples/],
    ['BAKE_MAX_RESOLUTION', BAKE_MAX_RESOLUTION, /from \d+ to\s+(\d+) samples/],
  ];
  const words: Record<string, number> = { two: 2, twice: 2, three: 3 };
  for (const [name, value, pattern] of quoted) {
    const found = pattern.exec(page);
    const written = found ? (words[found[1]] ?? Number(found[1])) : undefined;
    t.equal(written, value, `${name} is ${value} on the page`);
  }
  t.end();
});
