// Render an expression as LaTeX.
// Run: npx tsx examples/latex.ts
import { createMath } from '../src/main.js';

console.log('sqrt(x**2 + y**2) =>', createMath().latex('sqrt(x**2 + y**2)'));
