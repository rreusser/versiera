/**
 * A field's lookup textures (ticket 0059, docs/compiler.md §2.10 step 4).
 *
 * A field stage whose expression has a JS-only subtree of one axis reads
 * it from a table that a `cpu-bake-1d` stage fills on the CPU. This holds
 * one `r32float` `texture_1d` per table, at the binding codegen gave it
 * in `@group(1)`, and keeps it current: on every view and every rerun it
 * asks the evaluator which tables are stale (`onViewChange`: the view
 * left the window, zoomed past 2×, the plot's width changed, or a slider
 * the table reads moved), runs those, and uploads them. The renderer's
 * bind group changes only when a table's size does; the pipeline never.
 *
 * The layer evaluates nothing: the tables, their windows and when they
 * are stale are the evaluator's (D15).
 */

import type { StageId } from '@versiera/core/analysis';
import type { BakeOutput } from '@versiera/core/evaluator';
import { viewRanges, type CellStage } from '../declarative/layer.js';
import type { View } from '../render/view.js';

interface Table {
  from: StageId;
  index: number;
  texture: GPUTexture | null;
}

export class BakeTextures {
  private tables: Table[] = [];
  /** Retired textures, destroyed with the layer: a previous renderer may still draw with one. */
  private retired: GPUTexture[] = [];

  constructor(private readonly device: GPUDevice) {}

  /** Whether the stage samples any table. */
  get active(): boolean {
    return this.tables.length > 0;
  }

  /**
   * Bake what is stale for `stage` at `view` and upload it. Returns
   * `'none'` when nothing ran, `'values'` when tables were re-filled in
   * place (re-pack the uniforms: a window moved), and `'resized'` when a
   * texture was replaced (re-bind as well).
   */
  sync(stage: CellStage, view: View): 'none' | 'values' | 'resized' {
    const code = stage.code;
    const textures = stage.stage.kind === 'gpu-field' ? stage.stage.textures : [];
    if (code?.kind !== 'wgsl' || textures.length === 0) {
      this.retire();
      return 'none';
    }
    const wanted = textures.map(t => ({
      from: t.from,
      index: code.textures.find(c => c.binding === t.binding)?.index ?? -1,
    }));
    const same =
      wanted.length === this.tables.length &&
      wanted.every((w, k) => w.from === this.tables[k].from && w.index === this.tables[k].index);
    if (!same) {
      this.retire();
      this.tables = wanted.map(w => ({ ...w, texture: null }));
    }
    const ranges = viewRanges(view, stage.axes);
    const ids = new Set(this.tables.map(t => t.from));
    const stale = stage.evaluator.onViewChange(ranges).filter(id => ids.has(id));
    if (stale.length === 0) return 'none';
    const out = stage.evaluator.run(stale, ranges).bakes;
    let resized = false;
    for (const table of this.tables) {
      const bake = out[table.from];
      if (bake) resized = this.upload(table, bake) || resized;
    }
    return resized ? 'resized' : 'values';
  }

  /** The bind group entries for the tables, after the user struct at binding 0. */
  entries(): GPUBindGroupEntry[] {
    return this.tables.flatMap(t =>
      t.texture && t.index >= 0 ? [{ binding: t.index, resource: t.texture.createView() }] : []
    );
  }

  destroy(): void {
    this.retire();
    for (const t of this.retired) t.destroy();
    this.retired = [];
  }

  private retire(): void {
    for (const t of this.tables) if (t.texture) this.retired.push(t.texture);
    this.tables = [];
  }

  /** Write the table; true when its texture had to be (re)created at a new size. */
  private upload(table: Table, bake: BakeOutput): boolean {
    const n = bake.values.length;
    let created = false;
    if (!table.texture || table.texture.width !== n) {
      if (table.texture) this.retired.push(table.texture);
      table.texture = this.device.createTexture({
        label: `lookup-${table.from}`,
        dimension: '1d',
        size: { width: n },
        format: 'r32float',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
      created = true;
    }
    this.device.queue.writeTexture(
      { texture: table.texture },
      bake.values.buffer as ArrayBuffer,
      { offset: bake.values.byteOffset, bytesPerRow: n * 4 },
      { width: n }
    );
    return created;
  }
}
