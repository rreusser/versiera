/**
 * Phase 6: rate (docs/compiler.md §2.6, ADR D29, D25 as amended).
 *
 * Gives every node of the typed IR the rate at which its value changes:
 *
 *   constant < uniform < sample
 *
 * - `constant`: known at compile time; folds (D25 amendment: literals are
 *   constants, not uniforms).
 * - `uniform`: one value per draw; changes when a slider or host value
 *   changes. `reads` lists those sources, so `setValue('a', …)` knows what
 *   to re-run.
 * - `sample`: one value per sample over `axes`. `reads` is kept here too,
 *   so a curve knows which sliders make it resample.
 *
 * A node's rate is the join of its children's rates (the maximum kind,
 * the union of `reads` and of `axes`), so the phase is monotone by
 * construction. Library calls join their arguments: library functions are
 * assumed pure (O9).
 *
 * Leaves:
 *
 *   literal, library constant          constant
 *   axis                               sample over [axis]
 *   a comprehension's binding (`bound`) sample over [bound]
 *   a sum's index (`bound`)            sample over [bound]; the `reduce`
 *                                      node drops it (D53 §6)
 *   host value                         uniform, reads [host]
 *   ref to a definition with `slider`  uniform, reads [def]
 *   ref to any other definition        the rate of its body
 *
 * The slider flag is an input (`CellInput.slider`, carried on the
 * definition symbol), never inferred from the right-hand side. A slider's
 * own body is a literal and so constant; the *reference* is uniform. That
 * is what makes `setValue` an upload rather than a recompile.
 *
 * This replaces the binary compile-time/runtime split of
 * `planner/analysis/evaluation-context.ts` for the new pipeline (the old
 * one is deleted with the old pipeline, ticket 0060).
 *
 * No diagnostics of its own (the slider-shape check is in `resolve`).
 */

import type { PhaseResult } from './input.js';
import type { Node, Program } from './ir.js';
import { mapAnnotate } from './ir.js';
import type { SymbolId, SymbolTable } from './symbols.js';
import type { Typed } from './type.js';

export type Rate =
  | { kind: 'constant' }
  /** Sliders and host values read, sorted. */
  | { kind: 'uniform'; reads: readonly SymbolId[] }
  /**
   * Axes sampled over and sliders/host values read, each sorted. A set's
   * parameters (`bound` symbols) are sampled over like axes.
   */
  | { kind: 'sample'; axes: readonly SymbolId[]; reads: readonly SymbolId[] };

export type RateKind = Rate['kind'];

export interface Rated extends Typed {
  rate: Rate;
}

/** The order of rate kinds: a higher rank changes more often. */
export const RATE_RANK: Readonly<Record<RateKind, number>> = {
  constant: 0,
  uniform: 1,
  sample: 2,
};

export const CONSTANT: Rate = Object.freeze({ kind: 'constant' });

/** The rate of a uniform that reads `reads`. */
export function uniformRate(reads: readonly SymbolId[]): Rate {
  return { kind: 'uniform', reads: sortedUnique(reads) };
}

/** The rate of a value sampled over `axes`, reading `reads`. */
export function sampleRate(axes: readonly SymbolId[], reads: readonly SymbolId[] = []): Rate {
  return { kind: 'sample', axes: sortedUnique(axes), reads: sortedUnique(reads) };
}

/** The axes a rate samples over (none unless `sample`). */
export function axesOf(rate: Rate): readonly SymbolId[] {
  return rate.kind === 'sample' ? rate.axes : [];
}

/** The sliders and host values a rate reads (none if `constant`). */
export function readsOf(rate: Rate): readonly SymbolId[] {
  return rate.kind === 'constant' ? [] : rate.reads;
}

/**
 * The join of rates: the maximum kind, with the union of `reads` and of
 * `axes`. The join of no rates is `constant`.
 */
export function joinRates(rates: readonly Rate[]): Rate {
  let kind: RateKind = 'constant';
  const axes: SymbolId[] = [];
  const reads: SymbolId[] = [];
  for (const r of rates) {
    if (RATE_RANK[r.kind] > RATE_RANK[kind]) kind = r.kind;
    axes.push(...axesOf(r));
    reads.push(...readsOf(r));
  }
  switch (kind) {
    case 'constant':
      return CONSTANT;
    case 'uniform':
      return uniformRate(reads);
    case 'sample':
      return sampleRate(axes, reads);
  }
}

/**
 * Whether `a` is at least `b`: a kind no lower, and a superset of its
 * axes and reads. The phase guarantees `rateAtLeast(node, child)` for
 * every child.
 */
export function rateAtLeast(a: Rate, b: Rate): boolean {
  if (RATE_RANK[a.kind] < RATE_RANK[b.kind]) return false;
  const has = (xs: readonly SymbolId[], ys: readonly SymbolId[]) => ys.every(y => xs.includes(y));
  return has(axesOf(a), axesOf(b)) && has(readsOf(a), readsOf(b));
}

export function inferRates(program: Program<Typed>): PhaseResult<Program<Rated>> {
  const { symbols } = program;
  const value = mapAnnotate<Typed, { rate: Rate }>(program, (node, kids, definition) => ({
    rate: rateOf(node, kids, symbols, definition),
  }));
  return { value, diagnostics: [] };
}

/**
 * The rate of one node from its rated children: the per-node rule the
 * phase applies everywhere. Exported so a later phase that synthesizes a
 * node (drawable's `left − right`, ticket 0267) rates it by the same rule.
 */
export function rateOf(
  node: Node<Typed>,
  kids: readonly Node<Rated>[],
  symbols: SymbolTable,
  definition: (symbol: SymbolId) => Node<Rated> | undefined
): Rate {
  if (node.op === 'ref') return refRate(node.symbol, symbols, definition);
  if (node.op === 'literal') return CONSTANT;
  if (node.op === 'reduce') {
    // D53 §6: the body's rate without the index, joined with the ends'.
    // A sum over a slider's range is uniform; over constants, constant.
    const body = kids[kids.length - 1].ann.rate;
    const inner = body.kind === 'sample' ? withoutAxis(body, node.symbol) : body;
    return joinRates([...kids.slice(0, -1).map(k => k.ann.rate), inner]);
  }
  if (node.op === 'flow') {
    // Ticket 1347: the field's rate without the moving state, joined with
    // the start's and the time's. Never folded: integrated when it runs,
    // so a flow of constants is uniform, computed once.
    let rate = joinRates(kids.map(k => k.ann.rate));
    for (const s of node.state) if (rate.kind === 'sample') rate = withoutAxis(rate, s);
    return rate.kind === 'constant' ? uniformRate([]) : rate;
  }
  if (node.op === 'iterate') {
    // Ticket 2160: the children's rate without the state and the counter,
    // which the loop binds. A count that follows a slider is uniform, as
    // a sum's range is; an iterate of constants folds.
    let rate = joinRates(kids.map(k => k.ann.rate));
    for (const s of [...node.state, ...(node.counter ? [node.counter] : [])]) {
      if (rate.kind === 'sample') rate = withoutAxis(rate, s);
    }
    return rate;
  }
  return joinRates(kids.map(k => k.ann.rate));
}

/** `rate` with `axis` no longer sampled over: uniform or constant when it was the last. */
function withoutAxis(rate: Extract<Rate, { kind: 'sample' }>, axis: SymbolId): Rate {
  const axes = rate.axes.filter(a => a !== axis);
  if (axes.length > 0) return sampleRate(axes, rate.reads);
  return rate.reads.length > 0 ? uniformRate(rate.reads) : CONSTANT;
}

function refRate(
  symbol: SymbolId,
  symbols: SymbolTable,
  definition: (symbol: SymbolId) => Node<Rated> | undefined
): Rate {
  const s = symbols.get(symbol);
  switch (s.kind) {
    case 'library-constant':
      return CONSTANT;
    case 'axis':
    case 'bound': // a set's parameter is per-sample, like an axis
      return sampleRate([symbol]);
    case 'host':
    case 'fit': // a fitted number (ticket 1982): the viewer writes it
      return uniformRate([symbol]);
    case 'definition': {
      if (s.slider) return uniformRate([symbol]);
      const body = definition(symbol);
      // `type` drops every definition that failed, and every cell reading
      // one, so a surviving ref always has its body.
      if (!body) throw new Error(`rate: no body for ${symbol}`);
      return body.ann.rate;
    }
    default:
      // `elaborate` never leaves a ref to any other kind.
      throw new Error(`rate: no rate for a ref to ${symbol}`);
  }
}

function sortedUnique(ids: readonly SymbolId[]): readonly SymbolId[] {
  return [...new Set(ids)].sort();
}
