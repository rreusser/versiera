/**
 * `plot.catalog()` (ticket 1433): the names a cell of this plot can
 * write. What each entry says is tested in math
 * (`catalog/catalog.test.ts`); here, that the plot gives its own.
 */
import test from 'tape';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { newLog, stubPlot } from './gpu-stub.js';

test("plot.catalog: the plot's definitions, axes and libraries", t => {
  const plot = stubPlot(newLog());
  const entry = (name: string) => {
    const found = plot.catalog().filter(e => e.name === name);
    t.ok(found.length <= 1, `${name} is there at most once`);
    return found[0];
  };
  t.equal(entry('x')?.kind, 'axis', 'before any set, the default axes');
  plot.set({
    cells: [
      { id: 's', value: 'a := 2', slider: { min: 0, max: 5 } },
      { value: 'f(t) := exp(-t * t)' },
      { value: 'gamma := 1' },
      { id: 'on', value: 'h := true', checkbox: true },
      { value: 'y = f(x)' },
    ],
  });
  t.equal(entry('a')?.kind, 'definition');
  t.equal(entry('a')?.summary, 'a slider');
  t.equal(entry('a')?.cellId, 's');
  t.equal(entry('f')?.usage, 'f(t)');
  t.equal(entry('f')?.cellId, plot.cellIds()[1], 'by the id the plot assigned');
  t.equal(entry('gamma')?.kind, 'definition', 'it hides the extended math library’s');
  t.equal(entry('h')?.summary, 'a checkbox');
  t.equal(entry('@time')?.kind, 'host');
  t.equal(entry('besselj0')?.available, false, 'its library is not loaded');

  plot.set({ view: { axes: ['u', 'v'], complex: 'w' }, cells: [{ value: 'v = u' }] });
  t.equal(entry('a'), undefined, 'a definition leaves with its cell');
  t.deepEqual([entry('u')?.kind, entry('w')?.kind, entry('x')], ['axis', 'axis', undefined]);
  plot.set({ view: { axes: ['u', 'v'] }, cells: [] });
  t.equal(entry('u')?.kind, 'axis', 'a plot with no cells has its axes');
  t.end();
});

test('plot.catalog: with the extended math library loaded', t => {
  const plot = stubPlot(newLog(), undefined, { libraries: [createExtendedLibrary()] });
  const bessel = plot.catalog().find(e => e.name === 'besselj0');
  t.equal(bessel?.available, true);
  t.equal(bessel?.usage, 'besselj0(x)');
  t.equal(bessel?.notation, 'J_0(x)');
  t.ok(bessel?.summary && bessel.url, 'a summary and a link');
  t.end();
});
