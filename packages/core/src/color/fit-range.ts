/**
 * The rule that turns a measured range into a fit's numbers (D40 C11,
 * ticket 1314): what `normalize`'s `lo` and `hi` and `centered`'s `m`
 * are, given the least and greatest sample of the fit's argument over
 * what a drawing shows. `fitRange` is the rule in JavaScript (the
 * evaluator's fit of a uniform argument; a curve's fit, ticket 1315) and
 * `fitRangeWgsl` the same rule in WGSL (a field's range pass, which
 * writes its result into the uniform struct on the GPU). A test runs the
 * WGSL through the test interpreter and holds the two equal.
 *
 * The rule:
 *
 * | Fit | With samples | With none (`count` 0) |
 * | --- | --- | --- |
 * | `normalize`, both ends fitted | `lo` least, `hi` greatest; equal: `lo − ½`, `hi + ½` | 0 and 1 |
 * | `normalize`, `lo` written | `hi` greatest; equal to `lo`: `lo + 1` | `lo + 1` |
 * | `normalize`, `hi` written | `lo` least; equal to `hi`: `hi − 1` | `hi − 1` |
 * | `centered` about c | `m` = max(\|least − c\|, \|greatest − c\|); 0: ½ | 1 |
 *
 * A result that is not finite is replaced by the no-sample value, so `m`
 * is always above 0 (`Evaluator.setFit` throws for an `m` that is not).
 *
 * `color/` is a leaf of math's layers: the plan's and the layout's types
 * are written here as the shapes this file reads (`FitPlan` in
 * `analysis/plan.ts` and `UniformLayout` in `compiler/uniform-layout.ts`
 * are such shapes).
 */

/** A fit's written ends as numbers, and which ends are fitted (`'auto'`). */
export type FitRangeInput =
  | { kind: 'normalize'; lo?: number | 'auto'; hi?: number | 'auto' }
  | { kind: 'centered'; center?: number };

/** The numbers a fit's slots take: only its fitted ends. */
export interface FitRangeOutput {
  lo?: number;
  hi?: number;
  m?: number;
}

/** What a fit's slots take, from the least and greatest sample (D40 C11). */
export function fitRange(
  fit: FitRangeInput,
  sampleLo: number,
  sampleHi: number,
  count: number
): FitRangeOutput {
  const any = count > 0;
  if (fit.kind === 'centered') {
    const c = fit.center ?? 0;
    const m0 = Math.max(Math.abs(sampleLo - c), Math.abs(sampleHi - c));
    const m = m0 === 0 ? 0.5 : m0;
    return { m: any && Number.isFinite(m) ? m : 1 };
  }
  const lo = fit.lo ?? 'auto';
  const hi = fit.hi ?? 'auto';
  if (lo === 'auto' && hi === 'auto') {
    const equal = sampleLo === sampleHi;
    const a = equal ? sampleLo - 0.5 : sampleLo;
    const b = equal ? sampleHi + 0.5 : sampleHi;
    return any && Number.isFinite(a) && Number.isFinite(b) ? { lo: a, hi: b } : { lo: 0, hi: 1 };
  }
  if (lo !== 'auto' && hi === 'auto') {
    const none = lo + 1;
    const b = !any || sampleHi === lo ? none : sampleHi;
    return { hi: Number.isFinite(b) ? b : none };
  }
  if (lo === 'auto' && hi !== 'auto') {
    const none = hi - 1;
    const a = !any || sampleLo === hi ? none : sampleLo;
    return { lo: Number.isFinite(a) ? a : none };
  }
  return {};
}

/** A fit's leaf, as `ColorLeafPlan` holds it. */
export type FitRangeLeaf =
  | { kind: 'constant'; value: number }
  | { kind: 'slot'; slot: string }
  | { kind: 'sample'; attribute: string };

/** A fit as `Plan.fits` lists it (`FitPlan`), the fields read here. */
export interface FitRangePlan {
  index: number;
  kind: 'normalize' | 'centered';
  argument: FitRangeLeaf;
  lo?: FitRangeLeaf | 'auto';
  hi?: FitRangeLeaf | 'auto';
  center?: FitRangeLeaf;
  slots: { lo?: string; hi?: string; m?: string };
  /** The fit that measures this one's ends and whose slots they are (D65 F6). */
  of?: number;
}

/** A stage's uniform struct (`UniformLayout`), the fields read here. */
export interface FitRangeLayout {
  fields: readonly { slot?: string; name: string; type: string }[];
}

/** Whether a fit has a slot the viewer writes: at least one fitted end, measured here. */
export function hasFitSlot(fit: Pick<FitRangePlan, 'slots' | 'of'>): boolean {
  if (fit.of !== undefined) return false;
  const s = fit.slots;
  return s.lo !== undefined || s.hi !== undefined || s.m !== undefined;
}

/**
 * The fits a range pass measures, in order: those with a slot and a
 * per-sample argument, sorted by `index`. Fit `j` of a pass is the
 * `j`-th of these (the plan's `index` may skip a number, ticket 1982).
 * A fit with a constant or uniform argument is the evaluator's own.
 */
export function measuredFits<F extends FitRangePlan>(fits: readonly F[]): F[] {
  return fits
    .filter(f => hasFitSlot(f) && f.argument.kind === 'sample')
    .sort((a, b) => a.index - b.index);
}

/** A number as a WGSL `f32` literal; a non-finite one as the not-drawn mark. */
function f32(v: number): string {
  if (!Number.isFinite(v)) return '3.4028234e38';
  const s = String(v);
  return /[.e]/.test(s) ? s : `${s}.0`;
}

/** A written end or center in WGSL: its number, or `U.<field>` for a slot. */
function leafWgsl(leaf: FitRangeLeaf | undefined, layout: FitRangeLayout): string {
  if (leaf === undefined) return '0.0';
  if (leaf.kind === 'constant') return f32(leaf.value);
  if (leaf.kind === 'sample') return '3.4028234e38';
  const field = layout.fields.find(f => f.slot === leaf.slot);
  if (!field) return '3.4028234e38';
  return field.type === 'vec2<f32>' ? `U.${field.name}.x` : `U.${field.name}`;
}

/** The test that a WGSL `f32` is a finite number here: NaN fails it too. */
const finite = (x: string) => `abs(${x}) < 3.0e38`;

/**
 * The same rule in WGSL, for the fits of one field that have a slot,
 * in order: `fn <name>(j: u32, lo: f32, hi: f32, n: u32) -> vec2<f32>`.
 * For a `normalize` the result is (lo, hi); for a `centered`, (m, m).
 * A written end or center is the number, or `U.<field>` for a slot.
 * `j` counts `measuredFits(fits)`; the others are skipped here, so a
 * caller hands in the drawing's whole list.
 */
export function fitRangeWgsl(
  name: string,
  fits: readonly FitRangePlan[],
  layout: FitRangeLayout
): string {
  const cases = measuredFits(fits).map((fit, j) => {
    const body: string[] = [];
    if (fit.kind === 'centered') {
      const c = leafWgsl(fit.center, layout);
      body.push(
        `let fr_c = ${c};`,
        'let fr_m0 = max(abs(lo - fr_c), abs(hi - fr_c));',
        'let fr_m1 = select(fr_m0, 0.5, fr_m0 == 0.0);',
        `let fr_m = select(1.0, fr_m1, n > 0u && ${finite('fr_m1')});`,
        'return vec2<f32>(fr_m, fr_m);'
      );
    } else {
      const lo = fit.lo ?? 'auto';
      const hi = fit.hi ?? 'auto';
      if (lo === 'auto' && hi === 'auto') {
        body.push(
          'let fr_a = select(lo, lo - 0.5, lo == hi);',
          'let fr_b = select(hi, hi + 0.5, lo == hi);',
          `let fr_ok = n > 0u && ${finite('fr_a')} && ${finite('fr_b')};`,
          'return select(vec2<f32>(0.0, 1.0), vec2<f32>(fr_a, fr_b), fr_ok);'
        );
      } else if (lo !== 'auto') {
        body.push(
          `let fr_l = ${leafWgsl(lo, layout)};`,
          'let fr_b = select(hi, fr_l + 1.0, n == 0u || hi == fr_l);',
          `return vec2<f32>(fr_l, select(fr_l + 1.0, fr_b, ${finite('fr_b')}));`
        );
      } else {
        body.push(
          `let fr_h = ${leafWgsl(hi === 'auto' ? undefined : hi, layout)};`,
          'let fr_a = select(lo, fr_h - 1.0, n == 0u || lo == fr_h);',
          `return vec2<f32>(select(fr_h - 1.0, fr_a, ${finite('fr_a')}), fr_h);`
        );
      }
    }
    return `  if (j == ${j}u) {\n${body.map(l => `    ${l}`).join('\n')}\n  }\n`;
  });
  return (
    `fn ${name}(j: u32, lo: f32, hi: f32, n: u32) -> vec2<f32> {\n` +
    cases.join('') +
    '  return vec2<f32>(lo, hi);\n}\n'
  );
}
