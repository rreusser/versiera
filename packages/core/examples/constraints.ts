// Constraint-driven optimization: the CAS rewrites sqrt(x**2) to x when x >= 0
// (D30 §8, ticket 0220). This prints x.
// Run: npx tsx examples/constraints.ts
import { createMath } from '../src/main.js';

console.log(
  'sqrt(x**2) | x>=0 =>',
  createMath().code('sqrt(x**2)', { constraints: { x: 'nonnegative' } })
);
