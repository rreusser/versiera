/**
 * A set of points over two intervals, drawn as a filled region (D54 §1,
 * ticket 1356): the image of the parameter rectangle.
 *
 * 1. **Lattice.** The element is evaluated on a `REGION_SAMPLES` ×
 *    `REGION_SAMPLES` lattice of the rectangle (an open end moved inside,
 *    as a curve's is, so it is never evaluated). Each square of the
 *    lattice is two triangles.
 * 2. **Holes.** A sample that is undefined (`NaN` or infinite) drops the
 *    triangles that use it (D10: no throw).
 * 3. **Conditions.** A sample the comprehension's condition or
 *    `display.omit` leaves out is not dropped with its triangles: each
 *    triangle with such a corner is clipped where the condition changes,
 *    found by bisection along the triangle's edges in the parameters. So
 *    the fill ends where the condition does, within 2^-`CLIP_STEPS` of a
 *    lattice step, not a whole step before it. This is how an interval
 *    whose end reads the other parameter (`0 <= y <= f(x)`, ticket 1378's
 *    stand-in and its keep condition `lo <= hi`) ends where its two ends
 *    cross (ticket 1403).
 * 4. **Boundary.** Unless the caller draws none: the outline of the filled area, not the image of the
 *    rectangle's four edges: an edge of the mesh is a candidate when it
 *    has one triangle beside it, or two on the same side (a fold), and it
 *    is kept unless the plane is covered on both sides of its middle. So
 *    the disc `(u*cos(v), u*sin(v))` has no radius where `v = 0` meets
 *    `v = 2*pi`, and no line where its centre collapses to a point.
 *
 * The fill itself is the triangles; the renderer makes it one flat shade
 * where they overlap (`plot-types/region.ts`).
 */

import type { Stage, ValuePlan } from '../analysis/plan.js';
import { assignments, cutShort, memberCount, parameterValues } from './assignments.js';
import type { SweepKernel, SweepOmitKernel } from './kernels.js';
import type { SetOutput } from './outputs.js';
import { insetOpenEnds } from './sample-parametric.js';

type SweepStage = Extract<Stage, { kind: 'cpu-sample-sweep' }>;

/**
 * Lattice points along each interval: 96 squares a side. An
 * implementation choice, not part of the language (D55): it makes the
 * disc, the image of a square under `z^a` and the region under a curve
 * smooth at the default canvas size. Adaptive sampling is a later ticket
 * if a case needs it.
 */
export const REGION_SAMPLES = 97;

/** Bisection steps that place a condition's edge between two lattice samples. */
const CLIP_STEPS = 24;

/** The most samples one region sweep evaluates, all members together. */
const REGION_MAX_EVALS = 1 << 18;

/** Status of a sample. */
const OK = 0;
const UNDEFINED = 1;
const OMITTED = 2;

export function sweepRegion(
  stage: SweepStage,
  kernel: SweepKernel,
  u: Float64Array,
  read: (v: ValuePlan) => number,
  omit?: SweepOmitKernel,
  { samples = REGION_SAMPLES, outline = true }: { samples?: number; outline?: boolean } = {}
): Omit<SetOutput, 'cellId'> {
  const output = stage.output;
  if (output.kind !== 'region') throw new Error('sweepRegion: not a region stage');
  const params = stage.parameters;
  const i0 = params.findIndex(p => p.symbol === output.along[0]);
  const i1 = params.findIndex(p => p.symbol === output.along[1]);
  const b = new Float64Array(params.length);
  const steps = (i: number) => parameterValues(params[i], read, REGION_MAX_EVALS).values;
  const stepped = params.map((_, i) => i).filter(i => i !== i0 && i !== i1);
  const fixed: number[][] = [];
  assignments(stepped, params, steps, b, () => {
    fixed.push(stepped.map(i => b[i]));
    return fixed.length < REGION_MAX_EVALS;
  });

  const n = Math.max(2, samples);
  const perMember = n * n;
  const usable = Math.max(0, Math.floor(REGION_MAX_EVALS / perMember));
  const asked = memberCount(stepped, params, read);

  const vx: number[] = [];
  const vy: number[] = [];
  const triangles: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  const breakBefore: number[] = [];
  const members: number[] = [];
  let evals = 0;
  let omitEvals = 0;
  const point = new Float64Array(2);

  for (const [member, values] of fixed.slice(0, usable).entries()) {
    stepped.forEach((i, k) => (b[i] = values[k]));
    const range = (i: number, intervals: number) =>
      insetOpenEnds(
        [read(params[i].start), read(params[i].end)],
        { openStart: params[i].openStart === true, openEnd: params[i].openEnd === true },
        intervals
      );
    const [a0, a1] = range(i0, n - 1);
    const [c0, c1] = range(i1, n - 1);
    // D53 §3: an interval whose upper end is below its lower end has no members.
    if (!(a0 <= a1 && c0 <= c1)) continue;
    /** Evaluate at parameters `(s, t)`: the point into `point`, and its status. */
    const at = (s: number, t: number): number => {
      b[i0] = s;
      b[i1] = t;
      point[0] = NaN;
      point[1] = NaN;
      kernel(b, u, point);
      evals++;
      if (!(Number.isFinite(point[0]) && Number.isFinite(point[1]))) return UNDEFINED;
      if (omit) {
        omitEvals++;
        if (omit(b, u, point) !== 0) return OMITTED;
      }
      return OK;
    };
    const base = vx.length;
    const ps: number[] = [];
    const ts: number[] = [];
    const status: number[] = [];
    for (let i = 0; i < n; i++) {
      const s = i === n - 1 ? a1 : a0 + ((a1 - a0) * i) / (n - 1);
      for (let j = 0; j < n; j++) {
        const t = j === n - 1 ? c1 : c0 + ((c1 - c0) * j) / (n - 1);
        const st = at(s, t);
        ps.push(s);
        ts.push(t);
        status.push(st);
        vx.push(point[0]);
        vy.push(point[1]);
      }
    }
    // A condition's edge on the lattice edge from `p` (kept) to `q` (left
    // out), shared by the triangles on both sides of it.
    const crossings = new Map<number, number>();
    const crossing = (p: number, q: number): number => {
      const key = p < q ? p * perMember + q : q * perMember + p;
      const found = crossings.get(key);
      if (found !== undefined) return found;
      let lo = 0;
      let hi = 1;
      let x = vx[base + p];
      let y = vy[base + p];
      for (let k = 0; k < CLIP_STEPS; k++) {
        const m = (lo + hi) / 2;
        const s = ps[p] + (ps[q] - ps[p]) * m;
        const t = ts[p] + (ts[q] - ts[p]) * m;
        if (at(s, t) === OK) {
          lo = m;
          x = point[0];
          y = point[1];
        } else hi = m;
      }
      const id = vx.length;
      vx.push(x);
      vy.push(y);
      crossings.set(key, id);
      return id;
    };
    const local = (k: number) => base + k;
    const triangle = (p: number, q: number, r: number) => {
      const sp = status[p];
      const sq = status[q];
      const sr = status[r];
      if (sp === OK && sq === OK && sr === OK) {
        triangles.push(local(p), local(q), local(r));
        return;
      }
      if (sp === UNDEFINED || sq === UNDEFINED || sr === UNDEFINED) return;
      if (sp === OMITTED && sq === OMITTED && sr === OMITTED) return;
      const corners = [p, q, r];
      // Clip to the kept part: each kept corner, and a crossing on each
      // edge between a kept corner and a left-out one.
      const polygon: number[] = [];
      for (let k = 0; k < 3; k++) {
        const c = corners[k];
        const d = corners[(k + 1) % 3];
        if (status[c] === OK) polygon.push(local(c));
        if (status[c] === OK && status[d] === OMITTED) polygon.push(crossing(c, d));
        else if (status[c] === OMITTED && status[d] === OK) polygon.push(crossing(d, c));
      }
      for (let k = 1; k + 1 < polygon.length; k++) {
        triangles.push(polygon[0], polygon[k], polygon[k + 1]);
      }
    };
    const triStart = triangles.length;
    for (let i = 0; i + 1 < n; i++) {
      for (let j = 0; j + 1 < n; j++) {
        const a = i * n + j;
        const bb = (i + 1) * n + j;
        const c = (i + 1) * n + j + 1;
        const d = i * n + j + 1;
        triangle(a, bb, c);
        triangle(a, c, d);
      }
    }
    // The outline, unless the caller draws none (`ViewRanges.noOutline`).
    for (const line of outline ? boundary(vx, vy, triangles.slice(triStart)) : []) {
      if (xs.length > 0) breakBefore.push(xs.length);
      for (const v of line) {
        xs.push(vx[v]);
        ys.push(vy[v]);
        members.push(member);
      }
    }
  }

  // The extent: every vertex a triangle uses.
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const v of triangles) {
    const x = vx[v];
    const y = vy[v];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  // Unused vertices (an undefined sample) are written as 0, never drawn.
  const mx = new Float64Array(vx.length);
  const my = new Float64Array(vy.length);
  for (let k = 0; k < vx.length; k++) {
    if (Number.isFinite(vx[k])) mx[k] = vx[k];
    if (Number.isFinite(vy[k])) my[k] = vy[k];
  }
  return {
    kind: 'region',
    xs: new Float64Array(xs),
    ys: new Float64Array(ys),
    breakBefore,
    extent: triangles.length > 0 ? { x: [x0, x1], y: [y0, y1] } : null,
    evals,
    ...cutShort(Math.min(usable, fixed.length), asked),
    members: new Uint32Array(members),
    ...(omit ? { omitEvals } : {}),
    mesh: { xs: mx, ys: my, triangles: new Uint32Array(triangles) },
  };
}

/**
 * The outline of the area the triangles cover, as polylines of vertex
 * indices (step 4 above). A closed outline repeats its first vertex.
 */
export function boundary(
  vx: readonly number[],
  vy: readonly number[],
  triangles: readonly number[]
): number[][] {
  // The triangles with area; a degenerate one covers nothing.
  let scale = 0;
  for (const v of triangles) {
    const x = Math.abs(vx[v]);
    const y = Math.abs(vy[v]);
    if (x > scale) scale = x;
    if (y > scale) scale = y;
  }
  // Near the ends of a double's range an area is 0 or infinite (ticket
  // 2580). The outline is the same at any size: take it near 1.
  if (Number.isFinite(scale) && scale > 0 && Math.abs(Math.log2(scale)) > 200) {
    const s = 2 ** Math.max(-1000, Math.min(1000, Math.round(Math.log2(scale))));
    return boundary(
      vx.map(v => v / s),
      vy.map(v => v / s),
      triangles
    );
  }
  const tiny = (scale * 1e-12) ** 2;
  const live: number[] = [];
  for (let k = 0; k < triangles.length; k += 3) {
    const a = triangles[k];
    const b = triangles[k + 1];
    const c = triangles[k + 2];
    const area = (vx[b] - vx[a]) * (vy[c] - vy[a]) - (vx[c] - vx[a]) * (vy[b] - vy[a]);
    if (Math.abs(area) > tiny) live.push(a, b, c);
  }
  if (live.length === 0) return [];
  const covered = coverage(vx, vy, live);

  const edges = edgesOf(live, vx.length);
  const kept: [number, number][] = [];
  for (let k = 0; k < edges.length; ) {
    const a = edges[k];
    const b = edges[k + 1];
    const o1 = edges[k + 2];
    k += 3;
    const o2 = k < edges.length && edges[k] === a && edges[k + 1] === b ? edges[k + 2] : -1;
    while (k < edges.length && edges[k] === a && edges[k + 1] === b) k += 3;
    const dx = vx[b] - vx[a];
    const dy = vy[b] - vy[a];
    if (o2 >= 0) {
      const side1 = dx * (vy[o1] - vy[a]) - dy * (vx[o1] - vx[a]);
      const side2 = dx * (vy[o2] - vy[a]) - dy * (vx[o2] - vx[a]);
      // Opposite sides: an inner edge. The same side: a fold.
      if (side1 * side2 < 0) continue;
    }
    const len = Math.hypot(dx, dy);
    if (!(len > 0)) continue;
    const mx = (vx[a] + vx[b]) / 2;
    const my = (vy[a] + vy[b]) / 2;
    // A twentieth of the edge: past the sag of a chord (two laps of a
    // curved outline that coincide are sampled at different points, and
    // each lap's chords lie a little inside the other's), well inside the
    // triangles beside it.
    const e = len * 0.05;
    const nx = (-dy / len) * e;
    const ny = (dx / len) * e;
    if (covered(mx + nx, my + ny) && covered(mx - nx, my - ny)) continue;
    kept.push([a, b]);
  }
  return chains(kept);
}

/**
 * Every triangle's three edges, each as three numbers: its two vertices,
 * the smaller first, and the vertex opposite it. They are in order, so an
 * edge's entries in all of its triangles are neighbors. Sorted by counting
 * on the first vertex, then within the few edges that share one.
 */
function edgesOf(triangles: readonly number[], vertices: number): Uint32Array {
  const next = (k: number) => (k % 3 === 2 ? k - 2 : k + 1);
  const starts = new Uint32Array(vertices + 1);
  for (let k = 0; k < triangles.length; k++) {
    starts[Math.min(triangles[k], triangles[next(k)]) + 1]++;
  }
  for (let v = 0; v < vertices; v++) starts[v + 1] += starts[v];
  const at = starts.slice(0, vertices);
  // The other vertex and the opposite one, as one number to sort by.
  const rest = new Float64Array(triangles.length);
  for (let k = 0; k < triangles.length; k++) {
    const a = triangles[k];
    const b = triangles[next(k)];
    rest[at[Math.min(a, b)]++] = Math.max(a, b) * vertices + triangles[next(next(k))];
  }
  const out = new Uint32Array(3 * triangles.length);
  for (let v = 0; v < vertices; v++) {
    const from = starts[v];
    const to = starts[v + 1];
    if (to - from > 32) rest.subarray(from, to).sort();
    else {
      for (let k = from + 1; k < to; k++) {
        const value = rest[k];
        let i = k;
        for (; i > from && rest[i - 1] > value; i--) rest[i] = rest[i - 1];
        rest[i] = value;
      }
    }
    for (let k = from; k < to; k++) {
      const other = Math.floor(rest[k] / vertices);
      out[3 * k] = v;
      out[3 * k + 1] = other;
      out[3 * k + 2] = rest[k] - other * vertices;
    }
  }
  return out;
}

/** Whether a point is inside one of the triangles, through a uniform grid of buckets. */
function coverage(
  vx: readonly number[],
  vy: readonly number[],
  live: readonly number[]
): (x: number, y: number) => boolean {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const v of live) {
    const x = vx[v];
    const y = vy[v];
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  const count = live.length / 3;
  const g = Math.max(1, Math.min(256, Math.ceil(Math.sqrt(count))));
  const w = (x1 - x0) / g || 1;
  const h = (y1 - y0) / g || 1;
  const cell = (v: number, lo: number, size: number) =>
    Math.min(g - 1, Math.max(0, Math.floor((v - lo) / size)));
  // The buckets each triangle is in: columns `i0..i1`, rows `j0..j1`.
  const box = new Uint8Array(4 * count);
  for (let k = 0; k < count; k++) {
    const a = live[3 * k];
    const b = live[3 * k + 1];
    const c = live[3 * k + 2];
    box[4 * k] = cell(Math.min(vx[a], vx[b], vx[c]), x0, w);
    box[4 * k + 1] = cell(Math.max(vx[a], vx[b], vx[c]), x0, w);
    box[4 * k + 2] = cell(Math.min(vy[a], vy[b], vy[c]), y0, h);
    box[4 * k + 3] = cell(Math.max(vy[a], vy[b], vy[c]), y0, h);
  }
  // The buckets as one list (compressed rows): counted, then filled.
  const starts = new Uint32Array(g * g + 1);
  for (let o = 0; o < box.length; o += 4) {
    for (let i = box[o]; i <= box[o + 1]; i++) {
      for (let j = box[o + 2]; j <= box[o + 3]; j++) starts[i * g + j + 1]++;
    }
  }
  for (let i = 0; i < g * g; i++) starts[i + 1] += starts[i];
  const fill = starts.slice(0, g * g);
  const items = new Uint32Array(starts[g * g]);
  for (let o = 0; o < box.length; o += 4) {
    for (let i = box[o]; i <= box[o + 1]; i++) {
      for (let j = box[o + 2]; j <= box[o + 3]; j++) items[fill[i * g + j]++] = (3 * o) / 4;
    }
  }
  return (x, y) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const at = cell(x, x0, w) * g + cell(y, y0, h);
    for (let q = starts[at]; q < starts[at + 1]; q++) {
      const k = items[q];
      const [a, b, c] = [live[k], live[k + 1], live[k + 2]];
      const d1 = (vx[b] - vx[a]) * (y - vy[a]) - (vy[b] - vy[a]) * (x - vx[a]);
      const d2 = (vx[c] - vx[b]) * (y - vy[b]) - (vy[c] - vy[b]) * (x - vx[b]);
      const d3 = (vx[a] - vx[c]) * (y - vy[c]) - (vy[a] - vy[c]) * (x - vx[c]);
      const neg = d1 < 0 || d2 < 0 || d3 < 0;
      const pos = d1 > 0 || d2 > 0 || d3 > 0;
      if (!(neg && pos)) return true;
    }
    return false;
  };
}

/** Join edges that share a vertex into polylines; a closed one repeats its first vertex. */
function chains(edges: readonly [number, number][]): number[][] {
  const at = new Map<number, number[]>();
  edges.forEach(([a, b], i) => {
    for (const v of [a, b]) {
      const list = at.get(v);
      if (list) list.push(i);
      else at.set(v, [i]);
    }
  });
  const used = new Uint8Array(edges.length);
  const walk = (start: number, first: number): number[] => {
    const line = [start];
    let v = start;
    let e = first;
    while (e >= 0 && !used[e]) {
      used[e] = 1;
      const [a, b] = edges[e];
      v = a === v ? b : a;
      line.push(v);
      e = (at.get(v) ?? []).find(k => !used[k]) ?? -1;
    }
    return line;
  };
  const out: number[][] = [];
  // Open chains first, from an end (a vertex with one edge or more than two).
  for (const [v, list] of at) {
    if (list.length === 2) continue;
    for (const e of list) if (!used[e]) out.push(walk(v, e));
  }
  for (let e = 0; e < edges.length; e++) if (!used[e]) out.push(walk(edges[e][0], e));
  return out;
}
