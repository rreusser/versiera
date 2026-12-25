/**
 * Ticket 0125: `Plot.create` and `createMath` share one default
 * composition, `createCoreLibraries()` from `@versiera/core`. Ticket 0080
 * took the extended library out of Plot's defaults, so the two front doors register
 * exactly the same list, and a page that wants the extended math library
 * passes it in `libraries`.
 */

import './renderers.js';
import test from 'tape';
import { JitMath, composeRegistry, createCoreLibraries } from '@versiera/core';
import { SafeMath } from '@versiera/core/safe';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { Plot, createDefaultLibraries } from '../src/declarative/plot.js';
import type { Diagnostic } from '../src/declarative/diagnostics.js';
import '../src/plot-types/main.js';
import { makePlot } from './make-plot.js';

class JitProbe extends JitMath {
  names(): string[] {
    return this.ops.getLibraries().map(l => l.name);
  }
}
class SafeProbe extends SafeMath {
  names(): string[] {
    return this.ops.getLibraries().map(l => l.name);
  }
}

test('default libraries: createMath and Plot register exactly createCoreLibraries()', t => {
  const core = createCoreLibraries().map(l => l.name);
  t.deepEqual(core, ['builtin-real', 'builtin-complex'], 'the shared core');
  t.deepEqual(new JitProbe().names(), core, 'createMath (jit) registers the core');
  t.deepEqual(new SafeProbe().names(), core, 'createMath (safe) registers the core');
  t.deepEqual(
    createDefaultLibraries().map(l => l.name),
    core,
    'Plot registers the core and nothing else (ticket 0080)'
  );
  t.end();
});

// ---- GPU-free Plot, as in diagnostics.test.ts ----

type StubPlot = Plot & { dataLayers: Map<string, unknown> };

/** A Plot whose registry is what `Plot.create(el, { libraries })` builds. */
function stubPlot(libraries: Parameters<typeof composeRegistry>[0] = []): StubPlot {
  const plot: StubPlot = makePlot<StubPlot>({ libraries });
  return plot;
}

const problems = (plot: Plot): Diagnostic[] =>
  plot.diagnostics().filter(d => d.severity !== 'info');

const cells = [
  { id: 'm', value: 'm := 2' },
  { id: 'b', value: 'b := 1' },
  { id: 'line', value: 'y = m * x + b' },
  { id: 'bessel', value: 'y = besselj0(x)' },
];

test('default libraries: without the extended library, besselj0 says how to add it (ticket 0080)', t => {
  const plot = stubPlot();
  plot.set({ cells });
  t.ok(plot.dataLayers.has('line'), 'y = m * x + b draws with the core alone');
  t.notOk(plot.dataLayers.has('bessel'), 'besselj0 does not');
  const [d, ...rest] = problems(plot);
  t.equal(rest.length, 0, `one problem: ${JSON.stringify(problems(plot))}`);
  t.equal(d?.cellId, 'bessel', 'on the besselj0 cell');
  t.equal(d?.severity, 'error', 'an error');
  t.ok(d?.message.includes('besselj0'), `names the function: ${d?.message}`);
  t.equal(d?.code, 'library-not-loaded');
  t.ok(d?.message.includes('createExtendedLibrary()'), 'and how to pass it');
  t.end();
});

test('default libraries: with the extended library passed in, besselj0 draws (ticket 0080)', t => {
  const plot = stubPlot([createExtendedLibrary()]);
  plot.set({ cells });
  t.ok(plot.dataLayers.has('bessel'), 'besselj0 draws');
  t.deepEqual(problems(plot), [], 'no problems');
  t.end();
});

test('default libraries: an unknown name that is in no library gets no extended hint', t => {
  const plot = stubPlot();
  plot.set({ cells: [{ id: 'typo', value: 'y = nosuchfn(x)' }] });
  const [d] = problems(plot);
  t.ok(d?.message.includes('nosuchfn'), 'names the function');
  t.notOk(d?.message.includes('mathlib-extended'), 'and points nowhere');
  t.end();
});
