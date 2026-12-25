/**
 * Ticket 1974, D40 C4, C7: what a color tree means. Each row of the
 * table gives the library function's color, clamped once at the root;
 * a leaf that is not finite is undefined, and so is every node that
 * reads it, except through `fallback`.
 */

import test from 'tape';
import { clampColor, type Rgba } from './css.js';
import { compileColorTree, evaluateColor } from './evaluate.js';
import { COLOR_MAPS, mapColor } from './maps.js';
import {
  darken,
  gradient,
  hsl,
  interpolateLinear,
  interpolateOklab,
  interpolateSRGB,
  lighten,
  oklch,
  rgb,
  withAlpha,
} from './operations.js';
import { colorLeaves, firstColorLeaf, mapColorTree, type ColorTree } from './tree.js';

type T = ColorTree<number>;

const css = (rgba: Rgba, text = 'c'): T => ({ op: 'css', rgba, text });
const RED = css([1, 0, 0, 1], 'red');
const BLUE = css([0, 0, 1, 1], 'blue');
const GRAY = css([0.5, 0.5, 0.5, 1], 'gray');
/** Out of gamut: the root clamps it, nothing inside does. */
const BRIGHT = css([1.2, 0.9, -0.1, 0.8], 'bright');

const near = (a: Rgba | null, b: Rgba | null, eps = 1e-12): boolean =>
  a !== null && b !== null && a.every((x, i) => Math.abs(x - b[i]) <= eps);

test('1974: every row of the table is the library function, clamped at the root', t => {
  const rows: [string, T, Rgba][] = [
    ['css', BRIGHT, clampColor(BRIGHT.op === 'css' ? BRIGHT.rgba : [0, 0, 0, 0])],
    ['map', { op: 'map', map: 'viridis', t: 0.3 }, mapColor('viridis', 0.3)!],
    ['map, cyclic', { op: 'map', map: 'wheel', t: 1.7 }, mapColor('wheel', 1.7)!],
    ['rgb', { op: 'rgb', channels: [0.2, 1.4, -0.3] }, clampColor(rgb(0.2, 1.4, -0.3))],
    ['rgb, alpha', { op: 'rgb', channels: [0.2, 0.4, 0.6], alpha: 0.5 }, rgb(0.2, 0.4, 0.6, 0.5)],
    ['hsl', { op: 'hsl', channels: [200, 0.5, 0.4] }, clampColor(hsl(200, 0.5, 0.4))],
    [
      'oklch',
      { op: 'oklch', channels: [0.7, 0.15, 250], alpha: 0.9 },
      clampColor(oklch(0.7, 0.15, 250, 0.9)),
    ],
    [
      'interpolateOklab',
      { op: 'interpolateOklab', a: RED, b: BLUE, t: 0.4 },
      clampColor(interpolateOklab([1, 0, 0, 1], [0, 0, 1, 1], 0.4)),
    ],
    [
      'interpolateSRGB',
      { op: 'interpolateSRGB', a: RED, b: BLUE, t: 0.5 },
      clampColor(interpolateSRGB([1, 0, 0, 1], [0, 0, 1, 1], 0.5)),
    ],
    [
      'interpolateLinear',
      { op: 'interpolateLinear', a: BRIGHT, b: GRAY, t: 0.25 },
      clampColor(interpolateLinear([1.2, 0.9, -0.1, 0.8], [0.5, 0.5, 0.5, 1], 0.25)),
    ],
    [
      'withAlpha',
      { op: 'withAlpha', color: BRIGHT, alpha: 0.3 },
      clampColor(withAlpha([1.2, 0.9, -0.1, 0.8], 0.3)),
    ],
    [
      'lighten',
      { op: 'lighten', color: GRAY, amount: 0.2 },
      clampColor(lighten([0.5, 0.5, 0.5, 1], 0.2)),
    ],
    [
      'darken',
      { op: 'darken', color: GRAY, amount: 0.2 },
      clampColor(darken([0.5, 0.5, 0.5, 1], 0.2)),
    ],
    ['if, holds', { op: 'if', no: RED, yes: BLUE, t: 1, text: '' }, [0, 0, 1, 1]],
    ['if, does not', { op: 'if', no: RED, yes: BLUE, t: 0, text: '' }, [1, 0, 0, 1]],
    ['fallback, defined', { op: 'fallback', color: RED, otherwise: BLUE }, [1, 0, 0, 1]],
    [
      'gradient',
      { op: 'gradient', space: 'linear', stops: [RED, BRIGHT, BLUE], t: 0.7 },
      clampColor(
        gradient('linear', 0.7, [
          [1, 0, 0, 1],
          [1.2, 0.9, -0.1, 0.8],
          [0, 0, 1, 1],
        ])
      ),
    ],
  ];
  for (const [name, tree, expected] of rows) {
    const got = evaluateColor(tree);
    t.ok(near(got, expected), `${name}: ${JSON.stringify(got)}`);
    t.ok(got !== null && got.every(x => x >= 0 && x <= 1), `${name}: clamped to [0, 1]`);
  }
  t.end();
});

test('1974: nothing clamps inside the tree; the root clamps once', t => {
  const bright = css([0.9, 0.8, 0.7, 1]);
  const round: T = {
    op: 'darken',
    color: { op: 'lighten', color: bright, amount: 0.5 },
    amount: 0.5,
  };
  t.ok(
    near(evaluateColor(round), [0.9, 0.8, 0.7, 1], 1e-10),
    'darken(lighten(c, 0.5), 0.5) is c again'
  );
  t.deepEqual(
    evaluateColor({ op: 'lighten', color: css([1, 1, 1, 1], 'white'), amount: 0.5 }),
    [1, 1, 1, 1],
    'lighten(white, 0.5) at the root is (1, 1, 1, 1)'
  );
  t.end();
});

test('1974: undefined (D40 C7)', t => {
  t.equal(evaluateColor({ op: 'map', map: 'viridis', t: NaN }), null, 'a map at NaN');
  t.equal(evaluateColor({ op: 'map', map: 'viridis', t: Infinity }), null, 'a map at Infinity');
  t.equal(
    evaluateColor({ op: 'map', map: 'wheel', t: -Infinity }),
    null,
    'a cyclic map at -Infinity'
  );
  t.equal(
    evaluateColor({ op: 'interpolateOklab', a: RED, b: { op: 'map', map: 'magma', t: NaN }, t: 0 }),
    null,
    'a mix with one undefined side, at t = 0'
  );
  t.equal(
    evaluateColor({ op: 'interpolateSRGB', a: RED, b: BLUE, t: NaN }),
    null,
    'a mix at an undefined t'
  );
  t.equal(
    evaluateColor({
      op: 'gradient',
      space: 'oklab',
      stops: [RED, BLUE, { op: 'map', map: 'magma', t: NaN }],
      t: 0,
    }),
    null,
    'a gradient with one undefined stop, at a t far from it'
  );
  t.equal(
    evaluateColor({ op: 'rgb', channels: [0.5, NaN, 0.5] }),
    null,
    'rgb with one channel undefined'
  );
  t.equal(
    evaluateColor({ op: 'rgb', channels: [0.5, 0.5, 0.5], alpha: Infinity }),
    null,
    'rgb with its alpha undefined'
  );
  t.equal(
    evaluateColor({ op: 'withAlpha', color: RED, alpha: NaN }),
    null,
    'withAlpha, alpha undefined'
  );
  t.equal(
    evaluateColor({ op: 'lighten', color: RED, amount: NaN }),
    null,
    'lighten, amount undefined'
  );
  const nothing: T = { op: 'map', map: 'viridis', t: NaN };
  t.deepEqual(
    evaluateColor({ op: 'fallback', color: nothing, otherwise: GRAY }),
    [0.5, 0.5, 0.5, 1],
    'fallback(undefined, css) is the css color'
  );
  t.equal(
    evaluateColor({ op: 'fallback', color: nothing, otherwise: nothing }),
    null,
    'fallback(undefined, undefined) is undefined'
  );
  const choice = (t: number): T => ({ op: 'if', no: nothing, yes: RED, t, text: '' });
  t.deepEqual(evaluateColor(choice(1)), [1, 0, 0, 1], 'if: the color not taken may be undefined');
  t.equal(evaluateColor(choice(0)), null, 'if: the color taken may not');
  t.equal(evaluateColor(choice(NaN)), null, 'if: nor the condition');
  t.ok(
    near(
      evaluateColor({
        op: 'lighten',
        color: { op: 'fallback', color: nothing, otherwise: GRAY },
        amount: 0.1,
      }),
      clampColor(lighten([0.5, 0.5, 0.5, 1], 0.1))
    ),
    'lighten(fallback(undefined, css), 0.1) is defined'
  );
  t.end();
});

test('2021: the compiled tree writes what evaluateColor gives, to the last bit of a Float32', t => {
  // Random trees over every node, at random leaves (some not finite),
  // through every map; the compiled form must agree exactly.
  let seed = 1;
  const rand = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const leaf = () => {
    const r = rand();
    return r < 0.05 ? NaN : r < 0.08 ? Infinity : rand() * 3 - 1;
  };
  const SIMPLE: (() => T)[] = [
    () => BRIGHT,
    () => GRAY,
    () => ({ op: 'map', map: COLOR_MAPS[Math.floor(rand() * COLOR_MAPS.length)].name, t: leaf() }),
    () => ({ op: 'rgb', channels: [leaf(), leaf(), leaf()], alpha: leaf() }),
    () => ({ op: 'hsl', channels: [leaf() * 400, leaf(), leaf()] }),
    () => ({ op: 'oklch', channels: [leaf(), leaf() * 0.2, leaf() * 360], alpha: leaf() }),
  ];
  const tree = (depth: number): T => {
    const r = rand();
    if (depth === 0 || r < 0.3) return SIMPLE[Math.floor(rand() * SIMPLE.length)]();
    const mix = ['interpolateOklab', 'interpolateSRGB', 'interpolateLinear'] as const;
    if (r < 0.5) {
      const op = mix[Math.floor(rand() * 3)];
      return { op, a: tree(depth - 1), b: tree(depth - 1), t: leaf() };
    }
    if (r < 0.6) {
      const space = (['oklab', 'srgb', 'linear'] as const)[Math.floor(rand() * 3)];
      const stops = Array.from({ length: 2 + Math.floor(rand() * 3) }, () => tree(depth - 1));
      return { op: 'gradient', space, stops, t: leaf() };
    }
    if (r < 0.7) return { op: 'withAlpha', color: tree(depth - 1), alpha: leaf() };
    if (r < 0.85) {
      const op = rand() < 0.5 ? 'lighten' : 'darken';
      return { op, color: tree(depth - 1), amount: leaf() * 0.3 };
    }
    if (r < 0.92) {
      return { op: 'if', no: tree(depth - 1), yes: tree(depth - 1), t: leaf(), text: '' };
    }
    return { op: 'fallback', color: tree(depth - 1), otherwise: tree(depth - 1) };
  };
  let bad = 0;
  let defined = 0;
  let firsts = 0;
  const N = 2000;
  for (let n = 0; n < N; n++) {
    const tr = tree(3);
    const values = Float64Array.from(colorLeaves(tr));
    // The first leaf, found without listing the rest (ticket 2745).
    if (!Object.is(firstColorLeaf(tr), colorLeaves(tr)[0])) firsts++;
    const run = compileColorTree(mapColorTree(tr, (_l, k) => k));
    const out = new Float32Array(8).fill(7);
    const ok = run(values, out, 4);
    const want = evaluateColor(tr);
    if (
      want === null ? ok : !ok || !Float32Array.from(want).every((x, i) => Object.is(x, out[4 + i]))
    )
      bad++;
    if (want !== null) defined++;
    if (out[0] !== 7 || (!ok && out[4] !== 7)) bad++;
  }
  t.equal(bad, 0, `${N} trees, ${defined} defined: every one agrees`);
  t.equal(firsts, 0, 'and the first leaf of each is the first of its leaves');
  t.end();
});
