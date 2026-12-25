import test from 'tape';
import { serialize } from '../parser/serialize.js';
import { createMath } from './math.js';
import { limitMessage } from '../analysis/limits.js';
import * as m from '../main.js';
import { createMath as createSafeMath } from './safe.js';

test('createMath (jit) - evaluate basics', t => {
  const m = createMath();
  t.equal(m.evaluate('4 + 5 * 7'), 39, 'arithmetic');
  t.equal(m.evaluate('a + 7 * b', { a: 2, b: 3 }), 23, 'with variables');
  t.equal(m.evaluate('sin(pi/2) + sqrt(16)'), 5, 'functions + constants');
  t.equal(m.evaluate('pi'), Math.PI, 'bare constant');
  t.equal(m.evaluate('pi', { pi: 4 }), 4, 'a per-call var shadows a constant');
  t.end();
});

test('createMath - latex renders a statement as written (ticket 0320)', t => {
  const m = createMath();
  const cases: Array<[string, string, string]> = [
    // Equations keep both sides; definitions keep :=.
    ['y = sin(x)', 'y = \\sin(x)', 'an equation keeps its left side'],
    ['x^2 + y^2 = 1', 'x^{2} + y^{2} = 1', 'an implicit equation'],
    ['a := 2', 'a \\coloneqq 2', 'a definition keeps :='],
    ['f(t) := exp(-t * t)', 'f(t) \\coloneqq \\exp(-t t)', 'a function definition, negation'],
    // A pattern parameter prints as written (ticket 2477); a component
    // takes an exponent as a name does.
    [
      'F((c, n)) := (c^2 + z, n + 1)',
      'F(\\left(c, n\\right)) \\coloneqq \\left(c^{2} + z, n + 1\\right)',
      'a pattern parameter',
    ],
    ['s[0]^2 + s[1]', 's_{0}^{2} + s_{1}', 'a component squared, unparenthesized'],
    ['f(x, y) = x + y', 'f(x, y) = x + y', 'a call on the left of an equation'],
    // i, negation and subtraction as written.
    ['h * i', 'h i', 'the imaginary unit is i'],
    ['3 - 2i', '3 - 2i', 'a complex literal'],
    ['a := 1 + 0i', 'a \\coloneqq 1 + 0i', 'a complex literal keeps a zero imaginary part'],
    ['sqrt(q + 0i)', '\\sqrt{q + 0i}', 'and so does a sum with 0i'],
    ['a - b*i', 'a - b i', 'subtraction, not + -1 ·'],
    ['-x^2', '-x^{2}', 'a leading minus'],
    ['-(x + 1)', '-\\left(x + 1\\right)', 'a negated sum'],
    ['(-1)^n', '\\left(-1\\right)^{n}', 'a negative power base'],
    // Division, no CSE.
    ['1/(x+1)', '\\frac{1}{x + 1}', 'a fraction'],
    [
      'abs(z) / abs(z) + abs(z)',
      '\\frac{\\left|z\\right|}{\\left|z\\right|} + \\left|z\\right|',
      'no CSE temporaries',
    ],
    ['(x / w)^2', '\\left(\\frac{x}{w}\\right)^{2}', 'a fraction as a power base'],
    ['(x^2)^3', '\\left(x^{2}\\right)^{3}', 'a power base that is a power'],
    // Readable operations.
    ['re(z)^n + i * im(z)', '\\operatorname{Re}(z)^{n} + i \\operatorname{Im}(z)', 're and im'],
    [
      'floor(x) + ceil(y)',
      '\\left\\lfloor x \\right\\rfloor + \\left\\lceil y \\right\\rceil',
      'floor and ceil',
    ],
    ['log(x)', '\\ln(x)', 'log is the natural log'],
    ['sin(1/x)', '\\sin\\left(\\frac{1}{x}\\right)', 'a tall argument gets \\left( \\right)'],
    ['foo(x)', '\\operatorname{foo}(x)', 'an unknown call'],
    ['-decay * x^2', '-\\mathtt{decay} \\cdot x^{2}', 'a multi-letter name is not juxtaposed'],
    ['theta_k + x1 + amp', '\\theta_{k} + x_{1} + \\mathtt{amp}', 'names'],
    // Ticket 1397: a multi-letter name is monospace, so `zz` never reads as `z z`.
    ['zz', '\\mathtt{zz}', 'a two-letter name'],
    [
      '1 / rho(-t)',
      '\\frac{1}{\\rho(-t)}',
      'a call to a Greek name is its letter, as its definition is',
    ],
    [
      'f_1(x) + dW(x)',
      'f_{1}(x) + \\operatorname{dW}(x)',
      'a subscripted call; a long name is an operator',
    ],
    ['z * z', 'z z', 'a product of one-letter names is juxtaposed'],
    ['decay * x', '\\mathtt{decay} \\cdot x', 'a dot beside a multi-letter name'],
    ['x * decay * y', 'x \\cdot \\mathtt{decay} \\cdot y', 'a dot on both sides'],
    ['ab^2 * cd', '\\mathtt{ab}^{2} \\cdot \\mathtt{cd}', 'a dot between two names'],
    ['alpha * theta2 + Omega', '\\alpha \\theta_{2} + \\Omega', 'Greek names'],
    [
      'erf(x) + mid(a, b)',
      '\\operatorname{erf}(x) + \\operatorname{mid}(a, b)',
      'a call keeps \\operatorname',
    ],
    ['x > 0 && y <= 1', 'x > 0 \\land y \\le 1', 'logic and comparisons'],
  ];
  for (const [src, expected, what] of cases) t.equal(m.latex(src), expected, `${what}: ${src}`);
  t.end();
});

test('createMath - latex keeps a string literal as written (ticket 0534)', t => {
  const m = createMath();
  t.equal(
    m.latex("text('a$b_c', (1, 2))"),
    '\\operatorname{text}\\left(\\texttt{"a\\$b\\_c"}, \\left(1, 2\\right)\\right)',
    '$ and _ are escaped, not dropped'
  );
  t.equal(
    m.latex("text('{x}^2 ~ 50% #1 & a\\b', 0)"),
    '\\operatorname{text}(\\texttt{"\\{x\\}\\textasciicircum{}2 \\textasciitilde{} 50\\% \\#1 \\& a\\textbackslash{}b"}, 0)',
    'every character TeX gives a meaning'
  );
  // A tex drawing's content is TeX source, shown as written, not typeset:
  // the formula beside the cell shows the statement (D35 X5), and a
  // source KaTeX cannot read must not break it.
  t.equal(
    m.latex("tex('\\alpha_1', (1, 2))"),
    '\\operatorname{tex}\\left(\\texttt{"\\textbackslash{}alpha\\_1"}, \\left(1, 2\\right)\\right)',
    'tex: its source quoted'
  );
  t.equal(
    m.latex("text('ω ≤ é²', 0)"),
    '\\operatorname{text}(\\texttt{"$ω$ $≤$ é$^2$"}, 0)',
    'past ASCII: Greek and symbols in math mode, Latin-1 letters as written (ticket 0602)'
  );
  t.equal(
    m.latex("text('R₂ 10⁻⁵', 0)"),
    '\\operatorname{text}(\\texttt{"R$_2$ 10$^-$$^5$"}, 0)',
    'superscript and subscript digits as math (ticket 2232)'
  );
  t.end();
});

test("createMath - latex folds a stepped range's second term when it is all literals (ticket 0790)", t => {
  const m = createMath();
  const cases: [string, string, string][] = [
    ['1..5..1', '1, 2, \\ldots, 5', 'integers'],
    ['0..1..0.25', '0, 0.25, \\ldots, 1', 'decimal step'],
    ['0.1..1..0.2', '0.1, 0.3, \\ldots, 1', 'decimals add exactly, not 0.30000000000000004'],
    ['-3..3..0.5', '-3, -2.5, \\ldots, 3', 'negative start'],
    ['5..1..-1', '5, 4, \\ldots, 1', 'negative step'],
    ['2..-1..-0.5', '2, 1.5, \\ldots, -1', 'negative decimal step'],
    ['0..1..1/4', '0, \\frac{1}{4}, \\ldots, 1', 'fraction step'],
    ['1/3..2..1/3', '\\frac{1}{3}, \\frac{2}{3}, \\ldots, 2', 'fractions add exactly'],
    ['-1/2..1..1/2', '-\\frac{1}{2}, 0, \\ldots, 1', 'a sum of zero'],
    ['0..1e-6..1e-7', '0, 10^{-7}, \\ldots, 0.000001', 'exponent notation'],
    ['1..5', '1, 2, \\ldots, 5', 'no step: the step is 1'],
    ['a..b..h', 'a, a + h, \\ldots, b', 'symbolic'],
    ['a..b..-h', 'a, a - h, \\ldots, b', 'symbolic negative step'],
    ['a..b..2', 'a, a + 2, \\ldots, b', 'symbolic start'],
    ['1..b..h', '1, 1 + h, \\ldots, b', 'symbolic step'],
    ['x..5', 'x, x + 1, \\ldots, 5', 'symbolic start, no step'],
    [
      'pi..2*pi..pi/4',
      '\\pi, \\pi + \\frac{\\pi}{4}, \\ldots, 2 \\pi',
      'a constant is not a literal',
    ],
    ['1..2..1/0', '1, 1 + \\frac{1}{0}, \\ldots, 2', 'division by zero is left as written'],
  ];
  // A range is a list (D53 §2), in its brackets (ticket 2541).
  for (const [src, expected, what] of cases)
    t.equal(m.latex(src), `\\left[${expected}\\right]`, `${what}: ${src}`);
  t.equal(
    m.latex('{ circle((k, -1), 0.2*k) : k in 1..5..1 }'),
    '\\left\\{ \\operatorname{circle}\\left(\\left(k, -1\\right), 0.2 k\\right) : k \\in \\left[1, 2, \\ldots, 5\\right] \\right\\}',
    'the reproduction: a stepped set'
  );
  t.equal(
    m.latex('{ k : a <= k <= b }'),
    '\\left\\{ k : a \\le k \\le b \\right\\}',
    'an interval prints as one (ticket 1339)'
  );
  t.end();
});

test('createMath (jit) - simplify / latex / code', t => {
  const m = createMath();
  t.equal(serialize(m.simplify(m.parse('3*x - x'))), '2 * x', 'combines like terms');
  t.equal(serialize(m.simplify(m.parse('(1 + 2i) + (3 + 4i)'))), '4 + 6i', 'complex folding');
  t.ok(
    typeof m.simplify(m.parse('3*x - x')) === 'object',
    'parse and simplify are both AST-valued'
  );
  t.equal(m.latex('sqrt(x**2 + y**2)'), '\\sqrt{x^{2} + y^{2}}', 'latex');
  // Codegen does no algebra (D30 §8, ticket 0211): the CAS rewrites
  // `sqrt(x^2)` to `x` for x >= 0 (ticket 0220).
  t.equal(
    m.code('sqrt(x**2)', { constraints: { x: 'nonnegative' } }),
    'x',
    'the CAS: sqrt(x^2) is x for x >= 0'
  );
  t.end();
});

test('createMath (jit) - compile is reusable', t => {
  const f = createMath().compile('a + 7 * b');
  t.equal(f({ a: 2, b: 3 }), 23, 'first call');
  t.equal(f({ a: 1, b: 1 }), 8, 'second call');
  t.end();
});

test('createMath (jit) - deferred, order-independent definitions', t => {
  t.deepEqual(
    createMath().evaluateAll(['pi * 2', 'pi := 4']),
    [8, 4],
    'computation before its definition'
  );
  t.deepEqual(
    createMath().evaluateAll(['pi := 4', 'pi * 2']),
    [4, 8],
    'definition before its use — same result'
  );
  t.deepEqual(
    createMath().evaluateAll(['c * 10', 'c := a + b', 'a := 2', 'b := 3']),
    [50, 5, 2, 3],
    'binding references resolve transitively, any order'
  );
  const m = createMath();
  m.define('k := 9');
  t.equal(m.evaluate('k + 1'), 10, 'define() then evaluate()');
  t.end();
});

test('createMath (jit) - untrusted allowlist', t => {
  const s = createMath({ trust: 'untrusted' });
  t.equal(s.evaluate('sin(x)', { x: 1 }), Math.sin(1), 'allows registered fns');
  t.throws(() => s.evaluate('eval("1")'), /disallowed call/, 'blocks eval()');
  t.throws(() => s.evaluate('zzz + 1'), /disallowed name/, 'blocks unknown vars');
  t.end();
});

// Ticket 0215: definitions are single-assignment (D18 rule 2).
test('createMath (jit) - defining a name twice throws', t => {
  const DUP = /a is already defined; definitions are single-assignment/;
  const m = createMath();
  m.define('a := 1');
  t.throws(() => m.define('a := 2'), DUP, 'define, define');
  t.equal(m.evaluate('a'), 1, 'the first definition stands');
  t.throws(() => m.evaluate('a := 3'), DUP, 'define, then := through evaluate');
  t.throws(() => m.define('a(x) := x'), DUP, 'a function of the same name');
  t.throws(
    () => createMath().evaluateAll(['a := 1', 'a + 1', 'a := 2']),
    DUP,
    'twice in one evaluateAll'
  );

  const n = createMath();
  t.throws(() => n.evaluateAll(['b := 1', 'a := 1', 'a := 2']), DUP, 'a failed batch');
  t.doesNotThrow(() => n.define('b := 5'), 'defines nothing (all or none)');
  t.equal(createMath().define('pi := 4').evaluate('pi'), 4, 'a library name may be shadowed');
  t.end();
});

// Ticket 0126: createMath is the convenience layer; the classes below it
// are exported from the barrel and give the same result.
test('createMath (jit) - code with a target and constraints (0126)', t => {
  const math = m.createMath();
  t.equal(
    math.code('sqrt(x**2)', { target: 'js-eval', constraints: { x: 'nonnegative' } }),
    'x',
    'facade: code with a target and constraints'
  );
  t.equal(serialize(math.parse('3*x - x')), '3 * x - x', 'facade: parse needs no registry');

  t.end();
});

test('createMath (jit) - a complex literal compiles to JS or names itself (ticket 0274)', t => {
  const m = createMath();
  t.throws(
    () => m.compile('a + 7i * b'),
    /cannot compile the complex value a \+ 7i \* b to a number/,
    'compile throws a clear error at compile time, not a SyntaxError'
  );
  t.throws(
    () => m.evaluate('a + 7i * b', { a: 2, b: 3 }),
    /complex value 2 \+ 21i/,
    'evaluate names the folded value'
  );
  t.equal(
    m.compile('(1 + 2i) * (1 - 2i)')(),
    5,
    'a complex literal with no imaginary part is real'
  );
  t.equal(m.code('2 + 0i'), '2', 'the JS code of a real complex literal is its real part');
  t.equal(m.code('3i'), '({ re: 0, im: 3 })', 'any other is the runtime complex value');
  t.end();
});

test('createMath (jit) - compiling a curve, or a point or a set to a shader, is not supported yet (tickets 0394, 1336, 2571)', t => {
  const math = createMath();
  const POINT =
    /^compiling a tuple.* to a shader, .* is not supported yet \(this is a tuple, and the target is wgsl\)/;
  const SET = /^compiling .* is not supported yet \(this is a set, and the target is wgsl\)/;
  const CURVE = /^compiling .* is not supported yet \(`.*` runs over an interval\)/;
  const cases: [string, () => unknown, RegExp][] = [
    ["code('(1, 2)')", () => math.code('(1, 2)', { target: 'wgsl' }), POINT],
    ["code('{ (t, t) : 0 <= t <= 1 }')", () => math.code('{ (t, t) : 0 <= t <= 1 }'), CURVE],
    ["code('{ (0, 1), }')", () => math.code('{ (0, 1), }', { target: 'wgsl' }), SET],
    [
      "code('{ (sqrt(t**2), 1) : 0 <= t <= 1 }')",
      () => math.code('{ (sqrt(t**2), 1) : 0 <= t <= 1 }'),
      CURVE,
    ],
  ];
  for (const [label, run, pattern] of cases) {
    try {
      run();
      t.fail(`${label} throws`);
    } catch (e) {
      const message = (e as Error).message;
      t.ok(e instanceof Error, `${label}: an Error`);
      t.match(message, pattern, `${label}: says it is not supported yet (${message})`);
      t.notOk(/\(D\d+/.test(message), `${label}: cites no ADR`);
      t.notOk(/Unsupported node type/.test(message), `${label}: not the generic error`);
    }
  }
  t.end();
});

test('createMath (jit) - a drawing is not an expression to compile (D34, ticket 0536)', t => {
  const math = createMath();
  const drawings: [string, string][] = [
    ['circle(0, 1)', 'circle(c, r)'],
    ["text('hi', (0, 1))", 'text(s, p)'],
    ['polygon([(0, 0), (1, 0), (0, 1)])', 'polygon(p, q, …)'],
    ['segment((0, 0), (1, 2))', 'segment(p, q)'],
    ["tex('\\alpha', 0)", 'tex(s, p)'],
  ];
  for (const [src, usage] of drawings) {
    for (const [what, run] of [
      ['code', () => math.code(src)],
      ['compile', () => math.compile(src)],
    ] as const) {
      t.throws(
        run,
        (e: Error) => e.message === limitMessage('compile-value', `${usage} is a drawing`),
        `${what}('${src}') says it is a drawing`
      );
    }
  }
  t.throws(() => math.compile('1 + circle(0, 1)'), /adds to a drawing, and a drawing has no/);
  // A user function of the name shadows the constructor.
  const shadowed = createMath();
  shadowed.define('segment(t) := 2 * t');
  t.equal(shadowed.evaluate('segment(4)'), 8, 'a defined segment(t) evaluates');
  t.end();
});

// Ticket 0498 (ADR D30): the facade computes over ℂ as a plot does, and
// returns what a curve draws: the value where it is real, NaN elsewhere.
test('createMath - compile and evaluate are ℂ-correct, read as a curve draws (0498)', t => {
  for (const optimize of [true, false]) {
    const m = createMath({ optimize });
    const at = (src: string, x: number) => m.compile(src)({ x });
    const cas = `CAS ${optimize ? 'on' : 'off'}`;
    t.equal(at('sqrt(x)**2', -4), -4, `${cas}: sqrt(x)^2 is x for x < 0, as y = sqrt(x)^2 draws`);
    t.ok(Number.isNaN(at('sqrt(x)', -4)), `${cas}: sqrt(-4) is 2i, not real: NaN`);
    t.equal(at('sqrt(x)', 4), 2, `${cas}: sqrt(4) is 2`);
    t.equal(at('re(sqrt(x))', -4), 0, `${cas}: re(sqrt(-4)) is 0`);
    t.equal(at('im(sqrt(x))', -4), 2, `${cas}: im(sqrt(-4)) is 2`);
    t.ok(Math.abs(at('exp(log(x))', -2) + 2) < 1e-12, `${cas}: exp(log(-2)) is -2`);
    t.equal(at('abs(sqrt(x))', -4), 2, `${cas}: |2i| is 2`);
    t.equal(at('sqrt(x**2)', -4), 4, `${cas}: sqrt(x^2) is |x|`);
    t.equal(at('re((x + i)**2)', 4), 15, `${cas}: a complex intermediate with a real result`);
    t.equal(at('sqrt(x)**2 > -5', -4), 1, `${cas}: a comparison reads -4 + 0i as -4`);
    t.equal(at('sqrt(x) > -5', -4), 0, `${cas}: and a value that is not real as false`);
    t.equal(m.evaluate('sqrt(x)**2', { x: -4 }), -4, `${cas}: evaluate agrees`);
    t.ok(Number.isNaN(m.evaluate('sqrt(-4)')), `${cas}: evaluate of a non-real value is NaN`);
    t.throws(() => m.compile('(x + i)**2'), /complex value/, `${cas}: a complex expression throws`);
  }
  t.end();
});

test('createMath - code shows the algorithm each call takes (0498)', t => {
  const m = createMath({ optimize: false });
  t.equal(m.code('sqrt(x)'), 'sqrt(x)', 'ℝ⊥: the real sqrt, NaN where 2i would not be drawn');
  t.equal(m.code('sqrt(x**2 + 1)'), 'sqrt(((x ** 2) + 1))', 'inside its domain: the real sqrt');
  t.match(m.code('sqrt(x)**2'), /sqrt\$complex\(x\)/, 'squaring can make a non-real value real: ℂ');
  t.match(m.code('re(sqrt(x))'), /sqrt\$complex\(x\)/, 're is not strict: over ℂ');
  t.equal(
    m.code('sqrt(x)', { target: 'wgsl' }),
    'select(3.4028234e38, sqrt(x), ((x) >= 0.0))',
    'WGSL has no reliable NaN: the marker where 2i would not be drawn'
  );
  t.end();
});

test('createMath - inverse trig: the real kernel inside the real domain, ℂ outside (1098)', t => {
  const m = createMath({ optimize: false });
  t.equal(m.code('asin(x)'), 'asin(x)', 'JS: the real asin (ℝ⊥ off [−1, 1])');
  t.equal(m.code('acos(x)'), 'acos(x)', 'JS: the real acos');
  t.equal(m.code('atan(x)', { target: 'wgsl' }), 'atan(x)', 'atan is total on ℝ: the built-in');
  t.equal(
    m.code('asin(tanh(x) / 2)', { target: 'wgsl' }),
    'asin((real_tanh(x) * 0.5))',
    'WGSL, provably inside: the built-in'
  );
  t.match(m.code('re(asin(x))'), /asin\$complex\(x\)/, 're of it: over ℂ');
  t.equal(
    m.code('asin(x + 1i)', { target: 'wgsl' }),
    'casin((vec2<f32>(x, 0.0) + vec2(0.0, 1.0)))'
  );
  const re = m.compile('re(asin(x))')({ x: 2 }) as number;
  const im = m.compile('im(asin(x))')({ x: 2 }) as number;
  t.ok(
    Math.abs(re - Math.PI / 2) < 1e-15 && Math.abs(im - 1.3169578969248166) < 1e-15,
    `asin(2) over ℂ is π/2 + 1.317i, the upper side: ${re} + ${im}i`
  );
  t.ok(Number.isNaN(m.compile('asin(x)')({ x: 2 })), 'a real asin(2) stays NaN (D30)');
  t.end();
});

test('createMath - case A sees through a real call’s range (1150)', t => {
  for (const optimize of [false, true]) {
    const m = createMath({ optimize });
    const at = optimize ? 'optimized' : 'unoptimized';
    t.equal(
      m.code('sqrt(exp(x))', { target: 'wgsl' }),
      'sqrt(real_exp(x))',
      `${at}: exp(x) ≥ 0, so sqrt takes the real kernel`
    );
    t.equal(
      m.code('asin(sin(x))', { target: 'wgsl' }),
      'asin(sin(x))',
      `${at}: sin(x) is in [−1, 1], so asin takes the real kernel`
    );
    const shifted = m.code('sqrt(abs(x) + 1)', { target: 'wgsl' });
    t.ok(/^sqrt\(/.test(shifted), `${at}: abs(x) + 1 ≥ 1, the real sqrt: ${shifted}`);
    t.match(
      m.shader('sqrt(sin(x))').helpers[m.code('sqrt(sin(x))', { target: 'wgsl' }).split('(')[0]],
      /select\(3\.4028234e38, sqrt\((\w+)\), \(\(\1\) >= 0\.0\)\)/,
      `${at}: sin(x) can be negative, where sqrt is not drawn`
    );
  }
  const m = createMath();
  for (const x of [-3, 0, 0.5, 2]) {
    t.equal(m.compile('sqrt(exp(x))')({ x }), Math.sqrt(Math.exp(x)), `sqrt(exp(${x}))`);
    t.equal(m.compile('asin(sin(x))')({ x }), Math.asin(Math.sin(x)), `asin(sin(${x}))`);
  }
  t.end();
});

test('createMath - real asinh, acosh, atanh without the extended library: the real kernel (1151)', t => {
  const m = createMath();
  t.equal(m.code('asinh(x)', { target: 'wgsl' }), 'real_asinh(x)', 'asinh is total on ℝ');
  t.equal(
    m.code('acosh(exp(x) + 1)', { target: 'wgsl' }),
    'real_acosh((1.0 + real_exp(x)))',
    'acosh inside [1, ∞)'
  );
  t.equal(
    m.code('atanh(tanh(x) / 2)', { target: 'wgsl' }),
    'real_atanh((0.5 * real_tanh(x)))',
    'atanh inside (−1, 1)'
  );
  t.match(
    Object.values(m.shader('atanh(tanh(x))').helpers).join('\n'),
    /select\(3\.4028234e38, real_atanh/,
    'tanh saturates to ±1 in doubles, which is not inside (−1, 1): tested'
  );
  t.equal(
    m.code('acosh(x)', { target: 'wgsl' }),
    'select(3.4028234e38, real_acosh(x), ((x) >= 1.0))',
    'acosh(x): not drawn below 1'
  );
  t.equal(m.compile('asinh(x)')({ x: -3 }), Math.asinh(-3), 'JS asinh');
  t.ok(Number.isNaN(m.compile('acosh(x)')({ x: 0.5 })), 'a real acosh(0.5) is NaN (D30)');
  t.equal(m.evaluate('re(acosh(0.5))'), 0, 'acosh(0.5) over ℂ is i·acos(0.5)');
  t.end();
});

test('createMath - normalize and centered in compile, code and evaluate (D40 C11, ticket 2040)', t => {
  const math = createMath();
  const safe = createSafeMath();
  t.equal(math.compile('normalize(x, 0, 2)')({ x: 1 }), 0.5, 'compile: both ends written');
  t.equal(math.evaluate('normalize(x, 0, 2)', { x: 1 }), 0.5, 'evaluate agrees');
  t.equal(safe.evaluate('normalize(x, -1, 3)', { x: 0 }), 0.25, 'the safe facade too');
  t.equal(
    math.compile('normalize(sin(x), a, a + 2)', { a: -1 })({ x: 0 }),
    0.5,
    'ends are expressions'
  );
  const code = math.code('normalize(x, 0, 2)');
  t.equal(new Function('x', `return ${code}`)(1), 0.5, `code agrees: ${code}`);
  t.ok(!/normalize/.test(math.code('normalize(x, 0, 2)', { target: 'wgsl' })), 'wgsl: arithmetic');
  t.throws(
    () => math.compile("normalize(x, 'auto', 2)"),
    /write `@min\(x\)`/,
    "'auto' was removed"
  );
  t.throws(
    () => math.compile('normalize(x, 0, @max(x))'),
    /works only in a cell's `display` settings/,
    '@max: no drawing'
  );
  for (const src of ['normalize(x)', 'centered(x, 1)', 'centered(x)']) {
    const says = /a range measured by `normalize` or `centered` outside a display property is not/;
    t.throws(() => math.compile(src)({ x: 1 }), says, `compile ${src}: the limit`);
    t.throws(() => math.code(src), says, `code ${src}: the limit`);
    t.throws(() => math.evaluate(src, { x: 1 }), says, `evaluate ${src}: the limit`);
    t.throws(
      () => math.compile(src),
      (e: Error) => !/cannot/.test(e.message),
      `${src}: no "cannot"`
    );
  }
  t.throws(
    () => math.compile('normalize(x, 2)'),
    /normalize takes a value/,
    'two arguments: the arity message'
  );
  t.equal(
    createMath().define('normalize(v, a, b) := v + a + b').evaluate('normalize(1, 2, 3)'),
    6,
    'a definition shadows it'
  );
  t.end();
});
