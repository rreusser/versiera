/**
 * Ticket 0313: a definition's view is written as `x-range` and `y-range`,
 * which replace `center`, `xWidth` and `yHeight`. Covers parsing and
 * validation, the targeted hint for the old keys, expressions as range
 * ends (D26), and how the View applies ranges: defaults, one range
 * missing, and aspect "contain". GPU-free: a stub container.
 */

import test from 'tape';
import { composeRegistry } from '@versiera/core';
import { parsePlotSpec, parsePlotSpecParts } from '../src/declarative/spec.js';
import { View, padRange } from '../src/render/view.js';
import {
  ReadsCellError,
  plotDisplayEvaluator,
  resolveView,
  viewExpressionEvaluator,
} from '../src/declarative/view-definition.js';
import { newLog, stubPlot } from './gpu-stub.js';

const g = globalThis as { window?: unknown };
if (g.window === undefined) g.window = { devicePixelRatio: 1 };

// 640×480 container, default margins 48/12/12/28 → a 580×440 plot rect.
function makeView(width = 640, height = 480): View {
  const container = { getBoundingClientRect: () => ({ width, height }) } as unknown as HTMLElement;
  return new View(container);
}
const RECT = { width: 580, height: 440 };

const near = (a: readonly number[], b: readonly number[]) =>
  a.every((x, i) => Math.abs(x - b[i]) < 1e-12);

const evaluate = viewExpressionEvaluator({ registry: composeRegistry([]) });

// ---- Parsing ----

test('view ranges — parsed as [min, max], numbers or expressions', t => {
  const spec = parsePlotSpec({ view: { 'x-range': ['-pi', 'pi'], 'y-range': [0, 34] } });
  t.deepEqual(spec.view?.['x-range'], ['-pi', 'pi'], 'expressions are kept for resolution');
  t.deepEqual(spec.view?.['y-range'], [0, 34]);
  t.end();
});

test('view ranges — min < max, the right length and type, or a schema problem', t => {
  for (const [range, why] of [
    [[2, 1], 'min > max'],
    [[1, 1], 'min = max'],
    [[0], 'one entry'],
    [[0, 1, 2], 'three entries'],
    [[0, true], 'a boolean'],
    [[0, ''], 'an empty expression'],
    [4, 'a number'],
  ] as const) {
    const { problems, spec } = parsePlotSpecParts({ view: { 'x-range': range } });
    t.equal(problems.length, 1, `${why}: one problem`);
    t.deepEqual(problems[0].path.slice(0, 2), ['view', 'x-range'], `${why}: at view.x-range`);
    t.equal(spec.view, undefined, `${why}: the view is not applied`);
  }
  const reversed = parsePlotSpecParts({ view: { 'y-range': [3, -3] } }).problems[0];
  t.match(reversed.message, /min < max/, 'the message says what is wanted');
  t.end();
});

test('view ranges — the names follow the direction, not the axes', t => {
  const spec = parsePlotSpec({ view: { axes: ['t', 'y'], 'x-range': [0, 10] } });
  t.deepEqual(spec.view?.['x-range'], [0, 10], 'axes ["t", "y"] still uses x-range');
  t.end();
});

test('view ranges — the keys before D47 are errors that name the new ones (ticket 1106)', t => {
  const { problems, spec } = parsePlotSpecParts({
    view: { xRange: [0, 1], yRange: [0, 2], aspect: 1 },
  });
  const byKey = Object.fromEntries(problems.map(p => [p.path.join('.'), p.message]));
  t.match(byKey['view.xRange'], /`xRange` is now `x-range`/);
  t.match(byKey['view.yRange'], /`yRange` is now `y-range`/);
  t.equal(spec.view?.['x-range'], undefined, 'the old key is not applied');
  t.equal(spec.view?.aspect, 1, 'the rest of the view applies');
  t.throws(() => parsePlotSpec({ view: { xRange: [0, 1] } }), /`xRange` is now `x-range`/);
  t.end();
});

test('view ranges — the old keys are unknown, with a targeted hint', t => {
  const { problems, spec } = parsePlotSpecParts({
    view: { center: [0, 0], xWidth: 4, yHeight: 3, aspect: 1 },
  });
  const byKey = Object.fromEntries(problems.map(p => [p.path.join('.'), p.message]));
  t.match(byKey['view.xWidth'], /`xWidth` was replaced by `x-range: \[min, max\]`/);
  t.match(byKey['view.yHeight'], /`yHeight` was replaced by `y-range: \[min, max\]`/);
  t.match(byKey['view.center'], /`center` was replaced by `x-range: \[min, max\]` and `y-range/);
  t.equal(spec.view?.aspect, 1, 'the rest of the view applies');
  t.throws(
    () => parsePlotSpec({ view: { xWidth: 4 } }),
    /`xWidth` was replaced by `x-range/,
    'strict parsing throws the hint'
  );
  t.end();
});

// ---- Expressions ----

test('view ranges — expressions fold against the registry (D26)', t => {
  const parsed = parsePlotSpec({
    view: { 'x-range': ['-pi', 'pi'], 'y-range': ['-e', '2 * e'] },
  }).view!;
  const { view, problems } = resolveView(parsed, evaluate);
  t.deepEqual(problems, []);
  t.deepEqual(view.xRange, [-Math.PI, Math.PI], '-pi..pi is exactly -Math.PI..Math.PI');
  t.deepEqual(view.yRange, [-Math.E, 2 * Math.E]);
  t.end();
});

test('2816: a view value is what the same text is in a cell', t => {
  const cases: [string, number][] = [
    ['im(log(-1))', Math.PI],
    ['re((-8)^(1/3))', 1],
    ['sqrt(-1) * sqrt(-1)', -1],
    ['max([1, 2])', 2],
    ['abs(3 + 4i)', 5],
  ];
  for (const [source, want] of cases) {
    t.ok(Math.abs(evaluate(source) - want) < 1e-12, `${source} is ${want}`);
  }
  for (const [source, message] of [
    ['f(2)', /`f` is not defined here/],
    ['y = 1', /`y` is not defined here/],
    ['gamma(3)', /extended math library, which is not loaded/],
    ['@width', /`@width`/],
    ['a := 1', /not a real number/],
    ['[1, 2]', /not a real number/],
    ['sqrt(-1)', /not a real number/],
    ['sin(1', /not a valid expression/],
    ['', /not a valid expression/],
  ] as const) {
    t.throws(() => evaluate(source), message, `${source}: refused`);
  }
  t.end();
});

test('2816: a plot-level display number that reads a name is read on each cell', t => {
  const display = plotDisplayEvaluator({ registry: composeRegistry([]) });
  t.equal(display('im(log(-1))'), Math.PI, 'one of constants folds');
  for (const source of [
    'a',
    '2 * f(1)',
    '1 + @cell / 3',
    '@time',
    '@value',
    'if(selected, 3, 1)',
  ]) {
    try {
      display(source);
      t.fail(`${source}: folded`);
    } catch (e) {
      t.ok(e instanceof ReadsCellError, `${source}: read on each cell`);
    }
  }
  t.throws(() => display('2 *'), /not a valid expression/, 'a mistake is one still');
  t.end();
});

test('view ranges — a bad expression is a problem and its range falls back', t => {
  const cases: [unknown, (string | number)[], RegExp][] = [
    [['0', 'k'], ['view', 'x-range', 1], /`k` is not defined/],
    [['0', '2 +'], ['view', 'x-range', 1], /not a valid expression/],
    [['0', '1 + i'], ['view', 'x-range', 1], /not a real number/],
    [['0', '1/0'], ['view', 'x-range', 1], /not a finite number/],
    [['pi', 0], ['view', 'x-range'], /min < max/],
  ];
  for (const [xRange, path, message] of cases) {
    const parsed = parsePlotSpec({ view: { 'x-range': xRange, 'y-range': [0, 1] } }).view!;
    const { view, problems } = resolveView(parsed, evaluate);
    t.equal(problems.length, 1, `${JSON.stringify(xRange)}: one problem`);
    t.deepEqual(problems[0].path, path, `${JSON.stringify(xRange)}: at ${path.join('.')}`);
    t.match(problems[0].message, message);
    t.equal(view.xRange, undefined, 'the range is left out');
    t.deepEqual(view.yRange, [0, 1], 'the other range applies');
  }
  t.end();
});

test('view aspect — a closed expression folds like a range end (ticket 0064)', t => {
  const parsed = parsePlotSpec({ view: { 'x-range': [-1, 1], aspect: 'sqrt(3) / 2' } }).view!;
  const { view, problems } = resolveView(parsed, evaluate);
  t.deepEqual(problems, []);
  t.equal(view.aspect, Math.sqrt(3) / 2);
  t.equal(
    resolveView(parsePlotSpec({ view: { aspect: 2 } }).view!, evaluate).view.aspect,
    2,
    'a number still works'
  );
  t.end();
});

test('view aspect — a bad one is a problem at view.aspect and the aspect is left unlocked', t => {
  const cases: [unknown, RegExp][] = [
    ['k', /`k` is not defined here/],
    ['2 *', /not a valid expression/],
    ['1 + i', /not a real number/],
    ['1/0', /not a finite number/],
    ['1 - 1', /above 0, got 0/],
    [-2, /above 0, got -2/],
  ];
  for (const [aspect, message] of cases) {
    const parsed = parsePlotSpec({ view: { 'x-range': [0, 1], aspect } }).view!;
    const { view, problems } = resolveView(parsed, evaluate);
    t.equal(problems.length, 1, `${JSON.stringify(aspect)}: one problem`);
    t.deepEqual(problems[0].path, ['view', 'aspect'], `${JSON.stringify(aspect)}: at view.aspect`);
    t.match(problems[0].message, message, problems[0].message);
    t.equal(view.aspect, undefined, 'unlocked');
    t.deepEqual(view.xRange, [0, 1], 'the range applies');
  }
  t.end();
});

test('view aspect — through set(): applied like its number; a bad one is a schema diagnostic', t => {
  const plot = stubPlot(newLog());
  plot.set({ view: { 'x-range': [-5, 5], aspect: 'sqrt(4) / 2' }, cells: [] });
  t.deepEqual(plot.diagnostics(), [], 'no problems');
  t.equal(plot.view.aspect, 1, 'the folded value is the lock');
  plot.set({ view: { 'x-range': [-5, 5], aspect: 'R' }, cells: [] });
  const [d, ...rest] = plot.diagnostics();
  t.deepEqual(rest, [], 'one problem');
  t.equal(d?.phase, 'schema');
  t.deepEqual(d?.path, ['view', 'aspect']);
  t.match(d?.message ?? '', /`R` is not defined here/);
  t.equal(plot.view.aspect, undefined, 'unlocked');
  t.end();
});

// ---- Applying ----

test('view ranges — both given without aspect: shown exactly', t => {
  const view = makeView();
  view.apply({ xRange: [-2, 3], yRange: [-1, 33] });
  t.deepEqual(view.viewport, { xRange: [-2, 3], yRange: [-1, 33] });
  t.end();
});

test('view ranges — default: neither given is 2 wide about 0, y from the rect', t => {
  const view = makeView();
  view.apply({});
  const h = (2 * RECT.height) / RECT.width;
  t.ok(near(view.viewport.xRange, [-1, 1]), 'x is [-1, 1]');
  t.ok(near(view.viewport.yRange, [-h / 2, h / 2]), 'y follows the rect, centered on 0');
  t.end();
});

test('view ranges — one missing is derived from the rect, centered on 0', t => {
  const view = makeView();
  view.apply({ xRange: [2, 6] });
  const h = (4 * RECT.height) / RECT.width;
  t.deepEqual(view.viewport.xRange, [2, 6], 'x as given');
  t.ok(near(view.viewport.yRange, [-h / 2, h / 2]), 'y from the rect, about 0');

  view.apply({ yRange: [10, 12] });
  const w = (2 * RECT.width) / RECT.height;
  t.deepEqual(view.viewport.yRange, [10, 12], 'y as given');
  t.ok(near(view.viewport.xRange, [-w / 2, w / 2]), 'x from the rect, about 0');

  view.apply({ xRange: [0, 4], aspect: 2 });
  const h2 = (4 * RECT.height) / (2 * RECT.width);
  t.ok(near(view.viewport.yRange, [-h2 / 2, h2 / 2]), 'with aspect, from the rect and aspect');
  t.end();
});

test('view ranges — with aspect, the tight range widens about its center (contain)', t => {
  // x [0, 5] and y [-1, 33] on a 580×440 rect at aspect 1: y is the
  // binding range, so x widens about 2.5 to 34 * 580/440.
  const view = makeView();
  view.apply({ xRange: [0, 5], yRange: [-1, 33], aspect: 1 });
  const w = (34 * RECT.width) / RECT.height;
  t.ok(near(view.viewport.xRange, [2.5 - w / 2, 2.5 + w / 2]), 'x widens about its center');
  t.deepEqual(view.viewport.yRange, [-1, 33], 'y is exactly as given');

  // x [10, 30], y [0, 1]: x binds, y widens about 0.5.
  view.apply({ xRange: [10, 30], yRange: [0, 1], aspect: 1 });
  const h = (20 * RECT.height) / RECT.width;
  t.deepEqual(view.viewport.xRange, [10, 30], 'x is exactly as given');
  t.ok(near(view.viewport.yRange, [0.5 - h / 2, 0.5 + h / 2]), 'y widens about its center');
  t.end();
});

test('view ranges — toDefinition writes ranges, and they reproduce the window', t => {
  const view = makeView();
  view.apply({ xRange: [0, 5], yRange: [-1, 33], aspect: 1 });
  view.pan(30, -20);
  view.zoomAt(1.3, 200, 100);
  const def = view.toDefinition();
  t.deepEqual(Object.keys(def).sort(), ['aspect', 'x-range', 'y-range'], 'ranges, no center');
  const other = makeView();
  other.apply({ xRange: def['x-range'], yRange: def['y-range'], aspect: def.aspect });
  t.ok(near(other.viewport.xRange, view.viewport.xRange), 'x reproduced');
  t.ok(near(other.viewport.yRange, view.viewport.yRange), 'y reproduced');
  t.end();
});

test('2572: auto-fit calls a range constant by its size, not by 1e-6', t => {
  const fit = (lo: number, hi: number) => padRange([lo, hi]);
  // A small shape is a shape.
  const tiny = fit(-1e-9, 1e-9);
  t.ok(
    tiny[0] < -1e-9 && tiny[0] > -1.2e-9 && tiny[1] > 1e-9 && tiny[1] < 1.2e-9,
    '±1e-9 is fitted'
  );
  const least = fit(-1e-250, 1e-250);
  t.ok(least[1] > 1e-250 && least[1] < 1.2e-250, '±1e-250 too (2580)');
  // Rounding is not.
  t.deepEqual(fit(1 - 1e-16, 1 + 2e-16), [0.5, 1.5], 'rounding about 1: ±0.5');
  t.deepEqual(fit(3, 3), [2.5, 3.5], 'a constant: ±0.5');
  t.deepEqual(fit(0, 0), [-0.5, 0.5], 'zero: ±0.5');
  t.deepEqual(fit(1e9 - 1e-7, 1e9 + 1e-7), [1e9 - 1000, 1e9 + 1000], 'rounding about 1e9');
  // What fitted before still fits: 1e9 + 1e-5·sin(x).
  const offset = fit(1e9 - 1e-5, 1e9 + 1e-5);
  t.ok(offset[1] - offset[0] < 3e-5, `a 2e-5 extent at 1e9 is fitted (${offset[1] - offset[0]})`);
  // Where the doubles are coarser than ±0.5, the view still has a width.
  const far = fit(1e16, 1e16);
  t.ok(far[1] - far[0] > 1e-7 * 1e16, `y = 1e16: [${far[0]}, ${far[1]}]`);
  t.deepEqual(fit(0, 10), [-0.5, 10.5], 'an ordinary range: 5 % to either side');
  t.end();
});
