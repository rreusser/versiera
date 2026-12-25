import type { StageOutputs } from '../evaluator/outputs.js';

type Typed = Float64Array | Float32Array | Uint32Array;

/**
 * The buffers of every typed array in `outputs`, to transfer with the
 * message that carries them (D42 W2): `xs`, `ys`, `members`, `parameters`,
 * `values`, each of `attributes`, a curve's `grid`, a region's `mesh`. An
 * array that is a view into part of a larger buffer is left out, so it is
 * cloned and the buffer it shares is not detached. Each buffer once.
 */
export function transferables(outputs: StageOutputs): ArrayBuffer[] {
  const found = new Set<ArrayBuffer>();
  const add = (a: Typed | undefined) => {
    if (!a) return;
    const buffer = a.buffer;
    if (!(buffer instanceof ArrayBuffer)) return;
    if (a.byteOffset !== 0 || a.byteLength !== buffer.byteLength) return;
    found.add(buffer);
  };
  const attributes = (r: Readonly<Record<string, Float64Array>> | undefined) => {
    for (const a of Object.values(r ?? {})) add(a);
  };
  for (const c of Object.values(outputs.curves)) {
    add(c.xs);
    add(c.ys);
    add(c.members);
    attributes(c.attributes);
    add(c.grid?.xs);
    add(c.grid?.ys);
  }
  for (const c of Object.values(outputs.contours)) {
    add(c.xs);
    add(c.ys);
    add(c.members);
    attributes(c.attributes);
  }
  for (const s of Object.values(outputs.sets)) {
    add(s.xs);
    add(s.ys);
    add(s.members);
    add(s.parameters);
    attributes(s.attributes);
    add(s.mesh?.xs);
    add(s.mesh?.ys);
    add(s.mesh?.triangles);
  }
  for (const d of Object.values(outputs.drawings)) {
    add(d.values);
    add(d.members);
    attributes(d.attributes);
  }
  for (const b of Object.values(outputs.bakes)) add(b.values);
  return [...found];
}
