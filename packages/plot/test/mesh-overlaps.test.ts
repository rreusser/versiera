/**
 * Ticket 2652: a region's fill is one flat shade with no pass of its own.
 * Each triangle knows the earlier ones it overlaps (`overlaps`,
 * `render/webgpu/mesh-fill.ts`), and the shader leaves their pixels to
 * them.
 */

import './renderers.js';
import test from 'tape';
import { overlaps, rim } from '../src/render/webgpu/mesh-fill.js';

const lists = (xs: number[], ys: number[], triangles: number[]) => {
  const { starts, list } = overlaps(xs, ys, triangles);
  return Array.from({ length: triangles.length / 3 }, (_, k) => [
    ...list.subarray(starts[k], starts[k + 1]),
  ]);
};

test('2652: triangles that share an edge or a corner do not overlap', t => {
  // A square of two triangles, and one that touches its corner (1, 1).
  const xs = [0, 1, 1, 0, 2, 1];
  const ys = [0, 0, 1, 1, 1, 2];
  t.deepEqual(lists(xs, ys, [0, 1, 2, 0, 2, 3, 2, 4, 5]), [[], [], []]);
  // The same in units far from 1 on one axis.
  t.deepEqual(
    lists(
      xs,
      ys.map(y => y * 1e-30),
      [0, 1, 2, 0, 2, 3, 2, 4, 5]
    ),
    [[], [], []]
  );
  t.end();
});

test('2652: a triangle lists the earlier ones whose insides meet its own', t => {
  const xs = [0, 2, 0, 1, 3, 1, 5, 6, 5];
  const ys = [0, 0, 2, 0.2, 0.2, 2, 5, 5, 6];
  t.deepEqual(lists(xs, ys, [0, 1, 2, 3, 4, 5, 6, 7, 8]), [[], [0], []], 'crossing, and apart');
  const inside = lists([0, 4, 0, 1, 1.5, 1], [0, 0, 4, 1, 1, 1.5], [0, 1, 2, 3, 4, 5]);
  t.deepEqual(inside, [[], [0]], 'one inside the other');
  t.deepEqual(lists([0, 1, 0], [0, 0, 1], [0, 1, 2, 0, 1, 2]), [[], [0]], 'the same one twice');
  t.end();
});

/** The image of a lattice of the unit square, its triangles counterclockwise, as the fill gets them. */
function lattice(f: (s: number, t: number) => [number, number], n: number) {
  const points = Array.from({ length: n * n }, (_, k) =>
    f(Math.floor(k / n) / (n - 1), (k % n) / (n - 1))
  );
  const xs = points.map(p => p[0]);
  const ys = points.map(p => p[1]);
  const triangles: number[] = [];
  const add = (a: number, b: number, c: number) => {
    const area = (xs[b] - xs[a]) * (ys[c] - ys[a]) - (xs[c] - xs[a]) * (ys[b] - ys[a]);
    if (area > 0) triangles.push(a, b, c);
    else if (area < 0) triangles.push(a, c, b);
  };
  for (let i = 0; i + 1 < n; i++) {
    for (let j = 0; j + 1 < n; j++) {
      const a = i * n + j;
      add(a, a + n, a + n + 1);
      add(a, a + n + 1, a + 1);
    }
  }
  return { xs, ys, triangles };
}

test('Ticket 2712: the rim of a mesh tells whether any of it overlaps', t => {
  const disc = (turns: number) =>
    lattice((s, r) => {
      const a = 2 * Math.PI * turns * s;
      return [r * Math.cos(a), r * Math.sin(a)];
    }, 25);
  const once = disc(1);
  t.ok(rim(once.triangles).length < once.triangles.length / 3 / 5, 'the rim is a small part');
  t.equal(overlaps(once.xs, once.ys, once.triangles).list.length, 0, 'a disc has no overlap');
  const twice = disc(2);
  t.ok(overlaps(twice.xs, twice.ys, twice.triangles).list.length > 0, 'wound twice, it has');
  const fold = lattice((s, r) => [(s - 0.5) ** 2, r + s * 0.1], 25);
  t.ok(
    overlaps(fold.xs, fold.ys, fold.triangles).list.length > 0,
    'a fold inside the mesh is seen'
  );
  t.end();
});
