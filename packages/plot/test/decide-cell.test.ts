/**
 * `decideCell` with no plot and no GPU: what a planned cell draws and with
 * what, and the problems that decide it. The layers made of it, and how a
 * plot reports, are plot-type-resolve.test.ts and its neighbors.
 */

import './renderers.js';
import test from 'tape';
import { compileProgram, composeRegistry } from '@versiera/core';
import type { Drawable } from '@versiera/core/analysis';
import { decideCell, type CellDecision } from '../src/declarative/decide-cell.js';
import { displayExpressions, resolveDisplay } from '../src/declarative/display.js';
import type { CellStage } from '../src/declarative/layer.js';
import type { ProgramCell } from '../src/declarative/program-input.js';
import { RENDERERS } from '../src/plot-types/main.js';

/** Decide each of `cells`, by id. */
function decide(
  cells: ProgramCell[],
  inherited: Record<string, string[]> = {}
): Record<string, CellDecision> {
  const ctx = { registry: composeRegistry([]) };
  const compiled = compileProgram(
    {
      cells: cells.map(c => ({
        id: c.id,
        source: 'value' in c ? c.value : '',
        ...('slider' in c && c.slider ? { slider: c.slider as never } : {}),
        display: displayExpressions(c.display),
      })),
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  return Object.fromEntries(
    cells.map((cell, i) => [
      cell.id,
      decideCell(cell, ['cells', i], {
        compiled: compiled.value!,
        diagnostics: id => compiled.diagnostics.filter(d => d.cellId === id),
        inherited: id => (inherited[id] ? new Set(inherited[id]) : undefined),
        slider: id => (id === 'a' ? {} : undefined),
        dragProblem: name => (name === 'a' ? null : `\`${name}\` is not defined by any cell`),
        unmovable: () => undefined,
        tex: false,
        display: (c, kind) => resolveDisplay(kind, undefined, c.display as never, {}),
        stage: (id, drawable: Drawable) =>
          ({
            stage: compiled.value!.plan.stages.find(s => s.id === id),
            drawable,
            key: String(id),
          }) as unknown as CellStage,
      }),
    ])
  );
}

const cell = (id: string, value: string, more: object = {}) =>
  ({ id, value, ...more }) as unknown as ProgramCell;
/** What it says that is not a note. */
const problems = (d: CellDecision) =>
  d.diagnostics
    .filter(x => x.severity !== 'info')
    .map(x => `${x.severity} ${x.path!.join('/')}: ${x.message}`);

test('decide: a cell that draws has a stage, a display and a renderer', t => {
  const { curve } = decide([cell('curve', 'y = x^2', { display: { 'line-width': 3 } })]);
  t.equal(curve.draw?.drawing.kind, 'explicit2D');
  t.equal(curve.draw?.layerKind, 'explicit2D');
  t.equal(curve.draw?.display['line-width'], 3);
  t.equal(curve.draw?.create, RENDERERS.explicit2D.create);
  t.equal(curve.description.drawnAs, 'line');
  t.deepEqual(
    curve.diagnostics.map(d => [d.severity, d.cellId, d.path]),
    [['info', 'curve', ['cells', 0]]],
    'one note: what it draws'
  );
  t.equal(curve.resolution.reason, undefined);
  t.end();
});

test('decide: a layer that cannot be made has its error in place of the note', t => {
  const { curve } = decide([cell('curve', 'y = x^2')]);
  const failed = curve.draw!.failed('no memory');
  t.deepEqual(
    failed.diagnostics.map(d => [d.severity, d.message]),
    [['error', 'no memory']]
  );
  t.equal(failed.resolution.reason, 'rejected');
  t.ok(failed.description.reason.endsWith('it failed to compile'));
  t.equal(curve.diagnostics.length, 1, 'and the decision is as it was');
  t.end();
});

test('decide: a cell that draws nothing says why', t => {
  const d = decide([
    cell('a', 'a := 1', { slider: { min: 0, max: 2 } }),
    cell('f', 'f(x) := x', { display: { visible: false } }),
    cell('empty', ''),
    cell('broken', 'y = = x'),
    cell('typed', 'y = floor(z)'),
    cell('tex', "tex('x', (0, 0))"),
  ]);
  for (const id of Object.keys(d)) t.notOk(d[id].draw, `${id} draws nothing`);
  t.equal(d.a.description.reason, 'defines a slider; it draws nothing');
  t.deepEqual(problems(d.f), [
    'warning cells/1/display/visible: `visible` has no effect: this cell draws nothing',
  ]);
  t.deepEqual(d.empty.diagnostics, [], 'an empty cell reports nothing');
  t.deepEqual(
    [d.a, d.broken, d.typed, d.tex].map(x => x.resolution.reason),
    ['non-visual', 'rejected', 'rejected', 'no-renderer']
  );
  t.deepEqual(d.broken.diagnostics[0].path, ['cells', 3, 'value'], 'a parse error is at `value`');
  t.ok(/typesetter/.test(problems(d.tex)[0]), 'TeX is opt-in');
  t.end();
});

test('decide: display problems are at their property, and a dragged name must be live', t => {
  const d = decide([
    cell('a', 'a := 1', { slider: { min: 0, max: 2 } }),
    cell('P', '(a, 1)', { display: { 'point-size': 'big(', 'point-drags': ['a', 'q'] } }),
    cell('odd', 'y = x', { display: { type: 7 } }),
  ]);
  t.ok(
    problems(d.P).some(p => p.startsWith('error cells/1/display/point-size')),
    problems(d.P).join('; ')
  );
  t.ok(
    problems(d.P).some(p => /point-drags.*`q` is not defined by any cell/.test(p)),
    'the unknown one alone'
  );
  t.ok(d.P.draw, 'and it draws');
  t.ok(problems(d.odd).some(p => p.startsWith('error cells/2/display/type')));
  t.ok(d.odd.draw);
  t.end();
});

test('decide: what a cell inherits and cannot compute is for the plot to say (ticket 2277)', t => {
  const cells = [cell('curve', 'y = x', { display: { 'line-width': 'nope + 1' } })];
  const own = decide(cells).curve;
  t.equal(problems(own).length, 1, 'its own: the cell says so');
  const { curve } = decide(cells, { curve: ['line-width'] });
  t.deepEqual(problems(curve), []);
  t.deepEqual(
    curve.missed.map(m => m.key),
    ['line-width']
  );
  t.end();
});

test('decide: a renderer not loaded is awaited; one that failed to load is an error', t => {
  const saved = RENDERERS.explicit2D;
  try {
    const lazy = { load: () => Promise.resolve() };
    RENDERERS.explicit2D = lazy as never;
    const waiting = decide([cell('curve', 'y = x')]).curve;
    t.equal(waiting.awaiting, lazy);
    t.equal(waiting.resolution.reason, 'loading');
    t.deepEqual(problems(waiting), []);
    RENDERERS.explicit2D = { ...lazy, error: 'offline' } as never;
    const failed = decide([cell('curve', 'y = x')]).curve;
    t.notOk(failed.awaiting);
    t.ok(/failed to load: offline/.test(problems(failed)[0]));
  } finally {
    RENDERERS.explicit2D = saved;
  }
  t.end();
});
