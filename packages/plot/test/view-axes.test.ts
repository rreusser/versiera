/**
 * Ticket 0034 (D27): `view.axes` and `view.complex` in the spec, and
 * their effect on compiling through `compileProgram` — the path the
 * reconciler uses (ticket 0057). GPU-free.
 */

import test from 'tape';
import { composeRegistry, compileProgram } from '@versiera/core';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { parsePlotSpec } from '../src/declarative/spec.js';
import { SchemaError } from '../src/declarative/schema.js';
import type { Stage } from '@versiera/core/analysis';

const context = { registry: composeRegistry([createExtendedLibrary()]) };

/**
 * Compile a definition's cells the way the reconciler does (ticket 0057):
 * the problems, and each drawn cell's stage.
 */
function planDefinition(definition: unknown) {
  const spec = parsePlotSpec(definition);
  const compiled = compileProgram(
    {
      cells: (spec.cells ?? []).map(c => ({ id: c.id, source: c.value })),
      axes: spec.view?.axes ?? ['x', 'y'],
      complex: spec.view?.complex === undefined ? 'z' : spec.view.complex,
    },
    context
  );
  const { plan } = compiled.value;
  const plans = new Map<string, Stage>();
  for (const [id, cell] of Object.entries(plan.cells)) {
    const stage = plan.stages.find(s => cell.stages.includes(s.id) && s.kind !== 'cpu-uniforms');
    if (stage) plans.set(id, stage);
  }
  return { plans, diagnostics: compiled.diagnostics.filter(d => d.severity !== 'info') };
}

test('view.axes / view.complex: parse and validate', t => {
  const spec = parsePlotSpec({ view: { axes: ['t', 'u'], complex: null } });
  t.deepEqual(spec.view?.axes, ['t', 'u']);
  t.equal(spec.view?.complex, null);

  const bad: [unknown, string][] = [
    [{ axes: ['x'] }, 'view.axes'],
    [{ axes: ['x', 'x'] }, 'view.axes'],
    [{ axes: ['x', '2y'] }, 'view.axes.1'],
    [{ complex: 3 }, 'view.complex'],
    [{ axes: ['z', 'w'], complex: 'z' }, 'view.complex'],
  ];
  for (const [view, path] of bad) {
    try {
      parsePlotSpec({ view });
      t.fail(`${JSON.stringify(view)} should be rejected`);
    } catch (e) {
      t.ok(e instanceof SchemaError, (e as Error).message);
      t.equal((e as SchemaError).path.join('.'), path, `error at ${path}`);
    }
  }
  t.end();
});

test('view.axes: an unresolved name is an error that leaves other cells planned', t => {
  const { plans, diagnostics } = planDefinition({
    cells: [
      { id: 'bad', value: 'y = sin(x) + a' },
      { id: 'good', value: 'y = cos(x)' },
    ],
  });
  t.equal(diagnostics.length, 1);
  t.equal(diagnostics[0].cellId, 'bad');
  t.equal(diagnostics[0].code, 'undefined-name');
  t.notOk(plans.has('bad'));
  t.equal(plans.get('good')?.kind, 'cpu-sample-curve');
  t.end();
});

test('view.axes: renaming the axes to [t, u] makes `u = sin(t)` a curve', t => {
  const { plans, diagnostics } = planDefinition({
    view: { axes: ['t', 'u'] },
    cells: [{ id: 'curve', value: 'u = sin(t)' }],
  });
  t.deepEqual(diagnostics, []);
  const curve = plans.get('curve');
  t.deepEqual(curve?.kind === 'cpu-sample-curve' && [curve.independent, curve.dependent], [
    'axis:t',
    'axis:u',
  ]);
  t.end();
});

test('view.complex: null removes z', t => {
  const withZ = planDefinition({ cells: [{ id: 'f', value: 'w := 1 / z' }] });
  t.deepEqual(withZ.diagnostics, []);
  const without = planDefinition({
    view: { complex: null },
    cells: [{ id: 'f', value: 'w := 1 / z' }],
  });
  t.equal(without.diagnostics.length, 1);
  t.equal(without.diagnostics[0].code, 'undefined-name');
  t.end();
});
