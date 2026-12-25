/**
 * The Airy functions' registration (ticket 1103), `src/airy.ts`: real and
 * complex signatures, both on the GPU, and their LaTeX. The kernels'
 * accuracy is tested beside them, in `numerics/airy.test.ts`.
 */

import test from 'tape';
import { createExtendedLibrary, createExtendedOperations } from '@versiera/mathlib-extended';
import { createMath } from '@versiera/core';

/** The functions `numerics/airy.test.ts` checks, for the other files' coverage lists. */
export const AIRY_NAMES: readonly string[] = ['airyai', 'airyaiprime', 'airybi', 'airybiprime'];
const NAMES = AIRY_NAMES;
const ops = createExtendedOperations();

test('Airy: registered real and complex, through createMath', t => {
  const m = createMath({ libraries: [createExtendedLibrary()] });
  t.ok(Math.abs(m.evaluate('airyai(-2.338107410459767)')) < 1e-15, 'airyai evaluates');
  t.ok(Math.abs(m.evaluate('airybi(1)') - 1.2074235949528713) < 1e-15, 'airybi(1)');
  for (const name of NAMES) {
    const op = ops.find(o => o.name === name);
    t.deepEqual(
      op?.signatures.map(s => s.argTypes.join(',')),
      ['real', 'complex'],
      `${name}: real and complex signatures`
    );
    t.ok(
      op?.signatures.every(s => s.targets.wgsl),
      `${name}: both draw on the GPU`
    );
  }
  t.equal(m.latex('airyai(x - E)'), '\\operatorname{Ai}(x - E)', 'LaTeX Ai');
  t.equal(m.latex('airybiprime(x)'), "\\operatorname{Bi}'(x)", 'LaTeX Bi′');
  t.end();
});
