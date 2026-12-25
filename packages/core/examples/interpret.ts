// @versiera/core/safe: a separate entry point whose import graph cannot
// construct a function from a string (no new Function / eval anywhere).
// Run: npx tsx examples/interpret.ts
import { createMath } from '../src/api/safe.js';

console.log('sin(pi/2) [codegen-free] =', createMath().evaluate('sin(pi/2)'));
