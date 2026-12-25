/**
 * Ticket 2817: a contour's shader and a field's value for picking are
 * extras, left out where a function has no code for their target. A fault
 * inside a function's own emit is not that, and is reported.
 */
import test from 'tape';
import type { MultiTargetLibrary } from '@versiera/mathlib';
import { composeRegistry } from '../registry/compose-registry.js';
import { compileProgram } from './program.js';

type Emit = (args: string[]) => string;
const works: Emit = a => a[0];
const faulty: Emit = () => {
  throw new TypeError('boom');
};

/** `source` compiled with a function `odd` that has code for `targets`. */
function compile(source: string, targets: Record<string, Emit>) {
  const library = {
    name: 'odd',
    operations: [
      {
        name: 'odd',
        signatures: [
          {
            argTypes: ['real'],
            returnType: 'real',
            targets: Object.fromEntries(
              Object.entries(targets).map(([target, codegen]) => [
                target,
                { codegen, evaluate: (x: number) => x },
              ])
            ),
          },
        ],
      },
    ],
  } as unknown as MultiTargetLibrary;
  const { value, diagnostics } = compileProgram(
    { cells: [{ id: 'c', source }], axes: ['x', 'y'], complex: 'z' },
    { registry: composeRegistry([library]) }
  );
  return {
    code: Object.values(value.code)[0],
    errors: diagnostics.filter(d => d.severity === 'error').map(d => [d.code, d.message]),
  };
}

test('2817: a contour has a shader where its function has one, and draws without', t => {
  const both = compile('odd(x) = y^2', { 'js-runtime': works, 'js-eval': works, wgsl: works });
  t.ok(both.code?.kind === 'js' && both.code.field, 'with WGSL: a shader');
  const lines = compile('odd(x) = y^2', { 'js-runtime': works, 'js-eval': works });
  t.deepEqual(lines.errors, [], 'without: no error');
  t.ok(lines.code?.kind === 'js' && !lines.code.field, 'and lines only');
  t.end();
});

test('2817: a field has a value to pick where its function has JS, and draws without', t => {
  const field = compile('odd(x) + i * y', { wgsl: works });
  t.deepEqual(field.errors, [], 'no error');
  t.ok(field.code?.kind === 'wgsl' && field.code.probe === undefined, 'a shader, and no value');
  t.end();
});

test('2817: a fault inside an emit is reported as one', t => {
  const wgsl = compile('odd(x) = y^2', { 'js-runtime': works, 'js-eval': works, wgsl: faulty });
  t.deepEqual(
    wgsl.errors,
    [['internal-error', 'this is a bug in Versiera, not in the plot: boom']],
    'in the shader of a contour'
  );
  t.end();
});
