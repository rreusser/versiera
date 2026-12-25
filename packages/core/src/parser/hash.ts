/**
 * Compute a structural hash of an AST node for identifying equivalent expressions
 *
 * Hash computation strategy:
 * - Depth-first: Child nodes are hashed before their parents
 * - Deterministic: Same structure always produces the same hash
 * - Efficient: Each node is hashed once during construction
 *
 * Hash input format: `${type}|${param1}|${param2}|...|${childHash1}|${childHash2}|...`
 */

import type { AST } from './ast.js';
import type { Value } from '../values/main.js';
import { RealValue, ComplexValue, StringValue, BooleanValue } from '../values/main.js';

/**
 * Nominal type for hash values to prevent accidental misuse
 */
export type Hash = string & { readonly __brand: 'Hash' };

/**
 * FNV-1a 64-bit hash function
 *
 * Uses 64-bit FNV-1a for better collision resistance:
 * - 32-bit (8 hex chars): ~4.3 billion possible values
 * - 64-bit (16 hex chars): ~18 quintillion possible values
 *
 * With birthday paradox, collisions become likely at:
 * - 32-bit: ~65,000 unique expressions
 * - 64-bit: ~5 billion unique expressions
 *
 * @see https://en.wikipedia.org/wiki/Fowler%E2%80%93Noll%E2%80%93Vo_hash_function
 */
export function fnv1a(str: string): Hash {
  // The 64-bit hash as four 16-bit limbs, lowest first, so that each step
  // is number arithmetic: BigInt allocated at every character, and hashing
  // was most of the time spent making nodes (ticket 2501). The prime is
  // 2^40 + 435; the offset basis 0xcbf29ce484222325. Same values as before.
  let h0 = 0x2325;
  let h1 = 0x8422;
  let h2 = 0x9ce4;
  let h3 = 0xcbf2;
  for (let i = 0; i < str.length; i++) {
    h0 ^= str.charCodeAt(i);
    const t0 = h0 * 435;
    const t1 = h1 * 435 + (t0 >>> 16);
    const t2 = h2 * 435 + (h0 << 8) + (t1 >>> 16);
    h3 = (h3 * 435 + (h1 << 8) + (t2 >>> 16)) & 0xffff;
    h0 = t0 & 0xffff;
    h1 = t1 & 0xffff;
    h2 = t2 & 0xffff;
  }
  const hex = (n: number) => n.toString(16).padStart(4, '0');
  return (hex(h3) + hex(h2) + hex(h1) + hex(h0)) as Hash;
}

/**
 * Serialize a value object into a deterministic string for hashing
 */
function serializeValue(value: Value): string {
  if (value instanceof RealValue) {
    return `RealValue|${value.value}`;
  } else if (value instanceof ComplexValue) {
    return `ComplexValue|${value.re}|${value.im}`;
  } else if (value instanceof StringValue) {
    // Escape pipe characters in string values to maintain separator integrity
    return `StringValue|${value.value.replace(/\|/g, '\\|')}`;
  } else if (value instanceof BooleanValue) {
    return `BooleanValue|${value.value}`;
  } else {
    // Fallback for unknown value types
    return `UnknownValue|${JSON.stringify(value)}`;
  }
}

/**
 * Compute a hash string that uniquely identifies the structure of an AST node.
 * Two nodes with the same hash are structurally equivalent (ignoring metadata like numericType and hash itself).
 *
 * This function implements a depth-first hash computation strategy where:
 * 1. Leaf nodes (Identifier, Value) compute their hash from their properties
 * 2. Parent nodes compute their hash from their type + properties + child hashes
 * 3. The hash is deterministic and collision-resistant via FNV-1a
 */
export function computeHash(node: AST): Hash {
  let hashInput: string;

  switch (node.type) {
    case 'Identifier':
      hashInput = `Identifier|${node.name}`;
      break;

    case 'Value':
      hashInput = `Value|${serializeValue(node.value)}`;
      break;

    case 'Sum':
      hashInput = `Sum|${node.terms.map(t => t.hash).join('|')}`;
      break;

    case 'Product':
      hashInput = `Product|${node.factors.map(f => f.hash).join('|')}`;
      break;

    case 'Power':
      hashInput = `Power|${node.terms.map(t => t.hash).join('|')}`;
      break;

    case 'CallExpression':
      hashInput = `CallExpression|${node.callee.hash}|${node.args.map(a => a.hash).join('|')}`;
      break;

    case 'ExpressionStatement':
      hashInput = `ExpressionStatement|${node.expression.hash}`;
      break;

    case 'AssignmentExpression':
      hashInput = `AssignmentExpression|${node.operator}|${node.left.hash}|${node.right.hash}`;
      break;

    case 'ArrayExpression':
      hashInput = `ArrayExpression|${node.elements.map(e => e.hash).join('|')}`;
      break;

    case 'LogicalNot':
      hashInput = `LogicalNot|${node.arg.hash}`;
      break;

    case 'Comparison':
      hashInput = `Comparison|${node.operator}|${node.left.hash}|${node.right.hash}`;
      break;

    case 'LogicalAnd':
      hashInput = `LogicalAnd${node.chain ? '<chain>' : ''}|${node.terms.map(t => t.hash).join('|')}`;
      break;

    case 'LogicalOr':
      hashInput = `LogicalOr|${node.terms.map(t => t.hash).join('|')}`;
      break;

    case 'FunctionDefinition':
      // A pattern parameter's names are part of the definition (ticket 2477).
      hashInput = `FunctionDefinition|${node.name.hash}|${node.params.map(p => p.hash).join('|')}|${node.body.hash}${node.written ? `|${node.written.params.map(p => p.hash).join('|')}` : ''}`;
      break;

    case 'Range':
      hashInput = `Range|${node.start.hash}|${node.end.hash}|${node.step ? node.step.hash : ''}`;
      break;

    // Tuples and collections (D52 §3, D53). Child hashes are fixed-width, so the joins are unambiguous,
    // and order matters: `(1, 2)` and `(2, 1)` differ, as do bindings in
    // another order (the product's order is the written one).
    case 'Destructure':
      hashInput = `Destructure|${node.pattern.hash}|${node.right.hash}`;
      break;
    case 'Index':
      hashInput = `Index|${node.object.hash}|${node.index.hash}`;
      break;
    case 'Tuple':
      hashInput = `Tuple|${node.elements.map(e => e.hash).join('|')}`;
      break;

    // A template's parts are escaped as string values are, then joined
    // with the holes' fixed-width hashes (ticket 0469).
    case 'Template':
      hashInput = `Template|${node.parts.length}|${node.parts
        .map(p => p.replace(/\\/g, '\\\\').replace(/\|/g, '\\|'))
        .join('|')}|${node.holes.map(h => h.hash).join('|')}`;
      break;

    case 'Binding':
      hashInput = node.interval
        ? `Binding|${node.variable.hash}|${node.domain.hash}|interval|${node.interval.openStart ? '<' : '<='}|${node.interval.openEnd ? '<' : '<='}`
        : `Binding|${node.variable.hash}|${node.domain.hash}`;
      break;

    case 'SetBuilder':
      hashInput = `${node.ordered ? 'ListBuilder' : 'SetBuilder'}|${node.element.hash}|${node.bindings.map(b => b.hash).join('|')}${node.clauses ? `|clauses|${node.clauses.map(c => c.hash).join('|')}` : ''}`;
      break;

    // `sum`/`prod` (D53 §6): the operator, the body and the binding (which names `k`), so
    // `sum(k, k in 1..3)` and `sum(j, j in 1..3)` differ, as written.
    case 'Reduce':
      hashInput = `Reduce|${node.operator}|${node.body.hash}|${node.binding.hash}${node.clauses ? `|clauses|${node.clauses.map(c => c.hash).join('|')}` : ''}`;
      break;

    case 'FiniteSet':
      hashInput = `FiniteSet|${node.elements.map(e => e.hash).join('|')}`;
      break;

    default:
      // Exhaustiveness check - TypeScript will error if we miss a case
      const _exhaustive: never = node;
      throw new Error(`Unknown node type: ${(_exhaustive as AST).type}`);
  }

  return fnv1a(hashInput);
}
