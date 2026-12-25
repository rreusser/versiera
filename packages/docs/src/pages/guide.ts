/**
 * The guide (D23 amendment A2 G1, G4, G8; tickets 0833, 2110):
 * `/guide`, the index of the documentation's pages by kind, and
 * `/guide/<page>`, one page's prose with its figures drawn live.
 *
 * A figure's plot exists only while the figure is on screen (G4): it is
 * created when the figure scrolls near the viewport and destroyed when
 * it leaves, so a page with ten figures holds a few WebGPU devices, not
 * ten.
 *
 * A figure is a plot with the site's editor under it (G9, ticket 2111):
 * `renderExample`'s editor pane and plot, `embedded` in the page. The
 * reader edits it in place; the edits are kept while the figure is off
 * screen and given back when it returns, and Reset, shown once it is
 * edited (ticket 2524), returns to the figure as written.
 */
import {
  GUIDE_TOPICS,
  type GuideFigure,
  type GuidePart,
  type GuideTopic,
  type GuidePage,
} from '../examples/guide.js';
import { setMarkdown } from '../markdown.js';
import type { Example } from '../examples/load.js';
import type { ThumbnailUrls } from '../examples/thumbnails.js';
import { thumbnailFrame } from './gallery.js';
import { renderExample, type EditState, type RenderExampleOptions } from './example.js';
import { parseStoredState } from './editor-state.js';
import {
  apiHref,
  definitionHref,
  displayHref,
  functionsHref,
  exampleHref,
  galleryHref,
  guideHref,
  languageHref,
} from './routes.js';
import {
  connectSliderRow,
  createSliderRow,
  figureSliders,
  type SliderRowPlot,
} from './guide-sliders.js';

/**
 * Connects a figure's slider row (ticket 0930) to its plot once the plot
 * exists; returns the disconnect. A figure with no slider gets a no-op.
 */
export type ConnectSliders = (plot: SliderRowPlot) => () => void;

/**
 * In the index's order: by topic (`GUIDE_TOPICS`), within a topic by
 * `order` (pages without one last), then by title.
 */
export function sortGuidePages(pages: readonly GuidePage[]): GuidePage[] {
  return [...pages].sort(
    (a, b) =>
      GUIDE_TOPICS.indexOf(a.meta.topic) - GUIDE_TOPICS.indexOf(b.meta.topic) ||
      (a.meta.order ?? Infinity) - (b.meta.order ?? Infinity) ||
      a.meta.title.localeCompare(b.meta.title)
  );
}

/** One line of the index: a page of the guide or of the site. */
export interface GuideIndexEntry {
  href: string;
  /** The page's own title, as the index shows it. */
  title: string;
  /** Its name in the sidebar: a word or two. */
  label: string;
  summary: string;
}

/** One group of the index and the sidebar: a topic, under the reader's word for it. */
export interface GuideIndexGroup {
  topic: GuideTopic;
  heading: string;
  entries: GuideIndexEntry[];
}

const HEADINGS: Record<GuideTopic, string> = {
  start: 'Start',
  drawing: 'Drawing',
  color: 'Color',
  motion: 'Motion',
  sharing: 'Sharing',
  reference: 'Reference',
};

/** The site's pages that are not guide pages, each under its topic: the references. */
const SITE_PAGES: Partial<Record<GuideTopic, GuideIndexEntry[]>> = {
  reference: [
    {
      href: languageHref(),
      title: 'The expression language',
      label: 'Language',
      summary: 'What you can write in a cell: the syntax, the kinds of value and what each draws',
    },
    {
      href: functionsHref(),
      title: 'Functions and constants',
      label: 'Functions',
      summary: 'Every function and constant, with its signature and the examples that use it',
    },
    {
      href: displayHref(),
      title: 'Display properties',
      label: 'Display properties',
      summary: 'Every display and style property: its type, default and what it does, by drawing',
    },
    {
      href: definitionHref(),
      title: 'The definition format',
      label: 'Definition',
      summary:
        'Every key of a definition: the view, the cells, the gestures, the style and display',
    },
    {
      href: apiHref(),
      title: 'The Plot API',
      label: 'Plot API',
      summary: 'The Plot class and the other exports of the library, for a page of your own',
    },
  ],
};

/**
 * The index's and the sidebar's groups, in `GUIDE_TOPICS` order: each
 * topic's pages by `order`, after the site's own pages of that topic. A
 * topic with no page has no group.
 */
export function guideIndexGroups(pages: readonly GuidePage[]): GuideIndexGroup[] {
  const sorted = sortGuidePages(pages);
  const groups: GuideIndexGroup[] = [];
  for (const topic of GUIDE_TOPICS) {
    const entries = [
      ...(SITE_PAGES[topic] ?? []),
      ...sorted
        // An unlisted page opens by its address and is in no list.
        .filter(page => page.meta.topic === topic && !page.meta.unlisted)
        .map(page => ({
          href: guideHref(page.slug),
          title: page.meta.title,
          label: page.meta.label,
          summary: page.meta.summary,
        })),
    ];
    if (entries.length > 0) groups.push({ topic, heading: HEADINGS[topic], entries });
  }
  return groups;
}

/**
 * Which figures have a plot (G4). `show(id)` mounts a figure that is
 * not mounted, `hide(id)` destroys one that is, `destroy()` destroys
 * them all; repeated calls do nothing. Pure, so the rule is tested
 * without a browser; the page drives it from an IntersectionObserver.
 */
export interface FigureMounter {
  show(id: string): void;
  hide(id: string): void;
  /** The ids with a plot now, in the order they were mounted. */
  mounted(): string[];
  destroy(): void;
}

export function createFigureMounter(mount: (id: string) => () => void): FigureMounter {
  const live = new Map<string, () => void>();
  return {
    show(id) {
      if (!live.has(id)) live.set(id, mount(id));
    },
    hide(id) {
      const destroy = live.get(id);
      if (!destroy) return;
      live.delete(id);
      destroy();
    },
    mounted: () => [...live.keys()],
    destroy() {
      const all = [...live.values()];
      live.clear();
      for (const destroy of all) destroy();
    },
  };
}

/**
 * How far outside the viewport a figure starts drawing, so that a reader
 * scrolling at a normal pace finds it drawn. Small enough that a page of
 * figures one under another keeps only those near the screen.
 */
export const FIGURE_MARGIN = '200px 0px';

/**
 * `window.versieraGuide` while a guide page is shown: the page and the
 * figures that have a plot, for the console and browser checks.
 */
export interface GuideHook {
  page: string;
  mounted(): string[];
  /** Resolves once every mounted figure's plot is idle (`plot.whenIdle()`), for the browser checks. */
  idle(): Promise<void>;
}

function h<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  name: K,
  text?: string,
  cls?: string
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(name);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function link(doc: Document, href: string, text: string, cls?: string): HTMLAnchorElement {
  const a = h(doc, 'a', text, cls);
  a.href = href;
  return a;
}

/** A group's pages, each a link and its summary. */
function indexList(doc: Document, group: GuideIndexGroup): HTMLUListElement {
  const list = h(doc, 'ul', undefined, 'guide-index');
  for (const entry of group.entries) {
    const item = h(doc, 'li');
    item.append(
      link(doc, entry.href, entry.title, 'guide-index-title'),
      h(doc, 'span', entry.summary, 'guide-index-summary')
    );
    list.append(item);
  }
  return list;
}

/** `/reference`: the index's Reference group as a page of its own (ticket 2804). */
export function renderReferenceIndex(el: HTMLElement, pages: readonly GuidePage[]): void {
  const doc = el.ownerDocument;
  el.replaceChildren(h(doc, 'h1', 'Reference'));
  const group = guideIndexGroups(pages).find(g => g.topic === 'reference');
  if (group) el.append(indexList(doc, group));
}

/**
 * `/guide`: the documentation's pages grouped by kind (D23 G8), each
 * with its one-line summary, so a reader can tell a lesson from a recipe
 * from a discussion before opening one.
 */
export function renderGuideIndex(
  el: HTMLElement,
  pages: readonly GuidePage[],
  loadErrors: readonly Error[] = []
): void {
  const doc = el.ownerDocument;
  const lede = h(doc, 'p', undefined, 'lede');
  lede.append(
    'Start with your first plot, find the page for what you want to draw, or look something up in the references. For plots worth looking at, see the ',
    link(doc, galleryHref(), 'examples'),
    '.'
  );
  el.replaceChildren(h(doc, 'h1', 'Documentation'), lede);
  for (const group of guideIndexGroups(pages)) {
    const section = h(doc, 'section', undefined, 'guide-group');
    section.dataset.topic = group.topic;
    section.append(h(doc, 'h2', group.heading), indexList(doc, group));
    el.append(section);
  }
  for (const e of loadErrors) el.append(h(doc, 'p', e.message, 'diagnostic'));
}

/**
 * What a figure keeps while its editor and plot come and go (G4): the
 * reader's edits, and the slider row of a figure that opens on JSON.
 */
export interface FigureMemory {
  /** The editors as the reader left them; `null` while unedited. */
  edit: EditState | null;
  /** The row under the plot (ticket 0930), built once with the page. */
  sliders: { element: HTMLElement; connect: ConnectSliders } | null;
  /** The plot's clock (`@time`) when it was last taken away; `null` before that. */
  time: number | null;
}

/**
 * Where a figure's editors start: the reader's edits if any, else the
 * face the author chose (`show=`). `undefined` is the figure as written
 * on its cells, or on the JSON when the cell editor cannot show it.
 */
export function figureStart(
  figure: GuideFigure,
  memory: Pick<FigureMemory, 'edit'>
): RenderExampleOptions['start'] {
  if (memory.edit) return parseStoredState(JSON.stringify(memory.edit)) ?? undefined;
  if (figure.show === 'json') {
    return { mode: 'json', text: figure.definitionText, definition: figure.definition };
  }
  return undefined;
}

export interface RenderGuidePageOptions {
  /** Creates a figure's editor and plot; tests inject a fake. Defaults to the site's. */
  mountFigure?: (
    host: HTMLElement,
    figure: GuideFigure,
    memory: FigureMemory,
    onPlot?: (plot: FigurePlot) => () => void
  ) => () => void;
  /**
   * The gallery examples whose `see` names the page (`seenIn` in
   * `gallery.ts`), listed at its end under "Seen in" with their
   * thumbnails (ticket 2125). None: no list.
   */
  seenIn?: { examples: readonly Example[]; thumbnails?: ThumbnailUrls };
}

/** A page's prose and figures, built by `renderParts`. */
export interface RenderedParts {
  /** The prose and the figures' boxes, in order. */
  body: HTMLElement;
  /** The ids with a plot now. */
  mounted(): string[];
  /** Resolves when every mounted figure has drawn. */
  idle(): Promise<void>;
  /** Start mounting figures as they come near the screen; call once `body` is in the page. */
  watch(): void;
  destroy(): void;
}

/**
 * Prose and live figures in page order: a guide page's body, and a blog
 * post's (ticket 2865). A figure has a plot only while it is near the
 * screen (G4).
 */
export function renderParts(
  doc: Document,
  parts: readonly GuidePart[],
  mountFigure: NonNullable<RenderGuidePageOptions['mountFigure']> = mountLiveFigure
): RenderedParts {
  const hosts = new Map<string, { host: HTMLElement; memory: FigureMemory }>();
  const figures = new Map<string, GuideFigure>();
  for (const part of parts) if (part.kind === 'figure') figures.set(part.figure.slug, part.figure);
  // Each mounted figure's plot, once it exists (`GuideHook.idle`).
  const plots = new Set<FigurePlot>();
  const mounter = createFigureMounter(id => {
    const { host, memory } = hosts.get(id)!;
    return mountFigure(host, figures.get(id)!, memory, plot => {
      plots.add(plot);
      return () => plots.delete(plot);
    });
  });

  const body = h(doc, 'div', undefined, 'guide-page');
  for (const part of parts) {
    if (part.kind === 'prose') {
      const prose = h(doc, 'div', undefined, 'prose');
      setMarkdown(prose, part.markdown);
      body.append(prose);
      continue;
    }
    const { figure } = part;
    const box = h(doc, 'figure', undefined, 'guide-figure');
    box.dataset.figure = figure.slug;
    box.dataset.size = figure.size;
    // With the cells shown a slider is its cell's row; with the JSON
    // shown nothing on screen moves it, so a figure that opens on JSON
    // keeps the row under its plot (ticket 0930). It is built now, from
    // the definition, and keeps the reader's values while the plot comes
    // and goes (G4).
    const memory: FigureMemory = { edit: null, sliders: null, time: null };
    const sliders = figure.show === 'json' ? figureSliders(figure.definition) : [];
    if (sliders.length > 0) {
      const row = createSliderRow(doc, sliders);
      const values = new Map<string, number>();
      memory.sliders = {
        element: row.element,
        connect: live => connectSliderRow(row.controls, live, values),
      };
    }
    const host = h(doc, 'div', undefined, 'guide-figure-live');
    host.append(figurePlaceholder(doc, memory));
    box.append(host);
    hosts.set(figure.slug, { host, memory });
    body.append(box);
  }

  const win = doc.defaultView;
  let observer: IntersectionObserver | null = null;
  return {
    body,
    mounted: () => mounter.mounted(),
    idle: async () => {
      // A figure mounted but with no plot yet is waited for, a frame at a time.
      const want = () => mounter.mounted().length;
      while (plots.size < want())
        await new Promise(r => (win ?? globalThis).requestAnimationFrame(r));
      await Promise.all([...plots].map(p => p.whenIdle()));
    },
    watch() {
      const Observer = win?.IntersectionObserver;
      if (!Observer) {
        for (const id of figures.keys()) mounter.show(id);
        return;
      }
      const watch = new Observer(
        (entries: IntersectionObserverEntry[]) => {
          for (const entry of entries) {
            const id = (entry.target as HTMLElement).dataset.figure;
            if (id === undefined) continue;
            if (entry.isIntersecting) mounter.show(id);
            else mounter.hide(id);
          }
        },
        { rootMargin: FIGURE_MARGIN }
      );
      for (const box of body.querySelectorAll<HTMLElement>('.guide-figure')) watch.observe(box);
      observer = watch;
    },
    destroy() {
      observer?.disconnect();
      mounter.destroy();
    },
  };
}

/** `/guide/<page>`: prose and live figures. Returns a teardown function. */
export function renderGuidePage(
  el: HTMLElement,
  page: GuidePage,
  options: RenderGuidePageOptions = {}
): () => void {
  const doc = el.ownerDocument;
  const rendered = renderParts(doc, page.parts, options.mountFigure);
  el.replaceChildren(h(doc, 'h1', page.meta.title), rendered.body);
  const seen = options.seenIn;
  if (seen && seen.examples.length > 0) el.append(seenInList(doc, seen.examples, seen.thumbnails));

  const win = doc.defaultView as
    | (Window & typeof globalThis & { versieraGuide?: GuideHook })
    | null;
  rendered.watch();
  const hook: GuideHook = { page: page.slug, mounted: rendered.mounted, idle: rendered.idle };
  if (win) win.versieraGuide = hook;

  return () => {
    rendered.destroy();
    if (win?.versieraGuide === hook) delete win.versieraGuide;
  };
}

/**
 * "Seen in" (ticket 2125): the gallery examples that name the page, each
 * a thumbnail over its title, linking to the example.
 */
function seenInList(
  doc: Document,
  examples: readonly Example[],
  thumbnails: ThumbnailUrls = new Map()
): HTMLElement {
  const section = h(doc, 'section', undefined, 'seen-in');
  const heading = h(doc, 'h2', 'Seen in');
  heading.id = 'seen-in';
  const list = h(doc, 'ul', undefined, 'seen-in-list');
  for (const ex of examples) {
    const a = h(doc, 'a', undefined, 'seen-in-card');
    a.href = exampleHref(ex.slug);
    a.append(thumbnailFrame(doc, ex, thumbnails), h(doc, 'span', ex.meta.title, 'seen-in-title'));
    const item = h(doc, 'li');
    item.append(a);
    list.append(item);
  }
  section.append(heading, list);
  return section;
}

/**
 * What an unmounted figure shows: the editor pane's and the plot's empty
 * boxes, laid out as the live figure is, so the page does not jump.
 */
function figurePlaceholder(doc: Document, memory: FigureMemory): HTMLElement {
  const workspace = h(doc, 'div', undefined, 'workspace');
  const column = h(doc, 'div', undefined, 'viewer-column');
  column.append(h(doc, 'div', undefined, 'viewer'));
  if (memory.sliders) column.append(memory.sliders.element);
  workspace.append(h(doc, 'div', undefined, 'editor-pane'), column);
  return workspace;
}

/** What the guide reads of a figure's plot. */
export interface FigurePlot {
  whenIdle(): Promise<void>;
  currentTime: number;
}

/**
 * Runs `plot`'s clock on from where the figure's last plot left it, so an
 * animation scrolled away and back goes on; the function returned keeps
 * the time again.
 */
export function keepTime(plot: FigurePlot, memory: Pick<FigureMemory, 'time'>): () => void {
  if (memory.time !== null) plot.currentTime = memory.time;
  return () => {
    memory.time = plot.currentTime;
  };
}

/**
 * The site's editor and plot for `figure` in `host` (`renderExample`,
 * embedded), starting from the reader's edits and the time in `memory`;
 * the teardown keeps them there and leaves the placeholder at the
 * figure's height.
 */
function mountLiveFigure(
  host: HTMLElement,
  figure: GuideFigure,
  memory: FigureMemory,
  onPlot?: (plot: FigurePlot) => () => void
): () => void {
  const doc = host.ownerDocument;
  host.style.minHeight = '';
  // `renderExample` reports its starting state through `onEdit` while it
  // is set up: that is not an edit.
  let armed = false;
  let read: (() => EditState) | null = null;
  const sliders = memory.sliders;
  const teardown = renderExample(host, figure, {
    embedded: true,
    home: 'guide',
    start: figureStart(figure, memory),
    onEdit: next => {
      if (armed) read = next;
    },
    ...(sliders ? { belowPlot: sliders.element } : {}),
    onPlot: plot => {
      const off = [onPlot?.(plot), sliders?.connect(plot), keepTime(plot, memory)];
      return () => {
        for (const f of off) f?.();
      };
    },
  });
  armed = true;
  return () => {
    // Read before the teardown: the cell editor's state reads the plot.
    if (read) memory.edit = read();
    const height = host.offsetHeight;
    teardown();
    host.replaceChildren(figurePlaceholder(doc, memory));
    if (height > 0) host.style.minHeight = `${height}px`;
  };
}
