// Compile once, then evaluate with concrete values.
// Run: npx tsx examples/runtime-values.ts
import { createMath, serialize } from '../src/main.js';

const math = createMath();
const f = math.compile('a + 7 * b');
console.log('a + 7 * b  with a=2, b=3 =>', f({ a: 2, b: 3 }));
console.log('            with a=1, b=1 =>', f({ a: 1, b: 1 }));

// Compiled code computes with real numbers. Complex arithmetic is exact
// through simplify; compiling a complex value is an error that names it.
console.log('2 + 7i * 3 =>', serialize(math.simplify(math.parse('2 + 7i * 3'))));
try {
  math.compile('a + 7i * b');
} catch (e) {
  console.log('compile(a + 7i * b) =>', (e as Error).message);
}
