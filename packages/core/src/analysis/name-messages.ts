/**
 * What the pipeline says about names and how cells depend on each other
 * (ticket 1425): each mistake with its code, its message and, where the
 * replacement is exact, its fix. The standard is `docs/messages.md`;
 * every message here has a case in `packages/docs/messages/names.json`.
 */

import { REMOVED_FUNCTIONS, EXTENDED_FUNCTION_NAMES } from '../registry/library-hints.js';
import { parse, tokenize } from '../parser/main.js';
import type { Fix } from '../parser/main.js';
import type { Diagnostic, MistakeCode, ProblemCode, SourceRange } from './input.js';
import { OTHER_NAMES, type OtherName } from '../registry/other-names.js';
import { curveFix } from './curve-fix.js';
import type { NearNames } from './suggest.js';
import { nearestSystemName, systemName } from './system-names.js';

export type NameProblem = { message: string; fixes?: Fix[] } & ProblemCode;

const said = (code: MistakeCode, message: string, fixes: Fix[] = []): NameProblem => ({
  code,
  message,
  ...(fixes.length > 0 ? { fixes } : {}),
});

const write = (text: string, range: SourceRange | undefined): Fix[] =>
  range ? [{ title: `Write \`${text}\``, edits: [{ range: [range[0], range[1]], text }] }] : [];

/** What a message quotes of the reader's text: the whole of it, when it is short. */
const SHORT = 60;

function parses(text: string): boolean {
  try {
    parse(tokenize(text));
    return true;
  } catch {
    return false;
  }
}

// ---- A name that resolves nowhere -----------------------------------------

/** What is read where a name is written. */
export type Expected = 'number' | 'point' | 'list' | 'function' | 'boolean';

/** A definition of `name` that has a value of that kind. */
const sampleOf = (name: string, expects: Expected): string =>
  ({
    number: `${name} := 1`,
    point: `${name} := (1, 2)`,
    list: `${name} := [1, 2, 3]`,
    function: `${name}(x) := x^2`,
    boolean: `${name} := true`,
  })[expects];

const addSlider = (name: string): Fix => ({
  title: `Add a slider \`${name}\``,
  addCell: { value: `${name} := 1`, slider: { min: -5, max: 5 } },
});

/** Where an undefined name is written. */
export interface NamePlace {
  range?: SourceRange;
  /** It is called: `f(x)`. */
  callee: boolean;
  /** The view's axis this name stands for in another cell, by its `display.axes`. */
  elsewhere?: string;
  /** It is a collection function, `sum`, written without its arguments. */
  collection: boolean;
  /** In a flow's field, which has no name for the running time (ticket 2222). */
  flowField: boolean;
  /** What the place reads: a slider can only be a number. */
  expects: Expected;
  /** A cell added after this one can define the name: not in a display property or a slider. */
  addable: boolean;
  /** The defined names closest to it. */
  near: NearNames;
  /** Whether a function of that name is defined here. */
  isDefined(name: string): boolean;
}

export function undefinedName(name: string, place: NamePlace): NameProblem {
  const { range } = place;
  // D62 T0, D63: the host value `theme` is `@colorScheme`; the old name is no alias.
  if (name === 'theme') {
    return said(
      'system-value-name',
      "`theme` is not defined; light or dark is written `@colorScheme`, as in `@colorScheme == 'dark'`",
      write('@colorScheme', range)
    );
  }
  if (name.startsWith('@')) {
    // D63 S1: an `@` name that exists but not here says where it is.
    const known = systemName(name);
    if (known) {
      return said(
        'system-name-scope',
        known.scope === 'cell'
          ? `\`${name}\` has no value here; it works only in a cell that draws`
          : `\`${name}\` has no value here; it works only in ` +
              (known.scope === 'element'
                ? 'the `display` settings of a list or a set'
                : "a cell's `display` settings, such as a color") +
              '; write a number or a name of your own'
      );
    }
    const near = nearestSystemName(name);
    return said(
      'unknown-system-name',
      near
        ? `\`${name}\` is not a value the system provides; did you mean \`${near}\`?`
        : `\`${name}\` is not a value the system provides; for a name of your own write \`${name.slice(1)}\`, ` +
            `and define it in a cell, as in \`${name.slice(1)} := 1\``,
      near ? write(near, range) : []
    );
  }
  // D63 S2: a host value's bare word is the user's; it is no alias.
  const system = systemName(`@${name}`);
  if (system) {
    return said(
      'system-value-name',
      `\`${name}\` is not defined; the system's ${name} is written \`${system.name}\``,
      write(system.name, range)
    );
  }
  if (place.elsewhere !== undefined) {
    return said(
      'screen-name-elsewhere',
      `\`${name}\` is defined only in the cell whose \`display.axes\` lists it; here write \`${place.elsewhere}\``,
      write(place.elsewhere, range)
    );
  }
  if (Object.hasOwn(REMOVED_FUNCTIONS, name)) return said('removed-name', REMOVED_FUNCTIONS[name]);
  if (EXTENDED_FUNCTION_NAMES.includes(name)) {
    return said(
      'library-not-loaded',
      `\`${name}\` is in the extended math library, which is not loaded here; the code of this web page can load it, ` +
        'with `libraries: [createExtendedLibrary()]` in `Plot.create`'
    );
  }
  const other = Object.hasOwn(OTHER_NAMES, name) ? OTHER_NAMES[name] : undefined;
  const called = place.callee || place.expects === 'function';
  if (other && called === !other.value) return otherName(name, other, place);
  // D68 L6: there is no `point` function.
  if (name === 'point' && place.callee) {
    return said(
      'undefined-name',
      'a point needs no function: `(1, 2)` is the point, and a cell or a list with it draws it',
      range ? [{ title: 'Remove `point`', edits: [{ range, text: '' }] }] : []
    );
  }
  if (place.collection) {
    return said(
      'function-without-arguments',
      `\`${name}\` is a function; write what it takes in parentheses, as in \`${name}(L)\` for a list \`L\``
    );
  }
  if (place.flowField && !place.callee) {
    return said(
      'flow-time',
      `\`${name}\` is not defined; for running time add a coordinate: define \`F(u, v, s) := (v, -u + cos(s), 1)\`, ` +
        'then draw `{ (p[0], p[1]) : 0 <= t <= 5, p := flow(F, (0, 0, 0), t) }`'
    );
  }
  const { names, unavailable } = place.near;
  const value = !place.callee;
  const fixes = [
    ...(unavailable ? [] : names.flatMap(near => write(near, range))),
    ...(value && place.addable && place.expects === 'number' ? [addSlider(name)] : []),
  ].slice(0, 2);
  const sample = sampleOf(name, value ? place.expects : 'function');
  if (names.length > 0) {
    const then = unavailable
      ? ` ${names.length > 1 ? 'Both are' : 'It is'} in the extended math library, which is not loaded here`
      : value
        ? ` For a new name add a cell \`${sample}\``
        : '';
    return said(
      'undefined-name',
      `\`${name}\` is not defined; did you mean ${names.map(n => `\`${n}\``).join(' or ')}?${then}`,
      fixes
    );
  }
  return said(
    'undefined-name',
    value
      ? `\`${name}\` is not defined; to give it a value add a cell \`${sample}\``
      : `\`${name}\` is not defined; check its spelling, or define it in a cell of its own, as in \`${sample}\``,
    fixes
  );
}

/** A name of another tool: what it is here (`OTHER_NAMES`). */
function otherName(name: string, other: OtherName, { range, isDefined }: NamePlace): NameProblem {
  if (other.name === undefined) {
    return said('undefined-name', `\`${name}\` is not defined; ${other.say}`);
  }
  const here = isDefined(other.name);
  return said(
    'undefined-name',
    `\`${name}\` is not defined; it is written \`${other.name}\` here` +
      (here ? '' : ', in the extended math library, which is not loaded'),
    here ? write(other.name, range) : []
  );
}

/** `(cos(t), sin(t))`, whose one undefined name is `name`: the curve first, then a slider. */
export function undefinedInPair(name: string, source: string): NameProblem | undefined {
  const curve = curveFix(source, name);
  if (!curve) return undefined;
  const shown =
    curve.text.length <= SHORT ? curve.text : curve.text.replace(/^.*( : 0 <= )/s, '{ …$1');
  return said(
    'undefined-name',
    `\`${name}\` is not defined; to draw the curve write \`${shown}\`, ` +
      `or to give \`${name}\` a value add a cell \`${sampleOf(name, 'number')}\``,
    [curve.fix, addSlider(name)]
  );
}

/** `{ (t, t^2) : 0 <= t }`: an interval with one end (D68 L5). */
export const intervalEnd = (name: string, has: 'lower' | 'upper'): NameProblem =>
  said(
    'interval-end',
    `\`${name}\` has no ${has === 'lower' ? 'upper' : 'lower'} end; write both, as in \`0 <= ${name} <= 1\``
  );

/** `interpolateViridis(t)`, a map's function before D64 M5. */
export const removedMap = (fn: string, map: string): NameProblem =>
  said(
    'removed-name',
    `\`${fn}\` is not defined; write \`colormap(…, '${map}')\`, with the same argument in place of \`…\``
  );

/** `@cell` in a cell that draws nothing. */
export const cellOfNothing = (): NameProblem =>
  said(
    'system-name-scope',
    "`@cell` is a cell's place among the cells that draw, and this cell draws nothing; " +
      'write `@cell` in the cell that draws, or a number here'
  );

// ---- Definitions ------------------------------------------------------------

/**
 * A definition whose name is a view axis (D27 §3, ticket 0214). `:=`
 * only defines names; `y := sin(x)` most often means the curve.
 */
export function axisDefined(
  name: string,
  source: string,
  form: 'name' | 'function' | 'pattern'
): NameProblem {
  const at = source.indexOf(':=');
  if (form !== 'name' || at < 0) {
    return said(
      'axis-defined',
      `\`${name}\` is an axis of the view, so a cell cannot define it; ` +
        (form === 'function'
          ? `use another name, as in \`f(x) := x^2\`, or draw the curve with \`${name} = …\``
          : `write another name in place of \`${name}\``)
    );
  }
  const curve = `${source.slice(0, at)}=${source.slice(at + 2)}`.trim();
  const fits = curve.length <= SHORT;
  return said(
    'axis-defined',
    `\`${name}\` is an axis of the view, so a cell cannot define it; to draw ` +
      (fits ? `the curve write \`${curve}\`` : 'the curve write `=` in place of `:=`'),
    parses(curve)
      ? [
          {
            title: fits ? `Write \`${curve}\`` : 'Write `=` in place of `:=`',
            edits: [{ range: [at, at + 2], text: '=' }],
          },
        ]
      : []
  );
}

export const definedTwice = (name: string): NameProblem =>
  said(
    'defined-twice',
    `\`${name}\` is defined already, in a cell above; give this one another name, or delete one of the two`
  );

/** A function defined inside an expression, which the parser refuses first. */
export const functionInside = (name: string): NameProblem =>
  said('internal-error', `this is a bug in Versiera, not in the plot: ${name} is defined inside`);

/** `what` names the meaning this definition takes the place of: "the function `sin`". */
export const replacesName = (what: string): NameProblem =>
  said(
    'name-replaced',
    `this replaces ${what} in every cell; to keep both, give this one another name`
  );

/** A name a set, a list or a sum binds, which means something else outside. */
export const hidesName = (name: string, where: string, what: string): NameProblem =>
  said('name-hidden', `inside this ${where} \`${name}\` is its own variable, not ${what}`);

/** A direction of the screen named as a library's value is. */
export const axesHide = (name: string, what: string): NameProblem =>
  said(
    'name-hidden',
    `\`${name}\` is a direction of the screen in this cell, not ${what}; to use that one, ` +
      'put another name in `display.axes`'
  );

export const sliderElsewhere = (): NameProblem =>
  said(
    'slider-value',
    'this cell has no number for a slider to move; put the slider on a cell of its own, such as `a := 1`'
  );

export const sliderOfSeveral = (names: readonly string[]): NameProblem =>
  said(
    'slider-value',
    `a slider sets one number, and this cell defines ${names.length}; give each a cell and a slider of its own, ` +
      `such as \`${names[0]} := 1\``
  );

export const sliderValue = (name: string): NameProblem =>
  said(
    'slider-value',
    `\`${name}\` is a slider, so its value is one number and not a formula; write the number, as in \`${name} := 1\``
  );

export const sliderFunction = (name: string): NameProblem =>
  said(
    'slider-value',
    `\`${name}\` is a function, and a slider sets a number; put the slider on a cell of its own, ` +
      `such as \`a := 1\`, and use \`a\` in \`${name}\``
  );

// ---- Names a set, a sum or a product binds -----------------------------------

export const boundTwice = (name: string, where: string): NameProblem =>
  said(
    'name-twice',
    `\`${name}\` is named twice in this ${where}; give one of the two another name`
  );

export const boundOutside = (name: string, reduction: string): NameProblem =>
  said(
    'name-twice',
    `\`${name}\` is taken by the sum, product or set around this ${reduction}; name its index something else, ` +
      `such as \`${name === 'j' ? 'k' : 'j'}\``
  );

// ---- `display.axes` -----------------------------------------------------------

const SAMPLE = ['p', 'q', 'r'];
/** `["p", "q"]`, for `count` directions. */
const sampleAxes = (count: number) =>
  `\`[${SAMPLE.slice(0, Math.max(1, count))
    .map(n => `"${n}"`)
    .join(', ')}]\``;

export const axesShape = (count: number, bad: unknown): NameProblem =>
  said(
    'axes-names',
    typeof bad === 'string'
      ? `\`${bad}\` in \`display.axes\` is not a name; write one word for each direction, such as ${sampleAxes(count)}`
      : `\`display.axes\` is a list of names, one for each direction of the screen, such as ${sampleAxes(count)}`
  );

export const axesCount = (written: number, count: number): NameProblem =>
  said(
    'axes-names',
    `\`display.axes\` has ${written} name${written === 1 ? '' : 's'}, and this view has ${count} ` +
      `direction${count === 1 ? '' : 's'}; write one name for each, such as ${sampleAxes(count)}`
  );

export const axesTwice = (name: string): NameProblem =>
  said(
    'axes-names',
    `\`display.axes\` names \`${name}\` twice; give each direction a name of its own`
  );

export const axesImaginary = (): NameProblem =>
  said(
    'i-taken',
    "`i` is the imaginary unit; use another name, such as `p`, in `display.axes` and in this cell's value"
  );

export const axesTaken = (name: string, what: string): NameProblem =>
  said(
    'axes-name-taken',
    `\`${name}\` is ${what}, so it cannot name a direction of the screen; use another name in ` +
      "`display.axes` and in this cell's value"
  );

export const axesOnDefinition = (head: string, example?: string): NameProblem =>
  said(
    'axes-not-applicable',
    `\`display.axes\` works in a cell that draws, and \`${head} := …\` is a definition; delete \`display.axes\`` +
      (example ? `, or write a function, \`${example} := …\`` : '')
  );

export const axesOnShader = (): NameProblem =>
  said(
    'axes-not-applicable',
    'a shader reads the screen as `p.x` and `p.y`, not by the names in `display.axes`; delete `display.axes`'
  );

/** `swapped` is a point with its two numbers the other way round, when that is what was written. */
export const axesOnPoint = (what: string, swapped?: string): NameProblem =>
  said(
    'axes-not-applicable',
    `\`display.axes\` does not apply to ${what}, as a point's first number is always horizontal; delete \`display.axes\`` +
      (swapped ? `, or write \`${swapped}\` to swap the two` : '')
  );

// ---- A shader's `u.<name>` -----------------------------------------------------

/** `defines` is the name a cell with the id `name` defines: null when it defines none, undefined when there is no such cell. */
export const shaderUndefined = (
  name: string,
  defines: string | null | undefined,
  /** The name is one a shader can read, once a slider defines it. */
  readable: boolean
): NameProblem =>
  said(
    'undefined-name',
    defines === undefined
      ? `\`u.${name}\` reads \`${name}\`, which is not defined; to give it a value add a cell \`${name} := 1\``
      : `\`${name}\` is a cell's id, not a name \`u\` can read; ` +
          (defines === null
            ? 'define a name in a cell, as in `k := 1`, and write `u.k`'
            : `write the name that cell defines, \`u.${defines}\``),
    defines === undefined && readable ? [addSlider(name)] : []
  );

export const shaderPerPixel = (
  name: string,
  instead: string,
  range: SourceRange | undefined
): NameProblem =>
  said(
    'shader-reads-pixel',
    `\`${name}\` is different at every pixel, and \`u\` holds one value for all of them; write \`${instead}\``,
    write(instead, range)
  );

export const shaderFunction = (name: string): NameProblem =>
  said(
    'shader-reads-function',
    `\`${name}\` is a function, and \`u\` holds values; ` +
      (WGSL_FUNCTIONS.has(name)
        ? `WGSL has its own, so write \`${name}(…)\` without the \`u.\``
        : `write it in the shader, as in \`fn ${name}(t: f32) -> f32 { return t; }\``)
  );

/** The functions of WGSL that a plot's library has under the same name and meaning. */
const WGSL_FUNCTIONS = new Set(
  (
    'abs acos acosh asin asinh atan atan2 atanh ceil cos cosh exp exp2 floor ' +
    'log log2 max min sign sin sinh sqrt tan tanh trunc'
  ).split(' ')
);

export const shaderFieldName = (name: string): NameProblem =>
  said(
    'shader-name',
    `\`${name}\` is a reserved word in WGSL, so a shader cannot read it; give it another name in the cell that defines it, and here`
  );

// ---- How cells depend on each other ---------------------------------------------

/** `names` in the order they read each other, the first again at the end. */
const circles = new WeakMap<readonly string[], string>();
const circle = (names: readonly string[]) => {
  // Joined once for a circle: every member's message has it (ticket 2742).
  let text = circles.get(names);
  if (text === undefined) circles.set(names, (text = `\`${names.join(' → ')}\``));
  return text;
};

export const cycleOfOne = (name: string): NameProblem =>
  said(
    'cycle',
    `\`${name}\` is defined in terms of itself, so it has no value; write one that does not read \`${name}\``
  );

export const cycle = (names: readonly string[]): NameProblem =>
  said(
    'cycle',
    `\`${names[0]}\` is defined in terms of itself, ${circle(names)}; give one of these a value that does not read the next`
  );

export const cycleMember = (name: string, names: readonly string[]): NameProblem =>
  said(
    'cycle-member',
    `\`${name}\` is part of the circle of definitions ${circle(names)}; give one of these a value that does not read the next`
  );

/** The warning of a cell that reads a cell with an error: the error is said there. */
export function dependsOnError(
  name: string,
  cellId: string,
  phase: Diagnostic['phase'] = 'resolve'
): Diagnostic {
  return {
    severity: 'warning',
    phase,
    code: 'depends-on-error',
    message: `depends on \`${name}\`, which has an error`,
    cellId,
  };
}
