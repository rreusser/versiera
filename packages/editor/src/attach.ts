/**
 * An editor for a plot, in one call: the cells, their style panels and
 * Plot settings in one element, and the time bar in another if the page
 * gives one. Edits go to the plot as they are typed, and what is dragged
 * in the plot comes back to the text.
 *
 * A page that lays the parts out itself uses them directly
 * (`createCellsEditor`, `mountCellsEditor`, `connectCellsEditor`,
 * `mountTimeBar`), as this does.
 */
import {
  createCellsEditor,
  mountCellsEditor,
  type CellsEditor,
  type CompletionPlace,
  type DocsLike,
  type MountCellsOptions,
} from './cells.js';
import {
  catalogItems,
  type CatalogEntryLike,
  type CompletionItem,
  type MeasuredRangeLike,
  type ScopeNameLike,
  type SystemNameLike,
} from './complete.js';
import {
  connectCellsEditor,
  draftValue,
  liveCellsDefinition,
  resetDefinition,
  type CellsPlot,
} from './connect.js';
import { mountDeselect } from './deselect.js';
import { PLOT_SETTINGS_SVG } from './icons.js';
import type { LiveRanges } from './plot-settings.js';
import { EditorDisplay, editorPlot } from './selection.js';
import type { StyleSupport } from './style.js';
import { mountTimeBar, type TimePlot } from './time-bar.js';

/** The slice of `Plot` that `attachEditor` drives. */
export interface EditablePlot extends CellsPlot, Omit<TimePlot, 'on'> {
  snapshot(): unknown;
  select(cellId: string | null): void;
  getView(): LiveRanges;
  systemValues(): Readonly<Record<string, unknown>>;
  measuredRanges(cellId: string): Promise<readonly MeasuredRangeLike[]>;
}

/** What the editor knows of the plot's language and style: `editorSupport(plot)` of `@versiera/plot/editor-support`. */
export interface EditorSupportLike {
  latex(value: string): string | null;
  systemNames: readonly SystemNameLike[];
  catalog(): readonly CatalogEntryLike[];
  scope(
    cells: ReturnType<CellsEditor['cells']>,
    view: unknown,
    place: CompletionPlace
  ): readonly ScopeNameLike[] | null;
  applyFix: NonNullable<MountCellsOptions['applyFix']>;
  sliderScale?: MountCellsOptions['sliderScale'];
  interactions: readonly string[];
  style: StyleSupport;
}

export interface AttachEditorOptions {
  support: EditorSupportLike;
  /**
   * Draws a formula's LaTeX in `el`, such as `katex.render(tex, el)`.
   * Without it a statement shows as it is typed.
   */
  typeset?: (el: HTMLElement, tex: string) => void;
  /** Draws a note's markdown in `el`. Without it a note shows as it is typed. */
  renderNote?: (el: HTMLElement, text: string) => void;
  /** An expression as highlighted HTML, for the style panel. */
  highlight?: (text: string) => string;
  /** The address of a section of the reference; without it there are no links to it. */
  docsHref?: (docs: DocsLike) => string;
  /** Where the time bar goes, under the plot. It shows while something reads `@time`. */
  timeBar?: HTMLElement;
  /**
   * The plot's element: with it a click outside the plot and the editor clears the selection,
   * as Escape does, and a press in the plot gives the page's keys to this editor.
   */
  viewer?: HTMLElement;
  /** Called after each edit and each value dragged, with a function that gives the definition then. */
  onChange?: (definition: () => unknown) => void;
}

export interface AttachedEditor {
  readonly cells: CellsEditor;
  /** The definition as the plot now stands: the cells as written, with the live view. */
  definition(): unknown;
  /** Put another definition in the editor and the plot. Returns why it cannot be shown, or `null`. */
  load(definition: unknown): string | null;
  /** Take the editor out of the page. The plot stays as it is. */
  destroy(): void;
}

/** Put an editor of `plot` in `host`, starting from what the plot shows. */
export function attachEditor(
  host: HTMLElement,
  plot: EditablePlot,
  options: AttachEditorOptions
): AttachedEditor {
  const doc = host.ownerDocument;
  const { support, typeset, docsHref, highlight } = options;
  // The selected drawing stands out, by display entries the reader never sees.
  const selection = new EditorDisplay();
  const driven = editorPlot(plot, selection);
  const cells = createCellsEditor();
  const reason = cells.load(driven.snapshot());
  if (reason !== null) throw new Error(`The editor can't show this definition: ${reason}.`);

  const element = doc.createElement('div');
  element.className = 'attached-editor';
  const bar = doc.createElement('div');
  bar.className = 'attached-bar';
  const settingsButton = doc.createElement('button');
  settingsButton.type = 'button';
  settingsButton.className = 'plot-settings-button';
  settingsButton.innerHTML = PLOT_SETTINGS_SVG;
  settingsButton.title = 'Plot settings';
  settingsButton.setAttribute('aria-label', 'Plot settings');
  settingsButton.setAttribute('aria-pressed', 'false');
  bar.append(settingsButton);
  const cellsHost = doc.createElement('div');
  element.append(bar, cellsHost);
  host.append(element);

  let items: CompletionItem[] | null = null;
  const mounted = mountCellsEditor(cellsHost, cells, {
    // With nothing to draw a formula, its TeX is harder to read than the statement.
    ...(typeset ? { latex: support.latex, typeset } : {}),
    ...(options.renderNote ? { renderNote: options.renderNote } : {}),
    ...(docsHref ? { docsHref } : {}),
    ...(options.viewer ? { viewer: options.viewer } : {}),
    editorReadout: () => selection.readout(),
    systemValues: () => driven.systemValues(),
    measuredRanges: id => driven.measuredRanges(id),
    systemNames: support.systemNames,
    scope: place => support.scope(cells.cells(), cells.view(), place),
    libraryNames: () =>
      (items ??= catalogItems(support.catalog(), e =>
        docsHref && e.docs ? docsHref(e.docs) : undefined
      )),
    applyFix: support.applyFix,
    ...(support.sliderScale ? { sliderScale: support.sliderScale } : {}),
    style: { ...support.style, ...(highlight ? { highlight } : {}) },
    currentView: () => driven.getView(),
    draftValue: (key, text) => draftValue(cells, driven, key, text),
  });
  const { settings } = mounted;
  settingsButton.hidden = settings === null;
  settingsButton.addEventListener('click', () => settings?.show(!settings.isOpen()));
  const offs = [
    settings?.onToggle((open, hadFocus) => {
      settingsButton.setAttribute('aria-pressed', String(open));
      if (!open && hadFocus) settingsButton.focus({ preventScroll: true });
    }),
    options.viewer && mountDeselect(element, options.viewer, () => driven.select(null)),
  ];

  const connection = connectCellsEditor(cells, driven);
  connection.push();

  const definition = () => {
    cells.flush();
    return liveCellsDefinition(
      { ...(driven.snapshot() as Record<string, unknown>) },
      cells.definition()
    );
  };
  if (options.onChange) {
    const changed = () => options.onChange?.(definition);
    offs.push(cells.onDefinition(changed), cells.onValue(changed));
  }

  const bars = options.timeBar
    ? mountTimeBar(doc, {
        expected: plot.animated,
        view: () => cells.view(),
        setView: patch => cells.setView(patch),
      })
    : null;
  if (bars) {
    options.timeBar?.append(bars.element);
    bars.connect(plot as unknown as TimePlot);
    offs.push(cells.onDefinition(() => bars.sync()));
  }

  return {
    cells,
    definition,
    load(next) {
      const why = cells.load(next);
      if (why === null) {
        connection.push(resetDefinition(cells.definition(), support.interactions));
        bars?.sync();
      }
      return why;
    },
    destroy() {
      for (const off of offs) off?.();
      connection.disconnect();
      bars?.destroy();
      bars?.element.remove();
      cells.destroy();
      mounted.destroy();
      element.remove();
      // Without the entries that marked the selection.
      plot.set(driven.snapshot());
    },
  };
}
