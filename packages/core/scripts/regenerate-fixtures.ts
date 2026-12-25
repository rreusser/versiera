/**
 * Write the parser/CAS fixtures in `src/fixtures/data/`.
 *
 *   npx tsx packages/core/scripts/regenerate-fixtures.ts
 *     Regenerate every fixture from its `input` (and `skip`).
 *
 *   npx tsx packages/core/scripts/regenerate-fixtures.ts --create <name> "<input>"
 *     Write a new fixture `<name>.json` (refuses to overwrite one).
 *
 * Every field it writes is checked by a test: `tokens` (tokenize.test),
 * `ast` (parse.test), `output` (serialize.test), `simplified_ast` and
 * `simplified_output` (simplify.test, fixtures.test). Fixtures carry no
 * constraints (ticket 0120).
 *
 * The output is meant to be committed only when the change to a fixture is
 * intended: run it, then read `git diff src/fixtures`.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import * as prettier from 'prettier';
import { tokenize, parse, serialize } from '../src/parser/main.js';
import { simplify, createCASContext } from '../src/cas/main.js';
import { composeRegistry } from '../src/registry/compose-registry.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(__dirname, '../src/fixtures/data');
const context = createCASContext(composeRegistry());

/**
 * Recursively strip hash, numericType, and constraint fields from an AST
 * (the tests strip them from both sides before comparing).
 */
function stripMetadata(obj: unknown): unknown {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(stripMetadata);
  }
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (key === 'hash' || key === 'numericType' || key === 'constraint') {
      continue;
    }
    result[key] = stripMetadata(value);
  }
  return result;
}

function buildFixture(input: string, skip: boolean) {
  const ast = parse(tokenize(input));
  const simplified = simplify(ast, context);
  return {
    skip,
    input,
    tokens: tokenize(input),
    ast: stripMetadata(ast),
    output: serialize(ast),
    simplified_ast: stripMetadata(simplified),
    simplified_output: serialize(simplified),
  };
}

/**
 * JSON.stringify writes -0 as 0, but tape's deepEqual tells them apart and
 * simplify does produce -0 (e.g. `-2i` simplifies to re: -0). Keep it.
 */
const NEGATIVE_ZERO = '__fixture_negative_zero__';
async function toJSON(fixture: unknown): Promise<string> {
  const json = JSON.stringify(
    fixture,
    (_key, value) => (Object.is(value, -0) ? NEGATIVE_ZERO : value),
    2
  );
  // In the repository's layout, so that a regeneration's diff is its changes.
  return prettier.format(json.replaceAll(`"${NEGATIVE_ZERO}"`, '-0'), {
    ...(await prettier.resolveConfig(fixturesDir + '/x.json')),
    parser: 'json',
  });
}

const args = process.argv.slice(2).filter(arg => arg !== '--');

if (args[0] === '--create') {
  if (args.length !== 3) {
    console.error('Usage: regenerate-fixtures.ts --create <name> "<input>"');
    process.exit(1);
  }
  const [, name, input] = args;
  const filename = name.endsWith('.json') ? name : `${name}.json`;
  const fixturePath = join(fixturesDir, filename);
  if (existsSync(fixturePath)) {
    console.error(`${fixturePath} already exists; regenerate instead.`);
    process.exit(1);
  }
  const fixture = buildFixture(input, false);
  writeFileSync(fixturePath, await toJSON(fixture));
  console.log(`Created ${fixturePath}`);
  console.log(`  output:            ${fixture.output}`);
  console.log(`  simplified_output: ${fixture.simplified_output}`);
} else if (args.length === 0) {
  const fixtureFiles = readdirSync(fixturesDir)
    .filter(f => f.endsWith('.json'))
    .sort();

  let errorCount = 0;
  for (const filename of fixtureFiles) {
    const fixturePath = join(fixturesDir, filename);
    try {
      const old = JSON.parse(readFileSync(fixturePath, 'utf8'));
      writeFileSync(fixturePath, await toJSON(buildFixture(old.input, old.skip || false)));
    } catch (error) {
      console.error(`✗ ${filename}:`, error);
      errorCount++;
    }
  }
  console.log(
    `Regenerated ${fixtureFiles.length - errorCount} of ${fixtureFiles.length} fixtures in ${fixturesDir}`
  );
  if (errorCount > 0) process.exit(1);
} else {
  console.error('Usage: regenerate-fixtures.ts [--create <name> "<input>"]');
  process.exit(1);
}
