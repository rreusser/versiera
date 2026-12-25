---
tags: [polygon, points, lists, editable, sliders, javascript, 2d]
order: 156.206
section: geometry
see: [points, drawings]
draft: true
---

```json
{
  "view": {
    "x-range": [-6, 6],
    "y-range": [-4.6, 4.6],
    "aspect": 1
  },
  "style": {
    "background": "#f6f1e4",
    "frame-visible": false,
    "tick-visible": false,
    "label-visible": false,
    "axis-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false
  },
  "cells": [
    {
      "text": "# Bending hexagon tilings\n\nEach of these patterns covers the plane with copies of two hexagons, one pink and one blue. Mirrored copies are lighter. **Drag any corner**: the rest of the tiling moves so that every pink tile still matches every other pink tile, and every blue one every other blue one."
    },
    {
      "value": "tiling := 7",
      "slider": {
        "min": 0,
        "max": 8,
        "step": 1
      }
    },
    {
      "value": "names := ['10 free directions', '8 free directions', '6 free directions', '5 free directions', '4 free directions', '3 free directions', '2 free directions', '1 free direction', 'No free directions']"
    },
    {
      "value": "text(names[tiling], view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 14],
        "text-size": 22,
        "text-color": "#17296b",
        "text-halo-color": "#f6f1e4",
        "text-halo-width": 5
      }
    },
    {
      "text": "The slider steps through nine tilings, each with fewer ways to bend than the one before. The count leaves out moving, turning and resizing the whole pattern.\n\n- With **10**, each tile sits beside a copy of itself turned by half a turn, and nearly any corner goes where you pull it.\n- With **1**, the whole pattern runs along a single track. Pull any corner and all the others are decided.\n- With **0**, nothing moves. This tiling is rigid: its hexagons can't change shape at all without breaking the pattern.\n\nPress *Let it drift* to push every corner at random and see what is left once the tiles have to match."
    },
    {
      "folder": "Drawing",
      "cells": [
        {
          "value": "V",
          "display": {
            "point-color": "#f6f1e4",
            "point-size": 10,
            "point-line-color": "#17296b",
            "point-line-width": 2
          }
        },
        {
          "value": "corner(q) := V[I[q]] + A[q] * P[0] + B[q] * P[1]"
        },
        {
          "value": "{ polygon([corner(6 * k + j) + a * R[0] + b * R[1] : j in 0..5]) : k in 0..15, a in -4..4, b in -2..2 }",
          "display": {
            "polygon-fill-color": "color(['#f95da6', '#fbb3d2', '#1b80b2', '#8fc3dc'])[K[k]]",
            "polygon-fill-opacity": 1,
            "polygon-line-color": "#17296b",
            "polygon-line-width": 2
          }
        }
      ]
    },
    {
      "folder": "The tiling, written by the script",
      "collapsed": true,
      "cells": [
        {
          "value": "V := [(0.3772, -0.044), (0.8587, -0.6312), (1.613, -0.7192), (1.924, -0.0263), (1.4796, 0.5896), (0.7202, 0.5839), (-0.3772, 0.044), (-0.8587, 0.6312), (-1.613, 0.7192), (-1.924, 0.0263), (-1.4796, -0.5896), (-0.7202, -0.5839), (-1.9256, -2.5616), (-1.4441, -1.9743), (-0.6897, -1.8864), (-0.3788, -2.5793), (-0.8232, 2.016), (-1.5826, 2.0217), (1.9256, 2.5616), (1.4441, 1.9743), (0.6897, 1.8864), (0.3788, 2.5793), (0.8232, -2.016), (1.5826, -2.0217), (-0.4436, 1.2672), (0.3147, 1.226), (0.4436, -1.2672), (-0.3147, -1.226), (1.8591, 1.3384), (-1.9881, 1.3796), (-1.8591, -1.3384), (1.9881, -1.3796)]",
          "editable": true
        },
        {
          "value": "P := [(4.6055, 0), (0, 5.2111)]",
          "editable": true
        },
        {
          "value": "R := [(4.6055, 0), (0, 5.2111)]",
          "editable": true
        },
        {
          "value": "I := [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0, 6, 7, 24, 25, 5, 6, 0, 1, 26, 27, 11, 12, 18, 19, 28, 29, 17, 18, 12, 13, 30, 31, 23, 10, 9, 3, 2, 31, 30, 4, 3, 9, 8, 29, 28, 22, 21, 15, 14, 27, 26, 16, 15, 21, 20, 25, 24, 10, 11, 27, 14, 13, 30, 4, 5, 25, 20, 19, 28, 22, 23, 31, 2, 1, 26, 16, 17, 29, 8, 7, 24]",
          "editable": true
        },
        {
          "value": "A := [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 1, -1, 0, 0, 0, -1, -1, 1, 1, 0, 0, 0, 1, -1, -1, 0, 0, 0, -1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1]",
          "editable": true
        },
        {
          "value": "B := [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, -1, -1, -1, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 1, 1, -1, 0, -1, -1, -1, -1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1]",
          "editable": true
        },
        {
          "value": "K := [0, 0, 1, 1, 1, 1, 0, 0, 2, 2, 3, 3, 3, 3, 2, 2]",
          "editable": true
        }
      ]
    },
    {
      "text": "## How it works\n\nA tiling is a list of corners and the two steps that repeat it. It is a true tiling when all the pink tiles have the same 15 distances between their corners, and all the blue tiles do too. When you drag, a short script under the plot nudges the corners with Newton's method until those distances agree again.\n\nThe free directions are the small moves of the corners that change none of the distances to first order. These counts come from arithmetic on a computer rather than a proof, and each one is for that arrangement of neighbors, with tiles meeting corner to corner."
    }
  ]
}
```

```js
// The numbers of each tiling: its shape and turn per tile, how its corners
// are shared (corner * 49 + 7 * (column + 3) + row + 3), and where they start.
const tilings = [
  {
    shape: [0, 1, 1, 0],
    flip: [0, 0, 0, 0],
    codes: [
      24, 73, 122, 171, 220, 269, 318, 367, 24, 269, 128, 79, 79, 30, 373, 221, 172, 318, 373, 324,
      178, 129, 270, 221,
    ],
    x: [
      0.34548, 0.14663, -0.55375, 0.77087, -0.97758, 0.2394, -1.14301, -0.5184, -0.38996, -1.013,
      0.17726, -0.42969, 1.72039, 0.08997, 0.82116, 0.71421, 5.19513, -0.02383, 3.28723, 1.13985,
    ],
  },
  {
    shape: [0, 1, 0, 1],
    flip: [0, 0, 0, 0],
    codes: [
      24, 73, 122, 171, 220, 269, 318, 367, 24, 269, 128, 79, 221, 172, 318, 79, 30, 373, 129, 270,
      221, 373, 324, 178,
    ],
    x: [
      0.36356, 0.29096, -0.31784, 0.41433, -1.43858, 0.08754, -1.12378, -0.60926, -0.44238,
      -0.73264, 0.26688, -0.3617, 1.61931, 0.24888, 1.07283, 0.66189, 6.11577, 0.32268, 3.86383,
      1.18493,
    ],
  },
  {
    shape: [0, 0, 1, 1],
    flip: [0, 0, 0, 0],
    codes: [
      24, 73, 122, 171, 220, 269, 221, 172, 24, 269, 318, 367, 319, 270, 221, 367, 128, 79, 79, 30,
      178, 129, 368, 319,
    ],
    x: [
      0.22498, 0.45948, -0.39977, 0.86005, -1.09212, 0.5217, -1.0502, -0.15824, -0.42545, -0.55881,
      0.2669, -0.22046, 0.89166, -0.62103, 1.58401, -0.28269, 5.78304, -0.23942, 1.96753, 0.95606,
    ],
  },
  {
    shape: [0, 1, 1, 0],
    flip: [0, 0, 0, 0],
    codes: [
      24, 73, 122, 171, 128, 79, 220, 269, 24, 79, 30, 275, 373, 318, 367, 220, 275, 226, 373, 324,
      178, 129, 172, 318,
    ],
    x: [
      -0.33477, 0.15684, -0.86471, 0.64379, -1.49346, 0.27538, -1.9309, -0.9339, 0.91432, -0.30217,
      0.38438, 0.18477, 1.92754, -0.25583, 1.3976, 0.23111, 5.05002, -0.1594, 4.4872, 1.04648,
    ],
  },
  {
    shape: [0, 1, 0, 1],
    flip: [0, 0, 0, 0],
    codes: [
      24, 73, 122, 171, 220, 269, 129, 318, 24, 269, 367, 178, 318, 221, 172, 361, 73, 24, 318, 129,
      80, 368, 270, 221,
    ],
    x: [
      0.24458, 0.32621, -0.33118, 0.76979, -0.8871, 0.30102, -0.98337, -0.41939, -0.29944, -0.66645,
      0.37259, -0.38961, 0.8005, 0.79498, 1.08343, -0.71655, 2.73882, -0.02032, 1.19621, 2.18185,
    ],
  },
  {
    shape: [0, 0, 0, 1],
    flip: [0, 0, 0, 0],
    codes: [
      24, 73, 17, 122, 171, 129, 269, 213, 73, 24, 80, 220, 220, 276, 318, 367, 311, 269, 172, 123,
      165, 367, 318, 374,
    ],
    x: [
      0.186, -0.86391, -0.30597, -0.28695, -1.43413, -1.24891, -0.94217, -1.82588, 0.64203, 0.22398,
      0.15007, 0.80095, 1.09807, 1.31188, 0.6061, 1.88885, 1.15944, -0.21723, 2.31679, 4.74085,
    ],
  },
  {
    shape: [0, 1, 1, 1],
    flip: [0, 0, 0, 0],
    codes: [
      24, 73, 17, 122, 171, 129, 220, 269, 213, 73, 24, 80, 311, 269, 220, 276, 318, 367, 318, 374,
      172, 123, 165, 367,
    ],
    x: [
      0.15503, -0.62121, -0.47568, -0.26168, -1.70255, -1.77314, -1.07184, -2.13267, 0.77775,
      0.4712, 0.14705, 0.83073, 1.40047, 1.56362, 0.76977, 1.92314, 1.25742, 0.00691, 3.09504,
      4.7887,
    ],
  },
  {
    shape: [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1],
    flip: [0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0],
    codes: [
      24, 73, 122, 171, 220, 269, 318, 367, 416, 465, 514, 563, 612, 661, 710, 759, 808, 857, 906,
      955, 1004, 1053, 1102, 1151, 24, 318, 367, 1200, 1249, 269, 318, 24, 73, 1298, 1347, 563, 612,
      914, 963, 1396, 1445, 857, 906, 604, 653, 1494, 1543, 1151, 521, 472, 171, 122, 1550, 1501,
      213, 164, 465, 416, 1438, 1389, 1117, 1068, 759, 710, 1355, 1306, 793, 744, 1053, 1004, 1241,
      1192, 521, 570, 1354, 709, 660, 1501, 213, 262, 1242, 1005, 956, 1389, 1117, 1166, 1558, 130,
      81, 1306, 793, 842, 1430, 408, 359, 1192,
    ],
    x: [
      0.37717, -0.04397, 0.8587, -0.63123, 1.61303, -0.71917, 1.92395, -0.0263, 1.4796, 0.58958,
      0.72018, 0.58387, -0.37717, 0.04397, -0.8587, 0.63123, -1.61303, 0.71917, -1.92395, 0.0263,
      -1.4796, -0.58958, -0.72018, -0.58387, 2.67993, 2.64954, 3.16146, 3.2368, 3.91579, 3.32474,
      4.22671, 2.63187, 3.78236, 2.01599, 3.02294, 2.0217, -2.67993, -2.64954, -3.16146, -3.2368,
      -3.91579, -3.32474, -4.22671, -2.63187, -3.78236, -2.01599, -3.02294, -2.0217, -0.44361,
      1.2672, 0.31471, 1.22601, 0.44361, -1.2672, -0.31471, -1.22601, 1.85914, 1.33837, 2.61747,
      1.37956, -1.85914, -1.33837, -2.61747, -1.37956, 4.60552, 0, 0, 5.21114,
    ],
  },
  {
    shape: [0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1],
    flip: [0, 0, 1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0],
    codes: [
      24, 73, 122, 171, 220, 269, 318, 367, 416, 465, 514, 563, 612, 661, 710, 759, 808, 857, 906,
      955, 1004, 1053, 1102, 1151, 24, 318, 367, 1200, 1249, 269, 318, 24, 73, 1298, 1347, 563, 612,
      914, 963, 1396, 1445, 857, 906, 604, 653, 1494, 1543, 1151, 1550, 1501, 521, 472, 171, 122,
      1438, 1389, 213, 164, 465, 416, 1355, 1306, 1117, 1068, 759, 710, 1241, 1192, 793, 744, 1053,
      1004, 660, 1501, 521, 570, 1354, 709, 956, 1389, 213, 262, 1242, 1005, 81, 1306, 1117, 1166,
      1558, 130, 359, 1192, 793, 842, 1430, 408,
    ],
    x: [
      0.17346, -0.03528, 0.96337, -1.10286, 2.14098, -0.48894, 2.17496, -0.13656, 1.84791, -0.00102,
      1.501, -0.07158, -0.17346, 0.03528, -0.96337, 1.10286, -2.14098, 0.48894, -2.17496, 0.13656,
      -1.84791, 0.00102, -1.501, 0.07158, 2.46104, 2.65814, 3.25095, 3.72571, 4.42857, 3.11179,
      4.46254, 2.75941, 4.1355, 2.62387, 3.78858, 2.69443, -2.46104, -2.65814, -3.25095, -3.72571,
      -4.42857, -3.11179, -4.46254, -2.75941, -4.1355, -2.62387, -3.78858, -2.69443, -0.68237,
      1.3182, 0.56954, 0.87502, 0.68237, -1.3182, -0.56954, -0.87502, 1.60521, 1.30465, 2.85712,
      1.74783, -1.60521, -1.30465, -2.85712, -1.74783, 4.57517, 0, 0, 5.24571,
    ],
  },
];

const pairs = [];
for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) pairs.push([a, b]);

let t; // the tiling shown
let x; // its corners, then its two repeats
let shown; // the 32 handles as last written
let writing = false;

const corner = (x, [k, m, n]) => {
  const L = 2 * t.corners;
  return [x[2 * k] + m * x[L] + n * x[L + 2], x[2 * k + 1] + m * x[L + 1] + n * x[L + 3]];
};

/** Solve `A d = g` for a symmetric positive `A`, by Cholesky. */
function solve(A, g, N) {
  for (let i = 0; i < N; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i * N + j];
      for (let k = 0; k < j; k++) s -= A[i * N + k] * A[j * N + k];
      A[i * N + j] = i === j ? Math.sqrt(Math.max(s, 1e-14)) : s / A[j * N + j];
    }
  }
  const d = Float64Array.from(g);
  for (let i = 0; i < N; i++) {
    for (let k = 0; k < i; k++) d[i] -= A[i * N + k] * d[k];
    d[i] /= A[i * N + i];
  }
  for (let i = N - 1; i >= 0; i--) {
    for (let k = i + 1; k < N; k++) d[i] -= A[k * N + i] * d[k];
    d[i] /= A[i * N + i];
  }
  return d;
}

/**
 * One Newton step toward "every copy of a tile matches the first": the 15
 * distances between its corners agree. The middle, the turn and the area of
 * the repeating cell are held, so only bending is left. `pull` adds a corner
 * and where it should go.
 */
function step(x, home, stay, pull) {
  const N = x.length;
  const L = N - 4;
  const A = new Float64Array(N * N);
  const g = new Float64Array(N);
  let error = 0;
  const row = (entries, r, w) => {
    for (const [a, u] of entries) {
      g[a] -= w * u * r;
      for (const [b, v] of entries) A[a * N + b] += w * u * v;
    }
  };
  const P = t.tiles.map(tile => tile.map(v => corner(x, v)));
  const first = [t.shape.indexOf(0), t.shape.indexOf(1)];
  t.tiles.forEach((tile, i) => {
    const f = first[t.shape[i]];
    if (f === i) return;
    for (const [a, b] of pairs) {
      const e = new Map();
      const add = (k, v) => e.set(k, (e.get(k) ?? 0) + v);
      let r = 0;
      for (const [q, sign] of [
        [i, 1],
        [f, -1],
      ]) {
        const dx = P[q][a][0] - P[q][b][0];
        const dy = P[q][a][1] - P[q][b][1];
        r += sign * (dx * dx + dy * dy);
        for (const [c, s] of [
          [a, 2 * sign],
          [b, -2 * sign],
        ]) {
          const [k, m, n] = t.tiles[q][c];
          add(2 * k, s * dx);
          add(2 * k + 1, s * dy);
          add(L, s * m * dx);
          add(L + 1, s * m * dy);
          add(L + 2, s * n * dx);
          add(L + 3, s * n * dy);
        }
      }
      error += r * r;
      row([...e], r, 1);
    }
  });
  const h = t.x;
  const area = x[L] * x[L + 3] - x[L + 1] * x[L + 2];
  const hold = (entries, r) => {
    error += r * r;
    row(entries, r, 1);
  };
  hold(
    [
      [L, x[L + 3]],
      [L + 3, x[L]],
      [L + 1, -x[L + 2]],
      [L + 2, -x[L + 1]],
    ],
    area - t.area
  );
  hold(
    [
      [L, -h[L + 1]],
      [L + 1, h[L]],
    ],
    h[L] * x[L + 1] - h[L + 1] * x[L]
  );
  for (const c of [0, 1]) {
    const e = [];
    let r = 0;
    for (let k = c; k < L; k += 2) {
      e.push([k, 1]);
      r += x[k] - h[k];
    }
    hold(e, r);
  }
  if (pull) {
    const [k, m, n] = pull.at;
    const p = corner(x, pull.at);
    for (const c of [0, 1]) {
      row(
        [
          [2 * k + c, 1],
          [L + c, m],
          [L + 2 + c, n],
        ],
        p[c] - pull.to[c],
        1e-3
      );
    }
  }
  for (let a = 0; a < N; a++) {
    A[a * N + a] += stay;
    g[a] -= stay * (x[a] - home[a]);
  }
  const d = solve(A, g, N);
  return { x: x.map((v, a) => v + d[a]), error: Math.sqrt(error) };
}

const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Whether every tile is still a hexagon: no crossing sides, no needle, none collapsed. */
function sound(x) {
  return [0, 1].every(s => {
    const p = t.tiles[t.shape.indexOf(s)].map(v => corner(x, v));
    for (let i = 0; i < 6; i++) {
      const a = p[i];
      const b = p[(i + 1) % 6];
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.06) return false;
      if (Math.hypot(a[0] - p[(i + 3) % 6][0], a[1] - p[(i + 3) % 6][1]) > 3.4) return false;
      for (let j = i + 2; j < 6 && (j + 1) % 6 !== i; j++) {
        const c = p[j];
        const d = p[(j + 1) % 6];
        if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0)
          return false;
      }
    }
    return true;
  });
}

/** The nearest true tiling to `guess`, or null when none is near the one shown. */
function settle(guess) {
  let y = guess;
  let care = 1e-2; // short steps while far away, full ones near the end
  for (let k = 0; k < 24; k++) {
    const next = step(y, y, care);
    care = Math.max(1e-9, Math.min(1e-2, 0.03 * next.error));
    if (next.error < 1e-9) {
      const near = !x || y.every((v, a) => Math.abs(v - x[a]) < 0.8);
      return near && sound(y) ? y : null;
    }
    y = next.x;
  }
  return null;
}

function dragTo(pull) {
  for (const part of [1, 0.5, 0.2]) {
    const p = corner(x, pull.at);
    const to = [0, 1].map(c => p[c] + part * (pull.to[c] - p[c]));
    let y = x;
    for (let k = 0; k < 6; k++) y = step(y, x, 1e-5, { at: pull.at, to }).x;
    y = settle(y);
    if (y) {
      x = y;
      return;
    }
  }
}

/** The same repeats by their two shortest steps, so few copies fill the view. */
function shortest(p, q) {
  for (let i = 0; i < 20; i++) {
    if (Math.hypot(...p) > Math.hypot(...q)) [p, q] = [q, p];
    const m = Math.round((p[0] * q[0] + p[1] * q[1]) / (p[0] * p[0] + p[1] * p[1]));
    if (m === 0) break;
    q = [q[0] - m * p[0], q[1] - m * p[1]];
  }
  return [p, q];
}

/** For each corner, the copy of it nearest the middle of the view. */
function middle(each, at, f) {
  return each.flatMap(([a, b]) =>
    Array.from({ length: t.corners }, (_, k) => {
      let best;
      let least = Infinity;
      for (let m = -2; m <= 2; m++) {
        for (let n = -2; n <= 2; n++) {
          const v = [k, a + f * m, b + f * n];
          const far = Math.hypot(...at(v));
          if (far < least - 1e-6) [least, best] = [far, v];
        }
      }
      return best;
    })
  );
}

/** Write the tiling into the cells above. A cell of four tiles is shown 2 by 2. */
function show() {
  const L = 2 * t.corners;
  const each =
    t.tiles.length === 4
      ? [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ]
      : [[0, 0]];
  const f = each.length === 4 ? 2 : 1;
  const mid = [0, 1].map(c => (-(f - 1) / 2) * (x[L + c] + x[L + 2 + c]));
  const at = v => corner(x, v).map((q, c) => q + mid[c]);
  t.handles ??= middle(each, at, f);
  t.mid = mid;
  shown = t.handles.map(at);
  writing = true;
  const steps = [
    [f * x[L], f * x[L + 1]],
    [f * x[L + 2], f * x[L + 3]],
  ];
  plot.setValue('P', steps);
  plot.setValue('R', shortest(...steps));
  plot.setValue('V', shown);
  writing = false;
}

function load(i) {
  const { shape, flip, codes, x: start } = tilings[i];
  const tiles = shape.map((_, q) =>
    codes
      .slice(6 * q, 6 * q + 6)
      .map(w => [Math.floor(w / 49), (Math.floor(w / 7) % 7) - 3, (w % 7) - 3])
  );
  const L = start.length - 4;
  t = { shape, flip, tiles, corners: L / 2, x: start };
  t.area = start[L] * start[L + 3] - start[L + 1] * start[L + 2];
  // Which handle each tile's corner is, and how many repeats away.
  const each =
    tiles.length === 4
      ? [
          [0, 0],
          [1, 0],
          [0, 1],
          [1, 1],
        ]
      : [[0, 0]];
  const f = each.length === 4 ? 2 : 1;
  const wrap = v => ((v % f) + f) % f;
  t.wiring = () =>
    each.flatMap(([a, b]) =>
      tiles.flatMap(tile =>
        tile.map(([k, m, n]) => {
          const h = (wrap(m + a) + f * wrap(n + b)) * t.corners + k;
          return [h, (m + a - t.handles[h][1]) / f, (n + b - t.handles[h][2]) / f];
        })
      )
    );
  x = null;
  x = settle(Float64Array.from(start));
  t.x = x;
  show();
  const wires = t.wiring();
  writing = true;
  plot.setValue(
    'I',
    wires.map(w => w[0])
  );
  plot.setValue(
    'A',
    wires.map(w => w[1])
  );
  plot.setValue(
    'B',
    wires.map(w => w[2])
  );
  plot.setValue(
    'K',
    each.flatMap(() => shape.map((s, i) => 2 * s + flip[i]))
  );
  writing = false;
}

const stopListening = plot.on('value', ({ name, value }) => {
  if (writing) return;
  if (name === 'tiling') {
    load(Math.round(value));
    return;
  }
  if (name !== 'V') return;
  let far = 1e-9;
  let i = -1;
  value.forEach((p, k) => {
    const d = Math.hypot(p[0] - shown[k][0], p[1] - shown[k][1]);
    if (d > far) [far, i] = [d, k];
  });
  if (i < 0) return;
  dragTo({ at: t.handles[i], to: value[i].map((q, c) => q - t.mid[c]) });
  show();
});

// Drifting pushes every corner at random and settles on the nearest tiling.
let frame = 0;
let then = 0;
let clock = 0;
function drift(now) {
  const dt = Math.min(0.05, (now - then) / 1000);
  then = now;
  clock += dt;
  const push = t.tiles.length > 4 ? 8 : 1.6; // more corners share fewer free directions
  const y = settle(
    x.map(
      (v, a) =>
        v +
        dt * (push * Math.sin(clock * (0.5 + 0.13 * (a % 7)) + 2.4 * a * a) + 0.8 * (t.x[a] - v))
    )
  );
  if (y) x = y;
  show();
  frame = requestAnimationFrame(drift);
}
const button = ui.button('Let it drift', () => {
  if (frame) {
    cancelAnimationFrame(frame);
    frame = 0;
  } else {
    then = performance.now();
    frame = requestAnimationFrame(drift);
  }
  button.setLabel(frame ? 'Stop' : 'Let it drift');
});
ui.button('Start over', () => {
  x = t.x;
  show();
});

load(Math.round(plot.getValue('tiling')));
return () => {
  cancelAnimationFrame(frame);
  stopListening();
};
```
