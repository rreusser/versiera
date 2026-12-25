/**
 * Planning over the docs corpus in Node (ticket 2253, epic 2250): every
 * gallery example, guide figure and fixture (`corpusFiles()`) turned into
 * the program input the plot compiles (`corpus-program.ts`), then
 * `compileProgram` and each of its phases that is exported on its own.
 * It lives here, not in `packages/core/bench`, because the corpus and the
 * plot's definition-to-input step are in this package and in plot.
 *
 *   npm run build:libs
 *   npm run bench:planning --workspace=packages/docs                  # a few minutes
 *   npm run bench:planning --workspace=packages/docs -- --json a.json # saved in packages/docs/
 *   npm run bench:planning --workspace=packages/docs -- persistent-homology --all
 *   npm run perf:compare --workspace=packages/docs -- a.json b.json
 *
 * The runner, the options and the result file are `packages/core/bench/harness.ts`.
 * Each phase of each entry is timed on its own (`planning / <slug> /
 * <phase>`, printed with `--all` or when a word selects the entry); the
 * printed `planning / corpus / <phase>` rows are their sums, run by run.
 */
import { composeRegistry, compileProgram, codegenPlan } from '@versiera/core';
import {
  analyze,
  analyzeAndPlan,
  fold,
  parseProgram,
  realCellsOf,
  simplifyProgram,
} from '@versiera/core/analysis';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseOptions,
  runBenchmarks,
  staleBuilds,
  type Benchmark,
  type Total,
} from '../../core/bench/harness.js';
import { corpusFiles } from './corpus-files.js';
import { programInputOf } from './corpus-program.js';

const options = parseOptions(process.argv.slice(2), { minMs: 5 });
// The libraries of the docs site's plots.
const ctx = { registry: composeRegistry([createExtendedLibrary()]) };

const entries = corpusFiles().flatMap(f => {
  try {
    return [{ slug: f.slug, input: programInputOf(f.load()) }];
  } catch {
    return []; // a malformed file fails the corpus test, under its own name
  }
});
type Entry = (typeof entries)[number];

/** Each phase's input for an entry: made once, on first use, outside the timing. */
const made = new Map<string, ReturnType<typeof make>>();
const make = ({ input }: Entry) => {
  const { program, plan } = analyzeAndPlan(input, ctx).value;
  return {
    folded: fold(analyze(input, ctx).value, ctx).value,
    realCells: realCellsOf(input),
    program,
    plan,
  };
};
const prepare = (e: Entry) => {
  let p = made.get(e.slug);
  if (!p) made.set(e.slug, (p = make(e)));
  return p;
};

// Every phase of every entry, timed on its own; the corpus rows are their
// sums, run by run. The entry count is in `meta`, not the key, so a compare
// across a changed corpus still pairs the rows.
type Prepared = ReturnType<typeof make>;
const PHASES: Record<string, (e: Entry, p: Prepared) => unknown> = {
  parseProgram: e => parseProgram(e.input),
  analyze: e => analyze(e.input, ctx),
  simplifyProgram: (_, p) => simplifyProgram(p.folded, ctx, { realCells: p.realCells }),
  codegenPlan: (_, p) => codegenPlan(p.plan, p.program, ctx),
  compileProgram: e => compileProgram(e.input, ctx),
};
const benches = entries.flatMap(e =>
  Object.entries(PHASES).map(
    ([phase, fn]): Benchmark<Prepared> => ({
      name: `planning / ${e.slug} / ${phase}`,
      setup: () => prepare(e),
      fn: p => fn(e, p),
      detail: true,
    })
  )
);
const totals: Total[] = Object.keys(PHASES).map(phase => ({
  name: `planning / corpus / ${phase}`,
  of: entries.map(e => `planning / ${e.slug} / ${phase}`),
}));

// A word that names an entry, not a corpus row, prints its rows without --all.
if (options.words.some(w => !totals.some(t => t.name.includes(w)))) options.all = true;
const packages = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const stale = staleBuilds(
  ['mathlib', 'core', 'mathlib-extended', 'plot'].map(p => join(packages, p))
);
for (const dir of stale) {
  console.log(`warning: ${dir}/src is newer than its dist; run \`npm run build:libs\` first`);
}
runBenchmarks(
  'docs planning bench',
  benches as Benchmark[],
  options,
  {
    entries: entries.length,
    ...(stale.length > 0 ? { staleBuild: true } : {}),
  },
  totals
);
