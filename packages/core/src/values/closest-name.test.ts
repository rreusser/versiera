import test from 'tape';
import { closestNames, editDistance } from './closest-name.js';

test('closest name: a swap of two neighbors is one edit', t => {
  t.equal(editDistance('lenght', 'length'), 1);
  t.equal(editDistance('sin', 'sin'), 0);
  t.equal(editDistance('', 'abc'), 3);
  t.equal(editDistance('kitten', 'sitting'), 3);
  t.end();
});

test('closest name: which names are close enough', t => {
  t.deepEqual(closestNames('PI', ['pi', 'e']), ['pi'], 'case alone, at any length');
  t.deepEqual(closestNames('ab', ['aa', 'a']), [], 'two characters: no distance');
  t.deepEqual(closestNames('sni', ['sin', 'cos']), ['sin'], 'three characters: one edit');
  t.deepEqual(closestNames('circel', ['cycle']), [], 'three edits are too many');
  t.deepEqual(closestNames('besslj', ['besselj', 'besseljzero']), ['besselj']);
  t.deepEqual(closestNames('rate', ['rata', 'date']), ['rata', 'date'], 'two tie');
  t.deepEqual(closestNames('rate', ['rata', 'date', 'late']), [], 'three tie');
  t.end();
});
