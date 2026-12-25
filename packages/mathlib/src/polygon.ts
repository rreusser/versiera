/*! PNPOLY, W. Randolph Franklin, as followed by Versiera's inpolygon:
 * https://wrfranklin.org/Research/Short_Notes/pnpoly.html (license text
 * as matplotlib v2.2.5 ships it, LICENSE/pnpoly.license)
 *
 * SPDX-License-Identifier: LicenseRef-PNPOLY
 *
 * Copyright (c) 1970-2003, Wm. Randolph Franklin
 *
 * Permission is hereby granted, free of charge, to any person obtaining
 * a copy of this software and associated documentation files (the
 * "Software"), to deal in the Software without restriction, including
 * without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to
 * permit persons to whom the Software is furnished to do so, subject to
 * the following conditions:
 *
 *    1. Redistributions of source code must retain the above copyright
 *       notice, this list of conditions and the following disclaimers.
 *    2. Redistributions in binary form must reproduce the above
 *       copyright notice in the documentation and/or other materials
 *       provided with the distribution.
 *    3. The name of W. Randolph Franklin may not be used to endorse or
 *       promote products derived from this Software without specific
 *       prior written permission.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
 * EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
 * NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
 * LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
 * OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
 * WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */

/**
 * `inpolygon(z, v1, v2, …, vn)` (ADR D37 §5, ticket 0510): whether the
 * point `z` lies in the polygon with vertices `v1 … vn` (n ≥ 3), each a
 * complex number `x + y i` or a point `(x, y)` (ticket 0612, read as
 * `x + y i` by `elaborate`). The even-odd rule, as the polygon drawing
 * fills (ticket 0467), and a point on an edge or a vertex is inside. A
 * `NaN` coordinate is outside.
 *
 * The signature is variadic (`OperationSignature.variadic`): its emits
 * take the arguments as a rest parameter. On the GPU the test is
 * unrolled over the n edges at codegen (n is fixed by the text): one
 * call of an edge helper per edge, summed, so each vertex that reads a
 * slider is a uniform and dragging it rebuilds nothing.
 *
 * Provenance (ticket 1230): the crossing test (`for (i = 0, j = n − 1;
 * i < n; j = i++)`, a crossing when the edge straddles y and z is left
 * of its intersection) is W. Randolph Franklin's PNPOLY,
 * https://wrfranklin.org/Research/Short_Notes/pnpoly.html, under its
 * permissive license, whose notice is the `/*!` block at the top of
 * this file (ticket 1231).
 * The on-edge tolerance and the distance (`polydist`) are Versiera's.
 */

import type { MultiTargetOperation } from './operation.js';
import { latexOperator } from './latex-notation.js';

type Point = number | { re: number; im: number };

/** The relative tolerance of the boundary test: f64 on the CPU, f32 on the GPU. */
const TOLERANCE = { js: 1e-12, gpu: 1e-6 } as const;

const re = (p: Point): number => (typeof p === 'number' ? p : p.re);
const im = (p: Point): number => (typeof p === 'number' ? 0 : p.im);

/**
 * Whether `(x, y)` is on the segment from `a` to `b`: its distance from
 * the line is at most τ·|b − a| and its projection falls on the segment.
 * A zero-length edge is its one point.
 */
function onSegment(x: number, y: number, ax: number, ay: number, bx: number, by: number): boolean {
  const ex = bx - ax;
  const ey = by - ay;
  const px = x - ax;
  const py = y - ay;
  const len2 = ex * ex + ey * ey;
  if (len2 === 0) return px === 0 && py === 0;
  const tau = TOLERANCE.js;
  const cross = ex * py - ey * px;
  const along = px * ex + py * ey;
  return Math.abs(cross) <= tau * len2 && along >= -tau * len2 && along <= len2 * (1 + tau);
}

/** Whether the edge from `a` to `b` crosses the ray from `(x, y)` in +x. */
function crosses(x: number, y: number, ax: number, ay: number, bx: number, by: number): boolean {
  return ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax;
}

/** Whether a coordinate of `z` or of a vertex is `NaN`. */
function anyNaN(z: Point, vertices: readonly Point[]): boolean {
  if (Number.isNaN(re(z)) || Number.isNaN(im(z))) return true;
  for (const v of vertices) if (Number.isNaN(re(v)) || Number.isNaN(im(v))) return true;
  return false;
}

/** The test itself, on the CPU. */
export function inPolygon(z: Point, ...vertices: Point[]): boolean {
  if (anyNaN(z, vertices)) return false;
  const x = re(z);
  const y = im(z);
  let inside = false;
  let a = vertices[vertices.length - 1];
  for (const b of vertices) {
    if (onSegment(x, y, re(a), im(a), re(b), im(b))) return true;
    if (crosses(x, y, re(a), im(a), re(b), im(b))) inside = !inside;
    a = b;
  }
  return inside;
}

/**
 * One edge from `a` to `b`, as two counts: whether a ray from `z` in +x
 * crosses it (the even-odd count), and whether `z` is on it.
 *
 * No branch in WGSL: `&` on booleans, never `&&` or `if`. A complex field
 * tests its `omit` many times a pixel, and with a branch or more for every
 * edge of each test SwiftShader never finished its shader (ticket 2759). A
 * level edge divides by zero, and `select` drops that value.
 */
const WGSL_EDGE = `fn versiera_pip_edge(z: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let e = b - a;
  let p = z - a;
  let len2 = dot(e, e);
  let along = dot(p, e);
  let near = (abs(e.x * p.y - e.y * p.x) <= ${TOLERANCE.gpu} * len2) & (along >= -${TOLERANCE.gpu} * len2) & (along <= len2 * (1.0 + ${TOLERANCE.gpu}));
  let on = select(near, (p.x == 0.0) & (p.y == 0.0), len2 == 0.0);
  let left = z.x < (b.x - a.x) * (z.y - a.y) / (b.y - a.y) + a.x;
  let crosses = select(false, left, (a.y > z.y) != (b.y > z.y));
  return vec2<f32>(select(0.0, 1.0, crosses), select(0.0, 1.0, on));
}`;

/** Inside when on an edge or after an odd number of crossings. */
const WGSL_INSIDE = `fn versiera_pip_inside(s: vec2<f32>) -> bool {
  return (s.y > 0.0) | (fract(s.x * 0.5) > 0.25);
}`;

/** The unrolled test: one edge call per edge, from vn back to v1. */
function unrolled(z: string, vs: readonly string[]): string {
  const edges = vs.map(
    (b, i) => `versiera_pip_edge(${z}, ${vs[(i + vs.length - 1) % vs.length]}, ${b})`
  );
  return `versiera_pip_inside(${edges.join(' + ')})`;
}

export function createInPolygonOperation(): MultiTargetOperation {
  return {
    name: 'inpolygon',
    fullName: 'Point in polygon',
    documentation:
      'Whether z lies in the polygon with vertices v1, v2, …, vn (n ≥ 3, each x + y i or a point (x, y)), by the ' +
      'even-odd rule, as `polygon` fills; a point on an edge or a vertex is inside. ' +
      'For `display.omit` and conditions: `!inpolygon(z, v1, v2, v3)` is the outside.',
    url: 'https://en.wikipedia.org/wiki/Point_in_polygon',
    params: ['z', 'v1', 'v2', 'v3'],
    signatures: [
      {
        argTypes: ['complex', 'complex', 'complex', 'complex'],
        variadic: true,
        points: true,
        returnType: 'boolean',
        targets: {
          // JS calls it by its runtime binding, `inpolygon$variadic`.
          'js-runtime': {
            evaluate: (...args: unknown[]) => inPolygon(...(args as [Point, ...Point[]])),
          },
          wgsl: {
            codegen: (z: string, ...vs: string[]) => unrolled(z, vs),
            helpers: { versiera_pip_edge: WGSL_EDGE, versiera_pip_inside: WGSL_INSIDE },
          },
          latex: latexOperator('inpolygon'),
          string: { codegen: (...args: string[]) => `inpolygon(${args.join(', ')})` },
        },
      },
    ],
  };
}

// ── polydist (ticket 0611, D37 G5) ──────────────────────────────────

/** The squared distance from `(x, y)` to the segment from `a` to `b`. */
function segmentDistance2(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const ex = bx - ax;
  const ey = by - ay;
  const px = x - ax;
  const py = y - ay;
  const len2 = ex * ex + ey * ey;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, (px * ex + py * ey) / len2));
  const dx = px - t * ex;
  const dy = py - t * ey;
  return dx * dx + dy * dy;
}

/**
 * `polydist(z, v1, …, vn)` on the CPU: the distance from `z` to the
 * nearest edge, negative inside by the even-odd rule (as `inPolygon`),
 * positive outside, and 0 on an edge or a vertex (within `inPolygon`'s
 * tolerance). A `NaN` coordinate gives `NaN`.
 */
export function polygonDistance(z: Point, ...vertices: Point[]): number {
  if (anyNaN(z, vertices)) return NaN;
  const x = re(z);
  const y = im(z);
  let inside = false;
  let d2 = Infinity;
  let a = vertices[vertices.length - 1];
  for (const b of vertices) {
    if (onSegment(x, y, re(a), im(a), re(b), im(b))) return 0;
    d2 = Math.min(d2, segmentDistance2(x, y, re(a), im(a), re(b), im(b)));
    if (crosses(x, y, re(a), im(a), re(b), im(b))) inside = !inside;
    a = b;
  }
  return (inside ? -1 : 1) * Math.sqrt(d2);
}

/**
 * One edge from `a` to `b`, as (crossings, squared distance): whether a
 * ray from `z` in +x crosses it, and the squared distance from `z` to it,
 * 0 when `z` is on it within the tolerance `inpolygon` uses.
 */
const WGSL_DIST_EDGE = `fn versiera_pd_edge(z: vec2<f32>, a: vec2<f32>, b: vec2<f32>) -> vec2<f32> {
  let on = versiera_pip_edge(z, a, b);
  let e = b - a;
  let p = z - a;
  let len2 = dot(e, e);
  let t = select(clamp(dot(p, e) / len2, 0.0, 1.0), 0.0, len2 == 0.0);
  let d = p - t * e;
  return vec2<f32>(on.x, select(dot(d, d), 0.0, on.y > 0.0));
}`;

/** Two edges' (crossings, squared distance) as one: the sum and the nearer. */
const WGSL_DIST_JOIN = `fn versiera_pd_join(s: vec2<f32>, t: vec2<f32>) -> vec2<f32> {
  return vec2<f32>(s.x + t.x, min(s.y, t.y));
}`;

/** The signed distance: negative after an odd number of crossings. */
const WGSL_DIST_SIGNED = `fn versiera_pd_signed(s: vec2<f32>) -> f32 {
  return select(1.0, -1.0, fract(s.x * 0.5) > 0.25) * sqrt(s.y);
}`;

/** The unrolled distance: one edge call per edge, from vn back to v1, joined left to right. */
function unrolledDistance(z: string, vs: readonly string[]): string {
  const edges = vs.map(
    (b, i) => `versiera_pd_edge(${z}, ${vs[(i + vs.length - 1) % vs.length]}, ${b})`
  );
  const joined = edges.reduce((s, e) => `versiera_pd_join(${s}, ${e})`);
  return `versiera_pd_signed(${joined})`;
}

export function createPolygonDistanceOperation(): MultiTargetOperation {
  return {
    name: 'polydist',
    fullName: 'Signed distance to a polygon',
    documentation:
      'The distance from z to the nearest edge of the polygon with vertices v1, v2, …, vn ' +
      '(n ≥ 3, each x + y i or a point (x, y)): negative inside by the even-odd rule, as ' +
      '`inpolygon` and `polygon`, positive outside, 0 on an edge or a vertex. ' +
      'For soft edges per pixel: `opacity: "max(0, min(1, 0.5 - 4 * polydist(z, v1, v2, v3)))"`.',
    url: 'https://en.wikipedia.org/wiki/Signed_distance_function',
    params: ['z', 'v1', 'v2', 'v3'],
    signatures: [
      {
        argTypes: ['complex', 'complex', 'complex', 'complex'],
        variadic: true,
        points: true,
        returnType: 'real',
        targets: {
          'js-runtime': {
            evaluate: (...args: unknown[]) => polygonDistance(...(args as [Point, ...Point[]])),
          },
          wgsl: {
            codegen: (z: string, ...vs: string[]) => unrolledDistance(z, vs),
            helpers: {
              versiera_pip_edge: WGSL_EDGE,
              versiera_pd_edge: WGSL_DIST_EDGE,
              versiera_pd_join: WGSL_DIST_JOIN,
              versiera_pd_signed: WGSL_DIST_SIGNED,
            },
          },
          latex: latexOperator('polydist'),
          string: { codegen: (...args: string[]) => `polydist(${args.join(', ')})` },
        },
      },
    ],
  };
}
