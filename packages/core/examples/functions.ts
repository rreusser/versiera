// Built-in functions and constants are available by default.
// Run: npx tsx examples/functions.ts
import { createMath } from '../src/main.js';

console.log('sin(pi/2) + sqrt(16) =', createMath().evaluate('sin(pi/2) + sqrt(16)'));
