/**
 * Property test: printing a tree and parsing the text back keeps it.
 *
 * The generator emits arbitrary ASTs, which the parser may legitimately
 * normalize on first read (e.g. `ValueNode(-49)` as a factor becomes
 * `Product([-1, 49])`, because the parser desugars unary minus, and nested
 * sums flatten). So the generated tree itself is not expected back. Two
 * properties are checked instead (ticket 0247):
 *
 *     ast0 = generate(seed)
 *     ast1 = parse(serialize(ast0))      // parser normalizes
 *     ast2 = parse(serialize(ast1))
 *
 *  1. Same meaning: `ast0` and `ast1` evaluate to the same number at fixed
 *     variable values. This catches a serializer that drops parentheses
 *     the meaning needs (`a / (b * c)` printed as `a / b * c`), which a
 *     string fixed-point check cannot: the wrong text round-trips stably.
 *  2. Same tree: once a tree is in the parser's form, printing and
 *     re-parsing gives it back exactly, compared by structural hash
 *     (`ast2.hash === ast1.hash`). This catches the serializer dropping
 *     factors the parser keeps (`1 * 2` printed as `2`, ticket 0244).
 *
 * The fuzzer runs N iterations with a fixed master seed, deriving a
 * per-iteration seed so any failure can be reproduced standalone.
 *
 * Override knobs (env vars):
 *   FUZZ_SEED        - master seed (default: 1)
 *   FUZZ_ITERATIONS  - how many trees to generate (default: 200)
 *   FUZZ_MAX_DEPTH   - maxDepth passed to the generator (default: 4)
 */

import test from 'tape';
import { Rng } from './rng.js';
import { generate } from './generate.js';
import { parse } from '../../src/parser/parse.js';
import { tokenize } from '../../src/parser/tokenize.js';
import { serialize } from '../../src/parser/serialize.js';
import type { AST } from '../../src/parser/ast.js';

const MASTER_SEED = parseEnvInt('FUZZ_SEED', 1);
const ITERATIONS = parseEnvInt('FUZZ_ITERATIONS', 200);
const MAX_DEPTH = parseEnvInt('FUZZ_MAX_DEPTH', 4);

function parseEnvInt(name: string, fallback: number): number {
  const v = process.env[name];
  if (!v) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`env var ${name} must be a positive integer, got ${v}`);
  }
  return n;
}

/** Variable values for the meaning check: not 0 or 1, and all different. */
const ENV: Record<string, number> = { x: 0.7, y: 1.9, z: -1.3, a: 1.3, b: 2.7, t: 4.1 };

const FUNCTIONS: Record<string, (v: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  sqrt: Math.sqrt,
  abs: Math.abs,
  exp: Math.exp,
  log: Math.log,
  floor: Math.floor,
  ceil: Math.ceil,
  sign: Math.sign,
};

/**
 * A direct evaluator for the generator's grammar. The test evaluates both
 * trees with it, so it checks the printed text, not the compiler.
 *
 * Nested sums and products are flattened before reducing. Printing a
 * nested sum drops its parentheses (`a + (b + c)` prints `a + b + c`) and
 * the parser builds it flat, which is the same sum but would add in a
 * different order. Flattening makes both trees do the same float
 * operations in the same order, so the results must match exactly; a
 * tolerance would hide nothing useful and would still trip on `cos` of a
 * huge argument. The parser's other rewrites are exact in floating
 * point: `-3` becomes `-1 * 3`, and `a / b` becomes `a * b ** -1` on both
 * sides.
 */
function evaluate(node: AST): number {
  switch (node.type) {
    case 'ExpressionStatement':
      return evaluate(node.expression);
    case 'Value':
      return (node.value as { value: number }).value;
    case 'Identifier':
      return ENV[node.name];
    case 'Sum':
      return flatten(node, 'Sum').reduce((acc, t) => acc + evaluate(t), 0);
    case 'Product':
      return flatten(node, 'Product').reduce((acc, f) => acc * evaluate(f), 1);
    case 'Power':
      // Right-associative: a ** b ** c is a ** (b ** c).
      return node.terms.reduceRight((acc, t) => evaluate(t) ** acc, 1);
    case 'CallExpression': {
      const name = (node.callee as { name: string }).name;
      return FUNCTIONS[name](evaluate(node.args[0]));
    }
    default:
      throw new Error(`evaluate: unexpected ${node.type}`);
  }
}

/** The operands of `node`, with nested nodes of the same kind spliced in. */
function flatten(node: AST, kind: 'Sum' | 'Product'): AST[] {
  const children = node.type === 'Sum' ? node.terms : node.type === 'Product' ? node.factors : [];
  return children.flatMap(c => (c.type === kind ? flatten(c, kind) : [c]));
}

/** Exactly equal, with NaN equal to NaN. (`-0` and `0` print alike.) */
function sameValue(u: number, v: number): boolean {
  return u === v || (Number.isNaN(u) && Number.isNaN(v));
}

test(`fuzz - serialize/parse keeps meaning and tree (${ITERATIONS} iterations, master seed=${MASTER_SEED})`, t => {
  // Derive per-iteration seeds from the master seed via a separate
  // RNG. Each iteration gets its own Rng instance so a single
  // failure pinpoints exactly the (master, iteration, derived-seed)
  // triple to reproduce.
  const seedRng = new Rng(MASTER_SEED);

  let failure: string | null = null;

  for (let i = 0; i < ITERATIONS && failure === null; i++) {
    // 2^31 - 1: stay in safe positive-int range for MT19937 seeding.
    const seed = 1 + seedRng.int(2147483646);
    const ast0 = generate(new Rng(seed), { maxDepth: MAX_DEPTH });
    const where = `iteration ${i} (seed=${seed})`;

    let s1: string, s2: string, ast1: AST, ast2: AST;
    try {
      s1 = serialize(ast0);
      ast1 = parse(tokenize(s1));
      s2 = serialize(ast1);
      ast2 = parse(tokenize(s2));
    } catch (err) {
      // Any error in the pipeline is a failure: every generated tree
      // must print as text that parses.
      const message = err instanceof Error ? err.message : String(err);
      failure = `${where} threw: ${message}\n  printed: ${serialize(ast0)}`;
      break;
    }

    const v0 = evaluate(ast0);
    const v1 = evaluate(ast1);
    if (!sameValue(v0, v1)) {
      failure = `${where} changed meaning:\n  printed: ${s1}\n  tree: ${v0}, re-parsed: ${v1}`;
    } else if (ast2.hash !== ast1.hash) {
      failure = `${where} is not the same tree after a round trip:\n  printed: ${s2}\n  re-printed: ${serialize(ast2)}`;
    }
  }

  if (failure !== null) {
    t.fail(
      `fuzz failure on ${failure}\n` +
        `  reproduce: FUZZ_SEED=${MASTER_SEED} FUZZ_ITERATIONS=${ITERATIONS} FUZZ_MAX_DEPTH=${MAX_DEPTH}`
    );
  } else {
    t.pass(`all ${ITERATIONS} iterations kept their meaning and tree`);
  }
  t.end();
});

test('fuzz - same seed produces same AST (reproducibility)', t => {
  // Sanity check that the seedable PRNG / generator pair is actually
  // deterministic. Without this, fuzz failures wouldn't reproduce.
  const seed = 12345;
  const a = generate(new Rng(seed), { maxDepth: 4 });
  const b = generate(new Rng(seed), { maxDepth: 4 });
  t.equal(serialize(a), serialize(b), 'same seed → identical serialization');
  t.end();
});

test('fuzz - different seeds produce different ASTs (diversity)', t => {
  // Loose check that the generator isn't accidentally collapsing
  // to a single tree shape. With 10 seeds we'd expect at least
  // several distinct serializations.
  const distinct = new Set<string>();
  for (let seed = 1; seed <= 10; seed++) {
    distinct.add(serialize(generate(new Rng(seed), { maxDepth: 4 })));
  }
  t.ok(distinct.size >= 5, `at least 5 distinct trees from 10 seeds (got ${distinct.size})`);
  t.end();
});
