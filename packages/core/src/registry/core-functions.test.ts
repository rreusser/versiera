/** The functions `builtin-real` gained in ticket 2799 run with no library passed. */
import test from 'tape';
import { createMath } from '../api/math.js';

test('reciprocal: built in, over ℝ and ℂ, with no library', t => {
  const m = createMath();
  t.equal(m.evaluate('sec(0) + gcd(12, 18) + sinc(0)'), 8);
  t.ok(Math.abs(m.evaluate('re(sec(1 + i))') - 0.4983370305551868) < 1e-14, 'sec(1 + i)');
  t.equal(m.code('gcd(12, 18) * x'), '(6 * x)', 'a call folds');
  t.end();
});
