// `if(c, a, b)` in the math facade (D45, ticket 2058): `compile`, `code`,
// `evaluate` and `latex`, on the JIT and the safe entry.

import test from 'tape';
import { createMath, type ShaderCode } from './math.js';
import { createMath as createSafeMath } from './safe.js';
import { CONDITIONAL_MESSAGES } from '../analysis/conditional.js';
import { NOT_DRAWN_WGSL } from '../analysis/realness.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';

const MARKER = Number(NOT_DRAWN_WGSL);

const throwsWith = (f: () => unknown, message: string | RegExp): boolean => {
  try {
    f();
    return false;
  } catch (e) {
    const said = (e as Error).message;
    return typeof message === 'string' ? said === message : message.test(said);
  }
};

test('facade if: the reproduction of ticket 2058', t => {
  for (const optimize of [true, false]) {
    const f = createMath({ optimize }).compile('if(x > 1, sqrt(x))');
    t.equal(f({ x: 4 }), 2, `CAS ${optimize ? 'on' : 'off'}: 2 at x = 4`);
    t.ok(Number.isNaN(f({ x: 0 })), `CAS ${optimize ? 'on' : 'off'}: no value at x = 0`);
  }
  t.end();
});

test('facade if: compile, evaluate and the safe entry agree', t => {
  const cases: Array<[string, Record<string, number>, number]> = [
    ['if(x < 0, -x, x^2)', { x: -2 }, 2],
    ['if(x < 0, -x, x^2)', { x: 3 }, 9],
    ['if(x < -1, -1, x < 1, x, 1)', { x: -5 }, -1],
    ['if(x < -1, -1, x < 1, x, 1)', { x: 0.5 }, 0.5],
    ['if(x < -1, -1, x < 1, x, 1)', { x: 5 }, 1],
    ['if(0 <= x <= 2, x * (2 - x))', { x: 1 }, 1],
    ['if(0 <= x <= 2, x * (2 - x))', { x: 3 }, NaN],
    ['if(x >= 0, sqrt(x), -sqrt(-x))', { x: -4 }, -2],
    ['if(sqrt(x) < 1, x, -x)', { x: -4 }, 4],
    ['if(x > 0, x) + 1', { x: -1 }, NaN],
    ['if(x > 0, x > 1)', { x: -1 }, 0],
    ['if(2 > 1, x, sqrt(-1))', { x: 3 }, 3],
    ['sum(if(k % 2 == 1, 1 / k, 0), k in 1..4)', {}, 1 + 1 / 3],
  ];
  for (const [src, vars, want] of cases) {
    const at = `${src} at ${JSON.stringify(vars)}`;
    const same = (got: number) => (Number.isNaN(want) ? Number.isNaN(got) : got === want);
    for (const optimize of [true, false]) {
      const m = createMath({ optimize });
      t.ok(same(m.compile(src)(vars)), `${at}: compile, CAS ${optimize ? 'on' : 'off'}`);
      t.ok(same(m.evaluate(src, vars)), `${at}: evaluate, CAS ${optimize ? 'on' : 'off'}`);
    }
    t.ok(same(createSafeMath().evaluate(src, vars)), `${at}: safe evaluate`);
  }
  t.end();
});

test('facade if: code prints the conditional on each target', t => {
  const m = createMath();
  t.equal(m.code('if(x < 0, -x, x^2)', { target: 'string' }), 'if(x < 0, -x, x ** 2)', 'string');
  t.equal(m.code('if(2 > 1, sin(x), cos(x))'), 'sin(x)', 'a constant condition leaves its value');
  t.equal(
    m.code('if(2 > 1, sin(x), cos(x))', { target: 'wgsl' }),
    'sin(x)',
    'WGSL of a constant condition has no select'
  );
  t.end();
});

/** The facade's WGSL as a function of `params`. */
function wgslOf({ code, helpers }: ShaderCode, params: string, type: string) {
  const f = `fn f(${params}) -> ${type} { return ${code}; }`;
  const module = parseWgsl([...Object.values(helpers), f].join('\n'));
  return (...args: (number | { x: number; y: number })[]) => module.call('f', args);
}

test('2059: WGSL from code writes the not-drawn marker where `if` has no value', t => {
  const m = createMath();
  for (const optimize of [true, false]) {
    const at = `CAS ${optimize ? 'on' : 'off'}`;
    const code = (src: string) =>
      createMath({ optimize }).shader(src, { constraints: { z: 'complex' } });
    const cases: [string, string, (x: number, y: number) => number | undefined][] = [
      ['if(x > 1, x)', 'x: f32', x => (x > 1 ? x : undefined)],
      ['if(x > 1, x) + 1', 'x: f32', x => (x > 1 ? x + 1 : undefined)],
      ['2 * if(x > 1, x)^0', 'x: f32', x => (x > 1 ? 2 : undefined)],
      ['if(x > 1, x, y > 0, y)', 'x: f32, y: f32', (x, y) => (x > 1 ? x : y > 0 ? y : undefined)],
      [
        'if(x > 0, if(y > 0, x * y), -1)',
        'x: f32, y: f32',
        (x, y) => (x > 0 ? (y > 0 ? x * y : undefined) : -1),
      ],
      // A comparison with no value is false (D45 B2), so the outer `if` has one.
      ['if(if(x > 0, x) > 1, 2, 3)', 'x: f32', x => (x > 1 ? 2 : 3)],
      ['if(x > 1, x, 5)', 'x: f32', x => (x > 1 ? x : 5)],
    ];
    for (const [src, params, expected] of cases) {
      const f = wgslOf(code(src), params, 'f32');
      const ok = [-2, -0.5, 0.5, 2, 3].every(x =>
        [-1, 1].every(y => {
          const want = expected(x, y);
          const got = f(x, y) as number;
          return want === undefined ? got === MARKER : Math.abs(got - want) < 1e-9;
        })
      );
      t.ok(ok, `${at}: WGSL ${src}: the marker where it has no value, its value elsewhere`);
    }
    t.notOk(
      code('if(x > 1, x, 5)').code.includes(NOT_DRAWN_WGSL),
      `${at}: no marker with a last value`
    );
    // A complex value: vec2(marker, 0) where it has none, as a complex field writes it.
    const z = wgslOf(code('if(re(z) > 0, z + 1)'), 'z: vec2<f32>', 'vec2<f32>');
    const inside = z({ x: 2, y: 3 }) as { x: number; y: number };
    const outside = z({ x: -2, y: 3 }) as { x: number; y: number };
    t.deepEqual([inside.x, inside.y], [3, 3], `${at}: complex, the value where re(z) > 0`);
    t.deepEqual([outside.x, outside.y], [MARKER, 0], `${at}: complex, vec2(marker, 0) elsewhere`);
  }
  t.ok(
    throwsWith(
      () => m.code('sum(if(k > 2, k), k in 1..5)', { target: 'wgsl' }),
      CONDITIONAL_MESSAGES.sumTerm(
        { call: 'if(k > 2, k)', conditions: ['k > 2'], values: ['k'], pair: 0 },
        'sum'
      )
    ),
    'WGSL: a sum term with no value is B9’s error'
  );
  t.end();
});

test('facade if: LaTeX cases', t => {
  const m = createMath();
  t.equal(
    m.latex('if(x < 0, -x, x^2)'),
    '\\begin{cases} -x & \\text{if } x < 0 \\\\ x^{2} & \\text{otherwise} \\end{cases}',
    'two values'
  );
  t.equal(
    m.latex('if(abs(x) <= 1, sqrt(1 - x^2))'),
    '\\sqrt{1 - x^{2}} \\quad \\text{for } \\left|x\\right| \\le 1',
    'one condition and no last value: no brace'
  );
  t.equal(
    m.latex('if(x < -1, -1, x < 1, x, 1)'),
    '\\begin{cases} -1 & \\text{if } x < -1 \\\\ x & \\text{if } x < 1 \\\\ 1 & \\text{otherwise} \\end{cases}',
    'three pieces'
  );
  t.equal(
    m.latex('if(x < 0, -x, x)^2'),
    '\\left(\\begin{cases} -x & \\text{if } x < 0 \\\\ x & \\text{otherwise} \\end{cases}\\right)^{2}',
    'a power wraps the block'
  );
  t.equal(
    m.code('if(x < 0, -x, x^2)', { target: 'latex' }),
    m.latex('if(x < 0, -x, x^2)'),
    "code's latex target agrees"
  );
  t.end();
});

test('2534: a nested if is one block of rows', t => {
  const m = createMath();
  const latex = (source: string) => m.latex(source);
  t.equal(
    latex('if(c, a, if(d, b, e))'),
    latex('if(c, a, d, b, e)'),
    'rule 1: an if in the last position joins the rows'
  );
  t.equal(latex('if(c, a, if(d, b))'), latex('if(c, a, d, b)'), 'and one with no last value');
  t.equal(
    latex('if(c, if(d, 1, 2), 3)'),
    '{\\def\\arraystretch{0.01}\\begin{matrix*}[l] \\begin{cases} \\mathrlap{\\text{if } c\\text{:}} \\\\ ' +
      '\\hspace{1em}1 & \\text{if } d \\\\ \\hspace{1em}2 & \\text{otherwise} \\\\ ' +
      '3 & \\text{otherwise} \\end{cases} \\\\ ' +
      '\\hphantom{\\hspace{1em}\\text{if } c\\text{:}} \\end{matrix*}}',
    'rule 3: a block as a value has its condition as a heading, whose width is held'
  );
  const owner =
    'if(y <= 2 * a, if(x^2 + (y - a)^2 <= a^2, 3, if(y < 0, 0, if(x >= min(q, h) && ' +
    'x <= max(q, h) && y >= r && y <= ray(x), if(y <= w(x), 4, 5), if(y <= w(x), 1, 2)))))';
  const tex = latex(owner);
  t.equal(tex.split('\\begin{cases}').length, 2, "the owner's expression: one brace");
  t.ok(
    tex.includes('\\text{if } y \\le 2 a\\text{:} \\\\[0.4em]'),
    'rule 2: its outer condition over it'
  );
  t.equal(
    tex.split('\\text{otherwise}\\text{:}').length,
    3,
    'what follows a block is under `otherwise:`'
  );
  t.ok(/\\le x \\le .* \\land r \\le y \\le /.test(tex), 'rule 4: two chains');
  t.end();
});

test('2534: a value for a condition, where it is an operand', t => {
  const m = createMath();
  const latex = (source: string) => m.latex(source);
  const value = 'x^{2} \\quad \\text{for } x > 0';
  t.equal(latex('if(x > 0, x^2)'), value);
  t.equal(latex('y = if(x > 0, x^2)'), `y = ${value}`, 'the side of an equation');
  t.equal(latex('f(x) := if(x > 0, x^2)'), `f(x) \\coloneqq ${value}`, 'a definition');
  t.equal(latex('1 + if(x > 0, x^2)'), `1 + \\left(${value}\\right)`, 'a term');
  t.equal(
    latex('(a, if(x > 0, x^2))'),
    `\\left(a, \\left(${value}\\right)\\right)`,
    'a coordinate'
  );
  t.equal(latex('if(x > 0, x^2)^2'), `\\left(${value}\\right)^{2}`, 'a base');
  t.end();
});

test('2534: two bounds on one quantity are a chain', t => {
  const m = createMath();
  const latex = (source: string) => m.latex(source);
  t.equal(latex('x >= a && x <= b'), 'a \\le x \\le b');
  t.equal(latex('x <= b && x > a'), 'a < x \\le b', 'either first, strict as written');
  t.equal(
    latex('p && x >= a && q && x < b'),
    'p \\land a \\le x < b \\land q',
    'the others keep their order'
  );
  t.equal(latex('x >= a && y <= b'), 'x \\ge a \\land y \\le b', 'two quantities');
  t.equal(latex('x < 0 && y > 0'), 'x < 0 \\land y > 0', 'a number is no quantity');
  t.equal(latex('x >= a || x <= b'), 'x \\ge a \\lor x \\le b', 'a disjunction');
  t.end();
});

test("facade if: D45's errors (B1, B3, B9)", t => {
  for (const [name, m] of [
    ['JIT', createMath()],
    ['safe', createSafeMath()],
  ] as const) {
    t.ok(
      throwsWith(() => m.evaluate('if(1 > 0)'), CONDITIONAL_MESSAGES.arity),
      `${name}: arity`
    );
    t.ok(
      throwsWith(() => m.evaluate('if(2, 1, 2)'), CONDITIONAL_MESSAGES.conditionNumber('2')),
      `${name}: a number as the condition`
    );
    t.ok(
      throwsWith(
        () => m.compile('if(x > 0, 1, x < -1)')({ x: 1 }),
        CONDITIONAL_MESSAGES.mixed('x < -1')
      ),
      `${name}: a boolean beside a number`
    );
    t.ok(
      throwsWith(
        () => m.evaluate('sum(if(k > 2, k), k in 1..5)'),
        '`if(k > 2, k)` has no value where `k > 2` is false, and a term with no value would ' +
          'leave the whole sum without one; to skip terms, write `if(k > 2, k, 0)`'
      ),
      `${name}: a sum's term with no value`
    );
  }
  t.ok(
    throwsWith(
      () => createMath().compile('if(x, 1, 2)'),
      CONDITIONAL_MESSAGES.conditionNumber('x')
    ),
    'compile: the condition x is a number'
  );
  t.end();
});

test('facade if: no value stays none', t => {
  const m = createMath({ optimize: false });
  t.ok(Number.isNaN(m.compile('if(x > 0, x)^0')({ x: -1 })), '(no value)^0 has no value (B2)');
  t.equal(m.compile('if(x > 0, x)^0')({ x: 2 }), 1, 'and is 1 where it has one');
  t.ok(Number.isNaN(m.compile('re(if(x > 0, sqrt(x)^2) * exp(i*x))')({ x: -1 })), 'through ℂ');
  t.end();
});

test('facade if: untrusted allows it; a definition shadows it', t => {
  t.equal(createMath({ trust: 'untrusted' }).evaluate('if(x > 1, sqrt(x))', { x: 4 }), 2);
  t.equal(createMath().define('if(a, b) := a + b').evaluate('if(1, 2)'), 3);
  t.end();
});

test('2095: a boolean is not a number on the facade either (D45 B1 (f))', t => {
  const IS_A_CONDITION = /takes? numbers; to choose a number write `if\(/;
  const CASES = [
    'x * (x > 0)',
    '(x < 1) + 1',
    'sin(x < 1)',
    'x ** (x > 0)',
    'x * (x > 0 && x < 3)',
  ];
  for (const optimize of [true, false]) {
    const m = createMath({ optimize });
    for (const source of CASES) {
      t.ok(
        throwsWith(() => m.compile(source)({ x: 2 }), IS_A_CONDITION),
        `compile, CAS ${optimize ? 'on' : 'off'}: ${source}`
      );
      t.ok(
        throwsWith(() => m.code(source, { target: 'wgsl' }), IS_A_CONDITION),
        `wgsl, CAS ${optimize ? 'on' : 'off'}: ${source}`
      );
    }
  }
  // `evaluate` and the safe entry fold the inputs in first.
  for (const m of [createMath(), createSafeMath()]) {
    t.ok(
      throwsWith(() => m.evaluate('x * (x > 0)', { x: 2 }), IS_A_CONDITION),
      'evaluate words it the same way'
    );
  }
  t.ok(
    throwsWith(() => createSafeMath().compile('sin(x < 1)')({ x: 2 }), IS_A_CONDITION),
    'the safe entry too'
  );
  // What still works: a choice, and a condition on its own (1 or 0).
  t.equal(createMath().compile('if(x > 0, x, 0)')({ x: 2 }), 2, 'if chooses');
  t.equal(createMath().compile('x > 0')({ x: 2 }), 1, 'a condition alone is 1 or 0');
  t.end();
});
