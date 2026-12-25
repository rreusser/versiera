/**
 * Ticket 0053: the drawable phase (docs/compiler.md §2.8).
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyze } from './analyze.js';
import type { CellInput } from './input.js';
import { DRAWINGS, EXCLUDED_REASON, type Drawable } from './drawable.js';
import { axesOf } from './rate.js';
import { children, statementRoots, type Node } from './ir.js';
import type { Capable } from './capability.js';

function run(cells: Record<string, string> | CellInput[], axes = ['x', 'y']) {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return analyze(
    {
      cells: Array.isArray(cells)
        ? cells
        : Object.entries(cells).map(([id, source]) => ({ id, source })),
      axes,
      complex: 'z',
    },
    { registry }
  );
}

const axesOfRate = (n: Node<Capable>) => axesOf(n.ann.rate);

const drawable = (r: ReturnType<typeof run>, id: string): Drawable => {
  const d = r.value.drawings.get(id);
  if (!d) throw new Error(`no drawing for ${id}`);
  return d.drawable;
};

test('drawable: the four acceptance shapes', t => {
  const r = run({
    curve: 'y = sin(x)',
    field: '(z - 1) / (z + 1)',
    circle: 'x^2 + y^2 = 1',
    def: 'm := 4',
    fn: 'f(t) := t * t',
    dep: 'g := sin(x)',
  });
  const curve = drawable(r, 'curve');
  t.equal(curve.kind, 'explicit-curve', 'a real definition over one axis is a curve');
  if (curve.kind === 'explicit-curve') {
    t.equal(curve.independent, 'axis:x', 'over x');
    t.equal(curve.dependent, 'axis:y', 'plotting y');
    const expr = r.value.node(curve.expr) as Node<Capable>;
    t.equal(expr.op, 'call', 'expr is the right-hand side, sin(x)');
  }
  t.equal(drawable(r, 'field').kind, 'complex-field', 'a complex value over z is a field');
  const circle = drawable(r, 'circle');
  t.equal(circle.kind, 'implicit-curve', 'an equation over both axes is implicit');
  if (circle.kind === 'implicit-curve') t.deepEqual(circle.axes, ['axis:x', 'axis:y']);
  for (const id of ['def', 'fn', 'dep']) {
    const d = drawable(r, id);
    t.equal(d.kind, 'none', `${id}: a definition draws nothing`);
    t.match(d.reason, /definitions are not drawn/);
  }
  t.end();
});

test('drawable: every drawing has a reason, and one info diagnostic carries it', t => {
  const r = run({ a: 'y = x', b: 'x * y', c: '3', d: 'sin(y)', e: '1i', f: 'x < 1' });
  for (const [id, { drawable: d }] of r.value.drawings) {
    t.ok(d.reason.length > 0, `${id}: "${d.reason}"`);
    const infos = r.diagnostics.filter(x => x.cellId === id && x.severity === 'info');
    t.deepEqual(
      infos.map(x => x.message),
      [d.reason],
      `${id}: one info with the reason`
    );
  }
  t.end();
});

test('drawable: a bare real expression in x is y = …; x = g(y) is over y', t => {
  const r = run({ bare: 'sin(x)', over: 'x = cos(y)' });
  const bare = drawable(r, 'bare');
  t.equal(bare.kind, 'explicit-curve');
  if (bare.kind === 'explicit-curve') t.equal(bare.independentAxis, 0);
  const over = drawable(r, 'over');
  t.equal(over.kind, 'explicit-curve');
  if (over.kind === 'explicit-curve') {
    t.equal(over.independent, 'axis:y');
    t.equal(over.independentAxis, 1);
  }
  t.end();
});

test('drawable: the axes see through definitions and z', t => {
  const r = run({ w: 'w := x + 1', c: 'y = w * w', s: 'w * y', a: 'abs(z)' });
  t.equal(drawable(r, 'c').kind, 'explicit-curve', 'w reads x');
  t.equal(drawable(r, 's').kind, 'scalar-field', 'w * y reads both axes');
  // |z| is real; it reads both axes through z.
  const a = drawable(r, 'a');
  if (a.kind === 'scalar-field') {
    const rate = r.value.node(a.expr).ann.rate;
    t.deepEqual(rate.kind === 'sample' ? rate.axes : [], ['axis:x', 'axis:y'], 'abs(z) reads both');
  } else t.fail(`abs(z): ${a.kind}`);
  t.end();
});

test('drawable: a real expression of z is a scalar field (ticket 0333)', t => {
  const r = run({
    a: 'abs(z)',
    re: 're(z)',
    w: 'w := abs(z)',
    u: 'w * 2',
    s: 'x * y',
    eq: 'abs(z) = 1',
  });
  for (const id of ['a', 're', 'u']) {
    const d = drawable(r, id);
    t.equal(d.kind, 'scalar-field', `${id}: a scalar field`);
    t.equal(d.reason, 'a real expression in both x and y', `${id}: the same reason as x * y`);
    t.equal(r.value.drawings.get(id)?.displayType, 'scalar-field', `${id}: a heatmap by default`);
  }
  t.equal(drawable(r, 's').kind, 'scalar-field', 'x * y: a scalar field');
  t.equal(drawable(r, 'eq').kind, 'implicit-curve', 'abs(z) = 1 is a real equation: a curve');
  const noZ = run([{ id: 'a', source: 'abs(x + 1i * y)' }]);
  t.equal(
    drawable(noZ, 'a').kind,
    'scalar-field',
    'the same value written without z draws the same'
  );
  t.end();
});

test('drawable: a never-real right-hand side is a type error with a reason (D30 §4)', t => {
  const r = run({ c: 'y = x + 1i' });
  t.equal(drawable(r, 'c').kind, 'none');
  const errs = r.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error');
  t.equal(errs.length, 1);
  t.equal(errs[0]?.phase, 'type');
  t.equal(errs[0]?.code, 'never-real');
  t.end();
});

test('drawable: a complex right-hand side (from a complex definition) is still a type error (D30 P2)', t => {
  const r = run({ a: 'a := 1 + 2i', c: 'y = x * a' });
  t.equal(drawable(r, 'c').kind, 'none');
  const errs = r.diagnostics.filter(d => d.cellId === 'c' && d.severity === 'error');
  t.equal(errs.length, 1);
  t.equal(errs[0]?.code, 'complex-value');
  t.end();
});

test('drawable: a canceling literal is decided by the inferred (narrowed) type', t => {
  const r = run({ c: 'y = x + 1i - 1i' });
  t.equal(drawable(r, 'c').kind, 'explicit-curve', 'narrowed to real, so a curve');
  t.deepEqual(
    r.diagnostics.filter(d => d.severity === 'error'),
    [],
    'and no error'
  );
  t.end();
});

test('drawable: display.type is checked against the value shape (D33 §1)', t => {
  const r = run([
    { id: 'ok', source: 'x * y', displayType: 'scalar-field' },
    { id: 'def', source: 'sin(x)' },
    { id: 'bad', source: 'y = sin(x)', displayType: 'scalar-field' },
    { id: 'none', source: 'm := 1', displayType: 'scalar-field' },
  ]);
  t.equal(r.value.drawings.get('ok')?.displayType, 'scalar-field', 'a valid choice is kept');
  t.equal(r.value.drawings.get('def')?.displayType, 'line', 'the default otherwise');
  t.equal(r.value.drawings.get('bad')?.displayType, 'line', 'an invalid choice draws the default');
  t.equal(drawable(r, 'bad').kind, 'explicit-curve', 'the curve still draws');
  t.equal(r.value.drawings.get('none')?.displayType, null, 'nothing drawn, no display type');
  t.equal(r.diagnostics.filter(d => d.severity === 'error').length, 0, 'no error (ticket 0417)');
  const warns = r.diagnostics.filter(d => d.severity === 'warning');
  t.equal(warns.length, 1, 'one warning, for the drawing the value cannot take');
  t.equal(warns[0]?.cellId, 'bad');
  t.equal(warns[0]?.phase, 'resolve');
  t.equal(warns[0]?.code, 'display-type-fallback', 'coded, for the editor');
  t.deepEqual(warns[0]?.path, ['cells', 'bad', 'display', 'type']);
  t.match(warns[0]?.message ?? '', /`y - sin\(x\)`/, 'D33 §1: how to draw it as a field');
  t.deepEqual(
    warns[0]?.fixes?.[0]?.edits,
    [{ range: [0, 12], text: 'line' }],
    'its fix takes the drawing shown'
  );
  t.deepEqual(DRAWINGS['real-field'].types, ['scalar-field', 'complex-field']);
  t.end();
});

test('2782: points are never drawn as a line by their type; the error names `line`', t => {
  const r = run([
    { id: 'S', source: 'S := {(0, 1), (1, 3)}' },
    { id: 'L', source: 'L := [(0, 1), (1, 3)]' },
    { id: 'list', source: '[(0, 1), (1, 3)]', displayType: 'line' },
    { id: 'family', source: '[ (k, k^2) : k in 0..4 ]', displayType: 'line' },
    { id: 'named list', source: 'L', displayType: 'line' },
    { id: 'lifted', source: 'L + (1, 0)', displayType: 'line' },
    { id: 'set', source: '{(0, 1), (1, 3)}', displayType: 'line' },
    { id: 'set family', source: '{ (k, k^2) : k in 0..4 }', displayType: 'line' },
    { id: 'named set', source: 'S', displayType: 'line' },
    { id: 'forgotten', source: 'set(L)', displayType: 'line' },
    { id: 'curve', source: '{ (cos(t), sin(t)) : 0 <= t <= 1 }', displayType: 'line' },
    { id: 'joined', source: 'line(L)', displayType: 'line' },
  ]);
  const at = (id: string) => r.value.drawings.get(id)!;
  const found = (id: string) => r.diagnostics.filter(d => d.cellId === id && d.severity !== 'info');
  const lists = ['list', 'family', 'named list', 'lifted'];
  for (const id of [...lists, 'set', 'set family', 'named set', 'forgotten']) {
    t.equal(at(id).displayType, 'points', `${id}: still drawn as points`);
    t.deepEqual(at(id).choices, ['points'], `${id}: offers no line`);
    const [d, ...more] = found(id);
    t.deepEqual([d?.severity, d?.phase, more.length], ['error', 'schema', 0], `${id}: one error`);
    t.match(
      d?.message ?? '',
      lists.includes(id) ? /`line\(…\)` around/ : /no order .*`line\(\[…\]\)`/
    );
  }
  for (const id of ['curve', 'joined']) {
    t.equal(at(id).displayType, 'line', `${id}: a line`);
    t.deepEqual(found(id), [], `${id}: no problem`);
  }
  t.end();
});

test('drawable: drawing by value (ticket 0387, D33 §1)', t => {
  const r = run([
    { id: 'mod', source: 'abs(z)', displayType: 'complex-field' },
    { id: 'field', source: '(z - 1) / (z + 1)', displayType: 'scalar-field' },
    { id: 'wave', source: 'sin(x)', displayType: 'scalar-field' },
    { id: 'side', source: 'sin(y)', displayType: 'scalar-field' },
    { id: 'line', source: 'x * y', displayType: 'line' },
    { id: 'bogus', source: 'x * y', displayType: 'scatter' },
  ]);
  const at = (id: string) => r.value.drawings.get(id)!;
  const warns = (id: string) => r.diagnostics.filter(d => d.cellId === id && d.severity !== 'info');

  const mod = at('mod');
  t.equal(mod.drawable.kind, 'complex-field', 'abs(z) as a domain coloring');
  t.equal(mod.inferred?.kind, 'scalar-field', 'the default is kept beside it');
  t.equal(mod.displayType, 'complex-field');
  t.deepEqual(mod.choices, ['scalar-field', 'complex-field']);
  t.equal(
    mod.drawable.reason,
    'a real expression in both x and y, drawn as a complex field (display.type)'
  );
  if (mod.drawable.kind === 'complex-field') {
    t.equal(r.value.node(mod.drawable.expr).ann.type, 'real', 'a real expr, widened by codegen');
  }
  t.deepEqual(warns('mod'), [], 'no diagnostic');

  const field = at('field');
  t.equal(field.drawable.kind, 'scalar-field', 'a complex value as a heatmap');
  t.equal(field.inferred?.kind, 'complex-field');
  if (field.drawable.kind === 'scalar-field') {
    const n = r.value.node(field.drawable.expr);
    t.equal(n.op, 'call', 'over a synthesized call');
    t.equal(n.op === 'call' ? n.fn : '', 'lib:abs', 'of the modulus by default');
    t.equal(n.ann.type, 'real', 'typed real');
    t.deepEqual(axesOfRate(n), ['axis:x', 'axis:y'], 'rated over both axes');
    t.equal(n.origin.range, undefined, 'synthesized: no source range');
    t.deepEqual(field.drawable.reduces?.part, 'modulus');
  }
  t.equal(
    field.drawable.reason,
    'a complex expression over the plane (via z), drawn as a scalar field of its modulus (display.type)'
  );

  t.equal(at('wave').drawable.kind, 'scalar-field', 'sin(x) as a heatmap (M7)');
  t.equal(at('wave').inferred?.kind, 'explicit-curve');
  t.equal(at('side').drawable.kind, 'scalar-field', 'sin(y), a graph by default, as contours');
  t.equal(at('side').inferred?.kind, 'explicit-curve', 'D54 §1: its graph is `x = sin(y)`');
  t.deepEqual(warns('side'), []);

  t.equal(
    at('line').drawable.kind,
    'scalar-field',
    'a field asked for as a line draws its default'
  );
  t.match(warns('line')[0]?.message ?? '', /`x \* y = 1`/, 'how to draw a level curve');
  t.match(warns('bogus')[0]?.message ?? '', /"scatter" is not a drawing/);
  t.equal(warns('bogus')[0]?.code, 'display-type-fallback');

  t.equal(at('wave').inferred?.kind, 'explicit-curve');
  t.end();
});

test('drawable: excluded cells and their dependents draw nothing', t => {
  const r = run({ a: 'a := nope', c: 'y = a * x', ok: 'y = x' });
  t.equal(drawable(r, 'a').reason, EXCLUDED_REASON);
  t.equal(drawable(r, 'c').reason, EXCLUDED_REASON);
  t.equal(drawable(r, 'ok').kind, 'explicit-curve', 'the rest go on');
  t.equal(r.value.drawings.size, 3, 'every input cell has a drawing');
  t.end();
});

test('drawable: expr nodes belong to the program', t => {
  const r = run({ f: 'z * z', s: 'x * y' });
  for (const id of ['f', 's']) {
    const d = drawable(r, id);
    if (d.kind === 'complex-field' || d.kind === 'scalar-field') {
      const n = r.value.node(d.expr);
      t.ok(children(n).length > 0, `${id}: expr ${d.expr} is in the program`);
    } else t.fail(`${id} is a field`);
  }
  t.end();
});

test('drawable: an implicit curve carries a synthesized left − right node (ticket 0267)', t => {
  const cells: CellInput[] = [
    { id: 'circle', source: 'x^2 + y^2 = 1' },
    { id: 'written', source: '(x^2 + y^2) - (1)' },
    { id: 's', source: 's := 1', slider: { min: 0, max: 2 } },
    { id: 'mixed', source: 'sin(x) * 2 = y * y - s' },
    { id: 'mixedWritten', source: '(sin(x) * 2) - (y * y - s)' },
  ];
  const p = run(cells);
  for (const [eq, written] of [
    ['circle', 'written'],
    ['mixed', 'mixedWritten'],
  ]) {
    const d = drawable(p, eq);
    if (d.kind !== 'implicit-curve') {
      t.fail(`${eq}: implicit curve, got ${d.kind}`);
      continue;
    }
    const node = p.value.node(d.expr);
    t.equal(node.op, 'sum', `${eq}: the node is a sum`);
    t.equal(node.origin.range, undefined, `${eq}: synthesized, no source range`);
    t.equal(node.origin.cellId, eq, `${eq}: its origin is the cell`);
    const kids = children(node);
    t.equal(kids[0].id, d.left, `${eq}: its first term is the left side`);
    const neg = kids[1];
    t.equal(neg.op, 'product', `${eq}: then -1 * right`);
    const [minusOne, right] = children(neg);
    t.ok(minusOne.op === 'literal' && minusOne.value === -1, `${eq}: -1 …`);
    t.equal(right.id, d.right, `${eq}: … times the right side`);
    for (const n of [node, neg, minusOne]) {
      t.equal(p.value.node(n.id), n, `${eq}: node ${n.id} is reachable through program.node`);
    }

    const w = p.value.cells.get(written);
    if (w?.form !== 'expression') {
      t.fail(`${written}: an expression`);
      continue;
    }
    const ref = w.body;
    t.equal(node.ann.type, ref.ann.type, `${eq}: the same type as a written difference`);
    t.deepEqual(node.ann.rate, ref.ann.rate, `${eq}: the same rate`);
    t.deepEqual(
      node.ann.capability.targets,
      ref.ann.capability.targets,
      `${eq}: the same capability`
    );
    t.deepEqual(
      node.ann.match?.signature.argTypes,
      ref.ann.match?.signature.argTypes,
      `${eq}: the same add signature`
    );
  }

  const circle = drawable(p, 'circle');
  if (circle.kind === 'implicit-curve') {
    const rate = p.value.node(circle.expr).ann.rate;
    t.equal(rate.kind, 'sample', 'x^2 + y^2 = 1: the node samples');
    if (rate.kind === 'sample') t.deepEqual(rate.axes, ['axis:x', 'axis:y'], 'over both axes');
  }
  const mixed = drawable(p, 'mixed');
  if (mixed.kind === 'implicit-curve') {
    const rate = p.value.node(mixed.expr).ann.rate;
    t.deepEqual(rate.kind === 'sample' ? rate.reads : [], ['def:s'], 'it reads the slider');
  }

  // Fresh ids: no synthesized node shares an id with a written one.
  const ids = new Set<number>();
  const walk = (n: Node<Capable>) => {
    ids.add(n.id);
    children(n).forEach(walk);
  };
  for (const stmt of p.value.cells.values()) {
    if (stmt.form === 'relation') [stmt.left, stmt.right].forEach(walk);
    else if (stmt.form === 'shader') stmt.refs.forEach(walk);
    else if (
      stmt.form === 'points' ||
      stmt.form === 'drawing' ||
      stmt.form === 'color' ||
      stmt.form === 'numbers'
    )
      statementRoots(stmt).forEach(walk);
    else if (
      stmt.form !== 'function-definition' &&
      stmt.form !== 'tuple' &&
      stmt.form !== 'collection'
    )
      walk(stmt.body);
  }
  if (circle.kind === 'implicit-curve') {
    t.notOk(ids.has(circle.expr), 'the synthesized id is fresh');
  }
  t.end();
});

test('drawable: a relation made implicit by an axis alias says why (ticket 0389)', t => {
  const message =
    'y = sin(q) is drawn as an implicit curve because q is defined as y (cell "q"), ' +
    'so both sides depend on y. For a curve in x, define q from x';
  const aliasY = run({ q: 'q := y', c: 'y = sin(q)' });
  const d = drawable(aliasY, 'c');
  t.equal(d.kind, 'implicit-curve', 'the same drawing as before');
  t.equal(d.reason, message, 'the reason explains it');
  t.deepEqual(
    aliasY.diagnostics.filter(x => x.cellId === 'c').map(x => [x.severity, x.message]),
    [['info', message]],
    'one info, naming the definition and its cell'
  );

  const aliasX = run({ q: 'q := x', c: 'y = sin(q)' });
  t.equal(drawable(aliasX, 'c').kind, 'explicit-curve', 'q := x: an explicit curve');
  t.doesNotMatch(drawable(aliasX, 'c').reason, /implicit/, 'with no such info');

  const direct = run({ c: 'y = sin(y)' });
  t.equal(drawable(direct, 'c').kind, 'implicit-curve');
  t.equal(
    drawable(direct, 'c').reason,
    'an equation between real expressions in x and y',
    'written directly: the dependence is visible, no explanation'
  );

  const swapped = run({ p: 'p := 2 * x', c: 'cos(p) = x' });
  t.equal(
    drawable(swapped, 'c').reason,
    'cos(p) = x is drawn as an implicit curve because p is defined as 2 * x (cell "p"), ' +
      'so both sides depend on x. For a curve in y, define p from y',
    'either side, either axis'
  );
  t.end();
});

test('drawable (ticket 2831): what a value is, and what its drawing varies in, as data', t => {
  const cases: [string, unknown[]][] = [
    ['a * x', ['graph', undefined, ['x']]],
    ['y = sin(x)', ['equation', undefined, ['x']]],
    ['x = sin(y)', ['equation', undefined, ['y']]],
    ['x^2 + y^2 = 1', ['equation', undefined, ['x', 'y']]],
    ['sin(z)', ['complex-field', undefined, ['x', 'y']]],
    ['(1, 2)', ['point', undefined, undefined]],
    ['[(1, 2), (3, 4)]', ['points', 'list', undefined]],
    // The inner comprehension's `j` is not the set's.
    ['{ (k, y) : k in 0..3, y in [ j^2 : j in 0..k ] }', ['points', 'set', ['k', 'y']]],
    ['{ (cos(t), k * sin(t)) : k in 1..3, 0 <= t <= 1 }', ['curve', 'set', ['k', 't']]],
    ['{ circle((k, 0), 1) : k in 1..3 }', ['circle', 'set', ['k']]],
    ['L * x', ['graph', 'list', ['x', 'L']]],
  ];
  const r = run({
    a: 'a := 2',
    L: 'L := [1, 2]',
    ...Object.fromEntries(cases.map(([source]) => [source, source])),
    mixed: '[circle((0, 0), 1), segment((0, 0), (1, 1))]',
  });
  for (const [source, want] of cases) {
    const d = r.value.drawings.get(source);
    t.deepEqual([d?.type, d?.collection, d?.variables], want, source);
  }
  t.equal(r.value.drawings.get('mixed')?.mixed, true, 'drawings of several kinds');
  t.end();
});

test('drawable (ticket 1348): the same picture written three ways has one type', t => {
  const ways: [string, Record<string, string>][] = [
    ['a list', { c: '[(1, 1), (2, 4), (3, 9)]' }],
    ['a named list', { L: 'L := [(1, 1), (2, 4), (3, 9)]', c: 'L' }],
    ['a comprehension', { c: '[ (k, k^2) : k in 1..3 ]' }],
    ['a set', { c: '{(1, 1), (2, 4), (3, 9)}' }],
    ['a named set', { S: 'S := {(1, 1), (2, 4), (3, 9)}', c: 'S' }],
    ['a set-builder', { c: '{ (k, k^2) : k in 1..3 }' }],
  ];
  const seen = ways.map(([label, cells]) => {
    const r = run(cells);
    const errors = r.diagnostics.filter(d => d.severity === 'error');
    t.deepEqual(errors, [], `${label}: no errors`);
    const d = r.value.drawings.get('c');
    return {
      label,
      type: d?.type,
      typeText: d?.typeText,
      kind: d?.drawable.kind,
      reason: d?.drawable.reason,
    };
  });
  for (const s of seen) {
    t.equal(s.type, 'points', `${s.label}: drawn as points`);
    t.equal(s.kind, 'point-set', `${s.label}: one fast path`);
  }
  for (const s of seen.slice(0, 3))
    t.equal(s.typeText, 'a list of 3 points', `${s.label}: one description`);
  for (const s of seen.slice(3))
    t.equal(s.typeText, 'a set of 3 points', `${s.label}: one description`);
  // Ticket 1900: one reason too, up to the names read (what k ranges over).
  const reasons = seen.map(s => s.reason);
  t.deepEqual(
    reasons,
    [
      'a list of 3 points',
      'a list of 3 points',
      'a list of 3 points, one per k in 1..3..1',
      'a set of 3 points',
      'a set of 3 points',
      'a set of 3 points, one per k in 1..3..1',
    ],
    'the reason words the value'
  );
  t.end();
});

test('drawable (ticket 1900): drawings and numbers written three ways have one reason', t => {
  const reasonOf = (cells: Record<string, string>) =>
    run(cells).value.drawings.get('c')?.drawable.reason;
  const circles: [string, Record<string, string>][] = [
    ['a list', { c: '[circle((1, 0), 1), circle((2, 0), 1)]' }],
    ['a named list', { L: 'L := [circle((1, 0), 1), circle((2, 0), 1)]', c: 'L' }],
    ['a comprehension', { c: '[ circle((k, 0), 1) : k in 1..2 ]' }],
  ];
  t.deepEqual(
    circles.map(([, cells]) => reasonOf(cells)),
    ['a list of 2 circles', 'a list of 2 circles', 'a list of 2 circles, one per k in 1..2..1'],
    'circles'
  );
  t.deepEqual(
    [
      reasonOf({ c: '{1, 4, 9}' }),
      reasonOf({ S: 'S := {1, 4, 9}', c: 'S' }),
      reasonOf({ c: '{ k^2 : k in 1..3 }' }),
    ],
    ['a set of 3 points', 'a set of 3 points', 'a set of 3 points, one per k in 1..3..1'],
    'numbers are points on the real axis (ticket 2686)'
  );
  t.end();
});

test('drawable: a condition over lists built from lists is counted in time', t => {
  // The gallery's persistent-homology hung the page here: the condition
  // reads H0, built from U3, from U2, from U1, each reading the last
  // 686 times, and the walk for what it reads went through every path.
  const cells: CellInput[] = [
    {
      id: 'p',
      source: 'P := [(1, 0), (0, 1), (-1, 0), (0, -1), (2, 2), (3, 0), (1, 3)]',
      editable: true,
    },
    { id: 'gap', source: 'gap(u, v) := abs(P[u][0] - P[v][0]) + abs(P[u][1] - P[v][1])' },
    { id: 'd', source: 'D0 := [ gap(u, v) : u in 0..6, v in 0..6 ]' },
    {
      id: 'u1',
      source:
        'U1 := [ min([ max(D0[7 * u + k], D0[7 * k + v]) : k in 0..6 ]) : u in 0..6, v in 0..6 ]',
    },
    {
      id: 'u2',
      source:
        'U2 := [ min([ max(U1[7 * u + k], U1[7 * k + v]) : k in 0..6 ]) : u in 0..6, v in 0..6 ]',
    },
    {
      id: 'u3',
      source:
        'U3 := [ min([ max(U2[7 * u + k], U2[7 * k + v]) : k in 0..6 ]) : u in 0..6, v in 0..6 ]',
    },
    {
      id: 'h',
      source:
        'H0 := [ if(D0[7 * u + v] <= U3[7 * u + v], gap(u, v) / 2, 9) : u in 0..6, v in u + 1..6 ]',
    },
    { id: 'c', source: '{ segment((0, e), (H0[e], e)) : e in 0..20, H0[e] < 9 }' },
  ];
  const t0 = performance.now();
  const reason = run(cells).value.drawings.get('c')?.drawable.reason;
  const ms = performance.now() - t0;
  t.ok(reason?.startsWith('a set of segments'), `described: ${reason}`);
  t.ok(ms < 10_000, `in ${ms.toFixed(0)} ms`);
  t.end();
});

test('drawable (ticket 2003): a count leaves out the members a condition drops', t => {
  const reasonOf = (cells: Record<string, string> | CellInput[]) =>
    run(cells).value.drawings.get('c')?.drawable.reason;
  t.equal(
    reasonOf({ c: '{ (j, k) : j in 1..5, k in 1..5, k >= j }' }),
    'a set of 15 points, one per j in 1..5..1 and k in 1..5..1',
    'points: 15 of 25'
  );
  t.equal(
    reasonOf([
      { id: 'a', source: 'a := 2', slider: { min: 0, max: 5 } },
      { id: 'c', source: '{ (j, k) : j in 1..5, k in 1..5, k >= a }' },
    ]),
    'a set of points, one per j in 1..5..1 and k in 1..5..1',
    'a condition that reads a slider: no count'
  );
  t.match(
    reasonOf({ c: '{ y = k*x : k in 1..4, k != 2 }' }) ?? '',
    /^a set of 3 curves:/,
    'a family of graphs: 3 of 4'
  );
  t.equal(
    reasonOf({ c: '{ circle((k, 0), 0.3) : k in 1..6, k > 2 }' }),
    'a set of 4 circles, one per k in 1..6..1',
    'drawings: 4 of 6'
  );
  t.match(
    reasonOf({ c: '{ (t, k*t) : 0 <= t <= 1, k in 1..4, t > 0.5 }' }) ?? '',
    /^a set of 4 curves/,
    'a condition on the curve parameter leaves holes, not curves out'
  );
  t.match(
    reasonOf({ c: '{ k : k in 1..10, k > 3 }' }) ?? '',
    /^a set of 7 points/,
    'numbers: 7 of 10'
  );
  t.end();
});

test('drawable (ticket 2044): with no screen axes a cell is reported, not thrown', async t => {
  const { analyzeAndPlan } = await import('./analyze.js');
  const { composeRegistry } = await import('../registry/compose-registry.js');
  const registry = composeRegistry([]);
  for (const source of ['0', 'sin(1)', 'y = 1', '1 = 2']) {
    let messages: string[] = [];
    t.doesNotThrow(() => {
      const r = analyzeAndPlan(
        { cells: [{ id: 'c', source }], axes: [], complex: null, host: [] },
        { registry }
      );
      messages = r.diagnostics.map(d => d.message);
    }, `${source}: no throw`);
    t.ok(messages.length > 0, `${source}: says why it draws nothing`);
    t.notOk(
      messages.some(m => /undefined|are \)/.test(m)),
      `${source}: names no missing axis (${messages.join('; ')})`
    );
  }
  t.end();
});

test('drawable (ticket 2780): a named equation draws as the equation', t => {
  const written = run({ c: 'x^2 + y^2 = 1' });
  const cases: Record<string, string>[] = [
    { E: 'E := x^2 + y^2 = 1', c: 'E' },
    { E: 'E := x^2 + y^2 = 1', F: 'F := E', c: 'F' },
    { C: 'C(r) := x^2 + y^2 = r', c: 'C(1)' },
  ];
  for (const cells of cases) {
    const r = run(cells);
    t.deepEqual(
      r.diagnostics.filter(d => d.severity === 'error'),
      [],
      JSON.stringify(cells)
    );
    t.equal(drawable(r, 'c').kind, drawable(written, 'c').kind, 'an implicit curve');
  }
  t.equal(drawable(run({ E: 'E := y = x^2', c: 'E' }), 'c').kind, 'explicit-curve', 'a graph');
  t.equal(
    drawable(run({ R: 'R := y < x', c: 'R' }), 'c').kind,
    'condition-region',
    'a condition is no curve'
  );
  t.end();
});

test('drawable (ticket 2780): an equation with a true or false side is reported, not thrown', t => {
  for (const c of ['y = x = 2', 'x = y = 0', '(x > 0) = 1', '(x > 0) = (y > 0)', '{ y = x = 2 }']) {
    let codes: unknown[] = [];
    t.doesNotThrow(() => {
      codes = run({ c }).diagnostics.map(d => d.code);
    }, `${c}: no throw`);
    t.ok(codes.includes('number-needed'), `${c}: says why`);
  }
  t.end();
});
