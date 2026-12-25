/** Ticket 2857: a slider's `transform`, the function its track is even in. */
import test from 'tape';
import { createMath } from '@versiera/core';
import { sliderScale, transformSource } from '../src/declarative/slider-transform.js';
import { parsePlotSpec } from '../src/declarative/spec.js';
import { makePlot } from './make-plot.js';
import './renderers.js';

const math = createMath();
const compile = (source: string) => math.compile(source);
const scaleOf = (transform: string, min: number, max: number, name = 'k') => {
  const made = sliderScale(compile, transform, name, min, max);
  if ('problem' in made) throw new Error(made.problem);
  return made.scale;
};
const problemOf = (transform: string, min: number, max: number) => {
  const made = sliderScale(compile, transform, 'k', min, max);
  return 'problem' in made ? made.problem : '';
};
const near = (a: number, b: number, eps = 1e-9) =>
  Math.abs(a - b) <= eps * Math.max(1, Math.abs(b));

test('2857: a function name is called on the slider; an expression is kept', t => {
  t.equal(transformSource('log', 'k'), 'log(k)');
  t.equal(transformSource(' sqrt ', 'k'), 'sqrt(k)');
  t.equal(transformSource('k^3', 'k'), 'k^3');
  t.equal(transformSource('k', 'k'), 'k', 'the name alone is the linear slider');
  t.end();
});

test('2857: log puts every decade the same length apart, and inverts exactly', t => {
  const s = scaleOf('log', 20, 20000);
  t.ok(
    near(s.min, Math.log(20)) && near(s.max, Math.log(20000)),
    'the track runs from log(min) to log(max)'
  );
  const middle = s.from((s.min + s.max) / 2);
  t.ok(near(middle, Math.sqrt(20 * 20000)), `the middle is the geometric mean: ${middle}`);
  t.equal(s.from(s.min - 1), 20, 'a position before the track is min');
  t.equal(s.from(s.max + 1), 20000, 'and one after it max');
  const same = scaleOf('log(k)', 20, 20000);
  t.ok(near(same.from(same.to(300)), 300), 'written as an expression it is the same scale');
  t.end();
});

test('2857: a function with no known inverse is solved numerically', t => {
  for (const [transform, lo, hi] of [
    ['k^3 + k', -2, 3],
    ['k^3', -2, 3], // a flat slope at 0
    ['atan(k)', -50, 50],
    ['-k^2', 0.5, 4], // decreasing
    ['log(k) + k / 100', 1, 1e6],
  ] as const) {
    const s = scaleOf(transform, lo, hi);
    t.ok(s.min < s.max, `${transform}: the track has a length`);
    let worst = 0;
    for (let j = 0; j <= 50; j++) {
      const x = lo + ((hi - lo) * j) / 50;
      worst = Math.max(worst, Math.abs(s.from(s.to(x)) - x) / Math.max(1, Math.abs(x)));
    }
    // Far finer than a track's pixels; where the slope vanishes no solver does better.
    t.ok(worst < 1e-6, `${transform}: from(to(x)) is x over the range (worst ${worst})`);
  }
  t.end();
});

test('2857: a transform that cannot place every value is a problem that says why', t => {
  t.match(problemOf('log', 0, 10), /not a real number at k = 0/, 'log at 0');
  t.match(problemOf('log', -1, 10), /not a real number at k = -1/, 'log below 0');
  t.match(problemOf('k^2', -1, 1), /must increase, or decrease/, 'not one way');
  t.match(problemOf('k + q', 0, 1), /read only `k`/, 'another name');
  t.match(problemOf('nope', 0, 1), /`nope` is not defined/, 'an unknown function');
  t.match(problemOf('sqrt(k', 0, 1), /can't be used/, 'text that does not parse');
  t.end();
});

test('2857: the definition takes slider.transform, and refuses an empty one', t => {
  const spec = parsePlotSpec({
    cells: [{ value: 'k := 100', slider: { min: 1, max: 1000, transform: 'log' } }],
  });
  t.equal((spec.cells?.[0] as { slider?: { transform?: string } }).slider?.transform, 'log');
  t.throws(
    () => parsePlotSpec({ cells: [{ value: 'k := 1', slider: { transform: ' ' } }] }),
    /transform is a function/
  );
  t.throws(
    () => parsePlotSpec({ cells: [{ value: 'k := 1', slider: { transform: 3 } }] }),
    /transform/
  );
  t.end();
});

test('2857: the plot gives the scale, warns about a bad transform, and keeps it in the snapshot', t => {
  const plot = makePlot({}, { scheduleRender() {} });
  const definition = (transform: string, min = 20) => ({
    cells: [
      { id: 'f', value: 'f := 440', slider: { min, max: 20000, transform } },
      { id: 'c', value: 'y = sin(f * x)' },
    ],
  });
  plot.set(definition('log'));
  const problems = () => plot.diagnostics().filter(d => d.severity !== 'info');
  t.deepEqual(problems(), [], 'no problem');
  const scale = plot.sliderScale('f');
  t.ok(
    scale && near(scale.from((scale.min + scale.max) / 2), Math.sqrt(20 * 20000)),
    'a log scale'
  );
  t.equal(plot.sliderScale('nope'), null, 'null for a name that is no slider');
  plot.setValue('f', 1000);
  const cell = (plot.snapshot().cells?.[0] ?? {}) as { value?: string; slider?: unknown };
  t.deepEqual(cell.slider, { min: 20, max: 20000, transform: 'log' }, 'the snapshot keeps it');
  t.equal(cell.value, 'f := 1000', 'and the value is the value, not a position');

  plot.set(definition('log', 0));
  const [w, ...rest] = problems();
  t.equal(rest.length, 0, 'one problem');
  t.equal(w.severity, 'warning', 'a warning');
  t.equal(w.cellId, 'f', "on the slider's cell");
  t.deepEqual(w.path, ['cells', 0, 'slider', 'transform'], 'at its transform');
  t.match(w.message, /not a real number at f = 0/, 'saying why');
  t.equal(plot.sliderScale('f'), null, 'and the slider is linear');
  t.equal(plot.getValue('f'), 1000, 'with the value it had');
  t.end();
});
