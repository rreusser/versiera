/**
 * How compile time grows with a program (tickets 2734, 2742, 2745, 2746): families of
 * definitions written from a number `n` (a sum of `n` terms, a chain of
 * `n` names, `n` points that each read the one before twice…), each
 * compiled as `n` grows. A family whose time grows faster than its size
 * has found work done once per path, per reader or per value, where once
 * per node would do: the corpus benchmark (`bench-planning.ts`) cannot
 * see that, since no example is long in one dimension only.
 *
 *   npm run build:libs
 *   npm run bench:scaling --workspace=packages/docs                    # about a minute
 *   npm run bench:scaling --workspace=packages/docs -- --far chain     # each family four times further
 *   npm run bench:scaling --workspace=packages/docs -- points          # the families named `…points…`
 *   npm run bench:scaling --workspace=packages/docs -- --nodes fft     # with the size of each program
 *   node --cpu-prof --cpu-prof-dir=prof --import tsx test/bench-scaling.ts --profile 'a chain of points:400'
 *
 * A row is a family: the growth of its last step (the exponent `p` of
 * `time ~ n^p`: 1 is linear, 2 quadratic, and a family that steps by
 * addition prints the factor a step multiplies the time by), then `n:ms`
 * for each size. A family stops at the first size that takes over 1.5 s.
 * With `--nodes`, each size also has the program's distinct nodes and
 * edges after analysis: time that follows the edges and not the nodes is
 * a wide node (a member written with every member of a list as an
 * operand), not a walk.
 *
 * A family that found a fault has, once the fault is fixed, a gallery
 * example that keeps the program (`examples/adversarial-*.md`,
 * `examples/README.md` "Adversarial examples"); the measurements are
 * reported in `analysis/compile-time.md`. An `errors` family is n
 * mistakes: what is timed is reporting them.
 */
import { compileProgram, composeRegistry } from '@versiera/core';
import { analyzeAndPlan } from '@versiera/core/analysis';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { children, statementRoots, walkNodes, type Node } from '../../core/dist/analysis/ir.js';
import { pathToFileURL } from 'node:url';
import { programInputOf } from './corpus-program.js';

const ctx = { registry: composeRegistry([createExtendedLibrary()]) };

type Cell = { value: string; slider?: object; display?: Record<string, unknown> };
interface Family {
  from: number;
  to: number;
  /** The step is `n + add`, where a family doubles its work at each `n`; else `n` doubles. */
  add?: number;
  /** The family is n mistakes: its errors are what is timed, and do not end it. */
  errors?: true;
  make: (n: number) => Cell[];
}

const c = (value: string, display?: Record<string, unknown>): Cell =>
  display ? { value, display } : { value };
const range = (n: number) => Array.from({ length: n }, (_, k) => k);
const slider: Cell = { value: 'a := 0.5', slider: { min: 0, max: 1 } };
/** `a0 := first`, then `n` names that each read the one before. */
const names = (n: number, first: string, next: (a: string, k: number) => string) => [
  c(`a0 := ${first}`),
  ...range(n).map(k => c(`a${k + 1} := ${next(`a${k}`, k)}`)),
];
/** `f0(x) := x`, then `n` functions that each call the one before. */
const fns = (n: number, next: (f: string) => string) => [
  c('f0(x) := x'),
  ...range(n).map(k => c(`f${k + 1}(x) := ${next(`f${k}`)}`)),
];
/** `n` pieces written from their place, joined. */
const seq = (n: number, piece: (k: number) => string, between: string) =>
  range(n).map(piece).join(between);
/** A polynomial that reads its argument twice, and `f(f(…f(x)))`, `n` calls of it. */
const LOGISTIC = c('f(t) := 3 * t * (1 - t)');
const again = (n: number, x: string) => 'f('.repeat(n) + x + ')'.repeat(n);
const twice = (f: string) => `${f}(x) + 1 / ${f}(x)`;
const list = (n: number) => c(`L := [ sin(k * a) : k in 1..${n} ]`);

export const FAMILIES: Record<string, Family> = {
  // Long chains of definitions.
  'a chain of names, a curve': {
    from: 100,
    to: 1600,
    make: n => [...names(n, 'x', a => `${a} + 1 / ${a}`), c(`y = a${n}`)],
  },
  'a chain of names, a field': {
    from: 100,
    to: 1600,
    make: n => [...names(n, 'x * y', a => `sin(${a}) + ${a} / 2`), c(`a${n}`)],
  },
  'a chain of slider values, a curve': {
    from: 50,
    to: 800,
    make: n => [slider, ...names(n, 'a', b => `${b} * a + 1`), c(`y = a${n} * x`)],
  },
  'a chain of slider values, a point': {
    from: 50,
    to: 800,
    make: n => [slider, ...names(n, 'a', b => `sin(${b}) + a`), c(`(a${n}, a${n - 1})`)],
  },
  'a chain of points': {
    from: 50,
    to: 400,
    make: n => [
      slider,
      ...names(n, '(a, 1)', (p, k) => `${p} + (cos(${k} * a), sin(${k} * a)) / 10`),
      c(`a${n}`),
    ],
  },
  'a chain of functions, each called once': {
    from: 25,
    to: 200,
    make: n => [...fns(n, f => `sin(${f}(x)) + 1`), c(`y = f${n}(x)`)],
  },

  // Each reads the one before twice: 2ⁿ paths to the first.
  'points that read the one before twice': {
    from: 4,
    to: 22,
    add: 3,
    make: n => [
      slider,
      ...names(n, '(a, 1)', p => `${p} / 2 + (${p}[1], -${p}[0]) / 3`),
      c(`a${n}`),
    ],
  },
  'de Casteljau by hand, n levels': {
    from: 4,
    to: 22,
    add: 3,
    make: n => [
      slider,
      ...range(n + 1).map(k => c(`q0x${k} := (${k}, sin(${k} * a))`)),
      ...range(n).flatMap(l =>
        range(n - l).map(k => c(`q${l + 1}x${k} := q${l}x${k} * (1 - a) + q${l}x${k + 1} * a`))
      ),
      c(`q${n}x0`),
    ],
  },
  'complex numbers that read the one before twice': {
    from: 4,
    to: 22,
    add: 3,
    make: n => [slider, ...names(n, 'a + i', p => `${p} / 2 + i * ${p} / 3`), c(`a${n}`)],
  },
  'functions that call the one before twice, a curve': {
    from: 20,
    to: 160,
    make: n => [...fns(n, twice), c(`y = f${n}(x)`)],
  },
  'functions that call the one before twice, a field': {
    from: 20,
    to: 160,
    make: n => [...fns(n, twice), c(`f${n}(x * y + 2)`)],
  },
  'functions that call the one before twice, an implicit curve': {
    from: 20,
    to: 160,
    make: n => [...fns(n, twice), c(`f${n}(x) = y^2 + 1`)],
  },
  'functions that call the one before twice, a parametric curve': {
    from: 20,
    to: 160,
    make: n => [...fns(n, twice), c(`{ (f${n}(t), sin(t)) : 1 <= t <= 2 }`)],
  },
  'functions that call the one before twice, a point of a slider': {
    from: 20,
    to: 160,
    make: n => [slider, ...fns(n, twice), c(`(f${n}(a + 1), a)`)],
  },
  'functions that call the one before twice, a complex field': {
    from: 20,
    to: 160,
    make: n => [...fns(n, twice), c(`f${n}(z)`)],
  },
  'functions that call the one before twice, a color': {
    from: 20,
    to: 160,
    make: n => [
      ...fns(n, twice),
      c('y = sin(x)', { 'line-color': `rgb(1 / f${n}(x + 2), 0.5, 0.5)` }),
    ],
  },
  // One function whose body reads its argument twice, called on its own
  // value: once inlined, 2ⁿ paths lead to the argument. A polynomial, since a
  // reciprocal (above) ends the test for a straight line at once.
  'a polynomial of itself n deep, a curve': {
    from: 4,
    to: 28,
    add: 4,
    make: n => [LOGISTIC, c(`y = ${again(n, 'x')}`)],
  },
  'a polynomial of itself n deep, of a name for x': {
    from: 4,
    to: 28,
    add: 4,
    make: n => [LOGISTIC, c('q := x'), c(`x = ${again(n, 'q')}`)],
  },
  'a polynomial of itself n deep, an argument of a set of circles': {
    from: 4,
    to: 28,
    add: 4,
    make: n => [
      LOGISTIC,
      c('g(p) := { circle((k, p), 1) : k in 0..3 }'),
      c(`g(${again(n, '0.3')})`),
    ],
  },
  'a polynomial of itself n deep, in a condition': {
    from: 4,
    to: 28,
    add: 4,
    make: n => [LOGISTIC, c(`${again(n, 'x')} > 0.2 && ${again(n, 'y')} > 0.2`)],
  },
  'conditions that read the one before twice': {
    from: 4,
    to: 28,
    add: 4,
    make: n => [
      ...names(n, 'x > 0', (a, k) => `(${a} && y > ${k}) || (${a} && x > ${k})`),
      c(`a${n}`),
    ],
  },
  'a polynomial of itself n deep, the range of a color': {
    from: 4,
    to: 28,
    add: 4,
    make: n => [
      slider,
      LOGISTIC,
      c('y = sin(x)', { 'line-color': `colormap(normalize(y, ${again(n, 'a')}, 2), 'viridis')` }),
    ],
  },

  // One wide expression.
  'a sum of n terms': {
    from: 100,
    to: 1600,
    make: n => [
      c(
        `y = ${range(n)
          .map(k => `sin(${k + 1} * x) / ${k + 1}`)
          .join(' + ')}`
      ),
    ],
  },
  'a product of n factors': {
    from: 50,
    to: 800,
    make: n => [
      c(
        `y = ${range(n)
          .map(k => `(x - ${k + 1})`)
          .join(' * ')}`
      ),
    ],
  },
  'a polynomial of degree n': {
    from: 50,
    to: 800,
    make: n => [
      c(
        `y = ${range(n)
          .map(k => `${k + 1} * x^${k}`)
          .join(' + ')}`
      ),
    ],
  },
  'n like terms': {
    from: 100,
    to: 1600,
    make: n => [
      c(
        `y = ${range(n)
          .map(k => `${k + 1} * x`)
          .join(' + ')}`
      ),
    ],
  },
  'a field of n terms': {
    from: 50,
    to: 800,
    make: n => [
      c(
        range(n)
          .map(k => `exp(-(x - ${k})^2 - (y + ${k})^2)`)
          .join(' + ')
      ),
    ],
  },

  // One deep expression.
  'sin nested n deep': {
    from: 50,
    to: 400,
    make: n => [c(`y = ${'sin('.repeat(n)}x${')'.repeat(n)}`)],
  },
  'if nested n deep': {
    from: 10,
    to: 160,
    make: n => [
      c(
        `y = ${range(n)
          .map(k => `if(x > ${k}, ${k} * x, `)
          .join('')}0${')'.repeat(n)}`
      ),
    ],
  },

  // Many cells.
  'n curves': { from: 50, to: 800, make: n => range(n).map(k => c(`y = sin(${k + 1} * x)`)) },
  'n definitions, one curve': {
    from: 100,
    to: 1600,
    make: n => [...range(n).map(k => c(`b${k} := ${k + 1}`)), c('y = b0 * x')],
  },
  'n sliders, one curve': {
    from: 50,
    to: 800,
    make: n => [
      ...range(n).map(k => ({ value: `s${k} := 0.5`, slider: { min: 0, max: 1 } })),
      c(
        `y = ${range(n)
          .map(k => `s${k}`)
          .join(' + ')} + x`
      ),
    ],
  },
  'n points of a slider': {
    from: 50,
    to: 800,
    make: n => [slider, ...range(n).map(k => c(`(${k}, sin(${k} * a))`))],
  },

  // Collections.
  'a list of n numbers, drawn': {
    from: 100,
    to: 1600,
    make: n => [
      c(
        `L := [${range(n)
          .map(k => (k * 7) % 13)
          .join(', ')}]`
      ),
      c(`{ (k, L[k]) : k in 0..${n - 1} }`),
    ],
  },
  'a list of n slider values': {
    from: 50,
    to: 800,
    make: n => [slider, list(n), c(`{ (k, L[k]) : k in 0..${n - 1} }`)],
  },
  'a list of a list of n slider values': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      list(n),
      c(`M := [ L[k] + L[${n - 1} - k] : k in 0..${n - 1} ]`),
      c(`{ (k, M[k]) : k in 0..${n - 1} }`),
    ],
  },
  'the fft of n slider values': {
    from: 64,
    to: 1024,
    make: n => [slider, list(n), c('F := fft(L)'), c(`{ (k, abs(F[k])) : k in 0..${n - 1} }`)],
  },
  'the ifft of the fft of n slider values': {
    from: 64,
    to: 1024,
    make: n => [slider, list(n), c('G := ifft(fft(L))'), c(`{ (k, re(G[k])) : k in 0..${n - 1} }`)],
  },
  // n reads of one list, each at an index of its own (ticket 2736).
  'a convolution of n slider values': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      list(n),
      c(`P := [ sum(L[j] * L[k - j], j in 0..k) : k in 0..${n - 1} ]`),
      c(`{ (k, P[k]) : k in 0..${n - 1} }`),
    ],
  },
  'n slider values read at a computed index': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      list(n),
      c(`M := [ L[floor(k * a)] : k in 0..${n - 1} ]`),
      c(`{ (k, M[k]) : k in 0..${n - 1} }`),
    ],
  },
  'a running sum of n slider values': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      list(n),
      c(`P := [ sum(L[j], j in 0..k) : k in 0..${n - 1} ]`),
      c(`{ (k, P[k]) : k in 0..${n - 1} }`),
    ],
  },
  'a polygon of n computed vertices': {
    from: 50,
    to: 800,
    make: n => [slider, c(`polygon([ (cos(k * a), sin(k * a)) : k in 1..${n} ])`)],
  },
  'n segments': {
    from: 50,
    to: 800,
    make: n => [slider, c(`{ segment((k, 0), (k, sin(k * a))) : k in 1..${n} }`)],
  },
  'a sum loop of n steps': {
    from: 100,
    to: 51200,
    make: n => [c(`y = sum(sin(k * x) / k, k in 1..${n})`)],
  },
  'a range that reads a range of n': {
    from: 100,
    to: 51200,
    make: n => [c(`{ (u, v) : u in 1..${n}, v in 1..u }`)],
  },
  'the roots of a polynomial at n values': {
    from: 25,
    to: 400,
    make: n => [
      c('D(w, u) := w^3 - u * w + 1'),
      c(`{ (u, re(p)) : u in 1..${n}, p in roots(D(z, u)) }`),
    ],
  },

  // The second pass (ticket 2742): directions the families above do not grow in.

  // Tuples and lists through functions.
  'tuple functions that call the one before twice': {
    from: 4,
    to: 22,
    add: 3,
    make: n => [
      slider,
      c('g0(p) := p'),
      ...range(n).map(k => c(`g${k + 1}(p) := g${k}(p) / 2 + (g${k}(p)[1], -g${k}(p)[0]) / 3`)),
      c(`g${n}((a, 1))`),
    ],
  },
  'tuple functions, each called once': {
    from: 25,
    to: 200,
    make: n => [
      slider,
      c('g0(p) := p'),
      ...range(n).map(k => c(`g${k + 1}(p) := g${k}(p) + (cos(${k} * a), sin(${k} * a)) / 10`)),
      c(`g${n}((a, 1))`),
    ],
  },
  'a chain of n lists of 20 slider values': {
    from: 10,
    to: 320,
    make: n => [
      slider,
      c('L0 := [ sin(k * a) : k in 1..20 ]'),
      ...range(n).map(j => c(`L${j + 1} := [ L${j}[k] / 2 + L${j}[19 - k] / 3 : k in 0..19 ]`)),
      c(`{ (k, L${n}[k]) : k in 0..19 }`),
    ],
  },
  'a list function applied n times to n values': {
    from: 4,
    to: 64,
    make: n => [
      slider,
      list(n + 1),
      c('step(M) := [ (1 - a) * M[k] + a * M[k + 1] : k in 0..length(M) - 2 ]'),
      c(`T := ${'step('.repeat(n)}L${')'.repeat(n)}`),
      c('(T[0], a)'),
    ],
  },
  'a list of n points, each read twice': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      c(`P := [ (cos(k * a), sin(k * a)) : k in 1..${n} ]`),
      c(`{ P[k] + P[${n - 1} - k] / 2 : k in 0..${n - 1} }`),
    ],
  },
  'a list of n lists of n slider values': {
    from: 5,
    to: 80,
    make: n => [
      slider,
      c(`M := [ [ sin(j * k * a) : j in 1..${n} ] : k in 1..${n} ]`),
      c(`{ (k, M[k][k]) : k in 0..${n - 1} }`),
    ],
  },
  'a transform by hand of n slider values': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      list(n),
      c(`F := [ sum(L[j] * cos(j * k), j in 0..${n - 1}) : k in 0..${n - 1} ]`),
      c(`{ (k, F[k]) : k in 0..${n - 1} }`),
    ],
  },
  'the largest of n slider values': {
    from: 50,
    to: 800,
    make: n => [slider, c(`m := max({ sin(k * a) : k in 1..${n} })`), c('(m, a)')],
  },
  'a product over n slider values, a complex field': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      c(`Z := [ cos(k * a) + i * sin(k) : k in 1..${n} ]`),
      c('prod((z - w) / (1 - conj(w) * z), w in Z)'),
    ],
  },

  // Functions.
  'a function of n parameters': {
    from: 25,
    to: 400,
    make: n => [
      c(
        `f(${range(n)
          .map(k => `u${k}`)
          .join(', ')}) := ${range(n)
          .map(k => `u${k} / ${k + 1}`)
          .join(' + ')}`
      ),
      c(
        `y = f(${range(n)
          .map(k => `x + ${k}`)
          .join(', ')})`
      ),
    ],
  },
  'n calls of one function': {
    from: 50,
    to: 800,
    make: n => [
      c('f(u) := sin(u) + u^2 / (1 + u^2)'),
      c(
        `y = ${range(n)
          .map(k => `f(x + ${k})`)
          .join(' + ')}`
      ),
    ],
  },
  'a function passed through n functions': {
    from: 25,
    to: 200,
    make: n => [
      c('h0(g, u) := g(u)'),
      ...range(n).map(k => c(`h${k + 1}(g, u) := h${k}(g, u) + 1 / h${k}(g, u)`)),
      c(`y = h${n}(sin, x)`),
    ],
  },
  'functions of two arguments, swapped at each call': {
    from: 25,
    to: 200,
    make: n => [
      c('f0(u, v) := u + 2 * v'),
      ...range(n).map(k => c(`f${k + 1}(u, v) := f${k}(v, sin(u) + v)`)),
      c(`y = f${n}(x, 1)`),
    ],
  },
  'the derivative of a sum of n terms': {
    from: 50,
    to: 800,
    make: n => [
      c(
        `g(u) := ${range(n)
          .map(k => `sin(${k + 1} * u) / ${k + 1}`)
          .join(' + ')}`
      ),
      c('dg := diff(g)'),
      c('y = dg(x)'),
    ],
  },
  'the derivative of a product of n factors': {
    from: 10,
    to: 160,
    make: n => [
      c(
        `g(u) := ${range(n)
          .map(k => `(u - ${k + 1})`)
          .join(' * ')}`
      ),
      c('dg := diff(g)'),
      c('y = dg(x)'),
    ],
  },
  'the derivative of sin nested n deep': {
    from: 10,
    to: 160,
    make: n => [
      c(`g(u) := ${'sin('.repeat(n)}u${')'.repeat(n)}`),
      c('dg := diff(g)'),
      c('y = dg(x)'),
    ],
  },
  'the derivative of a chain of functions': {
    from: 10,
    to: 160,
    make: n => [
      ...fns(n, f => `sin(${f}(x)) + ${f}(x) / 2`),
      c(`dg := diff(f${n})`),
      c('y = dg(x)'),
    ],
  },

  // One wide or deep expression, other shapes.
  'a sum of n fractions': {
    from: 50,
    to: 800,
    make: n => [
      c(
        `y = ${range(n)
          .map(k => `1 / (x - ${k + 1})`)
          .join(' + ')}`
      ),
    ],
  },
  'a continued fraction n deep': {
    from: 50,
    to: 400,
    make: n => [c(`y = ${'1 + 1 / ('.repeat(n)}x${')'.repeat(n)}`)],
  },
  'parentheses n deep': {
    from: 50,
    to: 400,
    make: n => [c(`y = ${'('.repeat(n)}x${')'.repeat(n)}`)],
  },
  'squares nested n deep': {
    from: 50,
    to: 400,
    make: n => [c(`y = ${'('.repeat(n)}x${' / 2 + 1)^2'.repeat(n)}`)],
  },
  'n conditions joined by and': {
    from: 50,
    to: 800,
    make: n => [
      c(
        `y = if(${range(n)
          .map(k => `sin(${k + 1} * x) > 0`)
          .join(' && ')}, 1, 0)`
      ),
    ],
  },
  'the largest value of a sum of n products of n factors': {
    from: 4,
    to: 32,
    make: n => [
      c(`X := [ -1 + 2 * k / ${n - 1} : k in 0..${n - 1} ]`),
      c(
        `q := max([ sum(abs(prod(if(m == j, 1, (u - X[m]) / (X[j] - X[m])), m in 0..${n - 1})), j in 0..${n - 1}) : u in -1..1..0.005 ])`
      ),
    ],
  },
  'a sum of n sum loops': {
    from: 25,
    to: 400,
    make: n => [
      c(
        `y = ${range(n)
          .map(k => `sum(sin(j * x + ${k}) / j, j in 1..8)`)
          .join(' + ')}`
      ),
    ],
  },
  'sum loops nested n deep': {
    from: 2,
    to: 12,
    add: 2,
    make: n => [
      c(
        `y = ${range(n)
          .map(() => `sum(`)
          .join('')}sin(${range(n)
          .map(k => `k${k}`)
          .join(' + ')} + x)${range(n)
          .map(k => `, k${k} in 1..2)`)
          .join('')}`
      ),
    ],
  },

  // Chains under other kinds of drawing, and chains that ask a question at each link.
  'a chain of complex names, a complex field': {
    from: 50,
    to: 800,
    make: n => [...names(n, 'z', a => `${a} / 2 + 1 / (${a} + 2)`), c(`a${n}`)],
  },
  'a chain of slider values, a field': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      ...names(n, 'a', b => `sin(${b}) + a`),
      c(`sin(a${n} * x) + y * a${n - 1}`),
    ],
  },
  'a chain of names, a color': {
    from: 100,
    to: 1600,
    make: n => [
      ...names(n, 'x', a => `${a} / 2 + sin(${a})`),
      c('y = sin(x)', { 'line-color': `rgb(sin(a${n})^2, 0.5, 0.5)` }),
    ],
  },
  'a chain of conditions': {
    from: 50,
    to: 800,
    make: n => [...names(n, 'x', a => `if(${a} > 0, ${a} + 1, ${a} / 2 - 1)`), c(`y = a${n}`)],
  },
  'a chain of names that may have no value': {
    from: 100,
    to: 1600,
    make: n => [...names(n, 'if(x > 0, x)', a => `${a} + 1 / ${a}`), c(`y = a${n}`)],
  },
  'a chain of square roots': {
    from: 100,
    to: 1600,
    make: n => [...names(n, 'x', a => `sqrt(${a}^2 + 1)`), c(`y = a${n}`)],
  },

  // Many cells, other kinds.
  'n implicit curves': {
    from: 25,
    to: 400,
    make: n => range(n).map(k => c(`x^2 + y^2 = ${k + 1}`)),
  },
  'n parametric curves': {
    from: 25,
    to: 400,
    make: n => range(n).map(k => c(`{ (cos(t) + ${k}, sin(${k + 1} * t)) : 0 <= t <= 6 }`)),
  },
  'n curves, each with a color of its own': {
    from: 25,
    to: 400,
    make: n =>
      range(n).map(k =>
        c(`y = sin(${k + 1} * x)`, { 'line-color': `rgb(sin(${k + 1} * x)^2, 0.5, 0.5)` })
      ),
  },
  'n sliders, n points': {
    from: 50,
    to: 800,
    make: n => [
      ...range(n).map(k => ({ value: `s${k} := 0.5`, slider: { min: 0, max: 1 } })),
      ...range(n).map(k => c(`(s${k}, sin(s${k}) + ${k})`)),
    ],
  },
  'n sliders, one field': {
    from: 50,
    to: 800,
    make: n => [
      ...range(n).map(k => ({ value: `s${k} := 0.5`, slider: { min: 0, max: 1 } })),
      c(
        range(n)
          .map(k => `s${k} * sin(${k + 1} * x + y)`)
          .join(' + ')
      ),
    ],
  },
  'n points along a chain of slider values': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      ...names(n, 'a', b => `sin(${b}) + a`),
      ...range(n).map(k => c(`(${k}, a${k + 1})`)),
    ],
  },
  'n texts at points of a slider': {
    from: 50,
    to: 800,
    make: n => [slider, ...range(n).map(k => c(`text('p${k}', (${k}, sin(${k} * a)))`))],
  },
  'n circles of a slider': {
    from: 50,
    to: 800,
    make: n => [slider, c(`{ circle((k, 0), abs(sin(k * a))) : k in 1..${n} }`)],
  },
  'a grid of n by n points': {
    from: 20,
    to: 640,
    make: n => [slider, c(`{ (u + sin(v * a), v) : u in 1..${n}, v in 1..${n} }`)],
  },

  // Tuples by their names, lifted lists, and a construction of named points.
  'destructured pairs that read the one before twice': {
    from: 4,
    to: 22,
    add: 3,
    make: n => [
      slider,
      c('(u0, v0) := (a, 1)'),
      ...range(n).map(k =>
        c(`(u${k + 1}, v${k + 1}) := (u${k} / 2 + v${k} / 3, u${k} / 3 - v${k} / 2)`)
      ),
      c(`(u${n}, v${n})`),
    ],
  },
  'a chain of destructured pairs': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      c('(u0, v0) := (a, 1)'),
      ...range(n).map(k =>
        c(`(u${k + 1}, v${k + 1}) := (u${k} + cos(${k} * a), v${k} + sin(${k} * a))`)
      ),
      c(`(u${n}, v${n})`),
    ],
  },
  'points that each read the two before': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      c('q0 := (a, 1)'),
      c('q1 := (1, a)'),
      ...range(n).map(k => c(`q${k + 2} := q${k + 1} / 2 + q${k} / 3`)),
      c(`q${n + 1}`),
    ],
  },
  'a chain of lifted lists, each read twice': {
    from: 4,
    to: 22,
    add: 3,
    make: n => [
      slider,
      c('L0 := [ sin(k * a) : k in 1..8 ]'),
      ...range(n).map(j => c(`L${j + 1} := L${j} / 2 + 1 / (2 + L${j})`)),
      c(`{ (k, L${n}[k]) : k in 0..7 }`),
    ],
  },
  'a chain of lifted lists': {
    from: 25,
    to: 200,
    make: n => [
      slider,
      c('L0 := [ sin(k * a) : k in 1..8 ]'),
      ...range(n).map(j => c(`L${j + 1} := L${j} * a + ${j}`)),
      c(`{ (k, L${n}[k]) : k in 0..7 }`),
    ],
  },
  'a curve for each of n values': {
    from: 25,
    to: 400,
    make: n => [c(`A := [ k / 10 : k in 1..${n} ]`), c('y = A * sin(x)')],
  },
  'a list function applied through n names': {
    from: 10,
    to: 160,
    make: n => [
      slider,
      c('T0 := [ sin(k * a) : k in 1..20 ]'),
      c('smooth(M) := [ (M[k] + M[k + 1]) / 2 : k in 0..length(M) - 2 ] '),
      c('wrap(M) := [ M[mod(k, length(M))] : k in 0..19 ]'),
      ...range(n).map(j => c(`T${j + 1} := wrap(smooth(T${j}))`)),
      c(`{ (k, T${n}[k]) : k in 0..19 }`),
    ],
  },
  'n segments between named points': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      ...range(n + 1).map(k => c(`P${k} := (${k}, sin(${k} * a))`)),
      ...range(n).map(k => c(`segment(P${k}, P${k + 1})`)),
    ],
  },
  'a polygon of n named points': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      ...range(n).map(k => c(`P${k} := (cos(${k} * a), sin(${k} * a))`)),
      c(
        `polygon([${range(n)
          .map(k => `P${k}`)
          .join(', ')}])`
      ),
    ],
  },
  'n midpoints of midpoints': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      c('M0 := (a, 0)'),
      c('M1 := (0, 1)'),
      ...range(n).flatMap(k => [
        c(`M${k + 2} := (M${k} + M${k + 1}) / 2`),
        c(`segment(M${k}, M${k + 2})`),
      ]),
    ],
  },
  'a tuple of n components': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      c(
        `p := (${range(n)
          .map(k => `sin(${k} * a)`)
          .join(', ')})`
      ),
      c('q := p / 2 + p * a'),
      c(`(q[0], q[${n - 1}])`),
    ],
  },
  'picks nested n deep': {
    from: 25,
    to: 200,
    make: n => [
      slider,
      c('L := [ 2, 0, 1, 2 ]'),
      c(`(a, ${'L['.repeat(n)}floor(3 * a)${']'.repeat(n)})`),
    ],
  },
  'a chain of picks': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      c('L := [ 2, 0, 1, 2 ]'),
      ...names(n, 'floor(3 * a)', b => `L[${b}]`),
      c(`(a, a${n})`),
    ],
  },
  'a conditional of n pairs': {
    from: 25,
    to: 400,
    make: n => [
      c(
        `y = if(${range(n)
          .map(k => `x > ${n - k}, ${k} * x`)
          .join(', ')}, 0)`
      ),
    ],
  },
  'n texts with a number in each': {
    from: 25,
    to: 400,
    make: n => [slider, ...range(n).map(k => c(`text('v = \${round(${k + 1} * a)}', (${k}, a))`))],
  },
  'a set of n by n pairs with a condition': {
    from: 10,
    to: 160,
    make: n => [slider, c(`{ (u + a, v) : u in 1..${n}, v in 1..${n}, u < v }`)],
  },
  'iterate nested n deep': {
    from: 5,
    to: 40,
    make: n => [
      c('s(u) := u - (u^2 - 2) / (2 * u)'),
      c(`y = ${'iterate(s, '.repeat(n)}x${', 3)'.repeat(n)}`),
    ],
  },
  'a flow of n dimensions': {
    from: 4,
    to: 64,
    make: n => [
      c(
        `G(${range(n)
          .map(k => `w${k}`)
          .join(', ')}) := (${range(n)
          .map(k => `w${(k + 1) % n} - w${k} / 2`)
          .join(', ')})`
      ),
      c(
        `S := flow(G, (${range(n)
          .map(k => (k === 0 ? '1' : '0'))
          .join(', ')}), 2)`
      ),
      c('(S[0], S[1])'),
    ],
  },

  // n mistakes.
  'n names that are not defined': {
    from: 50,
    to: 800,
    errors: true,
    make: n => [
      ...range(n).map(k => c(`b${k} := ${k + 1}`)),
      ...range(n).map(k => c(`y = q${k} * x`)),
    ],
  },
  'a cycle of n definitions': {
    from: 50,
    to: 800,
    errors: true,
    make: n => [...range(n).map(k => c(`b${k} := b${(k + 1) % n} + 1`)), c('y = b0 * x')],
  },
  'n definitions of one name': {
    from: 50,
    to: 800,
    errors: true,
    make: n => [...range(n).map(k => c(`b := ${k + 1}`)), c('y = b * x')],
  },
  'n cells that do not parse': {
    from: 50,
    to: 800,
    errors: true,
    make: n => range(n).map(k => c(`y = sin(${k + 1} * x) +`)),
  },
  // The third pass (ticket 2745): the parser's own shapes, derivatives, iteration, the
  // simplifier's regrouping, and more mistakes.

  // What the parser alone must get through.
  'a function of a difference, nested n deep': {
    from: 25,
    to: 100,
    make: n => [c(`y = ${'sin(1 - '.repeat(n)}x${')'.repeat(n)}`)],
  },
  'bars nested n deep': {
    from: 25,
    to: 100,
    make: n => [c(`y = ${'|1 - '.repeat(n)}x${'|'.repeat(n)}`)],
  },
  'n minus signs': { from: 50, to: 800, make: n => [c(`y = ${'-'.repeat(n)}x`)] },
  'n nots': { from: 50, to: 400, make: n => [c(`y = ${'!'.repeat(n)}(x > 0)`)] },
  'a power tower n high': {
    from: 25,
    to: 400,
    make: n => [c(`y = ${'1.01^'.repeat(n)}x`)],
  },
  'a comparison chain of n': {
    from: 50,
    to: 800,
    make: n => [c(`y = (x < ${seq(n, k => `${k + 1}`, ' < ')})`)],
  },
  'a number of n digits': {
    from: 1000,
    to: 64000,
    make: n => [c(`y = x * 0.${'1'.repeat(n)}`)],
  },
  'a text of n characters': {
    from: 1000,
    to: 64000,
    make: n => [c(`text('${'a'.repeat(n)}', (0, 0))`)],
  },
  'a text with n placeholders': {
    from: 25,
    to: 400,
    make: n => [slider, c(`text('${seq(n, k => `\${round(${k + 1} * a)}`, ' ')}', (0, 0))`)],
  },
  'n strings joined': {
    from: 25,
    to: 400,
    make: n => [c(`text(${seq(n, k => `"s${k}"`, ' + ')}, (0, 0))`)],
  },
  'lists nested n deep': {
    from: 25,
    to: 400,
    make: n => [slider, c(`L := ${'['.repeat(n)}a${']'.repeat(n)}`), c(`(a, L${'[0]'.repeat(n)})`)],
  },
  'tuples nested n deep': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      c(`p := ${'('.repeat(n)}a${', 1)'.repeat(n)}`),
      c(`(a, p${'[0]'.repeat(n)})`),
    ],
  },
  'a name of n characters': {
    from: 1000,
    to: 64000,
    make: n => [c(`${'q'.repeat(n)} := 2`), c(`y = ${'q'.repeat(n)} * x`)],
  },

  // Derivatives.
  'the derivative of functions that call the one before twice': {
    from: 4,
    to: 22,
    add: 3,
    make: n => [...fns(n, twice), c(`g := diff(f${n})`), c('y = g(x)')],
  },
  'a derivative taken n times, of x exp(x)': {
    from: 6,
    to: 48,
    make: n => [
      c('f0(x) := x * exp(x)'),
      ...range(n).map(k => c(`f${k + 1} := diff(f${k})`)),
      c(`y = f${n}(x)`),
    ],
  },
  'a derivative taken n times, of sin(x^2)': {
    from: 6,
    to: 48,
    make: n => [
      c('f0(x) := sin(x^2)'),
      ...range(n).map(k => c(`f${k + 1} := diff(f${k})`)),
      c(`y = f${n}(x)`),
    ],
  },
  'a derivative taken n times, of a quotient': {
    from: 6,
    to: 48,
    make: n => [
      c('f0(x) := x / (1 + x^2)'),
      ...range(n).map(k => c(`f${k + 1} := diff(f${k})`)),
      c(`y = f${n}(x)`),
    ],
  },

  // Iteration.
  'iterate n steps of a step that reads twice': {
    from: 5,
    to: 320,
    make: n => [c('s(u) := u - (u^2 - 2) / (2 * u)'), c(`y = iterate(s, x, ${n})`)],
  },
  'iterate n steps of a pair': {
    from: 5,
    to: 320,
    make: n => [
      slider,
      c('F((u, v)) := (u / 2 + v / 3 + a, u / 3 - v / 2)'),
      c(`iterate(F, (a, 1), ${n})`),
    ],
  },
  'one function applied n deep, reads its argument twice': {
    from: 4,
    to: 128,
    make: n => [c('s(u) := u / 2 + 1 / u'), c(`y = ${'s('.repeat(n)}x${')'.repeat(n)}`)],
  },
  'one pair function applied n deep': {
    from: 4,
    to: 128,
    make: n => [
      slider,
      c('F(p) := p / 2 + (p[1], -p[0]) / 3'),
      c(`${'F('.repeat(n)}(a, 1)${')'.repeat(n)}`),
    ],
  },
  'one list function applied n deep, reads its argument twice': {
    from: 4,
    to: 64,
    make: n => [
      slider,
      c('L := [ sin(k * a) : k in 1..8 ]'),
      c('F(M) := M / 2 + 1 / (2 + M)'),
      c(`T := ${'F('.repeat(n)}L${')'.repeat(n)}`),
      c('{ (k, T[k]) : k in 0..7 }'),
    ],
  },
  'an orbit of n states': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      c('F((u, v)) := (u / 2 + v / 3 + a, u / 3 - v / 2)'),
      c(`orbit(F, (a, 1), ${n})`),
    ],
  },
  'a fold over n slider values, the step reads twice': {
    from: 25,
    to: 400,
    make: n => [slider, list(n), c('g(s, v) := s / 2 + v / (1 + s^2)'), c(`(a, fold(g, 0, L))`)],
  },
  'a flow under functions that call the one before twice': {
    from: 4,
    to: 22,
    add: 3,
    make: n => [...fns(n, f => `${f}(x) / 2 + sin(${f}(x))`), c(`flow((y, -f${n}(x)), (1, 0), 2)`)],
  },

  // What the simplifier regroups.
  'a sum nested n deep to the left': {
    from: 50,
    to: 400,
    make: n => [c(`y = ${'('.repeat(n)}x${seq(n, k => ` + sin(${k + 1} * x))`, '')}`)],
  },
  'a sum nested n deep to the right': {
    from: 50,
    to: 400,
    make: n => [c(`y = ${seq(n, k => `sin(${k + 1} * x) + (`, '')}x${')'.repeat(n)}`)],
  },
  'a difference nested n deep': {
    from: 50,
    to: 200,
    make: n => [c(`y = ${seq(n, k => `sin(${k + 1} * x) - (`, '')}x${')'.repeat(n)}`)],
  },
  'a quotient nested n deep': {
    from: 50,
    to: 200,
    make: n => [c(`y = ${seq(n, k => `sin(${k + 1} * x) / (`, '')}x${')'.repeat(n)}`)],
  },
  'a product nested n deep': {
    from: 50,
    to: 200,
    make: n => [c(`y = ${seq(n, k => `sin(${k + 1} * x) * (`, '')}x${')'.repeat(n)}`)],
  },
  'a negation n deep with a term at each level': {
    from: 50,
    to: 200,
    make: n => [c(`y = ${seq(n, k => `-(${k + 1} + `, '')}x${')'.repeat(n)}`)],
  },
  'a binomial to the n': { from: 4, to: 256, make: n => [c(`y = (x + 1)^${n} / 2^${n}`)] },
  'n squared binomials': {
    from: 25,
    to: 400,
    make: n => [c(`y = ${seq(n, k => `(x + ${k + 1})^2`, ' + ')}`)],
  },
  'n pairs of sin squared and cos squared': {
    from: 25,
    to: 400,
    make: n => [c(`y = x * (${seq(n, k => `sin(${k + 1} * x)^2 + cos(${k + 1} * x)^2`, ' + ')})`)],
  },
  'n terms that cancel in pairs': {
    from: 25,
    to: 400,
    make: n => [c(`y = x + ${seq(n, k => `sin(${k + 1} * x) - sin(${k + 1} * x)`, ' + ')}`)],
  },
  'n like terms with a slider value in each': {
    from: 25,
    to: 400,
    make: n => [slider, c(`y = ${seq(n, k => `sin(${k + 1} * a) * x`, ' + ')}`)],
  },
  'n powers of one base': {
    from: 25,
    to: 400,
    make: n => [slider, c(`y = ${seq(n, k => `x^sin(${k + 1} * a)`, ' * ')}`)],
  },
  'a product of n exponentials': {
    from: 25,
    to: 400,
    make: n => [c(`y = ${seq(n, k => `exp(sin(${k + 1} * x))`, ' * ')}`)],
  },
  'a sum of n logarithms': {
    from: 25,
    to: 400,
    make: n => [c(`y = ${seq(n, k => `log(x + ${k + 1})`, ' + ')}`)],
  },
  'a sum of n products of two sums': {
    from: 25,
    to: 400,
    make: n => [c(`y = ${seq(n, k => `(x + ${k + 1}) * (sin(x) + ${k + 1})`, ' + ')}`)],
  },
  'a product of n sums of sliders': {
    from: 4,
    to: 64,
    make: n => [slider, c(`y = x * ${seq(n, k => `(a + ${k + 1})`, ' * ')} / 1e${n}`)],
  },
  'constants that read the one before twice': {
    from: 25,
    to: 800,
    make: n => [...names(n, '2', b => `${b} / 2 + 1 / ${b}`), c(`y = a${n} * x`)],
  },
  'x to a power of n': { from: 1000, to: 1024000, make: n => [c(`y = (x / 2)^${n}`)] },
  'z to a power of n, a complex field': {
    from: 1000,
    to: 1024000,
    make: n => [c(`(z / 2)^${n}`)],
  },
  'a power series of n terms, a complex field': {
    from: 25,
    to: 1600,
    make: n => [c(`sum(z^k / k, k in 1..${n})`)],
  },
  'a sum loop of n steps, a field': {
    from: 25,
    to: 1600,
    make: n => [c(`sum(sin(k * x + y) / k, k in 1..${n})`)],
  },

  // Collections, other shapes.
  'n lists joined one at a time': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      c('J0 := [(a, 0)]'),
      ...range(n).map(k => c(`J${k + 1} := join(J${k}, [(${k + 1}, sin(${k + 1} * a))])`)),
      c(`polygon(J${n})`),
    ],
  },
  'a comprehension over n ranges of one value': {
    from: 5,
    to: 80,
    make: n => [
      slider,
      c(`{ (${seq(n, k => `u${k}`, ' + ')}, a) : ${seq(n, k => `u${k} in ${k}..${k}`, ', ')} }`),
    ],
  },
  'a comprehension with n names, each read twice': {
    from: 10,
    to: 80,
    make: n => [
      slider,
      c(
        `{ (k, w${n}) : k in 1..5, w0 := k * a, ${seq(n, k => `w${k + 1} := w${k} / 2 + 1 / (1 + w${k}^2)`, ', ')} }`
      ),
    ],
  },
  'a comprehension with n pairs, each read twice': {
    from: 10,
    to: 80,
    make: n => [
      slider,
      c(
        `{ (u${n}, v${n}) : k in 1..5, (u0, v0) := (k * a, 1), ${seq(n, k => `(u${k + 1}, v${k + 1}) := (u${k} / 2 + v${k} / 3, u${k} / 3 - v${k} / 2)`, ', ')} }`
      ),
    ],
  },
  'a comprehension with n conditions': {
    from: 25,
    to: 400,
    make: n => [slider, c(`{ (k, a) : k in 1..${n}, ${seq(n, k => `k != ${k + 2} + a`, ', ')} }`)],
  },
  'n components read from one call': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      c(`G(u) := (${seq(n, k => `sin(${k + 1} * u)`, ', ')})`),
      c(`(a, ${seq(n, k => `G(a)[${k}]`, ' + ')})`),
    ],
  },
  'a tuple of n names destructured': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      c(`p := (${seq(n, k => `sin(${k + 1} * a)`, ', ')})`),
      c(`(${seq(n, k => `u${k}`, ', ')}) := p`),
      c(`(u0, ${seq(n, k => `u${k}`, ' + ')})`),
    ],
  },
  'a curve for each pair of two lists of n': {
    from: 5,
    to: 80,
    make: n => [
      c(`A := [ k / 10 : k in 1..${n} ]`),
      c(`B := [ k : k in 1..${n} ]`),
      c('y = A * sin(B * x)'),
    ],
  },
  'an implicit curve at n levels': {
    from: 25,
    to: 400,
    make: n => [c(`x * y = { k / 10 : k in 1..${n} }`)],
  },
  'n curves over an interval': {
    from: 50,
    to: 800,
    make: n => range(n).map(k => c(`{ (cos(${k + 1} * t), sin(t)) : 0 <= t <= 2 * pi }`)),
  },
  'a chain of colors': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      c('c0 := hsl(360 * a, 1, 0.5)'),
      ...range(n).map(k => c(`c${k + 1} := interpolateOklab(c${k}, hsl(${k}, 1, 0.5), a)`)),
      c('y = sin(x)', { 'line-color': `c${n}` }),
    ],
  },
  // Each curve builds the tree of the color it names: n² numbers in all, by its size.
  'sixteen curves colored along a chain of n colors': {
    from: 100,
    to: 1600,
    make: n => [
      c('c0 := hsl(0, 1, 0.5)'),
      ...range(n).map(k => c(`c${k + 1} := interpolateOklab(c${k}, hsl(${k + 1}, 1, 0.5), 0.05)`)),
      ...range(16).map(j =>
        c(`y = sin(x + ${j}) + ${j}`, { 'line-color': `c${Math.round(((j + 1) * n) / 16)}` })
      ),
    ],
  },
  'n draggable points of two sliders': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      { value: 'b := 0.5', slider: { min: 0, max: 1 } },
      ...range(n).map(k => c(`(a + ${k}, b * ${k + 1})`, { 'point-drags': ['a', 'b'] })),
    ],
  },
  'a draggable point at the end of a chain': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      { value: 'b := 0.5', slider: { min: 0, max: 1 } },
      c('q0 := (a, b)'),
      ...range(n).map(k => c(`q${k + 1} := q${k} + (cos(${k} * a), sin(${k} * b)) / 10`)),
      c(`q${n}`, { 'point-drags': ['a', 'b'] }),
    ],
  },
  'n reads of the view': {
    from: 50,
    to: 800,
    make: n => [
      c('px := (view(1, 0)[0] - view(0, 0)[0]) / @width'),
      ...range(n).map(k => c(`circle(view(${(k + 0.5) / n}, 0.5), 3 * px)`)),
    ],
  },

  // The last of a chain alone: a slot of its own, where the chain is another kernel's.
  'a field that reads the last of n slider values': {
    from: 25,
    to: 400,
    make: n => [slider, ...names(n, 'a', b => `sin(${b}) + a`), c(`sin(x * a${n}) + y`)],
  },
  'a complex field that reads the last of n slider values': {
    from: 25,
    to: 400,
    make: n => [slider, ...names(n, 'a', b => `sin(${b}) + a`), c(`z^2 * a${n}`)],
  },
  'n components read from a named tuple': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      c(`G(u) := (${seq(n, k => `sin(${k + 1} * u)`, ', ')})`),
      c('p := G(a)'),
      c(`(a, ${seq(n, k => `p[${k}]`, ' + ')})`),
    ],
  },
  'the gradient of a function of n variables': {
    from: 10,
    to: 160,
    make: n => [
      slider,
      c(`f(${seq(n, k => `u${k}`, ', ')}) := ${seq(n, k => `u${k}^2 * ${k + 1}`, ' + ')}`),
      c('g := grad(f)'),
      c(`(a, g(${seq(n, k => `${k} * a`, ', ')})[0])`),
    ],
  },
  'the roots of a binomial to the n': {
    from: 4,
    to: 64,
    make: n => [slider, c(`{ (re(p), im(p)) : p in roots((z - a)^${n} - 1) }`)],
  },
  'a list written out of n points': {
    from: 100,
    to: 1600,
    make: n => [
      slider,
      c(`P := [${seq(n, k => `(${k}, ${k % 7})`, ', ')}]`),
      c('polygon(P + (a, 0))'),
    ],
  },
  'n texts from a list of strings': {
    from: 25,
    to: 400,
    make: n => [
      slider,
      c(`S := [${seq(n, k => `"s${k}"`, ', ')}]`),
      c(`{ text(S[k], (k, a)) : k in 0..${n - 1} }`),
    ],
  },
  'n curves colored by a chain of slider values': {
    from: 50,
    to: 800,
    make: n => [
      slider,
      ...names(n, 'a', b => `sin(${b}) + a`),
      ...range(n).map(k =>
        c(`y = sin(${k + 1} * x)`, { 'line-color': `hsl(360 * a${k + 1}, 1, 0.5)` })
      ),
    ],
  },

  // More mistakes.
  'a chain behind a name that is not defined': {
    from: 50,
    to: 800,
    errors: true,
    make: n => [...names(n, 'nope', b => `${b} + 1`), c(`y = a${n} * x`)],
  },
  'n curves that read one mistake': {
    from: 50,
    to: 800,
    errors: true,
    make: n => [c('b := nope + 1'), ...range(n).map(k => c(`y = b * x + ${k}`))],
  },
  'n calls with too many arguments': {
    from: 50,
    to: 800,
    errors: true,
    make: n => [c('f(u) := u + 1'), ...range(n).map(k => c(`y = f(x, ${k})`))],
  },
  'a ring of n functions': {
    from: 50,
    to: 800,
    errors: true,
    make: n => [...range(n).map(k => c(`f${k}(u) := f${(k + 1) % n}(u) + 1`)), c('y = f0(x)')],
  },
  'n pairs added to triples': {
    from: 50,
    to: 800,
    errors: true,
    make: n => range(n).map(k => c(`(${k}, 1) + (1, 2, 3)`)),
  },
  'an unclosed bracket n deep': {
    from: 50,
    to: 400,
    errors: true,
    make: n => [c(`y = ${'sin('.repeat(n)}x`)],
  },
  'a function that calls itself through n names': {
    from: 50,
    to: 800,
    errors: true,
    make: n => [c(`f(u) := a${n} + u`), ...names(n, 'f(1)', b => `${b} + 1`), c('y = f(x)')],
  },
};

export const inputOf = (cells: Cell[]) => programInputOf({ definition: { cells } as never });

/** The fastest of two compiles, and the first error it reports. */
function time(cells: Cell[]): { ms: number; error?: string } {
  const input = inputOf(cells);
  let ms = Infinity;
  let error: string | undefined;
  for (let i = 0; i < 2 && ms > 0; i++) {
    const t0 = performance.now();
    const r = compileProgram(input, ctx);
    ms = Math.min(ms, performance.now() - t0);
    error = r.diagnostics.find(d => d.severity === 'error')?.message.slice(0, 70);
    if (ms > 1500) break;
  }
  return { ms, error };
}

/** The program's distinct nodes, and their operands in all, after analysis. */
function size(cells: Cell[]): string {
  const { program } = analyzeAndPlan(inputOf(cells), ctx).value;
  const roots: Node<object>[] = [...program.definitions.values()];
  for (const statement of program.cells.values()) roots.push(...statementRoots(statement));
  let nodes = 0;
  let edges = 0;
  walkNodes(roots, n => {
    const under = children(n);
    nodes++;
    edges += under.length;
    return under;
  });
  return ` (${nodes} nodes, ${edges} edges)`;
}

function main() {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const at = args.indexOf(name);
    return at < 0 ? undefined : args.splice(at, name === '--profile' ? 2 : 1);
  };
  const profile = flag('--profile')?.[1];
  const nodes = flag('--nodes') !== undefined;
  // Four times as far as a family is written to go (a family still stops at 1.5 s).
  const far = flag('--far') !== undefined ? 4 : 1;

  if (profile) {
    // One size of one family, a few times over: what a profiler should see.
    const [name, n] = [
      profile.slice(0, profile.lastIndexOf(':')),
      Number(profile.split(':').pop()),
    ];
    const family = FAMILIES[name];
    if (!family || !(n > 0))
      throw new Error(
        `--profile takes 'family:n'; the families: ${Object.keys(FAMILIES).join('; ')}`
      );
    const input = inputOf(family.make(n));
    for (let i = 0; i < 5; i++) compileProgram(input, ctx);
  } else {
    time(FAMILIES['a sum of n terms'].make(50)); // The first compile pays for the JIT.
    console.log('growth  family: n:ms …');
    for (const [name, family] of Object.entries(FAMILIES)) {
      if (args.length > 0 && !args.some(word => name.includes(word))) continue;
      const out: string[] = [];
      let last: number | undefined;
      let growth = NaN;
      let said: string | undefined;
      for (let n = family.from; n <= family.to * far; n = family.add ? n + family.add : n * 2) {
        const cells = family.make(n);
        const r = time(cells);
        out.push(`${n}:${r.ms.toFixed(r.ms < 10 ? 1 : 0)}${nodes ? size(cells) : ''}`);
        if (r.error && !family.errors) said = `n = ${n}: ${r.error}`;
        // Under 2 ms the time is mostly what every compile costs.
        if (last !== undefined && last > 2)
          growth = family.add ? r.ms / last : Math.log2(r.ms / last);
        last = r.ms;
        if (r.ms > 1500 || (r.error && !family.errors)) break;
      }
      const shown = Number.isNaN(growth) ? '   ' : `${family.add ? '×' : '^'}${growth.toFixed(1)}`;
      console.log(`${shown.padStart(6)}  ${name}: ${out.join('  ')}${said ? `   [${said}]` : ''}`);
    }
  }
}

// Another script may read the families (`FAMILIES`, `inputOf`).
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
