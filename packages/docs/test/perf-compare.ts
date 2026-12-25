/**
 * Two saved perf results side by side (ticket 2251): each number's median
 * over the runs of A and of B, the difference, and the spread (the wider
 * of the two files' ranges across runs). A difference no larger than the
 * spread is marked noise. Reads the `--json` file of `perf-gestures.ts`,
 * and of the Node benchmarks (ticket 2253: `npm run bench` in
 * packages/core, `npm run bench:planning` here).
 *
 *   npm run perf:compare --workspace=packages/docs -- a.json b.json
 *     --all          list every number, not only those that differ by more than the spread
 *     --filter word  only numbers whose key contains `word`
 *
 * Exits 0 whatever it finds: a difference is for a person to read.
 */
import { readFileSync } from 'node:fs';
import { MACHINE_FIELDS, compareResults, fmt, type ResultFile } from './perf/stats.js';

const argv = process.argv.slice(2);
const at = argv.indexOf('--filter');
const filter = at >= 0 ? argv[at + 1] : undefined;
const files = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--filter');
if (files.length !== 2) {
  console.error('usage: perf-compare.ts a.json b.json [--all] [--filter word]');
  process.exit(2);
}
const ALL = argv.includes('--all');

const load = (path: string): ResultFile => {
  const r = JSON.parse(readFileSync(path, 'utf8')) as ResultFile;
  if (r.version !== 1 || typeof r.metrics !== 'object') {
    throw new Error(
      `${path}: not a perf result (write one with perf-gestures.ts or a bench with --json)`
    );
  }
  return r;
};
const [a, b] = files.map(load);
const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));

console.log(
  `A ${files[0]}: ${show(a.meta.commit)}, ${show(a.meta.date)}, ${show(a.meta.runs)} runs`
);
console.log(
  `B ${files[1]}: ${show(b.meta.commit)}, ${show(b.meta.date)}, ${show(b.meta.runs)} runs`
);
for (const field of MACHINE_FIELDS) {
  if (show(a.meta[field]) !== show(b.meta[field])) {
    console.log(`  differs: ${field}: A ${show(a.meta[field])}; B ${show(b.meta[field])}`);
  }
}

const rows = compareResults(a, b).filter(c => !filter || c.key.includes(filter));
const value = (v: number, unit: string) =>
  // A Node benchmark's number can be a few µs: four decimals below 1 ms.
  unit === 'ms'
    ? `${fmt(v, Math.abs(v) < 1 ? 4 : 2)} ms`
    : unit === 'B'
      ? `${fmt(v, 0)} B`
      : fmt(v, 1);
const width = Math.max(20, ...rows.map(r => r.key.length));
let noise = 0;
for (const r of rows) {
  if (r.verdict === 'noise') noise++;
  if (!ALL && r.verdict === 'noise') continue;
  const pctChange =
    r.a !== 0 && Number.isFinite(r.delta)
      ? ` (${r.delta > 0 ? '+' : ''}${fmt((100 * r.delta) / r.a)}%)`
      : '';
  console.log(
    `${r.key.padEnd(width)}  A ${value(r.a, r.unit).padStart(12)}  B ${value(r.b, r.unit).padStart(12)}  ` +
      `Δ ${Number.isFinite(r.delta) ? value(r.delta, r.unit) : '–'}${pctChange}  spread ${value(r.spread, r.unit)}  ${r.verdict}`
  );
}
console.log(
  `${rows.length} numbers: ${noise} within the spread (noise), ${rows.length - noise} not` +
    (ALL ? '' : '; --all lists every one')
);
