/**
 * Generated code run as closures (ticket 0857, `closures.ts`): the same
 * numbers as `new Function` gives, and nothing but generated code read.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'tape';
import { compileProgram } from '../compiler/program.js';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileClosures } from './closures.js';
import { loadContour } from './contour-load.js';
import { createEvaluator } from './evaluator.js';

const twice = (x: unknown) => 2 * (x as number);
const bindings: Record<string, unknown> = {
  twice,
  sum: (...xs: number[]) => xs.reduce((a, b) => a + b, 0),
  each: (f: (x: number) => number) => [1, 2, 3].map(f),
  steps: { left: 10, end: () => 0 },
};
const names = Object.keys(bindings);
const bound = (name: string) => (Object.hasOwn(bindings, name) ? bindings[name] : undefined);

const SOURCES: readonly string[] = [
  '(x, y) => { return x - y - 1 + 2 * x / y; }',
  '(x, y) => { return -(x ** 2) + 2 ** 3 ** 0.5 - -y; }',
  '(x, y) => { return x + y + 1 + 2 + 3 + x + y + 4 + 1e-17 + x; }',
  '(x, y) => { return x - y - 1 - 2 - 3 - x - y - 4 - 1e-17 - x; }',
  '(x, y) => { return x < y ? x === 1 ? 10 : 20 : x > 5 || y != 2 && !(x >= 3) ? 30 : 40; }',
  '(x, y) => { const a = [x, y, ...[1, 2]], b = [...a, 9]; return b[4] + (b[7] ?? NaN) || a[1]; }',
  "(x, y) => { const z = { re: x, im: y }; return typeof z === 'number' ? z : z.re * z.im; }",
  '(x, y) => { let s = 0, t = 1; for (let i = 0; i < 5; i++) { const x = i; s += x * y; t -= s; } return s + t + x; }',
  '(x, y) => { let i = 0; for (; i < 100; i++) { if (i * x > 20) break; } return i; }',
  '(x, y) => { for (let i = 0; i < 9; i++) { for (let j = 0; j < 9; j++) if (i * j > x) return i + j / 10; } return y; }',
  '(x, y) => { let a, b; if (x > y) a = b = 1; else { a = x; b = false; } return b ? a : a + 0.5; }',
  '(x, y) => { return each(v => v * x)[2] + each((v) => { const w = v + y; return w; })[1]; }',
  '(x, y) => { return sum(...[x, y, 3], x) + sum() + sum(1, 2, 3, 4, 5) + twice(Math.hypot(x, y)); }',
  '(x, y) => { return (() => { const t = x; // a note\n if (t > 2) return t; return Math.PI; })(); }',
  '(x, y) => { const m = []; m.push(x); m.push(y); if ((steps.left -= 1) <= 0) steps.end(3); return m[0] / m[1] % 2; }',
  '(x, y) => { if (x > 0) return; return 1; }',
];

test('0857: a closure gives what the function would', t => {
  for (const source of SOURCES) {
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    const made = new Function(...names, `"use strict"; return (${source});`)(
      ...Object.values(bindings)
    ) as (x: number, y: number) => unknown;
    const closed = compileClosures(source, bound);
    const at = [
      [1, 2],
      [3.7, 2],
      [-2.5, 0.1],
      [7, 7],
      [NaN, 1],
    ] as const;
    t.deepEqual(
      at.map(([x, y]) => closed(x, y)),
      at.map(([x, y]) => made(x, y)),
      source.replace(/\s+/g, ' ')
    );
  }
  t.end();
});

test('0857: nothing else is read', t => {
  const refused = [
    '() => { return globalThis; }',
    '() => { return Function; }',
    '() => { return twice.constructor; }',
    "() => { return Math['constructor']; }",
    '() => { return Math.constructor; }',
    '() => { return Number.prototype; }',
    '() => { return toString; }',
    '() => { return [].map; }',
    '() => { return new Date(); }',
    '() => { while (true) {} }',
    '() => { return `a`; }',
    '() => { return { a: 1, b: 2 }; }',
    '() => { return 1 } ; 2',
    '() => { return this; }',
    '3',
  ];
  for (const source of refused) {
    t.throws(() => compileClosures(source, bound), SyntaxError, source);
  }
  const read = compileClosures('(a, k) => { return a[k]; }', () => undefined);
  t.throws(() => read([1], 'constructor'), TypeError, 'an index is a number, not a member');
  t.end();
});

const ctx = { registry: composeRegistry([]) };
const CELLS = [
  'a := 1.3',
  'f(x) := if(x > 0, sin(a * x) / x, x**2)',
  'y = f(x) + sum(cos(k * x) / k, k in 1..5)',
  'x**2 + a * x * y + y**2 = 2',
  '{ (n, sqrt(n) * a) : n in 1..9 }',
  '{ (cos(t), sin(a * t)) : 0 <= t <= 6 }',
  'z**2 + a * i',
];
function program() {
  const { value, diagnostics } = compileProgram(
    {
      cells: CELLS.map((source, k) => ({
        id: `c${k}`,
        source,
        ...(k === 0 ? { slider: { min: 0, max: 3 } } : {}),
      })),
      axes: ['x', 'y'],
      complex: 'z',
    },
    ctx
  );
  return { value, errors: diagnostics.filter(d => d.severity === 'error') };
}
const drawnBy = (unsafeEval: boolean) => {
  const ev = createEvaluator(program().value, ctx, { unsafeEval });
  const [x, y] = ev.plan.axes;
  const view = { ranges: { [x]: [-3, 3], [y]: [-3, 3] }, pixels: { [x]: 300, [y]: 300 } } as const;
  return {
    drawn: ev.run(ev.all(), view),
    field: ev.fieldValue('c6', 0.5, 0.25),
    problems: ev.diagnostics,
  };
};

test('0857: a plan draws the same without making code', async t => {
  await loadContour();
  t.deepEqual(program().errors, [], 'the program compiles');
  const closed = drawnBy(false);
  t.deepEqual(closed.problems, [], 'every kernel is made');
  t.equal(closed.drawn.ran.length > 4, true, 'every stage ran');
  t.deepEqual(closed, drawnBy(true), 'to the same vertices, and the same value of the field');
  t.end();
});

test('0857: where making code is forbidden, closures run unasked', t => {
  const main = new URL('../api/math.ts', import.meta.url).href;
  const kernels = new URL('./kernels.ts', import.meta.url).href;
  const script = `
    import { createMath } from ${JSON.stringify(main)};
    import { allowsUnsafeEval } from ${JSON.stringify(kernels)};
    console.log(allowsUnsafeEval(), createMath().evaluate('sum(k**2, k in 1..4) + x', { x: 0.5 }));`;
  const out = execFileSync(
    process.execPath,
    [
      '--disallow-code-generation-from-strings',
      ...process.execArgv,
      '--input-type=module',
      '--eval',
      script,
    ],
    {
      cwd: fileURLToPath(new URL('.', import.meta.url)),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  t.equal(out.trim(), 'false 30.5');
  t.end();
});
