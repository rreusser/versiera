/**
 * Ticket 0048: parse and resolve (docs/compiler.md §2.1, §2.2).
 */

import test from 'tape';
import type { IdentifierNode } from '../parser/ast.js';
import { OperationRegistry, createBuiltinRealLibrary } from '@versiera/mathlib';
import type { CellInput, CompileContext, ProgramInput } from './input.js';
import { parseProgram } from './parse.js';
import { resolve, type ResolvedCell } from './resolve.js';
import type { SymbolId } from './symbols.js';

function context(): CompileContext {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  return { registry };
}

function input(
  cells: Record<string, string> | CellInput[],
  rest: Partial<ProgramInput> = {}
): ProgramInput {
  return {
    cells: Array.isArray(cells)
      ? cells
      : Object.entries(cells).map(([id, source]) => ({ id, source })),
    axes: ['x', 'y'],
    complex: 'z',
    ...rest,
  };
}

function run(cells: Record<string, string> | CellInput[], rest: Partial<ProgramInput> = {}) {
  const ctx = context();
  const inp = input(cells, rest);
  const parsed = parseProgram(inp);
  const resolved = resolve(parsed.value, inp, ctx);
  return {
    ...resolved.value,
    diagnostics: [...parsed.diagnostics, ...resolved.diagnostics],
    cell: (id: string) => resolved.value.cells.find(c => c.id === id) as ResolvedCell,
  };
}

/** Each identifier occurrence in source order (by range), as `name → symbol id`. */
function occurrences(cell: ResolvedCell): string[] {
  return [...cell.bindings.entries()]
    .sort(([a], [b]) => (a.range?.[0] ?? 0) - (b.range?.[0] ?? 0))
    .map(([node, id]: [IdentifierNode, SymbolId]) => `${node.name}→${id}`);
}

test('parse: statement shapes', t => {
  const inp = input({
    d: 'm := 7',
    f: 'f(t, u) := t + u',
    r1: 'y = sin(x)',
    r2: 'x^2 + y^2 = 1',
    e: 'sin(x)',
    ineq: 'x > y',
    bad: 'sin(',
  });
  const { value, diagnostics } = parseProgram(inp);
  const kinds = Object.fromEntries(value.cells.map(c => [c.id, c.form?.kind ?? null]));
  t.deepEqual(kinds, {
    d: 'definition',
    f: 'function-definition',
    r1: 'relation',
    r2: 'relation',
    e: 'expression',
    ineq: 'expression',
    bad: null,
  });
  const d = value.cells[0].form;
  t.deepEqual(d?.kind === 'definition' && d.nameRange, [0, 1], 'definition name range');
  const f = value.cells[1].form;
  t.deepEqual(f?.kind === 'function-definition' && f.params, ['t', 'u']);
  t.equal(diagnostics.length, 1, 'one parse diagnostic');
  t.equal(diagnostics[0].phase, 'parse');
  t.equal(diagnostics[0].cellId, 'bad');
  t.ok(Array.isArray(diagnostics[0].range), 'parse error carries a range');
  t.end();
});

test('resolve: every identifier occurrence maps to exactly one symbol', t => {
  const r = run({
    m: 'm := exp(3.5)',
    a: 'a := 1.3',
    field: 'm * cos(x) * sin(y + a) + pi',
  });
  t.deepEqual(r.diagnostics, []);
  t.deepEqual(occurrences(r.cell('field')), [
    'm→def:m',
    'cos→lib:cos',
    'x→axis:x',
    'sin→lib:sin',
    'y→axis:y',
    'a→def:a',
    'pi→const:pi',
  ]);
  t.deepEqual(occurrences(r.cell('m')), ['m→def:m', 'exp→lib:exp']);
  t.equal(r.cell('m').defines, 'def:m');
  const kinds = new Set(r.symbols.all().map(s => s.kind));
  for (const k of kinds) {
    t.ok(
      [
        'library-function',
        'library-constant',
        'host',
        'axis',
        'definition',
        'function-definition',
        'parameter',
        'unresolved',
      ].includes(k),
      `kind ${k} is a design kind`
    );
  }
  for (const c of r.cells) {
    for (const id of c.bindings.values()) t.ok(r.symbols.get(id), `${id} is in the table`);
  }
  t.end();
});

test('resolve: the view complex variable is a synthesized definition', t => {
  const r = run({ f: '1 / z' });
  t.deepEqual(r.diagnostics, []);
  t.equal(r.view.complex, 'def:z');
  t.deepEqual(r.symbols.get('def:z' as SymbolId), {
    kind: 'definition',
    id: 'def:z',
    name: 'z',
    origin: 'view',
  });
  t.deepEqual(occurrences(r.cell('f')), ['z→def:z']);

  const replaced = run({ zdef: 'z := 2', f: 'z * x' });
  t.equal(replaced.view.complex, null, 'a user z replaces it');
  t.deepEqual(occurrences(replaced.cell('f')), ['z→def:z', 'x→axis:x']);
  t.equal(replaced.symbols.get('def:z' as SymbolId).kind, 'definition');
  t.deepEqual(
    replaced.diagnostics.map(d => [d.severity, d.cellId]),
    [['info', 'zdef']],
    'with an info diagnostic on the defining cell'
  );

  const none = run({ f: 'z * x' }, { complex: null });
  t.equal(none.view.complex, null);
  t.equal(none.diagnostics[0]?.code, 'undefined-name');
  t.end();
});

test('resolve: function parameters shadow outer names inside the body only', t => {
  const r = run({
    t: 't := 5',
    f: 'f(t) := t^2 + x',
    use: 'y = f(x) + t',
  });
  t.deepEqual(r.diagnostics, []);
  t.deepEqual(occurrences(r.cell('f')), ['f→fn:f', 't→param:f/0', 't→param:f/0', 'x→axis:x']);
  t.deepEqual(occurrences(r.cell('use')), ['y→axis:y', 'f→fn:f', 'x→axis:x', 't→def:t']);
  const param = r.symbols.get('param:f/0' as SymbolId);
  t.deepEqual(param, { kind: 'parameter', id: 'param:f/0', name: 't', owner: 'fn:f', index: 0 });
  t.end();
});

test('resolve: duplicate definitions are reported on the second cell, naming both', t => {
  const r = run({ a: 'f(x) := x', b: 'f(x) := 2*x', use: 'y = f(x)' });
  t.deepEqual(
    r.diagnostics.map(d => [d.severity, d.phase, d.cellId, d.code, d.range]),
    [['error', 'resolve', 'b', 'defined-twice', [0, 1]]]
  );
  t.ok(r.poisoned.has('b'));
  t.notOk(r.poisoned.has('a'));
  t.deepEqual(
    occurrences(r.cell('use')),
    ['y→axis:y', 'f→fn:f', 'x→axis:x'],
    'uses bind the first'
  );
  t.equal(r.cell('b').defines, 'fn:f@b');
  t.end();
});

test('resolve: a definition may shadow a library name, with one warning (D18 rule 4, 0123)', t => {
  const r = run({ a: 'e := 2.5', c: 'w := e * x + e' });
  t.deepEqual(occurrences(r.cell('c')), ['w→def:w', 'e→def:e', 'x→axis:x', 'e→def:e']);
  t.deepEqual(
    r.diagnostics.map(d => [d.severity, d.phase, d.cellId, d.code, d.range]),
    [['warning', 'resolve', 'a', 'name-replaced', [0, 1]]],
    'one warning on the defining cell, not one per use'
  );

  const fn = run({ s: 'sin := 3', f: 'cos(t) := t', c: 'w := sin * cos(x)' });
  t.deepEqual(
    fn.diagnostics.map(d => [d.severity, d.cellId, d.code]),
    [
      ['warning', 's', 'name-replaced'],
      ['warning', 'f', 'name-replaced'],
    ]
  );
  t.deepEqual(occurrences(fn.cell('c')), ['w→def:w', 'sin→def:sin', 'cos→fn:cos', 'x→axis:x']);

  const pi = run({ p: 'pi := 3' });
  t.match(pi.diagnostics[0]?.message ?? '', /the constant `pi ≈ 3\.14159`/, 'pi');
  t.end();
});

test('resolve: a name that collides with nothing gets no shadow diagnostic (0123)', t => {
  t.deepEqual(run({ m: 'm := 2', b: 'b := 1', c: 'w := m * x + b' }).diagnostics, []);
  t.deepEqual(run({ f: 'f(e) := e * 2' }).diagnostics, [], 'parameters are not reported');
  t.end();
});

test('resolve: a cell named width beside @width (D63 S2): no shadow, two names', t => {
  const r = run({ w: 'width := 4', c: 'k := width * @width * x' });
  t.deepEqual(r.diagnostics, [], "no warning: the bare word is the user's");
  t.deepEqual(occurrences(r.cell('c')), [
    'k→def:k',
    'width→def:width',
    '@width→host:width',
    'x→axis:x',
  ]);
  t.end();
});

test('resolve: defining an axis is an error that suggests the relation (D27 §3, ticket 0214)', t => {
  const r = run({ c: 'y := sin(x)', d: 'w := y' });
  t.deepEqual(
    r.diagnostics.map(d => [d.severity, d.phase, d.cellId, d.code, d.fixes?.[0]?.title]),
    [['error', 'resolve', 'c', 'axis-defined', 'Write `y = sin(x)`']]
  );
  t.ok(r.poisoned.has('c'));
  t.deepEqual(occurrences(r.cell('d')), ['w→def:w', 'y→axis:y'], 'other cells still see the axis');

  const other = run({ c: 'x := 2 * y^2' });
  t.deepEqual(
    other.diagnostics.map(d => d.fixes?.[0]?.title),
    ['Write `x = 2 * y^2`'],
    'any axis; the hint keeps the cell text'
  );
  const fn = run({ c: 'y(t) := t^2' });
  t.deepEqual(
    fn.diagnostics.map(d => [d.code, d.fixes]),
    [['axis-defined', undefined]]
  );
  const relation = run({ c: 'y = 2 * x', a: 'a := 2', f: 'f(t) := a * t' });
  t.deepEqual(relation.diagnostics, [], 'relations and non-axis definitions are fine');
  t.end();
});

test('resolve: unresolved names carry the cell id and the source range', t => {
  const r = run({ field: 'sin(x) + a * a', ok: 'k := 2' });
  t.equal(r.diagnostics.length, 1, 'one diagnostic per name per cell');
  const [d] = r.diagnostics;
  t.equal(d.severity, 'error');
  t.equal(d.phase, 'resolve');
  t.equal(d.cellId, 'field');
  t.deepEqual(d.range, [9, 10]);
  t.deepEqual(occurrences(r.cell('field')), [
    'sin→lib:sin',
    'x→axis:x',
    'a→unresolved:field/a@9',
    'a→unresolved:field/a@13',
  ]);
  t.ok(r.poisoned.has('field'));
  t.notOk(r.poisoned.has('ok'));

  const callee = run({ c: 'nosuchfn(x)' });
  t.equal(callee.diagnostics[0]?.code, 'undefined-name');
  t.end();
});

test('resolve: host names resolve, and forward references work', t => {
  const r = run({ later: 'w := k * @width', k: 'k := 2' });
  t.deepEqual(r.diagnostics, []);
  t.deepEqual(occurrences(r.cell('later')), ['w→def:w', 'k→def:k', '@width→host:width']);
  const noHost = run({ c: 'w := @time' }, { host: [] });
  t.equal(noHost.diagnostics.length, 1);
  t.end();
});

test('resolve: slider shape (D28 §2)', t => {
  const r = run([
    { id: 'a', source: 'a := 1.3', slider: { min: 0, max: 6 } },
    { id: 'n', source: 'n := -2', slider: { min: -5, max: 5 } },
    { id: 'b', source: 'b := 2 * a', slider: { min: 0, max: 1 } },
    { id: 'c', source: 'sin(x)', slider: { min: 0, max: 1 } },
  ]);
  t.deepEqual(r.symbols.get('def:a' as SymbolId), {
    kind: 'definition',
    id: 'def:a',
    name: 'a',
    origin: { cellId: 'a' },
    slider: { min: 0, max: 6 },
  });
  t.ok('slider' in r.symbols.get('def:n' as SymbolId), 'a negative literal is a real literal');
  t.notOk('slider' in r.symbols.get('def:b' as SymbolId), 'the slider key is dropped');
  t.deepEqual(
    r.diagnostics.map(d => [d.severity, d.phase, d.cellId]),
    [
      ['error', 'resolve', 'b'],
      ['error', 'resolve', 'c'],
    ]
  );
  t.end();
});

test('resolve: the symbol table lists symbols deterministically', t => {
  const a = run({ p: 'p := 1', q: 'q := p + x' })
    .symbols.all()
    .map(s => s.id);
  const b = run({ q: 'q := p + x', p: 'p := 1' })
    .symbols.all()
    .map(s => s.id);
  t.deepEqual(a, b);
  t.end();
});
