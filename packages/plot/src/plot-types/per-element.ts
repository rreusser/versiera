/**
 * Display values per element of a set (D54 §3; tickets 0540, 0581): a
 * stepped point set's points, a set of drawings' drawings. The sweep
 * computes each per-element property beside the geometry (`SetOutput` /
 * `DrawingOutput` `attributes`, `NaN` where undefined); a layer turns
 * them into what its renderer takes, here, on the CPU, so a slider is a
 * buffer write. A color per element is a color expression's
 * (`curveColors` in `fit-samples.ts`, ticket 2064).
 *
 * An undefined value follows the property's declaration (D38 §2, ticket
 * 0520): `unset` takes the inherited value, the one the cascade gives the
 * whole cell; `not-drawn` (`lineWidth`) leaves the element out, which the
 * layer does with the geometry.
 */

/**
 * Each element's value of a number property: the attribute where it is a
 * finite number in `[min, ∞)`, else `inherited` (`unset`). Null when the
 * property does not vary per element.
 */
export function elementNumbers(
  values: ArrayLike<number> | undefined,
  inherited: number,
  min = 0
): Float32Array | null {
  if (!values) return null;
  const out = new Float32Array(values.length);
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    out[i] = Number.isFinite(v) && v >= min ? v : inherited;
  }
  return out;
}
