/**
 * Property test: `simplify` is idempotent — simplify(simplify(x)) ≡
 * simplify(x) up to canonical text equality.
 *
 * The simplifier's own driver loops "up to 10 passes until no
 * changes detected" (cas/simplify.ts). If that convergence
 * check is correct, a second `simplify` call on an already-simplified
 * AST must produce structurally identical output. Anything else means
 * either:
 *   - a fold pass mutates the tree on a no-op iteration (false
 *     "changed" signal that won't terminate on real inputs); or
 *   - the convergence check terminates early while a later pass
 *     would still rewrite — the user has to call simplify twice to
 *     reach the actual fixed point.
 *
 * Both are real bugs the property surfaces cheaply.
 *
 * As with the round-trip fuzzer, we parse-normalize the generated AST
 * before the first simplify call so the input always sits in a shape
 * the simplifier was designed for (the generator emits singleton
 * Sum / Product wrappers etc. that the parser never produces).
 *
 * Equality is via `serialize` because the simplifier attaches mutable
 * `numericType` / `constraint` annotations that aren't part of the
 * semantic content.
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
import { simplify } from '../../src/cas/simplify.js';
import { createCASContext } from '../../src/cas/context.js';
import { composeRegistry } from '../../src/registry/compose-registry.js';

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

test(`fuzz - simplify is idempotent (${ITERATIONS} iterations, master seed=${MASTER_SEED})`, t => {
  const registry = composeRegistry();
  const context = createCASContext(registry);

  const seedRng = new Rng(MASTER_SEED);

  let firstFailureSeed: number | null = null;
  let firstFailureContext: { iter: number; input: string; first: string; second: string } | null =
    null;

  for (let i = 0; i < ITERATIONS; i++) {
    const seed = 1 + seedRng.int(2147483646);
    const rng = new Rng(seed);
    const ast = generate(rng, { maxDepth: MAX_DEPTH });

    let inputText: string;
    let first: string;
    let second: string;
    try {
      // Parse-normalize the generator output so the simplifier sees
      // the same shapes a real user expression would have.
      const s1 = serialize(ast);
      inputText = s1;
      const normalized = parse(tokenize(s1));
      const s1Simplified = simplify(normalized, context);
      first = serialize(s1Simplified);
      const s2Simplified = simplify(s1Simplified, context);
      second = serialize(s2Simplified);
    } catch (err) {
      if (firstFailureSeed === null) {
        firstFailureSeed = seed;
        firstFailureContext = {
          iter: i,
          input: serialize(ast),
          first: `<threw: ${err instanceof Error ? err.message : String(err)}>`,
          second: '',
        };
      }
      continue;
    }

    if (first !== second) {
      if (firstFailureSeed === null) {
        firstFailureSeed = seed;
        firstFailureContext = { iter: i, input: inputText, first, second };
      }
    }
  }

  if (firstFailureSeed !== null && firstFailureContext !== null) {
    t.fail(
      `fuzz failure on iteration ${firstFailureContext.iter} (seed=${firstFailureSeed}):\n` +
        `  input:   ${firstFailureContext.input}\n` +
        `  first:   ${firstFailureContext.first}\n` +
        `  second:  ${firstFailureContext.second}\n` +
        `  reproduce: FUZZ_SEED=${MASTER_SEED} FUZZ_ITERATIONS=${firstFailureContext.iter + 1} npm test`
    );
  } else {
    t.pass(`all ${ITERATIONS} iterations reached a simplify fixed point in one call`);
  }
  t.end();
});
