/**
 * Host values that are not numbers: `@pointer` (a point), `@pointerOver`
 * and `@pressed` (booleans), ticket 1391; `@colorScheme` (a string), tickets 2076, 2526.
 */

import test from 'tape';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { CellInput, ColorScheme } from './input.js';
import { stagesTriggeredBy } from './plan.js';
import type { SymbolId } from './symbols.js';
import { createEvaluatorFromKernels } from '../evaluator/evaluator.js';
import { referenceKernels } from '../evaluator/interpret.js';

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

const sym = (s: string) => s as SymbolId;
const PX = sym('host:pointer.x');
const PY = sym('host:pointer.y');
const OVER = sym('host:pointerOver');
const PRESSED = sym('host:pressed');
const RANGES = {
  ranges: { [sym('axis:x')]: [-3, 3], [sym('axis:y')]: [-2, 2] } as Record<
    SymbolId,
    [number, number]
  >,
};

function plan(cells: readonly CellInput[], colorScheme?: ColorScheme) {
  const ctx = context();
  const r = analyzeAndPlan(
    { cells, axes: ['x', 'y'], complex: 'z', ...(colorScheme ? { colorScheme } : {}) },
    ctx
  );
  return { ...r.value, ctx, diagnostics: r.diagnostics };
}

function evaluator(p: ReturnType<typeof plan>) {
  return createEvaluatorFromKernels(p.plan, referenceKernels(p.plan, p.program, p.ctx), {
    layouts: {},
  });
}

const problems = (p: ReturnType<typeof plan>) =>
  p.diagnostics.filter(d => d.severity !== 'info').map(d => `${d.cellId}: ${d.message}`);

test('1391: pointer is the point under the pointer, NaN until it enters', t => {
  const p = plan([{ id: 'a', source: '@pointer' }]);
  t.deepEqual(problems(p), []);
  const ev = evaluator(p);
  const at = () => {
    const out = ev.run(ev.all(), RANGES);
    const set = Object.values(out.sets).find(s => s.cellId === 'a')!;
    return [set.xs[0], set.ys[0]];
  };
  // The viewer writes NaN until the pointer first enters.
  ev.setUniform(PX, NaN);
  ev.setUniform(PY, NaN);
  const before = at();
  t.ok(
    before.every(v => v === undefined || Number.isNaN(v)),
    `not drawn before the pointer has entered (${before})`
  );
  t.ok(ev.setUniform(PX, 1.5).length > 0, 'a move re-runs the point');
  ev.setUniform(PY, -0.5);
  t.deepEqual(at(), [1.5, -0.5], 'the point follows the pointer');
  t.end();
});

test("1391: text('${@pointer}', @pointer) labels the point with its coordinates", t => {
  const p = plan([{ id: 'l', source: "text('${@pointer}', @pointer)" }]);
  t.deepEqual(problems(p), []);
  const d = p.plan.cells['l'].drawing.drawable;
  if (d.kind !== 'text') return t.fail('text');
  t.deepEqual(d.drawings[0].parts, ['(', ', ', ')'], 'a tuple is shown as written');
  t.equal(d.drawings[0].holes?.length, 2, 'one hole per coordinate');
  t.end();
});

test('1391: the two-cell switch between an animated point and the pointer', t => {
  const p = plan([
    { id: 'a', source: '(cos(@time), sin(@time))', display: { omit: '@pointerOver' } },
    { id: 'b', source: '@pointer', display: { omit: '!@pointerOver' } },
  ]);
  t.deepEqual(problems(p), []);
  const ev = evaluator(p);
  ev.run(ev.all(), RANGES);
  t.equal(ev.display('a').omit, 0, 'off the plot: the animated point draws');
  t.equal(ev.display('b').omit, 1, 'off the plot: the pointer is omitted');
  ev.run(ev.setUniform(OVER, 1), RANGES);
  t.equal(ev.display('a').omit, 1, 'over the plot: the animated point is omitted');
  t.equal(ev.display('b').omit, 0, 'over the plot: the pointer draws');
  ev.run(ev.setUniform(OVER, 0), RANGES);
  t.equal(ev.display('a').omit, 0, 'and back');
  t.end();
});

test('1391: pointerOver and pressed are booleans; their slots are uniforms', t => {
  const p = plan([{ id: 'a', source: 'y = if(@pressed, 1, 2)' }]);
  t.deepEqual(problems(p), []);
  t.ok(
    stagesTriggeredBy(p.plan, { kind: 'uniform', symbol: PRESSED }).length > 0,
    'a press re-runs the curve'
  );
  t.notOk(
    p.plan.stages.some(s => s.kind === 'gpu-field' || s.kind === 'gpu-shader'),
    'no shader'
  );
  const errorOf = (source: string) =>
    plan([{ id: 'a', source }]).diagnostics.find(d => d.severity === 'error');
  t.ok(errorOf('y = @pressed * x'), 'a boolean is not a number');
  t.ok(errorOf('pointer.x'), "pointer's parts can't be named");
  t.end();
});

test('2858: playing is a boolean in a uniform slot, and does not animate the plot', t => {
  const p = plan([{ id: 'a', source: 'y = if(@playing, 1, 2)' }]);
  t.deepEqual(problems(p), []);
  t.ok(
    stagesTriggeredBy(p.plan, { kind: 'uniform', symbol: sym('host:playing') }).length > 0,
    'play and pause re-run the curve'
  );
  t.notOk(p.plan.continuous, 'only `@time` makes a plot animated');
  const not = plan([{ id: 'a', source: 'y = if(!@playing, 1, 2)' }]);
  t.deepEqual(problems(not), [], '`!@playing` is a condition');
  t.ok(
    plan([{ id: 'a', source: 'y = @playing * x' }]).diagnostics.some(d => d.severity === 'error'),
    'a boolean is not a number'
  );
  t.end();
});

test('2858: point-draggable is a condition for the whole drawing', t => {
  const of = (condition: string) =>
    plan([
      { id: 'a', source: 'a := 1', slider: { min: 0, max: 2 } },
      { id: 'p', source: '(a, 0)', display: { 'point-draggable': condition } },
    ]);
  const p = of('!@playing');
  t.deepEqual(problems(p), []);
  const ev = evaluator(p);
  ev.run(ev.all(), RANGES);
  ev.run(ev.setUniform(sym('host:playing'), 1), RANGES);
  t.equal(ev.display('p')['point-draggable'], 0, 'playing: not draggable');
  ev.run(ev.setUniform(sym('host:playing'), 0), RANGES);
  t.equal(ev.display('p')['point-draggable'], 1, 'paused: draggable');
  t.ok(
    of('a').diagnostics.some(d => d.severity === 'error' && /takes a condition/.test(d.message)),
    'a number is not a condition'
  );
  t.end();
});

test('1391: a plot that reads none of them has no pointer slot', t => {
  const p = plan([{ id: 'a', source: 'y = sin(x - @time)' }]);
  const names = p.plan.slots.flatMap(s => (s.source.kind === 'host' ? [s.source.name] : []));
  t.deepEqual(names, ['time']);
  for (const s of [PX, PY, OVER, PRESSED]) {
    t.deepEqual(
      stagesTriggeredBy(p.plan, { kind: 'uniform', symbol: s }),
      [],
      `${s} re-runs nothing`
    );
  }
  t.end();
});

test('1391: a shader cell reads u.pointer as a vec2f, u.pressed as a u32', t => {
  const p = plan([
    {
      id: 's',
      kind: 'shader',
      source:
        'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(u.pointer.x, f32(u.pressed), 0, 1); }',
    },
  ]);
  t.deepEqual(problems(p), []);
  const stage = p.plan.stages.find(s => s.kind === 'gpu-shader');
  if (stage?.kind !== 'gpu-shader') return t.fail('a shader stage');
  const types = Object.fromEntries(stage.inputs.map(i => [i.name, i.type]));
  t.deepEqual(types, { pointer: 'vec2f', pressed: 'u32' });
  t.end();
});

test("D63 S2: a cell named pointer, pointerOver, pressed or colorScheme is the user's", t => {
  for (const name of ['pointer', 'pointerOver', 'pressed', 'colorScheme']) {
    const p = plan([
      { id: 'd', source: `${name} := 1` },
      { id: 'a', source: `y = ${name}` },
    ]);
    t.deepEqual(problems(p), [], `${name}: no problem`);
    t.deepEqual(
      p.diagnostics.filter(d => d.cellId === 'd' && d.phase === 'resolve'),
      [],
      `${name}: no shadow diagnostic, the host value is @${name}`
    );
  }
  t.end();
});

test('2076, 2526: colorScheme is the string the plan was made for, and folds', t => {
  for (const scheme of ['light', 'dark'] as const) {
    const p = plan(
      [
        { id: 'a', source: "y = if(@colorScheme == 'dark', 1, 2)" },
        { id: 'l', source: "text('${@colorScheme} scheme', (0, 0))" },
      ],
      scheme
    );
    t.deepEqual(problems(p), [], `${scheme}: no problem`);
    t.equal(p.plan.colorScheme, scheme, `${scheme}: the plan says which scheme it read`);
    t.deepEqual(p.plan.slots, [], `${scheme}: a constant, no slot`);
    const d = p.plan.cells['l'].drawing.drawable;
    if (d.kind !== 'text') return t.fail('text');
    t.equal(d.drawings[0].content, `${scheme} scheme`, `${scheme}: the text`);
  }
  t.equal(plan([{ id: 'a', source: 'y = x' }]).plan.colorScheme, undefined, 'unread: no scheme');
  t.equal(
    plan([
      { id: 'd', source: "colorScheme := 'x'" },
      { id: 'a', source: "y = if(colorScheme == 'x', 1, 2)" },
    ]).plan.colorScheme,
    undefined,
    'shadowed: no scheme'
  );
  t.equal(
    plan([{ id: 'a', source: 'y = x', display: { omit: "@colorScheme == 'dark'" } }]).plan
      .colorScheme,
    'light',
    'a display expression reads it, light by default'
  );
  const shader = plan([
    {
      id: 's',
      kind: 'shader',
      source: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(u.colorScheme); }',
    },
  ]);
  t.ok(
    shader.diagnostics.some(d => d.severity === 'error' && /string/.test(d.message)),
    'a shader cannot read a string'
  );
  // D62 T0: the old name is no alias.
  const old = plan([{ id: 'a', source: "y = if(theme == 'dark', 1, 2)" }]);
  t.ok(
    old.diagnostics.some(
      d => d.severity === 'error' && d.phase === 'resolve' && /colorScheme/.test(d.message)
    ),
    'theme is a resolve error that names colorScheme'
  );
  t.end();
});

test('2526: a cell color that reads colorScheme is one constant color, no slot', t => {
  for (const scheme of ['light', 'dark'] as const) {
    const p = plan(
      [
        {
          id: 'a',
          source: 'y = x',
          display: { color: "if(@colorScheme == 'dark', color('white'), color('black'))" },
          colors: ['color'],
        },
      ],
      scheme
    );
    const c = p.plan.display.a?.color;
    t.equal(c?.kind, 'color', `${scheme}: planned as a color`);
    if (c?.kind !== 'color') continue;
    t.equal(c.rate, 'constant', `${scheme}: constant, not uniform`);
    t.equal(p.plan.slots.length, 0, `${scheme}: no uniform slot`);
    t.equal(p.plan.colorScheme, scheme, `${scheme}: the plan reads the scheme`);
  }
  t.end();
});
