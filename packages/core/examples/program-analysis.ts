// Inspect a multi-cell program's structure (definitions, dependencies and
// what each cell draws) by asking the analysis layer, instead of walking
// ASTs yourself. This is the pipeline the plot runs (docs/compiler.md).
// Run: npx tsx examples/program-analysis.ts
import { composeRegistry } from '../src/main.js';
import { analyze } from '../src/analysis/main.js';

// The same registry createMath() and Plot use, so library names like sin
// and pi are known and never read as free variables.
const ctx = { registry: composeRegistry() };

// A program is a list of cells and the view's free variables. Here `f` is
// defined in one cell and used in another, and the second cell also reads
// `width`, a value the host supplies rather than the user defining.
const { value: program, diagnostics } = analyze(
  {
    cells: [
      { id: 'def', source: 'f(x) := sin(x)/x' }, // defines f; draws nothing
      { id: 'plot', source: 'y = f(x) + width' }, // uses f (from `def`) and width (host)
    ],
    axes: ['x', 'y'],
    complex: 'z',
    host: ['width'],
  },
  ctx
);

// What the program defines: name and arity (definitions are values).
console.log(
  'definitions:',
  program.symbols
    .all()
    .flatMap(s =>
      s.kind === 'function-definition'
        ? [`${s.name}/${s.params.length} in ${s.cellId}`]
        : s.kind === 'definition' && s.origin !== 'view'
          ? [`${s.name} in ${s.origin.cellId}`]
          : []
    )
); // => definitions: [ 'f/1 in def' ]

// Which cells each cell reads.
console.log('plot depends on:', program.graph.dependsOn('plot')); // => [ 'def' ]
console.log('changing def affects:', program.graph.affectedBy('def')); // => [ 'def', 'plot' ]

// What each cell draws, and why (the text `plot.describe(id)` shows).
for (const [id, d] of program.drawings) {
  console.log(`cell "${id}":`, d.drawable.kind, '-', d.drawable.reason);
}
// => cell "def": none - defines f(…); definitions are not drawn
// => cell "plot": explicit-curve - `y = …` with a real right-hand side in x

console.log('errors:', diagnostics.filter(d => d.severity === 'error').length); // => 0
