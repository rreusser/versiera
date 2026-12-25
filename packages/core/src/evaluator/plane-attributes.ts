/** A curve's or a contour's display attributes (tickets 0065, 0400), at its samples. */

/** A display attribute at a sample of the plane: `x`, `y` and the slots. */
export interface PlaneAttribute {
  property: string;
  run: (x: number, y: number, u: Float64Array) => number;
}

/** Each attribute at every sample, reading what is drawn there (D40 C5); undefined without any. */
export function attributesOnPlane(
  attributes: readonly PlaneAttribute[] | undefined,
  xs: Float64Array,
  ys: Float64Array,
  u: Float64Array
): Record<string, Float64Array> | undefined {
  if (!attributes || attributes.length === 0) return undefined;
  const out: Record<string, Float64Array> = {};
  for (const a of attributes) {
    const values = new Float64Array(xs.length);
    for (let k = 0; k < xs.length; k++) values[k] = a.run(xs[k], ys[k], u);
    out[a.property] = values;
  }
  return out;
}
