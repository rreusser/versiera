/** The names in scope at a place of a program, for completion (ticket 2537). */
import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { CellInput, ProgramInput } from './input.js';
import { namesInScope, type ScopePlace } from './scope.js';

const ctx = { registry: composeRegistry([]) };
const input = (cells: Record<string, string | Omit<CellInput, 'id'>>): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string' ? { id, source: c } : { id, ...c }
  ),
  axes: ['x', 'y'],
  complex: 'z',
});
const PROGRAM = input({
  speed: { source: 'speed := 3', slider: { min: 0, max: 5 } },
  on: { source: 'on := true', checkbox: true },
  P: { source: 'P := (1, 2)', editable: true },
  f: 'f(t, u) := t + u',
  pair: '(c, d) := (1, 2)',
  set: '{ (k, j) : k in 0..3, j := k^2 }',
  here: '',
});

/** The names at `|` in `text`, which stands in the cell `here` unless told otherwise. */
const at = (text: string, place: Partial<ScopePlace> = { cellId: 'here' }, program = PROGRAM) =>
  namesInScope(program, ctx, { ...place, text: text.replace('|', ''), offset: text.indexOf('|') });
const names = (...args: Parameters<typeof at>) => at(...args)?.map(n => n.name) ?? null;
const GLOBAL = ['speed', 'on', 'P', 'c', 'd', 'f', 'z', 'x', 'y'];
const sorted = (a: readonly string[] | null) => (a === null ? null : [...a].sort());

test('scope: a formula sees what the cells define and the axes', t => {
  t.deepEqual(sorted(names('y = |sp')), sorted(GLOBAL), 'and no hidden name of a control');
  const all = at('y = |sp')!;
  t.deepEqual(
    all.find(n => n.name === 'speed'),
    { name: 'speed', kind: 'value', cellId: 'speed' }
  );
  t.deepEqual(
    all.find(n => n.name === 'f'),
    {
      name: 'f',
      kind: 'function',
      cellId: 'f',
      params: ['t', 'u'],
    }
  );
  t.equal(all.find(n => n.name === 'z')?.kind, 'complex');
  t.equal(all.find(n => n.name === 'x')?.kind, 'axis');
  t.deepEqual(sorted(names('y = |sp(x)')), sorted(GLOBAL), 'a name that is called');
  t.end();
});

test('scope: a parameter is in scope inside its function only', t => {
  t.deepEqual(at('g(r) := |r')![0], { name: 'r', kind: 'parameter' });
  t.notOk(names('y = |r')!.includes('r'));
  t.notOk(names('y = |t')!.includes('t'), "another cell's parameter");
  t.equal(at('g(x) := |x')!.filter(n => n.name === 'x').length, 1);
  t.equal(at('g(x) := |x')!.find(n => n.name === 'x')?.kind, 'parameter', 'hides the axis');
  t.end();
});

test('scope: the names a set, a list or a sum binds are in scope inside it', t => {
  t.deepEqual(names('{ (|a, 0) : a in 0..3, b := a^2 }')!.slice(0, 2), ['a', 'b']);
  t.ok(names('[ |a : a in 0..3 ]')!.includes('a'));
  t.ok(names('{ (|a, 0) : 0 <= a <= 3 }')!.includes('a'));
  t.ok(names('sum(|k, k in 1..3) + 1')!.includes('k'));
  t.notOk(names('sum(k, k in 1..3) + |k')!.includes('k'), 'not outside');
  t.end();
});

test('scope: a cell does not see its own name in its formula', t => {
  t.notOk(names('speed := |sp', { cellId: 'speed' })!.includes('speed'));
  t.notOk(names('f(t, u) := |f', { cellId: 'f' })!.includes('f'));
  t.ok(names('|sp', { cellId: 'speed', property: 'line-width' })!.includes('speed'));
  t.end();
});

test("scope: a display expression reads its set's names; the plot's reads the globals", t => {
  const set = names('|k', { cellId: 'set', property: 'point-size' })!;
  t.ok(set.includes('k') && set.includes('speed'));
  t.notOk(set.some(n => n.startsWith('@')));
  t.deepEqual(sorted(names('normalize(|y)', {})), sorted(GLOBAL));
  t.end();
});

test('scope: the axes are the view’s, or the cell’s own', t => {
  const polar = { ...PROGRAM, axes: ['r', 'theta'], complex: null };
  const own = names('|r', { cellId: 'here' }, polar)!;
  t.ok(own.includes('theta') && !own.includes('x') && !own.includes('z'));
  const mapped = input({ here: { source: '', axes: ['p', 'q'] } });
  t.ok(names('|p = q', { cellId: 'here' }, mapped)!.includes('q'));
  t.end();
});

test('scope: no names where none is read', t => {
  t.equal(names("text('|sp', (0, 0))"), null, 'in a string');
  t.ok(names("text('${|sp}', (0, 0))")!.includes('speed'), 'but in its placeholder');
  t.equal(names('|sp := 3'), null, 'the name being defined');
  t.equal(names('{ (a, 0) : |a in 0..3 }'), null, 'the name being bound');
  t.equal(names('g(|r) := r'), null, 'a parameter being named');
  t.end();
});

test('scope: text that does not parse yet', t => {
  t.deepEqual(sorted(names('y = 2 * (|sp')), sorted(GLOBAL), 'an open bracket');
  const broken = names('g(r) := ) + |sp')!;
  t.ok(broken.includes('r') && broken.includes('speed'), 'the head still names the parameters');
  t.equal(names("text(')) |sp"), null, 'an open string');
  t.end();
});
