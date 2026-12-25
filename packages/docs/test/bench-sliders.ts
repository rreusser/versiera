/**
 * What a move of each slider costs on the CPU, and how much of it is math
 * (ticket 2849): every slider of the gallery and the guide is moved on a
 * plot whose GPU does nothing, under V8's profiler. A slider with a long
 * step and a small share of math spends its time in our code around the
 * reader's expression, which is where there is something to gain.
 *
 *   npm run build:libs
 *   npm run bench:sliders --workspace=packages/docs                    # about 3 min
 *   npm run bench:sliders --workspace=packages/docs -- kepler-orbit    # the entries whose slug contains a word
 *
 * `math` is the time in the generated kernels and in the functions of
 * `mathlib` and `mathlib-extended`; `gc` is the garbage collector's. The
 * GPU's own time is the browser harness's (`perf:gestures`). The plot runs
 * from its source, the other packages from `dist`.
 */
import { Session, type Profiler } from 'node:inspector';
import { loadContour } from '@versiera/core/evaluator';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import type { Plot } from '@versiera/plot';
import { corpusFiles } from './corpus-files.js';

interface SliderCell {
  value?: string;
  slider?: { min?: number | string; max?: number | string; step?: number | string };
}

/** What this uses of the plot tests' stub, `packages/plot/test/gpu-stub.ts`. */
interface GpuStub {
  newLog(): object;
  settle(): Promise<unknown>;
  stubPlot(log: object, compile: () => never[], options: object): Plot;
  drawAll(plot: Plot, log: object): void;
}
// By a name the compiler does not follow: the stub reaches into the plot's
// source, which this package's settings do not compile.
const STUB = '../../plot/test/gpu-stub.js';
const { drawAll, newLog, settle, stubPlot } = (await import(STUB)) as GpuStub;

/** A slider is moved for this long, and at least `MIN_STEPS` times. */
const TIME_MS = 250;
const MIN_STEPS = 4;
/** Moves before the timed ones. */
const WARM_UP = 3;
const SHOWN = 40;

const words = process.argv.slice(2);
const quiet = () => ({ ...newLog(), quiet: true });

const session = new Session();
session.connect();
/** The profiler's commands answer before `post` returns. */
function profiled(run: () => void): Profiler.Profile {
  let profile: Profiler.Profile | undefined;
  session.post('Profiler.start');
  run();
  session.post('Profiler.stop', (error, result) => {
    if (error) throw error;
    profile = result.profile;
  });
  return profile!;
}
session.post('Profiler.enable');
session.post('Profiler.setSamplingInterval', { interval: 200 });

/** Microseconds in each function itself, by `name file`. The generated code has no file. */
function selfTimes(profile: Profiler.Profile): Map<string, { us: number; math: boolean }> {
  const frames = new Map(profile.nodes.map(n => [n.id, n.callFrame]));
  const out = new Map<string, { us: number; math: boolean }>();
  profile.samples?.forEach((id, i) => {
    const { functionName, url } = frames.get(id)!;
    if (['(idle)', '(program)', '(root)', 'post'].includes(functionName)) return;
    const generated = url === '' && !functionName.startsWith('(');
    const name = generated
      ? 'generated code'
      : `${functionName || '(anonymous)'} ${url.split('/').slice(-2).join('/')}`.trim();
    const was = out.get(name) ?? { us: 0, math: generated || /\/mathlib(-extended)?\//.test(url) };
    was.us += profile.timeDeltas![i];
    out.set(name, was);
  });
  return out;
}

const row = (cells: readonly string[]) =>
  [cells[0].padStart(8), cells[1].padStart(5), cells[2].padStart(4), ...cells.slice(3)].join('  ');
const rows: { ms: number; math: number; text: string }[] = [];
const functions = new Map<string, number>();

await loadContour();
const libraries = [createExtendedLibrary()];
for (const file of corpusFiles()) {
  if (file.home === 'fixtures') continue;
  if (words.length > 0 && !words.some(w => file.slug.includes(w))) continue;
  const definition = file.load().definition as { cells: SliderCell[] };
  const plot = stubPlot(quiet(), () => [], { libraries, shaders: true });
  plot.set(definition);
  await settle();
  const log = quiet();
  drawAll(plot, log);
  for (const cell of definition.cells) {
    if (!cell.slider || cell.value === undefined) continue;
    const name = cell.value.split(':=')[0].trim();
    const { min, max, step } = cell.slider;
    const [from, to] = [Number(min ?? 0), Number(max ?? 10)];
    let moves = 0;
    const move = () => {
      // Within the middle of the range, a different value each time.
      const v = from + (to - from) * (0.3 + 0.4 * ((moves++ * 0.618) % 1));
      plot.setValue(name, step ? from + Math.round((v - from) / Number(step)) * Number(step) : v);
      drawAll(plot, log);
    };
    for (let i = 0; i < WARM_UP; i++) move();
    const times: number[] = [];
    const profile = profiled(() => {
      const start = performance.now();
      while (times.length < MIN_STEPS || performance.now() - start < TIME_MS) {
        const t = performance.now();
        move();
        times.push(performance.now() - t);
      }
    });
    const ms = times.sort((a, b) => a - b)[times.length >> 1];
    const self = [...selfTimes(profile)].sort((a, b) => b[1].us - a[1].us);
    const total = self.reduce((s, [, f]) => s + f.us, 0) || 1;
    const share = (keep: (name: string, math: boolean) => boolean) =>
      self.reduce((s, [n, f]) => s + (keep(n, f.math) ? f.us : 0), 0) / total;
    for (const [n, f] of self) functions.set(n, (functions.get(n) ?? 0) + (f.us / total) * ms);
    const percent = (v: number) => `${Math.round(100 * v)}%`;
    const math = share((_, m) => m);
    rows.push({
      ms,
      math,
      text: row([
        ms.toFixed(2),
        percent(math),
        percent(share(n => n.startsWith('(garbage'))),
        `${file.slug} ${name}:`,
        self
          .slice(0, 3)
          .map(([n, f]) => `${percent(f.us / total)} ${n}`)
          .join(', '),
      ]),
    });
  }
}

if (rows.length === 0) {
  console.log('no slider in the entries asked for');
  process.exit(1);
}
rows.sort((a, b) => b.ms - a.ms);
const total = rows.reduce((s, r) => s + r.ms, 0);
const slower = (ms: number) => rows.filter(r => r.ms > ms).length;
console.log(row(['ms', 'math', 'gc', 'slider']));
for (const r of rows.slice(0, SHOWN)) console.log(r.text);
console.log(
  `\n${rows.length} sliders, median ${rows[rows.length >> 1].ms.toFixed(2)} ms; ` +
    `${slower(8)} over 8 ms, ${slower(16)} over 16 ms; ` +
    `${Math.round((100 * rows.reduce((s, r) => s + r.ms * r.math, 0)) / total)}% of the time is math`
);
console.log('\nIn each function itself, ms per move, summed over the sliders:');
for (const [n, ms] of [...functions].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
  console.log(`${ms.toFixed(1).padStart(8)}  ${n}`);
}
// A plot's timers would keep the process alive.
process.exit(0);
