/**
 * Every uniform slot's current value, in the one array that the kernels
 * read as `u` (`slotLayout`), and how a plan's values are read from it.
 */

import { FIT_START } from '../analysis/fit.js';
import type { ColorLeafPlan, Plan, SlotId, ValuePlan } from '../analysis/plan.js';
import { realSample } from '../analysis/realness.js';
import { slotLayout } from '../analysis/slot-layout.js';
import type { SymbolId } from '../analysis/symbols.js';

export class SlotValues {
  readonly values: Float64Array;
  readonly offsets: Readonly<Record<SlotId, number>>;
  private readonly complex: ReadonlySet<SlotId>;

  /** The slot of each slider, host value and fit end. */
  private readonly bySymbol = new Map<SymbolId, SlotId>();
  private readonly sliderRange = new Map<SymbolId, readonly [number, number]>();

  /** Every slot at its start: a slider at its default, a host value at 0. */
  constructor(plan: Pick<Plan, 'slots'>) {
    const { offsets, length } = slotLayout(plan);
    this.values = new Float64Array(length);
    this.offsets = offsets;
    this.complex = new Set(plan.slots.filter(s => s.type === 'complex').map(s => s.id));
    for (const { id, source } of plan.slots) {
      if (source.kind === 'derived') continue;
      this.bySymbol.set(source.symbol, id);
      if (source.kind === 'slider') {
        this.values[offsets[id]] = source.default;
        this.sliderRange.set(source.symbol, [source.min ?? -Infinity, source.max ?? Infinity]);
      }
      // A pinned end (ticket 2060) holds its number; a fitted one starts at FIT_START.
      if (source.kind === 'fit') this.values[offsets[id]] = source.value ?? FIT_START[source.end];
    }
  }

  /** A slider's, host value's or fit end's value; undefined when no stage reads it. */
  ofSymbol(symbol: SymbolId, from: Float64Array = this.values): number | undefined {
    const slot = this.bySymbol.get(symbol);
    return slot === undefined ? undefined : from[this.offsets[slot]];
  }

  /** Whether the symbol has a slot in `into` that then changed. */
  set(symbol: SymbolId, value: number, into: Float64Array = this.values): boolean {
    const slot = this.bySymbol.get(symbol);
    return slot !== undefined && this.write(slot, value, into);
  }

  /** Whether the slot's entry changed. */
  write(slot: SlotId, value: number, into: Float64Array = this.values): boolean {
    const o = this.offsets[slot];
    if (o === undefined || Object.is(into[o], value)) return false;
    into[o] = value;
    return true;
  }

  /**
   * Codegen and the type phase assume a slider stays in its range
   * (`sqrt(a)` with `a` in [0, 1] emits no domain guard), so a value
   * outside it is clamped (ticket 0302).
   */
  clamp(symbol: SymbolId, value: number): number {
    const range = this.sliderRange.get(symbol);
    return range ? Math.min(range[1], Math.max(range[0], value)) : value;
  }

  /** What the symbols are now, for a message: `a = 1, h = −2`. */
  describe(symbols: readonly SymbolId[]): string {
    return symbols
      .flatMap(symbol => {
        const value = this.ofSymbol(symbol);
        return value === undefined ? [] : [`${nameOf(symbol)} = ${formatValue(value)}`];
      })
      .join(', ');
  }

  isComplex(slot: SlotId): boolean {
    return this.complex.has(slot);
  }

  /** The slot's entry: its number, or a complex one's real part. */
  at(slot: SlotId): number {
    return this.values[this.offsets[slot]];
  }

  /**
   * The slot's value as a real number: a complex-typed (`partial`, D30 §4)
   * one is `NaN` where it is not real, by the realness test (D38 §3). An
   * ℝ⊥ slot is `NaN` there already.
   */
  real(slot: SlotId, from: Float64Array = this.values): number {
    const k = this.offsets[slot];
    return this.complex.has(slot) ? realSample(from[k], from[k + 1]) : from[k];
  }

  /** A plan's value now, a complex one's real part. */
  readonly read = (v: ValuePlan): number =>
    v.kind === 'slot' ? this.at(v.slot) : typeof v.value === 'number' ? v.value : v.value.re;

  /** A plan's value now as a real number: `NaN` where it is not one. */
  readReal(v: ValuePlan): number {
    if (v.kind === 'slot') return this.real(v.slot);
    return typeof v.value === 'number' ? v.value : realSample(v.value.re, v.value.im);
  }

  /** A plan's value now as a complex number; a real one is on the real axis (ticket 2105). */
  readComplex(v: ValuePlan): [number, number] {
    if (v.kind === 'slot') {
      const k = this.offsets[v.slot];
      return [this.values[k], this.isComplex(v.slot) ? this.values[k + 1] : 0];
    }
    return typeof v.value === 'number' ? [v.value, 0] : [v.value.re, v.value.im];
  }

  /**
   * A color leaf's value (ticket 1974): a constant, or its slot as a real
   * number. A per-sample leaf has no single value.
   */
  leaf(l: ColorLeafPlan, from: Float64Array = this.values): number {
    if (l.kind === 'constant') return l.value;
    if (l.kind === 'sample' || this.offsets[l.slot] === undefined) return NaN;
    return this.real(l.slot, from);
  }
}

/** The name a symbol was written with. */
export function nameOf(symbol: SymbolId): string {
  return symbol.slice(symbol.indexOf(':') + 1);
}

/** A slider's value for a message: as short as it is exact, with a true minus sign. */
export function formatValue(v: number): string {
  const text = String(Number(v.toPrecision(6)));
  return text.startsWith('-') ? `−${text.slice(1)}` : text;
}
