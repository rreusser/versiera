// The safe entry with the untrusted-input allowlist enabled: only
// declared/defined vars, registered functions and constants are allowed.
// Run: npx tsx examples/safe-eval.ts
import { createMath } from '../src/api/safe.js';

const math = createMath({ trust: 'untrusted' });
console.log('sin(x) at x=1 =>', math.evaluate('sin(x)', { x: 1 }));
try {
  math.evaluate('fetch("/secret")');
} catch (e) {
  console.log('fetch(...)    =>', (e as Error).message);
}
