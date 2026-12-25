/** What a page passes to `mountCellsEditor`. */

import type { StyleSupport } from '../style.js';
import type { LiveRanges } from '../plot-settings.js';
import type {
  CompletionItem,
  MeasuredRangeLike,
  ScopeNameLike,
  SystemNameLike,
} from '../complete.js';
import type {
  CellDef,
  DescriptionLike,
  DiagnosticLike,
  DocsLike,
  SliderScaleOf,
} from './document.js';

export interface MountCellsOptions {
  /**
   * A statement's LaTeX (ticket 0352), e.g. `createMath(...).latex`.
   * Throws or returns `null` for text it cannot read. Without it no row
   * shows a formula.
   */
  latex?: (value: string) => string | null;
  /** Typeset `tex` into `el`. Default: the TeX source as text. */
  typeset?: (el: HTMLElement, tex: string) => void;
  /**
   * Render a note's markdown into `el` (ticket 0376), e.g. the site's
   * `setMarkdown`, with KaTeX for `$…$`. Default: the text as is.
   */
  renderNote?: (el: HTMLElement, text: string) => void;
  /**
   * The plot's display declarations and color helpers (ticket 0416).
   * With them each drawing cell gets a style panel, and the plot-level
   * `display` one above the cells; without them there is none.
   */
  /**
   * Where Plot settings is put, as a popover beside the cell list rather
   * than in its place (the editor page, ticket 2707). The page positions
   * it and shows it while the panel is open.
   */
  settingsHost?: HTMLElement;
  /**
   * Take the page's keys from the start: `j` goes to the first row before
   * the editor is used. For a page that is the editor; elsewhere the keys
   * are the page's until a reader uses this editor.
   */
  ownsPageKeys?: boolean;
  /** The element that shows the plot: a press in it is a use of this editor. */
  viewer?: HTMLElement;
  style?: StyleSupport;
  /**
   * The live view's ranges (ticket 1411), for the View panel's "Use
   * current view"; without it the button is not offered.
   */
  currentView?: () => LiveRanges | undefined;
  /**
   * What a text being typed in the row `id` works out to, when it is a
   * constant (ticket 2689); without it the preview is always the formula.
   */
  draftValue?: (id: string, text: string) => DescriptionLike['value'];
  /**
   * The values the system provides now, by `@` name (`plot.systemValues()`),
   * shown beside each name in the completion list typing `@` opens (D63
   * S5). Without it the list shows no values.
   */
  systemValues?: () => Readonly<Record<string, unknown>>;
  /**
   * The expressions a cell's display measures and their ranges now
   * (`plot.measuredRanges()`): hovering an expression that reads one shows
   * it (D65 F7).
   */
  measuredRanges?: (cellId: string) => Promise<readonly MeasuredRangeLike[]>;
  /**
   * Ticket 2857: a slider's scale under a `transform` the editor does
   * not know by name, a written function
   * (`editorSupport(plot).sliderScale`); `null` for one that can't be
   * used. Without it such a slider is linear, and no row takes a function.
   */
  sliderScale?: SliderScaleOf;
  /**
   * The `readout` the host sends the plot for every drawing, unseen
   * (`EditorDisplay.readout`, ticket 2868): what a cell's Readout row
   * inherits where the definition writes none.
   */
  editorReadout?: () => unknown;
  /** The names the system provides (math's `SYSTEM_NAMES`); without them no name is completed. */
  systemNames?: readonly SystemNameLike[];
  /**
   * The plot's own names in scope where one is being typed (math's
   * `namesInScope`, ticket 2537), null where no name is read; without it
   * only `@` names are completed.
   */
  scope?: (place: CompletionPlace) => readonly ScopeNameLike[] | null;
  /** The library's functions and constants, for the same list. */
  libraryNames?: () => readonly CompletionItem[];
  /**
   * The plot package's `applyFix` (ticket 1431): with it, each fix of a
   * cell's problem is a button at the end of its callout.
   */
  applyFix?: (
    definition: { cells: readonly CellDef[] },
    diagnostic: DiagnosticLike,
    index: number
  ) => { cells: readonly Partial<CellDef>[] };
  /** The address of a reference section, for a problem's "Why?"; without it there is no link. */
  docsHref?: (docs: DocsLike) => string;
}

/** Where a name is being typed: math's `ScopePlace`. */
export interface CompletionPlace {
  /** The cell; none in the plot's own `display`. */
  cellId?: string;
  /** The cell's display property, when the text is its expression. */
  property?: string;
  text: string;
  /** Where the name starts in `text`. */
  offset: number;
}
