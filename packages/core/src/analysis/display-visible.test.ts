/**
 * Ticket 2102, D47 N7: `display.visible`, true where the whole drawing is
 * drawn. A condition of sliders and host values: a uniform slot the viewer
 * reads, never folded into the drawing's stage, so a slider move
 * resamples nothing. One that varies along the drawing is `omit`'s, and
 * an error that says so. A shader cell takes it too.
 */

import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from '../compiler/program.js';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { createEvaluator } from '../evaluator/evaluator.js';
import type { CellInput, Diagnostic, ProgramInput } from './input.js';
import type { Stage } from './plan.js';
import { symbolId } from './symbols.js';

const ctx = { registry: composeRegistry([]) };
const X = symbolId('axis:x');
const Y = symbolId('axis:y');
const VIEW = {
  ranges: { [X]: [-3, 3] as [number, number], [Y]: [-3, 3] as [number, number] },
  samples: 61,
};

type Cells = Record<string, string | Omit<CellInput, 'id'>>;

const compile = (cells: Cells) =>
  compileProgram(
    {
      cells: Object.entries(cells).map(([id, c]) =>
        typeof c === 'string' ? { id, source: c } : { id, ...c }
      ),
      axes: ['x', 'y'],
      complex: 'z',
    } satisfies ProgramInput,
    ctx
  );

/** The property's own diagnostics, as [severity, message]. */
const at = (diagnostics: readonly Diagnostic[], cellId = 'c') =>
  diagnostics
    .filter(d => d.cellId === cellId && d.path?.[2] === 'display' && d.path?.[3] === 'visible')
    .map(d => [d.severity, d.message]);

function stageOf<K extends Stage['kind']>(compiled: CompiledPlan, kind: K) {
  return compiled.plan.stages.find((s): s is Extract<Stage, { kind: K }> => s.kind === kind)!;
}

const N = { source: 'n := 1', slider: { min: 1, max: 6, step: 1 } };

test('display visible: a condition of sliders is a slot; a move resamples nothing', t => {
  const r = compile({ n: N, c: { source: 'y = sin(3 * x) / 3', display: { visible: 'n >= 3' } } });
  t.deepEqual(at(r.diagnostics), [], 'no diagnostics on visible');
  t.equal(r.value.plan.display.c?.visible?.kind, 'slot', 'a uniform slot');
  const curve = stageOf(r.value, 'cpu-sample-curve');
  t.equal(curve.omit, undefined, 'not folded into the curve');
  const ev = createEvaluator(r.value, ctx);
  ev.run(ev.all(), VIEW);
  t.equal(ev.display('c').visible, 0, 'n = 1: not visible');
  const triggered = ev.setUniform(symbolId('def:n'), 4);
  t.notOk(triggered.includes(curve.id), 'moving n never resamples the curve');
  ev.run(triggered, VIEW);
  t.equal(ev.display('c').visible, 1, 'n = 4: visible');
  t.end();
});

test('display visible: true and false fold to constants, with no info', t => {
  for (const [text, value] of [
    ['true', 1],
    ['false', 0],
  ] as const) {
    const r = compile({ c: { source: 'y = x', display: { visible: text } } });
    t.deepEqual(at(r.diagnostics), [], `${text}: nothing reported`);
    t.deepEqual(r.value.plan.display.c, { visible: { kind: 'constant', value } }, text);
  }
  t.end();
});

test('display visible: a condition that varies along the drawing is an error naming omit', t => {
  for (const [source, visible, names] of [
    ['y = sin(x)', 'x > 0', 'x'],
    ['x^2 + y^2', 'x > y', 'x and y'],
    ['{ circle((t, 0), 0.2) : t in 0..3 }', 't > 1', 't'],
  ] as const) {
    const r = compile({ c: { source, display: { visible } } });
    const d = at(r.diagnostics);
    t.equal(d.length, 1, `${source}: one diagnostic`);
    t.equal(d[0]?.[0], 'error', `${source}: an error`);
    t.equal(r.diagnostics.find(x => x.severity === 'error')?.code, 'display-reads', source);
    t.ok(String(d[0]?.[1]).includes(`read ${names};`), `${source}: names what it read`);
  }
  t.end();
});

test('display visible: a shader cell takes it', t => {
  const r = compile({
    n: N,
    c: {
      source: 'fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f { return vec4f(1.0); }',
      kind: 'shader',
      display: { visible: 'n > 3' },
    },
  });
  t.deepEqual(at(r.diagnostics), [], 'no warning on a shader');
  t.equal(r.value.plan.display.c?.visible?.kind, 'slot', 'a slot the viewer reads');
  t.end();
});

test('display visible: a condition of a host value is a slot', t => {
  const r = compile({ c: { source: "tex('a', (0, 0))", display: { visible: '@width > 300' } } });
  t.deepEqual(at(r.diagnostics), [], 'nothing reported');
  t.deepEqual(r.value.plan.display.c?.visible, {
    kind: 'slot',
    slot: 'u_d0',
    reads: ['host:width'],
  });
  t.end();
});
