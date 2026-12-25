/**
 * The sheet page (D23 A4 T1, ticket 2425): a test sheet's tiles in a
 * grid, each a `Plot` under its caption, at the place `sheetLayout` gives
 * it. `run.ts` bundles this file with the plot's source and serves it;
 * `/#<name>` shows sheet `<name>` (`/#<name>/light` in the light theme),
 * and `/#<name>/<theme>/0,3,6` draws only those tiles' plots (every
 * caption still shows): the runner splits a sheet across browsers and
 * puts the pieces together. `npm run test:sheets -- --serve lines` opens
 * it for a person.
 *
 * It sets `window.versieraSheet = { name, theme, plots }`, where `plots`
 * resolves to each tile's `Plot` (`null` when one could not be created,
 * `undefined` for a tile this page does not draw) once every tile has its
 * definition.
 */
import { Plot } from '../../src/main.js';
import { createExtendedLibrary } from '@versiera/mathlib-extended';
import { createTexTypesetter } from '@versiera/tex';
import { parseSheet, sheetLayout, type SheetTheme } from './sheet.js';

/** The page's background per scheme: the plot's own (`theme.ts`), so the gaps match the tiles. */
const BACKGROUND: Record<SheetTheme, string> = { dark: '#16181d', light: '#ffffff' };
const INK: Record<SheetTheme, string> = { dark: '#d7dae0', light: '#222222' };

export interface SheetHook {
  name: string;
  theme: SheetTheme;
  plots: Promise<(Plot | null | undefined)[]>;
}

async function render(app: HTMLElement): Promise<void> {
  const [name = '', themeWord, onlyWord] = location.hash.replace(/^#\/?/, '').split('/');
  const response = await fetch(`./sheets/${encodeURIComponent(name)}.json`);
  if (!response.ok) {
    app.textContent = `No sheet "${name}".`;
    return;
  }
  const sheet = parseSheet(name, await response.json());
  const only = onlyWord ? new Set(onlyWord.split(',').map(Number)) : null;
  const theme: SheetTheme =
    themeWord === 'light' || themeWord === 'dark'
      ? themeWord
      : sheet.theme === 'both'
        ? 'dark'
        : sheet.theme;
  document.title = `${sheet.title} · sheet`;
  document.documentElement.style.background = BACKGROUND[theme];
  const layout = sheetLayout(sheet);
  const grid = document.createElement('div');
  grid.className = 'sheet';
  grid.style.cssText = `position:relative;width:${layout.width}px;height:${layout.height}px;background:${BACKGROUND[theme]};color:${INK[theme]}`;
  app.replaceChildren(grid);
  // One library list for every tile: the extended math library, as the docs site has.
  const libraries = [createExtendedLibrary()];
  // One TeX typesetter for every tile, so `tex(s, p)` draws as on the docs
  // site. It loads KaTeX on the first formula only: a sheet with no TeX
  // pays nothing for it.
  const tex = createTexTypesetter();
  const plots = sheet.tiles.map(async (tile, i) => {
    const { caption, plot } = layout.tiles[i]!;
    const label = document.createElement('div');
    label.className = 'caption';
    label.style.cssText = `position:absolute;left:${caption.x}px;top:${caption.y}px;width:${caption.width}px;height:${caption.height}px;line-height:${caption.height}px;font:600 13px system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis`;
    label.textContent = `${i + 1}. ${tile.caption}`;
    const box = document.createElement('div');
    box.className = 'tile';
    // A tile at device pixel ratio 2 is half the size in CSS pixels, so its canvas fills the tile.
    const dpr = tile.dpr ?? 1;
    box.style.cssText = `position:absolute;left:${plot.x}px;top:${plot.y}px;width:${plot.width / dpr}px;height:${plot.height / dpr}px`;
    grid.append(label, box);
    if (only && !only.has(i)) return undefined;
    try {
      const p = await Plot.create(box, {
        libraries,
        colorScheme: theme,
        tex,
        ...(tile.halo ? { selectionHalo: { width: 6, color: '#ffcd0099' } } : {}),
      });
      p.set(tile.definition);
      return p;
    } catch (e) {
      console.error(`tile ${i + 1}:`, e);
      return null;
    }
  });
  const hook: SheetHook = { name, theme, plots: Promise.all(plots) };
  (window as unknown as { versieraSheet: SheetHook }).versieraSheet = hook;
}

const app = document.getElementById('app');
if (app) void render(app);
