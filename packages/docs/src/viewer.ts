/**
 * The docs-site viewer (ADR D24, ticket 0022): mounts a plot into an
 * element and renders a definition. It knows nothing about editors and
 * imports only `@versiera/plot`, the site's library list
 * (`libraries.ts`: the extended math library, ticket 0080) and the site
 * theme (`site-theme.ts`), which the plot follows (tickets 0311, 0312).
 *
 *   const viewer = mountViewer(el, { onError: e => show(e.message) });
 *   viewer.set({ cells: [{ id: 'c', value: 'y = sin(x)' }] }); // fine before the plot exists
 *
 * `Plot.create` is async (WebGPU adapter + its bundled font atlas). Every `set`
 * made before it resolves is queued and applied, in order, once it
 * does. Errors thrown by `Plot.set` (a `SchemaError` for a malformed
 * definition, or anything else) go to `onError` instead of escaping.
 * It checks `isWebGPUSupported()` first (ticket 0131); if WebGPU is
 * unavailable the element shows a one-line explanation.
 */
import {
  Plot,
  isWebGPUSupported,
  WebGPUNotSupportedError,
  type PlotCreateOptions,
} from '@versiera/plot';
import { docsLibraries, docsTexTypesetter } from './libraries.js';
import { onSiteTheme, siteTheme, type SiteTheme } from './site-theme.js';
import { onTextSize, plotTextScale } from './text-size.js';

/** The slice of `Plot` the viewer drives. */
export interface ViewerPlot {
  set(definition: unknown): void;
  destroy(): void;
  setColorScheme?(colorScheme: SiteTheme): void;
  setStyle?(style: { 'text-scale': number }): void;
}

/** Where the plot's color scheme comes from (the site's light or dark): the current one, and its changes. */
export interface ThemeSource {
  current(): SiteTheme;
  subscribe(listener: (theme: SiteTheme) => void): () => void;
}

/** The site theme (the default source). */
export const SITE_THEME: ThemeSource = { current: siteTheme, subscribe: onSiteTheme };

/** Where the plot's text scale comes from (ticket 0451): the current one, and its changes. */
export interface TextScaleSource {
  current(): number;
  subscribe(listener: (scale: number) => void): () => void;
}

/** The site's text size (the default source). */
export const SITE_TEXT_SCALE: TextScaleSource = {
  current: plotTextScale,
  subscribe: onTextSize,
};

export interface ViewerOptions<P extends ViewerPlot = Plot> {
  /** A halo round the selected drawing (`PlotCreateOptions.selectionHalo`); none by default. */
  selectionHalo?: PlotCreateOptions['selectionHalo'];
  /** Called with any error thrown while applying a definition. */
  onError?: (error: Error) => void;
  /**
   * Font atlas for axis labels. Omit for `Plot.create`'s default, the
   * bundled Roboto atlas (ticket 0155); pass `null` or `false` to render
   * without text.
   */
  text?: PlotCreateOptions['text'] | null;
  /**
   * Operation libraries for the plot, after `Plot`'s core defaults.
   * Defaults to `docsLibraries()` (the extended math library, ticket 0080).
   */
  libraries?: PlotCreateOptions['libraries'];
  /**
   * The TeX typesetter for `tex(s, p)` cells (ticket 0472). Defaults to
   * the site's (`docsTexTypesetter()`, which loads KaTeX on the first
   * formula); `null` for none.
   */
  tex?: PlotCreateOptions['tex'] | null;
  /** The theme the plot follows. Defaults to the site's (`SITE_THEME`). */
  theme?: ThemeSource;
  /**
   * The text scale the plot follows, as its style's `text-scale`.
   * Defaults to the site's text size (`SITE_TEXT_SCALE`).
   */
  textScale?: TextScaleSource;
  /**
   * Where the plot computes its costly drawings (`PlotCreateOptions.evaluation`).
   * Defaults to the site's worker, which serves the site's libraries
   * (`siteEvaluation`), when `libraries` is left to the site; to
   * `Plot.create`'s own choice otherwise.
   */
  evaluation?: PlotCreateOptions['evaluation'];
  /** Plot factory. Defaults to `Plot.create`; tests inject a fake. */
  create?: (el: HTMLElement, options: PlotCreateOptions) => Promise<P>;
  /**
   * WebGPU check run before `create`. Defaults to `isWebGPUSupported`
   * from `@versiera/plot` with the default factory, and to no check when
   * `create` is injected.
   */
  supported?: () => Promise<boolean>;
}

export interface Viewer<P extends ViewerPlot = Plot> {
  /** Render `definition`. Queued if the plot isn't ready yet. */
  set(definition: unknown): void;
  /** Tear down the plot (now, or as soon as creation finishes). */
  destroy(): void;
  /** The underlying plot, or `null` until ready (and after destroy). */
  readonly plot: P | null;
  /** Resolves when the plot is ready (with `null` if it never will be). */
  readonly ready: Promise<P | null>;
}

const toError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

/**
 * The site's evaluation (D42 W4, ticket 0854): its own worker, which
 * serves the extended math library as the site's plots do. The page's address
 * may ask for a place: `?evaluation=main` keeps every run on the main
 * thread; `?evaluation=worker` sends every run that may go to the worker
 * (`inlineMs: 0`), which is how the image test draws its integration
 * cases. Without it, a drawing moves to the worker once a run takes 4 ms.
 */
export function siteEvaluation(
  search: string = typeof location === 'undefined' ? '' : location.search
): NonNullable<PlotCreateOptions['evaluation']> {
  const asked = new URLSearchParams(search).get('evaluation');
  if (asked === 'main') return 'main';
  // The form bundlers find: `new Worker(new URL('literal', import.meta.url))`.
  const worker = () =>
    new Worker(new URL('./evaluation-worker.ts', import.meta.url), { type: 'module' });
  return asked === 'worker' ? { worker, inlineMs: 0 } : { worker };
}

/** One-line, human-readable reason the plot couldn't be created. */
export function describeCreateError(e: unknown): string {
  const err = toError(e);
  // `WebGPUNotSupportedError` already reads "WebGPU not available:
  // <reason> (use a WebGPU-capable browser, …)" — show it as is.
  if (err.name === 'WebGPUNotSupportedError') return err.message;
  return `Plot failed to start: ${err.message}`;
}

export function mountViewer<P extends ViewerPlot = Plot>(
  el: HTMLElement,
  options: ViewerOptions<P> = {}
): Viewer<P> {
  const report = (e: unknown): void => {
    const err = toError(e);
    if (options.onError) options.onError(err);
    else console.error(err);
  };

  let plot: P | null = null;
  let destroyed = false;
  const themeSource = options.theme ?? SITE_THEME;
  const unsubscribeTheme = themeSource.subscribe(theme => plot?.setColorScheme?.(theme));
  const textScaleSource = options.textScale ?? SITE_TEXT_SCALE;
  const unsubscribeTextScale = textScaleSource.subscribe(textScale =>
    plot?.setStyle?.({ 'text-scale': textScale })
  );
  const pending: unknown[] = [];

  const apply = (p: P, definition: unknown): void => {
    try {
      p.set(definition);
    } catch (e) {
      report(e);
    }
  };

  const create =
    options.create ??
    ((target: HTMLElement, o: PlotCreateOptions) =>
      Plot.create(target, o) as unknown as Promise<P>);
  const supported = options.supported ?? (options.create ? null : isWebGPUSupported);

  const ready = (async (): Promise<P | null> => {
    // Leaving `text` out is what relies on Plot.create's bundled atlas.
    const createOptions: PlotCreateOptions = {
      libraries: options.libraries ?? docsLibraries(),
      colorScheme: themeSource.current(),
      // The site's plots are in an editor, or have their own link to it.
      editorLink: false,
    };
    if (options.selectionHalo) createOptions.selectionHalo = options.selectionHalo;
    const evaluation =
      options.evaluation ?? (options.libraries === undefined ? siteEvaluation() : undefined);
    if (evaluation !== undefined) createOptions.evaluation = evaluation;
    if (options.tex !== null) createOptions.tex = options.tex ?? docsTexTypesetter();
    const textScale = textScaleSource.current();
    if (textScale !== 1) createOptions.style = { 'text-scale': textScale };
    if (options.text === null || options.text === false) createOptions.text = false;
    else if (options.text !== undefined) createOptions.text = options.text;
    try {
      if (supported && !(await supported())) {
        throw new WebGPUNotSupportedError(
          'no WebGPU adapter (use a WebGPU-capable browser, e.g. Chrome 113+ or Safari 18+)'
        );
      }
      if (destroyed) return null;
      const created = await create(el, createOptions);
      if (destroyed) {
        created.destroy();
        return null;
      }
      plot = created;
      // The site's scheme may have changed while the plot was being created.
      if (themeSource.current() !== createOptions.colorScheme) {
        created.setColorScheme?.(themeSource.current());
      }
      if (textScaleSource.current() !== textScale) {
        created.setStyle?.({ 'text-scale': textScaleSource.current() });
      }
      for (const definition of pending.splice(0)) apply(created, definition);
      return created;
    } catch (e) {
      pending.length = 0;
      if (!destroyed) {
        el.textContent = describeCreateError(e);
        report(e);
      }
      return null;
    }
  })();

  return {
    set(definition: unknown): void {
      if (destroyed) return;
      if (plot) apply(plot, definition);
      else pending.push(definition);
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      unsubscribeTheme();
      unsubscribeTextScale();
      pending.length = 0;
      plot?.destroy();
      plot = null;
    },
    get plot() {
      return plot;
    },
    ready,
  };
}
