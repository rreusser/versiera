/**
 * Ticket 2501: `fnv1a` in 16-bit limbs gives the 64-bit FNV-1a hash that
 * the BigInt form gave, for any UTF-16 code unit.
 */

import test from 'tape';
import { fnv1a } from './hash.js';

function reference(str: string): string {
  let h = 14695981039346656037n;
  for (let i = 0; i < str.length; i++) {
    h ^= BigInt(str.charCodeAt(i));
    h = (h * 1099511628211n) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, '0');
}

test('2501: fnv1a is 64-bit FNV-1a', t => {
  t.equal(fnv1a(''), 'cbf29ce484222325', 'the offset basis');
  t.equal(fnv1a('a'), 'af63dc4c8601ec8c', 'a published value');
  // A fixed sequence, so a failure repeats.
  let seed = 1;
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let mismatches = 0;
  for (let k = 0; k < 2000; k++) {
    let s = '';
    const n = Math.floor(next() * 80);
    for (let i = 0; i < n; i++) {
      s += String.fromCharCode(
        next() < 0.2 ? Math.floor(next() * 65536) : 32 + Math.floor(next() * 95)
      );
    }
    if (fnv1a(s) !== reference(s)) mismatches++;
  }
  t.equal(mismatches, 0, '2000 strings, the same as BigInt');
  t.end();
});
