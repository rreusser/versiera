/**
 * Ticket 0050: the type phase (docs/compiler.md §2.5).
 */

import test from 'tape';
import {
  OperationRegistry,
  type OperationSignature,
  createBuiltinRealLibrary,
  createComplexLibrary,
  isPurelyReal,
} from '@versiera/mathlib';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import { parseProgram } from './parse.js';
import { resolve } from './resolve.js';
import { order } from './order.js';
import { elaborate } from './elaborate.js';
import { inferTypes, type Typed } from './type.js';
import { children, type Node } from './ir.js';
import { symbolId } from './symbols.js';

function registryOf(complex = true): OperationRegistry {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  if (complex) registry.registerLibrary(createComplexLibrary());
  return registry;
}

function compile(
  cells: Record<string, string> | CellInput[],
  rest: Partial<ProgramInput> = {},
  registry = registryOf()
) {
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
  const elaborated = elaborate(ordered.value);
  const typed = inferTypes(elaborated.value, ctx);
  const earlier: Diagnostic[] = [
    ...parsed.diagnostics,
    ...resolved.diagnostics,
    ...ordered.diagnostics,
    ...elaborated.diagnostics,
  ];
  return { program: typed.value, diagnostics: typed.diagnostics, earlier };
}

/** The typed body of an expression or definition cell. */
function body(program: ReturnType<typeof compile>['program'], cellId: string): Node<Typed> {
  const stmt = program.cells.get(cellId);
  if (!stmt || (stmt.form !== 'expression' && stmt.form !== 'definition')) {
    throw new Error(`no body for ${cellId}`);
  }
  return stmt.body;
}

function allNodes(roots: readonly Node<Typed>[]): Node<Typed>[] {
  const out = new Map<number, Node<Typed>>();
  const visit = (n: Node<Typed>) => {
    if (out.has(n.id)) return;
    out.set(n.id, n);
    children(n).forEach(visit);
  };
  roots.forEach(visit);
  return [...out.values()];
}

test('type: z provided as x + i*y is complex; abs(z) is real', t => {
  const { program, diagnostics, earlier } = compile({ a: 'abs(z)', b: 'z' });
  t.deepEqual([...earlier, ...diagnostics], []);
  const z = program.definitions.get(symbolId('def:z'));
  t.equal(z?.ann.type, 'complex', 'the view variable z is complex');
  t.equal(body(program, 'b').ann.type, 'complex');
  const abs = body(program, 'a');
  t.equal(abs.ann.type, 'real', 'abs(z) is real');
  t.deepEqual(
    abs.ann.match?.signature.argTypes,
    ['complex'],
    'abs dispatched to its complex signature'
  );
  t.deepEqual(abs.ann.match?.coercions, [null]);
  t.end();
});

test('type: a user-written w := x + i*y is complex, and abs(w) is real', t => {
  const { program, diagnostics } = compile({ w: 'w := x + i*y', a: 'abs(w)' });
  t.deepEqual(diagnostics, []);
  t.equal(body(program, 'w').ann.type, 'complex');
  t.equal(body(program, 'a').ann.type, 'real');
  t.end();
});

test("type: a definition's type and constraint flow to every use", t => {
  const { program, diagnostics } = compile({
    w: 'w := x + i*y',
    r: 'r := x^2',
    u1: 'w * w',
    u2: 'abs(w) + w',
    u3: 'r',
    f: 'f(t) := t * w',
    u4: 'f(2)',
  });
  t.deepEqual(diagnostics, []);
  const refs = allNodes(
    [...program.cells.values()].flatMap(s => (s.form === 'expression' ? [s.body] : []))
  ).filter(n => n.op === 'ref' && n.symbol === 'def:w');
  t.ok(refs.length >= 4, 'w is used in four places');
  t.ok(
    refs.every(n => n.ann.type === 'complex'),
    'every use of w is complex'
  );
  t.equal(body(program, 'u1').ann.type, 'complex');
  t.equal(body(program, 'u2').ann.type, 'complex');
  t.equal(body(program, 'u4').ann.type, 'complex', 'through an inlined function');
  const r = body(program, 'u3');
  t.equal(r.ann.type, 'real');
  t.deepEqual(r.ann.constraint, body(program, 'r').ann.constraint, 'the constraint flows too');
  t.equal(r.ann.constraint?.real.min.value, 0, 'x^2 >= 0');
  t.end();
});

test('type: an inlined function is typed per call site', t => {
  const { program, diagnostics } = compile({
    f: 'f(t) := sin(t) * t',
    a: 'f(x)',
    b: 'f(z)',
  });
  t.deepEqual(diagnostics, []);
  t.equal(body(program, 'a').ann.type, 'real');
  t.equal(body(program, 'b').ann.type, 'complex');
  t.end();
});

test('type: a complex argument where a function takes real numbers', t => {
  const { program, diagnostics } = compile({
    a: 'floor(z)',
    b: 'atan2(z, 1)',
    c: 'x + 1',
    f: 'fract(z)',
  });
  t.deepEqual(
    diagnostics.map(d => [d.cellId, d.phase, d.code, d.range]),
    [
      ['a', 'type', 'complex-value', [6, 7]],
      ['b', 'type', 'complex-value', [6, 7]],
      ['f', 'type', 'complex-value', [6, 7]],
    ],
    'at the argument'
  );
  t.deepEqual([...program.cells.keys()], ['c'], 'failed cells are excluded; the rest go on');
  t.end();
});

// Ticket 0315: a count no signature has reads as a count, not as type lists.
test('type: a library call with the wrong number of arguments names the arity', t => {
  const { diagnostics } = compile({ a: 'y = sin(x, x)', b: 'atan2(x)', c: 'floor(z)' });
  t.deepEqual(
    diagnostics.map(d => [d.cellId, d.phase, d.code]),
    [
      ['a', 'type', 'wrong-argument-count'],
      ['b', 'type', 'wrong-argument-count'],
      ['c', 'type', 'complex-value'],
    ],
    'the count is checked before the kind'
  );

  const registry = registryOf();
  const real = (n: number): OperationSignature => ({
    argTypes: Array(n).fill('real'),
    returnType: 'real',
    targets: { 'js-runtime': { evaluate: () => 0 } },
  });
  registry.registerLibrary({
    name: 'arity-test',
    priority: 50,
    operations: [{ name: 'g2', signatures: [real(1), real(2)] }],
  });
  const several = compile({ d: 'g2(x, x, x)' }, {}, registry);
  t.deepEqual(
    several.diagnostics.map(d => d.code),
    ['wrong-argument-count'],
    'a function of one or two arguments given three'
  );
  t.end();
});

test('type: an error excludes the cell and its dependents', t => {
  const { program, diagnostics } = compile({
    g: 'g := floor(z)',
    h: 'h := g + 1',
    k: 'h * 2',
    ok: 'sin(x)',
  });
  t.deepEqual(
    diagnostics.map(d => [d.severity, d.cellId, d.code]),
    [
      ['error', 'g', 'complex-value'],
      ['warning', 'h', 'depends-on-error'],
      ['warning', 'k', 'depends-on-error'],
    ]
  );
  t.deepEqual([...program.cells.keys()], ['ok']);
  t.notOk(program.definitions.has(symbolId('def:g')), 'a failed definition is dropped');
  t.notOk(program.definitions.has(symbolId('def:h')));
  t.ok(program.definitions.has(symbolId('def:z')));
  t.end();
});

test('type: an error inside an inlined function is reported on the caller', t => {
  const { program, diagnostics } = compile({ f: 'f(t) := floor(t)', a: 'f(z)', b: 'f(x)' });
  t.deepEqual(
    diagnostics.map(d => [d.cellId, d.code, d.range]),
    [['a', 'complex-value', [2, 3]]],
    "at the argument in a's source"
  );
  t.ok(diagnostics[0].message.endsWith('(in f)'), 'and names the function that needs it real');
  t.deepEqual([...program.cells.keys()].sort(), ['b', 'f']);
  t.end();
});

test('type: comparisons, not, and, or are boolean', t => {
  const { program, diagnostics } = compile({
    a: 'x < 3',
    b: 'x <= y && y > 0',
    c: '!(x > 1) || x == 2',
    d: 'z == 1',
    e: 'true',
  });
  t.deepEqual(diagnostics, []);
  for (const id of ['a', 'b', 'c', 'd', 'e']) t.equal(body(program, id).ann.type, 'boolean', id);
  t.equal(body(program, 'a').ann.constraint, undefined, 'booleans carry no constraint');
  t.end();
});

test('type: booleans and numbers do not mix', t => {
  const { diagnostics } = compile({
    a: 'sin(x < 1)',
    b: '(x < 1) + 1',
    c: '!x',
    d: 'z < 1',
    e: '(x < 1) == 2',
  });
  t.deepEqual(
    diagnostics.map(d => [d.cellId, d.code]),
    [
      ['a', 'number-needed'],
      ['b', 'number-needed'],
      ['c', 'condition-needed'],
      ['d', 'complex-value'],
      ['e', 'number-needed'],
    ]
  );
  t.end();
});

test('type: x + 1i - 1i narrows to real by constraint, without the CAS', t => {
  for (const simplify of [false, true]) {
    const { program, diagnostics } = compile(
      { a: 'x + 1i - 1i', b: '1i * 1i', c: 'y < x + 1i - 1i' },
      { options: { simplify } }
    );
    t.deepEqual(diagnostics, [], `simplify: ${simplify}`);
    const a = body(program, 'a');
    t.equal(a.ann.type, 'real', 'x + 1i - 1i is real');
    t.ok(a.ann.constraint && isPurelyReal(a.ann.constraint));
    t.deepEqual(a.ann.match?.signature.argTypes, ['complex', 'complex'], 'computed in ℂ');
    t.deepEqual(a.ann.match?.coercions, ['complex', 'complex', 'complex']);
    t.equal(body(program, 'b').ann.type, 'real', 'i * i is real');
    t.equal(body(program, 'c').ann.type, 'boolean', 'and so it can be ordered');
  }
  t.end();
});

test('type: imaginary is a dispatch tag, never a type', t => {
  const { program, diagnostics } = compile({ a: '2i', b: 'i * y', c: 'x + 2i' });
  t.deepEqual(diagnostics, []);
  const types = allNodes(
    [...program.cells.values()].flatMap(s => (s.form === 'expression' ? [s.body] : []))
  ).map(n => n.ann.type);
  t.ok(types.every(ty => ty === 'real' || ty === 'complex' || ty === 'boolean'));
  const b = body(program, 'b');
  t.equal(b.ann.type, 'complex');
  // i dispatches as imaginary, and promotes to the complex signature.
  t.deepEqual(b.ann.match?.coercions, ['complex', 'complex']);
  t.end();
});

test('type: every arithmetic node and call records its signature', t => {
  const { program, diagnostics } = compile({
    a: 'x * y - sin(x) / 2',
    b: 'x ** 2 ** y',
    c: 'z * z',
  });
  t.deepEqual(diagnostics, []);
  const roots = [...program.cells.values()].flatMap(s => (s.form === 'expression' ? [s.body] : []));
  for (const n of allNodes(roots)) {
    if (
      n.op === 'call' ||
      ((n.op === 'sum' || n.op === 'product' || n.op === 'power') && children(n).length > 1)
    ) {
      t.ok(n.ann.match, `${n.op} ${n.id} has a match`);
      t.equal(n.ann.match?.coercions.length, children(n).length);
    }
  }
  t.deepEqual(body(program, 'c').ann.match?.coercions, [null, null], 'an exact match');
  t.end();
});

test('type: leaves', t => {
  const { program, diagnostics } = compile([
    { id: 'a', source: 'a := 1.5', slider: { min: 0, max: 2 } },
    { id: 'u', source: 'a * x' },
    { id: 'h', source: '@time + @width' },
    { id: 'p', source: 'pi' },
    { id: 'l', source: '2 + 3i' },
  ]);
  t.deepEqual(diagnostics, []);
  const u = body(program, 'u');
  const aRef = children(u)[0];
  t.equal(aRef.ann.type, 'real', 'a slider is real');
  t.deepEqual(
    [aRef.ann.constraint?.real.min.value, aRef.ann.constraint?.real.max.value],
    [0, 2],
    'a slider ranges over [min, max], not its current value'
  );
  t.equal(body(program, 'h').ann.type, 'real', 'host values are real');
  t.equal(body(program, 'p').ann.type, 'real');
  t.equal(body(program, 'p').ann.constraint?.real.min.value, Math.PI);
  t.equal(body(program, 'l').ann.type, 'complex');
  t.end();
});

test('type: constraints never carry NaN bounds', t => {
  const { program } = compile({ a: 'x / y', b: '0 * x / y' });
  for (const id of ['a', 'b']) {
    const c = body(program, id).ann.constraint;
    t.ok(c, id);
    const bounds = c ? [c.real.min, c.real.max, c.imag.min, c.imag.max].map(b => b.value) : [];
    t.notOk(bounds.some(Number.isNaN), `${id} has no NaN bound`);
  }
  t.end();
});

test('type: with no arithmetic operations registered, real arithmetic still types', t => {
  const { program, diagnostics } = compile({ a: 'x * y + 1', b: 'z' }, {}, registryOf(false));
  t.equal(body(program, 'a').ann.type, 'real');
  t.equal(body(program, 'a').ann.match, undefined, 'no signature to record');
  t.deepEqual(
    diagnostics.map(d => [d.cellId, d.path, d.message]),
    [
      [undefined, ['view', 'complex'], 'multiply(complex, real) has no signature'],
      ['b', undefined, 'depends on `z`, which has an error'],
    ],
    'complex arithmetic needs the registry'
  );
  t.notOk(program.cells.has('b'));
  t.notOk(program.definitions.has(symbolId('def:z')));
  t.end();
});

test('type: relation sides are typed; the phase is pure', t => {
  const { program, diagnostics } = compile({ r: 'y = sin(x)', s: 'x^2 + y^2 = 1' });
  t.deepEqual(diagnostics, []);
  const r = program.cells.get('r');
  t.equal(r?.form, 'relation');
  if (r?.form === 'relation') {
    t.equal(r.left.ann.type, 'real');
    t.equal(r.right.ann.type, 'real');
    t.equal(program.node(r.right.id), r.right, 'node() finds typed nodes');
  }
  t.end();
});

/** [min, max, minInclusive, maxInclusive] of a node's real range, and whether it is real. */
function realRange(n: Node<Typed>) {
  const c = n.ann.constraint;
  if (!c) return undefined;
  return {
    real: [c.real.min.value, c.real.max.value, c.real.min.inclusive, c.real.max.inclusive],
    imagZero: c.imag.min.value === 0 && c.imag.max.value === 0,
  };
}

test('type: abs(z) has constraint [0, ∞) × {0} (ticket 0225)', t => {
  const { program, diagnostics } = compile({ a: 'abs(z)' });
  t.deepEqual(diagnostics, []);
  t.deepEqual(realRange(body(program, 'a')), {
    real: [0, Infinity, true, false],
    imagZero: true,
  });
  t.end();
});

test('type: registry builtins declare constraint rules (ticket 0225)', t => {
  const { program, diagnostics } = compile([
    { id: 'a', source: 'a := 1.5', slider: { min: -2, max: 3 } },
    { id: 'abs', source: 'abs(x)' },
    { id: 'absA', source: 'abs(a)' },
    { id: 'sqrt', source: 'sqrt(x^2)' },
    { id: 'exp', source: 'exp(x)' },
    { id: 'cosh', source: 'cosh(x)' },
    { id: 'sin', source: 'sin(x)' },
    { id: 'cos', source: 'cos(x)' },
    { id: 'tanh', source: 'tanh(x)' },
    { id: 'atan', source: 'atan(x)' },
    { id: 'arg', source: 'arg(z)' },
    { id: 'floor', source: 'floor(a)' },
    { id: 'ceil', source: 'ceil(a)' },
    { id: 'round', source: 'round(a)' },
    { id: 'min', source: 'min(a, 1)' },
    { id: 'max', source: 'max(a, 1)' },
    { id: 'absA2', source: 'abs(a + 4i)' },
  ]);
  t.deepEqual(diagnostics, []);
  const r = (id: string) => realRange(body(program, id))?.real;
  t.deepEqual(r('abs'), [0, Infinity, true, false], 'abs(x) >= 0');
  t.deepEqual(r('absA'), [0, 3, true, true], 'abs over [-2, 3] is [0, 3]');
  t.equal(r('sqrt')?.[0], 0, 'sqrt(x^2) >= 0');
  // Closed where doubles reach the endpoint (ticket 0122): exp(-800) is 0.
  t.deepEqual(r('exp'), [0, Infinity, true, false], 'exp(x) >= 0');
  t.deepEqual(r('cosh'), [1, Infinity, true, false], 'cosh(x) >= 1');
  t.deepEqual(r('sin'), [-1, 1, true, true]);
  t.deepEqual(r('cos'), [-1, 1, true, true]);
  t.deepEqual(r('tanh'), [-1, 1, true, true]);
  t.deepEqual(r('atan'), [-Math.PI / 2, Math.PI / 2, true, true]);
  t.deepEqual(r('arg'), [-Math.PI, Math.PI, true, true]);
  t.deepEqual(r('floor'), [-2, 3, true, true]);
  t.deepEqual(r('ceil'), [-2, 3, true, true]);
  t.deepEqual(r('round'), [-2, 3, true, true]);
  t.deepEqual(r('min'), [-2, 1, true, true]);
  t.deepEqual(r('max'), [1, 3, true, true]);
  t.deepEqual(r('absA2'), [4, 5, true, true], '|a + 4i| over a in [-2, 3] is [4, 5]');
  for (const id of ['abs', 'exp', 'arg', 'absA2']) {
    t.ok(realRange(body(program, id))?.imagZero, `${id} is real`);
  }
  t.end();
});

test('type: a boolean used as a number has the hint of D45 B1 (f) towards if (ticket 2094)', t => {
  const { diagnostics } = compile({
    a: 'y = x * (x > 0)',
    b: 'y = (x > 0) * x',
    c: 'y = x * (x > 0 && x < 1)',
    d: 'y = -x * (x > 0)',
  });
  t.deepEqual(
    diagnostics.map(d => [d.cellId, d.code, d.fixes?.[0].edits?.[0].text]),
    [
      ['a', 'number-needed', 'if(x > 0, x, 0)'],
      ['b', 'number-needed', 'if(x > 0, x, 0)'],
      ['c', 'number-needed', 'if(x > 0 && x < 1, x, 0)'],
      ['d', 'number-needed', 'if(x > 0, 1, 0)'],
    ]
  );
  t.end();
});

// Ticket 2218: a constant fractional exponent that is not a literal yet
// (`3/5`) took the variable-exponent rule above, [0, ∞] with a closed
// infinite end, and `powerConstraint` refused fractional exponents. So a
// product of two such powers was unbounded, and a fractional power of it
// was complex: the gravitational-wave chirp's range end was refused.
test('type: a fractional power of a positive slider keeps its range', t => {
  const { program, diagnostics } = compile([
    { id: 'm1', source: 'm1 := 30', slider: { min: 5, max: 80 } },
    { id: 'm2', source: 'm2 := 30', slider: { min: 5, max: 80 } },
    { id: 'a', source: 'a := m1^(3/5)' },
    { id: 'q', source: 'q := (m1^(3/5) * m2^(1/5))^(5/3)' },
    { id: 'c', source: '{ (s, s) : q <= s <= 1 }' },
  ]);
  t.deepEqual(
    diagnostics.filter(d => d.severity === 'error').map(d => d.message),
    [],
    'the range end is real'
  );
  const a = body(program, 'a').ann.constraint!.real;
  t.ok(
    Math.abs(a.min.value - 5 ** 0.6) < 1e-12 && Math.abs(a.max.value - 80 ** 0.6) < 1e-12,
    'm1^(3/5) is [5^0.6, 80^0.6]'
  );
  const q = body(program, 'q');
  t.equal(q.ann.type, 'real', 'q is real');
  t.ok(q.ann.constraint!.real.min.value > 0, 'q is positive');
  t.end();
});

// Ticket 2171: a real power of a base that is never negative is real and
// never negative, whatever the exponent. Without it `abs(x)^p + abs(y)^p`
// (a p-norm with a slider `p`) was not known to be ≥ 0, so its root was
// guarded and computed in ℂ.
test('type: a power of a nonnegative base with a variable exponent is real and ≥ 0', t => {
  const { program, diagnostics } = compile({
    p: 'p := 2',
    a: 'abs(x)^p',
    b: '(abs(x)^p + abs(y)^p)^(1 / p)',
  });
  t.deepEqual(
    diagnostics.filter(d => d.severity !== 'info'),
    [],
    'no problems'
  );
  for (const id of ['a', 'b']) {
    const n = body(program, id);
    t.equal(n.ann.type, 'real', `${id} is real`);
    t.ok(n.ann.constraint && n.ann.constraint.real.min.value >= 0, `${id} is ≥ 0`);
    t.notOk(n.ann.project, `${id} needs no projection from ℂ`);
  }
  t.end();
});

test('1426: an error inside a called function is marked at the call, in the text that has it', t => {
  const marked = (cells: Record<string, string>, id: string) => {
    const d = compile(cells).diagnostics.find(e => e.cellId === id && e.severity === 'error');
    return [d?.code, d?.range && cells[id].slice(...d.range), d?.message.endsWith('(in f)')];
  };
  const cases: [Record<string, string>, string, string][] = [
    [{ f: 'f(a) := 22222 * sin(a, a)', c: 'y = f(x)' }, 'wrong-argument-count', 'f(x)'],
    [{ f: 'f(a) := 1 + (a > 0)', c: 'y = 2 * f(x)' }, 'number-needed', 'f(x)'],
    [{ f: 'f(a) := 1 + (a > 0)', g: 'g(u) := 2 * f(u)', c: 'y = g(x)' }, 'number-needed', 'g(x)'],
  ];
  for (const [cells, code, call] of cases)
    t.deepEqual(marked(cells, 'c'), [code, call, true], cells.f);
  t.end();
});
