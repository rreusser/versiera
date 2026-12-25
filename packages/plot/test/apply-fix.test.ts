/**
 * `applyFix` (D28, ticket 1452): a diagnostic's way out made in the
 * definition, as a new one. That the fixes the library offers work is
 * tested case by case in `packages/docs/test/messages.test.ts`.
 */
import test from 'tape';
import { applyFix, type Diagnostic, type Fix } from '../src/main.js';

const at = (path: (string | number)[], fixes?: Fix[], cellId?: string): Diagnostic => ({
  severity: 'error',
  phase: 'parse',
  message: '',
  path,
  ...(cellId !== undefined ? { cellId } : {}),
  ...(fixes ? { fixes } : {}),
});
const edit = (from: number, to: number, text: string) => ({
  range: [from, to] as [number, number],
  text,
});

test('applyFix: an edit of a cell, in a new definition', t => {
  const definition = {
    view: { axes: ['x', 'y'] },
    cells: [{ value: 'a := 1' }, { value: 'y = 2x' }],
  };
  const before = JSON.stringify(definition);
  const d = at(['cells', 1, 'value'], [{ title: '', edits: [edit(5, 5, ' * ')] }]);
  const after = applyFix(definition, d);
  t.deepEqual(after, { ...definition, cells: [{ value: 'a := 1' }, { value: 'y = 2 * x' }] });
  t.equal(JSON.stringify(definition), before, 'the definition given is not changed');
  t.equal(after.cells[0], definition.cells[0], 'a cell the fix does not touch is the same object');
  t.end();
});

test('applyFix: two edits in one fix, and the second of two fixes', t => {
  const definition = { cells: [{ value: 'p := 1, 2' }] };
  const around = (open: string, close: string): Fix => ({
    title: '',
    edits: [edit(5, 5, open), edit(9, 9, close)],
  });
  const d = at(['cells', 0, 'value'], [around('(', ')'), around('[', ']')]);
  t.deepEqual(applyFix(definition, d).cells, [{ value: 'p := (1, 2)' }]);
  t.deepEqual(applyFix(definition, d, 1).cells, [{ value: 'p := [1, 2]' }]);
  t.end();
});

test('applyFix: an added cell follows the cell, in its folder too', t => {
  const fix: Fix = { title: 'Add a slider `a`', addCell: { value: 'a := 1', slider: {} } };
  const flat = { cells: [{ value: 'y = a * x' }, { value: 'y = 1' }] };
  t.deepEqual(applyFix(flat, at(['cells', 0, 'value'], [fix])).cells, [
    { value: 'y = a * x' },
    { value: 'a := 1', slider: {} },
    { value: 'y = 1' },
  ]);
  const folded = { cells: [{ folder: 'F', cells: [{ value: 'y = a * x' }] }, { value: 'y = 1' }] };
  t.deepEqual(applyFix(folded, at(['cells', 0, 'cells', 0, 'value'], [fix])).cells, [
    { folder: 'F', cells: [{ value: 'y = a * x' }, { value: 'a := 1', slider: {} }] },
    { value: 'y = 1' },
  ]);
  t.end();
});

test('applyFix: a display property, one of a list, and a shader', t => {
  const fix: Fix = { title: '', edits: [edit(0, 4, '')] };
  const definition = {
    cells: [{ value: 'y = x', display: { 'line-width': 'w = 3', axes: ['x', 'u = t'] } }],
  };
  const of = (...path: (string | number)[]) =>
    applyFix(definition, at(['cells', 0, 'display', ...path], [fix])).cells[0].display;
  t.deepEqual(of('line-width'), { 'line-width': '3', axes: ['x', 'u = t'] });
  t.deepEqual(of('axes', 1), { 'line-width': 'w = 3', axes: ['x', 't'] });
  const shader = { cells: [{ shader: 'abcdef' }] };
  t.deepEqual(applyFix(shader, at(['cells', 0, 'shader'], [fix])).cells, [{ shader: 'ef' }]);
  t.deepEqual(applyFix(shader, at(['cells', 0], [fix])).cells, [{ shader: 'ef' }], 'by its cell');
  t.end();
});

test('applyFix: a written id finds its cell where it is now; an assigned one by its place', t => {
  const fix: Fix = { title: '', edits: [edit(5, 5, ' * ')] };
  const moved = { cells: [{ value: 'y = 1' }, { id: 'c', value: 'y = 2x' }] };
  const d = at(['cells', 0, 'value'], [fix], 'c');
  t.deepEqual(applyFix(moved, d).cells[1], { id: 'c', value: 'y = 2 * x' });
  // As `compileProgram` reports it, headless: by the cell's id, no index.
  const headless = { ...at([], [fix], 'cell-2'), path: undefined };
  const anonymous = { cells: [{ value: 'y = 1' }, { value: 'y = 2x' }] };
  t.deepEqual(applyFix(anonymous, headless).cells[1], { value: 'y = 2 * x' });
  t.end();
});

test('applyFix: the definition itself where there is nothing to do', t => {
  const fix: Fix = { title: '', edits: [edit(5, 5, ' * ')] };
  const definition = { cells: [{ value: 'y = 2x' }] };
  const same = (d: Diagnostic, why: string, index?: number) =>
    t.equal(applyFix(definition, d, index), definition, why);
  same(at(['cells', 0, 'value']), 'a diagnostic without fixes');
  same(at(['cells', 0, 'value'], [fix]), 'no second fix', 1);
  same(at(['cells', 3, 'value'], [fix]), 'its cell is gone');
  same(at(['cells', 0, 'display', 'line-width'], [fix]), 'its property is gone');
  same(at(['cells', 0, 'value'], [{ title: '', edits: [edit(9, 9, 'x')] }]), 'its text is shorter');
  const other = { cells: [{ id: 'other', value: 'y = 2x' }] };
  t.equal(applyFix(other, at(['cells', 0, 'value'], [fix], 'c')), other, 'another cell is there');
  t.end();
});
