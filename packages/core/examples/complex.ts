// Complex-number arithmetic, simplified. AST in, AST out; serialize to view.
// Run: npx tsx examples/complex.ts
import { createMath, serialize } from '../src/main.js';

const math = createMath();
console.log('(1 + 2i) + (3 + 4i) =', serialize(math.simplify(math.parse('(1 + 2i) + (3 + 4i)'))));
