/**
 * Docs site entry (ticket 0024): routes between the gallery and
 * example pages.
 */
import { examples, findCorpusEntry, loadBlog, loadErrors, loadGuide } from './pages/corpus.js';
import { thumbnails } from './pages/thumbnail-urls.js';
import { renderGallery, seenIn } from './pages/gallery.js';
import { functionReference } from './pages/completion.js';
import { renderExample, type FunctionUse } from './pages/example.js';
import { renderFunctionReference, callableNames, functionsCalled } from './pages/functions.js';
import {
  languagePages,
  languageRedirect,
  languageSection,
  renderLanguageOverview,
  renderLanguageSection,
} from './pages/language.js';
import { renderDefinitionReference } from './pages/definition.js';
import { renderApiReference } from './pages/api.js';
import { apiReference, definitionReference, languageReference } from './pages/reference-pages.js';
import { renderDisplayReference } from './pages/display.js';
import { renderEditor } from './pages/editor.js';
import { renderLinkedPlot } from './pages/linked-plot.js';
import { plotPayload } from './pages/plot-link.js';
import { NAME, TAGLINE, renderLanding } from './pages/landing.js';
import { loadSharedPlot } from './pages/shared.js';
import { renderDoc } from './pages/doc.js';
import { renderSaved } from './pages/saved.js';
import { renderBlogIndex, renderBlogPost } from './pages/blog.js';
import { renderPrivacy } from './pages/privacy.js';
import { SHARING } from './pages/saved-plots.js';
import { saveAsDocument, shareDefinition } from './pages/share.js';
import { renderGuideIndex, renderGuidePage, renderReferenceIndex } from './pages/guide.js';
import {
  headerNavFor,
  mountShell,
  mountSiteDrawer,
  shellGroups,
  type Shell,
  type ShellOptions,
} from './pages/shell.js';
import type { GuideKind, GuidePage } from './examples/guide.js';
import {
  parseRoute,
  parseSection,
  pageKey,
  apiHref,
  blogHref,
  definitionHref,
  displayHref,
  editorHref,
  functionsHref,
  galleryHref,
  guideHref,
  languageHref,
  languageSectionHref,
  movedHref,
  referenceHref,
  href,
  routeOf,
  type Route,
} from './pages/routes.js';
import { initSiteTheme, mountThemeToggle } from './site-theme.js';
import { hasLeaveGuard, mayLeave } from './pages/leave-guard.js';
import { initTextSize, mountTextSizeControl } from './text-size.js';

const app = document.getElementById('app')!;
let teardown: (() => void) | null = null;

/**
 * The page the build wrote into `#app` (ticket 2743, `src/prerender.ts`),
 * by its `pageKey`: the first route keeps it on screen until the script
 * draws the same page over it, so the reader never sees a blank page.
 */
let prerendered: string | null = app.dataset.prerendered ?? null;
delete app.dataset.prerendered;

/** Empties `#app` for a page that draws later, unless it shows that page as the build wrote it. */
function clearApp(): void {
  if (prerendered === null) app.replaceChildren();
}

initSiteTheme();
const toggle = document.getElementById('theme-toggle');
if (toggle instanceof HTMLButtonElement) mountThemeToggle(toggle);
initTextSize();
const smaller = document.getElementById('text-smaller');
const larger = document.getElementById('text-larger');
if (smaller instanceof HTMLButtonElement && larger instanceof HTMLButtonElement) {
  mountTextSizeControl(smaller, larger);
}

/** Mark the header link for the page shown (ticket 2112: by what the reader wants). */
function markNav(route: Route, kind: GuideKind | null = null): void {
  const current = headerNavFor(route, kind);
  for (const a of document.querySelectorAll<HTMLAnchorElement>('.site-nav a')) {
    if (a.dataset.nav === current) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

/** The documentation's shell while a page in it is shown (ticket 2112). */
let shell: Shell | null = null;
/** The page shown (`pageKey`), so a move to one of its sections only scrolls. */
let shownKey: string | null = null;
/** Where the page opens: the scroll the reader left it at (Back), else its section, else the top. */
let place: () => void = () => {};

/**
 * Renders a page in the shell once the guide's chunk, which holds the
 * sidebar's pages, has loaded. `current` is the page's URL.
 */
function routeShell(
  current: string,
  render: (content: HTMLElement, pages: GuidePage[]) => (() => void) | void,
  extra: Pick<ShellOptions, 'parent' | 'subpages'> = {}
): void {
  const mine = routed;
  clearApp();
  void loadGuide().then(pages => {
    if (mine !== routed) return;
    showShell(current, pages, content => render(content, pages), extra);
  }, console.error);
}

function showShell(
  current: string,
  pages: readonly GuidePage[],
  render: (content: HTMLElement) => (() => void) | void,
  extra: Pick<ShellOptions, 'parent' | 'subpages'> = {}
): void {
  hideSiteDrawer();
  const mounted = mountShell(app, { current, groups: shellGroups(pages), ...extra }, render);
  shell = mounted;
  teardown = () => {
    mounted.destroy();
    shell = null;
  };
  place();
}

/**
 * The Menu drawer on a page outside the shell (ticket 2239): the header's
 * links and the documentation's tree, wherever the reader lands. Built
 * for each route, so its links mark the page shown; the shell replaces
 * it with its own.
 */
let siteDrawer: { destroy(): void } | null = null;
function hideSiteDrawer(): void {
  siteDrawer?.destroy();
  siteDrawer = null;
}
function showSiteDrawer(): void {
  hideSiteDrawer();
  siteDrawer = mountSiteDrawer(document.body, () => loadGuide().then(shellGroups));
}

// The router restores the scroll on Back (ticket 2112): each history
// entry keeps the reader's position in its state.
history.scrollRestoration = 'manual';
let saveTimer = 0;
window.addEventListener(
  'scroll',
  () => {
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(() => {
      const state: unknown = history.state;
      const base = typeof state === 'object' && state !== null ? state : {};
      history.replaceState({ ...base, docsScroll: window.scrollY }, '');
    }, 150);
  },
  { passive: true }
);

/** Counts routes, so a chunk (fixtures, the guide) that loads after the reader moved on is dropped. */
let routed = 0;

/**
 * `/examples/<slug>`: a gallery example at once, else a guide figure or
 * a fixture once their chunks have loaded (D23 A2 G2, tickets 0832,
 * 0833).
 */
function routeExample(slug: string): void {
  const example = examples.find(e => e.slug === slug);
  if (example) {
    document.title = `${example.meta.title} · Versiera`;
    // Its `see`, with the pages' titles once the guide's chunk has loaded (ticket 2125).
    const see = example.meta.see ?? [];
    const pages =
      see.length === 0
        ? undefined
        : loadGuide().then(all =>
            see.flatMap(s => {
              const page = all.find(p => p.slug === s);
              return page ? [{ slug: s, title: page.meta.title, kind: page.meta.kind }] : [];
            })
          );
    teardown = renderExample(app, example, { uses: { functions: called(example), pages } });
    return;
  }
  const mine = routed;
  app.replaceChildren();
  void findCorpusEntry(slug).then(
    entry => {
      if (mine !== routed) return;
      if (entry) {
        document.title = `${entry.example.meta.title} · Versiera`;
        const page = entry.page && { slug: entry.page.slug, title: entry.page.meta.title };
        // A guide figure links its page already; it lists its functions too (ticket 2125).
        const uses = entry.home === 'guide' ? { functions: called(entry.example) } : undefined;
        teardown = renderExample(app, entry.example, { home: entry.home, page, uses });
      } else {
        notFound(slug);
      }
    },
    (e: unknown) => {
      console.error(e);
      if (mine === routed) notFound(slug);
    }
  );
}

/** `/guide` and `/guide/<page>`, once the guide's chunk has loaded (ticket 0833), in the shell. */
function routeGuide(r: Route & { page: 'guide' }): void {
  const { slug } = r;
  const mine = routed;
  clearApp();
  void loadGuide().then(pages => {
    if (mine !== routed) return;
    if (slug === null) {
      document.title = 'Documentation · Versiera';
      showShell(guideHref(), pages, content => renderGuideIndex(content, pages));
      return;
    }
    const page = pages.find(p => p.slug === slug);
    if (!page) {
      notFound(slug, 'guide page', guideHref(), 'The guide');
      return;
    }
    document.title = `${page.meta.title} · Versiera`;
    markNav(r, page.meta.kind);
    showShell(guideHref(page.slug), pages, content =>
      renderGuidePage(content, page, {
        seenIn: { examples: seenIn(page.slug, examples), thumbnails },
      })
    );
  }, console.error);
}

/** `/blog` and `/blog/<date>-<slug>`, once the posts' chunk has loaded (ticket 2804). */
function routeBlog(slug: string | null): void {
  const mine = routed;
  clearApp();
  void loadBlog().then(posts => {
    if (mine !== routed) return;
    const post = posts.find(p => p.slug === slug);
    if (slug !== null && !post) {
      notFound(slug, 'post', blogHref(), 'All posts');
      return;
    }
    document.title = `${post ? post.title : 'Blog'} · Versiera`;
    if (post) teardown = renderBlogPost(app, post);
    else renderBlogIndex(app, posts);
    place();
  }, console.error);
}

function notFound(
  slug: string,
  what = 'example',
  back = galleryHref(),
  backText = 'All examples'
): void {
  document.title = 'Not found · Versiera';
  const missing = Object.assign(document.createElement('p'), {
    textContent: `No ${what} named “${slug}”. `,
  });
  missing.append(
    Object.assign(document.createElement('a'), {
      href: back,
      textContent: backText,
    })
  );
  app.replaceChildren(missing);
}

function route(): void {
  routeTo();
  prerendered = null;
  here = { href: location.href, state: history.state as unknown };
}

function routeTo(): void {
  window.clearTimeout(saveTimer);
  // A section that moved to another page or id (ticket 2123): its old link lands there.
  // The one-page language reference's sections are pages now (ticket 2122).
  // An old hash address (ticket 2513) becomes its path, in place.
  if (location.hash.startsWith('#/')) {
    history.replaceState(history.state, '', href(currentRoute()));
  }
  const old = currentRoute();
  const movedRoute = movedHref(old);
  const moved = movedRoute !== null ? href(movedRoute) : languageRedirect(languageReference, old);
  if (moved !== null) {
    history.replaceState(history.state, '', moved);
  }
  const at = currentRoute();
  const state: unknown = history.state;
  const saved =
    typeof state === 'object' && state !== null && 'docsScroll' in state
      ? Number(state.docsScroll)
      : null;
  const section = parseSection(at);
  // The page the build wrote stays where the reader has scrolled it while the script loaded.
  const asWritten = prerendered !== null && prerendered === pageKey(at) && section === null;
  place = () => {
    if (saved !== null && Number.isFinite(saved)) window.scrollTo(0, saved);
    else if (!shell?.scrollTo(section) && !asWritten) window.scrollTo(0, 0);
  };
  // Another section of the page shown: scroll, do not render again.
  const key = pageKey(at);
  if (shell && key === shownKey) {
    place();
    return;
  }
  shownKey = key;
  if (prerendered !== null && prerendered !== key) {
    // The address moved on from the page the build wrote: it goes.
    prerendered = null;
    app.replaceChildren();
    document.body.classList.remove('has-doc-shell', 'is-landing');
  }
  routed++;
  teardown?.();
  teardown = null;
  const r = parseRoute(at);
  markNav(r);
  // The pages that fill the window with the editor and the plot have no
  // footer: the license and privacy line is on every other page.
  const footer = document.querySelector<HTMLElement>('.site-footer');
  if (footer) footer.hidden = ['example', 'shared', 'doc', 'editor'].includes(r.page);
  showSiteDrawer();
  place();
  if (r.page === 'example') {
    routeExample(r.slug);
    return;
  }
  if (r.page === 'guide') {
    routeGuide(r);
    return;
  }
  if (r.page === 'blog') {
    document.title = 'Blog · Versiera';
    routeBlog(r.slug);
    return;
  }
  if (r.page === 'reference') {
    document.title = 'Reference · Versiera';
    routeShell(referenceHref(), renderReferenceIndex);
    return;
  }
  if (r.page === 'functions') {
    document.title = 'Functions · Versiera';
    // "Used in" lists gallery examples and guide figures, never
    // fixtures (D23 A2 G6); the guide's chunk loads first.
    routeShell(functionsHref(), (content, guide) =>
      renderFunctionReference(content, functionReference(), examples, guide)
    );
    return;
  }
  if (r.page === 'language') {
    const subpages = languagePages(languageReference);
    if (r.section === undefined) {
      document.title = 'Language · Versiera';
      routeShell(languageHref(), content => renderLanguageOverview(content, languageReference), {
        subpages,
      });
      return;
    }
    const section = languageSection(languageReference, r.section);
    if (!section) {
      notFound(r.section, 'section of the language', languageHref(), 'The expression language');
      return;
    }
    document.title = `${section.title} · Language · Versiera`;
    routeShell(
      languageSectionHref(section.id),
      content => renderLanguageSection(content, section),
      { parent: languageHref(), subpages }
    );
    return;
  }
  if (r.page === 'definition') {
    document.title = 'The definition format · Versiera';
    routeShell(definitionHref(), content =>
      renderDefinitionReference(content, definitionReference)
    );
    return;
  }
  if (r.page === 'api') {
    document.title = 'The Plot API · Versiera';
    routeShell(apiHref(), content => renderApiReference(content, apiReference));
    return;
  }
  if (r.page === 'display') {
    document.title = 'Display properties · Versiera';
    routeShell(displayHref(r.drawing), content => renderDisplayReference(content, r.drawing));
    return;
  }
  if (r.page === 'shared') {
    const mine = routed;
    app.replaceChildren();
    document.title = 'Shared plot · Versiera';
    void loadSharedPlot(r.id).then(
      example => {
        if (mine !== routed) return;
        if (!example) {
          notFound(r.id, 'shared plot', editorHref(), 'The editor');
          return;
        }
        document.title = `${example.meta.title} · Versiera`;
        teardown = renderExample(app, example, {
          home: 'shared',
          uses: { functions: called(example) },
          ...(SHARING
            ? {
                onShare: (d: unknown) => void shareDefinition(document, d),
                onSave: (d: unknown) => void saveAsDocument(document, d),
              }
            : {}),
        });
      },
      (e: unknown) => {
        console.error(e);
        if (mine === routed) notFound(r.id, 'shared plot', editorHref(), 'The editor');
      }
    );
    return;
  }
  if (r.page === 'doc') {
    document.title = 'Saved plot · Versiera';
    teardown = renderDoc(app, r.id);
    return;
  }
  if (r.page === 'privacy') {
    document.title = 'Privacy · Versiera';
    renderPrivacy(app);
    return;
  }
  if (r.page === 'saved') {
    document.title = 'Saved plots · Versiera';
    teardown = renderSaved(app);
    return;
  }
  if (r.page === 'editor') {
    document.title = 'Editor · Versiera';
    const linked = plotPayload(location.hash);
    teardown = linked === null ? renderEditor(app) : renderLinkedPlot(app, linked);
    return;
  }
  // The front page is the landing page (ticket 2625); the editor is `/editor`.
  if (r.page === 'home') {
    document.title = `${NAME}: ${TAGLINE}`;
    teardown = renderLanding(app, examples);
    return;
  }
  document.title = 'Examples · Versiera';
  renderGallery(app, examples, r.page === 'gallery' ? r.tag : null, loadErrors, thumbnails);
}

/**
 * The functions an example calls that `/functions` has an entry for
 * (ticket 2125), each with its call and summary for its chip (ticket 2524).
 */
function called(example: { definition: unknown }): FunctionUse[] {
  const reference = functionReference();
  callableCache ??= callableNames(reference);
  return functionsCalled(example.definition, callableCache).map(name => {
    const row = reference.index.find(r => r.kind === 'function' && r.name === name);
    return row ? { name, signature: `${name}${row.args}`, summary: row.summary } : { name };
  });
}
let callableCache: Set<string> | null = null;

for (const e of loadErrors) console.error(e);
/** The address and state of the page shown, to put back when the reader stays (ticket 2524 §4). */
let here = { href: location.href, state: history.state as unknown };
// Back or forward from an edited example asks first; staying puts its address back.
window.addEventListener('popstate', () => {
  if (!hasLeaveGuard() || pageKey(currentRoute()) === shownKey) {
    route();
    return;
  }
  const target = { href: location.href, state: history.state as unknown };
  history.pushState(here.state, '', here.href);
  void mayLeave().then(leave => {
    if (!leave) return;
    history.replaceState(target.state, '', target.href);
    route();
  });
});
// An old hash address set on an open page (`#/examples/x`, ticket 2513) lands too.
window.addEventListener('hashchange', () => {
  if (location.hash.startsWith('#/')) route();
});
// A link to one of the site's own pages is followed in place (ticket 2513).
document.addEventListener('click', e => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)
    return;
  const a = (e.target as Element | null)?.closest?.('a');
  if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
  const url = new URL(a.href, location.href);
  if (url.origin !== location.origin || routeOf(url.pathname, url.search) === null) return;
  if (url.pathname === location.pathname && url.search === location.search && url.hash !== '')
    return;
  e.preventDefault();
  const go = () => {
    if (url.href !== location.href) history.pushState(null, '', url.href);
    route();
  };
  // An edited example asks first (ticket 2524 §4); Open in editor never does.
  if (a.dataset.leave === 'free') go();
  else
    void mayLeave().then(leave => {
      if (leave) go();
    });
});
route();

/** The route the address bar names (ticket 2513), `/` when it is not under the base path. */
function currentRoute(): string {
  return routeOf(location.pathname, location.search, location.hash) ?? '/';
}
