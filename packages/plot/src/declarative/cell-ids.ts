/**
 * Assigned cell ids (the D26 amendment, ticket 0419, I1 and I2).
 *
 * A cell's `id` is optional. A written id is kept as written; a cell
 * without one is assigned `cell-N` when the definition is `set`. `N`
 * counts up over the viewer's life and is never reused, and skips any
 * `cell-N` a written id in the same definition uses (I1).
 *
 * An assigned id stays with its cell across `set` (I2): each id-less
 * cell is matched to the previous `set`'s id-less cells, first by
 * identical contents (same kind and same text), then by position among
 * the cells still unmatched. So typing in a cell (text changes, position
 * doesn't) and reordering (position changes, text doesn't) both keep the
 * id, and with it the slider's live value and the cell's layer. A cell
 * matched by neither gets a fresh id.
 *
 * Ids are worked out over the input's `cells` as written, before schema
 * checks, so `ids[i]` is the id of cell `i` of the definition's flat list
 * (folders replaced by their cells, D61) whether or not the cell is valid: a schema diagnostic can name the cell too.
 */

/** A cell with its id filled in, written or assigned. */
export type Identified<T> = T & { id: string };

/** An assigned id with the content it was matched on. */
interface Assigned {
  id: string;
  content: string;
}

/**
 * The id state of one viewer. `assign` is called once per `set` that
 * carries `cells`; `ids` is the last result.
 */
export class CellIds {
  private serial = 0;
  private previous: Assigned[] = [];
  private current: string[] = [];

  /** The id of each cell of the last `set`'s `cells`, in order. */
  ids(): string[] {
    return [...this.current];
  }

  /**
   * The id of each entry of `cells`: its written string `id`, or an
   * assigned one. A duplicate written id is returned as written (the
   * schema reports it).
   */
  assign(cells: readonly unknown[]): string[] {
    const written = new Set<string>();
    for (const cell of cells) {
      const id = writtenId(cell);
      if (id !== undefined) written.add(id);
    }
    const out: string[] = new Array<string>(cells.length);
    const pending: number[] = [];
    cells.forEach((cell, i) => {
      const id = writtenId(cell);
      if (id !== undefined) out[i] = id;
      else pending.push(i);
    });

    // A written id always wins over an assigned one (I1).
    const candidates = this.previous.filter(p => !written.has(p.id));
    const taken = new Array<boolean>(candidates.length).fill(false);
    const byContent = new Map<string, number[]>();
    candidates.forEach((p, j) => {
      const list = byContent.get(p.content);
      if (list) list.push(j);
      else byContent.set(p.content, [j]);
    });

    const contents = new Map<number, string>();
    const unmatched: number[] = [];
    for (const i of pending) {
      const content = contentOf(cells[i]);
      contents.set(i, content);
      const j = byContent.get(content)?.shift();
      if (j === undefined) {
        unmatched.push(i);
        continue;
      }
      taken[j] = true;
      out[i] = candidates[j].id;
    }
    const free = candidates.filter((_, j) => !taken[j]);
    unmatched.forEach((i, k) => {
      out[i] = k < free.length ? free[k].id : this.fresh(written);
    });

    this.previous = pending.map(i => ({ id: out[i], content: contents.get(i) ?? '' }));
    this.current = out;
    return [...out];
  }

  private fresh(written: ReadonlySet<string>): string {
    let id: string;
    do {
      this.serial += 1;
      id = `cell-${this.serial}`;
    } while (written.has(id));
    return id;
  }
}

/**
 * The ids a new viewer would give `cells`: written ids kept, the rest
 * `cell-1`, `cell-2`, … in order. For headless code that plans a
 * definition without a `Plot` (tests, tools) and needs the same ids.
 * Cells in folders go through `flattenCells` first (D61).
 */
export function identifyCells<T extends object>(cells: readonly T[]): Identified<T>[] {
  const ids = new CellIds().assign(cells);
  return cells.map((cell, i) => ({ ...cell, id: ids[i] }));
}

function writtenId(cell: unknown): string | undefined {
  if (typeof cell !== 'object' || cell === null) return undefined;
  const id = (cell as { id?: unknown }).id;
  return typeof id === 'string' ? id : undefined;
}

/** A cell's kind and text, the "identical contents" of I2. */
function contentOf(cell: unknown): string {
  if (typeof cell !== 'object' || cell === null || Array.isArray(cell)) {
    return JSON.stringify(['other', cell]);
  }
  const raw = cell as Record<string, unknown>;
  for (const kind of ['value', 'text', 'shader'] as const) {
    if (raw[kind] !== undefined) return JSON.stringify([kind, raw[kind]]);
  }
  return JSON.stringify(['other', null]);
}
