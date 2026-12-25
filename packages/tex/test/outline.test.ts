import test from 'tape';
import { clipPolygon, pathToPolygons } from '../src/outline.js';

test('pathToPolygons: absolute lines, an unclosed subpath is still a polygon', t => {
  t.deepEqual(pathToPolygons('M0 0L10 0L0 10'), [[0, 0, 10, 0, 0, 10]]);
  t.end();
});

test('pathToPolygons: relative commands, as KaTeX’s paths and the glyph tables use', t => {
  t.deepEqual(pathToPolygons('m1 1l10 0 0 10zm20 0h5v5z'), [
    [1, 1, 11, 1, 11, 11],
    [21, 1, 26, 1, 26, 6],
  ]);
  t.end();
});

test('pathToPolygons: a curve becomes `steps` chords', t => {
  t.equal(pathToPolygons('M0 0Q5 10 10 0Z', 6)[0].length / 2, 7); // start + 6 chords
  t.equal(pathToPolygons('M0 0Q5 10 10 0Z', 2)[0].length / 2, 3);
  t.equal(pathToPolygons('M0 0C0 10 10 10 10 0Z', 4)[0].length / 2, 5);
  t.equal(pathToPolygons('m0 0q5 10 10 0t10 0z', 2)[0].length / 2, 5, 'T continues a Q');
  t.end();
});

test('pathToPolygons: an unknown command throws', t => {
  t.throws(() => pathToPolygons('M0 0A1 1 0 0 0 1 1'), /unsupported path command A/);
  t.end();
});

test('clipPolygon: cuts a polygon to a rectangle', t => {
  // A 0..10 square clipped to x ≤ 4.
  const p = clipPolygon([0, 0, 10, 0, 10, 10, 0, 10], 0, 0, 4, 10);
  const xs = p.filter((_, k) => k % 2 === 0);
  t.equal(Math.max(...xs), 4);
  t.equal(p.length / 2, 4, 'still a quadrilateral');
  t.deepEqual(clipPolygon([0, 0, 1, 0, 1, 1], 5, 5, 6, 6), [], 'outside: empty');
  t.end();
});
