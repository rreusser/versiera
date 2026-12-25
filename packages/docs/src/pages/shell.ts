/**
 * The documentation's shell (ticket 2112): the one layout the guide and
 * the references render inside.
 *
 * - Left, the sidebar: the site map, the groups of `/guide` (D23 G8)
 *   with their pages, and under the current page its sections. A group
 *   can be collapsed, and the site remembers which.
 * - Center, the page, as its render function draws it, with the
 *   previous and next page of its group at its foot.
 * - Right, "On this page": the page's `h2` headings, and the `h3`
 *   under the one in view, marked as the reader scrolls.
 *
 * Both side columns are sticky, so a reader halfway down a long page
 * reaches another section, the next page or another group without
 * scrolling. Narrower than 1100px, "On this page" moves under the
 * title; narrower than 860px, the sidebar is a drawer behind the
 * header's Menu button. The gallery, the example page and the editor
 * stay outside the shell; narrower than 860px they have the same Menu
 * button, its drawer the header's links and the same tree
 * (`mountSiteDrawer`, ticket 2239).
 *
 * The functions without a document (the groups, previous and next, the
 * header's marked link, heading ids, the outline) are pure, so the test
 * checks them without a browser.
 */
import type { GuideKind, GuidePage, GuideTopic } from '../examples/guide.js';
import { guideIndexGroups } from './guide.js';
import { guideHref, homeHref, sectionHref, type Route } from './routes.js';

/** One page in the sidebar. */
export interface ShellPage {
  href: string;
  /** Its name in the sidebar, a word or two; the pager shows it too. */
  title: string;
}

/** One group of the sidebar: a topic, under the reader's word for it. */
export interface ShellGroup {
  topic: GuideTopic;
  heading: string;
  /** The group's own index page, listed first and outside previous and next. */
  index?: ShellPage;
  pages: ShellPage[];
}

/** The sidebar's groups: `/guide`'s, in its order. */
export function shellGroups(pages: readonly GuidePage[]): ShellGroup[] {
  return guideIndexGroups(pages).map(group => ({
    topic: group.topic,
    heading: group.heading,
    pages: group.entries.map(({ href, label }) => ({ href, title: label })),
  }));
}

/** The group `href` is a page of, or `null`. */
export function groupOf(groups: readonly ShellGroup[], href: string): ShellGroup | null {
  return groups.find(g => g.index?.href === href || g.pages.some(p => p.href === href)) ?? null;
}

/**
 * The previous and next page of `href`, in the sidebar's order: from the
 * last page of one group to the first of the next (ticket 2740).
 */
export function pagerFor(
  groups: readonly ShellGroup[],
  href: string
): { previous: ShellPage | null; next: ShellPage | null } {
  const all = groups.flatMap(g => (g.index ? [g.index, ...g.pages] : g.pages));
  const i = all.findIndex(p => p.href === href);
  if (i < 0) return { previous: null, next: null };
  return { previous: all[i - 1] ?? null, next: all[i + 1] ?? null };
}

/**
 * Previous and next among a reference's section pages (ticket 2122):
 * the reference leads to its first section, the first section back to
 * the reference.
 */
export function subpagerFor(
  subpages: readonly ShellPage[],
  parent: ShellPage,
  href: string
): { previous: ShellPage | null; next: ShellPage | null } {
  if (href === parent.href) return { previous: null, next: subpages[0] ?? null };
  const i = subpages.findIndex(p => p.href === href);
  if (i < 0) return { previous: null, next: null };
  return { previous: subpages[i - 1] ?? parent, next: subpages[i + 1] ?? null };
}

/** The header's links (`data-nav` in index.html). */
export type HeaderNav = 'examples' | 'docs' | 'reference' | 'blog' | 'editor';

/**
 * The header link a route marks: Examples on the gallery and an
 * example, Docs on the guide, Reference on the references, Blog on the
 * blog, Editor on the editor. `kind` is a guide page's, once known; every kind is under Docs.
 */
export function headerNavFor(route: Route, _kind: GuideKind | null = null): HeaderNav | null {
  switch (route.page) {
    case 'gallery':
    case 'example':
      return 'examples';
    case 'guide':
      return 'docs';
    case 'reference':
    case 'language':
    case 'functions':
    case 'definition':
    case 'api':
    case 'display':
      return 'reference';
    case 'blog':
      return 'blog';
    case 'editor':
      return 'editor';
    default:
      return null;
  }
}

/**
 * A plain id for a heading with none: its words, lower case, joined by
 * hyphens, unique among `taken` (which it joins). Plain, so it would
 * serve as a `#<id>` fragment as well as a `?s=<id>` section.
 */
export function headingId(text: string, taken: Set<string>): string {
  const base =
    text
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'section';
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/** A section of a page: its heading's id and text, and the sections under it. */
export interface OutlineEntry {
  id: string;
  title: string;
  children: OutlineEntry[];
}

/** The `h2`s of a page, each with the `h3`s that follow it. */
export function outlineOf(
  headings: readonly { level: number; id: string; title: string }[]
): OutlineEntry[] {
  const outline: OutlineEntry[] = [];
  for (const h of headings) {
    const entry = { id: h.id, title: h.title, children: [] };
    if (h.level <= 2 || outline.length === 0) outline.push(entry);
    else outline[outline.length - 1].children.push(entry);
  }
  return outline;
}

// ---- the document ----

const CLOSED_KEY = 'versiera-docs-sidebar-closed';

function readClosed(win: Window | null): Set<string> {
  try {
    const raw: unknown = JSON.parse(win?.localStorage.getItem(CLOSED_KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeClosed(win: Window | null, closed: Set<string>): void {
  try {
    win?.localStorage.setItem(CLOSED_KEY, JSON.stringify([...closed]));
  } catch {
    // Storage may be off; the sidebar still works, it only forgets.
  }
}

export interface ShellOptions {
  /** The page's own URL, as the sidebar links it. */
  current: string;
  groups: readonly ShellGroup[];
  /**
   * The page's sections, when the page supplies its tree (the
   * references' section pages, tickets 2122–2124). By default, the
   * rendered page's `h2` and `h3` headings.
   */
  outline?: OutlineEntry[];
  // ---- a reference split into pages (ticket 2122) ----
  /**
   * The sidebar entry this page sits under when it is not one itself:
   * a section page of a reference, under the reference.
   */
  parent?: string;
  /**
   * The pages listed under `parent ?? current` in the sidebar, in order:
   * the reference's section pages. Previous and next run through them,
   * from the reference itself.
   */
  subpages?: ShellPage[];
}

export interface Shell {
  /** Scrolls to the section with element id `id` (the top for `null`); false if none. */
  scrollTo(id: string | null): boolean;
  destroy(): void;
}

/** Element builders for `doc`. */
function builders(doc: Document): {
  make: <K extends keyof HTMLElementTagNameMap>(
    name: K,
    cls?: string,
    text?: string
  ) => HTMLElementTagNameMap[K];
  link: (href: string, text: string, cls?: string) => HTMLAnchorElement;
} {
  const make = <K extends keyof HTMLElementTagNameMap>(
    name: K,
    cls?: string,
    text?: string
  ): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(name);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const link = (href: string, text: string, cls?: string): HTMLAnchorElement => {
    const a = make('a', cls, text);
    a.href = href;
    return a;
  };
  return { make, link };
}

/**
 * The top of a sidebar: the header's links (narrower than the header
 * fits them, the header hides them and the drawer repeats them, ticket
 * 2239), then the documentation's index. Returns the index's link.
 */
function sidebarHead(doc: Document, sidebar: HTMLElement, current: string): HTMLAnchorElement {
  const { make, link } = builders(doc);
  const site = make('ul', 'doc-sidebar-site');
  for (const a of doc.querySelectorAll<HTMLAnchorElement>('.site-nav a')) {
    const item = make('li');
    const copy = link(a.getAttribute('href') ?? homeHref(), a.textContent ?? '');
    const marked = a.getAttribute('aria-current');
    if (marked) copy.setAttribute('aria-current', marked);
    item.append(copy);
    site.append(item);
  }
  if (site.childElementCount > 0) sidebar.append(site);
  const home = link(guideHref(), 'Documentation', 'doc-sidebar-home');
  if (current === guideHref()) home.setAttribute('aria-current', 'page');
  sidebar.append(home);
  return home;
}

/**
 * One group of the sidebar: its heading, which collapses it (the site
 * remembers which in `closed`), and its pages. `eachPage` adds to a
 * page's item what the page shown needs (its mark, its sections).
 */
function sidebarGroup(
  doc: Document,
  group: ShellGroup,
  closed: Set<string>,
  open: boolean,
  eachPage: (page: ShellPage, item: HTMLLIElement, a: HTMLAnchorElement) => void = () => {}
): HTMLDivElement {
  const { make, link } = builders(doc);
  const box = make('div', 'doc-group');
  box.dataset.kind = group.topic;
  const listId = `doc-group-${group.topic}`;
  const toggle = make('button', 'doc-group-toggle', group.heading);
  toggle.type = 'button';
  toggle.setAttribute('aria-controls', listId);
  const list = make('ul');
  list.id = listId;
  const setOpen = (on: boolean): void => {
    toggle.setAttribute('aria-expanded', String(on));
    list.hidden = !on;
  };
  setOpen(open);
  toggle.addEventListener('click', () => {
    const on = toggle.getAttribute('aria-expanded') !== 'true';
    setOpen(on);
    if (on) closed.delete(group.topic);
    else closed.add(group.topic);
    writeClosed(doc.defaultView, closed);
  });
  for (const page of group.index ? [group.index, ...group.pages] : group.pages) {
    const item = make('li');
    const a = link(page.href, page.title);
    item.append(a);
    eachPage(page, item, a);
    list.append(item);
  }
  box.append(toggle, list);
  return box;
}

interface Drawer {
  close(): void;
  destroy(): void;
}

/**
 * The header's Menu button opens `sidebar` as a drawer (where the CSS
 * makes it one); a link in it, the backdrop and Escape close it.
 * `focusOnOpen` is the link that takes the focus, else the first.
 */
function mountDrawer(
  sidebar: HTMLElement,
  backdrop: HTMLElement,
  focusOnOpen: () => HTMLElement | null,
  onOpen: () => void = () => {}
): Drawer {
  const doc = sidebar.ownerDocument;
  const menu = doc.getElementById('menu-toggle');
  const button = menu instanceof HTMLButtonElement ? menu : null;
  const setDrawer = (open: boolean, focus = false): void => {
    doc.body.classList.toggle('doc-drawer-open', open);
    button?.setAttribute('aria-expanded', String(open));
    if (open) onOpen();
    if (open && focus)
      (focusOnOpen() ?? sidebar.querySelector('a'))?.focus({ preventScroll: true });
    if (!open && focus) button?.focus();
  };
  const onMenu = (): void => setDrawer(!doc.body.classList.contains('doc-drawer-open'), true);
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape' && doc.body.classList.contains('doc-drawer-open'))
      setDrawer(false, true);
  };
  if (button) {
    button.hidden = false;
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', onMenu);
  }
  doc.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', () => setDrawer(false));
  sidebar.addEventListener('click', e => {
    if ((e.target as Element).closest('a')) setDrawer(false);
  });
  return {
    close: () => setDrawer(false),
    destroy() {
      doc.removeEventListener('keydown', onKey);
      if (button) {
        button.removeEventListener('click', onMenu);
        button.hidden = true;
      }
      doc.body.classList.remove('doc-drawer-open');
    },
  };
}

/**
 * The drawer on a page outside the shell (the gallery, an example, the
 * editor; ticket 2239): narrower than the header fits its links, the
 * Menu button opens the header's links and then the documentation's
 * tree, the same as on a page of the shell. The tree's groups come from
 * `groups`, called the first time the drawer opens, so a page that never
 * opens it never loads the guide's chunk. Appended to `host`.
 */
export function mountSiteDrawer(
  host: HTMLElement,
  groups: () => Promise<readonly ShellGroup[]>
): { destroy(): void } {
  const doc = host.ownerDocument;
  const { make } = builders(doc);
  const sidebar = make('nav', 'doc-sidebar site-drawer');
  sidebar.id = 'doc-sidebar';
  sidebar.setAttribute('aria-label', 'Documentation');
  const backdrop = make('div', 'doc-backdrop site-drawer-backdrop');
  sidebar.dataset.tree = 'pending';
  sidebarHead(doc, sidebar, '');
  let destroyed = false;
  const fill = (): void => {
    if (sidebar.dataset.tree !== 'pending') return;
    sidebar.dataset.tree = 'loading';
    void groups().then(
      list => {
        if (destroyed) return;
        const closed = readClosed(doc.defaultView);
        for (const group of list) {
          sidebar.append(sidebarGroup(doc, group, closed, !closed.has(group.topic)));
        }
        sidebar.dataset.tree = 'shown';
      },
      (e: unknown) => {
        console.error(e);
        sidebar.dataset.tree = 'pending';
      }
    );
  };
  host.append(sidebar, backdrop);
  const drawer = mountDrawer(sidebar, backdrop, () => null, fill);
  return {
    destroy() {
      destroyed = true;
      drawer.destroy();
      sidebar.remove();
      backdrop.remove();
    },
  };
}

/**
 * Renders a page into the shell on `el`: `render` draws the page into
 * the shell's center and may return its teardown.
 */
export function mountShell(
  el: HTMLElement,
  options: ShellOptions,
  render: (content: HTMLElement) => (() => void) | void
): Shell {
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  const { make, link } = builders(doc);

  const layout = make('div', 'doc-shell');
  const sidebar = make('nav', 'doc-sidebar');
  sidebar.id = 'doc-sidebar';
  sidebar.setAttribute('aria-label', 'Documentation');
  const center = make('div', 'doc-main');
  const content = make('article', 'doc-content');
  const toc = make('nav', 'doc-toc');
  toc.setAttribute('aria-label', 'On this page');
  const backdrop = make('div', 'doc-backdrop');
  center.append(content);
  layout.append(sidebar, center, toc, backdrop);
  el.replaceChildren(layout);
  doc.body.classList.add('has-doc-shell');

  const teardownPage = render(content);
  // The sidebar replaces a page's back link (ticket 2112).
  for (const back of content.querySelectorAll(':scope > .back-link')) back.remove();

  // ---- headings: ids, link icons, the outline ----
  const taken = new Set([...doc.querySelectorAll('[id]')].map(n => n.id));
  const headings = [...content.querySelectorAll<HTMLHeadingElement>('h2, h3')];
  const found = headings.map(heading => {
    const title = (heading.textContent ?? '').trim();
    if (!heading.id) heading.id = headingId(title, taken);
    const anchor = link(sectionHref(options.current, heading.id), '', 'heading-anchor');
    anchor.setAttribute('aria-label', `Link to “${title}”`);
    heading.append(anchor);
    return { level: heading.tagName === 'H2' ? 2 : 3, id: heading.id, title };
  });
  const outline = options.outline ?? outlineOf(found);

  const sectionList = (entries: readonly OutlineEntry[], deep: boolean): HTMLUListElement => {
    const list = make('ul');
    for (const entry of entries) {
      const item = make('li');
      const a = link(sectionHref(options.current, entry.id), entry.title);
      a.dataset.section = entry.id;
      item.append(a);
      if (deep && entry.children.length > 0) item.append(sectionList(entry.children, false));
      list.append(item);
    }
    return list;
  };

  // ---- the sidebar ----
  const closed = readClosed(win);
  const home = sidebarHead(doc, sidebar, options.current);
  // A section page of a reference sits under the reference (ticket 2122).
  const anchor = options.parent ?? options.current;
  let anchorPage: ShellPage | null = null;
  const currentGroup = groupOf(options.groups, anchor);
  let currentLink: HTMLAnchorElement | null = home.hasAttribute('aria-current') ? home : null;
  for (const group of options.groups) {
    const open = group === currentGroup || !closed.has(group.topic);
    const box = sidebarGroup(doc, group, closed, open, (page, item, a) => {
      if (page.href === anchor && options.subpages) {
        // A reference's section pages are listed on the reference and
        // under "On this page", and reached by previous and next; the
        // sidebar marks the reference they belong to (ticket 2740).
        anchorPage = page;
        a.setAttribute('aria-current', page.href === options.current ? 'page' : 'true');
        currentLink = a;
      } else if (page.href === options.current) {
        // The page's sections are under "On this page", not here too.
        a.setAttribute('aria-current', 'page');
        currentLink = a;
      }
    });
    sidebar.append(box);
  }

  // ---- "On this page": the right column, and a line under the title ----
  if (outline.length > 0) {
    toc.append(make('p', 'doc-toc-title', 'On this page'), sectionList(outline, true));
    const inline = make('details', 'doc-toc-inline');
    inline.append(make('summary', undefined, 'On this page'), sectionList(outline, false));
    const title = content.querySelector('h1');
    if (title) title.after(inline);
    else content.prepend(inline);
  } else {
    toc.hidden = true;
  }

  // ---- previous and next ----
  const { previous, next } =
    options.subpages && anchorPage
      ? subpagerFor(options.subpages, anchorPage, options.current)
      : pagerFor(options.groups, options.current);
  if (previous || next) {
    const pager = make('nav', 'doc-pager');
    pager.setAttribute('aria-label', 'Previous and next page');
    for (const [page, rel, label] of [
      [previous, 'prev', 'Previous'],
      [next, 'next', 'Next'],
    ] as const) {
      if (!page) {
        pager.append(make('span'));
        continue;
      }
      const a = link(page.href, '', `doc-pager-${rel}`);
      a.rel = rel;
      a.append(make('span', 'doc-pager-label', label), make('span', 'doc-pager-title', page.title));
      pager.append(a);
    }
    center.append(pager);
  }

  // ---- the section in view ----
  const sectionLinks = [...layout.querySelectorAll<HTMLAnchorElement>('a[data-section]')];
  const parentOf = new Map<string, string>();
  for (const entry of outline) for (const c of entry.children) parentOf.set(c.id, entry.id);
  let shown = '';
  const spy = (): void => {
    const header = doc.querySelector('.site-header');
    const line = (header?.getBoundingClientRect().bottom ?? 0) + 24;
    let active: string | null = null;
    for (const heading of headings) {
      if (heading.getBoundingClientRect().top <= line) active = heading.id;
      else break;
    }
    const root = doc.documentElement;
    if (win && headings.length > 0 && win.innerHeight + win.scrollY >= root.scrollHeight - 2) {
      active = headings[headings.length - 1].id;
    }
    const top = active === null ? null : (parentOf.get(active) ?? active);
    const key = `${active}|${top}`;
    if (key === shown) return;
    shown = key;
    for (const a of sectionLinks) {
      const id = a.dataset.section;
      const on = id === active || id === top;
      a.classList.toggle('is-active', on);
      if (id === active) a.setAttribute('aria-current', 'location');
      else a.removeAttribute('aria-current');
      a.parentElement?.classList.toggle('is-open', id === top);
    }
  };
  let frame = 0;
  const onScroll = (): void => {
    if (frame !== 0 || !win) return;
    frame = win.requestAnimationFrame(() => {
      frame = 0;
      spy();
    });
  };
  win?.addEventListener('scroll', onScroll, { passive: true });
  win?.addEventListener('resize', onScroll);
  spy();

  // ---- the drawer, on narrow screens ----
  const drawer = mountDrawer(sidebar, backdrop, () => currentLink);

  // The current page in view in the sidebar, high enough that its
  // sections show under it.
  if (currentLink) {
    const target = currentLink;
    win?.requestAnimationFrame(() => {
      const box = sidebar.getBoundingClientRect();
      const at = target.getBoundingClientRect();
      if (at.top < box.top || at.top > box.top + box.height * 0.4) {
        sidebar.scrollTop += at.top - box.top - box.height * 0.15;
      }
    });
  }

  return {
    scrollTo(id) {
      drawer.close();
      if (id === null) {
        win?.scrollTo(0, 0);
        return true;
      }
      const target = doc.getElementById(id);
      if (!target || !layout.contains(target)) return false;
      target.scrollIntoView();
      return true;
    },
    destroy() {
      teardownPage?.();
      win?.removeEventListener('scroll', onScroll);
      win?.removeEventListener('resize', onScroll);
      if (frame !== 0) win?.cancelAnimationFrame(frame);
      drawer.destroy();
      doc.body.classList.remove('has-doc-shell');
    },
  };
}
