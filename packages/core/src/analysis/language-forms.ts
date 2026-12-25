/**
 * The language's own functions, which no library registers because they
 * act on structure, bind a name, or return a drawing or a color:
 * `sum`, `circle`, `if`, … (ticket 1433). `elaborate` gives each its
 * meaning; this says how each is written and what it does, for the
 * catalog (`catalog.ts`) and the function reference that reads it.
 *
 * `catalog.test.ts` parses each `usage` to a call of its function, and
 * checks that the tables name every function `elaborate` handles.
 */
import { COLOR_MAPS } from '../color/main.js';

export interface LanguageForm {
  name: string;
  /** A few words: "Text label". */
  fullName: string;
  /** How it is written, with its arguments named; `…` for a repeated last one. */
  usage: string;
  documentation: string;
  /** Whether it runs on the GPU, where that is one answer. */
  gpu?: boolean;
  /** Its calls, where it has more ways to be written than `usage`. */
  calls?: readonly string[];
  /** Calls worth showing, each with its value and, for a fitted call, its range. */
  rows?: readonly (readonly [call: string, value: string, range?: string])[];
  /** For `colormap`: every map it can name, by kind. */
  maps?: readonly { name: string; kind: string }[];
}

/**
 * `sum` and `prod` (D53 §6, ticket 1010): functions of the
 * language, not registered operations, since their last argument binds a
 * name.
 */
export const REDUCTION_FORMS: readonly LanguageForm[] = [
  {
    name: 'sum',
    fullName: 'Sum',
    usage: 'sum(body, k in a..b)',
    documentation:
      'The sum of body as k takes the members of the range a..b, a, a + 1, … up to b; 0 when the range is empty. ' +
      'A step reads as in every range: `sum(k, k in 0..10..2)` is 30. ' +
      'a, b and the step are real numbers, and may follow a slider or the point. At most 65536 terms where the sum reads x, y or a curve’s parameter, ' +
      'and 1048576 where it does not. The body may be complex. ' +
      'k may run over any list or set, `sum(v^2, v in L)`, and `sum(C)` adds the members of C; ' +
      'points add componentwise.',
  },
  {
    name: 'prod',
    fullName: 'Product',
    usage: 'prod(body, k in a..b)',
    documentation:
      'The product of body as k takes the members of the range a..b (or a..b..h); 1 when the range is empty. ' +
      'The same rules as sum; `prod(C)` multiplies the numbers of C.',
  },
];

/**
 * Functions on lists and sets (D53 §5, ticket 1342): language functions
 * the elaborator handles, since they act on structure the registry does
 * not see. `sum`, `prod`, `min` and `max` also take one list or set.
 */
export const COLLECTION_FORMS: readonly LanguageForm[] = [
  {
    name: 'length',
    fullName: 'Number of members',
    usage: 'length(C)',
    documentation:
      'How many members the list or set C has, repeats included; a tuple has as many as its components.',
  },
  {
    name: 'first',
    fullName: 'First member',
    usage: 'first(L)',
    documentation: 'The first member of the list L, L[0]. A set has no first member.',
  },
  {
    name: 'last',
    fullName: 'Last member',
    usage: 'last(L)',
    documentation: 'The last member of the list L. A set has no last member.',
  },
  {
    name: 'join',
    fullName: 'Join lists',
    usage: 'join(L, M)',
    documentation: 'The members of L, then those of M, in order. Both are lists.',
  },
  {
    name: 'set',
    fullName: 'Set of a list',
    usage: 'set(L)',
    documentation: 'The members of L as a set: the order is forgotten, and every member is kept.',
  },
  {
    name: 'argmin',
    fullName: 'Index of the least member',
    usage: 'argmin(L)',
    documentation:
      'The index of the least member of the list L, counting from 0, so L[argmin(L)] is the least; ' +
      'the first such index where the least repeats. A member that is not a real number (NaN, or a ' +
      'complex value) is passed over, and a list with no real members, or no members, has no index.',
  },
  {
    name: 'argmax',
    fullName: 'Index of the greatest member',
    usage: 'argmax(L)',
    documentation:
      'The index of the greatest member of the list L, counting from 0; the first where ' +
      'it repeats. The same rules as `argmin`.',
  },
  {
    name: 'fft',
    fullName: 'Discrete Fourier transform',
    usage: 'fft(L)',
    documentation:
      'The list of the discrete Fourier coefficients of the list L of n real or complex numbers: ' +
      'member k is Σⱼ L[j] e^(−2πi jk/n), unscaled, as in numpy; `ifft` inverts it. ' +
      'Any length, in O(n log n), never padded. Computed once each time the list changes, so its members ' +
      'cannot depend on the point of the plane or a curve’s parameter.',
  },
  {
    name: 'ifft',
    fullName: 'Inverse discrete Fourier transform',
    usage: 'ifft(L)',
    documentation:
      'The list of the inverse discrete Fourier transform of the list L of n real or complex numbers: ' +
      'member k is (1/n) Σⱼ L[j] e^(2πi jk/n), so `ifft(fft(L))` is L. The same rules as `fft`.',
  },
  {
    name: 'roots',
    fullName: 'Roots of a polynomial',
    usage: 'roots(p)',
    documentation:
      'The set of the complex roots of the polynomial p, written in its one free variable: ' +
      '`roots(x^2 + 2*x + 1)` is {−1, −1} and `roots(z^3 - 1)` the three cube roots of 1. ' +
      'No variable is named, so p reads exactly one of the view’s free variables. ' +
      'A root of multiplicity m is a member m times, so the set has as many members as the degree of p as written; ' +
      'a root lost where a leading coefficient is 0 (a slider at 0) is NaN. ' +
      'p may be expanded or factored, and may use sums and products over constant ranges, such as ' +
      '`sum(C[k] * z^k, k in 0..n)`; its coefficients may be real or complex and read sliders and draggable points. ' +
      'Solved by the Durand–Kerner iteration, on the CPU, once each time the coefficients change, ' +
      'or once per member of a stepped binding they read; at most degree 256. ' +
      'Along an interval, `{ r : 0 <= t <= 1, r in roots(z^2 + t) }` draws one curve per root. ' +
      'A power of the variable must be a whole number, the same for the whole plot.',
  },
  {
    name: 'zeros',
    fullName: 'Zeros of a function',
    usage: 'zeros(f, Z)',
    documentation:
      'The set of the complex zeros of f, written in its one free variable, near the points of Z, a list or set of complex numbers: ' +
      '`zeros(sin(z), [3.5*exp(2*pi*i*k/100) : k in 0..99])` is {−π, 0, π}. ' +
      'f is sampled at each point of Z and fitted by a rational function, to 13 digits with at most 100 support points, ' +
      'by the AAA algorithm (Nakatsukasa, Sète and Trefethen, 2018); its zeros are the members, and spurious pole–zero pairs are removed. ' +
      'They are accurate inside the region Z surrounds or covers; outside it a member only approximates a zero far away, or is spurious, ' +
      'so keep the ones you want with a condition, `{ q : q in zeros(f(z), Z), abs(q) < 3 }`. ' +
      'How many there are is known only when it runs: at most one fewer than the points of Z, and at most 99. ' +
      'A sample where f is not finite is left out. Z and f may read sliders and draggable points, ' +
      'not the point of the plane or a curve’s parameter; computed on the CPU once each time they change. ' +
      '`zeros(S)` takes the samples themselves instead, a list or set S of pairs (z, f(z)), such as `[(w, sin(w)) : w in Z]`, ' +
      'so it fits samples that come from anywhere, not only a formula. In the extended math library.',
  },
  {
    name: 'poles',
    fullName: 'Poles of a function',
    usage: 'poles(f, Z)',
    documentation:
      'The set of the complex poles of f near the points of Z, found as `zeros` finds zeros: ' +
      '`poles(tan(z), [3*exp(2*pi*i*k/100) : k in 0..99])` has −π/2 and π/2, and poles past the circle that approximate tan’s farther ones. ' +
      'A pole of order m is a member m times. The same rules as `zeros`.',
  },
];

/**
 * Functions that return a drawing (D52 §7, ticket 1343). A drawing is a
 * value: it can be named, passed, returned and collected, and a cell whose
 * value is a drawing, or a list or set of them, draws it.
 */
export const DRAWING_FORMS: readonly LanguageForm[] = [
  {
    name: 'text',
    fullName: 'Text label',
    usage: 'text(s, p)',
    documentation: "The string s written at the point p. A string can splice numbers: 'k = ${k}'.",
  },
  {
    name: 'circle',
    fullName: 'Circle',
    usage: 'circle(c, r)',
    documentation: 'The circle with center c and radius r.',
  },
  {
    name: 'polygon',
    fullName: 'Polygon',
    usage: 'polygon(p, q, …)',
    documentation:
      'The closed shape with corners p, q, … in order; at least three. A list of points gives the same shape, and several lists, polygon(L, M), are the rings of one shape: a ring inside another is a hole.',
  },
  {
    name: 'line',
    fullName: 'Line',
    usage: 'line(p, q, …)',
    documentation:
      'The points p, q, … joined in order; at least two. A list of points gives the same line, and several lists, line(L, M), a line each. An arrow is a line with a head at its end: "line-head": "end".',
  },
  {
    name: 'segment',
    fullName: 'Segment',
    usage: 'segment(p, q)',
    documentation:
      'The straight line from the point p to the point q. With lists, one from each point of the first to the matching point of the second.',
  },
  {
    name: 'tex',
    fullName: 'TeX formula',
    usage: 'tex(s, p)',
    documentation: 'The TeX source s typeset at the point p.',
  },
];

const MAP_KINDS = [
  ['sequential', 'for a value that runs from low to high'],
  ['diverging', 'for a value with a middle, at t = 0.5'],
  ['cyclic', 'for an angle: the two ends are the same color, so fract(t) repeats with no seam'],
] as const;

/**
 * Functions that return a color (D40, ticket 1311). A color is a value:
 * it can be named, passed, returned and collected. colormap lists the maps of
 * `COLOR_MAPS`, so that a map added there is listed with no other edit.
 */
export const COLOR_FORMS: readonly LanguageForm[] = [
  {
    name: 'color',
    fullName: 'CSS color',
    usage: 'color(s)',
    documentation:
      "The color the string s names, in any CSS syntax: color('tomato'), color('#f80'), " +
      "color('hsl(30 80% 50%)'). The string is fixed; for a color that moves, use a channel function. " +
      "Where a color is required, the string alone is that color: interpolateOklab('black', 'white', t) is interpolateOklab(color('black'), color('white'), t). " +
      "A real number there is a gray, as colormap(t, 'gray') reads it: 0 is black, 1 white, 0.5 #808080.",
  },
  {
    name: 'rgb',
    fullName: 'Color from red, green and blue',
    usage: 'rgb(r, g, b, a)',
    documentation:
      'The color with sRGB channels r, g and b from 0 to 1, and alpha a (1 when left out: rgb(r, g, b)).',
  },
  {
    name: 'hsl',
    fullName: 'Color from hue, saturation and lightness',
    usage: 'hsl(h, s, l, a)',
    documentation:
      "The color with hue h in degrees, saturation s and lightness l from 0 to 1, and alpha a (1 when left out). It reads them as CSS's hsl() does: a saturation below 0 is 0, and any other value goes through the formula, so hsl(10, 1.5, 0.5) is color('hsl(10 150% 50%)').",
  },
  {
    name: 'oklch',
    fullName: 'Color from OKLCH',
    usage: 'oklch(L, C, h, a)',
    documentation:
      'The color with perceptual lightness L from 0 to 1, chroma C (about 0 to 0.4) and hue h in degrees, ' +
      'and alpha a (1 when left out).',
  },
  {
    name: 'themeColor',
    fullName: "Theme's color",
    usage: 'themeColor(n)',
    documentation:
      "Color n of the theme's line-colors, counted from 0 and wrapping round: themeColor(@index) gives each element " +
      "of a list its own color, and themeColor(@cell) is the color the theme gives this cell's place. " +
      'It follows the theme and the color scheme.',
  },
  {
    name: 'colormap',
    fullName: 'Color map',
    usage: 'colormap(t, name)',
    documentation:
      'The color the map named name gives t, from 0 to 1; outside it, the end color is held. The name is a string, ' +
      "colormap(t, 'magma'), which may follow a slider, colormap(t, names[k]), or one of the theme's three maps, " +
      '@sequential, @diverging and @cyclic, which follow the theme. Left out, it is @sequential: colormap(normalize(@value)) colors a field by the theme. ' +
      MAP_KINDS.map(([kind, use]) => `A ${kind} map is ${use}.`).join(' '),
    maps: MAP_KINDS.flatMap(([kind]) => COLOR_MAPS.filter(m => m.kind === kind)),
  },
  ...(
    [
      ['phaseDodge', 'Painted phase coloring', 'the plain blend, with no color balance'],
      ['phaseChrome', 'Chrome phase coloring', 'balanced to a shiny, chrome-like look'],
      ['phasePaint', 'Paint phase coloring', 'balanced to warm, painted colors'],
      ['phaseIce', 'Ice phase coloring', 'balanced to cold colors'],
      ['phaseTomato', 'Tomato phase coloring', 'balanced to reds and greens'],
    ] as const
  ).map(([name, fullName, look]) => ({
    name,
    fullName,
    usage: `${name}(w, l)`,
    documentation:
      `Arb's painted coloring of the complex number w, ${look}. ` +
      "Fredrik Johansson's domain coloring: " +
      'a hue by the phase of w, dodged and blended with the ember map, at lightness l from 0 to 1, ' +
      `or 1 - 1 / (1 + abs(w)^0.2) when l is left out: ${name}(@value) colors a complex field.`,
  })),
  {
    name: 'interpolateOklab',
    fullName: 'Mix in Oklab',
    usage: 'interpolateOklab(a, b, t)',
    documentation:
      'The color t of the way from a to b, mixed in Oklab, where equal steps look equal: a at t = 0, b at t = 1. ' +
      "A color may be written as its CSS string: interpolateOklab('black', 'white', t).",
  },
  {
    name: 'interpolateSRGB',
    fullName: 'Mix in sRGB',
    usage: 'interpolateSRGB(a, b, t)',
    documentation:
      'The color t of the way from a to b, mixed channel by channel in sRGB, as CSS mixes by default.',
  },
  {
    name: 'interpolateLinear',
    fullName: 'Mix in linear light',
    usage: 'interpolateLinear(a, b, t)',
    documentation: 'The color t of the way from a to b, mixed in linear-light sRGB, as light adds.',
  },
  {
    name: 'gradient',
    fullName: 'Gradient through colors',
    usage: 'gradient(space, t, c0, c1, …)',
    documentation:
      "The color t of the way along two or more evenly spaced colors, c0 at t = 0 and the last at t = 1, each step mixed in space: 'oklab', 'srgb' or 'linear', as interpolateOklab, interpolateSRGB and interpolateLinear mix. t is held to 0..1, as a map's is; write normalize(v) to fit a value to it. With two colors it is the matching interpolate function.",
  },
  {
    name: 'withAlpha',
    fullName: 'Color with an alpha',
    usage: 'withAlpha(c, a)',
    documentation: 'The color c with its alpha replaced by a, from 0 (clear) to 1 (opaque).',
  },
  {
    name: 'lighten',
    fullName: 'Lighter color',
    usage: 'lighten(c, k)',
    documentation:
      'The color c with its Oklab lightness raised by k: lighten(c, 0.1) is a little lighter.',
  },
  {
    name: 'darken',
    fullName: 'Darker color',
    usage: 'darken(c, k)',
    documentation:
      'The color c with its Oklab lightness lowered by k: darken(c, 0.1) is a little darker.',
  },
  {
    name: 'fallback',
    fullName: 'Color with a fallback',
    usage: 'fallback(c, d)',
    documentation:
      'The color c where it is defined, and d where it is not, such as where a map reads sqrt(x) at x < 0.',
  },
];

/**
 * `normalize` and `centered` (D40 C11, ticket 1982): language functions
 * that return a number, scaled over a range the drawing fits.
 */
export const FIT_FORMS: readonly LanguageForm[] = [
  {
    name: 'normalize',
    fullName: 'Scale to 0 to 1 over a range',
    usage: 'normalize(v)',
    documentation:
      'v scaled so that its range runs from 0 to 1, for a map. The range is written, or measured over the samples the drawing shows: normalize(v) is normalize(v, @min(v), @max(v)). Not clamped.',
    rows: [
      [
        'normalize(v)',
        'normalize(v, @min(v), @max(v))',
        'the least and greatest v over the samples the drawing shows',
      ],
      [
        'normalize(v, lo, hi)',
        '(v − lo) / (hi − lo)',
        'as written; @min(v) or @max(v) measures one end',
      ],
    ],
  },
  {
    name: 'centered',
    fullName: 'Scale symmetrically about a center',
    usage: 'centered(v)',
    documentation:
      'v scaled for a diverging map: the center c (0 when left out) at ½, and the range fitted symmetrically about it over the samples the drawing shows. Not clamped.',
    rows: [
      [
        'centered(v)',
        '½ + (v − c) / (2m), with c = 0',
        'm: the greatest |v − c| over the samples shown',
      ],
      ['centered(v, c)', 'the same about c', 'the same'],
    ],
  },
];

/**
 * `flow` (D52 §8, ticket 1347): a language function the elaborator
 * handles, since its field is a function of the state and it is
 * integrated on the CPU (D46).
 */
export const FLOW_FUNCTION: LanguageForm = {
  name: 'flow',
  fullName: 'Flow of a differential equation',
  usage: 'flow(F, p, t)',
  documentation:
    'The state at time t of the system whose state moves at rate F(state) and is p at time 0: ' +
    'a tuple as long as p. F is a function of n numbers returning n of them, F(u, v) := (v, -sin(u)), ' +
    'or an expression in the axes such as (y, -sin(x)). Integrated on the CPU; read over an ' +
    'interval 0 <= t <= T it is the trajectory, a curve.',
};

/**
 * `iterate`, `orbit` and `fold` (ticket 2160): language functions the
 * elaborator handles, since their first argument is a function they
 * apply over and over.
 */
export const ITERATION_FORMS: readonly LanguageForm[] = [
  {
    name: 'iterate',
    fullName: 'Repeat a step',
    usage: 'iterate(f, x, n)',
    documentation:
      'f applied n times to x: f(f(…f(x)…)); x itself when n is 0. The state x is a number, a complex ' +
      'number, a point or a list, and f, written by its name, is a function of one argument that returns a ' +
      'new state of the same type: f(s) := (s[0]^2 + z, s[1] + 1) carries a counter in the state. ' +
      'With a fourth argument, a condition such as done(s) := abs(s[0]) > 2, the steps stop at the first ' +
      'state where it holds, which is then the value. n may be a slider; at most 65536 steps where they read x, y or a curve’s parameter, 1048576 elsewhere. ' +
      'It runs as a loop, on the GPU in a field.',
  },
  {
    name: 'orbit',
    fullName: 'List of the states',
    usage: 'orbit(f, x, n)',
    documentation:
      'The list of the n + 1 states x, f(x), f(f(x)), … up to f applied n times; member k is ' +
      'iterate(f, x, k). With a condition as the fourth argument, the states after the first one ' +
      'where it holds repeat that one. A list of points draws them.',
  },
  {
    name: 'fold',
    fullName: 'Run a step along a list',
    usage: 'fold(f, x, L)',
    documentation:
      'f applied along the list L from the state x: f(…f(f(x, L[0]), L[1])…, L[n − 1]), so ' +
      'fold(g, 0, [1, -2, 3]) with g(a, c) := a * x + c is x² − 2x + 3. f takes the state and a member; ' +
      'L is a list, often a range 1..n. With a condition as the fourth argument, it stops at the first ' +
      'state where the condition holds.',
  },
];

/**
 * `diff` and `grad` (ticket 2196): language functions that take a
 * function by its name and return one.
 */
export const DERIVATIVE_FORMS: readonly LanguageForm[] = [
  {
    name: 'diff',
    fullName: 'Derivative',
    usage: 'diff(f)',
    documentation:
      'The derivative of f, a function of one variable written by its name. It is a function too: ' +
      'name it, g := diff(f), and call it, g(x), or pass it on, as in diff(diff(f)). It is exact, ' +
      'worked out from the formula of f. Where f returns a point, so does diff(f): the velocity along a ' +
      'curve. A function of a complex variable has a derivative where it is analytic.',
  },
  {
    name: 'grad',
    fullName: 'Gradient',
    usage: 'grad(f)',
    documentation:
      'The function that returns the partial derivatives of f, a function of two variables or more ' +
      'written by its name, as a tuple: with G := grad(V), G(p, q) is (∂V/∂p, ∂V/∂q). Call it by ' +
      'that name, or pass it to flow: flow(grad(V), p, t) climbs V along the steepest path.',
  },
];

/**
 * `view` (D50, ticket 1301): the point a fraction across and up the
 * window, a language function the elaborator expands over the window's
 * corners, which the plot supplies each frame.
 */
export const VIEW_FUNCTION: LanguageForm = {
  name: 'view',
  fullName: 'Point placed by the view',
  usage: 'view(u, v)',
  documentation:
    'The point a fraction u across and v up the visible plot: (0, 0) is its bottom-left corner and ' +
    '(1, 1) its top-right, and fractions outside 0 to 1 lie off the edges. A drawing placed with it ' +
    'keeps its place on the screen as the reader pans and zooms, and the window is not fitted to it. ' +
    'It is a point like any other: name it, shift it in data units, index it, pass it. For an inset ' +
    'in pixels, give the text a text-anchor and a text-offset. With sliders for u and v, dragging the ' +
    'point moves it.',
  rows: [
    ['view(0, 1)', 'the top-left corner'],
    ['view(0.5, 0.5)', 'the center of the view'],
    ['view(1, 0)[0]', 'the x of the right edge'],
    ['view(1, 0)[0] - view(0, 0)[0]', 'the width of the view, in data units'],
  ],
};

/** `format` (ticket 2862): a language function the elaborator handles, since it returns a string. */
export const FORMAT_FUNCTION: LanguageForm = {
  name: 'format',
  fullName: 'Number as text',
  usage: "format(v, '.2f')",
  documentation:
    'The text of the number v, written as the second argument says, a d3-format specifier: ' +
    "`text(format(a, '.2f'), (0, 0))`, or inside a longer string, `'a = ${format(a, '.2f')}'`. " +
    'Each number of a tuple, and each part of a complex number, is written so. The display ' +
    'property `digits` does not change it.',
  rows: [
    ["format(pi, '.2f')", '3.14, two decimals, always'],
    ["format(1.5, '.3g')", '1.50, three significant digits'],
    ["format(1.5, '.3~g')", '1.5, with no trailing zeros'],
    ["format(12345.678, ',.1f')", '12,345.7, with thousands'],
    ["format(0.256, '.0%')", '26%, a percentage'],
    ["format(12345, '.2e')", '1.23e+4, with an exponent'],
    ["format(2, '+d')", '+2, a whole number with its sign'],
  ],
};

/**
 * `if` (D45, ticket 1061): the conditional, a language function the
 * elaborator handles, since it takes any number of condition–value pairs
 * and values of any type.
 */
export const CONDITIONAL_FUNCTION: LanguageForm = {
  name: 'if',
  fullName: 'Conditional',
  usage: 'if(c, a, b)',
  documentation:
    'a where the condition c holds, else b. c is a comparison, a chain such as 0 <= x <= 2, ' +
    'or conditions joined by &&, || and !; a number there is an error. Without the last value ' +
    'the result has no value where no condition holds, and a drawing leaves those samples out; ' +
    'a comparison with no value is false. The values join as + joins its terms (real and ' +
    'complex give complex); a tuple chooses each number.',
  rows: [
    ['if(c, a, b)', 'a where c holds, else b'],
    ['if(c, a)', 'a where c holds; no value elsewhere'],
    ['if(c1, a1, c2, a2, b)', 'the value of the first condition that holds, else b'],
    ['if(c1, a1, c2, a2)', 'the same, with no value where none holds'],
  ],
};

/** Every function of the language, in the tables' order. */
export const LANGUAGE_FORMS: readonly LanguageForm[] = [
  ...REDUCTION_FORMS.map(f => ({ ...f, gpu: true })),
  ...COLLECTION_FORMS,
  ...DRAWING_FORMS,
  ...COLOR_FORMS,
  ...FIT_FORMS.map(f => ({ ...f, calls: f.rows?.map(r => r[0]) })),
  ...ITERATION_FORMS.map(f => ({ ...f, gpu: true })),
  ...DERIVATIVE_FORMS.map(f => ({ ...f, gpu: true })),
  { ...FLOW_FUNCTION, gpu: false },
  { ...VIEW_FUNCTION, gpu: true },
  { ...FORMAT_FUNCTION, calls: [FORMAT_FUNCTION.usage] },
  { ...CONDITIONAL_FUNCTION, gpu: true, calls: CONDITIONAL_FUNCTION.rows?.map(r => r[0]) },
];

const FORMS = new Map(LANGUAGE_FORMS.map(f => [f.name, f]));

/** The language's own function `name`, or undefined for a library's. */
export function languageForm(name: string): LanguageForm | undefined {
  return FORMS.get(name);
}
