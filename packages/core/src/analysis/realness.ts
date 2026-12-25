/**
 * Realness (ADR D30 §2, §4; ticket 0213): whether a typed node's value
 * can be drawn by a real drawing, and the per-sample test that decides
 * which samples are drawn.
 *
 * Realness is derived, never stored: a function of a node's `type`, its
 * `constraint` and its children (through definitions).
 *
 * | Realness     | Meaning                                                              |
 * | ------------ | -------------------------------------------------------------------- |
 * | `real`       | type `real` (or `boolean`, which a real drawing reads as 0 or 1)      |
 * | `never-real` | the constraint's imaginary range excludes 0                           |
 * | `partial`    | type `complex`, built from real inputs only: every source of          |
 * |              | non-realness is a call on real arguments that may leave its domain    |
 * | `complex`    | depends on a genuinely complex input (an imaginary literal, the       |
 * |              | view's complex variable, a complex definition)                        |
 *
 * A real drawing (explicit curve, implicit curve, scalar field, a
 * parametric curve's coordinates) accepts `real` and `partial`. For a
 * `partial` value it draws a sample only where the value is real by
 * `isRealSample`, and marks every other sample **not drawn**: `NaN` on
 * the CPU, `NOT_DRAWN_WGSL` in a shader (WGSL has no reliable `NaN`,
 * D30 §6). That marker is the one way a real drawing leaves a sample out.
 */

import {
  type Range,
  describeRealDomain,
  formatRange,
  rangeWithin,
  type OperationRegistry,
} from '@versiera/mathlib';
import type { Node, NodeId } from './ir.js';
import { children, longChain, walkNodes } from './ir.js';
import type { SymbolId, SymbolTable } from './symbols.js';
import type { Typed } from './type.js';
import { REALNESS_TOLERANCE } from '../values/realness.js';

export type Realness = 'real' | 'never-real' | 'partial' | 'complex';

// The per-sample test lives with the values so that the CAS's literal
// comparison (ticket 0575) reads realness as a drawing does.
export { REALNESS_TOLERANCE, isRealSample, realSample } from '../values/realness.js';
/**
 * JavaScript source for the same test on a lowered complex value `w`
 * (a `{ re, im }` object, or a plain number), as an expression. Codegen
 * emits it at the root of every real drawing whose value is complex-typed.
 */
export function jsRealSample(w: string): string {
  const tau = REALNESS_TOLERANCE.js;
  return (
    `(typeof ${w} === 'number' ? ${w} : ` +
    `Number.isFinite(${w}.re) && Math.abs(${w}.im) <= ${tau} * Math.abs(${w}.re) ? ${w}.re : NaN)`
  );
}

/**
 * The WGSL not-drawn marker: the largest f32. A real field's renderer
 * already leaves out a sample whose magnitude is not below 3e38 (as it
 * does a non-finite one), in its range pass and in its draw.
 */
export const NOT_DRAWN_WGSL = '3.4028234e38';

/** WGSL source for the per-sample test on a `vec2<f32>` value `w`, as an expression. */
export function wgslRealSample(w: string): string {
  const tau = REALNESS_TOLERANCE.wgsl;
  return `select(${NOT_DRAWN_WGSL}, ${w}.x, abs(${w}.y) <= ${tau} * abs(${w}.x) && abs(${w}.x) < ${NOT_DRAWN_WGSL})`;
}

/** Reads what realness needs from the program. */
export interface RealnessContext {
  symbols: SymbolTable;
  /** A definition's body, for a `ref`. */
  definition: (symbol: SymbolId) => Node<Typed> | undefined;
  /**
   * What was found at each node, kept from one question to the next: for a
   * caller that asks about many nodes of a program that does not change.
   */
  known?: Map<NodeId, boolean>;
}

/** The imaginary range excludes 0. */
function excludesZero(r: Range): boolean {
  const { min, max } = r;
  if (Number.isNaN(min.value) || Number.isNaN(max.value)) return false;
  return (
    min.value > 0 ||
    max.value < 0 ||
    (min.value === 0 && !min.inclusive) ||
    (max.value === 0 && !max.inclusive)
  );
}

/** A node's realness (D30 §2). */
export function realnessOf(node: Node<Typed>, ctx: RealnessContext): Realness {
  if (node.ann.type !== 'complex') return 'real';
  const c = node.ann.constraint;
  if (c && excludesZero(c.imag)) return 'never-real';
  const memo = ctx.known ?? new Map<NodeId, boolean>();
  const unknown = (s: SymbolId) => {
    const body = ctx.definition(s);
    return body && memo.has(body.id) ? undefined : body;
  };
  for (const body of longChain(node, unknown)) genuinelyComplex(body, ctx, memo);
  return genuinelyComplex(node, ctx, memo) ? 'complex' : 'partial';
}

/**
 * Whether a complex-typed node depends on a genuinely complex input. A
 * real-typed node contributes no non-realness, whatever is below it
 * (`abs(z)` is real).
 */
function genuinelyComplex(
  node: Node<Typed>,
  ctx: RealnessContext,
  memo: Map<NodeId, boolean>
): boolean {
  if (node.ann.type !== 'complex') return false;
  const known = memo.get(node.id);
  if (known !== undefined) return known;
  memo.set(node.id, false);
  let out: boolean;
  if (node.op === 'literal') {
    out = true;
  } else if (node.op === 'ref') {
    const s = ctx.symbols.get(node.symbol);
    if (s.kind === 'library-constant') out = true;
    // An iterated state (ticket 2160) is complex only through its start
    // and its step, which are the `iterate` node's own children: a step
    // that may leave ℝ makes the state partial, as `f(f(x))` written out
    // is (ticket 2387).
    else if (s.kind === 'bound' && s.iterate !== undefined) out = false;
    else {
      const body = ctx.definition(node.symbol);
      out = body === undefined ? true : genuinelyComplex(body, ctx, memo);
    }
  } else {
    out = children(node).some(c => genuinelyComplex(c, ctx, memo));
  }
  memo.set(node.id, out);
  return out;
}

/**
 * May have no value (D45 B2, ticket 1061): a missing last value of `if`
 * (a member with `origin.missing`) is below `node`, through definitions,
 * and nothing discards it. A derived fact beside realness, never stored.
 * "No value" is absorbing: every number computed from it has none. A
 * boolean always has one (a comparison with no value is false, D36 M5),
 * so a condition never passes it on, and the branch a condition does not
 * take is discarded only where it runs: statically, it is still below.
 */
export function partiallyDefined<A>(
  node: Node<A>,
  definition: (symbol: SymbolId) => Node<A> | undefined
): boolean {
  return missingBranches(node, definition).length > 0;
}

/** The missing last values that leave `node` without a value (`partiallyDefined`), in tree order. */
export function missingBranches<A>(
  node: Node<A>,
  definition: (symbol: SymbolId) => Node<A> | undefined
): Node<A>[] {
  const out: Node<A>[] = [];
  walkNodes(node, n => {
    if (!n.origin.missing) return valueFrom(n, definition);
    out.push(n);
    return undefined;
  });
  return out;
}

/**
 * The first of `missingBranches` for many nodes of one program, each node
 * walked once (ticket 2735): a walk that finds none has answered for every
 * node it visited, and a later walk stops at those. The terms of the n
 * sums of `[ sum(L[j], j in 0..k) : k in 0..n - 1 ]` are one node, a pick
 * of n members, and asking each sum alone walked it n times.
 */
export function firstMissingIn<A>(): (
  node: Node<A>,
  definition: (symbol: SymbolId) => Node<A> | undefined
) => Node<A> | undefined {
  const none = new Set<NodeId>();
  return (node, definition) => {
    let found: Node<A> | undefined;
    const seen = new Set<NodeId>();
    walkNodes(
      node,
      n => {
        if (found || none.has(n.id)) return undefined;
        if (!n.origin.missing) return valueFrom(n, definition);
        found = n;
        return undefined;
      },
      seen
    );
    if (!found) for (const id of seen) none.add(id);
    return found;
  };
}

/**
 * `partiallyDefined` for many nodes of one program, keeping the answer of
 * each definition, so a long chain of them is walked once (ticket 2604).
 * With `marks`, whether the node has its value from one `marks` names.
 *
 * A walk that finds nothing has answered for every name it read, and
 * keeps those answers too (ticket 2734): the chain is walked once in
 * whatever order its links are asked about, and from a node that is not
 * a name.
 */
export function partiallyDefinedIn<A>(
  definition: (symbol: SymbolId) => Node<A> | undefined,
  marks: (node: Node<A>) => boolean = n => n.origin.missing === true
): (node: Node<A>) => boolean {
  const known = new Map<SymbolId, boolean>();
  return node => {
    if (node.op === 'ref' && known.has(node.symbol)) return known.get(node.symbol)!;
    let found = false;
    const read: SymbolId[] = [];
    walkNodes(node, n => {
      if (found) return undefined;
      found = marks(n) || (n.op === 'ref' && known.get(n.symbol) === true);
      if (found || (n.op === 'ref' && known.has(n.symbol))) return undefined;
      if (n.op === 'ref') read.push(n.symbol);
      return valueFrom(n, definition);
    });
    if (!found) for (const symbol of read) known.set(symbol, false);
    else if (node.op === 'ref') known.set(node.symbol, true);
    return found;
  };
}

/** The nodes `n` has its value from, so that it has none where they have none. */
function valueFrom<A>(
  n: Node<A>,
  definition: (symbol: SymbolId) => Node<A> | undefined
): readonly Node<A>[] | undefined {
  if ((n.ann as Partial<Typed>).type === 'boolean') return undefined;
  switch (n.op) {
    case 'compare':
    case 'and':
    case 'or':
    case 'not':
      return undefined;
    case 'ref': {
      const body = definition(n.symbol);
      return body && [body];
    }
    case 'pick': {
      // A condition as the index has a value; a number may not.
      const [index, ...members] = n.terms;
      return !n.origin.conditional && (index.ann as Partial<Typed>).type !== 'boolean'
        ? n.terms
        : members;
    }
    default:
      return children(n);
  }
}

/**
 * The sources of non-realness under a `partial` node (D30 §7): each
 * complex-typed call or operator whose arguments are all real, in tree
 * order, through definitions, without repeats.
 */
export function nonRealSources(node: Node<Typed>, ctx: RealnessContext): Node<Typed>[] {
  const out: Node<Typed>[] = [];
  walkNodes(node, n => {
    if (n.ann.type !== 'complex') return undefined;
    if (n.op === 'ref') {
      const body = ctx.definition(n.symbol);
      return body && [body];
    }
    const kids = children(n);
    // A list computes nothing (ticket 2736): never a source itself.
    if (n.op === 'list') return kids;
    if (kids.length > 0 && kids.every(k => k.ann.type !== 'complex')) {
      out.push(n);
      return undefined;
    }
    return kids;
  });
  return out;
}

/**
 * The nodes under `node` that read a `partial` argument in ℝ (D30 P3,
 * `Typed.project`, ticket 0211): a function with no complex signature
 * (`asin(sqrt(x))`), or an ordering (`sqrt(x) > 1`). In tree order,
 * through definitions, without repeats.
 */
export function projections(node: Node<Typed>, ctx: RealnessContext): Node<Typed>[] {
  const out: Node<Typed>[] = [];
  walkNodes(node, n => {
    if (n.op === 'ref') {
      const body = ctx.definition(n.symbol);
      return body && [body];
    }
    if (n.ann.project && n.ann.project.length > 0) out.push(n);
    return children(n);
  });
  return out;
}

/**
 * Why a source may not be real, for the drawing's `info` (D30 §7):
 * "`sqrt(x)` is not real where its argument is outside [0, ∞)". The
 * domain comes from the real signature of the same name, when it
 * declares one. In a cell computed in ℝ (`inReal`, ADR D30 §5, ticket
 * 0212) the same facts are worded for ℝ: "`sqrt(x)` is undefined in ℝ
 * where its argument is outside [0, ∞)".
 */
export function nonRealPhrase(
  text: string,
  name: string | undefined,
  args: readonly Node<Typed>[],
  registry: OperationRegistry,
  inReal = false
): string {
  const notReal = inReal ? 'is undefined in ℝ' : 'is not real';
  const realOnly = inReal ? 'is defined in ℝ only' : 'is real only';
  if (name !== undefined) {
    const real = registry
      .getAllSignatures(name)
      .find(
        s =>
          s.returnType === 'real' &&
          s.argTypes.length === args.length &&
          s.argTypes.every(t => t === 'real')
      );
    const domain = real?.realDomain;
    if (domain?.args && domain.args.length === 1) {
      const r = domain.args[0];
      const whole = args[0]?.ann.constraint?.real;
      if (!whole || !rangeWithin(whole, r)) {
        return `\`${text}\` ${notReal} where its argument is outside ${formatRange(r)}`;
      }
    }
    if (domain) {
      const where = describeRealDomain(domain, args.length);
      return domain.description
        ? `\`${text}\` ${realOnly} for ${where}`
        : `\`${text}\` ${realOnly} on ${where}`;
    }
  }
  return inReal ? `\`${text}\` may be undefined in ℝ` : `\`${text}\` may not be real`;
}
