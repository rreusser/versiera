/** The perf harness's numbers (ticket 2251): statistics, the compare, CPU profile summaries. */
import test from 'tape';
import {
  MetricTable,
  compareResults,
  median,
  pct,
  profiledMs,
  topFunctions,
  type CpuProfile,
  type ResultFile,
} from './stats.js';

const result = (metrics: Record<string, number[]>, unit = 'ms'): ResultFile => ({
  version: 1,
  meta: {},
  metrics: Object.fromEntries(Object.entries(metrics).map(([k, runs]) => [k, { unit, runs }])),
  raw: null,
});

test('perf: median and quantiles skip values that are not finite', t => {
  t.equal(median([3, 1, 2]), 2);
  t.equal(median([4, 1, 3, 2]), 2.5);
  t.equal(median([NaN, 5, Infinity]), 5);
  t.ok(Number.isNaN(median([])));
  t.equal(pct([1, 2, 3, 4], 0.95), 4);
  t.equal(pct([1, 2, 3, 4], 0), 1);
  t.end();
});

test('perf: a metric table holds one value per run, NaN where a run had none', t => {
  const table = new MetricTable(3);
  table.set('a', 0, 1);
  table.set('a', 2, 3);
  table.set('b', 1, 4096, 'B');
  t.deepEqual(table.metrics.a.runs.map(String), ['1', 'NaN', '3']);
  t.equal(table.metrics.b.unit, 'B');
  t.end();
});

test('perf: compare marks a difference within the spread as noise', t => {
  const a = result({ wall: [10, 12, 11], draws: [6, 6, 6], gpu: [1, 1.1, 1.05], only: [1, 1, 1] });
  const b = result({ wall: [11.5, 12.5, 10.5], draws: [6, 6, 6], gpu: [2, 2.1, 2.05], new: [2] });
  const by = new Map(compareResults(a, b).map(c => [c.key, c]));
  t.equal(by.get('wall')?.verdict, 'noise', 'medians 11 and 11.5, spread 2');
  t.equal(by.get('wall')?.spread, 2);
  t.equal(by.get('draws')?.verdict, 'noise', 'an equal count is noise, with no spread');
  t.equal(by.get('gpu')?.verdict, 'higher', 'medians 1.05 and 2.05, spread 0.1');
  t.equal(by.get('only')?.verdict, 'only in A');
  t.equal(by.get('new')?.verdict, 'only in B');
  const same = compareResults(a, a);
  t.ok(
    same.every(c => c.verdict === 'noise' || c.verdict === 'only in A'),
    'a file against itself'
  );
  t.end();
});

test('perf: top functions by self time, with the interval to the next sample', t => {
  const frame = (functionName: string, url = '', lineNumber = 0, scriptId = 0) => ({
    functionName,
    url,
    lineNumber,
    columnNumber: 0,
    scriptId,
  });
  const profile: CpuProfile = {
    nodes: [
      { id: 1, callFrame: frame('(root)') },
      { id: 2, callFrame: frame('(idle)') },
      { id: 3, callFrame: frame('contourZero', 'http://x/assets/contour.js', 14, 7) },
      { id: 4, callFrame: frame('', '', 3, 23) },
    ],
    samples: [3, 3, 4, 2, 3],
    timeDeltas: [0, 1000, 2000, 500, 4000],
  };
  const top = topFunctions(profile);
  t.deepEqual(
    top.map(f => [f.name, f.where, f.selfMs]),
    [
      ['contourZero', 'contour.js:15', 3],
      ['(anonymous)', 'no URL, script 23:4', 0.5],
    ],
    'the last sample has no next one; (idle) is left out'
  );
  t.equal(profiledMs(profile), 3.5);
  t.end();
});
