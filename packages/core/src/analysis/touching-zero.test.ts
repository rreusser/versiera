/**
 * Ticket 2276, D58 P10.6: an equation `h = 0` whose side is `g^n` (a
 * positive constant `n`) or `abs(g)` is drawn from `g = 0`, which has the
 * same zero set and crosses it, so the contour draws a zero `h` only
 * touches. What the rewrite matches, and what it must not.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { analyzeAndPlan } from './analyze.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { loadContour } from '../evaluator/contour-load.js';
import { nodeText } from './node-text.js';
import { symbolId } from './symbols.js';
import type { Node } from './ir.js';
import type { Capable } from './capability.js';
import type { CellInput } from './input.js';

await loadContour();

const ctx = { registry: composeRegistry([]) };
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const VIEW = {
  ranges: { [X]: [-2, 2] as [number, number], [Y]: [-2, 2] as [number, number] },
  pixels: { [X]: 200, [Y]: 200 },
};

/** Cell `c`'s drawing (after every pass), the text of what it contours, and its contour. */
function plan(
  source: string,
  more: Record<string, string | Omit<CellInput, 'id'>> = {},
  simplify = true
) {
  const input = {
    cells: [
      ...Object.entries(more).map(([id, s]) =>
        typeof s === 'string' ? { id, source: s } : { id, ...s }
      ),
      { id: 'c', source },
    ],
    axes: ['x', 'y'],
    complex: 'z',
    options: { simplify },
  };
  const { program } = analyzeAndPlan(input, ctx).value;
  const r = compileProgram(input, ctx);
  const drawing = program.drawings.get('c')?.drawable;
  if (!drawing || drawing.kind !== 'implicit-curve') {
    return { kind: drawing?.kind, text: '', reason: drawing?.reason ?? '', pieces: 0, touches: 0 };
  }
  const expr = program.node(drawing.expr) as Node<Capable>;
  const ev = createEvaluator(r.value, ctx);
  const ran = ev.run(ev.all(), VIEW);
  const stage = r.value.plan.cells.c?.stages.at(-1);
  const out = stage === undefined ? undefined : ran.contours[stage];
  return {
    kind: drawing.kind,
    text: nodeText(expr, program.symbols),
    reason: drawing.reason,
    pieces: out?.xs.length ?? 0,
    touches: out?.touches ?? 0,
  };
}

test('touching zero: a power or abs against 0 is drawn from its base', t => {
  for (const simplify of [true, false]) {
    const at = simplify ? 'with the CAS' : 'without it';
    const circle = plan('(x^2 + y^2 - 1)^2 = 0', {}, simplify);
    t.equal(
      circle.text,
      simplify ? '-1 + x ** 2 + y ** 2' : 'x ** 2 + y ** 2 - 1',
      `(x^2 + y^2 - 1)^2 = 0 is drawn from its base, ${at}`
    );
    t.match(
      circle.reason,
      /; drawn from `x \*\* 2 \+ y \*\* 2 - 1 = 0`/,
      'the reason names the rewrite'
    );
    t.ok(circle.pieces > 0, 'and the contour draws the unit circle');
    t.equal(circle.touches, 0, 'with nothing touched');

    const diagonal = plan('abs(x - y) = 0', {}, simplify);
    t.equal(diagonal.text, 'x - y', `abs(x - y) = 0 is drawn from x - y, ${at}`);
    t.ok(diagonal.pieces > 0, 'and draws');
  }
  const raw = (source: string, more: Record<string, string> = {}) => plan(source, more, false).text;
  t.equal(raw('0 = abs(x - y)'), 'x - y', 'the zero on either side');
  t.equal(raw('abs(x - y)^2 = 0'), 'x - y', 'repeated: abs under a power');
  t.equal(raw('(x - y)^(1/3) = 0'), 'x - y', 'any positive constant power');
  t.equal(raw('(x - y)^(2 * 2) = 0'), 'x - y', 'a power written as arithmetic');
  t.end();
});

test('touching zero: what is not rewritten', t => {
  const raw = (source: string, more: Record<string, string | Omit<CellInput, 'id'>> = {}) =>
    plan(source, more, false);
  const four = raw('(x^2 + y^2 - 1)^2 = 4');
  t.equal(
    four.text,
    '(x ** 2 + y ** 2 - 1) ** 2 - 4',
    'against a level other than 0, the difference'
  );
  t.doesNotMatch(four.reason, /drawn from/, 'and the reason names no rewrite');
  t.doesNotMatch(raw('(x - y)^-2 = 0').reason, /drawn from/, 'a negative power: no zero to keep');
  t.doesNotMatch(raw('(x - y)^0 = 0').reason, /drawn from/, 'a power of 0');
  for (const [name, cell] of [
    ['a constant', 'n := 2'],
    ['a slider', { source: 'n := 2', slider: { min: 0, max: 4 } }],
  ] as const) {
    const p = raw('(x - y)^n = 0', { s: cell });
    t.doesNotMatch(p.reason, /drawn from/, `a power read from ${name} is not rewritten`);
    t.doesNotMatch(p.text, /^x - y$/, 'and the difference is contoured');
  }
  t.doesNotMatch(
    raw('h = 0', { d: 'h := (x - y)^2' }).reason,
    /drawn from/,
    'a definition is not looked through'
  );
  t.equal(raw('x^2 + y^2 = 1').text, 'x ** 2 + y ** 2 - 1', 'an ordinary equation');
  const complex = plan('abs(z - 1) = 0');
  t.doesNotMatch(complex.reason, /drawn from/, 'abs of a complex value is not rewritten');
  t.end();
});
