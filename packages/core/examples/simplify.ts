// Algebraic simplification. `simplify` is monomorphic: AST in, AST out.
// `parse` turns text into an AST; `serialize` turns one back.
// Run: npx tsx examples/simplify.ts
import { createMath, serialize } from '../src/main.js';

const math = createMath();
console.log('3*x - x =>', serialize(math.simplify(math.parse('3*x - x'))));
