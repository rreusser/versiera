/**
 * A field's per-pixel opacity (ticket 0400).
 *
 * When a field's `opacity` varies over the plane, the compiler emits it
 * into the field's module as `fn versiera_field_opacity(p)` beside
 * `versiera_field(p)`, reading the same uniforms (`StageCode.attributes`).
 * The field renderers call one adapter, `fn versiera_opacity(p, w) -> f32`,
 * which is that function or `1.0`, and multiply it by the uniform
 * `opacity` (the cell's number, a slider's value, or the default 1). A
 * slider in the expression is a uniform write, as in the field itself.
 *
 * Where the expression is undefined (ticket 0211: off a real function's
 * domain the compiler returns the not-drawn marker, the largest f32; or a
 * NaN), the adapter gives 0, so the pixel is not drawn rather than
 * clamped to opaque.
 *
 * `w` is the pixel's value, `versiera_field(p)`, which the renderer has
 * just computed (ticket 2010). An attribute that reads `value` (D40 C5)
 * has an `_at` form that takes it (`valueEntry`), so the adapter passes
 * `w` on and the cell's expression is computed once per pixel. Where
 * `omit` holds, `w` is the not-drawn marker; such a pixel is not drawn,
 * so what the attribute makes of it is never shown.
 */

import type { StageCode } from '@versiera/core/evaluator';
import type { FitPlan } from '@versiera/core/analysis';
import { fitRangeWgsl, measuredFits } from '@versiera/core/color';
import { fieldFunctionName } from '@versiera/core/evaluator';

/** The not-drawn marker the compiler emits in WGSL (`NOT_DRAWN_WGSL`). */
const NOT_DRAWN = '3.4028234e38';

/** The field's value type in WGSL: `f32` for a scalar field, `vec2<f32>` for a complex one. */
export type FieldValueType = 'f32' | 'vec2<f32>';

/** The adapter's declaration, appended to the stage's module. */
export function opacityAdapter(
  code: Extract<StageCode, { kind: 'wgsl' }>,
  valueType: FieldValueType,
  /** The field's opacity property (D47): `scalar-field-opacity`, `complex-field-opacity`. */
  property: string
): string {
  return attributeAdapter(code, property, 'versiera_opacity', '0.0', valueType);
}

/**
 * An adapter `fn <name>(p: vec2<f32>, w: <valueType>) -> f32` for a
 * field's per-pixel `property`: `versiera_field_<property>_at(p, w)` where
 * the expression reads `value`, `versiera_field_<property>(p)` where it
 * does not, else `1.0`. Where the expression is undefined it gives
 * `undefinedValue`: `0.0` for `opacity` (the pixel is not drawn), `1.0`
 * for a complex field's `fillOpacity` (ticket 0607: undefined is unset,
 * so the inherited value, the uniform, stands).
 */
export function attributeAdapter(
  code: Extract<StageCode, { kind: 'wgsl' }>,
  property: string,
  name: string,
  undefinedValue: string,
  valueType: FieldValueType
): string {
  const attr = code.attributes?.find(a => a.property === property);
  const fn = fieldFunctionName(property);
  const call = attr?.valueEntry !== undefined ? `${fn}_at(p, w)` : `${fn}(p)`;
  const body = attr
    ? `let o = ${call};\n  return select(${undefinedValue}, o, abs(o) < ${NOT_DRAWN});`
    : 'return 1.0;';
  return `fn ${name}(p: vec2<f32>, w: ${valueType}) -> f32 {\n  ${body}\n}\n`;
}

/**
 * `fn versiera_fill_opacity(p: vec2<f32>) -> f32` for a shape's fill
 * computed per pixel (ticket 2547): `property`'s value, or −1 where it is
 * undefined or the fill's opacity is one number for the drawing.
 */
export function opacityOrNone(
  code: Extract<StageCode, { kind: 'wgsl' }>,
  property: string
): string {
  const body = code.attributes?.some(a => a.property === property)
    ? `let o = ${fieldFunctionName(property)}(p);\n` +
      `  return select(-1.0, max(o, 0.0), abs(o) < ${NOT_DRAWN});`
    : 'return -1.0;';
  return `fn versiera_fill_opacity(p: vec2<f32>) -> f32 {\n  ${body}\n}\n`;
}

/**
 * The fill color's adapter (ticket 1317, D40 C12), always declared:
 * `fn versiera_fill_color(p: vec2<f32>, w: <valueType>) -> vec4<f32>`. With
 * a per-pixel `color` (`StageCode.colors`, ticket 1974) it is math's
 * function, its `_at` form with the pixel's value `w` where it reads
 * `value` (ticket 2010); without one it is undefined everywhere. Math's
 * function returns encoded sRGB, clamped, with alpha -1 where the color
 * is undefined (D40 C7).
 */
export function fillColorAdapter(
  code: Extract<StageCode, { kind: 'wgsl' }>,
  valueType: FieldValueType,
  /** The field's color property (D47): `scalar-field-color`, `complex-field-color`. */
  property: string
): string {
  const entry = code.colors?.find(c => c.property === property);
  const fn = fieldFunctionName(property);
  const body =
    entry === undefined
      ? 'return vec4<f32>(0.0, 0.0, 0.0, -1.0);'
      : entry.valueEntry !== undefined
        ? `return ${fn}_at(p, w);`
        : `return ${fn}(p);`;
  return `fn versiera_fill_color(p: vec2<f32>, w: ${valueType}) -> vec4<f32> {\n  ${body}\n}\n`;
}

/**
 * The fitted ranges' adapters (ticket 1314, D40 C11), for a field whose
 * color has fits a range pass measures (`measuredFits`: a slot and a
 * per-sample argument; fit `j` is the `j`-th of them, whatever its plan
 * `index`). `fn versiera_fit_value(j: u32, p: vec2<f32>, w: <valueType>)
 * -> f32` is fit `j`'s argument, its attribute `fit_<index>`, at `p` whose
 * value is `w` (the `_at` form where it reads `value`, ticket 2010); and
 * `fn versiera_fit_finish(j, lo, hi, n) -> vec2<f32>` is math's
 * `fitRangeWgsl`, the numbers fit `j`'s slots take from its range. With
 * no such fit, `''`: neither is written and the renderer has no range
 * pass. The text depends on the fits' shape only, never on a fitted
 * number.
 *
 * `ownValue` (ticket 1316, a scalar field's color expression): one more
 * fit after the measured ones, `j` = their count, whose value is the
 * field's own `w` and whose numbers are its least and greatest as
 * measured (`versiera_fit_finish` has no case for it). Both functions are
 * then written even with no measured fit.
 */
export function fitAdapters(
  code: Extract<StageCode, { kind: 'wgsl' }>,
  fits: readonly FitPlan[],
  valueType: FieldValueType,
  ownValue = false
): string {
  const measured = measuredFits(fits);
  if (measured.length === 0 && !ownValue) return '';
  const cases = measured.map((fit, j) => {
    const attribute = fit.argument.kind === 'sample' ? fit.argument.attribute : '';
    const attr = code.attributes?.find(a => a.property === attribute);
    const fn = fieldFunctionName(attribute);
    const call = attr?.valueEntry !== undefined ? `${fn}_at(p, w)` : `${fn}(p)`;
    return `  if (j == ${j}u) { return ${call}; }\n`;
  });
  if (ownValue) cases.push(`  if (j == ${measured.length}u) { return w; }\n`);
  return (
    `fn versiera_fit_value(j: u32, p: vec2<f32>, w: ${valueType}) -> f32 {\n` +
    cases.join('') +
    '  return 0.0;\n}\n' +
    fitRangeWgsl('versiera_fit_finish', measured, code.uniformLayout)
  );
}

/**
 * Where each measured fit's numbers go (ticket 1314): `[sourceByte,
 * targetByte]` pairs from a range buffer that holds fit `j` at byte `16 j`
 * (`versiera_fit_finish`'s `x` there, `y` at `16 j + 4`) to the byte offset
 * of the slot's field in the user uniform struct. A `normalize` copies
 * `x` to its `lo` slot and `y` to its `hi` slot; a `centered` copies `x`
 * to its `m` slot. Only the slots the fit has.
 */
export function fitCopies(
  code: Extract<StageCode, { kind: 'wgsl' }>,
  fits: readonly FitPlan[]
): [number, number][] {
  const offset = (slot: string | undefined) =>
    slot === undefined ? undefined : code.uniformLayout.fields.find(f => f.slot === slot)?.offset;
  const pairs: [number, number][] = [];
  measuredFits(fits).forEach((fit, j) => {
    const ends: [string | undefined, number][] = [
      [fit.slots.lo, 0],
      [fit.slots.hi, 4],
      [fit.slots.m, 0],
    ];
    for (const [slot, at] of ends) {
      const to = offset(slot);
      if (to !== undefined) pairs.push([16 * j + at, to]);
    }
  });
  return pairs;
}
