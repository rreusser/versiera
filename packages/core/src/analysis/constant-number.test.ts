/** Ticket 2816: a plot-level number has the value the same text has in a cell. */
import test from 'tape';
import { composeRegistry } from '../registry/compose-registry.js';
import { foldConstantNumber } from './constant-number.js';

const ctx = { registry: composeRegistry([]) };
const fold = (source: string) => foldConstantNumber(source, ctx);

test('2816: a number of constants', t => {
  for (const [source, want] of [
    ['2 * pi', 2 * Math.PI],
    ['im(log(-1))', Math.PI],
    ['re((-8)^(1/3))', 1],
    ['i^2', -1],
    ['sum(1/n^2, n in 1..100)', 1.6349839001848923],
    ['1/0', Infinity],
  ] as const) {
    const r = fold(source);
    t.ok(r.ok && (r.value === want || Math.abs(r.value - want) < 1e-12), `${source} is ${want}`);
  }
  const none = fold('0/0');
  t.ok(none.ok && Number.isNaN(none.value), '0/0 has no value');
  t.end();
});

test('2816: why there is none, as data', t => {
  for (const [source, names] of [
    ['a', ['a']],
    ['b + a * b', ['b', 'a']],
    ['f(2)', ['f']],
    ['@time', ['@time']],
    ['1 + @cell', ['@cell']],
    ['y = 1', ['y']],
  ] as const) {
    t.deepEqual(fold(source), { ok: false, why: 'free', names }, source);
  }
  const library = fold('gamma(3)');
  t.match(
    !library.ok && library.why === 'free' ? (library.library ?? '') : '',
    /not loaded/,
    'a function of a library that is not loaded'
  );
  for (const source of ['i', '(1, 2)', '[1, 2]', 'true', '"a"', 'a := 1', 'f(x) := 2']) {
    t.deepEqual(fold(source), { ok: false, why: 'not-real' }, source);
  }
  for (const source of ['1 +', 'sin(1', '', '2 pi', '('.repeat(3000) + '1']) {
    const r = fold(source);
    t.equal(r.ok ? 'ok' : r.why, 'error', `${source.slice(0, 9)}: an error, not a repaired value`);
  }
  t.end();
});
