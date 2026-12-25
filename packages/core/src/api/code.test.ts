// `createMath().code` and `.shader` (ticket 2828): one expression whatever
// is written, that gives what `compile` gives once it has the functions it
// calls.

import { existsSync, readFileSync } from 'node:fs';
import type { CompilationTarget } from '@versiera/mathlib';
import test from 'tape';
import { createMath, type MathOptions } from './math.js';
import { NOT_DRAWN_WGSL } from '../analysis/realness.js';
import { parseWgsl } from '../compiler/wgsl-interpreter.js';
import fixtures from '../fixtures/fixtures.js';
import { composeRegistry } from '../registry/compose-registry.js';

type Complex = { re: number; im: number };
type Input = number | Complex;
type Constraints = Record<string, string>;

const registry = composeRegistry([]);
const LIBRARY = registry.runtimeBindings();
const NAMES = Object.keys(LIBRARY);
const MARKER = Number(NOT_DRAWN_WGSL);

const TARGETS: CompilationTarget[] = ['js-eval', 'js-runtime', 'latex', 'string', 'wgsl'];

/** What a value is on both targets: its parts, NaN where it has none. */
const parts = (v: unknown): number[] => {
  if (typeof v === 'boolean') return [Number(v)];
  if (typeof v === 'number') return [v === MARKER ? NaN : v];
  const { re, im, x, y } = v as Complex & { x: number; y: number };
  const [a, b] = re === undefined ? [x, y] : [re, im];
  return a === MARKER || Number.isNaN(a) ? [NaN, NaN] : [a, b];
};

const near = (a: number[], b: number[], tolerance: number): boolean =>
  a.length === b.length &&
  a.every((v, k) =>
    Number.isNaN(v) || Number.isNaN(b[k])
      ? Number.isNaN(v) && Number.isNaN(b[k])
      : v === b[k] || Math.abs(v - b[k]) <= tolerance * Math.max(1, Math.abs(b[k]))
  );

function runJs(code: string, inputs: Record<string, Input>): unknown {
  // `return` and one expression: a statement here is a syntax error.
  const run = new Function(...NAMES, ...Object.keys(inputs), `return (${code});`);
  return run(...NAMES.map(n => LIBRARY[n]), ...Object.values(inputs));
}

function runWgsl(
  { code, helpers }: { code: string; helpers: Readonly<Record<string, string>> },
  inputs: Record<string, Input>,
  type: string
): unknown {
  const parameters = Object.entries(inputs)
    .map(([name, v]) => `${name}: ${typeof v === 'number' ? 'f32' : 'vec2<f32>'}`)
    .join(', ');
  const module = `${Object.values(helpers).join('\n')}\nfn f(${parameters}) -> ${type} { return ${code}; }`;
  const args = Object.values(inputs).map(v => (typeof v === 'number' ? v : { x: v.re, y: v.im }));
  return parseWgsl(module, { faithful: true }).call('f', args);
}

const XS = [-2.5, -1, -0.3, 0, 0.4, 1, 2, 3];

test('2828: the code of a real expression gives what `compile` gives, on both targets', t => {
  const sources = [
    'sqrt(x)',
    'sqrt(x)^2',
    'x^k',
    'x^3 + x^2',
    'log(x) + 1',
    '(sin(x) + 2)^3 + sin(x)',
    'sqrt(1 + sqrt(x)^3)',
    're(sqrt(x))',
    'log10(sqrt(x))',
    'asin(x)',
    'im(asin(x))',
    'if(x > 1, x)',
    'if(x < -1, -1, x < 1, x, 1)',
    'if(x > 1, x) + 1',
    '2 * if(x > 1, x)^0',
    'if(if(x > 0, x) > 1, 2, 3)',
    'x > 1',
    'x^2 > sqrt(x)',
    'if(x > 1, x > 2)',
    '[x, 2, 3][k]',
    'sum([j : j in 1..3, j > x])',
    'sum([(x, j)[1] : j in 1..3])',
    'sum([x, 2 * x])',
    'sum(j * x, j in 1..9)',
    'sum(j * x, j in 1..k)',
    'k * x + sum(k * x, k in 1..3) + k * x',
    'prod(j + x, j in 1..5..2)',
    'max(x, 1/0)',
    'min(x, -1/0)',
    'iterate(cos, x, 3)',
    'orbit(g, x, 4)[2]',
    'orbit(g, x, 4)[k]',
    'argmin([x, 1, 2])',
    'normalize(x, 0, 2)',
    'inpolygon(x, 0, 1, 1i)',
    'polydist((x, k), (0, 0), (1, 0), (0, 1))',
    'abs((x, k))',
    'x + 1e37',
  ];
  for (const options of [{}, { optimize: false }] satisfies MathOptions[]) {
    const math = createMath(options).define('g(u) := u^2 - 1');
    for (const source of sources) {
      const name = `${source}${options.optimize === false ? ', not simplified' : ''}`;
      const js = math.code(source);
      const shader = math.shader(source);
      t.equal(math.code(source, { target: 'js-runtime' }), js, `${name}: one JavaScript`);
      t.equal(math.code(source, { target: 'wgsl' }), shader.code, `${name}: one WGSL`);
      const type = typeof runJs(js, { x: 1, k: 1 }) === 'boolean' ? 'bool' : 'f32';
      const run = math.compile(source);
      let bad = '';
      for (const x of XS) {
        for (const k of [0, 1, 2]) {
          const want = parts(run({ x, k }));
          const got = parts(runJs(js, { x, k }));
          const drawn = parts(runWgsl(shader, { x, k }, type));
          if (!near(got, want, 1e-12)) bad ||= `JS at ${x}, ${k}: ${got}, not ${want}`;
          // An infinity is not drawn, as a shader's marker is not.
          const finite = want.map(v => (Number.isFinite(v) ? v : NaN));
          if (
            !near(
              drawn.map(v => (Number.isFinite(v) && Math.abs(v) < MARKER ? v : NaN)),
              finite,
              2e-6
            )
          ) {
            bad ||= `WGSL at ${x}, ${k}: ${drawn}, not ${want}`;
          }
        }
      }
      t.equal(bad, '', `${name}: the same values`);
    }
  }
  t.end();
});

test('2828: a value written with i, or of a complex input, is complex on both targets', t => {
  const math = createMath();
  const sources: [string, Constraints, string][] = [
    ['2 + 3i', {}, 'vec2<f32>'],
    ['x + 1i', {}, 'vec2<f32>'],
    ['(z + c)^2', { z: 'complex', c: 'complex' }, 'vec2<f32>'],
    ['(x + c)^2', { c: 'complex' }, 'vec2<f32>'],
    ['exp(z) + 1/z', { z: 'complex' }, 'vec2<f32>'],
    ['if(re(z) > 0, z + 1)', { z: 'complex' }, 'vec2<f32>'],
    ['sum(z^j, j in 0..3)', { z: 'complex' }, 'vec2<f32>'],
    ['sqrt(c)', { c: 'imaginary' }, 'vec2<f32>'],
    ['abs(z)', { z: 'complex' }, 'f32'],
    ['if(re(z) > 0, z^2, 1)', { z: 'complex' }, 'vec2<f32>'],
    ['re(z) > x', { z: 'complex' }, 'bool'],
  ];
  const points = [
    { re: 0.3, im: -0.4 },
    { re: -1.2, im: 0.7 },
    { re: 2, im: 0 },
  ];
  for (const [source, constraints, type] of sources) {
    const js = math.code(source, { constraints });
    const shader = math.shader(source, { constraints });
    let bad = '';
    for (const z of points) {
      const inputs: Record<string, Input> = {
        x: 0.6,
        z,
        c: constraints.c === 'imaginary' ? { re: 0, im: z.im } : { re: z.im, im: z.re },
      };
      for (const [name, v] of Object.entries(inputs)) {
        if (typeof v !== 'number' && !constraints[name]) delete inputs[name];
      }
      const a = parts(runJs(js, inputs));
      const b = parts(runWgsl(shader, inputs, type));
      if (a.length !== (type === 'vec2<f32>' ? 2 : 1)) bad ||= `${a.length} numbers`;
      if (!near(b, a, 2e-6)) bad ||= `${b} on WGSL, ${a} on JS`;
    }
    t.equal(bad, '', `${source}: ${type}, the same values`);
  }
  const square = runJs(math.code('(z + c)^2', { constraints: { z: 'complex', c: 'complex' } }), {
    z: { re: 0.3, im: -0.4 },
    c: { re: -0.8, im: 0.156 },
  }) as Complex;
  t.ok(near([square.re, square.im], [0.25 - 0.244 ** 2, 2 * 0.5 * 0.244], 1e-12), 'the square');
  t.end();
});

test('2828: `string` reads back as the simplified tree, over the parser fixtures', t => {
  const math = createMath();
  let read = 0;
  for (const fixture of fixtures) {
    if (fixture.skip) continue;
    const want = math.simplify(math.parse(fixture.input));
    const text = math.code(fixture.input, { target: 'string' });
    read++;
    // Simplified again: `-18` parses as minus 18, not as the number -18.
    if (math.simplify(math.parse(text)).hash !== want.hash) {
      t.fail(`${fixture.filename}: ${fixture.input} is written ${text}`);
    }
  }
  t.ok(read > 100, `${read} fixtures`);
  t.equal(math.code('sin(x) + cos(sin(x))', { target: 'string' }), 'sin(x) + cos(sin(x))');
  t.end();
});

test('2828: every function with WGSL runs with the helpers it is given', t => {
  const math = createMath();
  let ran = 0;
  for (const operation of registry.getLibraries().flatMap(library => library.operations)) {
    for (const signature of operation.signatures) {
      if (!signature.targets.wgsl) continue;
      const types = signature.argTypes;
      if (types.some(type => type !== 'real' && type !== 'complex')) continue;
      const names = types.map((_, k) => `v${k}`);
      if (signature.variadic) while (names.length < 4) names.push(`v${names.length}`);
      const typeOf = (k: number) => types[Math.min(k, types.length - 1)];
      const constraints = Object.fromEntries(
        names.flatMap((name, k) => (typeOf(k) === 'complex' ? [[name, 'complex']] : []))
      );
      const source = `${operation.name}(${names.join(', ')})`;
      const inputs = Object.fromEntries(
        names.map((name, k): [string, Input] => [
          name,
          typeOf(k) === 'complex' ? { re: 0.3 + k, im: 0.2 * (k + 1) } : 0.35 + k,
        ])
      );
      const label = `${operation.name}(${types.join(', ')})`;
      try {
        const js = parts(runJs(math.code(source, { constraints }), inputs));
        const shader = math.shader(source, { constraints });
        const type =
          js.length === 2 ? 'vec2<f32>' : signature.returnType === 'boolean' ? 'bool' : 'f32';
        const wgsl = parts(runWgsl(shader, inputs, type));
        if (!near(wgsl, js, 1e-4)) t.fail(`${label}: ${wgsl} on WGSL, ${js} on JS`);
        ran++;
      } catch (e) {
        t.fail(`${label}: ${(e as Error).message}`);
      }
    }
  }
  t.ok(ran > 60, `${ran} signatures`);
  t.end();
});

test('2828: helpers are keyed by name, so two expressions share a module', t => {
  const math = createMath();
  const a = math.shader('(sin(x) + 2)^3 + tanh(x)');
  const b = math.shader('(cos(x) + 2)^3 + tanh(x)');
  t.notEqual(a.code, b.code, 'each has a function of its own');
  const both = runWgsl(
    { code: `(${a.code}) + (${b.code})`, helpers: { ...a.helpers, ...b.helpers } },
    { x: 0.5 },
    'f32'
  ) as number;
  const want = (Math.sin(0.5) + 2) ** 3 + (Math.cos(0.5) + 2) ** 3 + 2 * Math.tanh(0.5);
  t.ok(Math.abs(both - want) < 1e-5, `${both}`);
  t.deepEqual(math.shader('sin(x)'), { code: 'sin(x)', helpers: {} }, 'none where none is called');
  t.end();
});

test('2828: the code grows with the expression, not with how often a part is read', t => {
  const math = createMath();
  const nest = (depth: number): string => (depth === 0 ? 'x' : `(${nest(depth - 1)}^2 + c)`);
  const size = (depth: number): number =>
    Object.values(math.shader(nest(depth)).helpers).join('').length;
  t.ok(size(12) < 3 * size(4), `${size(4)} characters at depth 4, ${size(12)} at 12`);
  t.end();
});

test('2828: constraints are read, a domain with its bounds', t => {
  const math = createMath();
  const code = (x: Parameters<typeof math.code>[1]) => math.code('sqrt(x^2) + abs(x - 2)', x);
  t.equal(code({ constraints: { x: 'nonnegative' } }), '(x + abs((-2 + x)))');
  t.equal(
    code({ constraints: { x: { domain: 'nonnegative', bounds: { max: 1, maxInclusive: true } } } }),
    code({
      constraints: { x: { bounds: { min: 0, minInclusive: true, max: 1, maxInclusive: true } } },
    }),
    'the bounds given with a domain narrow it'
  );
  t.equal(math.code('sqrt(x)', { target: 'wgsl', constraints: { x: 'positive' } }), 'sqrt(x)');
  t.end();
});

test('2828: what no one expression can say is an error that says why', t => {
  const math = createMath();
  const cases: [string, 'js-eval' | 'wgsl', RegExp][] = [
    ['(x, 1)', 'wgsl', /\(this is a tuple, and the target is wgsl\)/],
    ['[x, 1]', 'wgsl', /\(this is a list, and the target is wgsl\)/],
    ['f(x) := x', 'js-eval', /`f\(x\) := x` is a function/],
    ['@time * x', 'js-eval', /a plot gives `@time` its value/],
    ['nope(x)', 'js-eval', /`nope` is not defined/],
    ["'a'", 'js-eval', /`"a"` is a string/],
  ];
  for (const [source, target, says] of cases) {
    t.throws(() => math.code(source, { target }), says, `${source} on ${target}`);
  }
  t.end();
});

test('2828: the table of targets in docs/architecture/core.md', t => {
  const file = new URL('../../../../docs/architecture/core.md', import.meta.url);
  if (!existsSync(file)) {
    t.skip('docs/ is not in the public mirror');
    return t.end();
  }
  const page = readFileSync(file, 'utf8');
  const [, source] = /\| Target \| `code\('(.+?)', \{ target \}\)`/.exec(page) ?? [];
  if (!source) throw new Error('the table names no expression');
  const rows = [...page.matchAll(/^\| `([\w-]+)` \| `(.+?)` \|/gm)];
  t.deepEqual(rows.map(([, target]) => target).sort(), TARGETS, 'a row for each target');
  const math = createMath();
  for (const [, target, text] of rows) {
    t.equal(math.code(source, { target: target as CompilationTarget }), text, target);
  }
  t.end();
});
