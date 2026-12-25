/**
 * AST generator for the fuzzer.
 *
 * Produces random numeric-expression ASTs using the seedable
 * {@link Rng}. The grammar is deliberately narrow for the first
 * pass — focused on the surface area where parser/serializer
 * round-trips are most likely to drift:
 *
 *   - real literals (small ints, negatives, decimals)
 *   - identifiers from a small pool
 *   - binary `+ - * / **` (lowered to Sum/Product/Power)
 *   - unary function calls (sin/cos/sqrt/abs/log/exp/...)
 *
 * Complex literals, comparisons, blocks, function defs, and arrays
 * are out of scope here. Add them once the round-trip is stable on
 * the simpler grammar.
 *
 * Depth control. Each `generate` call has a budget that decreases as
 * the tree grows. At leaves (budget 0) only literals and identifiers
 * are produced. Above that, inner-node probability rises with budget,
 * which keeps trees balanced rather than degenerate spines.
 */

import {
  type AST,
  IdentifierNode,
  SumNode,
  ProductNode,
  PowerNode,
  ValueNode,
  CallExpressionNode,
} from '../../src/parser/ast.js';
import { RealValue } from '../../src/values/main.js';
import type { Rng } from './rng.js';

/** Identifier pool the generator draws from. */
const IDENTIFIERS = ['x', 'y', 'z', 'a', 'b', 't'] as const;

/**
 * Unary functions the generator may call. Every name here is in
 * builtin-real, so the resulting ASTs will fold
 * and compile without "unknown function" errors.
 */
const UNARY_FUNCTIONS = [
  'sin',
  'cos',
  'tan',
  'sqrt',
  'abs',
  'exp',
  'log',
  'floor',
  'ceil',
  'sign',
] as const;

export interface GenerateOptions {
  /**
   * Maximum recursion depth. The generator picks deeper nodes with
   * decreasing probability so trees stay balanced rather than long
   * spines. Default: 4 (gives expressions up to ~20-30 nodes).
   */
  readonly maxDepth?: number;

  /**
   * Probability that a literal is a "small integer" (in `[-5, 5]`)
   * versus a more general value. Smaller-int values are easier to
   * eyeball when a fuzz failure surfaces. Default: 0.7.
   */
  readonly smallIntLiteralBias?: number;
}

/**
 * Generate one random AST. The same `seed` + `options` combination
 * always produces the same tree, so a failing fuzz iteration can be
 * reproduced verbatim.
 */
export function generate(rng: Rng, options: GenerateOptions = {}): AST {
  const maxDepth = options.maxDepth ?? 4;
  const smallIntBias = options.smallIntLiteralBias ?? 0.7;
  return genNode(rng, maxDepth, smallIntBias);
}

function genNode(rng: Rng, depth: number, smallIntBias: number): AST {
  // At depth 0, force a leaf. Above that, weight leaves vs inner
  // nodes by the remaining budget — closer to the leaves, leaves
  // are more likely; near the root, inner nodes are more likely.
  if (depth <= 0) return genLeaf(rng, smallIntBias);

  // Six kinds, roughly equal weights. The shapes:
  //   leaf-literal | leaf-identifier
  //   sum (2-4 terms) | product (2-4 factors) | power (2 terms)
  //   call (1 arg)
  // The leaf weights drop as `depth` grows so deep trees aren't all
  // leaves; conversely inner weights drop as `depth` shrinks.
  const leafWeight = 1 + maxDepthMinusBudget(depth) * 2;
  const innerWeight = 1 + depth;

  const kind = rng.weightedChoice(
    ['literal', 'identifier', 'sum', 'product', 'power', 'call'] as const,
    [leafWeight, leafWeight, innerWeight, innerWeight, innerWeight, innerWeight]
  );

  switch (kind) {
    case 'literal':
      return genLiteral(rng, smallIntBias);
    case 'identifier':
      return genIdentifier(rng);
    case 'sum': {
      const n = 2 + rng.int(3); // 2..4 terms
      const terms: AST[] = [];
      for (let i = 0; i < n; i++) terms.push(genNode(rng, depth - 1, smallIntBias));
      return new SumNode(terms);
    }
    case 'product': {
      const n = 2 + rng.int(3); // 2..4 factors
      const factors: AST[] = [];
      for (let i = 0; i < n; i++) factors.push(genNode(rng, depth - 1, smallIntBias));
      return new ProductNode(factors);
    }
    case 'power': {
      // Binary power. Right-associative chains (a**b**c) would be
      // PowerNode([a, b, c]) but those are tricky to fuzz cleanly
      // — sticking to binary for now keeps the round-trip property
      // narrow and reliable.
      const base = genNode(rng, depth - 1, smallIntBias);
      const exponent = genNode(rng, depth - 1, smallIntBias);
      return new PowerNode([base, exponent]);
    }
    case 'call': {
      const name = rng.choice(UNARY_FUNCTIONS);
      const arg = genNode(rng, depth - 1, smallIntBias);
      return new CallExpressionNode(new IdentifierNode(name), [arg]);
    }
  }
}

/**
 * Pseudo-depth used to weight leaves more heavily as we descend.
 * Treats anything below `depth` as "we're already deep" — without
 * tracking the original maxDepth we approximate via `5 - depth`,
 * floored at zero.
 */
function maxDepthMinusBudget(depth: number): number {
  return Math.max(0, 5 - depth);
}

function genLeaf(rng: Rng, smallIntBias: number): AST {
  return rng.bernoulli(0.5) ? genLiteral(rng, smallIntBias) : genIdentifier(rng);
}

function genIdentifier(rng: Rng): IdentifierNode {
  return new IdentifierNode(rng.choice(IDENTIFIERS));
}

function genLiteral(rng: Rng, smallIntBias: number): ValueNode<RealValue> {
  let value: number;
  if (rng.bernoulli(smallIntBias)) {
    // Small integer in [-5, 5]. Skewed slightly toward 0..5 since
    // unary minus in serialized form is itself a separate path the
    // parser exercises.
    value = rng.int(11) - 5;
  } else {
    // General real: a few common shapes that catch more bugs than
    // unbounded Math.random — small decimals, occasional larger
    // magnitudes, negatives.
    const shape = rng.int(4);
    if (shape === 0)
      value = Math.round(rng.uniform() * 200 - 100); // int in [-100, 100]
    else if (shape === 1)
      value = (rng.uniform() - 0.5) * 10; // [-5, 5] decimal
    else if (shape === 2)
      value = (rng.uniform() - 0.5) * 1e-3; // small decimal
    else value = (rng.uniform() - 0.5) * 1e3; // bigger decimal
  }
  return new ValueNode(new RealValue(value));
}
