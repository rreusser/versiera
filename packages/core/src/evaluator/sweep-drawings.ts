/** A sweep's drawings: one for each of its elements, or a polygon or a line through them. */

import { pairedIndex, sweepStride, type ValuePlan } from '../analysis/plan.js';
import { cutShort, memberCount, parameterValues } from './assignments.js';
import { BrokenVertices, endRings, isFinitePoint, isInfinitePoint } from './broken-vertices.js';
import { pushElement } from './general.js';
import type { SweepAttributeKernel, SweepKernel } from './kernels.js';
import { endLine, pushLine } from './line-vertices.js';
import type { DrawingOutput } from './outputs.js';
import type { StageOf } from './stage-runner.js';
import { SWEEP_MAX_EVALS } from './sweep-samples.js';

/**
 * A polygon or a line whose vertices are written as a list with set-builders among
 * them (tickets 0973, 1015): the positions in order, each set standing
 * for its points. One run with every parameter `NaN` gives the single
 * vertices; then each set runs over its own parameters' product (the
 * last fastest), the other sets' parameters `NaN`, and gives the pair
 * at its element.
 */
function sweepVertexList(
  stage: StageOf<'cpu-sample-sweep'>,
  sets: readonly { at: number; parameters: number }[],
  lists: readonly number[][],
  counts: readonly number[],
  kernel: SweepKernel,
  u: Float64Array,
  stride: number
): DrawingOutput {
  const b = new Float64Array(lists.length).fill(NaN);
  const out = new Float64Array(stride).fill(NaN);
  kernel(b, u, out);
  const single = new Float64Array(out);
  const values: number[] = [];
  const broken = new BrokenVertices();
  let bad = false;
  const line = stage.drawing?.kind === 'line';
  const end = line ? endLine : endRings;
  const vertex = (x: number, y: number, stepped: boolean) => {
    broken.step(x);
    if (line) pushLine(values, [x, y], 2);
    else if (isFinitePoint(x, y)) values.push(x, y);
    else if (!bad && (!stepped || isInfinitePoint(x, y))) {
      broken.note(x, y);
      bad = true;
    }
  };
  let evals = 0;
  let of = 0;
  /** Each set's element index → the index of its first parameter. */
  const own = new Map<number, { first: number; count: number }>();
  let from = 0;
  for (const s of sets) {
    own.set(s.at, { first: from, count: s.parameters });
    from += s.parameters;
  }
  for (let k = 0; 2 * k + 1 < stride; k++) {
    const set = own.get(k);
    if (set === undefined) {
      vertex(single[2 * k], single[2 * k + 1], false);
      continue;
    }
    const first = set.first;
    const mine = lists.slice(first, first + set.count);
    if (mine.some(l => l.length === 0)) continue;
    of += mine.map((_, i) => counts[first + i]).reduce((n, c) => n * c, 1);
    const idx = mine.map(() => 0);
    b.fill(NaN);
    for (;;) {
      if (evals >= SWEEP_MAX_EVALS) break;
      idx.forEach((j, i) => (b[first + i] = mine[i][j]));
      out.fill(NaN);
      kernel(b, u, out);
      evals++;
      vertex(out[2 * k], out[2 * k + 1], true);
      let i = idx.length - 1;
      while (i >= 0 && ++idx[i] === mine[i].length) idx[i--] = 0;
      if (i < 0) break;
    }
  }
  // With no vertex left it has no value, and nothing is to be said.
  const none = values.length === 0;
  if (bad) values.length = 0;
  end(values, 0);
  return {
    cellId: stage.cellId,
    drawing: line ? 'line' : 'polygon',
    values: new Float64Array(values),
    starts: [0, values.length],
    count: 1,
    evals,
    ...(none ? {} : broken.output),
    ...cutShort(evals, of),
  };
}

/**
 * A collection of drawings (D54 §1), or `polygon(S)` over a set-builder: every
 * parameter stepped, the product run with the last fastest. `drawings`
 * output is one drawing per element (`stride` numbers each, left out
 * when one is not finite); `vertices` output is one polygon whose
 * vertices are the elements, an undefined one left out (`BrokenVertices`).
 */
export function sweepDrawings(
  stage: StageOf<'cpu-sample-sweep'>,
  kernel: SweepKernel,
  u: Float64Array,
  read: (v: ValuePlan) => number,
  attributes: readonly { property: string; run: SweepAttributeKernel }[] = []
): DrawingOutput {
  const params = stage.parameters;
  const stride = sweepStride(stage);
  const b = new Float64Array(params.length);
  const out = new Float64Array(stride);
  const stepped = params.map(p => parameterValues(p, read, SWEEP_MAX_EVALS));
  const lists = stepped.map(s => s.values);
  // A set of `polygon(S)` (ticket 2500): the first `polygons` parameters
  // pick the polygon, the others step its vertices; each is a drawing.
  const polygons = stage.output.kind === 'vertices' ? (stage.output.polygons ?? 0) : 0;
  const vertices = stage.output.kind === 'vertices' && polygons === 0;
  // Tickets 0973, 1015: a polygon whose vertex list has set-builders among
  // single vertices. The kernel writes every position; each set's element
  // is the pair at its `at`, and the others, which read no parameter, are
  // the single vertices.
  const sets = stage.output.kind === 'vertices' ? stage.output.sets : undefined;
  if (sets) {
    const counts = stepped.map(s => s.count);
    return sweepVertexList(stage, sets, lists, counts, kernel, u, stride);
  }
  // Placeholders (ticket 0469) come last and need not be finite.
  const geometry = stride - 2 * (stage.drawing?.holes?.length ?? 0);
  const values: number[] = [];
  // Per element (ticket 0581): a polygon's vertices have none.
  const perElement = vertices ? [] : attributes;
  const grouped = polygons > 0;
  const line = stage.drawing?.kind === 'line';
  let group = 0;
  const end = line ? endLine : endRings;
  let groupStart = 0;
  const broken = new BrokenVertices();
  // Whether a vertex of the polygon so far was infinite.
  let bad = false;
  const attributeValues = perElement.map(() => [] as number[]);
  const starts: number[] = [0];
  // Each drawing's element of the product (ticket 2312).
  const members: number[] = [];
  let evals = 0;
  // A paired parameter (ticket 1347) takes its lead's position.
  const lead = pairedIndex(params);
  const span = lists.map((l, i) => (lead[i] === i ? l.length : 1));
  if (lists.every(l => l.length > 0)) {
    const idx = lists.map(() => 0);
    for (;;) {
      if (evals >= SWEEP_MAX_EVALS) break;
      idx.forEach((_, i) => (b[i] = lists[i][idx[lead[i]]]));
      out.fill(NaN);
      kernel(b, u, out);
      evals++;
      broken.step(out[0]);
      if (line && (vertices || grouped)) pushLine(values, out, geometry);
      else if (pushElement(values, out, geometry, stage.drawing, broken)) {
        if (!vertices && !grouped) {
          starts.push(values.length);
          members.push(evals - 1);
          perElement.forEach((a, i) => attributeValues[i].push(a.run(b, u)));
        }
      } else if ((vertices || grouped) && !bad && isInfinitePoint(out[0], out[1])) {
        broken.note(out[0], out[1]);
        bad = true;
      }
      let k = idx.length - 1;
      while (k >= 0 && ++idx[k] >= span[k]) idx[k--] = 0;
      if (grouped && k < polygons) {
        // The set's parameters moved on: the polygon is done. One with no
        // vertex left (a condition, an infinite vertex) is not drawn.
        if (bad) values.length = groupStart;
        end(values, groupStart);
        bad = false;
        broken.start();
        if (values.length > groupStart) {
          starts.push(values.length);
          members.push(group);
          perElement.forEach((a, i) => attributeValues[i].push(a.run(b, u)));
        }
        groupStart = values.length;
        group++;
      }
      if (k < 0) break;
    }
  }
  if (vertices && bad) values.length = 0;
  if (vertices) end(values, 0);
  if (vertices) starts.push(values.length);
  const content = stage.drawing?.content;
  const parts = stage.drawing?.holes ? stage.drawing.parts : undefined;
  const count = starts.length - 1;
  return {
    cellId: stage.cellId,
    drawing: stage.drawing?.kind ?? 'polygon',
    values: new Float64Array(values),
    starts,
    count,
    ...(content !== undefined ? { contents: Array.from({ length: count }, () => content) } : {}),
    ...(parts ? { templates: Array.from({ length: count }, () => parts) } : {}),
    ...(stage.drawing?.texts
      ? { texts: Array.from({ length: count }, () => stage.drawing!.texts!) }
      : {}),
    ...(vertices ? {} : { members: Uint32Array.from(members) }),
    evals,
    ...broken.output,
    ...cutShort(
      evals,
      memberCount(
        params.map((_, i) => i),
        params,
        read
      )
    ),
    ...(perElement.length > 0
      ? {
          attributes: Object.fromEntries(
            perElement.map((a, i) => [a.property, new Float64Array(attributeValues[i])])
          ),
        }
      : {}),
  };
}
