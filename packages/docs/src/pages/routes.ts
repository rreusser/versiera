/**
 * The docs site's addresses (tickets 0024, 2513). A route is a path under
 * the site's base path, with a query:
 *
 *   /                     the landing page (ticket 2625)
 *   /examples             gallery
 *   /examples?tag=2d      gallery filtered to one tag
 *   /examples/sine-wave   one example, by slug
 *   /functions            function and constant reference
 *   /language             expression language reference: the overview
 *   /language/tuples      one section of it (ticket 2122)
 *   /definition           the definition format (tickets 0086, 2123)
 *   /api                  the `Plot` API (ticket 2123)
 *   /display              the display properties (ticket 2123)
 *   /display?drawing=line one drawing's of them
 *   /guide                the guide's pages (ticket 0833)
 *   /guide/fix-a-cell     one guide page, by slug
 *   /reference            the references, listed (ticket 2804)
 *   /blog                 the blog's posts, newest first (ticket 2804)
 *   /blog/<date>-<slug>   one post
 *   /editor               a full-window editor, kept in localStorage (ticket 1375)
 *   /editor#plot=<data>   the editor with the plot in the link, unsaved (ticket 2876)
 *   /p/<id>               a shared plot, by its saved id (ticket 2631)
 *   /d/<id>               a saved document, in the browser that holds its key (ticket 2666)
 *   /saved                the plots this browser saved (ticket 2632)
 *   /privacy              what the site keeps (ticket 2637)
 *
 * A section of a page is the page's URL with `?s=<id>` (`&s=` after
 * another query), where `<id>` is the heading's element id
 * (`/language?s=lang-operators`, ticket 2112).
 *
 * Inside this module and the router a route is written relative to the
 * site, `/examples/sine-wave?s=x`; `href` puts the base path in front
 * for a link, and `routeOf` takes it off an address. The site used hash
 * routes (`/examples/sine-wave`) until ticket 2513: `routeOf` still
 * reads one, so an old link lands on its page. Every link the site
 * builds comes from the helpers below.
 */

/**
 * The site's base path, ending in `/`: Vite's `BASE_URL` (`DOCS_BASE`
 * in a build, `vite.config.ts`), `/` outside Vite (the unit tests).
 */
export const BASE: string =
  (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';

/** The address of route `route` (`/examples/x`): the base path, then the route. */
export function href(route: string): string {
  return BASE + route.replace(/^#?\/+/, '');
}

/**
 * The route an address names: `pathname` and `search` under the base
 * path, or an old hash route (`/examples/x`) when `hash` is one.
 * `null` when the path is not under the base path.
 */
export function routeOf(pathname: string, search = '', hash = ''): string | null {
  if (hash.startsWith('#/')) return hash.slice(1);
  const base = BASE.replace(/\/$/, '');
  if (pathname !== base && !pathname.startsWith(`${base}/`)) return null;
  const rest = pathname.slice(base.length).replace(/\/index\.html$/, '/');
  return `${rest.startsWith('/') ? rest : `/${rest}`}${search}`;
}

/**
 * Go to `address` (an `href`) as a followed link does: a new history
 * entry, then the router's `popstate` handler renders it.
 */
export function navigate(address: string, win: Window = window): void {
  win.history.pushState(null, '', address);
  win.dispatchEvent(new PopStateEvent('popstate'));
}

export type Route =
  | { page: 'gallery'; tag: string | null }
  | { page: 'home' }
  | { page: 'example'; slug: string }
  | { page: 'functions' }
  | { page: 'language'; section?: string }
  | { page: 'definition' }
  | { page: 'api' }
  | { page: 'display'; drawing: string | null }
  | { page: 'guide'; slug: string | null }
  | { page: 'reference' }
  | { page: 'blog'; slug: string | null }
  | { page: 'editor' }
  | { page: 'shared'; id: string }
  | { page: 'doc'; id: string }
  | { page: 'saved' }
  | { page: 'privacy' };

export function parseRoute(route: string): Route {
  const raw = route.replace(/^#/, '');
  const [path, query = ''] = raw.split('?', 2);
  const m = /^\/?examples\/([^/]+)\/?$/.exec(path);
  if (m) return { page: 'example', slug: decodeURIComponent(m[1]) };
  const tagged = new URLSearchParams(query).get('tag');
  if (/^\/?$/.test(path) && tagged === null) return { page: 'home' };
  if (/^\/?editor\/?$/.test(path)) return { page: 'editor' };
  const g = /^\/?guide(?:\/([^/]+))?\/?$/.exec(path);
  if (g) return { page: 'guide', slug: g[1] === undefined ? null : decodeURIComponent(g[1]) };
  if (/^\/?reference\/?$/.test(path)) return { page: 'reference' };
  const b = /^\/?blog(?:\/([^/]+))?\/?$/.exec(path);
  if (b) return { page: 'blog', slug: b[1] === undefined ? null : decodeURIComponent(b[1]) };
  if (/^\/?functions\/?$/.test(path)) return { page: 'functions' };
  const l = /^\/?language(?:\/([^/]+))?\/?$/.exec(path);
  if (l)
    return l[1] === undefined
      ? { page: 'language' }
      : { page: 'language', section: decodeURIComponent(l[1]) };
  if (/^\/?definition\/?$/.test(path)) return { page: 'definition' };
  if (/^\/?api\/?$/.test(path)) return { page: 'api' };
  if (/^\/?display\/?$/.test(path)) {
    const drawing = new URLSearchParams(query).get('drawing');
    return { page: 'display', drawing: drawing === '' ? null : drawing };
  }
  if (/^\/?saved\/?$/.test(path)) return { page: 'saved' };
  if (/^\/?privacy\/?$/.test(path)) return { page: 'privacy' };
  const p = /^\/?p\/([^/]+)\/?$/.exec(path);
  if (p) return { page: 'shared', id: decodeURIComponent(p[1]) };
  const d = /^\/?d\/([^/]+)\/?$/.exec(path);
  if (d) return { page: 'doc', id: decodeURIComponent(d[1]) };
  const tag = new URLSearchParams(query).get('tag');
  return { page: 'gallery', tag: tag === '' ? null : tag };
}

export function exampleHref(slug: string): string {
  return href(`/examples/${encodeURIComponent(slug)}`);
}

/** `/p/<id>`: a shared plot (ticket 2631). */
export function sharedHref(id: string): string {
  return href(`/p/${encodeURIComponent(id)}`);
}

/** `/d/<id>`: a saved document (ticket 2666). */
export function docHref(id: string): string {
  return href(`/d/${encodeURIComponent(id)}`);
}

/** `/saved`: the plots this browser saved (ticket 2632). */
export function savedHref(): string {
  return href('/saved');
}

/** `/privacy`: what the site keeps (ticket 2637). */
export function privacyHref(): string {
  return href('/privacy');
}

export function galleryHref(tag: string | null = null): string {
  return href(tag === null ? '/examples' : `/examples?tag=${encodeURIComponent(tag)}`);
}

/** `/`: the front page, the landing page (ticket 2625). */
export function homeHref(): string {
  return href('/');
}

export function functionsHref(): string {
  return href('/functions');
}

export function languageHref(): string {
  return href('/language');
}

/** `/language/<id>`: one section of the language reference (ticket 2122). */
export function languageSectionHref(id: string): string {
  return href(`/language/${encodeURIComponent(id)}`);
}

/** The section of a reference page a diagnostic's `docs` names (D28). */
export function docsHref({ page, id }: { page: string; id: string }): string {
  return sectionHref(href(`/${page}`), id);
}

export function definitionHref(): string {
  return href('/definition');
}

/** `/api`: the `Plot` class and the package's exports (ticket 2123). */
export function apiHref(): string {
  return href('/api');
}

/** `/display`: the display and style properties, or one drawing's (ticket 2123). */
export function displayHref(drawing: string | null = null): string {
  return href(drawing === null ? '/display' : `/display?drawing=${encodeURIComponent(drawing)}`);
}

/**
 * Sections that moved (ticket 2123): `/definition`'s viewer went to
 * `/api`, and its first section became the table of keys. Keyed by
 * the old URL's page key and section.
 */
const MOVED_SECTIONS: Readonly<Record<string, string>> = {
  '/definition?s=the-viewer': '/api',
  '/definition?s=the-definition': '/definition?s=keys',
  // The display and style properties have a page of their own (ticket 2123).
  '/definition?s=display-properties': '/display',
  '/definition?s=display-types': '/display?s=display-types',
  '/definition?s=style-properties': '/display?s=style',
  // `beyond-expressions` was split in three (ticket 2121).
  '/guide/beyond-expressions?s=a-shader-cell': '/guide/shaders?s=write-a-shader-cell',
  '/guide/beyond-expressions?s=animation': '/guide/shaders?s=animate-a-shader',
  '/guide/beyond-expressions?s=a-function-with-no-gpu-form':
    '/guide/cpu-functions?s=call-a-function-that-has-no-gpu-form',
  '/guide/beyond-expressions?s=the-renderer-alone':
    '/guide/headless?s=draw-arrays-with-the-renderer-alone',
  '/guide/beyond-expressions?s=evaluation-alone':
    '/guide/headless?s=sample-a-definition-with-no-renderer',
  ...movedGuideSections(),
  // A section that left the guide (ticket 2120): a gallery example now.
  '/guide/real-and-complex?s=a-complex-function-with-real-limits': '/examples/voigt-line-shape',
  '/guide/real-and-complex?s=two-real-branches-of-one-inverse': '/examples/lambert-w-settling-time',
};

/**
 * Guide sections that moved or were renamed as tasks (ticket 2118):
 * `view`'s points went to `points`, with `drawings`' sets of points.
 * Keyed as `MOVED_SECTIONS` is: `/guide/<page>?s=<old id>`.
 */
export function movedGuideSections(): Record<string, string> {
  const moved: Record<string, Record<string, string>> = {
    view: {
      'equal-scales': 'view?s=keep-circles-round',
      'expressions-in-the-view': 'view?s=write-a-range-as-an-expression',
      'the-grid-s-step': 'view?s=set-the-grid-s-step',
      'a-grid-that-fades': 'view?s=fade-grid-lines-in-as-you-zoom',
      points: 'points?s=plot-a-point',
      'dragging-a-point': 'points?s=make-a-point-draggable-or-keep-it-fixed',
      'naming-a-point': 'points?s=name-a-point-and-read-its-coordinates',
      'a-complex-number-as-a-point': 'points?s=plot-a-complex-number-as-a-point',
      'axis-labels': 'view?s=label-the-axes',
      'swapping-the-axes-of-one-cell': 'view?s=swap-the-axes-of-one-cell',
    },
    display: {
      'a-number-can-be-an-expression': 'display?s=make-a-property-follow-a-slider',
      color: 'display?s=color-a-drawing',
      'varying-along-a-curve': 'display?s=vary-a-property-along-a-curve',
      'fading-a-drawing': 'display?s=set-a-width-a-size-an-opacity',
      'varying-across-a-field': 'display?s=vary-a-property-across-a-field',
      'the-drawn-value': 'display?s=read-the-drawn-value',
      'varying-per-point-and-per-drawing':
        'display?s=give-each-point-or-each-drawing-its-own-style',
      dashes: 'display?s=dash-a-line',
      'the-plot-s-style': 'display?s=set-the-plot-s-defaults',
    },
    drawings: {
      'circles-and-polygons': 'drawings?s=polygon',
      'joining-lists-of-vertices': 'drawings?s=polygon',
      'the-region-between-two-curves': 'drawings?s=region',
      arrows: 'drawings?s=arrow',
      'sets-of-points': 'points?s=plot-many-points',
      'values-in-labels': 'labels?s=show-a-value-in-a-label',
      'drawings-are-values': 'values?s=a-drawing-is-a-value',
      // The page became the list of everything a cell draws (ticket 2772):
      // its sections are the kinds, and the labels have a page.
      'draw-a-circle': 'drawings?s=circle',
      'draw-a-polygon': 'drawings?s=polygon',
      'build-a-polygon-from-lists-of-vertices': 'drawings?s=polygon',
      'fill-the-region-between-two-curves': 'drawings?s=region',
      'segment-and-arrow': 'drawings?s=segment',
      'draw-an-arrow': 'drawings?s=arrow',
      'put-a-head-on-a-curve': 'drawings?s=arrow',
      'label-a-point': 'labels?s=label-a-point',
      'show-a-value-in-a-label': 'labels?s=show-a-value-in-a-label',
      'keep-a-label-in-place-as-the-view-moves': 'labels?s=keep-a-label-in-place-as-the-view-moves',
    },
    omit: {
      'curves-implicit-curves-and-sets': 'omit?s=hide-part-of-a-curve',
      'a-condition-of-sliders-alone': 'omit?s=hide-a-drawing-on-a-slider-s-condition',
      'shapes-arrows-and-labels': 'omit?s=clip-shapes-arrows-and-labels',
      fields: 'omit?s=clip-a-field',
      'clipping-to-a-polygon': 'omit?s=clip-a-field-to-a-polygon',
      'soft-edges': 'omit?s=soften-the-edge',
    },
    // The concept pages (ticket 2120): two collection pages merged, how-tos
    // split out of `what-a-cell-draws` and `diagnostics`, and one section of
    // each of four pages gathered on `values`.
    'lists-and-sets': {
      'a-list-of-points-indexed-by-a-slider': 'collections?s=lists-are-ordered-sets-are-not',
      'a-sum-over-a-list': 'collections?s=lists-are-ordered-sets-are-not',
      'conditions-and-local-names': 'collections?s=a-comprehension-and-its-local-names',
      'curves-are-values': 'values?s=a-curve-is-a-value',
      'two-parameters-a-region-and-its-coordinate-lines': 'collections?s=a-range-and-an-interval',
    },
    'reading-collections': {
      'a-family-of-lines': 'collections?s=lifting',
      'two-sets-make-a-lattice': 'collections?s=lists-pair-by-position-sets-multiply',
      'lists-pair-by-position': 'collections?s=lists-pair-by-position-sets-multiply',
      'set-turns-pairs-into-a-product': 'collections?s=set-turns-pairs-into-a-product',
      'a-display-expression-reads-the-member':
        'collections?s=a-display-expression-reads-the-member',
    },
    'what-a-cell-draws': {
      'a-complex-number-is-a-point': 'what-a-cell-draws?s=real-and-complex-values',
      'a-complex-value-as-a-scalar-field': 'complex-fields?s=draw-the-modulus-as-a-heatmap',
      'the-argument': 'complex-fields?s=draw-the-modulus-as-a-heatmap',
      'a-real-value-as-a-complex-field': 'complex-fields?s=draw-the-modulus-as-a-heatmap',
      'a-function-of-x-as-a-scalar-field': 'color-fields?s=color-a-heatmap',
      'contour-levels-that-follow-the-zoom': 'color-fields?s=choose-where-the-level-lines-fall',
    },
    // Merged into `color-fields`, and sections cut or moved (ticket 2567).
    'draw-another-way': {
      'draw-a-complex-value-as-a-heatmap': 'complex-fields?s=draw-the-modulus-as-a-heatmap',
      'choose-where-a-field-s-level-lines-fall': 'color-fields?s=choose-where-the-level-lines-fall',
      'make-contour-levels-follow-the-zoom': 'color-fields?s=choose-where-the-level-lines-fall',
    },
    // A page for heatmaps and one for complex fields (ticket 2810).
    'color-fields': {
      'color-a-complex-field': 'complex-fields?s=choose-the-color',
      'draw-a-complex-value-as-a-heatmap': 'complex-fields?s=draw-the-modulus-as-a-heatmap',
      'choose-where-a-field-s-level-lines-fall': 'color-fields?s=choose-where-the-level-lines-fall',
    },
    animate: {
      'set-the-speed-with-a-slider': 'animate?s=pause-it-or-change-its-speed-from-your-page',
      'pause-it-from-your-page': 'animate?s=pause-it-or-change-its-speed-from-your-page',
      'animate-a-color': 'animate?s=make-a-curve-move',
    },
    piecewise: { 'choose-by-light-or-dark': 'display?s=set-the-plot-s-defaults' },
    trajectories: { 'the-state-is-a-value': 'values?s=a-trajectory-s-state-is-a-value' },
    color: { 'a-color-is-a-value': 'values?s=a-color-is-a-value' },
    curves: {
      'several-curves-each-with-its-style': 'display',
      'corners-and-ends': 'display?s=shape-the-corners-and-ends-of-a-line',
    },
  };
  const out: Record<string, string> = {};
  for (const [page, sections] of Object.entries(moved))
    for (const [old, to] of Object.entries(sections))
      out[`/guide/${page}?s=${old}`] = `/guide/${to}`;
  return out;
}

/**
 * Pages that moved (ticket 2121): the guide's `beyond-expressions` was
 * split in three, and the page goes to the first. Its sections are in
 * `MOVED_SECTIONS`.
 */
const MOVED_PAGES: Readonly<Record<string, string>> = {
  '/guide/beyond-expressions': '/guide/shaders',
  // Merged into one page (ticket 2120).
  '/guide/lists-and-sets': '/guide/collections',
  '/guide/reading-collections': '/guide/collections',
  // Merged, or moved to the reference (ticket 2567).
  '/guide/diagnostics': '/guide/fix-a-cell',
  '/guide/draw-another-way': '/guide/color-fields',
  '/guide/painting': '/display?s=how-names-are-built',
  // Gallery examples removed in the same ticket, at the page that has their idea.
  '/examples/arb-phase-colorings': '/examples/riemann-zeta',
  '/examples/complex-sine': '/examples/mobius-transformation',
  '/examples/domain-coloring': '/examples/mobius-transformation',
  '/examples/lissajous': '/guide/animate',
  '/examples/pan-and-zoom': '/guide/view?s=set-the-window',
  '/examples/point-charges': '/examples/solenoid-field-lines',
  '/examples/point-markers': '/guide/points?s=style-the-marker',
  '/examples/polar-grid': '/examples/complex-grid',
  '/examples/traveling-wave': '/guide/animate?s=make-a-curve-move',
  '/examples/zeros-and-poles': '/guide/complex-fields?s=mark-zeros-and-poles',
  // The docs were cut to what a reader comes to do (ticket 2740): a page
  // that left goes to the page or the reference that covers its matter.
  '/libraries': '/api',
  '/analysis': '/guide',
  '/gpu-check': '/guide',
  '/guide/first-page': '/guide/embed',
  '/guide/fix-a-cell': '/guide/editor',
  '/guide/cells': '/language',
  '/guide/values': '/language',
  '/guide/collections': '/language',
  '/guide/curves': '/language',
  '/guide/what-a-cell-draws': '/language',
  '/guide/real-and-complex': '/language/numbers',
  '/guide/definition-and-viewer': '/definition',
  '/guide/cpu-functions': '/guide/embed',
  '/guide/headless': '/api',
  '/guide/attach-a-layer': '/api',
};

/** Where an old page or section now lives, one move on, or `null` when it has not moved. */
function movedOnce(route: string): string | null {
  const section = parseSection(route);
  const key = pageKey(route);
  const moved = section === null ? undefined : MOVED_SECTIONS[`${key}?s=${section}`];
  return moved ?? MOVED_PAGES[key] ?? null;
}

/**
 * Where an old page or section now lives, as a route, or `null` when it
 * has not moved. A page can move twice (to a page that later left too);
 * the moves are followed to the end.
 */
export function movedHref(route: string): string | null {
  let at: string | null = null;
  for (let next = movedOnce(route), n = 0; next !== null && n < 8; next = movedOnce(next), n++)
    at = next;
  return at;
}

/** `/guide`, or one page of it. */
export function guideHref(slug: string | null = null): string {
  return href(slug === null ? '/guide' : `/guide/${encodeURIComponent(slug)}`);
}

/** Where a newcomer starts: the guide's first lesson, "Your first plot". */
export function startHref(): string {
  return guideHref('first-plot');
}

/** `href` scrolled to the section whose heading has the element id `id`. */
export function sectionHref(href: string, id: string): string {
  const [path, query = ''] = href.split('?', 2);
  const params = new URLSearchParams(query);
  params.set('s', id);
  return `${path}?${params.toString()}`;
}

/** The section a URL names (`?s=<id>`), or `null`. */
export function parseSection(route: string): string | null {
  const query = route.replace(/^#/, '').split('?', 2)[1] ?? '';
  const id = new URLSearchParams(query).get('s');
  return id === null || id === '' ? null : id;
}

/**
 * The page a URL shows, without its section: two URLs with the same key
 * show the same page, so moving between them scrolls and does not
 * render again.
 */
export function pageKey(route: string): string {
  const [path, query = ''] = route.replace(/^#/, '').split('?', 2);
  const params = new URLSearchParams(query);
  params.delete('s');
  const rest = params.toString();
  const clean = `/${path.replace(/^\/+|\/+$/g, '')}`;
  return rest === '' ? clean : `${clean}?${rest}`;
}

/** `/reference`: the references, listed (ticket 2804). */
export function referenceHref(): string {
  return href('/reference');
}

/** `/blog`, or one post by its `<date>-<slug>` (ticket 2804). */
export function blogHref(slug: string | null = null): string {
  return href(slug === null ? '/blog' : `/blog/${encodeURIComponent(slug)}`);
}

export function editorHref(): string {
  return href('/editor');
}
