/**
 * Ticket 0049: order and elaborate (docs/compiler.md §2.3, §2.4, §3).
 */

import test from 'tape';
import { limitMessage } from './limits.js';
import { OperationRegistry, createBuiltinRealLibrary } from '@versiera/mathlib';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import { parseProgram } from './parse.js';
import { resolve } from './resolve.js';
import { order } from './order.js';
import { elaborate } from './elaborate.js';
import { children, mapAnnotate, type Node } from './ir.js';
import type { SymbolId } from './symbols.js';

function compile(cells: Record<string, string> | CellInput[], rest: Partial<ProgramInput> = {}) {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  const ctx = { registry };
  const input: ProgramInput = {
    cells: Array.isArray(cells)
      ? cells
      : Object.entries(cells).map(([id, source]) => ({ id, source })),
    axes: ['x', 'y'],
    complex: 'z',
    ...rest,
  };
  const parsed = parseProgram(input);
  const resolved = resolve(parsed.value, input, ctx);
  const ordered = order(resolved.value);
  const program = elaborate(ordered.value);
  const diagnostics: Diagnostic[] = [
    ...parsed.diagnostics,
    ...resolved.diagnostics,
    ...ordered.diagnostics,
    ...program.diagnostics,
  ];
  return { ordered: ordered.value, program: program.value, diagnostics };
}

/** A compact rendering of an IR tree. */
function show(n: Node<object>): string {
  switch (n.op) {
    case 'literal':
      return typeof n.value === 'object' ? `${n.value.re}+${n.value.im}i` : String(n.value);
    case 'ref':
      return n.symbol;
    case 'call':
      return `${n.fn}(${n.args.map(show).join(', ')})`;
    case 'compare':
      return `(${show(n.left)} ${n.cmp} ${show(n.right)})`;
    case 'not':
      return `!${show(n.arg)}`;
    default:
      return `${n.op}[${children(n).map(show).join(', ')}]`;
  }
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, i) =>
    permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [item, ...rest])
  );
}

test('order: dependencies first, ties by cell id', t => {
  const { ordered, diagnostics } = compile({
    field: 'm * cos(x) * sin(y + a)',
    m: 'm := exp(3.5)',
    a: 'a := 1.3',
  });
  t.deepEqual(diagnostics, []);
  t.deepEqual(ordered.order, ['a', 'm', 'field']);
  t.deepEqual(ordered.graph.dependsOn('field'), ['a', 'm']);
  t.deepEqual(ordered.cycles, []);
  t.end();
});

test('order: independent of the input order of cells (all permutations)', t => {
  const cells: CellInput[] = [
    { id: 'c', source: 'c := a + b' },
    { id: 'a', source: 'a := 1' },
    { id: 'b', source: 'b := f(a)' },
    { id: 'f', source: 'f(t) := t^2 + k' },
    { id: 'k', source: 'k := 2' },
    { id: 'curve', source: 'y = c * x' },
  ];
  const expected = compile(cells).ordered.order;
  t.deepEqual(expected, ['a', 'k', 'f', 'b', 'c', 'curve']);
  let same = 0;
  const all = permutations(cells);
  for (const p of all) {
    const { ordered, program } = compile(p);
    if (JSON.stringify(ordered.order) === JSON.stringify(expected)) same++;
    const ids = [...program.cells.values()].map(s => (s.form === 'definition' ? s.body.id : 0));
    if (
      JSON.stringify(ids) !==
      JSON.stringify(
        [...compile(cells).program.cells.values()].map(s =>
          s.form === 'definition' ? s.body.id : 0
        )
      )
    ) {
      t.fail(`node ids differ for ${p.map(c => c.id).join(',')}`);
    }
  }
  t.equal(same, all.length, `same order for all ${all.length} permutations`);
  t.end();
});

test('order: a cycle is an error on each of its cells; other cells are unaffected', t => {
  const { ordered, program, diagnostics } = compile({ ca: 'a := b', cb: 'b := a', k: 'k := 3' });
  // One per cell, so each explains why it draws nothing (ticket 0282); the first says the circle.
  t.deepEqual(
    diagnostics.map(d => [d.severity, d.phase, d.cellId, d.code]),
    [
      ['error', 'resolve', 'ca', 'cycle'],
      ['error', 'resolve', 'cb', 'cycle-member'],
    ]
  );
  t.deepEqual(ordered.cycles, [{ cellIds: ['ca', 'cb'], symbols: ['def:a', 'def:b'] }]);
  t.deepEqual(ordered.order, ['k'], 'cyclic cells have no place in the order');
  t.ok(ordered.poisoned.has('ca') && ordered.poisoned.has('cb'));
  t.deepEqual([...program.cells.keys()], ['k'], 'the rest of the program elaborates');
  t.end();
});

test('order: a cycle is named in the order its definitions read each other (1425)', t => {
  const { diagnostics } = compile({ ca: 'a := 2 * c', cb: 'b := a + 1', cc: 'c := b' });
  t.match(diagnostics[0].message, /`a → c → b → a`/);
  // `d` is in the cycle's component, on a longer way round: the shortest is said.
  const { diagnostics: two } = compile({ ca: 'a := b + d', cb: 'b := a', cd: 'd := b' });
  t.match(two[0].message, /`a → b → a`/);
  t.equal(two.length, 3, 'and each cell has its own line');
  t.end();
});

test('order: a function that calls itself is a cycle, reported as a limit (ticket 2195)', t => {
  const { ordered, diagnostics } = compile({ f: 'f(n) := n * f(n - 1)', g: 'g := 2' });
  t.deepEqual(ordered.cycles, [{ cellIds: ['f'], symbols: ['fn:f'] }]);
  t.deepEqual(
    diagnostics.map(d => d.code),
    ['not-supported']
  );
  t.deepEqual(
    diagnostics.map(d => d.message),
    [limitMessage('recursion', 'f reads itself')]
  );
  const self = compile({ a: 'a := a + 1' });
  t.equal(self.ordered.cycles.length, 1, 'so is a value that reads itself');
  t.end();
});

test('order: dependents of an error are excluded with one warning each', t => {
  const { ordered, program, diagnostics } = compile({
    bad: 'b := q + 1',
    mid: 'c := b * 2',
    far: 'y = c * x',
    ok: 'k := 1',
  });
  t.deepEqual(
    diagnostics.map(d => [d.severity, d.cellId, d.code === 'undefined-name' ? d.code : d.message]),
    [
      ['error', 'bad', 'undefined-name'],
      ['warning', 'mid', 'depends on `b`, which has an error'],
      ['warning', 'far', 'depends on `c`, which has an error'],
    ]
  );
  t.deepEqual([...ordered.poisoned].sort(), ['bad', 'far', 'mid']);
  t.deepEqual([...program.cells.keys()], ['ok']);
  t.end();
});

test('order: the graph answers "what depends on X"', t => {
  const { ordered } = compile({ a: 'a := 1', b: 'b := a', c: 'c := b + a', d: 'd := 5' });
  t.deepEqual(ordered.graph.dependents('a'), ['b', 'c']);
  t.deepEqual(ordered.graph.dependents('b'), ['c']);
  t.deepEqual(ordered.graph.affectedBy('a'), ['a', 'b', 'c']);
  t.deepEqual(ordered.graph.affectedBy('d'), ['d']);
  t.deepEqual(ordered.graph.dependsOn('c'), ['a', 'b']);
  t.end();
});

test('elaborate: value definitions stay refs; the complex variable is a definition', t => {
  const { program, diagnostics } = compile({ m: 'm := 2', c: 'm * x + z' });
  t.deepEqual(diagnostics, []);
  const c = program.cells.get('c');
  t.equal(c?.form === 'expression' && show(c.body), 'sum[product[def:m, axis:x], def:z]');
  t.equal(
    show(program.definitions.get('def:z' as SymbolId) as Node<object>),
    'sum[axis:x, product[0+1i, axis:y]]'
  );
  t.deepEqual(
    [...program.definitions.keys()],
    ['def:z', 'def:m'],
    'definitions in dependency order'
  );
  t.end();
});

test('elaborate: user functions are inlined without capture', t => {
  const { program, diagnostics } = compile({
    t: 't := 5',
    f: 'f(t) := t^2 + t',
    g: 'g(u) := f(u + 1) * t',
    c: 'y = g(x)',
  });
  t.deepEqual(diagnostics, []);
  const c = program.cells.get('c');
  if (c?.form !== 'relation') return t.fail('relation');
  t.equal(show(c.right), 'product[sum[power[sum[axis:x, 1], 2], sum[axis:x, 1]], def:t]');
  t.equal(
    program.cells.get('f')?.form,
    'function-definition',
    'the function has no body of its own'
  );
  // Both uses of the parameter are one node: the argument, elaborated once.
  const outer = c.right.op === 'product' ? c.right.terms[0] : undefined;
  if (outer?.op !== 'sum' || outer.terms[0].op !== 'power') return t.fail('shape');
  t.equal(outer.terms[0].terms[0], outer.terms[1], 'a parameter used twice is one node');
  const inner = outer.terms[0];
  t.equal(inner.origin.cellId, 'f', 'an inlined node comes from the function cell');
  t.equal(inner.origin.inlinedFrom?.callee, 'fn:f');
  t.equal(
    program.node(inner.origin.inlinedFrom?.callSite as never),
    outer,
    'callSite is the inlined root'
  );
  t.end();
});

test('elaborate: wrong arity and calling a non-function are errors on the calling cell', t => {
  const { diagnostics } = compile({ f: 'f(t) := t', c: 'w := f(x, y)', d: 'v := x(2)' });
  t.deepEqual(
    diagnostics.map(e => [e.cellId, e.code]),
    [
      ['d', 'not-a-function'],
      ['c', 'wrong-argument-count'],
    ]
  );
  t.end();
});

// Ticket 0327: `f() := 3` is a function of no arguments, called as `f()`.
test('elaborate: a definition with no parameters is called with ()', t => {
  const ok = compile({ f: 'f() := 3', c: 'w := f() * x' });
  t.deepEqual(ok.diagnostics, [], '`f()` calls it');
  const c = ok.program.cells.get('c');
  t.equal(c?.form === 'definition' && show(c.body), 'product[3, axis:x]', 'inlined');
  const bad = compile({ f: 'f() := 3', c: 'w := f * x', g: 'g(t) := t', d: 'v := g * x' });
  t.deepEqual(
    bad.diagnostics.map(e => [e.cellId, e.code]),
    [
      ['c', 'function-without-arguments'],
      ['d', 'function-without-arguments'],
    ]
  );
  t.deepEqual(
    compile({ f: 'f() := 3', c: 'w := f(x)' }).diagnostics.map(e => e.code),
    ['wrong-argument-count']
  );
  t.end();
});

test('elaborate: structural hash ignores ids and origins; node ids are deterministic', t => {
  const { program } = compile({ a: 'u := sin(x) + 1', b: 'v := sin(x) + 1', c: 'w := sin(x) + 2' });
  const body = (id: string) => {
    const s = program.cells.get(id);
    return s?.form === 'definition' ? s.body : (undefined as never);
  };
  t.equal(body('a').hash, body('b').hash, 'same structure, same hash');
  t.notEqual(body('a').id, body('b').id, 'distinct nodes');
  t.notEqual(body('a').hash, body('c').hash);
  const again = compile({ a: 'u := sin(x) + 1', b: 'v := sin(x) + 1', c: 'w := sin(x) + 2' });
  const ids = (p: typeof program) =>
    [...p.cells.values()].map(s => (s.form === 'definition' ? s.body.id : 0));
  t.deepEqual(ids(program), ids(again.program));
  t.end();
});

test('mapAnnotate: a new tree with one more annotation, bottom-up', t => {
  const { program } = compile({ m: 'm := 2', c: 'm * x + m' });
  const sized = mapAnnotate<object, { size: number }>(program, (node, kids, definition) => ({
    size:
      node.op === 'ref' && definition(node.symbol)
        ? (definition(node.symbol) as Node<{ size: number }>).ann.size
        : 1 + kids.reduce((n, k) => n + k.ann.size, 0),
  }));
  const c = sized.cells.get('c');
  t.equal(
    c?.form === 'expression' && c.body.ann.size,
    5,
    'sum[product[m→1, x], m→1] = 1 + (1 + 1 + 1) + 1 = 5'
  );
  const before = program.cells.get('c');
  t.deepEqual(before?.form === 'expression' && before.body.ann, {}, 'the input is unchanged');
  t.equal(
    sized.node(c?.form === 'expression' ? c.body.id : (0 as never)),
    c?.form === 'expression' ? c.body : undefined
  );
  t.end();
});

test('1426: an error in the body of a called function is marked at the call', t => {
  const c = 'w := 3 * f(1)';
  const [d, ...more] = compile({ f: 'f(t) := 10 + t + (1, 2, 3)', c }).diagnostics;
  t.equal(more.length, 0, 'once');
  t.deepEqual(
    [d?.cellId, d?.code, d?.range && c.slice(...d.range)],
    ['c', 'tuple-arithmetic', 'f(1)']
  );
  t.ok(d?.message.endsWith('(in f)'), 'and names the function');
  t.end();
});
