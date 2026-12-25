/**
 * What the catalog says about each function and constant beyond what the
 * registry holds (tickets 2124, 1433): the group it is listed under, a
 * one-line description where the documentation's first sentence is too
 * long for a list, and a sample cell that uses it.
 *
 * Plain data keyed by name, in the order a list shows them. The docs test
 * checks that every name has an entry here and that nothing else does.
 */

/** A group of functions, in the order a list shows them. */
export interface FunctionGroup {
  id: string;
  title: string;
  /** The heading the group sits under, for the families of special functions. */
  section?: string;
}

export const SPECIAL_FUNCTIONS = 'Special functions';

export const FUNCTION_GROUPS = [
  { id: 'arithmetic', title: 'Arithmetic and rounding' },
  { id: 'powers', title: 'Powers, roots, exponentials and logarithms' },
  { id: 'trigonometric', title: 'Trigonometric and hyperbolic' },
  { id: 'complex', title: 'Complex parts' },
  { id: 'bessel', title: 'Bessel functions', section: SPECIAL_FUNCTIONS },
  { id: 'airy', title: 'Airy functions', section: SPECIAL_FUNCTIONS },
  { id: 'gamma', title: 'Gamma and beta', section: SPECIAL_FUNCTIONS },
  { id: 'elliptic', title: 'Elliptic functions and integrals', section: SPECIAL_FUNCTIONS },
  { id: 'error', title: 'Error functions and integrals', section: SPECIAL_FUNCTIONS },
  { id: 'zeta', title: 'Zeta and polylogarithm', section: SPECIAL_FUNCTIONS },
  { id: 'polynomials', title: 'Orthogonal polynomials', section: SPECIAL_FUNCTIONS },
  { id: 'polygons', title: 'Polygons' },
  { id: 'lists', title: 'Lists and sets' },
  { id: 'sums', title: 'Sums and products' },
  { id: 'roots', title: 'Roots, zeros and poles' },
  { id: 'conditionals', title: 'Conditionals' },
  { id: 'drawings', title: 'Drawings' },
  { id: 'colors', title: 'Colors and scaling' },
  { id: 'iteration', title: 'Iteration' },
  { id: 'derivatives', title: 'Derivatives' },
  { id: 'trajectories', title: 'Trajectories' },
  { id: 'operators', title: 'Operators' },
  { id: 'constants', title: 'Constants' },
  // A name with no entry here, such as a host's own library's.
  { id: 'other', title: 'Other' },
] as const satisfies readonly FunctionGroup[];

export type FunctionGroupId = (typeof FUNCTION_GROUPS)[number]['id'];

/** A cell of a sample: its value, or its value and display. */
export type SampleCell =
  | string
  | { value: string; display: Record<string, string | number | boolean> };

export interface CatalogPlace {
  group: FunctionGroupId;
  /** A one-line description, when the documentation's first sentence is not one line. */
  summary?: string;
  /**
   * The sample's cells. Without one, a function of one real argument is
   * `y = f(x)` and one of one complex argument is `f(z)`.
   */
  sample?: readonly SampleCell[];
}

const g = (group: FunctionGroupId, more: Omit<CatalogPlace, 'group'> = {}): CatalogPlace => ({
  group,
  ...more,
});
const curve = (value: string): readonly SampleCell[] => [`y = ${value}`];
/** A curve colored by `color`, wide enough to see the color. */
const colored = (color: string, value = 'y = sin(x)'): readonly SampleCell[] => [
  { value, display: { 'line-color': color, 'line-width': 6 } },
];

/** A complex field colored by `color` (ticket 2236). */
const painted = (color: string): readonly SampleCell[] => [
  {
    value: '(z^3 - 1) / (z^2 + 2 * i)',
    display: {
      'complex-field-color': color,
      'complex-field-mag-contour-opacity': 0,
      'complex-field-phase-contour-opacity': 0,
    },
  },
];

/** Every function and constant of the libraries Versiera ships: functions, the language's own functions, operators and constants. */
export const CATALOG_PLACES: Readonly<Record<string, CatalogPlace>> = {
  // Arithmetic and rounding
  abs: g('arithmetic'),
  sign: g('arithmetic'),
  floor: g('arithmetic'),
  ceil: g('arithmetic'),
  round: g('arithmetic'),
  fract: g('arithmetic'),
  clamp: g('arithmetic', { sample: curve('clamp(x, -1, 1)') }),
  min: g('arithmetic', { sample: curve('min(sin(x), cos(x))') }),
  max: g('arithmetic', { sample: curve('max(sin(x), cos(x))') }),
  gcd: g('arithmetic', { sample: curve('gcd(floor(x), 12)') }),
  lcm: g('arithmetic', { sample: curve('lcm(floor(x), 4)') }),
  factorial: g('arithmetic', { sample: ['{ (n, log(factorial(n))) : n in 0..20 }'] }),
  binomial: g('arithmetic', {
    summary: 'The number of ways to choose k of n things, n! / (k! (n − k)!).',
    sample: ['n := 8', '{ (k, binomial(n, k)) : k in 0..n }'],
  }),

  // Powers, roots, exponentials and logarithms
  sqrt: g('powers'),
  cbrt: g('powers'),
  exp: g('powers'),
  log: g('powers'),
  log2: g('powers'),
  log10: g('powers'),
  lambertW: g('powers'),
  lambertWm1: g('powers'),

  // Trigonometric and hyperbolic
  sin: g('trigonometric'),
  cos: g('trigonometric'),
  tan: g('trigonometric'),
  sec: g('trigonometric'),
  csc: g('trigonometric'),
  cot: g('trigonometric'),
  asin: g('trigonometric'),
  acos: g('trigonometric'),
  atan: g('trigonometric'),
  atan2: g('trigonometric', { sample: curve('atan2(1, x)') }),
  asec: g('trigonometric'),
  acsc: g('trigonometric'),
  acot: g('trigonometric'),
  sinh: g('trigonometric'),
  cosh: g('trigonometric'),
  tanh: g('trigonometric'),
  sech: g('trigonometric'),
  csch: g('trigonometric'),
  coth: g('trigonometric'),
  asinh: g('trigonometric'),
  acosh: g('trigonometric'),
  atanh: g('trigonometric'),
  asech: g('trigonometric'),
  acsch: g('trigonometric'),
  acoth: g('trigonometric'),
  sinc: g('trigonometric'),

  // Complex parts
  re: g('complex'),
  im: g('complex'),
  arg: g('complex'),
  conj: g('complex'),

  // Bessel functions
  besselj: g('bessel', { sample: curve('besselj(2, x)') }),
  besselj0: g('bessel'),
  besselj1: g('bessel'),
  bessely: g('bessel', { sample: curve('bessely(1, x)') }),
  bessely0: g('bessel'),
  bessely1: g('bessel'),
  besseli: g('bessel', { sample: curve('besseli(1, x)') }),
  besselk: g('bessel', { sample: curve('besselk(1, x)') }),
  besseljzero: g('bessel', {
    summary: 'The k-th positive zero of the Bessel function J_n.',
    sample: curve('besselj(0, besseljzero(0, 2) * x)'),
  }),
  besseljprimezero: g('bessel', {
    summary: 'The k-th zero of J_n′, the derivative of the Bessel function J_n.',
    sample: curve('besselj(1, besseljprimezero(1, 2) * x)'),
  }),
  besselyzero: g('bessel', {
    summary: 'The k-th positive zero of the Bessel function Y_n.',
    sample: curve('bessely(0, besselyzero(0, 2) * x)'),
  }),
  besselyprimezero: g('bessel', {
    summary: 'The k-th positive zero of Y_n′, the derivative of the Bessel function Y_n.',
    sample: curve('bessely(1, besselyprimezero(1, 2) * x)'),
  }),
  hankel1: g('bessel', {
    summary: 'The Hankel function H_n⁽¹⁾ = J_n + i Y_n of integer order n.',
    sample: curve('re(hankel1(0, x))'),
  }),
  hankel2: g('bessel', {
    summary: 'The Hankel function H_n⁽²⁾ = J_n − i Y_n of integer order n.',
    sample: curve('im(hankel2(0, x))'),
  }),
  sphericalbesselj: g('bessel', {
    summary: 'The spherical Bessel function j_n(x) of integer order n ≥ 0.',
    sample: curve('sphericalbesselj(1, x)'),
  }),
  sphericalbessely: g('bessel', {
    summary: 'The spherical Bessel function y_n(x) of the second kind, of order n ≥ 0.',
    sample: curve('sphericalbessely(1, x)'),
  }),
  sphericalbesseli: g('bessel', {
    summary: 'The modified spherical Bessel function i_n(x) of integer order n ≥ 0.',
    sample: curve('sphericalbesseli(1, x)'),
  }),
  sphericalbesselk: g('bessel', {
    summary: 'The modified spherical Bessel function k_n(x) of integer order n ≥ 0.',
    sample: curve('sphericalbesselk(1, x)'),
  }),
  sphericalhankel1: g('bessel', {
    summary: 'The spherical Hankel function h_n⁽¹⁾ = j_n + i y_n of order n ≥ 0.',
    sample: curve('re(sphericalhankel1(0, x))'),
  }),
  sphericalhankel2: g('bessel', {
    summary: 'The spherical Hankel function h_n⁽²⁾ = j_n − i y_n of order n ≥ 0.',
    sample: curve('im(sphericalhankel2(0, x))'),
  }),

  // Airy functions
  airyai: g('airy'),
  airyaiprime: g('airy'),
  airyaizero: g('airy', {
    summary: 'The n-th zero of Ai, a negative number.',
    sample: curve('airyai(x + airyaizero(3))'),
  }),
  airyaiprimezero: g('airy', {
    summary: 'The n-th zero of Ai′, the derivative of Ai: a negative number.',
    sample: curve('airyai(x + airyaiprimezero(3))'),
  }),
  airybizero: g('airy', {
    summary: 'The n-th real zero of Bi, a negative number.',
    sample: curve('airybi(x + airybizero(3))'),
  }),
  airybiprimezero: g('airy', {
    summary: 'The n-th real zero of Bi′, the derivative of Bi: a negative number.',
    sample: curve('airybi(x + airybiprimezero(3))'),
  }),
  airybi: g('airy', { summary: 'Bi(x), the solution of y″ = x y that grows as x → +∞.' }),
  airybiprime: g('airy'),

  // Gamma and beta
  gamma: g('gamma'),
  beta: g('gamma', { sample: curve('beta(x, 2)') }),
  digamma: g('gamma'),
  trigamma: g('gamma'),

  // Elliptic functions and integrals
  ellipk: g('elliptic'),
  ellipe: g('elliptic'),
  am: g('elliptic', { sample: curve('am(x, 0.8)') }),
  sn: g('elliptic', { sample: curve('sn(x, 0.8)') }),
  cn: g('elliptic', { sample: curve('cn(x, 0.8)') }),
  dn: g('elliptic', { sample: curve('dn(x, 0.8)') }),

  // Error functions and integrals
  erf: g('error'),
  erfc: g('error'),
  erfi: g('error', { summary: 'The imaginary error function, erfi(x) = −i erf(ix).' }),
  dawson: g('error', { summary: 'Dawson’s integral F(x) = exp(−x²) ∫₀ˣ exp(t²) dt.' }),
  faddeeva: g('error', { summary: 'The Faddeeva function w(z) = exp(−z²) erfc(−iz).' }),
  fresnelc: g('error'),
  fresnels: g('error'),
  si: g('error'),
  ci: g('error'),

  // Zeta and polylogarithm
  riemannZeta: g('zeta'),
  dirichletEta: g('zeta'),
  spence: g('zeta'),

  // Orthogonal polynomials
  legendrep: g('polynomials', {
    summary: 'The Legendre polynomial P_l(x) of integer degree l ≥ 0.',
    sample: curve('legendrep(3, x)'),
  }),

  // Polygons
  inpolygon: g('polygons', {
    summary: 'Whether z lies inside the polygon with vertices v1, v2, …, vn.',
    sample: ['if(inpolygon(z, -2, 2, 2i), abs(z))'],
  }),
  polydist: g('polygons', {
    summary: 'The signed distance from z to the polygon with vertices v1, v2, …, vn.',
    sample: ['polydist(z, -2, 2, 2i)'],
  }),

  // Lists and sets
  length: g('lists', { sample: ['L := [1, 2, 4]', '(length(L), 1)'] }),
  first: g('lists', { sample: ['L := [(0, 0), (1, 2), (3, 1)]', 'first(L)'] }),
  last: g('lists', { sample: ['L := [(0, 0), (1, 2), (3, 1)]', 'last(L)'] }),
  join: g('lists', { sample: ['polygon(join([(0, 0), (2, 0)], [(2, 2), (0, 2)]))'] }),
  set: g('lists', { sample: ['set([(0, 0), (1, 1), (0, 0)])'] }),
  argmin: g('lists', {
    summary: 'The index of the least member of a list of numbers.',
    sample: [
      'L := [ (k / 4 - 2)^2 + 1 : k in 0..16 ]',
      '{ (k / 4, L[k]) : k in 0..16 }',
      '(argmin(L) / 4, 0)',
    ],
  }),
  argmax: g('lists', {
    summary: 'The index of the greatest member of a list of numbers.',
    sample: [
      'L := [ sin(k / 3) : k in 0..18 ]',
      '{ (k / 3, L[k]) : k in 0..18 }',
      '(argmax(L) / 3, 0)',
    ],
  }),
  fft: g('lists', {
    summary: 'The discrete Fourier coefficients of a list of numbers.',
    sample: [
      'L := [ sin(2 * pi * 3 * j / 32) : j in 0..31 ]',
      'F := fft(L)',
      '{ (k, abs(F[k])) : k in 0..31 }',
    ],
  }),
  ifft: g('lists', {
    summary: 'The inverse discrete Fourier transform of a list of numbers.',
    sample: ['L := [1, 3, 2, 5]', 'M := ifft(fft(L))', '{ (k, re(M[k])) : k in 0..3 }'],
  }),

  // Sums and products
  sum: g('sums', {
    summary: 'The sum of body as k runs over a range, a list or a set.',
    sample: curve('sum(sin(k * x) / k, k in 1..10)'),
  }),
  prod: g('sums', {
    summary: 'The product of body as k runs over a range, a list or a set.',
    sample: curve('prod(x - k, k in 0..3)'),
  }),

  // Roots, zeros and poles
  roots: g('roots', {
    summary: 'The set of the complex roots of a polynomial, each as often as its multiplicity.',
    sample: ['roots(z^5 - z + 0.3)'],
  }),
  zeros: g('roots', {
    summary: 'The complex zeros of a function near sample points, by AAA.',
    sample: ['zeros(sin(z), [3.5*exp(2*pi*i*k/100) : k in 0..99])'],
  }),
  poles: g('roots', {
    summary: 'The complex poles of a function near sample points, by AAA.',
    sample: ['{ p : p in poles(tan(z), [3*exp(2*pi*i*k/100) : k in 0..99]), abs(p) < 3 }'],
  }),

  // Conditionals
  if: g('conditionals', { sample: curve('if(x < 0, -x, x^2)') }),

  // Drawings
  text: g('drawings', { sample: ["text('hello', (1, 1))"] }),
  circle: g('drawings', { sample: ['circle((0, 0), 2)'] }),
  polygon: g('drawings', { sample: ['polygon((0, 0), (2, 0), (1, 2))'] }),
  line: g('drawings', { sample: ['line((0, 0), (1, 1), (2, 0))'] }),
  segment: g('drawings', { sample: ['segment((0, 0), (2, 1))'] }),
  tex: g('drawings', { sample: ["tex('e^{i\\pi} + 1 = 0', (0, 1))"] }),
  format: g('drawings', {
    summary: 'The number v as text, written as a d3-format specifier says.',
    sample: ["text(format(pi, '.2f'), (0, 0))"],
  }),
  view: g('drawings', {
    summary: 'The point a fraction u across and v up the view, fixed on the screen.',
    sample: ['y = sin(x)', "tex('y = \\sin x', view(0.2, 0.9))"],
  }),

  // Colors and scaling. colormap's page entry lists every map, from `COLOR_MAPS`.
  color: g('colors', { sample: colored("color('tomato')") }),
  rgb: g('colors', {
    summary: 'The color with sRGB channels r, g and b from 0 to 1, and alpha a.',
    sample: colored('rgb(0.9, 0.3, 0.1)'),
  }),
  hsl: g('colors', {
    summary: 'The color with hue h in degrees, saturation s and lightness l, and alpha a.',
    sample: colored('hsl(200, 0.8, 0.45)'),
  }),
  oklch: g('colors', {
    summary: 'The color with OKLCH lightness L, chroma C and hue h, and alpha a.',
    sample: colored('oklch(0.6, 0.15, 150)'),
  }),
  colormap: g('colors', {
    summary: "The color a named map, or the theme's, gives t from 0 to 1.",
    sample: colored('colormap(normalize(x))'),
  }),
  themeColor: g('colors', {
    summary: "Color n of the theme's line colors, from 0, wrapping round.",
    sample: [
      {
        value: '{ (k, sin(k)) : k in 0..7 }',
        display: { 'point-color': 'themeColor(@index)', 'point-size': 12 },
      },
    ],
  }),
  interpolateOklab: g('colors', {
    summary: 'The color t of the way from a to b, mixed in Oklab.',
    sample: colored("interpolateOklab('navy', 'gold', normalize(x))"),
  }),
  interpolateSRGB: g('colors', {
    summary: 'The color t of the way from a to b, mixed channel by channel in sRGB.',
    sample: colored("interpolateSRGB('navy', 'gold', normalize(x))"),
  }),
  interpolateLinear: g('colors', {
    summary: 'The color t of the way from a to b, mixed in linear-light sRGB.',
    sample: colored("interpolateLinear('navy', 'gold', normalize(x))"),
  }),
  gradient: g('colors', {
    summary: 'The color t of the way along evenly spaced colors c0, c1, …, mixed in space.',
    sample: colored("gradient('oklab', normalize(x), 'navy', 'white', 'tomato')"),
  }),
  withAlpha: g('colors', { sample: colored("withAlpha('teal', 0.3)") }),
  lighten: g('colors', { sample: colored("lighten('steelblue', 0.2)") }),
  darken: g('colors', { sample: colored("darken('steelblue', 0.2)") }),
  fallback: g('colors', {
    summary: 'The color c where it is defined, and d where it is not.',
    sample: colored("fallback(colormap(normalize(sqrt(x)), 'plasma'), 'gray')", 'y = x'),
  }),
  phaseDodge: g('colors', {
    summary: "Arb's painted coloring of the complex number w, the plain blend.",
    sample: painted('phaseDodge(@value)'),
  }),
  phaseChrome: g('colors', {
    summary: "Arb's painted coloring of the complex number w, shiny, like chrome.",
    sample: painted('phaseChrome(@value)'),
  }),
  phasePaint: g('colors', {
    summary: "Arb's painted coloring of the complex number w, warm, like paint.",
    sample: painted('phasePaint(@value)'),
  }),
  phaseIce: g('colors', {
    summary: "Arb's painted coloring of the complex number w, cold, like ice.",
    sample: painted('phaseIce(@value)'),
  }),
  phaseTomato: g('colors', {
    summary: "Arb's painted coloring of the complex number w, reds and greens.",
    sample: painted('phaseTomato(@value)'),
  }),
  normalize: g('colors', { sample: colored("colormap(normalize(x), 'viridis')") }),
  centered: g('colors', { sample: colored("colormap(centered(sin(x)), 'coolwarm')") }),

  // Iteration
  iterate: g('iteration', {
    summary: 'The function f applied n times to x, or until a condition holds.',
    sample: curve('iterate(cos, x, 5)'),
  }),
  orbit: g('iteration', {
    summary: 'The list of x and of f applied to it once, twice, up to n times.',
    sample: ['f(p) := (0.9 * p[0] - 0.4 * p[1], 0.4 * p[0] + 0.9 * p[1])', 'orbit(f, (3, 0), 30)'],
  }),
  fold: g('iteration', {
    summary: 'The step f run along a list from x, one member at a time.',
    sample: ['g(a, c) := a * x + c', 'y = fold(g, 0, [1, -2, 0, 1])'],
  }),

  // Derivatives
  diff: g('derivatives', {
    summary: 'The derivative of f, itself a function.',
    sample: ['f(t) := sin(t^2)', 'g := diff(f)', 'y = g(x)'],
  }),
  grad: g('derivatives', {
    summary: 'The partial derivatives of f, as a function that returns a tuple.',
    sample: [
      'V(p, q) := sin(p) * cos(q)',
      '{ flow(grad(V), (m, n), t) : m in -3..3, n in -3..3, 0 <= t <= 2 }',
    ],
  }),

  // Trajectories
  flow: g('trajectories', {
    summary: 'The state at time t of the system that moves at rate F from p.',
    sample: ['{ flow((y, -sin(x)), (2, 0), t) : 0 <= t <= 10 }'],
  }),

  // Operators
  add: g('operators', { sample: curve('x + 1') }),
  subtract: g('operators', { sample: curve('x - 1') }),
  neg: g('operators', { sample: curve('-x') }),
  multiply: g('operators', { sample: curve('2 * x') }),
  divide: g('operators', { sample: curve('x / 2') }),
  inv: g('operators', { sample: curve('1 / x') }),
  mod: g('operators', { sample: curve('x % 2') }),
  pow: g('operators', { sample: curve('x ** 3') }),

  // Constants
  pi: g('constants', { sample: curve('sin(pi * x)') }),
  e: g('constants', { sample: curve('e ** x') }),
  phi: g('constants', { sample: curve('phi * x') }),
  eulerGamma: g('constants', { sample: curve('digamma(x) + eulerGamma') }),
};
