/**
 * One expression, four ways to its number (ticket 2825): a plot's plan,
 * which is the reference, since it is what a plot draws, and the facade's
 * `compile`, `evaluate` and `evaluate` of `@versiera/core/safe`.
 */

import { readdirSync, readFileSync } from 'node:fs';
import { createMath } from '../../src/api/math.js';
import { createMath as createSafeMath } from '../../src/api/safe.js';
import { symbolId } from '../../src/analysis/symbols.js';
import { catalog } from '../../src/catalog/main.js';
import { compileProgram } from '../../src/compiler/program.js';
import { createEvaluator } from '../../src/evaluator/evaluator.js';
import { collectFreeIdentifiers } from '../../src/parser/free-identifiers.js';
import { parse } from '../../src/parser/parse.js';
import { serialize } from '../../src/parser/serialize.js';
import { tokenize } from '../../src/parser/tokenize.js';
import { composeRegistry } from '../../src/registry/compose-registry.js';
import { generate } from '../fuzz/generate.js';
import { Rng } from '../fuzz/rng.js';

export const registry = composeRegistry([]);

export const WAYS = ['compile', 'evaluate', 'safe', 'closures'] as const;
export type Way = (typeof WAYS)[number];
export type Point = Record<string, number>;
/** A number, or that there is none: an error, whatever it says. */
export type Outcome = number | 'throws';

/** The first point where a way disagrees with the plan. */
export interface Disagreement {
  at: Point;
  plan: Outcome;
  got: Outcome;
}

const VALUES = [-1.7, -1, -0.4, 0, 0.4, 1, 2.5, -4];
const GENERATED = 300;

/** An expression's inputs: its free names that the library does not define (`cos` in `iterate(cos, x, 5)`). */
function inputsOf(source: string): string[] {
  const names = collectFreeIdentifiers(parse(tokenize(source)));
  return [...names].filter(
    name => registry.getConstant(name) === null && registry.getArities(name).length === 0
  );
}

/** The points an expression is evaluated at: each input takes each of `VALUES`, out of step with the others. */
export function pointsOf(source: string): Point[] {
  const names = inputsOf(source);
  if (names.length === 0) return [{}];
  return VALUES.map((_, i) =>
    Object.fromEntries(names.map((name, j) => [name, VALUES[(i + 3 * j) % VALUES.length]]))
  );
}

/** Every function of real arguments, called on names of its own. */
export function realCalls(): string[] {
  const names = registry.getLibraries().flatMap(l => l.operations.map(op => op.name));
  const calls: string[] = [];
  for (const name of new Set(names)) {
    for (const { argTypes } of registry.getAllSignatures(name)) {
      if (!/^\w+$/.test(name) || argTypes.length === 0 || argTypes.some(t => t !== 'real'))
        continue;
      calls.push(`${name}(${['x', 'y', 'z', 'a', 'b', 't'].slice(0, argTypes.length).join(', ')})`);
    }
  }
  return [...new Set(calls)];
}

/**
 * The parser fixtures that are one number: a tuple, a list and a set have
 * no one value for a curve to draw, and a definition or an equation is a
 * statement (`api/tuples.test.ts` and `lists.test.ts` have the first).
 */
function fixtures(): string[] {
  const dir = new URL('../../src/fixtures/data/', import.meta.url);
  const math = createMath();
  return readdirSync(dir)
    .map(f => (JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as { input?: unknown }).input)
    .filter((source): source is string => {
      if (typeof source !== 'string' || /:=|[^<>=!]=[^=]/.test(source)) return false;
      try {
        const at = Object.fromEntries(inputsOf(source).map(name => [name, 1]));
        return typeof math.evaluate<number | number[]>(source, at) === 'number';
      } catch {
        return true;
      }
    });
}

/** The catalog's samples that are one curve, `y = …`. */
function samples(): string[] {
  return catalog(registry).flatMap(({ sample }) => {
    const only = sample?.length === 1 ? sample[0] : undefined;
    const value = typeof only === 'string' ? only : only?.value;
    return value?.startsWith('y = ') ? [value.slice(4)] : [];
  });
}

/** Random expressions, always the same ones. */
function generated(): string[] {
  const rng = new Rng(1);
  return Array.from({ length: GENERATED }, () => serialize(generate(rng, { maxDepth: 3 })));
}

/** What the audit of 2026-12-24 found. */
const FOUND = ['log10(sin(acos(x)))', 'floor(sqrt(x))', 'if(sqrt(x)==2*i,5,6)'];

export function corpus(): string[] {
  return [...new Set([...FOUND, ...fixtures(), ...realCalls(), ...samples(), ...generated()])];
}

/**
 * The number a plot computes, at each point: the expression is a curve's
 * height, and its inputs are definitions the host sets, so none folds.
 */
export function planned(source: string, points: readonly Point[]): Outcome[] {
  const names = Object.keys(points[0]);
  const { value, diagnostics } = compileProgram(
    {
      cells: [
        ...names.map(n => ({ id: n, source: `${n} := ${points[0][n]}`, editable: true })),
        { id: 'value', source: `v_ = (${source})` },
      ],
      axes: ['t_', 'v_'],
      complex: null,
    },
    { registry }
  );
  const error = diagnostics.find(d => d.severity === 'error');
  if (error) {
    // No curve, since no sample is real: `NaN` at each, unless the
    // expression says it is complex (written with `i`, ticket 0274).
    const nan = error.code === 'never-real' && !/(^|[^a-z_])i\b/i.test(source);
    return points.map(() => (nan ? NaN : 'throws'));
  }
  const evaluator = createEvaluator(value, { registry });
  const ranges = { [symbolId('axis:t_')]: [0, 1], [symbolId('axis:v_')]: [-1, 1] } as const;
  return points.map(point => {
    for (const n of names) evaluator.setUniform(symbolId(`def:${n}`), point[n]);
    const [curve] = Object.values(evaluator.run(evaluator.all(), { ranges, samples: 2 }).curves);
    if (!curve) throw new Error(`${source}: the plan draws no curve`);
    return curve.ys[0];
  });
}

const math = createMath();
/** The same generated code, run as closures (ticket 0857). */
const closed = createMath({ unsafeEval: false });
const safe = createSafeMath();

const outcome = (f: () => number): Outcome => {
  try {
    return f();
  } catch {
    return 'throws';
  }
};

function answers(way: Way, source: string, points: readonly Point[]): Outcome[] {
  if (way === 'evaluate') return points.map(p => outcome(() => math.evaluate(source, p)));
  if (way === 'safe') return points.map(p => outcome(() => safe.evaluate(source, p)));
  let f: (values: Point) => number;
  try {
    f = (way === 'closures' ? closed : math).compile(source);
  } catch {
    return points.map(() => 'throws');
  }
  return points.map(p => outcome(() => f(p)));
}

/** Equal, or as near as two orders of the same arithmetic are. */
export function agree(a: Outcome, b: Outcome): boolean {
  if (a === b) return true;
  if (typeof a === 'string' || typeof b === 'string') return false;
  if (Number.isNaN(a) || Number.isNaN(b)) return Number.isNaN(a) && Number.isNaN(b);
  return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
}

/** Where each way first disagrees with the plan, for the ways that do. */
export function disagreements(source: string): Partial<Record<Way, Disagreement>> {
  const points = pointsOf(source);
  const plan = planned(source, points);
  const out: Partial<Record<Way, Disagreement>> = {};
  for (const way of WAYS) {
    const got = answers(way, source, points);
    const k = got.findIndex((v, i) => !agree(plan[i], v));
    if (k >= 0) out[way] = { at: points[k], plan: plan[k], got: got[k] };
  }
  return out;
}
