// Evaluate a constant arithmetic expression.
// Run: npx tsx examples/arithmetic.ts
import { createMath } from '../src/main.js';

console.log('4 + 5 * 7 =', createMath().evaluate('4 + 5 * 7'));
