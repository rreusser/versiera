/**
 * The editor's own display of the selected drawing: its halo, which `Plot`
 * draws for a host that asks, and the rest (ticket 2316, D59 P3,
 * P4): plot-level `display` entries that read `selected`, sent with every
 * definition and never part of it. `editorPlot` is the one place they go
 * in and come out: what it `set`s has them, and its `snapshot` and
 * `diagnostics` are of the definition as the reader wrote it.
 */
import type { DiagnosticLike } from './cells/document.js';

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The halo round what is selected, a yellow that reads on a light and a
 * dark ground, narrow and fading outward so that it is not louder than the
 * drawing (ticket 2694). The plot draws it in place of any halo the
 * definition writes (ticket 2654), so no definition is read or changed for it.
 */
export const SELECTION_HALO = { width: 6, color: '#ffd000' };

/**
 * Entries by the drawing they belong to. Those of one group go in
 * together or not at all. Each is the declared default where
 * nothing is selected.
 */
const GROUPS: readonly Json[] = [
  { readout: 'selected' },
  // A field fills the view: its contours are drawn stronger.
  { 'scalar-field-contour-opacity': 'if(selected, 1, 0.5)' },
  ...['mag', 'phase', 're', 'im'].map(f => ({
    [`complex-field-${f}-contour-opacity`]: 'if(selected, 0.4, 0.2)',
  })),
];

/**
 * The entries `definition` gets: each group none of whose names it, or a
 * cell of it, writes.
 */
export function selectionDisplay(definition: unknown): Json {
  if (!isObject(definition)) return {};
  const written = new Set<string>();
  const read = (display: unknown) => {
    if (isObject(display)) for (const name of Object.keys(display)) written.add(name);
  };
  read(definition.display);
  const cells = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const cell of list) {
      if (!isObject(cell)) continue;
      read(cell.display);
      cells(cell.cells); // a folder
    }
  };
  cells(definition.cells);
  const out: Json = {};
  for (const group of GROUPS) {
    // A cell's own `readout` is its own: the others still get the editor's.
    const taken =
      'readout' in group
        ? isObject(definition.display) && 'readout' in definition.display
        : Object.keys(group).some(name => written.has(name));
    if (!taken) Object.assign(out, group);
  }
  return out;
}

interface SelectablePlot {
  set(definition: unknown): void;
  snapshot(): unknown;
  diagnostics(): DiagnosticLike[];
  on(event: string, handler: (e: never) => void): () => void;
}

/** What `editorPlot` sent last, shared by everything that sends to one plot. */
export class EditorDisplay {
  private added: Json = {};
  private sent: unknown = undefined;
  private written: unknown = undefined;

  /** `definition` with the editor's display, to send to the plot. */
  with(definition: unknown): unknown {
    this.added = {};
    this.sent = this.written = undefined;
    // A malformed `display` is the plot's to report, as written.
    if (!isObject(definition)) return definition;
    if (definition.display !== undefined && !isObject(definition.display)) return definition;
    this.added = selectionDisplay(definition);
    this.written = definition.display;
    this.sent = { ...definition.display, ...this.added };
    return { ...definition, display: this.sent };
  }

  /**
   * The `readout` every drawing inherits from the editor now (ticket
   * 2868), or undefined where the definition writes the plot's own. A
   * cell's style panel shows it as what its Readout row inherits.
   */
  readout(): unknown {
    return this.added.readout;
  }

  /** A `snapshot()` with the `display` the definition was written with. */
  without<T>(snapshot: T): T {
    if (!isObject(snapshot) || !isObject(snapshot.display) || !isObject(this.sent)) return snapshot;
    const sent = this.sent;
    const now = snapshot.display;
    const names = Object.keys(now);
    // Something else has set the plot since (a script): it is not ours.
    if (
      names.length !== Object.keys(sent).length ||
      names.some(n => JSON.stringify(now[n]) !== JSON.stringify(sent[n]))
    )
      return snapshot;
    const out: Json = { ...snapshot, display: this.written };
    if (this.written === undefined) delete out.display;
    return out as T;
  }

  /** `all` without what is about the editor's entries: the reader cannot act on those. */
  own<D extends Pick<DiagnosticLike, 'path'>>(all: readonly D[]): D[] {
    return all.filter(d => !(d.path?.[0] === 'display' && String(d.path[1] ?? '') in this.added));
  }
}

/** `plot` as the editor drives it: the same, with the editor's display kept out of sight. */
export function editorPlot<P extends object>(plot: P, display: EditorDisplay): P {
  const p = plot as unknown as SelectablePlot;
  const own: Partial<SelectablePlot> = {
    set: definition => p.set(display.with(definition)),
    snapshot: () => display.without(p.snapshot()),
    diagnostics: () => display.own(p.diagnostics()),
    on: (event, handler) =>
      event === 'diagnostics'
        ? p.on(event, ((all: DiagnosticLike[]) =>
            (handler as (a: DiagnosticLike[]) => void)(display.own(all))) as never)
        : p.on(event, handler),
  };
  return new Proxy(plot, {
    get(target, name) {
      if (Object.hasOwn(own, name)) return own[name as keyof SelectablePlot];
      const value: unknown = Reflect.get(target, name, target);
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
}
