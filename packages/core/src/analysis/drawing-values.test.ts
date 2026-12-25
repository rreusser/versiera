/**
 * Ticket 1343: drawings and strings are values (D52 §6–§7). A drawing can
 * be named, returned and collected; `polygon` takes one list; a string
 * can be named, passed, joined with `+` and compared with `==`/`!=`.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, DiagnosticCode } from './input.js';

function run(cells: CellInput[] | Record<string, string>) {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  const list = Array.isArray(cells)
    ? cells
    : Object.entries(cells).map(([id, source]) => ({ id, source }));
  return analyzeAndPlan({ cells: list, axes: ['x', 'y'], complex: 'z' }, { registry });
}

type Run = ReturnType<typeof run>;

const problems = (r: Run) =>
  r.diagnostics
    .filter(d => d.severity === 'error' || d.severity === 'warning')
    .map(d => `${d.cellId}: ${d.message}`);

const drawable = (r: Run, id: string) => r.value.plan.cells[id].drawing.drawable;

const MUST_WORK: Record<string, string> = {
  c: 'c := circle((0, 0), 1)',
  drawC: 'c',
  dot: 'dot(p) := circle(p, 0.1)',
  oneDot: 'dot((1, 2))',
  label: 'label(p, s) := text(s, p + (0, 0.2))',
  oneLabel: "label((1, 2), 'A')",
  dots: '{ dot((k, k^2)) : k in 1..5 }',
  V: 'V := [ (0, 0), (2, 0), (1, 1.5) ]',
  tri: 'polygon(V)',
  hept: 'polygon([ (cos(t), sin(t)) : t in 0..2*pi..(2*pi/7) ])',
  between: 'polygon(join([ (t, t^2) : t in 0..1..0.05 ], [ (t, t) : t in 1..0..-0.05 ]))',
  name: "name := 'peak'",
  shown: "text('${name}: ${max([1, 4, 9])}', (0, 1))",
  joined: "text(name + ' value', (0, 2))",
  eq: "name == 'peak'",
  ne: "name != 'peak'",
  strings: "[ 'a', 'b', 'c' ]",
};

test('1343: every line of "What must work" plans without a problem', t => {
  t.deepEqual(problems(run(MUST_WORK)), [], 'no errors or warnings');
  t.end();
});

test('1343: what each line draws', t => {
  const r = run(MUST_WORK);
  const kind = (id: string) => drawable(r, id).kind;
  t.equal(kind('c'), 'none', 'a definition draws nothing');
  t.equal(kind('drawC'), 'circle', 'c draws it');
  t.equal(drawable(r, 'oneDot').reason, 'a circle with center (1, 2) and radius 0.1');
  t.equal(kind('oneLabel'), 'text', 'a string parameter');
  t.equal(drawable(r, 'dots').reason, 'a set of 5 circles, one per k in 1..5..1', 'five circles');
  t.equal(drawable(r, 'tri').reason, 'a polygon with 3 vertices');
  t.match(
    drawable(r, 'hept').reason,
    /^a polygon with a vertex at \(cos\(t\), sin\(t\)\) for each t/
  );
  t.equal(kind('between'), 'polygon', 'the region between two curves');
  const shown = drawable(r, 'shown');
  if (shown.kind !== 'text') return t.fail('text');
  t.deepEqual(shown.drawings[0].parts, ['peak: ', ''], 'a string hole is spliced in');
  const joined = drawable(r, 'joined');
  if (joined.kind !== 'text') return t.fail('text');
  t.equal(joined.drawings[0].content, 'peak value', '+ joins strings');
  const lit = (id: string) => {
    const s = r.value.program.cells.get(id);
    return s?.form === 'expression' && s.body.op === 'literal' ? s.body.value : undefined;
  };
  t.equal(lit('eq'), true, "name == 'peak'");
  t.equal(lit('ne'), false, "name != 'peak'");
  t.match(drawable(r, 'strings').reason, /^a list of 3 strings/);
  t.end();
});

test('1343: `+` keeps placeholders live', t => {
  const r = run([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'l', source: "text('a = ${a}' + '!', (0, 0))" },
  ]);
  t.deepEqual(problems(r), []);
  const d = drawable(r, 'l');
  if (d.kind !== 'text') return t.fail('text');
  t.deepEqual(d.drawings[0].parts, ['a = ', '!'], 'the parts around the hole');
  t.equal(d.drawings[0].holes?.length, 1, 'one hole, the slider');
  t.end();
});

test('1343: the type errors', t => {
  const cases: [string, DiagnosticCode][] = [
    ['circle((0, 0), 1) + 1', 'drawing-arithmetic'],
    ['polygon({ (0,0), (1,0), (0,1) })', 'no-order'],
    ['polygon((0,0), (1,0), [(0,1)])', 'wrong-argument'],
    ["'a' + 1", 'string-arithmetic'],
    ["1 + 'a'", 'string-arithmetic'],
    ["'a' < 'b'", 'string-arithmetic'],
    ["'a' * 2", 'number-needed'],
    ["-'a'", 'number-needed'],
    ["circle('a', 1)", 'wrong-argument'],
  ];
  for (const [source, code] of cases) {
    const r = run([{ id: 'c', source }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error');
    t.equal(errors.length, 1, `${source}: one error`);
    t.equal(errors[0]?.phase, 'type', `${source}: a type error`);
    t.equal(errors[0]?.code, code, `${source}: ${errors[0]?.message}`);
  }
  t.end();
});

test('1374: a list of drawings of several kinds draws each kind', t => {
  const r = run({
    c: "[ circle((0, 0), 1), segment((0, 0), (1, 1)), circle((2, 0), 1), text('r', (0.5, 0.5)) ]",
  });
  t.deepEqual(problems(r), [], 'no problem');
  const d = drawable(r, 'c');
  t.equal(d.kind, 'circle', 'its kind is the first');
  t.deepEqual(
    'kinds' in d ? d.kinds : undefined,
    ['circle', 'segment', 'text'],
    'its kinds in order'
  );
  t.match(d.reason, /4 drawings.*\(circles, segments and texts\)/, 'the reason names them');
  const stages = r.value.plan.stages.flatMap(s =>
    s.kind === 'cpu-drawings' && s.cellId === 'c' ? [s] : []
  );
  t.deepEqual(
    stages.map(s => [s.drawing, s.items.length]),
    [
      ['circle', 2],
      ['segment', 1],
      ['text', 1],
    ],
    'one stage per kind, its members in order'
  );
  t.deepEqual(
    r.value.plan.cells.c.stages.slice(-3),
    stages.map(s => s.id),
    "the cell's stages list them"
  );
  t.end();
});

test('1343: what is a limit', t => {
  const cmp = run([
    { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
    { id: 'c', source: "'${a}' == '1'" },
  ]);
  t.deepEqual(
    cmp.diagnostics.filter(d => d.severity === 'error'),
    [],
    'comparing strings with placeholders plans (ticket 1373)'
  );
  t.end();
});
