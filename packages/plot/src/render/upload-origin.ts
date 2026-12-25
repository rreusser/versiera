/**
 * Positions on their way to the GPU, which holds them in `f32`.
 *
 * A renderer uploads `(position - origin) / unit` and folds both into the
 * data → clip matrix, summed in f64 and rounded once (ticket 0165). Near
 * the origin the uploaded numbers are exact enough at any zoom; far from
 * it they are coarser than a pixel. So once the origin is far outside the
 * canvas (`originIsFar`) the positions go up again about a nearer one.
 * Which one is the renderer's choice: a line takes its point nearest the
 * view, most others the canvas center.
 */

type Pair = readonly [number, number];
/** A column-major data → clip matrix, as `dataToClipMatrix64` makes it. */
type Matrix = ArrayLike<number>;

/** Powers of two a matrix's scale may reach before positions take a unit. */
const PLAIN_SCALE = 64;

/**
 * The unit positions are uploaded in, data units, for a matrix that
 * scales them by `scale` (ticket 2580): 1 for any ordinary view. In one
 * narrower than about 1e-19 or wider than 1e19 it is a power of two near
 * the view's size, so that neither the positions nor the matrix leaves
 * `f32`'s exponents. It moves in steps of 2^64, and dividing by it is exact.
 */
export function uploadUnit(scale: number): number {
  const e = Math.log2(Math.abs(scale));
  if (!Number.isFinite(e) || Math.abs(e) < PLAIN_SCALE) return 1;
  // Short of 2^1024, which no double holds.
  const steps = Math.max(-15, Math.min(15, Math.round(e / PLAIN_SCALE)));
  return 2 ** (-PLAIN_SCALE * steps);
}

/** `uploadUnit` for each axis of the matrix. */
export function uploadUnits(m: Matrix): [number, number] {
  return [uploadUnit(m[0]), uploadUnit(m[5])];
}

/**
 * How far from the canvas center an origin may be, in halves of the
 * canvas (ticket 1240). At 64, `f32`'s relative error on the uploaded
 * positions is still well under a hundredth of a pixel.
 */
const REBASE_CLIP = 64;

/** Whether `origin` is too far outside the canvas to upload positions about. */
export function originIsFar(m: Matrix, [x, y]: Pair): boolean {
  const cx = m[0] * x + m[4] * y + m[12];
  const cy = m[1] * x + m[5] * y + m[13];
  return Math.abs(cx) > REBASE_CLIP || Math.abs(cy) > REBASE_CLIP;
}

/** The data point at the canvas center, for a matrix that scales and moves. */
export function canvasCenter(m: Matrix): [number, number] {
  return [-m[12] / m[0], -m[13] / m[5]];
}

/** `origin`, or the canvas center where that is too far. */
export function originNear(m: Matrix, origin: Pair): [number, number] {
  return originIsFar(m, origin) ? canvasCenter(m) : [origin[0], origin[1]];
}

/**
 * Write `m · translate(origin) · scale(unit)` to the first 16 numbers of
 * `out`: what takes the uploaded positions to clip space.
 */
export function writeUploadMatrix(
  m: Matrix,
  [ox, oy]: Pair,
  unit: Pair,
  out: Float32Array | Float64Array
): void {
  for (let i = 0; i < 12; i++) out[i] = i < 8 ? m[i] * unit[i >> 2] : m[i];
  for (let r = 0; r < 4; r++) out[12 + r] = m[r] * ox + m[4 + r] * oy + m[12 + r];
}
