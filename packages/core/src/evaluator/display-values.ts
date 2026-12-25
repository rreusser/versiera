/**
 * The cells' planned display values, read from the slots: numbers, lists
 * and colors (tickets 1311, 1974, 2272).
 */

import type { SymbolId } from '../analysis/symbols.js';
import { clampColor, type Rgba } from '../color/css.js';
import { colorOfTree, compileColorTree } from '../color/evaluate.js';
import { colorLeaves, mapColorTree } from '../color/tree.js';
import type { RunContext } from './stage-runner.js';

/** How many colors `sampleColors` keeps to copy; a power of 2. */
const COLOR_SLOTS = 256;
/** A number and its bits, to hash it. */
const hashed = new Float64Array(1);
const hashedBits = new Uint32Array(hashed.buffer);

/** Each method is the evaluator's of its name. `from` gives other slot values than the live ones. */
export class DisplayValues {
  /** Constant colors, folded on first read (D40 C6). */
  private readonly folded = new Map<string, Rgba | null>();

  constructor(private readonly ctx: RunContext) {}

  /** The cell's uniform display values that are numbers. */
  numbers(cellId: string, from?: Float64Array): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [name, v] of Object.entries(this.ctx.plan.display?.[cellId] ?? {})) {
      if (v.kind === 'constant') out[name] = v.value;
      else if (v.kind === 'slot') out[name] = this.ctx.slots.real(v.slot, from);
    }
    return out;
  }

  list(cellId: string, property: string): number[] | undefined {
    const v = this.planned(cellId, property);
    if (v?.kind !== 'list') return undefined;
    return v.items.map(item =>
      item.kind === 'constant' ? item.value : this.ctx.slots.real(item.slot)
    );
  }

  color(cellId: string, property: string, from?: () => Float64Array): Rgba | null | undefined {
    const v = this.planned(cellId, property);
    if (v?.kind !== 'color' || v.rate === 'sample') return undefined;
    const constant = v.rate === 'constant';
    const key = `${cellId}\0${property}`;
    if (constant && this.folded.has(key)) return this.folded.get(key)!;
    const u = constant ? undefined : from?.();
    const c = colorOfTree(v.tree, l => this.ctx.slots.leaf(l, u));
    const out = c === null ? null : clampColor(c);
    if (constant) this.folded.set(key, out);
    return out;
  }

  sampleColors(
    cellId: string,
    property: string,
    attributes: Readonly<Record<string, Float64Array>> | undefined,
    count: number,
    from?: () => Float64Array
  ): Float32Array | undefined {
    const v = this.planned(cellId, property);
    if (v?.kind !== 'color' || v.rate !== 'sample') return undefined;
    // The constant and uniform leaves are read once; the per-sample
    // ones from the output's attributes, at each sample.
    const leaves = colorLeaves(v.tree);
    const values = new Float64Array(leaves.length);
    const perSample: { k: number; column: Float64Array | undefined }[] = [];
    const u = from?.();
    leaves.forEach((l, k) => {
      if (l.kind === 'sample') perSample.push({ k, column: attributes?.[l.attribute] });
      else values[k] = this.ctx.slots.leaf(l, u);
    });
    // Compiled once, then no array per sample (ticket 2021).
    const run = compileColorTree(mapColorTree(v.tree, (_l, k) => k));
    const out = new Float32Array(4 * count);
    // Many samples share a color: a curve of one color, points colored by
    // a class. Each slot keeps the last sample whose numbers hashed to it,
    // to copy its color where they are the same (ticket 2721).
    const columns = perSample.map(s => s.column);
    const slotOf = new Int32Array(COLOR_SLOTS).fill(-1);
    for (let i = 0; i < count; i++) {
      let h = 0;
      for (const c of columns) {
        hashed[0] = c ? c[i] : NaN;
        h = Math.imul(h ^ hashedBits[0] ^ Math.imul(hashedBits[1], 0x9e3779b1), 0x85ebca6b);
        h ^= h >>> 15;
      }
      h &= COLOR_SLOTS - 1;
      const j = slotOf[h];
      if (j >= 0 && columns.every(c => !c || Object.is(c[i], c[j]))) {
        for (let k = 0; k < 4; k++) out[4 * i + k] = out[4 * j + k];
        continue;
      }
      slotOf[h] = i;
      for (const s of perSample) values[s.k] = s.column ? s.column[i] : NaN;
      if (!run(values, out, 4 * i)) out[4 * i + 3] = -1;
    }
    return out;
  }

  /** The values a property reads, for a message: `a = 1, b = 2`. */
  reads(cellId: string, property: string): string {
    const v = this.planned(cellId, property);
    let reads: readonly SymbolId[] = [];
    if (v?.kind === 'slot') reads = v.reads ?? [];
    // A uniform color: what all of its slot leaves read.
    if (v?.kind === 'color' && v.rate === 'uniform') {
      const all = colorLeaves(v.tree).flatMap(l => (l.kind === 'slot' ? (l.reads ?? []) : []));
      reads = [...new Set(all)].sort();
    }
    return this.ctx.slots.describe(reads);
  }

  private planned(cellId: string, property: string) {
    return this.ctx.plan.display?.[cellId]?.[property];
  }
}
