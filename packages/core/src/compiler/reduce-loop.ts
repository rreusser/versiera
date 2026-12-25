/**
 * The loop a `sum(body, k in a..b..h)` or `prod(…)` runs (D53 §2 and §6,
 * tickets 1010, 1012 and 1369), as statements, in JS and
 * WGSL: one emitter, so the two agree on the rounding of the ends, an empty
 * range, the cap and the accumulator.
 */

import type { Reducer } from '../analysis/ir.js';
import { REDUCE_MAX } from '../analysis/type.js';
import { NOT_DRAWN_WGSL } from '../analysis/realness.js';

/**
 * The name a plot's kernel counts its loops' steps under (ticket 2599):
 * a `StepCounter` (`evaluator/steps.ts`), bound where it is instantiated.
 */
export const STEPS_NAME = '__steps';
/** The name a plot's kernel reads an orbit's states under (ticket 2601, `evaluator/orbit-value.ts`). */
export const ORBIT_NAME = '__orbit';

/** Whether a loop may start, as a condition to add, and what it spent, as a statement. */
const mayStart = (counted: boolean | undefined) => (counted ? ` && ${STEPS_NAME}.left > 0` : '');
const spend = (counted: boolean | undefined, steps: string): string[] =>
  counted ? [`  if ((${STEPS_NAME}.left -= ${steps}) <= 0) ${STEPS_NAME}.end(${steps});`] : [];

/** What `emitReduceLoop` writes: every piece is already generated code. */
export interface ReduceLoop {
  target: 'js-eval' | 'wgsl';
  reducer: Reducer;
  /** The accumulator's type. */
  type: 'real' | 'complex';
  /** Unique within the function: names `_r<n>` (the value), `_k<n>` (the index), …. */
  n: number;
  /** The range's ends and its step (`1` when none is written). */
  start: string;
  end: string;
  step: string;
  /** Statements that compute the term, run once per index. */
  body: readonly string[];
  /**
   * The accumulator combined with the term (`_r0 + …`). On JS a complex
   * value may be two numbers (ticket 0980): the new parts of `_r<n>$re`
   * and `_r<n>$im`, each reading the accumulator's old parts at most
   * through names bound in `body`.
   */
  update: string | { re: string; im: string };
  /** WGSL: the terms' in-domain tests (D30 §6). */
  guards: readonly string[];
  /** JS: the most terms it runs, `REDUCE_MAX` unless given (ticket 1365). */
  most?: number;
  /** JS: it counts its steps against the stage run's budget (ticket 2599). */
  counted?: boolean;
}

/**
 * The accumulator's starting value: 0 for a sum, 1 for a product. `min`
 * and `max` (ticket 1372) take the first term in the loop, so theirs is
 * what no terms leave: `NaN` on JS; on WGSL a guard says it is not drawn.
 */
function reduceIdentity(loop: Pick<ReduceLoop, 'target' | 'reducer' | 'type'>): string {
  if (loop.reducer === 'min' || loop.reducer === 'max') {
    return loop.target === 'wgsl' ? '0.0' : 'NaN';
  }
  const one = loop.reducer === 'prod';
  if (loop.target === 'wgsl') {
    const v = one ? '1.0' : '0.0';
    return loop.type === 'complex' ? `vec2<f32>(${v}, 0.0)` : v;
  }
  return one ? '1' : '0';
}

/**
 * The relative slack with which a range's last member lands on its end
 * (D53 §2): `steppedCount`'s on JS, and on WGSL a few `f32` ulps, so that
 * `0..1..0.1` has 11 members there too.
 */
const LANDS_JS = '1e-9';
const LANDS_WGSL = '1e-6';

/**
 * The loop a `reduce` node runs, as statements, and the guards it adds.
 * `k` runs over the range's members `a + i*h` (D53 §2, ticket 1369), for
 * `i` from 0 while the member has not passed `b`, the last one kept when
 * it lands within rounding of `b`: `floor((b - a)/h + ε) + 1` of them, the
 * count `steppedCount` gives a set-builder's range. A range that cannot
 * reach its end in its step's direction is empty and leaves 0 or 1. Past
 * `REDUCE_MAX` terms, with a `NaN` end or with a step of 0 (D53 §2: an
 * error; a constant 0 is reported when the cell is elaborated) the value
 * is `NaN` in JS; WGSL has no reliable NaN (D30 §6), so it is the
 * not-drawn marker there and a guard says so. WGSL counts with a `u32`.
 */
export function emitReduceLoop(loop: ReduceLoop): { lines: string[]; guards: string[] } {
  const { n } = loop;
  const acc = `_r${n}`;
  const k = `_k${n}`;
  const a = `_a${n}`;
  const h = `_h${n}`;
  const q = `_q${n}`;
  const count = `_n${n}`;
  const i = `_i${n}`;
  const inner = (pad: string) => loop.body.map(t => `${pad}${t}`);
  if (loop.target !== 'wgsl') {
    const { update } = loop;
    const one = reduceIdentity(loop);
    // A JS complex value: two numbers, or `{ re, im }` for a library's
    // `add` or `multiply`.
    const paired = typeof update !== 'string';
    const boxed = !paired && loop.type === 'complex';
    const re = `${acc}$re`;
    const im = `${acc}$im`;
    return {
      lines: [
        paired
          ? `let ${re} = ${one}, ${im} = 0;`
          : `let ${acc} = ${boxed ? `{ re: ${one}, im: 0 }` : one};`,
        `const ${a} = ${loop.start}, ${h} = ${loop.step}, ${q} = (${loop.end} - ${a}) / ${h};`,
        `const ${count} = ${q} < 0 ? 0 : Math.floor(${q} + ${LANDS_JS} * Math.max(1, ${q})) + 1;`,
        `if (${h} !== 0 && ${count} <= ${loop.most ?? REDUCE_MAX}${mayStart(loop.counted)}) {`,
        `  for (let ${i} = 0; ${i} < ${count}; ${i}++) {`,
        `    const ${k} = ${a} + ${i} * ${h};`,
        ...inner('    '),
        ...(paired
          ? [`    ${re} = ${update.re};`, `    ${im} = ${update.im};`]
          : [`    ${acc} = ${update};`]),
        `  }`,
        ...spend(loop.counted, count),
        paired
          ? `} else ${re} = ${im} = NaN;`
          : `} else ${acc} = ${boxed ? '{ re: NaN, im: NaN }' : 'NaN'};`,
      ],
      guards: [],
    };
  }
  const inRange = `_in${n}`;
  const ok = `_ok${n}`;
  const members = `_c${n}`;
  const marker = loop.type === 'complex' ? `vec2<f32>(${NOT_DRAWN_WGSL}, 0.0)` : NOT_DRAWN_WGSL;
  const typeName = loop.type === 'complex' ? 'vec2<f32>' : 'f32';
  const guarded = loop.guards.length > 0;
  // `min` and `max` of no terms (ticket 1372): not drawn.
  const some = loop.reducer === 'min' || loop.reducer === 'max' ? [`(${members} >= 1.0)`] : [];
  return {
    lines: [
      `var ${acc}: ${typeName} = ${reduceIdentity(loop)};`,
      ...(guarded ? [`var ${ok} = true;`] : []),
      `let ${a} = ${loop.start};`,
      `let ${h} = ${loop.step};`,
      `let ${q} = (${loop.end} - ${a}) / ${h};`,
      `let ${members} = select(floor(${q} + ${LANDS_WGSL} * max(1.0, ${q})) + 1.0, 0.0, ${q} < 0.0);`,
      `let ${inRange} = ${h} != 0.0 && ${members} <= ${REDUCE_MAX}.0;`,
      `if (${inRange}) {`,
      `  let ${count} = u32(${members});`,
      `  for (var ${i} = 0u; ${i} < ${count}; ${i} = ${i} + 1u) {`,
      `    let ${k} = ${a} + f32(${i}) * ${h};`,
      ...inner('    '),
      ...(guarded ? [`    ${ok} = ${ok} && ${loop.guards.join(' && ')};`] : []),
      `    ${acc} = ${loop.update};`,
      `  }`,
      `} else {`,
      `  ${acc} = ${marker};`,
      `}`,
    ],
    guards: [...(guarded ? [inRange, ok] : [inRange]), ...some],
  };
}

/**
 * JS (ticket 2641): arrays of what a loop computes from its index alone,
 * one entry a step, for a loop that runs again and again inside others.
 * The same range as `emitReduceLoop`'s: entry `i` is for its step `i`. A
 * range the loop refuses leaves them empty. Its steps are not counted
 * against the stage's budget: the loop that reads them counts as many.
 */
export function emitTables(
  loop: Pick<ReduceLoop, 'n' | 'start' | 'end' | 'step' | 'body' | 'most'> & {
    entries: readonly { array: string; value: string }[];
  }
): string[] {
  const { n } = loop;
  const [a, h, q, count, i] = ['_a', '_h', '_q', '_n', '_i'].map(name => `${name}${n}`);
  return [
    `const ${loop.entries.map(e => `${e.array} = []`).join(', ')};`,
    `const ${a} = ${loop.start}, ${h} = ${loop.step}, ${q} = (${loop.end} - ${a}) / ${h};`,
    `const ${count} = ${q} < 0 ? 0 : Math.floor(${q} + ${LANDS_JS} * Math.max(1, ${q})) + 1;`,
    `if (${h} !== 0 && ${count} <= ${loop.most ?? REDUCE_MAX}) {`,
    `  for (let ${i} = 0; ${i} < ${count}; ${i}++) {`,
    `    const _k${n} = ${a} + ${i} * ${h};`,
    ...loop.body.map(line => `    ${line}`),
    ...loop.entries.map(e => `    ${e.array}.push(${e.value});`),
    `  }`,
    `}`,
  ];
}

/** What `emitIterateLoop` writes (ticket 2160): every piece is already generated code. */
export interface IterateLoop {
  target: 'js-eval' | 'wgsl';
  /** Unique within the function: names `_s<n>_<k>` (the state), `_i<n>`, `_k<n>`, …. */
  n: number;
  /** Each component's type: a WGSL `f32` or `vec2<f32>`; on JS a number or a `{ re, im }` box. */
  complex: readonly boolean[];
  /** Each component's start. */
  start: readonly string[];
  /** The number of steps as written: `n`, or the length of a fold's list. */
  count: string;
  /** JS: the most steps it runs, `REDUCE_MAX` unless given (ticket 2318). */
  most?: number;
  /** JS: it counts its steps against the stage run's budget (ticket 2599). */
  counted?: boolean;
  /** A fold's counter, the steps taken so far, as `_k<n>`. */
  counter: boolean;
  /** Statements that compute the stopping condition, then the condition, when there is one. */
  done?: { body: readonly string[]; value: string; guards: readonly string[] };
  /** Statements that compute the next state, then each component of it. */
  step: { body: readonly string[]; values: readonly string[]; guards: readonly string[] };
}

/** The name of component `k` of the state an `emitIterateLoop` loop leaves. */
export function iterateStateName(n: number, k: number): string {
  return `_s${n}_${k}`;
}

/**
 * The loop an `iterate`, `orbit` or `fold` runs (ticket 2160), as
 * statements, and the guards it adds. It takes `count` steps, a whole number
 * to within rounding (as `stepCount` reads it), and before each one stops
 * where the condition holds. Past `REDUCE_MAX` steps, or with a count that
 * is not whole, is below 0 or is `NaN`, the value is `NaN` in JS; WGSL has no
 * reliable NaN (D30 §6), so a guard says it is not drawn, as it does
 * where a step was out of its domain. WGSL counts with a `u32`.
 */
export function emitIterateLoop(loop: IterateLoop): { lines: string[]; guards: string[] } {
  const { n } = loop;
  const state = loop.start.map((_, k) => iterateStateName(n, k));
  const next = loop.start.map((_, k) => `_u${n}_${k}`);
  const q = `_q${n}`;
  const steps = `_m${n}`;
  const i = `_i${n}`;
  const counter = `_k${n}`;
  const pad = (lines: readonly string[]) => lines.map(t => `    ${t}`);
  if (loop.target !== 'wgsl') {
    const none = (k: number) => (loop.complex[k] ? '{ re: NaN, im: NaN }' : 'NaN');
    return {
      lines: [
        `let ${state.map((s, k) => `${s} = ${loop.start[k]}`).join(', ')};`,
        `const ${q} = (${loop.count}), ${steps} = Math.round(${q});`,
        `if (${steps} >= 0 && ${steps} <= ${loop.most ?? REDUCE_MAX} && ` +
          `Math.abs(${q} - ${steps}) <= ${LANDS_JS} * Math.max(1, ${steps})${mayStart(loop.counted)}) {`,
        // It may stop early, so what it ran is counted, not what it could have.
        `  let ${i} = 0;`,
        `  for (; ${i} < ${steps}; ${i}++) {`,
        ...(loop.counter ? [`    const ${counter} = ${i};`] : []),
        ...(loop.done ? [...pad(loop.done.body), `    if (${loop.done.value}) break;`] : []),
        ...pad(loop.step.body),
        ...loop.step.values.map((v, k) => `    const ${next[k]} = ${v};`),
        `    ${state.map((s, k) => `${s} = ${next[k]};`).join(' ')}`,
        `  }`,
        ...spend(loop.counted, i),
        `} else {`,
        `  ${state.map((s, k) => `${s} = ${none(k)};`).join(' ')}`,
        `}`,
      ],
      guards: [],
    };
  }
  const inRange = `_in${n}`;
  const ok = `_ok${n}`;
  const count = `_c${n}`;
  const guards = [...(loop.done?.guards ?? []), ...loop.step.guards];
  const guarded = guards.length > 0;
  const and = (gs: readonly string[]) => [...new Set(gs)].join(' && ');
  return {
    lines: [
      ...state.map(
        (s, k) => `var ${s}: ${loop.complex[k] ? 'vec2<f32>' : 'f32'} = ${loop.start[k]};`
      ),
      ...(guarded ? [`var ${ok} = true;`] : []),
      `let ${q} = f32(${loop.count});`,
      `let ${steps} = floor(${q} + 0.5);`,
      `let ${inRange} = ${steps} >= 0.0 && ${steps} <= ${REDUCE_MAX}.0 && ` +
        `abs(${q} - ${steps}) <= ${LANDS_WGSL} * max(1.0, ${steps});`,
      `if (${inRange}) {`,
      `  let ${count} = u32(${steps});`,
      `  for (var ${i} = 0u; ${i} < ${count}; ${i} = ${i} + 1u) {`,
      ...(loop.counter ? [`    let ${counter} = f32(${i});`] : []),
      ...(loop.done
        ? [
            ...pad(loop.done.body),
            ...(loop.done.guards.length > 0
              ? [`    ${ok} = ${ok} && ${and(loop.done.guards)};`]
              : []),
            `    if (${loop.done.value}) {`,
            `      break;`,
            `    }`,
          ]
        : []),
      ...pad(loop.step.body),
      ...loop.step.values.map((v, k) => `    let ${next[k]} = ${v};`),
      ...(loop.step.guards.length > 0 ? [`    ${ok} = ${ok} && ${and(loop.step.guards)};`] : []),
      ...state.map((s, k) => `    ${s} = ${next[k]};`),
      `  }`,
      `}`,
    ],
    guards: guarded ? [inRange, ok] : [inRange],
  };
}
