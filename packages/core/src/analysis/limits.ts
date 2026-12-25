/**
 * Limits of the implementation (D55 §2, ticket 1336).
 *
 * A program reported here is meaningful under D52–D55; this
 * implementation cannot run it yet. Its diagnostic has the code
 * `not-supported`, and its message says what is not supported and,
 * where there is one, what to write today. It never states a rule.
 *
 * `LIMITS` is the one table: the phases build their messages from it,
 * and the language reference lists it under "Limits today" (the docs
 * test checks the page against this table). Removing a limit removes
 * its row.
 */

import type { CodeRow } from '../parser/main.js';
import { NESTING_LIMIT, NESTING_MAX } from '../parser/codes.js';
import { DIAGNOSTIC_CODES } from './codes.js';
import type { Diagnostic, DiagnosticCode } from './input.js';

/**
 * The most steps all the loops of one stage run take on the CPU (ticket
 * 2599): a loop's passes, at every point and inside every other loop.
 * About half a second of `sin(k * x)`. Ordinary drawings need many: a
 * curve of a sum of 4096 terms 20 million, an implicit curve of a sum of
 * 50 terms 21 million, the heaviest of the gallery 5.5 million.
 */
export const STAGE_STEPS_MAX = 33554432;

/** One limit: what is not supported, what to write instead, and the ticket that would remove it. */
export interface Limit {
  /** What is not supported, as a noun phrase in the reader's terms: the reference's entry. */
  readonly what: string;
  /**
   * The same in a few words, for the message, which marks the person's
   * own text; `what` when absent.
   */
  readonly short?: string;
  /** What to write today, when there is a way. */
  readonly instead?: string;
  /** The open ticket that will remove the limit, when there is one. */
  readonly ticket?: number;
}

export const LIMITS = {
  'pick-member': {
    short: 'choosing one of these by a computed index',
    what: 'an index computed when it runs, into a tuple of a number and a tuple, or into a list of curves over several names, with a condition, or open at different ends',
    instead: 'write the index as a number, such as `[0]`',
    ticket: 1930,
  },
  'if-value': {
    short: 'choosing between these curves with `if`',
    what: 'a conditional `if(c, a, b)` whose condition is decided when it runs, choosing between curves over several names, with a condition, or open at different ends',
    instead: 'put the `if` inside, in a coordinate, such as `(t, if(c, t, 0))`',
    ticket: 1930,
  },
  'drawing-choice-in-list': {
    short: 'a list or a set member that is one of several kinds of drawing',
    what: 'a list or a set with a member that is one of several kinds of drawing, chosen when it runs, such as `[if(a > 0, circle((0, 0), 1), segment((0, 0), (1, 1)))]`',
    instead: 'give the choice a cell of its own',
    ticket: 1930,
  },
  'if-missing-value': {
    short: 'leaving out the last value of an `if` that gives this polygon',
    what: 'a missing last value in a conditional whose value is a polygon of a list with bindings, such as `if(a > 0, polygon([ (t, t^2) : t in 0..3 ]))`',
    instead: 'write its vertices out, `polygon([(0, 0), (1, 0), (1, 1)])`',
  },
  'shader-collection': {
    short: 'reading a list or a set in a shader',
    what: 'a list or a set read in a shader, such as `u.L` with `L := [1, 2]`',
    instead: 'name the number the shader needs, `a := L[0]`, and read `u.a`',
    ticket: 6,
  },
  'family-of-fields': {
    short: 'a list or a set of fields or regions',
    what: 'a list or a set of fields or regions, each drawn over the whole plane, such as `a * x + y` or `y < a * x` with `a := {1, 2, 3}`',
    instead: 'draw one member as a cell of its own, or draw their curves: `a * x + y = 0`',
    ticket: 1401,
  },
  'lift-size': {
    short: 'a value with this many members',
    what: 'a value read once per member of collections whose product has more members than are drawn today',
    instead: 'use smaller lists or sets',
  },
  'lifted-display': {
    short: 'this way of reading a collection in a display expression',
    what: "a display expression that reads a collection its cell's value does not read, or that reads the member of a list of lists",
    instead: "read a flat list of numbers that the cell's value reads too",
    ticket: 1380,
  },
  'continuous-value': {
    short: 'a set of curves over an interval',
    what: 'a set or a list over an interval whose members are curves themselves, such as `{ { (s, t) : 0 <= s <= 1 } : 0 <= t <= 1 }`',
    instead: 'write one set with both intervals, `{ (s, t) : 0 <= s <= 1, 0 <= t <= 1 }`',
  },
  recursion: {
    short: 'a function or a list that reads itself',
    what: 'recursion, a function that calls itself or a list whose members read earlier members,',
    instead:
      'repeat a step with `iterate(f, x, n)` or `orbit(f, x, n)`, or run along a list with `fold(f, x, L)`',
    ticket: 2317,
  },
  'iterate-state': {
    short: 'starting `iterate`, `orbit` or `fold` from this value',
    what: 'a state of `iterate`, `orbit` or `fold` that holds something other than numbers, or a list that changes length or whose length is known when it runs, with more than 64 steps or a number of steps known when it runs,',
    instead: 'take at most 64 steps, or start from a tuple, such as `(a, b, c)`',
  },
  'long-iterate': {
    what: 'an `iterate`, `orbit` or `fold` of more than 65536 steps computed at every point of a drawing, or of more than 1048576 steps,',
  },
  'derivative-rule': {
    short: 'the derivative of this function',
    what: 'the derivative of a function with no derivative rule, such as `factorial`',
    instead: 'write the difference, such as `(f(x + 0.01) - f(x - 0.01)) / 0.02`',
  },
  'derivative-loop': {
    short: 'this derivative through a loop or a flow',
    what: 'a derivative through a `flow`, an `iterate` or a `fold`, through a product or an extreme over a range, or through a sum whose range reads the variable',
    instead: 'write the difference, such as `(f(x + 0.01) - f(x - 0.01)) / 0.02`',
  },
  'derivative-value': {
    short: '`diff` or `grad` of a function of other things than numbers',
    what: '`diff` of a function that returns a list, a set, a string, a drawing or a color, `grad` of one that returns a point, and either of a function that takes a point',
    instead: 'define a function for each number, and take the derivative of that',
  },
  'language-function-argument': {
    short: 'this function passed as an argument',
    what: 'a function that is part of the language, such as `circle`, `rgb` or `if`, passed as an argument of a function you define',
    instead:
      'define a function that calls it, such as `dot(p) := circle(p, 0.1)`, and pass its name',
  },
  'derivative-field': {
    what: 'the derivative of an expression written in the axes, such as `grad(x * y)`',
    instead: 'name a function, `V(u, v) := u * v`, and pass its name, `grad(V)`',
  },
  'style-across-drawing': {
    what: 'a style other than a fill that varies across each drawing of a set, such as a line width that reads `x` on `{ circle(...) : c in L }`',
  },
  'readout-varies': {
    short: 'a `readout` that differs from point to point',
    what: 'a `readout` that depends on where the pointer is or on a set\'s names, such as `"readout": "x > 0"`',
    instead: 'write a condition of sliders, of host values or of `selected`',
  },
  'family-over-list': {
    short: 'this list of curves or regions',
    what: 'a list with several regions, with curves and regions and no drawing, or with several curves of which one is a set over more names than its interval, such as `[{ (t, k*t) : k in 1..3, 0 <= t <= 1 }, { (t, -t) : 0 <= t <= 1 }]`',
    instead: 'give each member a cell of its own',
  },
  'field-beside-drawing': {
    short: 'a graph, a field, a condition or a trajectory beside a drawing in one list',
    what: 'a member of a list with drawings in it that reads the axes, such as `[z^2, circle(0, 1)]` and `[sin(x), circle(0, 1)]`, or that is a trajectory',
    instead: 'give each a cell of its own',
  },
  'drawing-kinds-mixed': {
    short: 'this polygon beside other kinds of drawing in one list',
    what: 'a polygon whose vertices are written as a set, in a list of drawings of more than one kind, such as `[ circle((0, 0), 1), polygon([ (k, k ** 2) : k in 0..3 ]) ]`',
    instead: 'give that polygon a cell of its own',
  },
  'style-over-list': {
    short: 'a style that reads a member that is itself a list',
    what: 'a style that reads a member that is itself a list or a set of curves, in a set of drawings',
    instead: 'give each drawing its own cell',
    ticket: 1930,
  },
  'index-over-kinds': {
    short: '`@index` in a style of drawings of several kinds',
    what: '`@index` in a style of a list or a set of drawings of several kinds, such as `[circle((0, 0), 1), segment((0, 0), (1, 1))]`',
    instead: 'draw each kind in a cell of its own',
    ticket: 1930,
  },
  'drawings-continuous': {
    what: 'a set of drawings over a continuous parameter',
    instead: 'step the parameter: `k in a..b..h`',
    ticket: 1377,
  },
  'string-compare-per-pixel': {
    short: 'comparing these two strings at every point of a field',
    what: "comparing strings by the index of a field's sum where one placeholder's number could run on into the next placeholder, such as `'${k}${a}' == '${a}${k}'` in `sum(…, k in 1..3)`",
    instead:
      "put a character that is not part of a number between the placeholders: `'${a}, ${b}'`",
  },
  'equality-condition': {
    short: 'keeping only the points where an equality holds',
    what: 'keeping the points of an interval where an equality holds, such as `besselj(1, t) == 0`',
    instead: 'draw both sides as curves and read where they cross',
    ticket: 1352,
  },
  'range-reads-interval': {
    short: 'a range or a list whose length reads the name of an interval',
    what: 'a stepped range, or a list, whose length reads the name an interval binds, such as `k in 0..floor(3*t)` beside `0 <= t <= 1`',
    instead: 'use fixed ends and a condition, `k in 0..3, k <= 3*t`',
  },
  'range-reads-later-binding': {
    short: 'a list whose range reads a name written after it',
    what: 'a list comprehension whose range reads a binding written after it, such as `[ (j, k) : k in j..3, j in 1..3 ]`',
    instead:
      'write the binding it reads first, `[ (j, k) : j in 1..3, k in j..3 ]`, or build a set',
    ticket: 2002,
  },
  'field-of-points': {
    what: 'a point, a set or a drawing whose position reads the axes',
    instead: 'use a set over an interval `{ … : a <= t <= b }` or an equation `y = …`',
    ticket: 1363,
  },
  'vector-field': {
    short: 'drawing a vector field',
    what: 'a point that reads both axes, `(y, -x)`, drawn as a vector field',
    instead:
      'draw a grid of segments, `{ segment((x, y), (x, y) + 0.1*(y, -x)) : x in -5..5, y in -5..5 }`',
    ticket: 1363,
  },
  'set-over-axes': {
    short: 'a collection built from every point of the plane',
    what: 'a set or a list whose element or condition reads the axes, `{ (x^2, y) : y < x }`',
    instead: 'give each axis a range, as in `{ (x^2, y) : 0 <= x <= 1, 0 <= y <= x }`',
    ticket: 1363,
  },
  /** Reported by the planner, naming the function. */
  'region-function': {
    what: 'a region whose condition calls a function with no GPU form of both axes, such as `am(x, y) < 1`',
    instead: 'draw its boundary as an equation, `am(x, y) = 1`',
    ticket: 1405,
  },
  'three-parameter-patch': {
    what: 'a set with two continuous parameters and a third',
    instead: 'write one cell per value of the third parameter',
    ticket: 1362,
  },
  'long-sum': {
    short: 'a sum or product of this many terms',
    what: 'a sum or product of more than 65536 terms (in a plot, 1048576 where it reads no axis, curve’s parameter or outer index)',
    instead: 'use fewer terms',
  },
  'flow-reads-axes': {
    short: 'a `flow` that starts at, or runs for, a value that reads the axes',
    what: 'a `flow` whose start or time reads the axes (a flow per pixel)',
    instead: 'start from a fixed point, such as `(1, 0)`',
    ticket: 1407,
  },
  /** Reported by the planner, `display.ts` and codegen, each naming the function. */
  'function-target': {
    what: 'a function with no GPU form where every pixel of a field computes it from both axes, such as `am(x, y)`',
    instead: 'draw a curve, or let it depend on a single axis',
  },
  'compile-value': {
    what: 'compiling a tuple, a list or a set to a shader, `flow` or a name such as `@time` with `code`, or a drawing, a color, a string, a function, a curve or a list whose length is known when it runs',
    instead: 'draw it as a plot cell',
  },
  'color-picture': {
    what: 'a color that reads the axes, drawn as a cell, such as `colormap(x)`',
    instead: 'name it, `c := colormap(x)`, and read it in a color property',
    ticket: 1984,
  },
  'color-string-placeholder': {
    short: 'this placeholder in a color string',
    what: "a placeholder in a color string other than as a whole channel or alpha of `rgb()`, `hsl()`, `oklch()` or `color(srgb …)`, such as `color('hwb(${h} 10% 10%)')` or `color('#${n}')`",
    instead:
      "write it as a whole channel of `rgb()`, `hsl()` or `oklch()`, such as `color('hsl(${h} 50% 50%)')`",
    ticket: 2041,
  },
  'fit-outside-display': {
    short: 'a range measured by `normalize` or `centered` outside a display property',
    what: '`normalize` or `centered` with a fitted range outside a display property, such as `y = normalize(sin(x))`',
    instead: 'give the range, `normalize(v, lo, hi)`, or write the call in a color property',
    ticket: 1987,
  },
  'fit-in-number-property': {
    short: 'a measured range in a property that takes a number',
    what: '`@min`, `@max`, or a fitted `normalize` or `centered` in a display property that takes a number, such as `"line-width": "1 + 4 * normalize(abs(y))"`',
    instead: 'write the range as numbers: `normalize(v, lo, hi)`',
    ticket: 1987,
  },
  'fit-count': {
    what: 'more than four expressions measured on one drawing, by `@min`, `@max`, `normalize` or `centered`',
    instead: 'give one of them its range: `normalize(v, lo, hi)`',
    ticket: 1986,
  },
  'fit-nested': {
    what: "a measured value inside another's argument, such as `normalize(normalize(v)^2)` or `@max(v / @max(v))`",
    instead: 'give the inner one its range, or fit once: `normalize(v)^2`',
    ticket: 1986,
  },
  'fit-ends-per-sample': {
    what: 'a range end that varies from point to point, such as `normalize(v, 0, x)`',
    instead: 'write the arithmetic: `(v - lo) / (hi - lo)`',
    ticket: 1986,
  },
  /** Reported by plot, which folds the view (ticket 2068). */
  'view-host-value': {
    what: "a view or style value that reads the plot's size, pixel ratio or time",
    ticket: 2075,
  },
  /**
   * Reported by `display.ts` as a warning with its own, more specific code
   * `display-not-per-sample` (ticket 0417), which the editor reads; listed
   * here so "Limits today" names it. Plot reports it too, as
   * `not-supported`, for a property that reads `selected` or `draggable`
   * where a collection's members read it one by one and the collection
   * draws the property as one value, such as a halo color (tickets 2430,
   * 2437).
   */
  'display-not-per-sample': {
    what: 'a display property that varies from point to point on a drawing that draws it as one value',
    instead: 'the drawing uses the inherited value',
  },
  'list-function-per-sample': {
    short: 'this list, given to `fft`, `ifft`, `zeros` or `poles`,',
    what: '`fft`, `ifft`, `zeros` or `poles` of a list whose length follows a slider, or whose members vary from point to point, such as `fft([sin(k * x) : k in 0..7])`',
    instead: 'give it a list of a fixed length, of numbers that are the same for the whole drawing',
    ticket: 2199,
  },
  'roots-continuous': {
    short: 'solving for roots that move over the drawing',
    what: '`zeros` or `poles` of what varies along a continuous parameter, such as `{ p : 0 <= t <= 1, p in zeros(z^2 + t, Z) }`, and `roots` of what varies from point to point',
    instead: 'step a parameter, as in `{ p : t in 0..1..0.01, p in zeros(z^2 + t, Z) }`',
  },
  'roots-degree': {
    what: '`roots` of a polynomial of degree more than 256',
  },
  'editable-string-use': {
    short: 'this use of an editable string',
    what: "an editable string read as a color, a colormap's name or a gradient's space, or joined with another placeholder and then compared",
    instead:
      "compare it with each text it may be, and choose a value for each, `if(s == 'a', v, w)`",
  },
  'format-chosen': {
    short: 'a number format chosen when it runs',
    what: "a number format with a placeholder in it or chosen by a condition, such as `format(a, '.${n}f')`",
    instead: "choose between the strings, `if(n == 1, format(a, '.1f'), format(a, '.2f'))`",
  },
  'formatted-string-use': {
    short: 'this use of a string made with `format`',
    what: 'a string made with `format` compared with another, or read as a color',
    instead: 'compare the numbers themselves, or put the number in the color, `rgb(${r} 0 0)`',
  },
  /** Reported by the evaluator (`overBudget`), when the drawing is computed. */
  'stage-steps': {
    short: 'a drawing or a value whose loops take this many steps',
    what: `a drawing computed on the CPU whose \`sum\`, \`prod\`, \`iterate\`, \`orbit\` and \`fold\` take more than ${STAGE_STEPS_MAX} steps in all, counting each loop again at every point and in every step of a loop around it`,
    instead: 'use fewer terms or steps',
  },
  /** Reported by the evaluator (`cutShort`), when the drawing is computed. */
  'collection-size': {
    short: 'drawing all the members of a collection this large',
    what: 'a drawing of more than 1048576 points, 262144 shapes, 262144 vertices of a line or a polygon, 131072 parametric curves, 65536 steps of an `orbit`, or 1024 curves of an equation such as `y = a * x`: the first of them are drawn',
    instead: 'use fewer members',
  },
  /** Reported by the evaluator (`beyondLimits`), for the view shown. */
  'function-range': {
    short: 'computing this function at these values',
    what: '`riemannZeta` and `dirichletEta` of a complex number more than 1000 above or below the real axis, and the Bessel and Hankel functions and `legendrep` of an order or degree past 10000: nothing is drawn there',
  },
  /** `EDITABLE_MEMBERS_MAX` (ticket 2792): each member of an editable list is a value of its own. */
  'editable-long-list': {
    short: 'an editable value with more than 10000 members',
    what: 'an editable value with more than 10000 members, counting those of the ranges it reads, such as `L := 1..20000` marked `"editable": true`',
    instead: 'take `editable` off the cell, or make its list shorter',
  },
  /** Reported by the viewer (ticket 2866), for a cell that asks for a drag. */
  'drag-computed-points': {
    short: 'dragging points that are computed as a set',
    what: 'dragging a point of a set that is computed as a whole, such as the comprehension `{ (k, a) : k in 1..3 }`',
    instead: 'write the points out, as in `{ (1, a), (2, a), (3, a) }`',
  },
  /** Reported by the parser (`tooDeep`), and by `elaborate` for functions inside functions. */
  'deep-nesting': {
    ...NESTING_LIMIT,
    what: `an expression nested more than ${NESTING_MAX} levels deep, counting what the functions it calls are made of`,
  },
} as const satisfies Record<string, Limit>;

export type LimitId = keyof typeof LIMITS;

/** What a limit's message says is not supported: each row's is its own. */
export function subjectOf(id: LimitId): string {
  const limit: Limit = LIMITS[id];
  return limit.short ?? limit.what;
}

/**
 * The message for a limit: "<short or what> is not supported yet", then the
 * detail in parentheses and "; <instead>" when given. `instead`, when
 * passed, says the table's advice in the names the program wrote.
 */
export function limitMessage(id: LimitId, detail?: string, instead?: string): string {
  const limit: Limit = LIMITS[id];
  const write = instead ?? limit.instead;
  return (
    `${subjectOf(id)} is not supported yet` +
    (detail ? ` (${detail})` : '') +
    (write ? `; ${write}` : '')
  );
}

/** `set-over-axes` in the names the set reads: "give `x` and `y` a range, …". */
export function giveRanges(names: readonly string[]): string {
  const said = names.map(n => `\`${n}\``).join(' and ');
  return `give ${said} a range, as in \`${names.map(n => `0 <= ${n} <= 1`).join(', ')}\``;
}

/** What a limit gives a problem: its message, its code and which limit it is. */
export interface LimitProblem {
  message: string;
  code: 'not-supported';
  limit: LimitId;
}

/** `limitMessage` with the code and the limit that go with it. */
export function limitProblem(id: LimitId, detail?: string, instead?: string): LimitProblem {
  return { message: limitMessage(id, detail, instead), code: 'not-supported', limit: id };
}

/** A `not-supported` diagnostic for a limit (D55 §2). */
export function notSupported(
  id: LimitId,
  at: Omit<Diagnostic, 'message' | 'code' | 'limit' | 'severity'> & {
    severity?: Diagnostic['severity'];
    detail?: string;
  }
): Diagnostic {
  const { detail, severity, ...rest } = at;
  return { severity: severity ?? 'error', ...rest, ...limitProblem(id, detail) };
}

/**
 * A coded diagnostic with the reference section that explains it (ticket
 * 1452). Added once, where diagnostics leave the pipeline or the viewer,
 * so that no site can leave it out.
 */
export function withReferences<D extends { code?: DiagnosticCode; docs?: Diagnostic['docs'] }>(
  d: D
): D {
  if (!d.code) return d;
  const { docs }: CodeRow = DIAGNOSTIC_CODES[d.code];
  return docs && !d.docs ? { ...d, docs: { ...docs } } : d;
}
