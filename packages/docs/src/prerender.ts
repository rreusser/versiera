/**
 * The site's pages as static HTML (ticket 2743). The build loads this
 * module through Vite's SSR loader (`vite.config.ts`, `routePages`) and
 * draws each page with the site's own renderers into a server-side DOM
 * holding the built `index.html`, so the page a reader lands on has its
 * words, its sidebar and its title before the script runs. What is live
 * (the hero's plots, a guide figure's editor and plot) is left out: the
 * figure keeps its empty boxes, the size it will have. The script then
 * draws the same page over it (`main.ts`, `data-prerendered`).
 *
 * The gallery's thumbnails are the build's files, which the build names
 * to `prerender` (under the SSR loader a thumbnail's URL would be its
 * source file's). Other pages leave them out: their frames keep their
 * size.
 */
import { Window } from 'happy-dom';
import { examples } from './pages/corpus.js';
import { blogPosts } from './pages/blog-posts.js';
import { renderBlogIndex, renderBlogPost } from './pages/blog.js';
import { guidePages } from './pages/guide-pages.js';
import { renderGallery, seenIn } from './pages/gallery.js';
import { renderExampleStatic } from './pages/example-static.js';
import { renderPrivacy } from './pages/privacy.js';
import { indexThumbnails, type ThumbnailUrls } from './examples/thumbnails.js';
import { renderGuideIndex, renderGuidePage, renderReferenceIndex } from './pages/guide.js';
import { NAME, TAGLINE, renderLanding } from './pages/landing.js';
import { headerNavFor, mountShell, shellGroups } from './pages/shell.js';
import {
  apiHref,
  definitionHref,
  displayHref,
  functionsHref,
  guideHref,
  languageHref,
  languageSectionHref,
  pageKey,
  parseRoute,
  referenceHref,
  type Route,
} from './pages/routes.js';
import { renderApiReference } from './pages/api.js';
import { renderDefinitionReference } from './pages/definition.js';
import { renderDisplayReference } from './pages/display.js';
import { renderFunctionReference } from './pages/functions.js';
import { functionReference } from './pages/completion.js';
import {
  languagePages,
  languageSection,
  renderLanguageOverview,
  renderLanguageSection,
} from './pages/language.js';
import { apiReference, definitionReference, languageReference } from './pages/reference-pages.js';

/** The routes this module draws: the front page, the gallery and its examples, the guide, the blog, the references. */
export function prerenderRoutes(): string[] {
  return [
    '/',
    // The gallery, each example's notes and cells, and the privacy page (ticket 2771).
    '/examples',
    ...examples.map(e => `/examples/${e.slug}`),
    '/privacy',
    '/guide',
    ...guidePages.map(p => `/guide/${p.slug}`),
    '/blog',
    ...blogPosts.map(p => `/blog/${p.slug}`),
    '/reference',
    // The references (tickets 2747, 2789).
    '/definition',
    '/api',
    '/functions',
    '/display',
    '/language',
    ...languageReference.sections.map(s => `/language/${s.id}`),
  ];
}

/**
 * Constructors the renderers name as globals (`x instanceof
 * HTMLButtonElement`). `document` and `window` stay unset: a renderer
 * reaches them through its element, and `typeset` leaves math as its
 * TeX source without a `document`, as the page shows it until KaTeX has
 * loaded.
 */
const GLOBALS = [
  'Node',
  'Element',
  'HTMLElement',
  'HTMLAnchorElement',
  'HTMLButtonElement',
  'HTMLInputElement',
  'HTMLDivElement',
  'HTMLHeadingElement',
  'HTMLLIElement',
  'HTMLUListElement',
  'HTMLDetailsElement',
] as const;

function installGlobals(win: Window): () => void {
  const g = globalThis as Record<string, unknown>;
  const before = GLOBALS.map(k => [k, g[k]] as const);
  for (const k of GLOBALS) g[k] = (win as unknown as Record<string, unknown>)[k];
  return () => {
    for (const [k, v] of before) g[k] = v;
  };
}

/**
 * `html` (the built `index.html`) with the page at `route` drawn into
 * it, or `null` for a route this module does not draw.
 */
export async function prerender(
  route: string,
  html: string,
  thumbnailFiles: Record<string, string> = {}
): Promise<string | null> {
  const thumbnails = indexThumbnails(thumbnailFiles);
  const r = parseRoute(route);
  const win = new Window({
    url: 'http://localhost/',
    settings: {
      disableJavaScriptEvaluation: true,
      disableJavaScriptFileLoading: true,
      disableCSSFileLoading: true,
      disableComputedStyleRendering: true,
      navigator: { userAgent: 'prerender' },
    },
  });
  const restore = installGlobals(win);
  try {
    const doc = win.document as unknown as Document;
    doc.write(html);
    const app = doc.getElementById('app');
    if (!app) throw new Error('index.html has no #app');
    // First: the sidebar copies the header's links with their mark.
    markNav(doc, r);
    const title = draw(r, app, thumbnails);
    if (title === null) return null;
    doc.title = title;
    // With no layout every heading reads as scrolled past: the script marks the section in view.
    for (const a of app.querySelectorAll('.is-active, .is-open, [aria-current="location"]')) {
      a.classList.remove('is-active', 'is-open');
      if (a.getAttribute('aria-current') === 'location') a.removeAttribute('aria-current');
    }
    app.dataset.prerendered = pageKey(route);
    return `<!doctype html>\n${doc.documentElement.outerHTML}\n`;
  } finally {
    restore();
    await win.happyDOM.close();
  }
}

/** Draws the page at `r` into `app`; its title, or `null` for a page drawn only by the script. */
function draw(r: Route, app: HTMLElement, thumbnails: ThumbnailUrls): string | null {
  if (r.page === 'home') {
    renderLanding(app, examples, { live: false });
    return `${NAME}: ${TAGLINE}`;
  }
  if (r.page === 'gallery') {
    if (r.tag !== null) return null;
    renderGallery(app, examples, null, [], thumbnails);
    return 'Examples · Versiera';
  }
  if (r.page === 'example') {
    const example = examples.find(e => e.slug === r.slug);
    if (!example) return null;
    renderExampleStatic(app, example);
    // These pages fill the window and have no footer (`main.ts`).
    const footer = app.ownerDocument.querySelector<HTMLElement>('.site-footer');
    if (footer) footer.hidden = true;
    return `${example.meta.title} · Versiera`;
  }
  if (r.page === 'privacy') {
    renderPrivacy(app);
    return 'Privacy · Versiera';
  }
  if (r.page === 'blog') {
    if (r.slug === null) {
      renderBlogIndex(app, blogPosts);
      return 'Blog · Versiera';
    }
    const post = blogPosts.find(p => p.slug === r.slug);
    if (!post) return null;
    renderBlogPost(app, post, { mountFigure: () => () => {} });
    return `${post.title} · Versiera`;
  }
  const groups = shellGroups(guidePages);
  const shell = (current: string, render: (content: HTMLElement) => void, extra = {}) =>
    mountShell(app, { current, groups, ...extra }, render);
  switch (r.page) {
    case 'reference':
      shell(referenceHref(), c => renderReferenceIndex(c, guidePages));
      return 'Reference · Versiera';
    case 'definition':
      shell(definitionHref(), c => renderDefinitionReference(c, definitionReference));
      return 'The definition format · Versiera';
    case 'api':
      shell(apiHref(), c => renderApiReference(c, apiReference));
      return 'The Plot API · Versiera';
    case 'functions':
      shell(functionsHref(), c =>
        renderFunctionReference(c, functionReference(), examples, guidePages)
      );
      return 'Functions · Versiera';
    case 'display':
      if (r.drawing !== null) return null;
      shell(displayHref(), c => renderDisplayReference(c));
      return 'Display properties · Versiera';
    case 'language': {
      const subpages = languagePages(languageReference);
      if (r.section === undefined) {
        shell(languageHref(), c => renderLanguageOverview(c, languageReference), { subpages });
        return 'Language · Versiera';
      }
      const section = languageSection(languageReference, r.section);
      if (!section) return null;
      shell(
        languageSectionHref(section.id),
        c => renderLanguageSection(c, section, { live: false }),
        { parent: languageHref(), subpages }
      );
      return `${section.title} · Language · Versiera`;
    }
  }
  if (r.page !== 'guide') return null;
  if (r.slug === null) {
    mountShell(app, { current: guideHref(), groups }, content =>
      renderGuideIndex(content, guidePages)
    );
    return 'Documentation · Versiera';
  }
  const page = guidePages.find(p => p.slug === r.slug);
  if (!page) return null;
  mountShell(app, { current: guideHref(page.slug), groups }, content => {
    renderGuidePage(content, page, {
      mountFigure: () => () => {},
      seenIn: { examples: seenIn(page.slug, examples), thumbnails: new Map() },
    });
  });
  return `${page.meta.title} · Versiera`;
}

/** The header's link for the page, marked as `main.ts` marks it. */
function markNav(doc: Document, r: Route): void {
  const current = headerNavFor(r);
  for (const a of doc.querySelectorAll<HTMLAnchorElement>('.site-nav a')) {
    if (a.dataset.nav === current) a.setAttribute('aria-current', 'page');
  }
}
