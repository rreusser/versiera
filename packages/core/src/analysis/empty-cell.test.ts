/**
 * Ticket 1396: an empty cell, whose text is empty or only whitespace, is
 * a cell with no value yet. The parse phase gives it no form and no
 * diagnostic; it draws nothing, defines nothing and reports nothing, and
 * the other cells plan as before.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { EMPTY_CELL_REASON } from './drawable.js';
import type { CellInput, ProgramInput } from './input.js';
import { parseProgram } from './parse.js';

const ctx = { registry: composeRegistry([]) };

const input = (cells: CellInput[]): ProgramInput => ({ cells, axes: ['x', 'y'], complex: 'z' });

for (const source of ['', '   ', '\n\t ']) {
  const label = JSON.stringify(source);

  test(`empty cell ${label}: parses to no form and no diagnostic`, t => {
    const r = parseProgram(input([{ id: 'e', source }]));
    t.deepEqual(r.diagnostics, [], 'no diagnostic');
    t.equal(r.value.cells[0].ast, null, 'no AST');
    t.equal(r.value.cells[0].form, null, 'no form');
    t.end();
  });

  test(`empty cell ${label}: compileProgram reports nothing for it, the rest plans as before`, t => {
    const others: CellInput[] = [
      { id: 'a', source: 'a := 2' },
      { id: 'c', source: 'y = a * sin(x)' },
    ];
    const alone = compileProgram(input(others), ctx);
    const r = compileProgram(input([{ id: 'e', source }, ...others]), ctx);
    t.deepEqual(
      r.diagnostics.filter(d => d.cellId === 'e'),
      [],
      'no diagnostic on the empty cell'
    );
    t.deepEqual(r.diagnostics, alone.diagnostics, 'the other cells report as without it');
    const e = r.value.plan.cells.e;
    t.deepEqual(e?.drawing.drawable, { kind: 'none', reason: EMPTY_CELL_REASON }, 'draws nothing');
    t.equal(
      r.value.plan.cells.c?.drawing.drawable.kind,
      alone.value.plan.cells.c?.drawing.drawable.kind
    );
    t.end();
  });
}

test('empty cell: a name no-one defines still reports, and the empty cell does not', t => {
  const r = compileProgram(
    input([
      { id: 'e', source: '' },
      { id: 'c', source: 'y = k * x' },
    ]),
    ctx
  );
  t.ok(
    r.diagnostics.some(d => d.cellId === 'c' && d.severity === 'error' && d.phase === 'resolve'),
    '`k` is undefined in c'
  );
  t.deepEqual(
    r.diagnostics.filter(d => d.cellId === 'e'),
    [],
    'nothing on e'
  );
  t.end();
});
