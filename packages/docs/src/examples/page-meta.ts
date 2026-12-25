/**
 * An example page's meta tags (ticket 2699): its title, a description,
 * and the Open Graph and Twitter tags a link preview reads. The site is
 * one page that JavaScript fills, and a crawler runs none, so the build
 * writes these into each example's own `index.html` (`vite.config.ts`,
 * `routePages`). Pure: string in, string out.
 */
import { firstNote } from './load.js';

/** The site's name, as the header and the page titles show it. */
export const SITE_NAME = 'Versiera';

/** The longest description written, in characters. */
export const DESCRIPTION_MAX = 200;

/** The narrowest image shown as a large card; a smaller one gets the small card. */
export const LARGE_CARD_WIDTH = 600;

/**
 * Plain text from a note's markdown: math, code, links and emphasis
 * kept as their text, the markup dropped, white space collapsed.
 */
export function plainText(markdown: string): string {
  return markdown
    .replace(/\$\$([\s\S]+?)\$\$/g, ' ')
    .replace(/\$([^$\n]+)\$/g, (_, tex: string) => texText(tex))
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__|\*|_)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Inline TeX as text: `\lambda/D` → `λ/D` for the common letters, the rest of the markup dropped. */
function texText(tex: string): string {
  const greek: Record<string, string> = {
    alpha: 'α',
    beta: 'β',
    gamma: 'γ',
    delta: 'δ',
    epsilon: 'ε',
    theta: 'θ',
    lambda: 'λ',
    mu: 'μ',
    nu: 'ν',
    pi: 'π',
    rho: 'ρ',
    sigma: 'σ',
    tau: 'τ',
    phi: 'φ',
    omega: 'ω',
    Gamma: 'Γ',
    Delta: 'Δ',
    Theta: 'Θ',
    Lambda: 'Λ',
    Sigma: 'Σ',
    Phi: 'Φ',
    Omega: 'Ω',
  };
  return tex
    .replace(/\\([A-Za-z]+)/g, (m, name: string) => greek[name] ?? '')
    .replace(/[{}\\]|_(?=\w)|\^/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Cut `text` to at most `max` characters, at a word, with an ellipsis. */
export function clip(text: string, max = DESCRIPTION_MAX): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return (space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, '') + '…';
}

/**
 * A definition's description: the first paragraph of its first note
 * after the heading, as plain text, clipped. Empty when there is none.
 */
export function descriptionOf(definition: unknown): string {
  const note = firstNote(definition) ?? '';
  const paragraphs = note
    .split(/\n\s*\n/)
    .map(p => p.trim())
    .filter(p => p !== '' && !/^#{1,6}\s/.test(p) && !p.startsWith('$$') && !p.startsWith('```'));
  return clip(plainText(paragraphs[0] ?? ''));
}

export interface PageMeta {
  /** The page's own title, without the site's name. */
  title: string;
  description: string;
  /** The page's absolute URL, or null when the site's address is not known. */
  url: string | null;
  /** The preview image's absolute URL, or null. */
  image: { url: string; width: number; height: number; type: string; alt: string } | null;
}

/** Escape for an HTML attribute or text. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** The tags, one a line, indented for `<head>`. */
export function metaTags(meta: PageMeta): string {
  const tags: [string, string, string][] = [];
  const add = (attr: 'name' | 'property', key: string, value: string) =>
    tags.push([attr, key, value]);
  if (meta.description) add('name', 'description', meta.description);
  add('property', 'og:type', 'website');
  add('property', 'og:site_name', SITE_NAME);
  add('property', 'og:title', meta.title);
  if (meta.description) add('property', 'og:description', meta.description);
  if (meta.url) add('property', 'og:url', meta.url);
  if (meta.image) {
    add('property', 'og:image', meta.image.url);
    add('property', 'og:image:type', meta.image.type);
    add('property', 'og:image:width', String(meta.image.width));
    add('property', 'og:image:height', String(meta.image.height));
    add('property', 'og:image:alt', meta.image.alt);
  }
  // A large card only for an image big enough not to blur in one.
  const large = meta.image !== null && meta.image.width >= LARGE_CARD_WIDTH;
  add('name', 'twitter:card', large ? 'summary_large_image' : 'summary');
  add('name', 'twitter:title', meta.title);
  if (meta.description) add('name', 'twitter:description', meta.description);
  if (meta.image) add('name', 'twitter:image', meta.image.url);
  const lines = tags.map(
    ([attr, key, value]) => `    <meta ${attr}="${key}" content="${escapeHtml(value)}" />`
  );
  if (meta.url) lines.unshift(`    <link rel="canonical" href="${escapeHtml(meta.url)}" />`);
  return lines.join('\n');
}

/**
 * `html` (the site's `index.html`) with the page's title and its tags.
 * Throws if `html` has no `<title>` or `</head>`: the build must not
 * write pages without them silently.
 */
export function withPageMeta(html: string, meta: PageMeta): string {
  const title = `<title>${escapeHtml(`${meta.title} · ${SITE_NAME}`)}</title>`;
  if (!/<title>[^<]*<\/title>/.test(html) || !html.includes('</head>')) {
    throw new Error('index.html has no <title> or </head> to write page meta into');
  }
  return withTags(
    html.replace(/<title>[^<]*<\/title>/, () => title),
    meta
  );
}

/** `html` with the page's tags in its head, and the title it has. Throws if it has no `</head>`. */
export function withTags(html: string, meta: PageMeta): string {
  if (!html.includes('</head>')) throw new Error('the page has no </head> to write its tags into');
  return html.replace(/[ \t]*<\/head>/, () => `${metaTags(meta)}\n  </head>`);
}

/** The title a page's link preview shows: its `<title>` without the site's name; the front page's is the name. */
export function previewTitle(route: string, html: string): string {
  if (route === '/') return SITE_NAME;
  const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '';
  const own = title.replace(` · ${SITE_NAME}`, '');
  return own
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

/** `base` (a site URL, ending in `/`) joined with a path under it. */
export function siteUrl(base: string, path: string): string {
  return new URL(path.replace(/^\//, ''), base.endsWith('/') ? base : base + '/').href;
}
