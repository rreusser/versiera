/**
 * Ticket 1336: the table of limits (D55 §2). Every message reads as a
 * gap in the implementation, never as a rule, and every limit is
 * produced by at least one program, with the code `not-supported`.
 */

import test from 'tape';
import { existsSync, readdirSync } from 'node:fs';
import {
  OperationRegistry,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/mathlib';
import { analyzeAndPlan } from './analyze.js';
import type { Limit, LimitId } from './limits.js';
import { LIMITS, limitMessage, notSupported, subjectOf } from './limits.js';
import { REDUCE_MAX, REDUCE_ONCE_MAX } from './type.js';
import { createMath } from '../api/math.js';

const RULE_WORDS = /can't|cannot|must|\bonly\b|not allowed|\(D\d/i;

test('1336: no limit is worded as a rule', t => {
  for (const [id, limit] of Object.entries(LIMITS)) {
    const text = [limit.what, 'instead' in limit ? limit.instead : ''].join(' ');
    t.notOk(RULE_WORDS.test(text), `${id}: "${text}"`);
    t.ok(/^[a-z]+(-[a-z]+)*$/.test(id), `${id}: kebab-case`);
  }
  t.end();
});

test('2832: a limit names a ticket only while it is open', t => {
  const tickets = new URL('../../../../tickets', import.meta.url);
  if (!existsSync(tickets)) {
    t.skip('tickets/ is not in the public mirror');
    return t.end();
  }
  const open = readdirSync(tickets);
  for (const [id, limit] of Object.entries(LIMITS as Record<string, Limit>)) {
    if (limit.ticket === undefined) continue;
    const start = `${String(limit.ticket).padStart(4, '0')}-`;
    t.ok(
      open.some(name => name.startsWith(start)),
      `${id}: ticket ${limit.ticket} is open`
    );
  }
  t.end();
});

test('1336: limitMessage and notSupported', t => {
  t.equal(
    limitMessage('roots-degree'),
    `${subjectOf('roots-degree')} is not supported yet`,
    'what, then "is not supported yet"'
  );
  t.equal(
    limitMessage('continuous-value', 'S'),
    `${subjectOf('continuous-value')} is not supported yet (S); ${LIMITS['continuous-value'].instead}`,
    'the detail in parentheses, then the way to write it today'
  );
  const d = notSupported('long-sum', { phase: 'type', cellId: 'c' });
  t.deepEqual(
    d,
    {
      severity: 'error',
      phase: 'type',
      cellId: 'c',
      message: limitMessage('long-sum'),
      code: 'not-supported',
      limit: 'long-sum',
    },
    'a diagnostic with the code'
  );
  t.ok(LIMITS['long-sum'].what.includes(String(REDUCE_MAX)), 'long-sum names REDUCE_MAX');
  t.ok(LIMITS['long-sum'].what.includes(String(REDUCE_ONCE_MAX)), 'and REDUCE_ONCE_MAX');
  t.end();
});

/**
 * One program per limit, as cells. `display-not-per-sample` is a warning
 * with its own code, produced by the display tests
 * (`display-sample.test.ts`, `display-per-element.test.ts`),
 * `compile-value` by the facade (below), and `lifted-display` by
 * `lifting.test.ts`, which writes display cells. The fitted calls'
 * limits other than `fit-outside-display` are in display properties:
 * `fit.test.ts` produces them. `stage-steps` comes when a drawing is
 * computed: `evaluator/steps.test.ts`, as does
 * `collection-size`: `evaluator/cut-short.test.ts`, and `function-range`,
 * of a library's function: plot's `function-range.test.ts`.
 * `editable-long-list` needs an editable cell: `evaluator/editable.test.ts`.
 */
const PRODUCES: Record<
  Exclude<
    LimitId,
    | 'display-not-per-sample'
    | 'editable-long-list'
    | 'shader-collection'
    | 'compile-value'
    | 'stage-steps'
    | 'collection-size'
    | 'function-range'
    | 'lifted-display'
    | 'fit-in-number-property'
    | 'fit-count'
    | 'fit-nested'
    | 'fit-ends-per-sample'
    // A display property per drawing of a set: `display-per-element.test.ts`.
    | 'style-across-drawing'
    // A display condition (ticket 2315): plot's `readout.test.ts`.
    | 'readout-varies'
    // In a display property: below, with the sets that draw (ticket 2233).
    | 'style-over-list'
    | 'index-over-kinds'
    // Reported by plot, which folds the view (ticket 2068).
    | 'view-host-value'
    // Reported by plot, which knows what a drag can move (ticket 2866): `point-drag.test.ts`.
    | 'drag-computed-points'
    // Of a cell marked editable (ticket 2391): `evaluator/editable.test.ts`.
    | 'editable-string-use'
    // Of a library's function: `capability.test.ts`, `stage.test.ts`.
    | 'function-target'
    | 'region-function'
  >,
  string[]
> = {
  'pick-member': ['k := 1', '[{ (t, t) : 0 <= t <= 1 }, { (t, 0) : 0 <= t <= 1, t != 0.5 }][k]'],
  'drawing-choice-in-list': [
    '[if(@time > 1, circle((0, 0), 1), polygon([(0, 0), (1, 0), (0, 1)]))]',
  ],
  'format-chosen': ['n := @time', "text(format(1, '.${n}f'), (0, 0))"],
  'formatted-string-use': ["format(1, '.1f') == '1.0'"],
  'if-value': ['if(@time > 1, { (t, t) : 0 <= t <= 1 }, { (t, 0) : 0 < t <= 1 })'],
  'if-missing-value': ['if(x > 0, polygon([ (t, t^2) : t in 0..3 ]))'],
  'family-of-fields': ['a := {1, 2, 3}', 'a * x + y'],
  'continuous-value': ['{ { (s, t) : 0 <= s <= 1 } : 0 <= t <= 1 }'],
  'deep-nesting': [`y = ${'sin('.repeat(600)}x${')'.repeat(600)}`],
  recursion: ['a := 0.5', 'X(k) := if(k == 0, a, 2 * X(k - 1))', 'X(3)'],
  'iterate-state': ['f(L) := join(L, [1])', 'iterate(f, [1, 2], 65)'],
  'derivative-rule': ['g := diff(factorial)'],
  'derivative-loop': ['f(t) := iterate(cos, t, 3)', 'g := diff(f)'],
  'derivative-value': ['f(t) := [t, 2]', 'g := diff(f)'],
  'derivative-field': ['G := grad(x * y)', 'G(1, 2)'],
  'language-function-argument': ['each(g, p) := g(p, 1)', 'each(circle, (0, 0))'],
  'long-iterate': ['y = iterate(cos, x, 70000)'],
  'family-over-list': [
    'S := { (t, s) : 0 <= t <= 1, 0 <= s <= 1 }',
    'C := { (t, t) : 0 <= t <= 1 }',
    '[S, C]',
  ],
  'field-beside-drawing': ['[z^2, circle(0, 1)]'],
  'equality-condition': ['{ (t, 0) : 0 <= t <= 4, sin(t) == 0 }'],
  'drawing-kinds-mixed': ['[ circle((0, 0), 1), polygon([ (k, k ** 2) : k in 0..3 ]) ]'],
  'drawings-continuous': ['{ circle((t, 0), 1) : 0 <= t <= 1 }'],
  'string-compare-per-pixel': ['a := 1', "sum(if('${k}${a}' == '${a}${k}', x * y, x), k in 1..3)"],
  'lift-size': [
    'a := { k : k in 1..100 }',
    'b := { k : k in 1..100 }',
    'c := { k : k in 1..100 }',
    '(a, b + c)',
  ],
  'range-reads-interval': ['{ (t, k) : 0 <= t <= 1, k in 0..floor(3*t) }'],
  'range-reads-later-binding': ['[ (j, k) : k in j..3, j in 1..3 ]'],
  'field-of-points': ['(x, 1)'],
  'three-parameter-patch': ['{ (t, s) : 0 <= t <= 1, 0 <= s <= 1, u in 0..1..0.5 }'],
  'long-sum': ['y = sum(sin(k * x), k in 1..65537)'],
  'flow-reads-axes': ['flow((y, -x), (x, 0), 1)'],
  'list-function-per-sample': ['fft([sin(k * x) : k in 0..7])[1] * y'],
  'roots-degree': ['roots(x^300)'],
  'roots-continuous': ['g := y', 'sum(abs(roots(z^2 + g)))'],
  'vector-field': ['(y, -x)'],
  'set-over-axes': ['{ (x^2, y) : y < x }'],
  'color-picture': ["colormap(x, 'viridis')"],
  'fit-outside-display': ['y = normalize(sin(x))'],
  'color-string-placeholder': ['h := 30', "c := color('hwb(${h} 10% 10%)')"],
};

function context() {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  return { registry };
}

test('1336: every limit is produced by a program, with the code not-supported', t => {
  for (const [id, sources] of Object.entries(PRODUCES) as [LimitId, string[]][]) {
    const cells = sources.map((source, k) => ({ id: `c${k}`, source }));
    const r = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, context());
    const found = r.diagnostics.find(d => d.limit === id);
    t.ok(
      found,
      `${id}: ${sources.join('; ')}` +
        (found ? '' : ` → ${JSON.stringify(r.diagnostics.map(d => [d.code, d.message]))}`)
    );
  }
  t.end();
});

test('1402: a list or a set read in a shader is a limit', t => {
  for (const of of ['[1, 2]', '{1, 2}', '1..3']) {
    const r = analyzeAndPlan(
      {
        cells: [
          { id: 'L', source: `L := ${of}` },
          {
            id: 's',
            kind: 'shader',
            source: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(u.L); }',
          },
        ],
        axes: ['x', 'y'],
        complex: 'z',
      },
      context()
    );
    const [error] = r.diagnostics.filter(d => d.severity === 'error');
    t.equal(error?.limit, 'shader-collection', of);
    t.equal(error?.cellId, 's', `${of}: on the shader`);
  }
  t.end();
});

test('1336: compiling a list of unknown length, a curve or a drawing is a limit', t => {
  const math = createMath();
  for (const source of ['1..n', '{ (t, t) : 0 <= t <= 1 }', 'circle((0, 0), 1)']) {
    t.throws(
      () => math.compile(source),
      (e: unknown) =>
        e instanceof Error &&
        e.message.startsWith(`${subjectOf('compile-value')} is not supported yet`),
      source
    );
  }
  t.end();
});

test('1902: a field of points suggests an interval, not a list', t => {
  const r = analyzeAndPlan(
    { cells: [{ id: 'c0', source: '(x, -sin(x))' }], axes: ['x', 'y'], complex: 'z' },
    context()
  );
  const found = r.diagnostics.find(d => d.code === 'not-supported');
  t.ok(found, 'not-supported');
  t.ok(
    found?.message.endsWith(
      'use a set over an interval `{ … : a <= t <= b }` or an equation `y = …`'
    ),
    found?.message
  );
  t.notOk(found?.message.includes('t in …'), 'no list hint');
  t.end();
});

test('2182: a comparison read elsewhere than as a value is no region', t => {
  const plan = (cells: Record<string, string>) =>
    analyzeAndPlan(
      {
        cells: Object.entries(cells).map(([id, source]) =>
          id === 'omitted'
            ? { id, source, display: { omit: 'x < 0' }, perSample: { 'explicit-curve': ['omit'] } }
            : { id, source }
        ),
        axes: ['x', 'y'],
        complex: 'z',
      },
      context()
    );
  const r = plan({
    a: 'a := 2',
    b: 'b := x > 0',
    usesB: 'y = if(b, x, 0)',
    cond: 'y = if(abs(x) <= 1, sqrt(1 - x^2))',
    clause: '{ (t, t^2) : -1 <= t <= 1, t < 0.5 }',
    omitted: 'y = x',
    noAxis: 'a < 3',
  });
  t.deepEqual(
    r.diagnostics.filter(d => d.severity !== 'info').map(d => [d.cellId, d.message]),
    [],
    'no error or warning'
  );
  const kind = (id: string) => r.value.plan.cells[id].drawing.drawable.kind;
  t.equal(kind('b'), 'none', 'b is a definition');
  t.equal(kind('usesB'), 'explicit-curve', 'a named comparison read in a condition draws');
  t.equal(kind('cond'), 'explicit-curve', 'a condition in `if`');
  t.equal(kind('clause'), 'parametric-curve', 'a set-builder clause');
  t.equal(kind('omitted'), 'explicit-curve', 'a condition in `omit`');
  t.equal(kind('noAxis'), 'none', 'a comparison with no axis draws nothing, with no error');
  t.end();
});

test('2195: a recursion is a limit; a circular definition is an error', t => {
  const plan = (cells: Record<string, string>) =>
    analyzeAndPlan(
      {
        cells: Object.entries(cells).map(([id, source]) => ({ id, source })),
        axes: ['x', 'y'],
        complex: 'z',
      },
      context()
    ).diagnostics.filter(d => d.severity === 'error');
  const limited = (cells: Record<string, string>, id: string, label: string) => {
    const d = plan(cells).filter(x => x.cellId === id);
    t.equal(d.length, 1, `${label}: one error`);
    t.equal(d[0]?.code, 'not-supported', `${label}: not supported`);
    t.ok(d[0]?.message.includes('reads itself'), `${label}: says it reads itself`);
  };
  limited(
    { a: 'a := 0.5', X: 'X(k) := if(k == 0, a, 3 * X(k - 1) * (1 - X(k - 1)))' },
    'X',
    'a function that calls itself'
  );
  limited(
    { L: 'L := [ if(k == 0, 0.5, 3 * L[k - 1]) : k in 0..10 ]' },
    'L',
    'a list reading earlier members'
  );
  for (const [label, cells, id] of [
    ['a value', { a: 'a := a + 1' }, 'a'],
    ['a list over itself', { M: 'M := [ 2 * v : v in M ]' }, 'M'],
  ] as const) {
    const d = plan(cells).filter(x => x.cellId === id);
    t.ok(
      d.length >= 1 && d.every(x => x.code !== 'not-supported'),
      `${label}: an error, not a limit`
    );
  }
  t.end();
});

test('2230: a set over a written-out list of numbers draws one member per number', t => {
  const reason = (sources: string[]) => {
    const cells = sources.map((source, k) => ({ id: `c${k}`, source }));
    const r = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, context());
    const last = `c${sources.length - 1}`;
    const errors = r.diagnostics.filter(d => d.cellId === last && d.severity === 'error');
    return errors.length
      ? `error: ${errors[0].message}`
      : r.diagnostics.find(d => d.cellId === last)?.message;
  };
  t.equal(
    reason(['{ polygon([(c, 0), (c + 1, 0), (c, 1)]) : c in [0, 1.25, 2.5] }']),
    'a set of 3 polygons, one per c = 0, 1.25, 2.5',
    'drawings over a list literal'
  );
  t.equal(
    reason(['{ (c, c^2) : c in [1, 2, 3] }']),
    'a set of 3 points',
    'points: listed and folded, as before'
  );
  t.equal(
    reason(['{ (r * cos(t), r * sin(t)) : r in [1, 2, 5], 0 <= t <= 1 }']),
    'a set of 3 curves over 0 <= t <= 1, one per r = 1, 2, 5',
    'a family of curves over a list (ticket 1376)'
  );
  t.equal(
    reason(['arc(r) := { (r * cos(t), r * sin(t)) : 0 <= t <= 1 }', '{ arc(r) : r in [1, 2, 5] }']),
    'a set of 3 curves over 0 <= t <= 1, one per r = 1, 2, 5',
    'a named curve lifted over a list (ticket 1376)'
  );
  t.equal(
    reason(['R := [1, 2, 5]', '{ (r * cos(t), r * sin(t)) : r in R, 0 <= t <= 1 }']),
    'a set of 3 curves over 0 <= t <= 1, one per r = 1, 2, 5',
    'over a named list'
  );
  t.end();
});

test('2231: a set of drawings over a written-out list of points draws one per point', t => {
  const reason = (sources: string[]) => {
    const cells = sources.map((source, k) => ({ id: `c${k}`, source }));
    const r = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, context());
    const last = `c${sources.length - 1}`;
    const errors = r.diagnostics.filter(d => d.cellId === last && d.severity === 'error');
    return errors.length
      ? `error: ${errors[0].message}`
      : r.diagnostics.find(d => d.cellId === last)?.message;
  };
  const draws: [string[], string, string][] = [
    [
      ['{ circle(p, 0.1) : p in [(0, 0), (1, 1)] }'],
      'a set of 2 circles, one per p = (0, 0), (1, 1)',
      'circles over a list of points',
    ],
    [
      ['P := [(0, 0), (1, 1), (2, 0)]', '{ circle(p, 0.1) : p in P }'],
      'a set of 3 circles, one per p = (0, 0), (1, 1), (2, 0)',
      'over a named list',
    ],
    [
      ["{ text('a', p + (0, 0.1)) : p in [(0, 0), (1, 1)] }"],
      'a set of 2 texts, one per p = (0, 0), (1, 1)',
      'the name is a point: arithmetic on it',
    ],
    [
      ['{ segment((0, 0), p) : p in [(1, 0), (0, 1)], k in 1..2 }'],
      'a set of 4 segments, one per p = (1, 0), (0, 1) and k in 1..2..1',
      'beside a range',
    ],
    [
      ['{ circle((p[0], p[1]), r) : p in [(0, 0), (1, 1)], r in [0.1, 0.2] }'],
      'a set of 4 circles, one per p = (0, 0), (1, 1) and r = 0.1, 0.2',
      'components, beside a list of numbers',
    ],
    [
      ['a := 1', '{ circle(p, 0.1) : p in [(cos(a), sin(a)), (1, 1)] }'],
      'a set of 2 circles, one per p = (cos(a), sin(a)), (1, 1)',
      'members that read a name',
    ],
    [
      ['{ circle(p, 0.1) : p in [(0, 0), (1, 1)], q := p + (1, 0) }'],
      'a set of 2 circles, one per p = (0, 0), (1, 1)',
      'a definition clause beside it',
    ],
    [
      ['a := 1', '{ circle((c, 0), 0.1) : c in [a, 2 * a] }'],
      'a set of 2 circles, one per c = a, 2 * a',
      'numbers that read a name',
    ],
  ];
  for (const [sources, want, what] of draws) t.equal(reason(sources), want, what);
  t.match(
    reason(['{ circle(p, 0.1) : p in [(1, i), (1, 1)] }']) ?? '',
    /^error: a position's coordinates are real/,
    'a complex component: no position'
  );
  t.match(
    reason(['{ circle(p, 0.1) : p in [(0, 0), (1, 1, 2)] }']) ?? '',
    /has members of different types/,
    'widths that differ: a type error'
  );
  t.end();
});

test('2233: a set over a list of complex numbers, strings, lists or drawings draws', t => {
  const plan = (sources: string[], opacity?: string) => {
    const cells = sources.map((source, k) => ({
      id: `c${k}`,
      source,
      ...(opacity !== undefined && k === sources.length - 1
        ? { display: { opacity }, perSample: { circle: ['opacity'], text: ['opacity'] } }
        : {}),
    }));
    const r = analyzeAndPlan({ cells, axes: ['x', 'y'], complex: 'z' }, context());
    const own = r.diagnostics.filter(d => d.cellId === `c${sources.length - 1}`);
    return own.find(d => d.severity !== 'info')?.message ?? own[0]?.message;
  };
  const draws: [string[], string][] = [
    [['{ circle((re(w), im(w)), 0.1) : w in [1, i] }'], 'a set of 2 circles, one per w in [1, i]'],
    [
      ['a := 1', '{ circle(w, 0.1) : w in [a, a * i] }'],
      'a set of 2 circles, one per w in [a, a * i]',
    ],
    [['b := i', '{ circle(w, 0.1) : w in [1, b] }'], 'a set of 2 circles, one per w in [1, b]'],
    [
      ['n := 3', 'W := [i^k : k in 0..n]', '{ circle(w, 0.1) : w in W }'],
      'a set of circles, one per w in W',
    ],
    [["{ text(s, (0, 0)) : s in ['a', 'b'] }"], 'a set of 2 texts, one per s in ["a", "b"]'],
    [
      ["{ text(s, (k, 0)) : s in ['a', 'b'], k in 1..3 }"],
      'a set of 6 texts, one per s in ["a", "b"] and k in 1..3..1',
    ],
    [
      ['{ polygon(P) : P in [[(0, 0), (1, 0), (0, 1)], [(2, 0), (3, 0), (2, 1)]] }'],
      'a set of 2 polygons, one per P in [[(0, 0), (1, 0), (0, 1)], [(2, 0), (3, 0), (2, 1)]]',
    ],
    [['{ d : d in [circle(0, 1), circle(1, 1)] }'], 'a set of 2 circles'],
    [
      ['{ w * exp(i * t) : w in [1, i], 0 <= t <= 1 }'],
      'a set of 2 curves over 0 <= t <= 1, one per w in [1, i]',
    ],
    [
      ['{ p + (cos(t), sin(t)) : p in [(0, 0), (1, 1)], 0 <= t <= 1 }'],
      'a set of 2 curves over 0 <= t <= 1, one per p = (0, 0), (1, 1)',
    ],
  ];
  for (const [sources, want] of draws) t.equal(plan(sources), want, sources.join('; '));
  // A style reads the member as the set does.
  t.equal(
    plan(['{ circle(w, 0.1) : w in [1, i] }'], 're(w) / 2 + 0.5'),
    'a set of 2 circles, one per w in [1, i]',
    'a style over complex numbers'
  );
  t.equal(
    plan(['{ circle(p, 0.1) : p in [(0, 0), (1, 1)] }'], 'p[0] / 2 + 0.5'),
    'a set of 2 circles, one per p = (0, 0), (1, 1)',
    'and over points'
  );
  for (const opacity of ["if(s == 'a', 1, 0.5)", '@index / 2']) {
    t.equal(
      plan(["{ text(s, (0, 0)) : s in ['a', 'b'] }"], opacity),
      'a set of 2 texts, one per s in ["a", "b"]',
      'and over strings (ticket 2539)'
    );
    t.equal(
      plan(["{ text(s, (0, 0)) : s in ['a', 'b${1 + 1}'] }"], opacity),
      'a set of 2 texts, one per s in ["a", "b${1 + 1}"]',
      'with placeholders in different places too (ticket 1930)'
    );
  }
  const limited = (source: string, opacity: string, id: LimitId) =>
    t.ok(
      plan([source], opacity)?.startsWith(limitMessage(id).split(' is not supported yet')[0]),
      `${id}: ${opacity} of ${source}`
    );
  const curves = '[{ (t, t) : 0 <= t <= 1 }, { (t, 0) : 0 <= t <= 1, t != 0.5 }]';
  limited(
    `{ circle((length(C), 0), 1) : C in [${curves}, ${curves}] }`,
    'length(C) / 2',
    'style-over-list'
  );
  limited('[circle((0, 0), 1), segment((0, 0), (1, 1))]', '@index / 2', 'index-over-kinds');
  t.end();
});
