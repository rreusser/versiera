/**
 * Ticket 0519, ADR D38: a display expression that is only partly real.
 *
 * D38's worked examples 1–8 and 11–15 plan with the diagnostics and the
 * algorithms its table gives (§1 acceptance, §4 the display root as a
 * dropping consumer, §6 the `info`); a uniform display slot is `NaN`
 * where it is not real (§3); a real display expression's code is what it
 * was before D38.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import { describeAlgorithms } from './algorithms.js';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
// As the plot declares them (ticket 0400), plus `pointSize` on the
// curves: a property whose undefined value leaves the inherited one
// (examples 4 and 5; ticket 2077).
const PER_SAMPLE = {
  'explicit-curve': ['line-width', 'pointSize'],
  'implicit-curve': ['line-width', 'pointSize'],
  'scalar-field': ['scalar-field-opacity'],
  'complex-field': ['complex-field-opacity'],
};

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const input = (cells: Cells, simplify = true): ProgramInput => ({
  cells: Object.entries(cells).map(([id, c]) =>
    typeof c === 'string'
      ? { id, source: c, perSample: PER_SAMPLE }
      : { id, ...c, perSample: PER_SAMPLE }
  ),
  axes: ['x', 'y'],
  complex: 'z',
  options: { simplify },
});

/** The property's own diagnostics, as [severity, message]. */
const at = (diagnostics: readonly Diagnostic[], cellId: string, property: string) =>
  diagnostics
    .filter(d => d.cellId === cellId && d.path?.[2] === 'display' && d.path?.[3] === property)
    .map(d => [d.severity, d.message]);

const SQRT_X = '`sqrt(x)` is not real where its argument is outside [0, ∞)';

interface Example {
  n: number;
  cells: Cells;
  property: string;
  /** `Plan.display[c][property].kind`, or null when it is not planned. */
  kind: 'sample' | 'slot' | 'constant' | null;
  diagnostics: string[][];
  /** [text, algorithm] for each call in the property's text (D30 §7). */
  algorithms: string[][];
  simplify?: boolean;
}

const EXAMPLES: Example[] = [
  {
    n: 1,
    cells: { c: { source: 'y = sin(x)', display: { 'line-width': 'sqrt(x)' } } },
    property: 'line-width',
    kind: 'sample',
    diagnostics: [['info', `${SQRT_X}; there the curve is not drawn`]],
    algorithms: [['sqrt(x)', 'real-or-nan']],
  },
  {
    n: 2,
    cells: { c: { source: 'y = sin(x)', display: { 'line-width': '1 + sqrt(x)' } } },
    property: 'line-width',
    kind: 'sample',
    diagnostics: [['info', `${SQRT_X}; there the curve is not drawn`]],
    algorithms: [
      ['1 + sqrt(x)', 'real-or-nan'],
      ['sqrt(x)', 'real-or-nan'],
    ],
  },
  {
    n: 3,
    cells: { c: { source: 'y = sin(x)', display: { 'line-width': '1 + re(sqrt(x))' } } },
    property: 'line-width',
    kind: 'sample',
    // `re` makes it real everywhere: no info.
    diagnostics: [],
    algorithms: [
      ['re(sqrt(x))', 'complex'],
      ['sqrt(x)', 'complex'],
    ],
  },
  {
    n: 4,
    cells: { c: { source: 'y = sin(x)', display: { pointSize: 'log(x)' } } },
    property: 'pointSize',
    kind: 'sample',
    diagnostics: [
      [
        'info',
        '`log(x)` is not real where its argument is outside [0, ∞); there the inherited value applies',
      ],
    ],
    algorithms: [['log(x)', 'real-or-nan']],
  },
  {
    n: 5,
    cells: { c: { source: 'x^2 + y^2 = 4', display: { pointSize: 'log(y)' } } },
    property: 'pointSize',
    kind: 'sample',
    diagnostics: [
      [
        'info',
        '`log(y)` is not real where its argument is outside [0, ∞); there the inherited value applies',
      ],
    ],
    algorithms: [['log(y)', 'real-or-nan']],
  },
  {
    n: 6,
    cells: { c: { source: 'sin(x) * y', display: { 'scalar-field-opacity': 'sqrt(x)' } } },
    property: 'scalar-field-opacity',
    kind: 'sample',
    diagnostics: [['info', `${SQRT_X}; there the field is not drawn`]],
    algorithms: [['sqrt(x)', 'real-or-nan']],
  },
  {
    n: 7,
    cells: {
      w: 'w := (z - 5) / (z - 3 - i)',
      c: { source: 'w', display: { 'complex-field-opacity': 'sqrt(abs(w) - 1)' } },
    },
    property: 'complex-field-opacity',
    kind: 'sample',
    diagnostics: [
      [
        'info',
        '`sqrt(abs(w) - 1)` is not real where its argument is outside [0, ∞); there the field is not drawn',
      ],
    ],
    algorithms: [
      ['sqrt(abs(w) - 1)', 'real-or-nan'],
      ['abs(w)', 'complex'],
    ],
  },
  {
    n: 8,
    cells: {
      a: { source: 'a := 0.5', slider: { min: -1, max: 1 } },
      c: { source: 'sin(x) * y', display: { 'scalar-field-opacity': 'sqrt(a)' } },
    },
    property: 'scalar-field-opacity',
    kind: 'slot',
    // Uniform: the warning is the plot's, while it is undefined (ticket 0520).
    diagnostics: [],
    algorithms: [['sqrt(a)', 'real-or-nan']],
  },
  {
    n: 11,
    cells: { g: 'g := sqrt(x)', c: { source: 'y = g', display: { 'line-width': 'g' } } },
    property: 'line-width',
    kind: 'sample',
    diagnostics: [['info', `${SQRT_X}; there the curve is not drawn`]],
    // `g` is a reference: its `sqrt` is the definition's, ℝ⊥ (checked below).
    algorithms: [],
  },
  {
    n: 12,
    cells: { g: 'g := sqrt(x)', c: { source: 'y = g^2', display: { 'line-width': '1 + g' } } },
    property: 'line-width',
    kind: 'sample',
    diagnostics: [['info', `${SQRT_X}; there the curve is not drawn`]],
    algorithms: [['1 + g', 'complex']],
  },
  {
    n: 13,
    cells: { c: { source: 'y = sin(x)', display: { 'line-width': 'sqrt(x)^2' } } },
    property: 'line-width',
    kind: 'sample',
    simplify: false,
    diagnostics: [['info', `${SQRT_X}; where \`sqrt(x)^2\` is not real, the curve is not drawn`]],
    algorithms: [
      ['sqrt(x)^2', 'complex'],
      ['sqrt(x)', 'complex'],
    ],
  },
  {
    n: 14,
    cells: { c: { source: 'y = sin(x)', display: { 'line-width': '1 + i' } } },
    property: 'line-width',
    kind: null,
    diagnostics: [['error', '`line-width` is never real (its imaginary part is always 1)']],
    algorithms: [],
  },
  {
    n: 15,
    cells: { c: { source: 'y = sin(x)', display: { 'line-width': 'sqrt(z)' } } },
    property: 'line-width',
    kind: null,
    diagnostics: [['error', '`line-width` takes a real number, and this is complex']],
    // Refused, so nothing computes it.
    algorithms: [],
  },
];

for (const ex of EXAMPLES) {
  test(`display partial: D38 example ${ex.n}`, t => {
    const { cells, property, simplify = true } = ex;
    const r = compileProgram(input(cells, simplify), ctx);
    t.deepEqual(at(r.diagnostics, 'c', property), ex.diagnostics, 'diagnostics at the property');
    t.deepEqual(
      r.diagnostics.filter(d => d.severity === 'error' && d.path?.[2] !== 'display'),
      [],
      'no other error'
    );
    t.equal(r.value.plan.display.c?.[property]?.kind ?? null, ex.kind, `planned: ${ex.kind}`);
    t.equal(
      r.value.plan.cells.c.drawing.drawable.kind !== 'none',
      true,
      'the cell still draws (D28: one bad property never blanks the cell)'
    );
    const algorithms = describeAlgorithms(input(cells, simplify), ctx, 'c', property) ?? [];
    t.deepEqual(
      algorithms.map(a => [a.text, a.algorithm]),
      ex.algorithms,
      'algorithms (describeAlgorithms)'
    );
    t.end();
  });
}

test('display partial: a shared definition gets one algorithm (D30 P6, examples 11 and 12)', t => {
  const algorithm = (cells: Cells) =>
    (describeAlgorithms(input(cells), ctx, 'g') ?? []).map(a => [a.text, a.algorithm]);
  t.deepEqual(
    algorithm({ g: 'g := sqrt(x)', c: { source: 'y = g', display: { 'line-width': 'g' } } }),
    [['sqrt(x)', 'real-or-nan']],
    '11: both uses drop, so ℝ⊥'
  );
  t.deepEqual(
    algorithm({ g: 'g := sqrt(x)', c: { source: 'y = g^2', display: { 'line-width': '1 + g' } } }),
    [['sqrt(x)', 'complex']],
    '12: `^2` is not strict, so ℂ for both'
  );
  t.deepEqual(
    algorithm({
      g: 'g := sqrt(x)',
      c: { source: 'sin(x) * y', display: { 'scalar-field-opacity': 'g' } },
    }),
    [['sqrt(x)', 'real-or-nan']],
    'a definition read only by a display expression is ℝ⊥'
  );
  t.end();
});

test('display partial: a uniform value is NaN where it is not real (D38 §3)', t => {
  const run = (cells: Cells, values: number[], simplify = true) => {
    const r = compileProgram(input(cells, simplify), ctx);
    const ev = createEvaluator(r.value, ctx);
    return values.map(a => {
      ev.setUniform(symbolId('def:a'), a);
      ev.run(ev.all(), {
        ranges: { [symbolId('axis:x')]: [-3, 3], [symbolId('axis:y')]: [-3, 3] },
      });
      return ev.display('c')['scalar-field-opacity'];
    });
  };
  const slider = { source: 'a := 0.5', slider: { min: -1, max: 1 } };
  const [below, zero, above] = run(
    { a: slider, c: { source: 'sin(x) * y', display: { 'scalar-field-opacity': 'sqrt(a)' } } },
    [-0.5, 0, 0.25]
  );
  t.ok(Number.isNaN(below), '8, ℝ⊥: a = −0.5 is undefined');
  t.equal(zero, 0, '8: a = 0 gives 0');
  t.equal(above, 0.5, '8: a = 0.25 gives 0.5');

  // Over ℂ (`^2` is not strict): the slot is complex, and the realness
  // test is applied on the CPU. (i√0.5)·(−0.5) is not real.
  const [c1, c2] = run(
    {
      a: slider,
      c: { source: 'sin(x) * y', display: { 'scalar-field-opacity': 'sqrt(a) * sqrt(a)^2' } },
    },
    [-0.5, 0.25],
    false
  );
  t.ok(Number.isNaN(c1), 'ℂ slot: a = −0.5 is undefined');
  t.ok(Math.abs(c2 - 0.125) < 1e-12, 'ℂ slot: a = 0.25 gives 0.125');
  t.end();
});

test('display partial: a real display expression compiles as before D38', t => {
  // Captured at 0b8d1e1, before ticket 0519.
  const code = (cells: Cells) => {
    const r = compileProgram(input(cells), ctx);
    return Object.values(r.value.code).map(c =>
      c.kind === 'wgsl' ? c.module : c.kind === 'js' ? [c.source, c.attributes] : null
    );
  };
  t.deepEqual(
    code({ c: { source: 'y = sin(x)', display: { 'line-width': '1 + 4 * abs(sin(x))' } } }),
    [
      [
        '(t, u) => {\n  return sin(t);\n}',
        [
          {
            property: 'line-width',
            // Ticket 0562: an attribute also takes the drawn value, `$v`.
            source: '(t, $v, u) => {\n  return (1 + (4 * abs(sin(t))));\n}',
          },
        ],
      ],
    ],
    'lineWidth: 1 + 4 * abs(sin(x))'
  );
  const field = code({
    r: { source: 'r := 1', slider: { min: 0.1, max: 3 } },
    f: { source: 'sin(x) * y', display: { 'scalar-field-opacity': 'exp(-(x^2 + y^2) / r^2)' } },
  });
  t.ok(
    (field[1] as string).endsWith(
      'fn versiera_field(p: vec2<f32>) -> f32 {\n  return (sin(p.x) * p.y);\n}\n\n' +
        'fn versiera_field_scalar_field_opacity(p: vec2<f32>) -> f32 {\n' +
        '  return real_exp((-1.0 * ((p.x * p.x) + (p.y * p.y)) * U.u_d0));\n}\n'
    ),
    'opacity: exp(-(x^2 + y^2) / r^2)'
  );
  t.end();
});
