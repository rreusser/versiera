/**
 * Example page (ticket 0024, D24 glue): the editor pane on the left,
 * with a fixture's or a guide figure's title and prose above the editor
 * (a gallery example's are in its note cells), and the viewer
 * filling the rest of the window, past a divider (`full-bleed.ts`,
 * ticket 1408). The editor is the cell list (ticket 0046) or the JSON
 * text box, chosen in the ⋯ menu (a guide figure's by a toggle), and a
 * time bar runs under the plot (`time-bar.ts`). Wiring only — editing lives in the
 * editors, rendering in the viewer.
 *
 * The editor page (`bare`, ticket 1375) and a guide figure (`embedded`,
 * ticket 2111) are the same parts with less around them.
 */
import * as versiera from '@versiera/plot';
import type { Plot } from '@versiera/plot';
import { editorSupport } from '@versiera/plot/editor-support';
import { titleOf, type Example } from '../examples/load.js';
import { compileScript, type Cleanup, type ExampleUI } from '../examples/script.js';
import {
  type CellsPlot,
  connectCellsEditor,
  type Connection,
  createCellsEditor,
  draftValue,
  EditorDisplay,
  editorPlot,
  jsonEditDefinition,
  liveCellsDefinition,
  mountCellsEditor,
  mountDeselect,
  mountJsonEditor,
  mountTimeBar,
  PLOT_SETTINGS_SVG,
  refreshFromPlot,
  resetDefinition,
  SELECTION_HALO,
  toDocument,
  whyLink,
} from '@versiera/editor';
import { highlight } from '../highlight.js';
import { mountViewer } from '../viewer.js';
import { docsLibraryItems } from './completion.js';
import { diagnosticLines, type DiagnosticLine } from './diagnostics.js';
import {
  docsHref,
  editorHref,
  functionsHref,
  guideHref,
  savedHref,
  sectionHref,
} from './routes.js';
import { ask } from './dialog.js';
import { editKey } from './edited.js';
import { setLeaveGuard } from './leave-guard.js';
import { EDITOR_STATE_KEY } from './editor-state.js';
import { mountFullBleed, save, storage } from './full-bleed.js';
import { mountCapture } from '../capture/controls.js';
import { setMarkdown, setNoteMarkdown, typesetStatement } from '../markdown.js';
import { docsLibraries } from '../libraries.js';
import { onSiteTheme, siteTheme } from '../site-theme.js';
import { onTextSize } from '../text-size.js';

export type Mode = 'cells' | 'json';

/** What the editors hold, as the editor page stores it (ticket 1375). */
export interface EditState {
  mode: Mode;
  /**
   * The JSON editor's text as typed (it may not parse), or in the cell
   * editor the live definition: its cells with the plot's view.
   */
  text: string;
}

/**
 * `window.versieraExample` while an example page is shown (ticket 0525):
 * the image tests wait on `plot`, then `script`, then `plot.whenIdle()`.
 */
export interface ExampleHook {
  slug: string;
  /** The page's plot, or `null` if it could not be created. */
  plot: Promise<Plot | null>;
  /** Settles when the example's `js` block (if any) has run. */
  script: Promise<void>;
}

export interface RenderExampleOptions {
  /**
   * Where the definition lives (D23 A2 G2, ticket 0832). A fixture is
   * opened by `/examples/<slug>` like an example and says so above the
   * plot, and a guide figure (ticket 0833) names its page and links
   * back. A shared plot (ticket 2631) is someone's saved plot, at
   * `/p/<id>`, and says so. Default `'examples'`.
   */
  home?: 'examples' | 'guide' | 'fixtures' | 'shared';
  /** A guide figure's page: its slug and title. */
  page?: { slug: string; title: string };
  /**
   * Only the editor and the plot: no back link, title, prose or notes
   * (the editor page, ticket 1375).
   */
  bare?: boolean;
  /**
   * A figure inside another page (a guide figure, D23 G9, ticket 2111):
   * the editor and the plot in `el` as laid out by the page's styles,
   * with no full-bleed layout or divider, no `window.versieraExample`
   * (several are mounted at once), no title or prose, no ⋯ menu and no
   * Plot settings. Its bar keeps "Open in editor", and a quiet Reset
   * once it is edited (ticket 2524).
   */
  embedded?: boolean;
  /**
   * What the example uses, at the end of the page after the cells
   * (ticket 2524 §5): the functions it calls and the guide pages to read
   * next (`pages`, which may arrive later, once the guide's chunk has
   * loaded). Not shown `bare` or `embedded`.
   */
  uses?: ExampleUses;
  /** Put under the plot, in the plot's column (a figure's slider row). */
  belowPlot?: HTMLElement;
  /**
   * Called once the plot exists, unless torn down first; what it
   * returns is called on teardown.
   */
  onPlot?: (plot: Plot) => () => void;
  /**
   * Where the editors start, when not at the example's definition,
   * which Reset and Start over still return to (ticket 1375). `definition` is the
   * parsed `text`, or `undefined` when it does not parse; the JSON
   * editor then shows the text and the plot the example.
   */
  start?: { mode: Mode; text: string; definition?: unknown };
  /**
   * Called after each edit, slider move, view change in the cell
   * editor, mode switch, Reset and Start over. `read` gives the state then or
   * later, so a caller can debounce (ticket 1375).
   */
  onEdit?: (read: () => EditState) => void;
  /**
   * Share (ticket 2632): a Share button in the toolbar, which calls this
   * with the definition as Copy definition gives it, and a Saved plots
   * item in the ⋯ menu. Only where the site can save plots.
   */
  onShare?: (definition: unknown) => void;
  /**
   * Save (ticket 2666): a Save button before Share, which calls this
   * with the same definition. Only where the site can save plots.
   */
  onSave?: (definition: unknown) => void;
}

/** A function an example calls, as its chip at the end of the page shows it (ticket 2524 §5). */
export interface FunctionUse {
  name: string;
  /** The call with its arguments, `atanh(z)`. */
  signature?: string;
  /** Its one-line summary (`summaryOf`). */
  summary?: string;
}

/** A guide page to read next, with its kind (tutorial, how-to, explanation, reference). */
export interface ReadNext {
  slug: string;
  title: string;
  kind?: string;
}

/** What an example uses, at the end of its page (tickets 2125, 2524 §5). */
export interface ExampleUses {
  /** The functions the definition calls, each with an entry on `/functions`. */
  functions: readonly (FunctionUse | string)[];
  /** The guide pages for what the example does: its `see`, with their titles. */
  pages?: Promise<readonly ReadNext[]>;
}

/**
 * The end of an example page (ticket 2524 §5), after the cells, under a
 * rule and always open: "Functions used", a chip per function linking
 * its reference entry, whose signature and summary show on hover and
 * focus; then "Read next", the guide pages, one a row with its kind.
 * The pages arrive when `uses.pages` settles; with neither, nothing shows.
 */
export function exampleEnd(doc: Document, uses: ExampleUses): HTMLElement {
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
    const node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const end = make('section', 'example-end');
  end.setAttribute('aria-label', 'In this example');
  end.hidden = true;
  if (uses.functions.length > 0) {
    const list = make('ul', 'fn-chips');
    for (const used of uses.functions) {
      const fn = typeof used === 'string' ? { name: used } : used;
      const li = make('li', 'fn-chip-item');
      const a = make('a', 'fn-chip');
      a.href = sectionHref(functionsHref(), `fn-${fn.name}`);
      a.append(make('code', undefined, fn.name));
      li.append(a);
      if (fn.signature !== undefined || fn.summary !== undefined) {
        const tip = make('span', 'fn-chip-tip');
        tip.id = `fn-chip-tip-${++tipSerial}`;
        tip.setAttribute('role', 'tooltip');
        tip.append(make('code', 'fn-chip-signature', fn.signature ?? fn.name));
        if (fn.summary) tip.append(make('span', 'fn-chip-summary', fn.summary));
        a.setAttribute('aria-describedby', tip.id);
        li.append(tip);
        // Shown, the tip stays inside the section: one near its right
        // edge moves left rather than widen the pane.
        const fit = () =>
          requestAnimationFrame(() => {
            tip.style.left = '';
            const over = tip.getBoundingClientRect().right - end.getBoundingClientRect().right;
            if (over > 0) tip.style.left = `${-over}px`;
          });
        li.addEventListener('pointerenter', fit);
        li.addEventListener('focusin', fit);
      }
      list.append(li);
    }
    end.append(make('h2', 'example-end-heading', 'Functions used'), list);
    end.hidden = false;
  }
  void uses.pages?.then(pages => {
    if (pages.length === 0) return;
    const list = make('ul', 'read-next');
    for (const page of pages) {
      const li = make('li');
      li.append(Object.assign(make('a', undefined, page.title), { href: guideHref(page.slug) }));
      if (page.kind) li.append(make('span', 'read-next-kind', page.kind));
      list.append(li);
    }
    end.append(make('h2', 'example-end-heading', 'Read next'), list);
    end.hidden = false;
  }, console.error);
  return end;
}

let tipSerial = 0;

/** An item of the ⋯ menu: a button or a link, with a quiet hint at its right. */
interface MenuItem {
  el: HTMLButtonElement | HTMLAnchorElement;
}

/**
 * The toolbar's ⋯ "More actions" menu (ticket 2524 §2): a button that
 * opens a list of items. It closes on a choice, on Escape (focus back on
 * the button), on Tab and on a click outside; Arrow keys, Home and End
 * move between its items.
 */
function moreMenu(doc: Document, groups: readonly (readonly MenuItem[])[]): HTMLElement {
  const wrap = doc.createElement('div');
  wrap.className = 'more-menu';
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'more-button';
  button.textContent = '⋯';
  button.title = 'More actions';
  button.setAttribute('aria-label', 'More actions');
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  const menu = doc.createElement('div');
  menu.className = 'more-list';
  menu.id = `more-menu-${++tipSerial}`;
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'More actions');
  menu.hidden = true;
  button.setAttribute('aria-controls', menu.id);
  const items: HTMLElement[] = [];
  groups
    .filter(g => g.length > 0)
    .forEach((group, i) => {
      if (i > 0) {
        const rule = doc.createElement('div');
        rule.className = 'more-rule';
        rule.setAttribute('role', 'separator');
        menu.append(rule);
      }
      for (const { el } of group) {
        el.setAttribute('role', 'menuitem');
        el.tabIndex = -1;
        el.classList.add('more-item');
        menu.append(el);
        items.push(el);
      }
    });
  const onOutside = (e: Event) => {
    if (!wrap.contains(e.target as Node)) close(false);
  };
  const open = () => {
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    doc.addEventListener('pointerdown', onOutside, true);
    items[0]?.focus();
  };
  const close = (refocus: boolean) => {
    if (menu.hidden) return;
    menu.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    doc.removeEventListener('pointerdown', onOutside, true);
    if (refocus) button.focus();
  };
  button.addEventListener('click', () => (menu.hidden ? open() : close(true)));
  button.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      open();
      if (e.key === 'ArrowUp') items[items.length - 1]?.focus();
    }
  });
  menu.addEventListener('keydown', e => {
    const at = items.indexOf(doc.activeElement as HTMLElement);
    const go = (i: number) => items[(i + items.length) % items.length]?.focus();
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Escape') close(true);
    else if (e.key === 'Tab') {
      close(false);
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  // A choice closes it; the item's own click runs first.
  menu.addEventListener('click', e => {
    if ((e.target as Element).closest('.more-item')) close(false);
  });
  wrap.append(button, menu);
  return wrap;
}

/** A menu item: its words, and a hint at its right (`JSON`, `dev server`). */
function menuItem<K extends 'button' | 'a'>(
  doc: Document,
  tag: K,
  text: string,
  hint: string
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  if (tag === 'button') (el as HTMLButtonElement).type = 'button';
  const words = doc.createElement('span');
  words.textContent = text;
  const quiet = doc.createElement('span');
  quiet.className = 'more-hint';
  quiet.textContent = hint;
  quiet.setAttribute('aria-hidden', 'true');
  el.append(words, quiet);
  return el;
}

/**
 * `repaintOnce` waits this long after the plot is ready, and holds its change
 * this long. At once, or for two frames, it often had no effect.
 */
const REPAINT_AFTER_MS = 500;
const REPAINT_MS = 150;

/**
 * Have the browser repaint one of the editor's rows, by a change no eye
 * sees (ticket 2715). The first repaint of the panel beside a live canvas
 * keeps the page waiting for about 40 ms, once. Without this it is the first
 * move of the first drag, which marks a row and writes its new value.
 */
function repaintOnce(host: HTMLElement): void {
  setTimeout(() => {
    const row = host.querySelector<HTMLElement>('.cell:not([hidden])');
    if (!row) return;
    row.style.opacity = '0.999';
    setTimeout(() => (row.style.opacity = ''), REPAINT_MS);
  }, REPAINT_AFTER_MS);
}

/** Render `example` into `el`; returns a teardown function. */
export function renderExample(
  el: HTMLElement,
  example: Example,
  options: RenderExampleOptions = {}
): () => void {
  const doc = el.ownerDocument;
  const div = (cls: string) => Object.assign(doc.createElement('div'), { className: cls });

  const title = Object.assign(doc.createElement('h1'), { textContent: example.meta.title });
  const prose = div('prose');
  setMarkdown(prose, example.prose);
  /** The example page proper: not the editor page, not a figure in a guide page. */
  const page = !options.bare && !options.embedded;

  const editorPane = div('editor-pane');
  // The plot toolbar (ticket 2524 §2): the only row of buttons, on the cells.
  const modeBar = div('mode-bar');
  const modeButton = (label: string) =>
    Object.assign(doc.createElement('button'), {
      type: 'button',
      textContent: label,
      className: 'mode',
    });
  const cellsButton = modeButton('Cells');
  const jsonButton = modeButton('JSON');
  // A figure's segmented control for the two editors; a page has one item
  // of its ⋯ menu instead (ticket 2763).
  const modes = div('segmented');
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', 'Editor');
  modes.append(cellsButton, jsonButton);
  const modeItem = menuItem(doc, 'button', 'Edit as JSON', '');
  modeItem.classList.add('mode-item');
  // Shown once the definition differs from the example (ticket 2524 §4); not a button.
  const editedMark = Object.assign(doc.createElement('span'), {
    className: 'edited-mark',
    textContent: 'Edited',
    title: 'The definition differs from the example',
  });
  editedMark.hidden = true;
  // A figure's Reset (ticket 2524, Decided 2): quiet, and only once it is edited.
  const reset = Object.assign(doc.createElement('button'), {
    type: 'button',
    textContent: 'Reset',
    className: 'reset',
    title: 'Return the figure to its definition as written',
  });
  reset.hidden = true;
  const copyStatus = Object.assign(doc.createElement('span'), { className: 'copy-status' });
  copyStatus.setAttribute('role', 'status');
  if (options.embedded) modeBar.append(modes);
  if (page) modeBar.append(editedMark);
  if (options.embedded) modeBar.append(reset);
  modeBar.append(copyStatus);
  const barEnd = div('toolbar-end');
  modeBar.append(barEnd);

  const cellsHost = div('cells-host');
  const jsonPane = div('json-pane');
  const editorHost = div('editor');
  const panel = div('diagnostics');
  panel.setAttribute('role', 'status');
  jsonPane.append(editorHost, panel);
  const modeNote = div('mode-note');
  modeNote.setAttribute('role', 'status');

  // Plot settings (ticket 2524 §3): pressed while its panel is open.
  const settingsButton = Object.assign(doc.createElement('button'), {
    type: 'button',
    className: 'settings-button plot-settings-button',
    title: 'Plot settings: the plot’s view and style, and the defaults for its drawings',
  });
  // Its icon only (ticket 2716): its name is its label and tooltip.
  settingsButton.innerHTML = PLOT_SETTINGS_SVG;
  settingsButton.setAttribute('aria-label', 'Plot settings');
  settingsButton.setAttribute('aria-pressed', 'false');
  // `Plot.snapshot()` (ticket 0044): the definition with the live view
  // and slider values, so a panned/zoomed plot can be saved or shared.
  const copy = menuItem(doc, 'button', 'Copy definition', 'JSON');
  copy.classList.add('copy-definition');
  // The dev server's Save to file (ticket 2257): the definition Copy
  // copies, written back into the corpus file it came from. Not in the
  // build, nor on the editor page, an embedded figure or a shared plot, which have no file.
  const saveButton =
    import.meta.env.DEV && page && options.home !== 'shared'
      ? menuItem(doc, 'button', 'Save to file', 'dev server')
      : null;
  if (saveButton) {
    saveButton.classList.add('dev-save');
    saveButton.title = 'Dev server only: write this definition into its markdown file';
  }
  // Open in editor (ticket 1408): the content as it is now replaces what
  // the editor page has stored. A link, so it can open in a new tab too;
  // it never asks before leaving (ticket 2524 §4).
  const openInEditor = page
    ? menuItem(doc, 'a', 'Open in editor', '↗')
    : Object.assign(doc.createElement('a'), { textContent: 'Open in editor' });
  openInEditor.href = editorHref();
  openInEditor.classList.add('open-in-editor');
  openInEditor.dataset.leave = 'free';
  // The editor page's Start over (ticket 2524, Decided 1), which asks first.
  const startOver = options.bare ? menuItem(doc, 'button', 'Start over', '') : null;
  startOver?.classList.add('start-over');
  // Save and share (ticket 2632).
  const shareButton = options.onShare
    ? Object.assign(doc.createElement('button'), {
        type: 'button',
        className: 'settings-button share-button',
        textContent: 'Share',
        title: 'Publish a copy of this plot as it is now, with a link that always shows it',
      })
    : null;
  // Save (ticket 2666): into a document of the reader's own.
  const saveToSite = options.onSave
    ? Object.assign(doc.createElement('button'), {
        type: 'button',
        className: 'settings-button save-button',
        textContent: 'Save',
        title: 'Save this plot on the site, privately, to come back to and keep editing',
      })
    : null;
  const viewerHost = div('viewer');
  // Screenshot and Record (ticket 2702): a picture or a video of the plot.
  // Screenshot is in the toolbar, Record in the time bar.
  const capture = mountCapture(doc, {
    plot: () => plot,
    viewer: viewerHost,
    name: example.slug,
    loop: () => timeBar?.loop() ?? null,
    status: text => (copyStatus.textContent = text),
  });
  // The time bar (ticket 2763), not on a guide figure. Its stretch and
  // its loop are the definition's `view.time-range` and `view.time-loop`.
  let timeCells: { view(): unknown; setView(patch: Record<string, unknown>): void } | null = null;
  const timeBar = options.embedded
    ? null
    : mountTimeBar(doc, {
        expected: JSON.stringify(options.start?.definition ?? example.definition).includes('@time'),
        record: capture.record,
        recording: () => capture.recording(),
        // The cell editor is made below: until then, the definition the page starts from.
        view: () =>
          timeCells
            ? timeCells.view()
            : ((options.start?.definition ?? example.definition) as { view?: unknown } | null)
                ?.view,
        setView: patch => timeCells?.setView(patch),
      });
  const savedLink = options.onShare ? menuItem(doc, 'a', 'Saved plots', '') : null;
  if (savedLink) savedLink.href = savedHref();
  if (!options.embedded) {
    if (saveToSite) barEnd.append(saveToSite);
    if (shareButton) barEnd.append(shareButton);
    barEnd.append(
      capture.screenshot,
      settingsButton,
      moreMenu(doc, [
        [{ el: modeItem }],
        [
          { el: copy },
          ...(page ? [{ el: openInEditor }] : []),
          ...(startOver ? [{ el: startOver }] : []),
        ],
        savedLink ? [{ el: savedLink }] : [],
        saveButton ? [{ el: saveButton }] : [],
      ])
    );
  } else if (!options.bare) {
    barEnd.append(openInEditor);
  }

  // The example around the editor: its title, note and prose above it,
  // and a script's code below it, all in the editor pane (ticket 1408).
  const intro = div('example-intro');
  const outro = div('example-code');
  // A title in the first note is drawn there, so not above the cells too.
  const titled = titleOf(example.definition) !== undefined;
  if (!titled) intro.append(title);
  editorPane.append(modeBar, modeNote, cellsHost, jsonPane);
  if (example.script) editorPane.append(outro);
  // What the example uses, after the cells (ticket 2524 §5).
  if (page && options.uses) editorPane.append(exampleEnd(doc, options.uses));

  // `Plot.create` replaces the viewer's children, so a script's
  // controls (ticket 0069) live in a sibling.
  const scriptControls = div('script-controls');
  scriptControls.hidden = !example.script;
  const viewerColumn = div('viewer-column');
  viewerColumn.append(viewerHost, ...(timeBar ? [timeBar.element] : []), scriptControls);
  if (options.belowPlot) viewerColumn.append(options.belowPlot);
  const workspace = div('workspace');
  workspace.append(editorPane, viewerColumn);
  el.replaceChildren(workspace);
  if (options.home === 'fixtures') {
    intro.append(
      Object.assign(doc.createElement('p'), {
        className: 'corpus-note',
        textContent: 'Test fixture: not in the gallery.',
      })
    );
  } else if (options.home === 'shared') {
    intro.append(
      Object.assign(doc.createElement('p'), {
        className: 'corpus-note',
        textContent: 'A shared plot. Edits stay on this page: Save keeps a copy of your own.',
      })
    );
  } else if (options.home === 'guide' && options.page) {
    const note = Object.assign(doc.createElement('p'), { className: 'corpus-note' });
    note.append(
      'Figure on ',
      Object.assign(doc.createElement('a'), {
        href: guideHref(options.page.slug),
        textContent: options.page.title,
      }),
      '.'
    );
    intro.append(note);
  }
  // A gallery example has none: its prose is note cells (ticket 1421).
  if (example.prose) intro.append(prose);
  if (page && intro.hasChildNodes()) editorPane.prepend(intro);
  const teardownLayout = options.embedded ? () => {} : mountFullBleed(el, workspace, viewerColumn);
  // The editor's and an example page's bar is the site header's (tickets
  // 2706, 2716): Edited, Save, Share, Screenshot
  // and the rest sit beside the header's links. A guide figure keeps its own.
  const headerSlot = options.embedded ? null : doc.querySelector('.site-header-inner');
  if (headerSlot) {
    modeBar.classList.add('header-tools');
    // The bar is at the header's right: what comes and goes (Edited, Copied)
    // goes first, so it grows into the free space and moves no button.
    modeBar.prepend(copyStatus, ...(page ? [editedMark] : []));
    headerSlot.insertBefore(modeBar, headerSlot.querySelector('.text-size'));
    doc.body.classList.add('header-toolbar');
  }
  // Plot settings (tickets 2707, 2716): a popover under its
  // button in the header, the cells left in place.
  const settingsPopover = headerSlot ? div('settings-popover') : null;
  // Shown while the panel in it is (the styles), so the panel can take focus as it opens.
  if (settingsPopover) headerSlot?.closest('.site-header')?.append(settingsPopover);
  // Where the header's links no longer fit beside the bar, they go to the
  // Menu drawer, as on a narrow screen (`nav-in-drawer` in the styles).
  const nav = headerSlot?.querySelector<HTMLElement>('.site-nav') ?? null;
  const fitNav = () => {
    if (!nav) return;
    doc.body.classList.remove('nav-in-drawer');
    if (nav.offsetWidth > 0 && nav.scrollWidth > nav.clientWidth + 1)
      doc.body.classList.add('nav-in-drawer');
  };
  const navObserver =
    nav && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fitNav) : null;
  if (nav && headerSlot && navObserver) {
    // The header's width, the bar's (Save reads Saved) and a link's (the text size).
    navObserver.observe(headerSlot);
    navObserver.observe(modeBar);
    const link = nav.querySelector('a');
    if (link) navObserver.observe(link);
  }
  if (example.script) {
    const heading = Object.assign(doc.createElement('h2'), { textContent: 'Code' });
    const pre = doc.createElement('pre');
    pre.className = 'script';
    pre.append(Object.assign(doc.createElement('code'), { textContent: example.script.text }));
    const intro = doc.createElement('p');
    const code = (text: string) => Object.assign(doc.createElement('code'), { textContent: text });
    intro.append(
      'The page runs this once the plot exists, with ',
      code('plot'),
      ' (the plot) and ',
      code('ui'),
      ' (the controls under it) in scope.'
    );
    intro.className = 'prose';
    outro.append(heading, intro, pre);
  }

  /** One callout per problem (ticket 0418), colored by its severity. */
  const showProblems = (lines: readonly Omit<DiagnosticLine, 'text'>[]) => {
    panel.replaceChildren(
      ...lines.map(line => {
        const p = doc.createElement('p');
        p.className = `diagnostic ${line.severity}`;
        const place = Object.assign(doc.createElement('span'), {
          className: 'diagnostic-place',
          textContent: `${line.place}: `,
        });
        p.append(place, line.message);
        if (line.docs) p.append(' ', whyLink(doc, docsHref(line.docs)));
        return p;
      })
    );
  };

  // `Plot.set` reports problems as diagnostics (ADR D28); it throws only
  // for input that is not JSON data, which neither editor sends.
  let setError: string | null = null;
  const viewer = mountViewer(viewerHost, {
    onError: e => (setError = e.message),
    selectionHalo: SELECTION_HALO,
  });
  // The selected drawing stands out (ticket 2316): the editor's display goes
  // with each definition sent, and `plot` below shows none of it.
  const selectionDisplay = new EditorDisplay();
  const send = (definition: unknown) => viewer.set(selectionDisplay.with(definition));

  // --- JSON editor ---------------------------------------------------------
  const original = example.definition;
  // The `json` block as the author wrote it (ticket 0100), not a
  // re-stringified object, so `"x-range": [-2, 2]` stays on one line.
  const originalText = example.definitionText;
  /** Editor text for `definition`: the file's own text while unchanged. */
  const jsonText = (definition: unknown): string =>
    sameJson(definition, original) ? originalText : JSON.stringify(definition, null, 2);
  let mode: Mode = 'cells';
  /** The last definition the JSON editor parsed. */
  let lastGood: unknown = original;
  // Highlighted as a fenced `json` block is (ticket 2128); the text box
  // itself stays plain to the keyboard.
  const editor = mountJsonEditor(editorHost, {
    value: originalText,
    highlight: text => highlight(text, 'json'),
  });
  let generation = 0;
  /** Set while Reset puts the original text back (ticket 1413). */
  let resetting = false;
  /**
   * The definition the JSON editor last sent, as parsed: deleting its
   * `style`, `view` or `interactions` from the text returns it to the
   * default on the plot (tickets 1925, 1945).
   */
  let lastSent: unknown = undefined;
  editor.onChange(result => {
    if (mode !== 'json') return;
    markEdited();
    notify();
    const gen = ++generation;
    if ('error' in result) {
      const { line, column, message } = result.error;
      showProblems([{ severity: 'error', place: `JSON ${line}:${column}`, message }]);
      return; // keep the last good plot
    }
    lastGood = result.definition;
    setError = null;
    const previous = lastSent;
    lastSent = result.definition;
    send(
      resetting
        ? resetDefinition(result.definition, versiera.DEFAULT_INTERACTIONS)
        : jsonEditDefinition(previous, result.definition, versiera.DEFAULT_INTERACTIONS)
    );
    // `set` is applied synchronously once the plot exists; before that
    // it is queued and flushed when `ready` resolves.
    void viewer.ready.then(plot => {
      if (gen !== generation) return;
      const lines: Omit<DiagnosticLine, 'text'>[] =
        setError !== null ? [{ severity: 'error', place: 'definition', message: setError }] : [];
      if (plot) {
        const own = selectionDisplay.own(plot.diagnostics());
        lines.push(...diagnosticLines(own, result.definition));
      }
      showProblems(lines);
    });
  });

  // --- Cell editor ---------------------------------------------------------
  const cells = createCellsEditor();
  // Before the cell editor: its panels read the plot's theme and view.
  let connection: Connection | null = null;
  let plot: Plot | null = null;
  const support = editorSupport(() => plot, {
    libraries: docsLibraries(),
    colorScheme: siteTheme,
  });
  const mountedCells = mountCellsEditor(cellsHost, cells, {
    latex: support.latex,
    systemValues: () => plot?.systemValues() ?? {},
    measuredRanges: async id => (await plot?.measuredRanges(id)) ?? [],
    systemNames: support.systemNames,
    scope: place => support.scope(cells.cells(), cells.view(), place),
    libraryNames: docsLibraryItems,
    applyFix: support.applyFix,
    sliderScale: support.sliderScale,
    editorReadout: () => selectionDisplay.readout(),
    docsHref,
    ownsPageKeys: !options.embedded,
    viewer: viewerHost,
    typeset: typesetStatement,
    renderNote: setNoteMarkdown,
    ...(settingsPopover ? { settingsHost: settingsPopover } : {}),
    // The style panel reads the plot's own declarations (ticket 0416). A
    // property's expression is code (ticket 2520).
    style: { ...support.style, highlight: text => highlight(text, 'versiera') },
    currentView: () => plot?.getView(),
    draftValue: (key, text) => (plot ? draftValue(cells, asCellsPlot(plot), key, text) : undefined),
  });
  const offDeselect = mountDeselect(el, viewerHost, () => plot?.select(null));
  const asCellsPlot = (p: Plot): CellsPlot => p as unknown as CellsPlot;
  // Before the plot exists, edits are queued by the viewer.
  const offEarly = cells.onDefinition(definition => {
    if (!plot) send(definition);
  });

  const connect = () => {
    if (!plot || connection) return;
    connection = connectCellsEditor(cells, asCellsPlot(plot), e => {
      modeNote.textContent = e instanceof Error ? e.message : String(e);
    });
    refreshFromPlot(cells, asCellsPlot(plot));
    const first = plot;
    void first.whenIdle().then(() => plot === first && repaintOnce(cellsHost));
  };

  /** The JSON editor's text, or the cell editor's live definition, for `onEdit`. */
  const editState = (): EditState =>
    mode === 'json'
      ? { mode, text: editor.textarea.value }
      : {
          mode,
          text: JSON.stringify(
            plot
              ? liveCellsDefinition({ ...plot.snapshot() }, cells.definition())
              : cells.definition(),
            null,
            2
          ),
        };
  const notify = () => options.onEdit?.(editState);
  const sendToEditor = () => {
    if (mode === 'cells') cells.flush(); // a typed edit not yet sent
    const store = storage(doc.defaultView);
    save(store, EDITOR_STATE_KEY, JSON.stringify(editState()));
  };
  // Before the browser follows the link, in this tab or a new one.
  openInEditor.addEventListener('click', sendToEditor);
  openInEditor.addEventListener('auxclick', sendToEditor);
  const offEdits = options.onEdit ? [cells.onDefinition(notify), cells.onValue(notify)] : [];
  // The style rows' defaults are the theme's (tickets 1411, 2050): a theme
  // or text size change redraws them, with the cells' descriptions read
  // again for the defaults each cell is drawn with (the viewer, subscribed
  // first, has already moved the plot).
  const restyled = () => {
    if (plot && connection) refreshFromPlot(cells, asCellsPlot(plot));
    else cells.setDiagnostics(cells.allDiagnostics());
  };
  const offTheme = onSiteTheme(restyled);
  const offTextSize = onTextSize(restyled);

  // --- Edited (ticket 2524 §4) ---------------------------------------------
  // The definition differs from the example's: a cell typed in, added,
  // removed or moved, a style or a plot setting, the JSON. A slider, a
  // drag, a pan or zoom, a folder or a panel opened is not (`editKey`).
  // Back to the original, it clears.
  let edited = false;
  /** Set while a mode switch loads the cell editor: not an edit. */
  let switching = false;
  /** Set once the editors hold where they start. */
  let started = false;
  /** The cell editor's key for the example as written; null when it cannot show it. */
  let cellsBase: string | null = (() => {
    const probe = createCellsEditor();
    const reason = probe.load(original);
    const key = reason === null ? editKey(probe.definition()) : null;
    probe.destroy();
    return key;
  })();
  const originalKey = editKey(original);
  /** The JSON editor's text when it was opened, and whether that was edited. */
  let jsonBase: { text: string; edited: boolean } | null = null;
  /** Whether the JSON text `text` differs from the example. */
  const textEdited = (text: string): boolean => {
    if (text === originalText) return false;
    try {
      return editKey(JSON.parse(text) as unknown) !== originalKey;
    } catch {
      return true;
    }
  };
  const markEdited = () => {
    if (switching) return;
    let now: boolean;
    if (mode === 'cells') now = cellsBase === null || editKey(cells.definition()) !== cellsBase;
    else {
      const text = editor.textarea.value;
      now =
        text === originalText
          ? false
          : jsonBase !== null && text === jsonBase.text
            ? jsonBase.edited
            : textEdited(text);
    }
    edited = now;
    editedMark.hidden = !now;
    reset.hidden = !now;
  };
  const offEdited = cells.onDefinition(() => {
    if (mode === 'cells') markEdited();
  });
  timeCells = cells;
  const offTime = cells.onDefinition(() => timeBar?.sync());

  const setMode = (next: Mode, definition: unknown, text?: string) => {
    modeNote.textContent = '';
    if (next === 'cells') {
      switching = true;
      const reason = cells.load(definition);
      switching = false;
      if (reason !== null) {
        modeNote.textContent = `The cell editor can't show this definition: ${reason}.`;
        return false;
      }
      mode = 'cells';
      // A switch from the JSON is no edit: what the cell editor holds now is
      // as edited as the text was. (At the start, the base is the example's.)
      if (started && !edited) cellsBase = editKey(cells.definition());
      connect();
      if (plot) refreshFromPlot(cells, asCellsPlot(plot));
    } else {
      mountedCells.settings?.show(false);
      connection?.disconnect();
      connection = null;
      mode = 'json';
      // The cell editor sent since: what the text leaves out is not a deletion.
      lastSent = undefined;
      const shown = text ?? jsonText(definition);
      jsonBase = { text: shown, edited: text !== undefined ? textEdited(shown) : edited };
      editor.setValue(shown);
    }
    cellsHost.hidden = mode !== 'cells';
    jsonPane.hidden = mode !== 'json';
    cellsButton.setAttribute('aria-pressed', String(mode === 'cells'));
    jsonButton.setAttribute('aria-pressed', String(mode === 'json'));
    modeItem.firstElementChild!.textContent = mode === 'json' ? 'Edit as cells' : 'Edit as JSON';
    // Plot settings edits the cells' definition: not offered in JSON.
    settingsButton.disabled = mode !== 'cells' || !mountedCells.settings;
    markEdited();
    notify();
    return true;
  };

  /**
   * What the JSON editor shows when the toggle leaves the cell editor:
   * the viewer's `snapshot()` (D28 §4) for the live view, with the cell
   * editor's cells, whose slider statements already carry the live
   * values (ticket 0375) and any range written out for them. Pending
   * typed edits are sent first. Before the plot exists there is no live
   * state, so it is the cell editor's document.
   */
  const liveDefinition = (): unknown => {
    cells.flush();
    const own = cells.definition();
    return plot ? liveCellsDefinition({ ...plot.snapshot() }, own) : own;
  };

  /** Copy the live definition; resolves with what to say (`Copied`). */
  const copyDefinition = (): Promise<string> => {
    if (!plot) return Promise.resolve('Nothing to copy yet');
    const text = JSON.stringify(mode === 'cells' ? liveDefinition() : plot.snapshot(), null, 2);
    const clipboard = doc.defaultView?.navigator.clipboard;
    if (!clipboard) return Promise.resolve('Clipboard unavailable');
    return clipboard.writeText(text).then(
      () => 'Copied',
      () => 'Copy failed'
    );
  };
  shareButton?.addEventListener('click', () => {
    if (!plot) return;
    options.onShare?.(mode === 'cells' ? liveDefinition() : plot.snapshot());
  });
  saveToSite?.addEventListener('click', () => {
    if (!plot) return;
    options.onSave?.(mode === 'cells' ? liveDefinition() : plot.snapshot());
  });
  copy.addEventListener('click', () => {
    void copyDefinition().then(message => (copyStatus.textContent = message));
  });

  saveButton?.addEventListener('click', () => {
    if (!plot) return;
    const definition = mode === 'cells' ? liveDefinition() : plot.snapshot();
    const source = {
      home: options.home ?? 'examples',
      slug: example.slug,
      page: options.page?.slug,
      definition,
    };
    copyStatus.textContent = 'Saving…';
    fetch('/__dev/save-definition', { method: 'POST', body: JSON.stringify(source) }).then(
      async r => (copyStatus.textContent = await r.text()),
      () => (copyStatus.textContent = 'Save failed: is the dev server running?')
    );
  });

  const switchTo = (next: Mode) => {
    if (mode !== next) setMode(next, next === 'json' ? liveDefinition() : lastGood);
  };
  cellsButton.addEventListener('click', () => switchTo('cells'));
  jsonButton.addEventListener('click', () => switchTo('json'));
  modeItem.addEventListener('click', () => switchTo(mode === 'json' ? 'cells' : 'json'));
  // Reset and Start over send `style: {}`, `view: {}` and the default
  // `interactions` where the original has none (tickets 1413, 1945):
  // `set` keeps a style, view or gesture list the definition leaves out.
  const resetAll = () => {
    if (mode === 'json') {
      resetting = true;
      try {
        editor.setValue(originalText);
      } finally {
        resetting = false;
      }
      return;
    }
    cells.load(original);
    const definition = resetDefinition(cells.definition(), versiera.DEFAULT_INTERACTIONS);
    if (connection) connection.push(definition);
    else send(definition);
    markEdited();
    notify();
  };
  reset.addEventListener('click', resetAll);
  startOver?.addEventListener('click', () => {
    void ask(doc, {
      title: 'Start over?',
      text: 'This replaces your cells and plot settings with the starting example. It cannot be undone.',
      cancel: false,
      choices: [
        { label: 'Cancel', value: false },
        { label: 'Start over', value: true, primary: true },
      ],
    }).then(yes => {
      if (yes) resetAll();
    });
  });

  // Plot settings (ticket 2524 §3): the button opens the panel in place
  // of the cells and, pressed again, closes it.
  const settingsHandle = mountedCells.settings;
  if (!settingsHandle) settingsButton.hidden = true;
  settingsButton.addEventListener('click', () => {
    if (settingsHandle && mode === 'cells') settingsHandle.show(!settingsHandle.isOpen());
  });
  const placePopover = () => {
    const header = settingsPopover?.parentElement;
    if (!settingsPopover || !header) return;
    const right =
      header.getBoundingClientRect().right - settingsButton.getBoundingClientRect().right;
    settingsPopover.style.setProperty('--popover-right', `${Math.max(8, right)}px`);
  };
  const offSettings = settingsHandle?.onToggle((open, hadFocus) => {
    settingsButton.setAttribute('aria-pressed', String(open));
    if (open) placePopover();
    if (!open && hadFocus) settingsButton.focus({ preventScroll: true });
  });
  if (settingsPopover) doc.defaultView?.addEventListener('resize', placePopover);

  // Leaving an edited example (ticket 2524 §4): the browser's own prompt
  // on a closed or reloaded tab, and the site's dialog on a link within
  // the site. Not on the editor page (stored) or a guide figure.
  const win0 = doc.defaultView;
  const onBeforeUnload = (e: BeforeUnloadEvent) => {
    if (!edited) return;
    e.preventDefault();
    e.returnValue = '';
  };
  let offLeave: (() => void) | null = null;
  if (page) {
    win0?.addEventListener('beforeunload', onBeforeUnload);
    offLeave = setLeaveGuard(() =>
      edited
        ? ask(doc, {
            title: 'Leave this example?',
            text: 'You changed its definition. Leaving discards the changes.',
            cancel: false,
            choices: [
              { label: 'Copy definition', run: copyDefinition, start: true },
              { label: 'Leave', value: true },
              { label: 'Stay', value: false, primary: true },
            ],
          })
        : Promise.resolve(true)
    );
  }

  const start = options.start;
  if (start) {
    // A stored state (ticket 1375): its text in the JSON editor, or its
    // definition in the cell editor if that can show it.
    const definition = start.definition === undefined ? original : start.definition;
    lastGood = definition;
    send(definition);
    const inCells = start.mode === 'cells' && start.definition !== undefined;
    if (!inCells || !setMode('cells', definition)) {
      // The text as typed, unless it is the cell editor's (which could not show it).
      setMode('json', definition, start.mode === 'json' ? start.text : undefined);
    }
  } else {
    const startsInCells = !('reason' in toDocument(original));
    send(original);
    if (!setMode(startsInCells ? 'cells' : 'json', original)) setMode('json', original);
  }

  started = true;

  // --- Script (ticket 0069) ------------------------------------------------
  let torn = false;
  let scriptCleanup: Cleanup | null = null;
  const scriptStatus = Object.assign(doc.createElement('span'), { className: 'script-status' });
  scriptStatus.setAttribute('role', 'status');
  const ui: ExampleUI = {
    button(label, onClick) {
      const b = Object.assign(doc.createElement('button'), { type: 'button', textContent: label });
      b.addEventListener('click', onClick);
      scriptStatus.before(b);
      return { setLabel: text => void (b.textContent = text) };
    },
    status: text => void (scriptStatus.textContent = text),
  };
  scriptControls.append(scriptStatus);
  const runScript = async (p: Plot) => {
    if (!example.script) return;
    try {
      const run = compileScript<Plot>(
        example.slug,
        example.script,
        versiera as unknown as Record<string, unknown>
      );
      const cleanup = await run({ plot: p, ui });
      if (torn) cleanup?.();
      else scriptCleanup = cleanup;
    } catch (e) {
      console.error(e);
      ui.status(`Script failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  let offView: (() => void) | null = null;
  let offPlot: (() => void) | null = null;
  const scriptDone = viewer.ready.then(async created => {
    const p = created && editorPlot(created, selectionDisplay);
    plot = p;
    offEarly();
    // A pan or zoom changes the cell editor's live definition (ticket 1375).
    if (p && options.onEdit && !torn) {
      offView = p.on('view', () => {
        if (mode === 'cells') notify();
      });
    }
    if (p && !torn) timeBar?.connect(p);
    if (p && mode === 'cells') connect();
    if (p && !torn && options.onPlot) offPlot = options.onPlot(p);
    if (p && !torn) await runScript(p);
  });

  // For the image tests (ticket 0525) and the console: the example on
  // screen, its plot and its script's completion.
  const hook: ExampleHook = { slug: example.slug, plot: viewer.ready, script: scriptDone };
  const win = options.embedded
    ? null
    : (doc.defaultView as (Window & { versieraExample?: ExampleHook }) | null);
  if (win) win.versieraExample = hook;

  return () => {
    torn = true;
    if (win?.versieraExample === hook) delete win.versieraExample;
    scriptCleanup?.();
    scriptCleanup = null;
    offPlot?.();
    offPlot = null;
    connection?.disconnect();
    offEarly();
    offDeselect();
    offView?.();
    offEdited();
    offSettings?.();
    offLeave?.();
    win0?.removeEventListener('beforeunload', onBeforeUnload);
    for (const off of offEdits) off();
    offTheme();
    offTextSize();
    capture.destroy();
    offTime();
    timeBar?.destroy();
    cells.destroy();
    mountedCells.destroy();
    editor.destroy();
    viewer.destroy();
    teardownLayout();
    if (headerSlot) {
      navObserver?.disconnect();
      settingsPopover?.remove();
      doc.defaultView?.removeEventListener('resize', placePopover);
      modeBar.remove();
      doc.body.classList.remove('header-toolbar', 'nav-in-drawer');
    }
  };
}

/** Structural equality of two JSON values (object key order ignored). */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  return ka.every(k => Object.prototype.hasOwnProperty.call(rb, k) && sameJson(ra[k], rb[k]));
}
