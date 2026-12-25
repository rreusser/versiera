/** Test helpers: whether a part's segments form closed chains. */

const EPS = 1e-5;
const same = (ax: number, ay: number, bx: number, by: number) =>
  Math.abs(ax - bx) < EPS && Math.abs(ay - by) < EPS;

/**
 * Split `segments` (x0, y0, x1, y1 each) into chains of consecutive
 * segments, one segment's end the next one's start; returns each chain
 * and whether it ends where it started.
 */
export function chains(segments: ArrayLike<number>): { length: number; closed: boolean }[] {
  const out: { length: number; closed: boolean }[] = [];
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let k = 0; k < segments.length; k += 4) {
    const [x0, y0] = [segments[k], segments[k + 1]];
    if (n > 0 && !same(segments[k - 2], segments[k - 1], x0, y0)) {
      out.push({ length: n, closed: same(segments[k - 2], segments[k - 1], sx, sy) });
      n = 0;
    }
    if (n === 0) [sx, sy] = [x0, y0];
    n++;
  }
  const e = segments.length;
  if (n > 0) out.push({ length: n, closed: same(segments[e - 2], segments[e - 1], sx, sy) });
  return out;
}
