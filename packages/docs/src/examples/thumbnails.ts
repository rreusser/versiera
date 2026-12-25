/**
 * Gallery thumbnails (ticket 0571): how they are named and found. Pure,
 * so the site, the image-test harness that writes them and the check
 * that they are current share one definition.
 *
 * A thumbnail is `thumbnails/<slug>.<key>.<theme>.webp` in the docs
 * package. `key` is 8 hex digits of a hash of the example's source
 * (`test/thumbnails.ts`), so a thumbnail whose example changed no longer
 * matches and the docs test reports it stale. One file per
 * example and theme, no manifest: two branches that add examples add
 * different files and never conflict.
 *
 * `npm run thumbnails` writes the missing and stale ones and deletes
 * the rest.
 */

export type ThumbnailTheme = 'light' | 'dark';

export const THUMBNAIL_THEMES: readonly ThumbnailTheme[] = ['dark', 'light'];

/**
 * Pixel size and WebP quality. 4:3, the example page's plot. Shown at
 * most about 320 CSS pixels wide by the gallery grid, so sharp at pixel
 * ratio 1 and a little soft at 2, for a third of the bytes of 640×480.
 */
export const THUMBNAIL = { width: 320, height: 240, quality: 0.8 } as const;

export function thumbnailFile(slug: string, key: string, theme: ThumbnailTheme): string {
  return `${slug}.${key}.${theme}.webp`;
}

export interface ThumbnailName {
  slug: string;
  key: string;
  theme: ThumbnailTheme;
}

const NAME = /^([a-z0-9][a-z0-9-]*)\.([0-9a-f]{8})\.(light|dark)\.webp$/;

/** The parts of a thumbnail's file name (a path's last segment), or null. */
export function parseThumbnailFile(path: string): ThumbnailName | null {
  const m = NAME.exec(path.slice(path.lastIndexOf('/') + 1));
  return m ? { slug: m[1]!, key: m[2]!, theme: m[3] as ThumbnailTheme } : null;
}

export type ThumbnailUrls = ReadonlyMap<string, Partial<Record<ThumbnailTheme, string>>>;

/**
 * Index `{ path: url }` (Vite's glob of the thumbnails directory) by slug
 * and theme. A file with any other name is ignored.
 */
export function indexThumbnails(files: Record<string, string>): ThumbnailUrls {
  const out = new Map<string, Partial<Record<ThumbnailTheme, string>>>();
  for (const [path, url] of Object.entries(files)) {
    const name = parseThumbnailFile(path);
    if (!name) continue;
    const entry = out.get(name.slug) ?? {};
    entry[name.theme] = url;
    out.set(name.slug, entry);
  }
  return out;
}

/**
 * An example's link-preview card (ticket 2700): 1200×630, the size link
 * previews show large, as JPEG, which every one of them reads. The plot,
 * drawn at pixel ratio `dpr` and scaled to `plotWidth` × `height` (its
 * 4:3), on the left; the example's title and the site's name on the
 * right, on the light theme's background. A file per example,
 * `previews/<slug>.<key>.jpg`, written by `npm run thumbnails` like the
 * thumbnails and current by the same rule.
 */
export const PREVIEW = { width: 1200, height: 630, plotWidth: 840, dpr: 2, quality: 0.88 } as const;

export function previewFile(slug: string, key: string): string {
  return `${slug}.${key}.jpg`;
}

const PREVIEW_NAME = /^([a-z0-9][a-z0-9-]*)\.([0-9a-f]{8})\.jpg$/;

/** The parts of a preview's file name (a path's last segment), or null. */
export function parsePreviewFile(path: string): { slug: string; key: string } | null {
  const m = PREVIEW_NAME.exec(path.slice(path.lastIndexOf('/') + 1));
  return m ? { slug: m[1]!, key: m[2]! } : null;
}
