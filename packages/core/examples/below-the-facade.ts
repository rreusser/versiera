// The two ways in (ticket 0126, D2 local status).
//
// `createMath()` is the convenience layer: `parse(src)` and
// `code(src, { target, constraints })` need no registry. Below it is the
// pipeline a plot runs: the one operation registry from
// `composeRegistry()` (the same one `createMath` and `Plot.create`
// build), and `compileProgram`, which takes cells and gives back a plan
// with the generated code of each stage. Use it when you need what the
// facade hides, such as what a cell draws, or the shader of a field.
// Run: npx tsx examples/below-the-facade.ts
import { compileProgram, composeRegistry, createMath, serialize } from '../src/main.js';

// The facade.
const math = createMath();
console.log('facade parse   =>', serialize(math.parse('3*x - x')));
console.log(
  'facade code    =>',
  math.code('sqrt(x**2)', { target: 'js-eval', constraints: { x: 'nonnegative' } })
);

// Below it. Pass libraries to composeRegistry([...]) as you would to
// createMath({ libraries }).
const { value: compiled, diagnostics } = compileProgram(
  { cells: [{ id: 'curve', source: 'y = sqrt(x**2)' }], axes: ['x', 'y'], complex: 'z' },
  { registry: composeRegistry() }
);
console.log('diagnostics    =>', diagnostics);
for (const [stage, code] of Object.entries(compiled.code)) {
  console.log(`compileProgram => ${stage}:`, code);
}
