/**
 * Glue between the cell editor and a plot (ticket 0046, D24): the
 * editor's definitions go to `set`, its slider drags to `setValue`, and
 * the plot's diagnostics, descriptions and slider values come back.
 * Structural types, so tests can pass a spy.
 */
import type { CellsEditor, DescriptionLike, DiagnosticLike } from './cells.js';
import { booleanDefinition, isCheckboxCell, literalDefinition, sliderRange } from './cells.js';
import { isCollapsed, writtenList } from './folders.js';

/** The slice of `Plot` the cell editor needs (ADR D28). */
export interface CellsPlot {
  set(definition: unknown): void;
  setValue(name: string, value: number | boolean): void;
  getValue(name: string): unknown;
  diagnostics(): DiagnosticLike[];
  describe(
    cellId: string,
    options?: { value?: boolean; source?: string; among?: readonly string[] }
  ): DescriptionLike | undefined;
  /** Each cell's id, written or assigned (ticket 0419, I5); a spy may leave it out. */
  cellIds?(): string[];
  /**
   * The definition as the viewer now reads it (D28 §4): an editable
   * cell's `value` is its current literal (D60 E1). A spy may leave it out.
   */
  snapshot?(): unknown;
  on(event: 'value', handler: (e: { name: string; value: unknown }) => void): () => void;
  on(event: 'diagnostics', handler: (all: DiagnosticLike[]) => void): () => void;
  on(event: 'time', handler: (time: number) => void): () => void;
  on(event: 'select', handler: (selection: { cellId: string } | null) => void): () => void;
  /** Ticket 2316: select a cell's drawing; a spy may leave these two out. */
  select?(cellId: string | null): void;
  selection?(): { cellId: string } | null;
  /** Ticket 2682: mark drawings that are not selected; a spy may leave it out. */
  highlight?(cellIds: readonly string[]): void;
}

/**
 * Pull everything the editor shows from the plot: diagnostics, each
 * cell's description, and each slider's live value (undefined when the
 * plot did not accept the slider, which disables its control).
 */
export function refreshFromPlot(editor: CellsEditor, plot: CellsPlot): void {
  const cells = editor.cells();
  refreshDescriptions(editor, plot);
  for (const cell of cells) {
    const literal = cell.value === undefined ? null : literalDefinition(cell.value);
    if (literal) {
      const live = cell.slider ? plot.getValue(literal.name) : undefined;
      editor.setSliderValue(literal.name, typeof live === 'number' ? live : undefined);
    }
    // Ticket 2261: a checkbox's live boolean.
    const flag = cell.value === undefined ? null : booleanDefinition(cell.value);
    if (flag) {
      const live = isCheckboxCell(cell) ? plot.getValue(flag.name) : undefined;
      editor.setCheckboxValue(flag.name, typeof live === 'boolean' ? live : undefined);
    }
  }
  editor.setDiagnostics(byRowKey(editor, plot, plot.diagnostics()));
}

/**
 * Each cell's description, which says among other things whether its
 * controls are on. With `value` false each keeps the value it has, as
 * working them out may be slow (`followValues` does it). A cell in a
 * closed folder has none: opening the folder sends the definition, and
 * the values are read again.
 */
function refreshDescriptions(editor: CellsEditor, plot: CellsPlot, value = true): void {
  const ids = plotIds(editor, plot);
  const shown = shownIds(editor, ids);
  const describe = (key: string, id: string): DescriptionLike | undefined => {
    if (value)
      return shown.has(id) ? plot.describe(id, { value, among: [...shown] }) : plot.describe(id);
    const d = plot.describe(id);
    return d && { ...d, value: editor.description(key)?.value };
  };
  const start = performance.now();
  const all = new Map(editor.cells().map((c, i) => [c.id, describe(c.id, ids[i] ?? c.id)]));
  // The plot keeps the values until one changes, so a later call may take no time.
  // The first run is several times slower than the next ones.
  if (value)
    valueCost.set(editor, Math.max((performance.now() - start) / 5, valueCost.get(editor) ?? 0));
  editor.setDescriptions(all);
}

/** Values that take longer than this to work out wait for the live value to rest, and a drag to end. */
const FOLLOW_MS = 8;
const REST_MS = 150;
/** What the cells work out to is asked for at most once in this many times as long as it takes. */
const FOLLOW_EVERY = 20;
/** How long an editor's values took to work out, in ms. */
const valueCost = new WeakMap<CellsEditor, number>();

/**
 * Ticket 2378 (D60 E1): after the viewer changed a value, each editable
 * cell without a slider or a checkbox (a point, a list, a complex number,
 * a destructure) reads its literal as the viewer now holds it, from
 * `snapshot()`, matched by position as the plot's ids are.
 */
export function followLiterals(editor: CellsEditor, plot: CellsPlot): void {
  const cells = editor.cells();
  const live = cells.filter(
    c =>
      (c.editable === true || typeof c.editable === 'string') &&
      c.slider === undefined &&
      !isCheckboxCell(c)
  );
  if (live.length === 0 || !plot.snapshot) return;
  // The snapshot keeps its folders; the plot's cells, and the editor's, are the flat list.
  const snap = plot.snapshot() as { cells?: unknown[] } | undefined;
  const now = writtenList(snap?.cells ?? []).cells as { value?: unknown }[];
  for (const cell of live) {
    const value = now[cells.indexOf(cell)]?.value;
    if (typeof value === 'string') editor.followText(cell.id, value);
  }
}

/**
 * The plot's id for each of the editor's cells, by position: the
 * editor writes cells without the keys it made up, so the plot assigns
 * its own (ticket 0419). Without `cellIds`, the editor's keys.
 */
function plotIds(editor: CellsEditor, plot: CellsPlot): string[] {
  return plot.cellIds?.() ?? editor.cells().map(c => c.id);
}

/** The plot's ids of the cells whose rows are shown: those in no closed folder (ticket 2806). */
function shownIds(editor: CellsEditor, ids: readonly string[]): ReadonlySet<string> {
  const closed = new Set(
    editor.entries().flatMap(e => (e.kind === 'folder' && isCollapsed(e) ? e.cells : []))
  );
  return new Set(editor.cells().flatMap((c, i) => (closed.has(c) ? [] : [ids[i] ?? c.id])));
}

/** What the text being typed in a row works out to, which the plot has not been sent (ticket 2689). */
export function draftValue(
  editor: CellsEditor,
  plot: CellsPlot,
  key: string,
  source: string
): DescriptionLike['value'] {
  const id = plotIds(editor, plot)[editor.cells().findIndex(c => c.id === key)];
  return id === undefined ? undefined : plot.describe(id, { value: true, source })?.value;
}

/** Mark the row of the cell whose drawing is selected (ticket 2316), or none. */
function markSelected(
  editor: CellsEditor,
  plot: CellsPlot,
  selection: { cellId: string } | null
): void {
  const at = selection ? plotIds(editor, plot).indexOf(selection.cellId) : -1;
  const cell = editor.cells()[at];
  // Its folder opens, so the row is there to be marked and reached (ticket 2861).
  for (const e of editor.entries()) {
    if (cell && e.kind === 'folder' && isCollapsed(e) && e.cells.includes(cell)) {
      editor.setCollapsed(e.key, false);
    }
  }
  editor.mark(cell?.id ?? null);
}

/**
 * Select the drawing of the row the reader is on (ticket 2316). There is
 * one selection (ticket 2663): a row that draws nothing, a folder's
 * (`null`) among them, clears it, whatever the reader does there. The
 * selected cell keeps its selection, which may be another member of it.
 * A folder's row marks the drawings of its cells, `group` (ticket 2682).
 */
function selectRow(
  editor: CellsEditor,
  plot: CellsPlot,
  key: string | null,
  group: readonly string[] = []
): void {
  if (!plot.select) return;
  const ids = plotIds(editor, plot);
  const id = ids[editor.cells().findIndex(c => c.id === key)];
  if (id !== undefined && plot.selection?.()?.cellId === id) return;
  if (id !== undefined && plot.describe(id)?.drawnAs) plot.select(id);
  else plot.select(null);
  if (group.length > 0)
    plot.highlight?.(ids.filter((_, i) => group.includes(editor.cells()[i]?.id ?? '')));
}

/** `all` with each `cellId` the plot assigned turned into the editor's row key. */
function byRowKey(
  editor: CellsEditor,
  plot: CellsPlot,
  all: readonly DiagnosticLike[]
): DiagnosticLike[] {
  const cells = editor.cells();
  const key = new Map(plotIds(editor, plot).map((id, i) => [id, cells[i]?.id ?? id]));
  return all.map(d =>
    d.cellId === undefined || !key.has(d.cellId) ? d : { ...d, cellId: key.get(d.cellId) }
  );
}

/**
 * After a `set`, move each slider to the value its text says (ticket
 * 0375). `set` keeps a slider's live value while its literal is
 * unchanged from the previous `set`, but the editor's text may have
 * moved since through `setValue`, then back (typing the old number, or
 * Reset): the text is what the reader sees, so it wins. A literal
 * outside the range is left to `set`'s own clamp warning.
 */
export function syncSliders(editor: CellsEditor, plot: CellsPlot): void {
  for (const cell of editor.cells()) {
    // Ticket 2261: a checkbox's text wins the same way.
    const flag = isCheckboxCell(cell) ? booleanDefinition(cell.value ?? '') : null;
    if (flag) {
      const live = plot.getValue(flag.name);
      if (typeof live === 'boolean' && live !== flag.value) plot.setValue(flag.name, flag.value);
      continue;
    }
    if (cell.slider === undefined || cell.value === undefined) continue;
    const literal = literalDefinition(cell.value);
    if (!literal) continue;
    const live = plot.getValue(literal.name);
    if (live === undefined || live === literal.value) continue;
    const [lo, hi] = sliderRange(cell.slider, literal.value);
    if (literal.value < lo || literal.value > hi) continue;
    plot.setValue(literal.name, literal.value);
  }
}

/**
 * The value that returns a key a definition left out to its default.
 * `Plot.set` keeps a `style`, `view` or `interactions` a definition
 * leaves out (`/definition`): `{}` clears the style and returns the
 * view to the default window, and the default gestures are the list the
 * page passes, `DEFAULT_INTERACTIONS` of the plot package (D27, ticket
 * 1945), not `{}`.
 */
const KEPT_KEYS = {
  style: () => ({}),
  view: () => ({}),
  interactions: (gestures: readonly string[]) => [...gestures],
} as const;
type KeptKey = keyof typeof KEPT_KEYS;
const keptKeys = Object.keys(KEPT_KEYS) as KeptKey[];

/**
 * What Reset sends (tickets 1413, 1945): `definition` with `style: {}`,
 * `view: {}` and the default `interactions` where it has none.
 * `Plot.set` keeps each when a definition leaves the key out
 * (`/definition`), so without them a style, view or gesture list set
 * since loading would stay. Anything that is not an object is returned
 * as it is.
 */
export function resetDefinition(definition: unknown, interactions: readonly string[]): unknown {
  if (typeof definition !== 'object' || definition === null || Array.isArray(definition))
    return definition;
  const out: Record<string, unknown> = { ...(definition as Record<string, unknown>) };
  for (const key of keptKeys) if (out[key] === undefined) out[key] = KEPT_KEYS[key](interactions);
  return out;
}

/**
 * What the JSON editor sends for an edit (tickets 1925, 1945):
 * `definition` with `style: {}`, `view: {}` or the default
 * `interactions` where `previous`, the text the editor sent last, had
 * that key and `definition` has not. `Plot.set` keeps a style, view or
 * gesture list a definition leaves out (`/definition`), so deleting one
 * from the text would leave it on the plot. A key absent from both is
 * left out, so an edit while panned keeps the live view. The editor's
 * text is not changed. Anything that is not an object is returned as it is.
 */
export function jsonEditDefinition(
  previous: unknown,
  definition: unknown,
  interactions: readonly string[]
): unknown {
  const isObject = (v: unknown): v is Record<string, unknown> =>
    typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!isObject(definition) || !isObject(previous)) return definition;
  let out: Record<string, unknown> | undefined;
  for (const key of keptKeys) {
    if (previous[key] !== undefined && definition[key] === undefined) {
      out ??= { ...definition };
      out[key] = KEPT_KEYS[key](interactions);
    }
  }
  return out ?? definition;
}

/**
 * The cell editor's definition with the plot's live state (D28 §4):
 * `snapshot`'s view and parts, the editor's cells, and the editor's
 * `style` and `interactions`, as written, so a `style: {}` or default
 * `interactions` sent only to reset the plot's (Reset, tickets 1413,
 * 1945) is not shown as written.
 */
export function liveCellsDefinition(
  snapshot: Record<string, unknown>,
  own: { cells: unknown[]; style?: unknown; interactions?: unknown }
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...snapshot, cells: own.cells };
  for (const key of ['style', 'interactions'] as const) {
    if (own[key] === undefined) delete out[key];
    else out[key] = own[key];
  }
  return out;
}

export interface Connection {
  /** Send the editor's current definition (or `definition`) to the plot now. */
  push(definition?: unknown): void;
  disconnect(): void;
}

/**
 * Wire `editor` to `plot`. Typed and structural edits call `set` with
 * the whole definition; slider drags call `setValue` only. `onError`
 * gets anything the plot throws (`setValue` throws for a name that is
 * not a slider, which the editor avoids by disabling such controls).
 */
export function connectCellsEditor(
  editor: CellsEditor,
  plot: CellsPlot,
  onError: (e: unknown) => void = e => console.error(e)
): Connection {
  const push = (definition: unknown = editor.definition()) => {
    try {
      plot.set(definition);
      syncSliders(editor, plot);
    } catch (e) {
      onError(e);
    }
    refreshFromPlot(editor, plot);
  };
  // Ticket 2689: what the cells work out to follows a live value; where
  // that is slow (hundreds of roots), once the value rests and no pointer is
  // held down (ticket 2756: one held still may move on), so that a drag
  // never waits for it. Otherwise after the plot has drawn the frame, and no
  // oftener than takes a twentieth of the time (ticket 2713): before it, the
  // GPU got the frame too late to finish in time for the next.
  let frame = 0;
  let after: ReturnType<typeof setTimeout> | undefined;
  let last = -Infinity;
  let rest: ReturnType<typeof setTimeout> | undefined;
  const followValues = () => {
    after = undefined;
    rest = undefined;
    const start = performance.now();
    const ids = plotIds(editor, plot);
    const shown = shownIds(editor, ids);
    const among = [...shown];
    const values = editor.cells().flatMap((c, i) => {
      const id = ids[i] ?? c.id;
      return shown.has(id)
        ? [[c.id, plot.describe(id, { value: true, among })?.value] as const]
        : [];
    });
    valueCost.set(editor, performance.now() - start);
    editor.followValues(new Map(values));
    last = performance.now();
  };
  const page = typeof window === 'undefined' ? undefined : window;
  const held = new Set<number>();
  let onRelease = false;
  const atRest = () => {
    rest = undefined;
    if (held.size > 0) onRelease = true;
    else followValues();
  };
  const pressed = (e: PointerEvent) => held.add(e.pointerId);
  const released = (e: PointerEvent) => {
    held.delete(e.pointerId);
    if (held.size > 0 || !onRelease) return;
    onRelease = false;
    clearTimeout(rest);
    rest = setTimeout(atRest, 0);
  };
  page?.addEventListener('pointerdown', pressed, true);
  page?.addEventListener('pointerup', released, true);
  page?.addEventListener('pointercancel', released, true);
  const afterFrame = () => {
    frame = 0;
    const wait = last + FOLLOW_EVERY * (valueCost.get(editor) ?? 0) - performance.now();
    after = setTimeout(followValues, Math.max(0, wait));
  };
  const followSoon = () => {
    if ((valueCost.get(editor) ?? 0) > FOLLOW_MS) {
      clearTimeout(rest);
      rest = setTimeout(atRest, REST_MS);
    } else if (typeof requestAnimationFrame === 'undefined') followValues();
    else if (frame === 0 && after === undefined) frame = requestAnimationFrame(afterFrame);
  };
  /** Describe the cells again when a `point-draggable` condition changed. */
  const refreshFixed = () => {
    const cells = editor.cells();
    const conditional = (display: unknown) =>
      typeof (display as Record<string, unknown> | undefined)?.['point-draggable'] === 'string';
    if (!cells.some(c => conditional(c.display))) return;
    const ids = plotIds(editor, plot);
    const moved = cells.some(
      (c, i) =>
        conditional(c.display) &&
        plot.describe(ids[i] ?? c.id)?.fixed !== editor.description(c.id)?.fixed
    );
    if (moved) refreshDescriptions(editor, plot, false);
  };
  const offs = [
    () => {
      if (frame !== 0) cancelAnimationFrame(frame);
      clearTimeout(after);
      clearTimeout(rest);
      page?.removeEventListener('pointerdown', pressed, true);
      page?.removeEventListener('pointerup', released, true);
      page?.removeEventListener('pointercancel', released, true);
    },
    editor.onDefinition(definition => push(definition)),
    editor.onValue((name, value) => {
      try {
        plot.setValue(name, value);
      } catch (e) {
        onError(e);
      }
    }),
    // The editor has a control for a number and a boolean. Any other
    // editable value (a point, a list, a destructure's part) has none,
    // but its cell's text follows (ticket 2378). A condition in
    // `editable` may switch a control on or off as values change.
    // Ticket 2860: a condition in `point-draggable` that reads the clock.
    plot.on('time', refreshFixed),
    plot.on('value', ({ name, value }) => {
      if (typeof value === 'number' || typeof value === 'boolean') editor.follow(name, value);
      followLiterals(editor, plot);
      if (editor.cells().some(c => typeof c.editable === 'string'))
        refreshDescriptions(editor, plot, false);
      else refreshFixed();
      followSoon();
    }),
    plot.on('diagnostics', all => editor.setDiagnostics(byRowKey(editor, plot, all))),
    editor.onSelect((key, group) => selectRow(editor, plot, key, group)),
    plot.on('select', selection => markSelected(editor, plot, selection)),
  ];
  markSelected(editor, plot, plot.selection?.() ?? null);
  return {
    push: definition => push(definition),
    disconnect() {
      for (const off of offs.splice(0)) off();
    },
  };
}
