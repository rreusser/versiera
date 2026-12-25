/** Ticket 1388: the value of a cell that is known when the definition is set. */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import type { CellInput } from './input.js';
import { analyzeShapes } from './analyze.js';
import { describeValues } from './cell-value.js';

const ctx = { registry: composeRegistry() };

function values(cells: CellInput[]) {
  return describeValues({ cells, axes: ['x', 'y'], complex: 'z' }, ctx);
}
const text = (source: string, more: CellInput[] = []) =>
  values([...more, { id: 'c', source }]).get('c')?.text;

test('a number is text to 6 significant digits, and the number itself', t => {
  const a = values([{ id: 'a', source: 'a := pi/2' }]).get('a');
  t.deepEqual(a, { text: '1.5708', real: Math.PI / 2, truncated: false });
  t.equal(text('a := 1234567'), '1234567', 'a whole number in full');
  t.equal(text('a := 1 + 2i'), '1 + 2i');
  t.equal(text('a := 1 - i'), '1 - i');
  t.equal(text('a := -2i'), '-2i');
  t.equal(values([{ id: 'a', source: 'a := 1 + 2i' }]).get('a')?.real, undefined);
  t.equal(text('a := 2 < 3'), 'true');
  t.equal(text('c := b + 1', [{ id: 'b', source: 'b := 2' }]), '3', 'through a definition');
  t.end();
});

test('a tuple, a list, a set and a text', t => {
  t.equal(text('P := (1, 2)'), '(1, 2)');
  t.equal(text('L := [k^2 : k in 1..5]'), '[1, 4, 9, 16, 25]');
  t.equal(text('L := [(1, 2), (3, 4)]'), '[(1, 2), (3, 4)]');
  t.equal(text("s := 'hi'"), "'hi'");
  t.end();
});

test('2732: a list or set of one range holds its members', t => {
  t.equal(text('A := {1..3}'), '{1, 2, 3}');
  t.equal(text('A := [1..3]'), '[1, 2, 3]');
  t.equal(text('A := [3..1..-1]'), '[3, 2, 1]');
  t.equal(text('A := {[1..2]}'), '{[1, 2]}', 'a list of one range in a set is one member');
  t.equal(text('A := {[1..2], [5..6]}'), '{[1, 2], [5, 6]}', 'two lists are two members');
  t.equal(text('A := set(join(1..2, 5..6))'), '{1, 2, 5, 6}', 'ranges together are joined');
  t.equal(
    text('A := {L}', [{ id: 'L', source: 'L := 1..3' }]),
    '{[1, 2, 3]}',
    'a named list is one member'
  );
  t.equal(text('A := sum({1..4})'), '10');
  t.end();
});

test('a long collection or text is cut', t => {
  const L = values([{ id: 'L', source: 'L := [k^2 : k in 1..100]' }]).get('L');
  t.deepEqual(L, {
    text: '[1, 4, 9, …] (100 members)',
    truncated: true,
    full: `[${Array.from({ length: 100 }, (_, i) => (i + 1) ** 2).join(', ')}]`,
  });
  const s = values([{ id: 's', source: `s := '${'a'.repeat(100)}'` }]).get('s');
  t.deepEqual(s, {
    text: `'${'a'.repeat(80)}…'`,
    truncated: true,
    full: `'${'a'.repeat(100)}'`,
  });
  t.end();
});

test('a value that is not known, or is not one, is absent', t => {
  const v = values([
    { id: 'k', source: 'k := 3', slider: { min: 0, max: 5 } },
    { id: 'b', source: 'b := 2 * k' },
    { id: 'Lk', source: 'Lk := [k, 1]' },
    { id: 'time', source: 'u := @time' },
    { id: 'f', source: 'f(x) := x^2' },
    { id: 'line', source: 'y = sin(x)' },
    { id: 'bad', source: 'q := nope + 1' },
    { id: 'p1', source: 'p := 1', slider: { min: 0, max: 5 } },
    { id: 'p2', source: 'p := 2' },
    { id: 'flag', source: 'flag := true', checkbox: true },
    { id: 'reads', source: 'reads := f(b)' },
  ]);
  t.deepEqual([...v.keys()], []);
  t.end();
});

test('2708: a loop in a loop is read once, and its values are those of the loops', t => {
  t.equal(
    text('s := sum(sum(j * k, j in 1..k), k in 1..4)'),
    '65',
    'an inner bound reads the outer'
  );
  t.equal(
    text('s := sum(j * prod(if(m == j, 1, j - m), m in 0..3), j in 0..3)'),
    '16',
    'a condition'
  );
  const more = [
    { id: 'L', source: 'L := [2, 3, 5]' },
    { id: 'g', source: 'g(n) := sum(L[k] * n, k in 0..2)' },
  ];
  t.equal(text('s := sum(g(j) + g(j + 1), j in 0..1)', more), '40', 'one function twice in a term');
  t.equal(
    text('s := sum(sum(L[k], k in j..3), j in 0..1)', more),
    'undefined',
    'a member there is not'
  );
  // Runge's phenomenon: the largest error of an interpolating polynomial, 401 x 11 x 11 terms.
  const start = performance.now();
  const error = text(
    'max([ abs(sum(f(X[j]) * prod(if(m == j, 1, (u - X[m]) / (X[j] - X[m])), m in 0..10), j in 0..10) - f(u)) : u in -1..1..0.005 ])',
    [
      { id: 'X', source: 'X := [ -1 + k / 5 : k in 0..10 ]' },
      { id: 'f', source: 'f(u) := 1 / (1 + 25 * u^2)' },
    ]
  );
  t.equal(error, '1.91564', 'the error of 11 equally spaced points');
  const took = performance.now() - start;
  t.ok(took < 4000, `it folds in ${Math.round(took)} ms, where it took seconds`);
  t.end();
});

test('what the members of a list share is computed once (ticket 2719)', t => {
  const registry = composeRegistry();
  const find = registry.findOperation.bind(registry);
  let sines = 0;
  registry.findOperation = (name, types) => {
    if (name === 'sin') sines++;
    return find(name, types);
  };
  const cells = [
    { id: 's', source: 'S := [ 1 + sin(k) : k in 0..15 ]' },
    { id: 'f', source: 'F := fft(S)' },
  ];
  const got = describeValues({ cells, axes: ['x', 'y'], complex: 'z' }, { registry });
  t.match(got.get('f')?.text ?? '', /\(16 members\)$/, 'every coefficient has a value');
  t.ok(sines >= 16 && sines <= 64, `16 coefficients of 16 samples take ${sines} sines, not 256`);
  t.end();
});

test("a part of a loop's term is computed once for each value of the indices it reads (ticket 2756)", t => {
  const registry = composeRegistry();
  const find = registry.findOperation.bind(registry);
  let sines = 0;
  registry.findOperation = (name, types) => {
    const op = find(name, types);
    if (name !== 'sin' || !op) return op;
    return {
      ...op,
      evaluate: (...args) => {
        sines++;
        return op.evaluate(...args);
      },
    };
  };
  const value = (source: string) => {
    sines = 0;
    const cells = [
      { id: 'l', source: 'L := [ k + 1 : k in 0..3 ]' },
      { id: 'q', source: `q := ${source}` },
    ];
    return describeValues({ cells, axes: ['x', 'y'], complex: 'z' }, { registry }).get('q')?.text;
  };
  const sum = (f: (u: number, j: number, m: number) => number) => {
    let s = 0;
    for (let u = 1; u <= 20; u++)
      for (let j = 1; j <= 5; j++) for (let m = 1; m <= 6; m++) s += f(u, j, m);
    return String(Number(s.toPrecision(6)));
  };
  const loops = (term: string) => `sum(sum(sum(${term}, m in 1..6), j in 1..5), u in 1..20)`;

  t.equal(
    value(loops('u * j * sin(m)')),
    sum((u, j, m) => u * j * Math.sin(m)),
    'the innermost index'
  );
  t.ok(sines <= 6, `${sines} sines for 6 values of m, not 600`);
  t.equal(
    value(loops('u * sin(j * m)')),
    sum((u, j, m) => u * Math.sin(j * m)),
    'two indices'
  );
  t.ok(sines <= 30, `${sines} sines for 30 pairs of j and m, not 600`);
  t.equal(
    value(loops('j * m * sin(u)')),
    sum((u, j, m) => j * m * Math.sin(u)),
    'the outermost index'
  );
  t.ok(sines <= 20, `${sines} sines for 20 values of u, not 600`);

  // A range that follows an outer index, a base that may have no value, and a zero with a sign.
  let triangle = 0;
  for (let j = 0; j <= 9; j++) for (let m = 0; m <= j; m++) triangle += j * Math.sin(m);
  t.equal(
    value('sum(sum(j * sin(m), m in 0..j), j in 0..9)'),
    String(Number(triangle.toPrecision(6))),
    'a range that follows an outer index'
  );
  t.equal(value('sum(sum(j / L[m], m in 0..3), j in 1..2)'), '6.25', 'a member below a power');
  t.equal(value('sum(sum(j / L[m], m in 0..4), j in 1..2)'), 'undefined', 'a member there is not');
  t.end();
});

test('only what is wanted, and what it reads, is worked out (ticket 2806)', t => {
  const cells: CellInput[] = [
    { id: 'n', source: 'n := 3' },
    { id: 'f', source: 'f(j) := j^2 + n' },
    { id: 'L', source: 'L := [f(j) : j in 1..3]' },
    { id: 'big', source: 'big := [L[1] + j : j in 1..200]' },
    { id: 'use', source: 'use := big[1]' },
  ];
  const input = { cells, axes: ['x', 'y'], complex: 'z' };
  const { shapes } = analyzeShapes(input, ctx, id => id === 'L');
  t.deepEqual([...shapes.keys()].sort(), ['L', 'n'], 'neither big nor use, which L does not read');
  const some = describeValues(input, ctx, id => id === 'L');
  t.deepEqual([...some.keys()], ['L']);
  t.deepEqual(some.get('L'), describeValues(input, ctx).get('L'), 'the value is the same');
  t.end();
});
