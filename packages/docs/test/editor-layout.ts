/**
 * The Cells editor's layout stays still while typing (ticket 0618).
 *
 * Builds the docs site, opens examples in headless Chromium (the image
 * test's SwiftShader flags, so the plot reports real diagnostics), types
 * statements into a cell one key at a time, including keys that leave it
 * invalid, and after every key checks that the two plot blocks and every
 * other row keep their bounding boxes. It also checks that a statement
 * left in error still reports it: under the cell, floating, once typing
 * pauses, and in place once the cell loses focus.
 *
 * It also checks the header (ticket 2239): narrower than its links fit,
 * every page has the Menu button and a drawer that holds them and the
 * documentation's tree, and nothing scrolls sideways; wide, the links
 * show in full at every text size.
 *
 * It also checks that a slider's min, max and step fields show their
 * values whole at every editor width (ticket 2131).
 *
 * It also checks the guide's figures (ticket 2111): each is its plot with
 * the editor under it, edited in place, with its own state, kept while it is
 * scrolled away, and only the figures near the viewport mounted.
 *
 *   npm run test:editor-layout
 *
 * Needs the libraries built (`npm run build:libs`) and Chromium installed
 * (`npx playwright install chromium`, once). CI runs it in the `images` job,
 * which has both.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Locator, type Page } from 'playwright';
import { UNPINNED_LAUNCH, buildSite, collectErrors, defineName, serve } from './site.js';

const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = join(docsDir, 'test-output', 'layout-site');
const VIEWPORT = { width: 1280, height: 900 };
/**
 * A wait between keys is for the page's timers of up to this many ms: the
 * editors' debounces (150 ms a statement, 250 the JSON, 300 the saved
 * editor) and the plot's view settle (200), not the typing pause (700).
 */
const KEY_TIMERS_MS = 500;
/** And for the typing pause too (`TYPING_PAUSE_MS` is 700): a held problem shows. */
const PAUSE_TIMERS_MS = 1000;
/** Select the text in a field: Meta+A on macOS, where Control+A goes to the line's start. */
const SELECT_ALL = 'ControlOrMeta+a';
/** The caret to a text box's end. */
const TO_END = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';
const TO_START = process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home';

type Box = { x: number; y: number; width: number; height: number };
const failures: string[] = [];
let checks = 0;

function check(ok: boolean, what: string): void {
  checks++;
  console.log(`${ok ? 'ok    ' : 'FAIL  '} ${what}`);
  if (!ok) failures.push(what);
}

/**
 * Before the page's scripts (ticket 2470): every pending timeout by its
 * delay, so a wait is for the page's own timers to fire, not a fixed sleep.
 */
function trackTimers(): void {
  const pending = new Map<number, number>();
  const set = window.setTimeout.bind(window);
  const clear = window.clearTimeout.bind(window);
  window.setTimeout = ((handler: TimerHandler, ms?: number, ...args: unknown[]) => {
    if (typeof handler !== 'function') return set(handler, ms, ...args);
    const id = set(
      (...a: unknown[]) => {
        pending.delete(id);
        (handler as (...a: unknown[]) => void)(...a);
      },
      ms,
      ...args
    );
    pending.set(id, ms ?? 0);
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = ((id?: number) => {
    if (id !== undefined) pending.delete(id);
    clear(id);
  }) as typeof window.clearTimeout;
  (window as unknown as { __timersDue: (most: number) => boolean }).__timersDue = most =>
    [...pending.values()].some(ms => ms > 4 && ms <= most);
}

/**
 * No timeout of 5 to `most` ms pending in the page. A plot sets one of 4 ms
 * at each frame it draws (ticket 2723), so an animated one always has one.
 */
async function timersFired(page: Page, most: number): Promise<void> {
  await page.waitForFunction(
    m => !(window as unknown as { __timersDue: (most: number) => boolean }).__timersDue(m),
    most,
    { polling: 'raf' }
  );
}

/**
 * Wait for the page's timers of up to `most` ms (a debounced edit, and
 * with `PAUSE_TIMERS_MS` the typing pause), then the plot's `set` and its
 * diagnostics (an example's plot, or a guide page's mounted figures), and
 * a frame.
 */
async function settle(page: Page, most = KEY_TIMERS_MS): Promise<void> {
  await timersFired(page, most);
  await page.evaluate(async () => {
    const w = window as unknown as {
      versieraExample?: { plot: Promise<{ whenIdle(): Promise<void> } | null> };
      versieraGuide?: { idle(): Promise<void> };
    };
    if (w.versieraExample) await (await w.versieraExample.plot)?.whenIdle();
    else await w.versieraGuide?.idle();
    await new Promise(r => requestAnimationFrame(() => r(null)));
  });
  // The plot's diagnostics may have started a timer of the editor's.
  await timersFired(page, most);
}

/** The editor's own timers fired and a frame drawn; the plot is not waited for (a field's width is the editor's). */
async function editorSettled(page: Page): Promise<void> {
  await timersFired(page, KEY_TIMERS_MS);
  await frames(page, 1);
}

/** `n` animation frames: an IntersectionObserver has reported by then. */
async function frames(page: Page, n: number): Promise<void> {
  await page.evaluate(
    k =>
      new Promise<void>(r => {
        const step = (i: number) => (i <= 0 ? r() : requestAnimationFrame(() => step(i - 1)));
        step(k);
      }),
    n
  );
}

/** The plot toolbar, in the site header (ticket 2524 §2; tickets 2706, 2716). */
const TOOLBAR = '.site-header .mode-bar';
/** Its Plot settings button, which opens the panel in place of the cells (§3). */
const SETTINGS_BUTTON = `${TOOLBAR} .settings-button`;

/** The toolbar and every row but `skip`, by a label. */
async function boxes(page: Page, skip: number): Promise<Map<string, Box | null>> {
  const out = new Map<string, Box | null>();
  // Its buttons: Edited, shown at its left once a cell changes, widens the bar but moves none.
  out.set('toolbar', await page.locator(SETTINGS_BUTTON).boundingBox());
  const rows = page.locator('.cells-editor .cell');
  const n = await rows.count();
  for (let i = 0; i < n; i++) {
    if (i !== skip) out.set(`row ${i + 1}`, await rows.nth(i).boundingBox());
  }
  return out;
}

/** The typed row's own box, minus nothing: its top must not move either. */
async function rowBox(page: Page, index: number): Promise<Box | null> {
  return page.locator('.cells-editor .cell').nth(index).boundingBox();
}

const same = (a: Box | null, b: Box | null) =>
  a !== null &&
  b !== null &&
  Math.abs(a.x - b.x) < 0.5 &&
  Math.abs(a.y - b.y) < 0.5 &&
  Math.abs(a.width - b.width) < 0.5 &&
  Math.abs(a.height - b.height) < 0.5;
const show = (b: Box | null) =>
  b ? `${b.x.toFixed(1)},${b.y.toFixed(1)} ${b.width.toFixed(1)}×${b.height.toFixed(1)}` : 'none';

/**
 * Type `keys` into the focused row `index` one at a time; after each,
 * compare every other box and the typed row's box with `before`.
 * `pauseAfter` names texts after which to pause: typed text is held
 * (ticket 2544), so no error shows until Shift+Enter sends it. Shift+Enter
 * also brings the other rows up to date (ticket 2731), so the boxes are
 * measured again after it.
 */
async function typeAndWatch(
  page: Page,
  index: number,
  keys: string[],
  pauseAfter: Set<string> = new Set()
): Promise<void> {
  let before = await boxes(page, index);
  let own = await rowBox(page, index);
  const input = page.locator('.cells-editor .cell').nth(index).locator('textarea');
  let moved = 0;
  for (const key of keys) {
    if (key.length === 1) await page.keyboard.type(key);
    else await page.keyboard.press(key);
    const text = await input.inputValue();
    const pause = pauseAfter.has(text);
    await settle(page, pause ? PAUSE_TIMERS_MS : KEY_TIMERS_MS);
    const errors = page
      .locator('.cells-editor .cell')
      .nth(index)
      .locator('.cell-problems .diagnostic.error');
    if (pause) {
      check((await errors.count()) === 0, `"${text}": held while typed, it shows no error`);
      await page.keyboard.press('Shift+Enter');
      await settle(page, PAUSE_TIMERS_MS);
      // Shift+Enter shows every row's new problems and values (ticket 2731),
      // so rows may move here; from now on they must hold still again.
      before = await boxes(page, index);
      own = await rowBox(page, index);
    }
    const after = await boxes(page, index);
    for (const [label, box] of before) {
      if (!same(box, after.get(label) ?? null)) {
        moved++;
        check(false, `"${text}": ${label} moved: ${show(box)} → ${show(after.get(label) ?? null)}`);
      }
    }
    const ownNow = await rowBox(page, index);
    if (!same(own, ownNow)) {
      moved++;
      check(false, `"${text}": the typed row changed: ${show(own)} → ${show(ownNow)}`);
    }
    if (pause) {
      check((await errors.count()) > 0, `"${text}": sent by Shift+Enter, its error shows`);
      const visible = await errors.first().isVisible();
      check(visible, `"${text}": and is visible`);
    }
  }
  check(moved === 0, `typing ${JSON.stringify(keys.join(''))}: nothing else moved`);
}

async function open(page: Page, base: string, slug: string): Promise<void> {
  await page.goto(`${base}examples/${slug}`);
  await page.waitForFunction(
    s => (window as unknown as { versieraExample?: { slug: string } }).versieraExample?.slug === s,
    slug
  );
  await settle(page);
  // A gallery example's prose is in note cells (ticket 1421). The scenarios
  // address rows by index, so remove the notes and keep the cells only.
  const notes = page.locator('.cells-editor .cell.is-note');
  while ((await notes.count()) > 0) {
    await notes.first().locator('.cell-delete').click({ force: true });
    await page.keyboard.press('Enter');
    await settle(page);
  }
}

const chars = (s: string) => [...s];

async function emptyEditor(page: Page, base: string): Promise<void> {
  console.log('\n# An empty editor: type y = sin(x) into a new cell');
  await open(page, base, 'sine-wave');
  // Delete every cell.
  while ((await page.locator('.cells-editor .cell').count()) > 0) {
    await page.locator('.cells-editor .cell .cell-delete').first().click({ force: true });
    await page.keyboard.press('Enter');
    await settle(page);
  }
  check(await page.locator(SETTINGS_BUTTON).isEnabled(), 'Plot settings is offered with no cells');
  await page.locator('.cells-editor .add-cell', { hasText: 'Add cell' }).click();
  await settle(page);
  await typeAndWatch(page, 0, chars('y = sin(x)'), new Set(['y = si', 'y = sin(']));
  // Leaving the cell: no problem is left.
  await page.locator('.cells-editor .add-cell', { hasText: 'Add note' }).focus();
  await settle(page);
  check(
    (await page.locator('.cells-editor .cell').first().locator('.diagnostic').count()) === 0,
    'y = sin(x) reports no problem'
  );
}

async function betweenRows(page: Page, base: string): Promise<void> {
  console.log('\n# Retype a definition between rows that read it');
  await open(page, base, 'definitions-across-cells');
  // Row 2 is `a := 2`; row 1 reads `a`, so it is in error while `a` is half typed.
  // A formula is clicked to edit, a source typed in.
  const second = page.locator('.cells-editor .cell').nth(1);
  const formula = second.locator('.cell-formula.rendered');
  if (await formula.isVisible()) await formula.click();
  else await second.locator('textarea').click();
  await settle(page);
  const keys = ['End', ...Array.from({ length: 6 }, () => 'Backspace'), ...chars('a := 1.5')];
  await typeAndWatch(page, 1, keys, new Set(['a :=']));
  // While the cell is still being edited, Shift+Enter brings the rows that
  // read `a` up to date: their error shows, and goes once `a` is fixed and
  // sent again (ticket 2731).
  const errorsIn = (scope: string) =>
    page.locator(`${scope} .cell-problems .diagnostic.error`).count();
  const othersInError = async () =>
    (await errorsIn('.cells-editor')) -
    (await page
      .locator('.cells-editor .cell')
      .nth(1)
      .locator('.cell-problems .diagnostic.error')
      .count());
  for (const [text, broken] of [
    ['a :=', true],
    ['a := 1.5', false],
  ] as const) {
    await page.keyboard.press(SELECT_ALL);
    await page.keyboard.type(text);
    await page.keyboard.press('Shift+Enter');
    await settle(page, PAUSE_TIMERS_MS);
    const count = await othersInError();
    check(
      broken ? count > 0 : count === 0,
      `"${text}" sent by Shift+Enter: ${broken ? 'a row that reads it shows the error' : 'no row still shows an error'}`
    );
  }
  // A statement left in error shows its problem in place once the cell loses focus.
  await page.keyboard.press(SELECT_ALL);
  await page.keyboard.type('a := ');
  await settle(page);
  await page.locator('.cells-editor .add-cell', { hasText: 'Add note' }).focus();
  await settle(page);
  const row = page.locator('.cells-editor .cell').nth(1);
  check(
    (await row.locator('.cell-under.floating').count()) === 0 &&
      (await row.locator('.cell-problems .diagnostic.error').isVisible()),
    'left in error, the cell shows its problem in place'
  );
}

async function folderRows(page: Page, base: string): Promise<void> {
  console.log('\n# A folder: typing in a cell of it, opening it, and moving into it');
  await open(page, base, 'folder-of-labels');
  const folders = page.locator('.cells-editor .folder-row');
  const cells = page.locator('.cells-editor .cell');
  const tops = async () => [
    await folders.nth(0).boundingBox(),
    await folders.nth(1).boundingBox(),
    await page.locator('.cells-editor .folder-end').nth(1).boundingBox(),
  ];
  const shown = () => cells.evaluateAll(rows => rows.map(r => !(r as HTMLElement).hidden));
  check(
    JSON.stringify(await shown()) ===
      JSON.stringify([false, false, false, true, true, true, true, true]),
    'a closed folder shows none of its rows'
  );

  // Cell 6 is `A := (0, 0)`, the first in the open folder.
  const before = await tops();
  await cells.nth(5).locator('.cell-formula.rendered').click();
  await settle(page);
  const open6 = await tops();
  check(
    same(before[0], open6[0]) && same(before[1], open6[1]),
    'opening a cell moves no folder row'
  );
  const keys = [TO_END, 'Backspace', 'Backspace', 'Backspace', ...chars('1, 0)')];
  for (const key of keys) {
    if (key.length === 1) await page.keyboard.type(key);
    else await page.keyboard.press(key);
    await settle(page);
    const now = await tops();
    check(
      now.every((b, i) => same(b, open6[i])),
      `after ${key}: the folder rows keep their place`
    );
  }
  await page.keyboard.press('Escape');
  await settle(page);

  const closed = await tops();
  await folders.nth(0).locator('.folder-toggle').click();
  await settle(page);
  const opened = await folders.nth(0).boundingBox();
  check(same(closed[0], opened), 'opening a folder moves nothing above it');
  check((await shown()).every(Boolean), 'and shows its rows');

  // Cell 4 sits just below the open folder: up is its last place.
  await cells.nth(3).locator('.cell-kind').focus();
  await page.keyboard.press('Alt+ArrowUp');
  await settle(page);
  check(
    (await folders.nth(0).locator('.folder-count').textContent()) === '4 cells',
    'Alt+↑ from below an open folder goes into it'
  );
  check(
    /into Labels, 4 of 4/.test(
      (await page.locator('.cells-editor > .visually-hidden').textContent()) ?? ''
    ),
    'and a screen reader is told where'
  );
  // Drag it back out, below the folder's adders.
  const from = (await cells.nth(3).locator('.cell-kind').boundingBox()) as Box;
  const end = (await page.locator('.cells-editor .folder-end').nth(0).boundingBox()) as Box;
  await page.mouse.move(from.x + 12, from.y + 12);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, end.y + end.height + 4, { steps: 5 });
  await page.mouse.up();
  await settle(page);
  check(
    (await folders.nth(0).locator('.folder-count').textContent()) === '3 cells',
    'dropped below its adders it lands after the folder'
  );
  // Closed, a drop on its row goes in and leaves it closed.
  await folders.nth(0).locator('.folder-toggle').click();
  await settle(page);
  const handle = (await cells.nth(3).locator('.cell-kind').boundingBox()) as Box;
  const row = (await folders.nth(0).boundingBox()) as Box;
  await page.mouse.move(handle.x + 12, handle.y + 12);
  await page.mouse.down();
  await page.mouse.move(handle.x + 12, row.y + row.height / 2, { steps: 5 });
  check((await page.locator('.folder-row.drop-into').count()) === 1, 'a closed folder lights up');
  await page.mouse.up();
  await settle(page);
  check(
    (await folders.nth(0).locator('.folder-count').textContent()) === '4 cells' &&
      (await cells.nth(3).isHidden()),
    'and takes the cell, staying closed'
  );

  // Delete it, and put it back.
  await folders.nth(0).locator('.cell-delete').click({ force: true });
  await settle(page);
  check((await folders.count()) === 2, 'deleting a folder asks first');
  await page.locator('.delete-popup button').click();
  await settle(page);
  check((await folders.count()) === 1, 'delete removes the folder');
  await page.locator('.cell-undo-button').click();
  await settle(page);
  check(
    (await folders.nth(0).locator('.folder-title').inputValue()) === 'Labels' &&
      (await cells.count()) === 8,
    'and Undo puts it back with its cells'
  );
  await page
    .locator('.cells-editor .cell:not(.in-folder) .cell-fold')
    .first()
    .click({ force: true });
  await page.keyboard.type('New');
  await settle(page);
  check(
    (await folders.count()) === 3 &&
      (await folders.nth(1).locator('.folder-title').inputValue()) === 'New',
    "a row's folder button folds the cell in place, with the caret in the title"
  );
}

/**
 * Scroll to a figure of a guide page just loaded. The page the build wrote is
 * on screen until the script draws the same one over it, so the figure can be
 * replaced meanwhile; the page then keeps where it is scrolled.
 */
async function showFigure(figure: Locator): Promise<void> {
  try {
    await figure.scrollIntoViewIfNeeded();
  } catch (e) {
    if (!String(e).includes('not attached')) throw e;
    await figure.scrollIntoViewIfNeeded();
  }
}

/**
 * Drags that scroll (ticket 2519): an example's own column, and, round a
 * narrow guide figure, the page.
 */
async function dragWhileScrolling(page: Page, base: string): Promise<void> {
  console.log('\n# A row dragged while the list scrolls lands under the pointer');
  let rows = page.locator('.cells-editor .cell:not([hidden])');
  const ids = () => rows.evaluateAll(els => els.map(e => (e as HTMLElement).dataset.cellId));
  /** How far the page, and all that holds the list, has scrolled. */
  const scrolled = () =>
    rows.first().evaluate(row => {
      let column = 0;
      for (let p = row.parentElement; p && p !== document.body; p = p.parentElement)
        column += p.scrollTop;
      return { page: window.scrollY, column };
    });
  /** Take the row at `index` by its icon, in the middle of the window. */
  const grab = async (index: number) => {
    const icon = rows.nth(index).locator('.cell-kind');
    await icon.evaluate(e => e.scrollIntoView({ block: 'center' }));
    await settle(page);
    const box = (await icon.boundingBox()) as Box;
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x, at.y + 8, { steps: 2 });
    return { x: at.x, y: at.y + 8 };
  };
  /** Drag the row at `index`, turn the wheel by `by` with the pointer still, and drop it. */
  const wheel = async (what: 'column' | 'page', index: number, by: number) => {
    const moved = (await ids())[index];
    const at = await grab(index);
    const start = (await scrolled())[what];
    await page.mouse.wheel(0, by);
    let gone = 0;
    for (let i = 0; i < 40 && gone < by - 1; i++) {
      await settle(page);
      gone = (await scrolled())[what] - start;
    }
    check(gone >= by - 1, `${what}: the wheel scrolls it mid-drag (${gone} of ${by} px)`);
    const held = (await rows.nth(index).boundingBox()) as Box;
    check(
      held.y <= at.y && held.y + held.height >= at.y,
      `${what}: the row stays under the pointer`
    );
    // The first of the rows that stay put whose middle is below the pointer.
    const next = await rows.evaluateAll((els, y) => {
      const below = els.find(e => {
        const b = e.getBoundingClientRect();
        return !e.classList.contains('dragging') && y < (b.top + b.bottom) / 2;
      });
      return (below as HTMLElement | undefined)?.dataset.cellId;
    }, at.y);
    await page.mouse.up();
    await settle(page);
    const now = await ids();
    const to = now.indexOf(moved);
    check(to > index && now[to + 1] === next, `${what}: and it lands there (${index} to ${to})`);
  };

  await page.setViewportSize({ width: VIEWPORT.width, height: 600 });
  await open(page, base, 'rutherford-scattering');
  await wheel('column', 3, 150);
  // Held still at the bottom edge, it scrolls to the end of the list.
  const first = (await ids())[1];
  const from = await grab(1);
  await page.mouse.move(from.x, 590, { steps: 4 });
  await page.waitForFunction(() => {
    const adders = [...document.querySelectorAll('.cells-editor .cell-adders')].at(-1);
    return adders !== undefined && adders.getBoundingClientRect().top < 590;
  });
  await page.mouse.up();
  await settle(page);
  check((await ids()).at(-1) === first, 'held at the edge, it reaches the end of the list');

  await page.setViewportSize({ width: 600, height: 600 });
  await page.goto(`${base}guide/first-plot`);
  const figure = page.locator('.guide-figure[data-figure="first-plot-point"]');
  await showFigure(figure);
  rows = figure.locator('.cells-editor .cell:not([hidden])');
  await rows.first().waitFor();
  await settle(page, PAUSE_TIMERS_MS);
  await wheel('page', 0, 70);
  await page.setViewportSize(VIEWPORT);
}

/** An expression long enough to be laid out on many lines, with six colors. */
const LONG_COLOR = [
  'rgb(0.914, 0.541, 0.180), rgb(0.949, 0.714, 0.188), if(@value < 7.5, 1, 0))',
  'rgb(0.969, 0.831, 0.290), if(@value < 5.5, 1, 0))',
  'rgb(0.706, 0.871, 0.941), if(@value < 3.5, 1, 0))',
  'rgb(0.486, 0.776, 0.902), if(@value < 1.5, 1, 0))',
  'withAlpha(rgb(0, 0, 0), 0), if(@value < 0.5, 1, 0))',
].reduce((inner, rest) => `interpolateSRGB(${inner === '' ? '' : `${inner}, `}${rest}`, '');

async function expressionField(page: Page, base: string): Promise<void> {
  console.log("\n# A property's expression is code, laid out to its field (ticket 2520)");
  await open(page, base, 'corner-flow');
  const name = 'scalar-field-color';
  const written = () =>
    page.evaluate(async key => {
      const { plot } = (
        window as unknown as {
          versieraExample: { plot: Promise<{ snapshot(): { cells: Record<string, unknown>[] } }> };
        }
      ).versieraExample;
      const all = (await plot).snapshot().cells.flatMap(c => (c.cells as (typeof c)[]) ?? [c]);
      const at = all.findIndex(c => (c.display as Record<string, unknown>)?.[key] !== undefined);
      return { at, text: (all[at].display as Record<string, string>)[key] };
    }, name);
  const { at } = await written();
  const text = LONG_COLOR;
  const cell = page.locator('.cells-editor .cell').nth(at);
  const openPanel = async () => {
    await cell.locator('.cell-style-toggle').click({ force: true });
    await settle(page, PAUSE_TIMERS_MS);
  };
  await openPanel();
  const field = cell.locator(`.style-row[data-name="${name}"] .style-expr-source`);
  // The example's own is short: write one to lay out.
  await field.focus();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText(text);
  await page.keyboard.press('Shift+Enter');
  await settle(page, PAUSE_TIMERS_MS);
  // From a field, the first Escape leaves the field and the panel stays; the next closes it.
  await page.keyboard.press('Escape');
  check(
    (await field.isVisible()) && (await field.evaluate(e => e !== document.activeElement)),
    'Escape in a field leaves the field, and the panel stays open'
  );
  await page.keyboard.press('Escape');
  check(await field.isHidden(), 'the next Escape closes the panel');
  await openPanel();
  await field.evaluate(e => e.scrollIntoView({ block: 'center' }));
  /** Escape closes the panel (ticket 2671), after one that leaves a field; its icon opens it again. */
  const leave = async () => {
    await page.keyboard.press('Escape');
    if (await field.isVisible()) await page.keyboard.press('Escape');
    check(await field.isHidden(), 'Escape closes the panel');
    await openPanel();
  };
  /** The text's lines, and how many the browser drew. */
  const lines = () =>
    field.evaluate(e => {
      const s = getComputedStyle(e);
      const inner = e.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
      const said = (e.textContent ?? '').split('\n').length;
      return { said, drawn: Math.round(inner / parseFloat(s.lineHeight)), wide: e.clientWidth };
    });
  const shown = await lines();
  check(
    shown.said > 8 && shown.said === shown.drawn,
    `${shown.said} lines, none wrapped (${shown.drawn} drawn)`
  );
  check((await field.locator('.style-color-chip').count()) === 6, 'a chip for each color');
  const painted = await field.evaluate(e => {
    const all = (CSS as unknown as { highlights: Map<string, Iterable<AbstractRange>> }).highlights;
    return [...(all.get('hl-number') ?? [])].filter(r => e.contains(r.startContainer)).length;
  });
  check(painted > 20, `its numbers are highlighted (${painted})`);

  const before = await field.boundingBox();
  await field.click({ position: { x: 120, y: 12 } });
  await settle(page);
  check(same(before, await field.boundingBox()), 'a click into it moves nothing');
  await leave();
  await settle(page);
  check((await written()).text === text, 'and looking writes nothing');

  await field.focus();
  await page.keyboard.press(TO_END);
  await page.keyboard.press('Backspace');
  await page.keyboard.type(')');
  await settle(page, PAUSE_TIMERS_MS);
  check((await written()).text === text, 'what is typed is written on one line');
  await leave();

  // Shift+Enter sends it, as in a cell; Enter starts a line.
  await field.focus();
  await page.keyboard.press(TO_END);
  await page.keyboard.type(' * 1');
  await page.keyboard.press('Shift+Enter');
  await settle(page);
  check(
    (await written()).text === `${text} * 1` &&
      (await field.evaluate(e => document.activeElement === e)),
    'Shift+Enter in it sends it at once, and it stays open'
  );
  const said = (await lines()).said;
  await page.keyboard.press('Enter');
  // At the end of the text the browser holds a new line as two breaks.
  check((await lines()).said > said, 'Enter in it starts a new line');
  await page.keyboard.press('Backspace');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace');
  await page.keyboard.press('Shift+Enter');
  await settle(page);
  check((await written()).text === text, 'and Shift+Enter sends it taken back');
  await leave();

  // Completion in a style's expression (ticket 2537), taken back after.
  const list = page.locator('.at-list');
  await field.focus();
  await page.keyboard.press(TO_END);
  await page.keyboard.type(' + normaliz');
  await settle(page, PAUSE_TIMERS_MS);
  check(
    (await list.locator('.at-item.chosen .at-name').textContent()) === 'normalize',
    "a function is listed in a style's expression"
  );
  await page.keyboard.press('Tab');
  await page.keyboard.type('@val');
  await settle(page, PAUSE_TIMERS_MS);
  await page.keyboard.press('Tab');
  await page.keyboard.type(')');
  await settle(page, PAUSE_TIMERS_MS);
  check(
    (await field.textContent())!.endsWith(' + normalize(@value)'),
    'and inserted with the caret between its parentheses'
  );
  await page.keyboard.press(TO_END);
  for (const _ of ' + normalize(@value)') await page.keyboard.press('Backspace');
  await settle(page, PAUSE_TIMERS_MS);
  check((await written()).text === text, 'the expression is as it was');
  await leave();

  // A pick, as the browser's color picker sends it.
  await field.locator('.style-color-chip').nth(1).click();
  await cell.locator(`.style-row[data-name="${name}"] .style-expr-picker`).evaluate(e => {
    (e as HTMLInputElement).value = '#ff00ff';
    e.dispatchEvent(new Event('input', { bubbles: true }));
    e.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle(page, PAUSE_TIMERS_MS);
  check(
    (await written()).text === text.replace('rgb(0.949, 0.714, 0.188)', 'rgb(1, 0, 1)'),
    'a color picked from a chip replaces that color alone'
  );
  const again = await lines();
  check(again.said === again.drawn, 'and the text is still laid out');
}

async function styleRowLine(page: Page, base: string): Promise<void> {
  console.log(
    '\n# A style row is one line; its expression opens below it and moves nothing beside it'
  );
  await open(page, base, 'poincare-disk');
  // The disk's field: the cell that colors a scalar field.
  const at = await page.evaluate(async () => {
    const { plot } = (
      window as unknown as {
        versieraExample: { plot: Promise<{ snapshot(): { cells: Record<string, unknown>[] } }> };
      }
    ).versieraExample;
    const all = (await plot).snapshot().cells.flatMap(c => (c.cells as (typeof c)[]) ?? [c]);
    return all.findIndex(
      c => (c.display as Record<string, unknown>)?.['scalar-field-color'] !== undefined
    );
  });
  const target = page.locator('.cells-editor .cell').nth(at);
  await target.locator('.cell-style-toggle').click({ force: true });
  await settle(page, PAUSE_TIMERS_MS);
  const name = 'scalar-field-opacity';
  const row = target.locator(`.style-row[data-name="${name}"]`);
  // Its card starts closed: open it.
  await row.evaluate(e => {
    const body = e.closest('.style-card-body') as HTMLElement | null;
    if (body?.hidden)
      (body.parentElement?.querySelector('.style-card-toggle') as HTMLElement).click();
  });
  await settle(page);
  await row.evaluate(e => e.scrollIntoView({ block: 'center' }));
  const fx = row.locator('.style-fx');
  /** Every row's left edge and width, and the top of those above this one. */
  const across = () =>
    target.locator('.style-row').evaluateAll((rows, own) => {
      const mine = rows.find(r => (r as HTMLElement).dataset.name === own)!.getBoundingClientRect();
      return rows
        .filter(r => (r as HTMLElement).offsetParent)
        .map(r => {
          const b = r.getBoundingClientRect();
          const top = b.top <= mine.top ? Math.round(b.top) : 'below';
          return `${(r as HTMLElement).dataset.name} ${Math.round(b.left)} ${Math.round(b.width)} ${top}`;
        })
        .join('\n');
    }, name);
  const line = await row.boundingBox();
  check(
    (await row.locator('.style-slider').isVisible()) && line !== null && line.height < 40,
    'a number is one line: its field, its slider and the mark'
  );
  const before = await across();
  await fx.click({ force: true });
  await settle(page);
  check(
    (await row.locator('.style-expr').isVisible()) &&
      !(await row.locator('.style-slider').isVisible()),
    'the mark opens the expression under the line'
  );
  await page.keyboard.press(TO_END);
  await page.keyboard.type(' * exp(-(x^2 + y^2)) + 0.000001 * x * y * x * y * x * y * x * y');
  await settle(page, PAUSE_TIMERS_MS);
  check(
    (await across()) === before,
    'a long expression moves no row sideways, nor any row above it'
  );
  // The first leaves the field, the second closes the panel (ticket 2671); its icon opens it again.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await target.locator('.cell-style-toggle').click({ force: true });
  await settle(page, PAUSE_TIMERS_MS);
  check(
    (await fx.getAttribute('aria-disabled')) === 'true',
    'holding an expression, the mark is locked'
  );
  await fx.click({ force: true });
  await settle(page);
  check(await row.locator('.style-expr').isVisible(), 'and pressing it keeps the expression');
  await row.locator('.style-expr-source').click();
  await page.keyboard.press(SELECT_ALL);
  await page.keyboard.type('0.8');
  await settle(page, PAUSE_TIMERS_MS);
  // The first leaves the field, the second closes the panel (ticket 2671); its icon opens it again.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await target.locator('.cell-style-toggle').click({ force: true });
  await settle(page, PAUSE_TIMERS_MS);
  check(
    await row.locator('.style-expr').isVisible(),
    'a plain number written in the expression keeps it open: only the mark goes back'
  );
  check(
    (await row.locator('.style-expr-source').evaluate(e => getComputedStyle(e).textAlign)) ===
      'left',
    'and its text starts at the left'
  );
  await fx.click({ force: true });
  await settle(page, PAUSE_TIMERS_MS);
  check(
    !(await row.locator('.style-expr').isVisible()) &&
      (await row.locator('.style-input').inputValue()) === '0.8' &&
      (await row.locator('.style-slider').inputValue()) === '0.8',
    'a number in it: the mark goes back to the field and the slider'
  );

  // A problem shown while the row has focus moves nothing.
  const color = target.locator('.style-row[data-name="scalar-field-contour-color"]');
  await color.evaluate(e => {
    const body = e.closest('.style-card-body') as HTMLElement | null;
    if (body?.hidden)
      (body.parentElement?.querySelector('.style-card-toggle') as HTMLElement).click();
  });
  await settle(page);
  await color.evaluate(e => e.scrollIntoView({ block: 'center' }));
  const tops = () =>
    target.locator('.style-row').evaluateAll(rows =>
      rows
        .filter(r => (r as HTMLElement).offsetParent)
        .map(r => Math.round(r.getBoundingClientRect().top))
        .join(',')
    );
  await color.locator('.style-input').click();
  await page.keyboard.press(SELECT_ALL);
  const still = await tops();
  await page.keyboard.type('@backgroundasdf');
  await settle(page, PAUSE_TIMERS_MS);
  check(
    (await color.locator('.style-note').isVisible()) && (await tops()) === still,
    'a problem shown while typing in a row moves no row'
  );
  await page.keyboard.press(SELECT_ALL);
  await page.keyboard.press('Backspace');
  await settle(page, PAUSE_TIMERS_MS);
}

async function warningsWhileEdited(page: Page, base: string): Promise<void> {
  console.log('\n# A warning shows while its cell is edited, and goes when it is left');
  await emptyEditor(page, base);
  await page.locator('.cells-editor .add-cell', { hasText: 'Add cell' }).click();
  await settle(page);
  await page.keyboard.type('abs := 2');
  await page.keyboard.press('Shift+Enter');
  await settle(page, PAUSE_TIMERS_MS);
  const warning = page.locator('.cells-editor .cell').last().locator('.cell-problems .diagnostic');
  check(
    (await warning.count()) === 1 && /this replaces/.test((await warning.textContent()) ?? ''),
    'a name that replaces a library function is said while the cell is edited'
  );
  await page.locator('.cells-editor .add-cell', { hasText: 'Add note' }).focus();
  await settle(page);
  check((await warning.count()) === 0, 'and not once the cell is left');
}

/** Ticket 1431: a problem's fixes are buttons, by mouse and by keyboard, and "Why?" a link. */
async function fixButtons(page: Page, base: string): Promise<void> {
  console.log('\n# A problem offers its fix as a button, and links to the rule');
  await emptyEditor(page, base);
  const cells = page.locator('.cells-editor .cell');
  const row = cells.first();
  const problem = row.locator('.cell-problems .diagnostic');
  const fixes = row.locator('.diagnostic-fix');
  const focused = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      return a instanceof HTMLTextAreaElement
        ? `${a.value.slice(0, a.selectionStart)}|${a.value.slice(a.selectionStart)}`
        : (a?.className ?? '');
    });
  /** The first cell holds `text`, sent, with its text box open. */
  const write = async (text: string) => {
    const formula = row.locator('.cell-formula.rendered');
    if (await formula.isVisible()) await formula.click();
    else await row.locator('textarea').click();
    await page.keyboard.press(SELECT_ALL);
    await page.keyboard.type(text);
    await page.keyboard.press('Shift+Enter');
    await fixes.first().waitFor();
    await settle(page);
  };
  await write('y = 2x');
  check((await fixes.allInnerTexts()).join() === 'Write 2 * x', 'the button says what it does');
  const why = problem.locator('a.diagnostic-why');
  check(
    /\/language\?s=/.test((await why.getAttribute('href')) ?? '') &&
      (await why.getAttribute('target')) === '_blank',
    '"Why?" links to the language reference, in a new tab'
  );
  await fixes.first().click();
  await settle(page);
  check((await focused()) === 'y = 2 * |x', 'a click makes it, with the caret after what it wrote');
  check((await problem.count()) === 0, 'and the problem is gone');

  await write('y = sin x^2');
  check((await fixes.count()) === 2, 'two ways out are two buttons');
  const size = page.viewportSize()!;
  for (const width of [size.width, 340]) {
    await page.setViewportSize({ ...size, width });
    await settle(page);
    const panel = await page.locator('.cells-editor').boundingBox();
    const right = await fixes.evaluateAll(all =>
      Math.max(...all.map(b => b.getBoundingClientRect().right))
    );
    check(
      panel !== null && right <= panel.x + panel.width,
      `${width}px: which stay inside the panel`
    );
  }
  await page.setViewportSize(size);
  await settle(page);
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await settle(page);
  check((await focused()) === 'diagnostic-fix', 'Tab goes from the text to "Why?" and the buttons');
  await page.keyboard.press('Enter');
  await settle(page);
  check((await focused()) === 'y = sin(x)^2|', 'Enter makes the second');

  // A warning shows only while its cell is edited: it stays on the way to its button.
  await write('y = max(x, 1');
  while (!(await focused()).includes('diagnostic')) await page.keyboard.press('Tab');
  if ((await focused()) !== 'diagnostic-fix') await page.keyboard.press('Tab');
  check((await focused()) === 'diagnostic-fix', "Tab reaches a warning's button");
  await page.keyboard.press('Space');
  await settle(page);
  check((await focused()) === 'y = max(x, 1)|', 'and Space makes its fix');
}

async function completion(page: Page, base: string): Promise<void> {
  console.log('\n# Completion lists the names in scope (tickets 2528, 2537)');
  await emptyEditor(page, base);
  const list = page.locator('.at-list');
  const chosen = () => list.locator('.at-item.chosen .at-name').textContent();
  const text = () => page.locator('.cells-editor .cell-input').last().inputValue();
  const type = async (keys: string) => {
    await page.keyboard.type(keys);
    await settle(page, PAUSE_TIMERS_MS);
  };
  const addCell = async () => {
    await page.locator('.cells-editor .add-cell', { hasText: 'Add cell' }).click();
    await settle(page);
  };
  await addCell();
  await type('speed := 3');
  check((await list.count()) === 0, 'a name being defined opens no list');
  await page.keyboard.press('Alt+Enter');
  await settle(page, PAUSE_TIMERS_MS);

  await type('y = sp');
  check((await chosen()) === 'speed', 'a definition is listed in another cell');
  check(
    (await list.locator('.at-item.chosen .at-value').textContent()) === '3',
    'with its value now'
  );
  await page.keyboard.press('Tab');
  await settle(page, PAUSE_TIMERS_MS);
  check((await text()) === 'y = speed', 'Tab inserts it');
  check((await list.count()) === 0, 'and the list closes');

  await type(' * besselj0');
  check((await chosen()) === 'besselj0', 'a function of the library is listed');
  await page.keyboard.press('Enter');
  await settle(page, PAUSE_TIMERS_MS);
  check((await text()) === 'y = speed * besselj0()', 'Enter inserts it with its parentheses');
  await type('x)');
  check((await text()) === 'y = speed * besselj0(x)', 'the caret is between them, ) is typed over');

  await type(' + pi');
  check((await list.count()) === 0, 'a name typed whole that nothing else matches opens no list');
  await page.keyboard.press('Alt+Enter');
  await settle(page, PAUSE_TIMERS_MS);

  await type('h(be) := be');
  check((await chosen()) === 'be', 'a name typed whole is chosen before longer ones');
  await page.keyboard.press('Enter');
  await settle(page, PAUSE_TIMERS_MS);
  check((await text()) === 'h(be) := be\n', 'and Enter there starts a new line');
  await page.keyboard.press('Alt+Enter');
  await settle(page, PAUSE_TIMERS_MS);

  await type('g(radius) := ra');
  check((await chosen()) === 'radius', 'a parameter is listed inside its function');
  await page.keyboard.press('Escape');
  await settle(page);
  check((await list.count()) === 0, 'Escape closes the list');
  check((await text()) === 'g(radius) := ra', 'and writes nothing');

  // A default in Plot settings takes an expression too.
  await page.locator(SETTINGS_BUTTON).click();
  await settle(page, PAUSE_TIMERS_MS);
  const width = page.locator('.plot-settings-kind .style-row[data-name="line-width"] .style-input');
  if (!(await width.isVisible()))
    for (const toggle of await page.locator('.plot-settings-kind .style-card-toggle').all())
      if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await width.click();
  await type('sp');
  check((await chosen()) === 'speed', "a definition is listed in a default of the plot's");
  await page.keyboard.press('Escape');
}

async function noteText(page: Page, base: string): Promise<void> {
  console.log('\n# A note is edited in its own place (ticket 2522)');
  // Not `open`, which takes the notes out.
  await page.goto(`${base}examples/poincare-disk`);
  const row = page.locator('.cells-editor .cell.is-note').first();
  const view = row.locator('.cell-note-view');
  const area = row.locator('textarea');
  await view.waitFor();
  await settle(page, PAUSE_TIMERS_MS);
  const before = (await view.boundingBox()) as Box;
  // The middle of a word in the first paragraph.
  const word = await view.evaluate(e => {
    const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
      const at = n.data.indexOf('geodesics');
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(n, at + 4);
      range.setEnd(n, at + 5);
      const b = range.getBoundingClientRect();
      return { x: b.left + 1, y: b.top + b.height / 2 };
    }
    return null;
  });
  if (word) await page.mouse.click(word.x, word.y);
  await settle(page);
  const opened = (await area.boundingBox()) as Box;
  check(
    opened.x === before.x && Math.abs(opened.y - before.y) < 1 && opened.width === before.width,
    'its text box has the left, top and width of the rendered note'
  );
  const fits = () => area.evaluate(e => e.scrollHeight <= e.clientHeight + 1 && e.scrollTop === 0);
  check(await fits(), `and all its text shows (${opened.height} px, rendered ${before.height})`);
  const caret = await area.evaluate(e => {
    const t = e as HTMLTextAreaElement;
    return t.value.slice(t.selectionStart - 4, t.selectionStart + 5);
  });
  check(caret === 'geodesics', `the caret is where the click was (${caret})`);
  const chips = (await row.locator('.cell-actions').boundingBox()) as Box;
  check(chips.y + chips.height <= opened.y + 6, 'delete is above the first line, not on it');
  await page.keyboard.type('some more words, enough of them to wrap over to another line. ');
  await settle(page);
  check(
    (await fits()) && ((await area.boundingBox()) as Box).height > opened.height,
    'it grows as it is typed in'
  );
  await page.keyboard.press('Escape');
  await settle(page);
  check(await view.isVisible(), 'Escape renders it');
  await view.click();
  await settle(page);
  const text = await area.inputValue();
  await page.keyboard.press('Shift+Enter');
  await settle(page);
  check(
    (await view.isVisible()) && !(await area.isVisible()),
    'Shift+Enter renders it too, as in a statement'
  );
  await view.click();
  await settle(page);
  check((await area.inputValue()) === text, 'and adds no line break');
  await page.keyboard.press('Escape');
}

async function pressOnThePlot(page: Page, base: string): Promise<void> {
  console.log('\n# A press on the plot leaves the cell being edited (ticket 2521)');
  await open(page, base, 'circular-motion');
  const row = page.locator('.cells-editor .cell:has(.cell-formula.rendered)').first();
  const canvas = (await page.locator('.viewer canvas').first().boundingBox()) as Box;
  const at = { x: canvas.x + canvas.width * 0.3, y: canvas.y + canvas.height * 0.3 };
  const inText = () => page.evaluate(() => document.activeElement instanceof HTMLTextAreaElement);
  for (const what of ['click', 'drag'] as const) {
    await row.locator('.cell-formula.rendered').click();
    await settle(page);
    const was = await inText();
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    // Off the plot, over the editor's text.
    if (what === 'drag') await page.mouse.move(60, at.y + 80, { steps: 5 });
    await page.mouse.up();
    await settle(page);
    check(was && !(await inText()), `a ${what} on the plot closes the cell`);
  }
  const selected = await page.evaluate(() => String(document.getSelection()));
  check(selected === '', 'and the drag selects no text');
}

async function escapeFromAnError(page: Page, base: string): Promise<void> {
  console.log('\n# Escape leaves a statement that has an error (ticket 1392)');
  await open(page, base, 'sine-wave');
  const row = page.locator('.cells-editor .cell').first();
  const formula = row.locator('.cell-formula.rendered');
  if (await formula.isVisible()) await formula.click();
  else await row.locator('textarea').click();
  await page.keyboard.press(SELECT_ALL);
  await page.keyboard.type('y = foo(x)');
  await settle(page, PAUSE_TIMERS_MS);
  // The row itself may change height as typing ends and its problems
  // settle in place (ticket 0618, as on Tab); the source must not move.
  const field = row.locator('.cell-field');
  const before = await field.boundingBox();
  await page.keyboard.press('Escape');
  await settle(page);
  const focus = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      return a instanceof HTMLTextAreaElement ? 'textarea' : (a?.className ?? '');
    });
  check((await focus()).includes('cell-field closed'), 'Escape moves focus to the closed source');
  check(same(before, await field.boundingBox()), 'and the source does not move');
  check(
    await row.locator('.cell-problems .diagnostic.error').isVisible(),
    'the error stays shown under the row'
  );
  await page.keyboard.press('Enter');
  await settle(page);
  check((await focus()) === 'textarea', 'Enter reopens the text box');
  const caret = await row
    .locator('textarea')
    .evaluate(
      a => (a as HTMLTextAreaElement).selectionStart === (a as HTMLTextAreaElement).value.length
    );
  check(caret, 'with the caret at the end');
}

async function severalLines(page: Page, base: string): Promise<void> {
  console.log('\n# A statement over several lines (ticket 2869)');
  await open(page, base, 'sine-wave');
  const rows = page.locator('.cells-editor .cell');
  const count = await rows.count();
  await page.locator('.cells-editor .add-cell', { hasText: 'Add cell' }).click();
  await settle(page);
  const row = page.locator('.cells-editor .cell:focus-within');
  const area = row.locator('textarea');
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
    await settle(page);
  };
  await page.keyboard.type('y = max(');
  await press('Escape', 'Enter');
  const line = (await area.boundingBox())!.height;
  await press('Enter');
  await page.keyboard.type('x,');
  await press('Enter');
  await page.keyboard.type('-x)');
  await settle(page);
  const text = 'y = max(\n  x,\n  -x)';
  check((await area.inputValue()) === text, 'Enter starts a line, indented after a bracket');
  check((await rows.count()) === count + 1, 'and adds no cell');
  const height = (await area.boundingBox())!.height;
  check(height > 2.5 * (line - 14), `the box grows with it (${line} → ${height} px)`);
  await press('Enter');
  await press('ControlOrMeta+z');
  check((await area.inputValue()) === text, 'undo takes a new line back');
  await press('Enter', 'Enter');
  // Its row, once the focus has left the text.
  const id = await row.getAttribute('data-cell-id');
  const cell = page.locator(`.cells-editor .cell[data-cell-id="${id}"]`);
  await press('Escape');
  check(await cell.locator('.cell-formula.rendered').isVisible(), 'left, it is typeset');
  check(
    (await cell.locator('textarea').inputValue()) === text,
    'its lines are kept, and empty ones at its end are not'
  );
}

async function altEnterAddsACell(page: Page, base: string): Promise<void> {
  console.log('\n# Alt+Enter adds a cell below, from any row (ticket 1393)');
  await open(page, base, 'sine-wave');
  const rows = page.locator('.cells-editor .cell');
  /** Alt+Enter on `target`: a new empty cell right below `index`, its text box focused. */
  const altEnter = async (target: ReturnType<Page['locator']>, index: number, what: string) => {
    // Focus first: a blank row left by it is removed (ticket 2544).
    await target.focus();
    await settle(page);
    const before = await rows.count();
    await page.keyboard.press('Alt+Enter');
    await settle(page);
    const focused = await page.evaluate(() => {
      const a = document.activeElement;
      const li = a?.closest('.cells-editor .cell');
      const all = [...document.querySelectorAll('.cells-editor .cell')];
      return {
        row: li ? all.indexOf(li) : -1,
        empty: a instanceof HTMLTextAreaElement && a.value === '',
      };
    });
    check(
      (await rows.count()) === before + 1 && focused.row === index + 1 && focused.empty,
      `Alt+Enter on ${what} adds an empty cell below and focuses it`
    );
  };
  const first = rows.first();
  const formula = first.locator('.cell-formula.rendered');
  await altEnter(
    (await formula.isVisible()) ? formula : first.locator('textarea'),
    0,
    'a statement'
  );
  await altEnter(first.locator('.cell-kind'), 0, 'the kind icon');
  // Each new row gets text: one left blank would be removed.
  await page.keyboard.type('y = 2 * x');
  await altEnter(rows.nth(1).locator('textarea'), 1, 'a statement being edited');
  // A statement with an error, closed by Escape (ticket 1392).
  await page.keyboard.type('y = foo(x)');
  await settle(page, PAUSE_TIMERS_MS);
  await page.keyboard.press('Escape');
  await settle(page);
  await altEnter(rows.nth(2).locator('.cell-field.closed'), 2, 'a closed source');
  // A note: Enter is a line break, Alt+Enter a new cell. The blank row is
  // left first: a click on "Add note" with it open removes it, the button
  // moves from under the pointer, and the click is lost (ticket 2553).
  await first.locator('.cell-kind').focus();
  await settle(page);
  // Focused by keyboard, the icon's tip is open and can cover the button below; Escape hides it.
  await page.keyboard.press('Escape');
  await settle(page);
  await page.locator('.cells-editor .add-cell', { hasText: 'Add note' }).click();
  await settle(page);
  // The note goes below the selected row, and its text box has focus. By
  // index: the next Alt+Enter adds a row after the note.
  const at = await page.evaluate(() =>
    [...document.querySelectorAll('.cells-editor .cell')].indexOf(
      document.activeElement?.closest('.cells-editor .cell') as Element
    )
  );
  const note = rows.nth(at);
  const count = await rows.count();
  await page.keyboard.type('one');
  await page.keyboard.press('Enter');
  await page.keyboard.type('two');
  await settle(page);
  check(
    at >= 0 &&
      (await note.locator('textarea').inputValue()) === 'one\ntwo' &&
      (await rows.count()) === count,
    'Enter in a note is a line break'
  );
  await altEnter(note.locator('textarea'), at, 'a note being edited');
  await altEnter(note.locator('.cell-note-view'), at, 'a rendered note');
}

async function arrowsBetweenRows(page: Page, base: string): Promise<void> {
  console.log('\n# With no text box open, ↑ and ↓ move between rows (ticket 1394)');
  // A statement (0), a shader (1), statements 2 and 3.
  await open(page, base, 'pick-fields');
  const rows = page.locator('.cells-editor .cell');
  // A rendered note at the end (4).
  await page.locator('.cells-editor .add-cell', { hasText: 'Add note' }).click();
  await page.keyboard.type('a *note*');
  await page.keyboard.press('Escape');
  // Row 2 left in error, its source closed by Escape.
  await rows.nth(2).locator('.cell-formula.rendered').click();
  await page.keyboard.press(SELECT_ALL);
  await page.keyboard.type('y = foo(x)');
  await settle(page, PAUSE_TIMERS_MS);
  await page.keyboard.press('Escape');
  await settle(page);
  /** The focused row's index and what in it has focus. */
  const where = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      const all = [...document.querySelectorAll('.cells-editor .cell')];
      const li = a?.closest('.cells-editor .cell');
      const what =
        a instanceof HTMLTextAreaElement
          ? a.classList.contains('cell-shader')
            ? 'shader'
            : 'textarea'
          : a?.classList.contains('cell-formula')
            ? 'formula'
            : a?.classList.contains('cell-field')
              ? 'closed source'
              : a?.classList.contains('cell-note-view')
                ? 'note'
                : (a?.className ?? '');
      return `${li ? all.indexOf(li) : -1} ${what}`;
    });
  const press = async (key: string) => {
    await page.keyboard.press(key);
    await settle(page);
  };
  // Escape in row 3, then ↑ ↓ ↑.
  await rows.nth(3).locator('.cell-formula.rendered').click();
  await page.keyboard.press('Escape');
  await settle(page);
  check((await where()) === '3 formula', `Escape closes row 3: ${await where()}`);
  await press('ArrowUp');
  check(
    (await where()) === '2 closed source',
    `↑ lands on row 2's closed source: ${await where()}`
  );
  await press('ArrowDown');
  check((await where()) === '3 formula', `↓ lands on row 3's statement: ${await where()}`);
  await press('ArrowUp');
  check((await where()) === '2 closed source', `↑ goes back to row 2: ${await where()}`);
  await press('ArrowUp');
  check((await where()) === '1 closed source', `↑ selects the shader: ${await where()}`);
  await press('ArrowUp');
  check((await where()) === '0 formula', `and ↑ goes on past it: ${await where()}`);
  // Ticket 2523: j and k, and Escape in two steps.
  const shader = rows.nth(1).locator('textarea');
  const text = await shader.inputValue();
  await press('j');
  check((await where()) === '1 closed source', `j selects the shader: ${await where()}`);
  await press('j');
  check((await where()) === '2 closed source', `j goes on to row 2: ${await where()}`);
  await press('k');
  check(
    (await where()) === '1 closed source' && (await shader.inputValue()) === text,
    `k goes back, and neither is typed: ${await where()}`
  );
  await press('Enter');
  check((await where()) === '1 shader', `Enter opens the shader: ${await where()}`);
  await press(TO_START);
  await press('ArrowDown');
  check((await where()) === '1 shader', `inside it ↓ moves the caret: ${await where()}`);
  await press(TO_END);
  await press('j');
  check((await shader.inputValue()) === `${text}j`, 'and j is typed');
  await press('Backspace');
  await press('ArrowDown');
  check((await where()) === '2 closed source', `↓ at its end goes on to row 2: ${await where()}`);
  await shader.click();
  await press('Escape');
  check((await where()) === '1 closed source', `Escape closes the shader: ${await where()}`);
  await press('Escape');
  check((await where()).startsWith('-1 '), `and Escape again deselects it: ${await where()}`);
  await rows.nth(3).locator('.cell-delete').focus();
  await press('Escape');
  check((await where()) === '3 formula', `Escape on a button selects its row: ${await where()}`);
  await press('Escape');
  check((await where()).startsWith('-1 '), `and deselects it: ${await where()}`);
  await rows.nth(4).locator('.cell-note-view').focus();
  await press('ArrowDown');
  check((await where()) === '4 note', `↓ on the last row does nothing: ${await where()}`);
  await press('ArrowUp');
  check((await where()) === '3 formula', `↑ from the note lands on row 3: ${await where()}`);
  // Alt+↑ on a closed row moves it, as on the kind icon (ticket 0421).
  await rows.nth(4).locator('.cell-note-view').focus();
  const id = await rows.nth(4).getAttribute('data-cell-id');
  await press('Alt+ArrowUp');
  check(
    (await rows.nth(3).getAttribute('data-cell-id')) === id && (await where()) === '3 note',
    `Alt+↑ moves the note up and it keeps focus: ${await where()}`
  );
}

async function inserterAtTheCenter(page: Page, base: string): Promise<void> {
  console.log('\n# The + cell buttons open only at the center of an edge (ticket 2791)');
  await open(page, base, 'pick-fields');
  const rows = page.locator('.cells-editor .cell');
  const inserter = page.locator('.cells-editor .cell-inserter');
  const buttons = inserter.locator('.cell-inserter-buttons');
  const view = (await page.locator('.cells-editor').boundingBox())!;
  const row = (await rows.nth(1).boundingBox())!;
  const center = view.x + view.width / 2;
  const edge = row.y + row.height - 2;
  /** Rest the pointer on the row's bottom edge at `x`, past the opening pause. */
  const rest = async (x: number) => {
    await page.mouse.move(x, row.y + row.height / 2);
    await page.mouse.move(x, edge, { steps: 3 });
    await page.waitForTimeout(500);
  };
  for (const dx of [-80, 80]) {
    await rest(center + dx);
    check(!(await inserter.isVisible()), `${dx} px from the center: nothing opens`);
  }
  // Ticket 2805: the line at once, the buttons after a pause, and both gone at once.
  const shown = () =>
    page.evaluate(() => {
      const on = (s: string) => document.querySelector(s)!.getClientRects().length > 0;
      return `${on('.cell-inserter') ? 'line' : ''} ${on('.cell-inserter-buttons') ? 'buttons' : ''}`.trim();
    });
  // The two moves and the reads in the page: a test's own round trips take longer than the pause.
  const sequence = await page.evaluate(
    async ([x, middle, y]) => {
      const on = (s: string) => document.querySelector(s)!.getClientRects().length > 0;
      const state = () => [on('.cell-inserter'), on('.cell-inserter-buttons')].map(Number).join('');
      const move = (at: number) =>
        document.elementFromPoint(x, at)!.dispatchEvent(
          new PointerEvent('pointermove', {
            bubbles: true,
            clientX: x,
            clientY: at,
            pointerType: 'mouse',
          })
        );
      move(y);
      const entered = state();
      move(middle);
      const left = state();
      return `${entered} ${left}`;
    },
    [center, row.y + row.height / 2, edge] as const
  );
  check(sequence === '10 00', `the line shows and hides at once, without buttons: ${sequence}`);
  await rest(center + 25);
  check((await shown()) === 'line buttons', 'near the center: the buttons open');
  const box = (await buttons.boundingBox())!;
  check(
    Math.abs(box.x + box.width / 2 - center) <= 1,
    `centered on the edge (${(box.x + box.width / 2 - center).toFixed(1)} px off)`
  );
  await page.mouse.move(center + 80, edge - 8, { steps: 6 });
  await page.mouse.move(view.x + view.width * 0.9, edge, { steps: 6 });
  check(!(await inserter.isVisible()), 'they close when the pointer leaves along the edge');
  const before = await rows.count();
  await rest(center);
  await buttons.locator('button', { hasText: '+ cell' }).click();
  await settle(page);
  check(
    (await rows.count()) === before + 1 &&
      (await rows.nth(2).evaluate(el => el.contains(document.activeElement))),
    '+ cell is reached from the center, and adds a focused row under the edge'
  );
}

async function actionsWhileEditing(page: Page, base: string): Promise<void> {
  console.log('\n# A row action works while a text is edited, and stays in place (ticket 2796)');
  await open(page, base, 'pick-fields');
  await page.locator('.cells-editor .add-cell').first().click();
  await page.keyboard.type('y = sin(b * x)');
  await page.keyboard.press('Alt+Enter');
  await page.keyboard.type('b := 2');
  await settle(page, PAUSE_TIMERS_MS);
  await page.keyboard.press('Escape');
  await settle(page);
  const rows = page.locator('.cells-editor .cell');
  const count = await rows.count();
  const curve = rows.nth(count - 2);
  const row = rows.nth(count - 1);
  const toggle = row.locator('.cell-style-toggle');
  const slider = row.locator('.cell-style');
  /** A press as a hand makes it: the button is down long enough for a render. */
  const press = async (at: { x: number; y: number }) => {
    await page.mouse.move(at.x, at.y, { steps: 3 });
    await page.mouse.down();
    await page.waitForTimeout(60);
    await page.mouse.up();
    await settle(page);
  };
  const place = async (part: number) => {
    const b = (await toggle.boundingBox())!;
    return { x: b.x + b.width / 2, y: b.y + b.height * part };
  };
  const constant = async () => {
    if (await slider.isVisible()) await toggle.click({ force: true });
    await page.keyboard.press('Escape');
    await settle(page);
  };
  await row.hover({ position: { x: 90, y: 14 } });
  const hovered = await place(0);
  for (const part of [0.1, 0.5, 0.9]) {
    await constant();
    await row.locator('.cell-formula').click();
    await settle(page);
    const focused = await place(0);
    check(
      focused.x === hovered.x && focused.y === hovered.y,
      `the actions are where they are on hover while the text is edited (${focused.y - hovered.y} px off)`
    );
    await press(await place(part));
    check(
      await slider.isVisible(),
      `pressed ${part * 100}% down the button: the settings of b open`
    );
  }
  // The row above closes up when it loses the focus, and this one moves.
  for (const part of [0.1, 0.5, 0.9]) {
    await constant();
    await curve.locator('.cell-formula').click();
    await settle(page);
    await row.hover({ position: { x: 90, y: 30 } });
    await press(await place(part));
    check(
      await slider.isVisible(),
      `the row above edited, pressed ${part * 100}% down the button: the settings of b open`
    );
  }
  await constant();
  await curve.locator('.cell-formula').click();
  await settle(page);
  const box = (await row.boundingBox())!;
  await press({ x: box.x + 90, y: box.y + box.height - 10 });
  check(
    await row.locator('.cell-input').evaluate(el => el === document.activeElement),
    'the row above edited, the statement pressed: it opens'
  );
}

async function sliderRow(page: Page, base: string): Promise<void> {
  console.log("\n# A slider's min, max and step are in its row's settings (tickets 2235, 2861)");
  await open(page, base, 'beats');
  // By its id: the row is the same one once it is a statement, with no slider.
  const id = await page
    .locator('.cells-editor .cell')
    .filter({ has: page.locator('.slider-range') })
    .first()
    .getAttribute('data-cell-id');
  const row = page.locator(`.cells-editor .cell[data-cell-id="${id}"]`);
  const panel = row.locator('.cell-style');
  const min = row.locator('.slider-bound').first();
  const toggle = row.locator('.cell-style-toggle');
  check(
    (await row.locator('.slider-readout').count()) === 0,
    'no readout: the statement shows the value'
  );
  check((await row.locator('.slider-toggle').count()) === 0, 'no slider button');
  check(!(await panel.isVisible()), 'at rest: no min, max or step');
  await row.locator('.cell-formula.rendered').click();
  await settle(page);
  check(!(await panel.isVisible()), 'the source open: still none');
  await toggle.click({ force: true });
  await settle(page);
  check(await min.isVisible(), 'the settings button shows them');
  const kind = row.locator('.settings-kind');
  check((await kind.inputValue()) === 'slider', 'and says the cell is a slider');
  await min.click();
  await page.keyboard.press(SELECT_ALL);
  await page.keyboard.type('-1');
  await page.keyboard.press('Tab');
  await settle(page);
  check((await min.inputValue()) === '-1', `the typed min is kept: ${await min.inputValue()}`);
  // A mouse drag on the slider leaves the panel as it is.
  const box = (await row.locator('.slider-range').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await settle(page);
  check(await min.isVisible(), 'a drag on the slider leaves them');
  await kind.selectOption('statement');
  await settle(page);
  const ranges = await row.locator('.slider-range').count();
  check(
    ranges === 0 && !(await min.isVisible()),
    `Statement: no slider, and no slider fields (${ranges} slider, ${await kind.inputValue()})`
  );
  check(await row.locator('.settings-panel [aria-label="Editable"]').isVisible(), 'Editable stays');
  await kind.selectOption('slider');
  await settle(page);
  check(await min.isVisible(), 'Slider again: its fields are back');
  await toggle.click({ force: true });
  await settle(page);
  check(!(await panel.isVisible()), 'the button closes the panel');
  await logSlider(page, base);
}

async function logSlider(page: Page, base: string): Promise<void> {
  console.log('\n# A logarithmic slider: its travel, its keys and its scale (tickets 2855, 2857)');
  await open(page, base, 'quasirandom-sequences'); // N, 1 to 10000 in whole steps
  const row = page
    .locator('.cells-editor .cell')
    .filter({ has: page.locator('.slider-range') })
    .first();
  const range = row.locator('.slider-range');
  await range.scrollIntoViewIfNeeded();
  const box = (await range.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await settle(page);
  const said = () => range.getAttribute('aria-valuetext');
  const middle = Number(await said());
  check(middle > 80 && middle < 125, `the middle is about 100: ${middle}`);
  const keyed = async (key: string, to: string) => {
    await page.keyboard.press(key);
    const now = await said();
    check(now === to, `${key}: ${now}`);
  };
  await keyed('Home', '1');
  await keyed('ArrowRight', '2');
  await keyed('ArrowRight', '3');
  await keyed('ArrowLeft', '2');
  await keyed('End', '10000');
  await row.locator('.cell-style-toggle').click({ force: true });
  await settle(page);
  const scale = row.locator('.slider-scale');
  check((await scale.inputValue()) === 'log', 'its scale says Log');
  await scale.selectOption('');
  await settle(page);
  check(
    (await range.getAttribute('max')) === '10000' && (await said()) === null,
    'Linear: the slider is linear, over the same range'
  );
  // Ticket 2857: ƒ takes a written function, which the plot inverts.
  await row.locator('.slider-fx').click();
  await page.keyboard.type('N^(1/3)');
  await page.keyboard.press('Tab');
  await settle(page);
  check((await said()) !== null, 'a written function scales the slider');
  const at = (await range.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await settle(page);
  const cubed = Number(await said());
  check(
    cubed > 1100 && cubed < 1500,
    `the middle of the cube root's travel is about 1300: ${cubed}`
  );
}

async function deleteKeys(page: Page, base: string): Promise<void> {
  console.log('\n# Backspace and Delete remove a closed or empty row (ticket 1961)');
  await open(page, base, 'definitions-across-cells');
  const rows = page.locator('.cells-editor .cell');
  const ids = () => rows.evaluateAll(els => els.map(e => (e as HTMLElement).dataset.cellId));
  /** The focused row's id, and whether its focus is in an open text box. */
  const where = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      const li = a?.closest('.cells-editor .cell') as HTMLElement | null;
      const open = a instanceof HTMLTextAreaElement && !a.readOnly;
      return `${li?.dataset.cellId ?? a?.textContent?.trim()} ${open ? 'open' : 'closed'}`;
    });
  const press = async (key: string) => {
    await page.keyboard.press(key);
    await settle(page);
  };
  const start = await ids();
  check(start.length >= 3, `the example has three rows or more: ${start.length}`);
  // Close row 1, then Delete: it goes, and the focus is on the next row, closed.
  const second = rows.nth(1);
  const formula = second.locator('.cell-formula.rendered');
  if (await formula.isVisible()) await formula.click();
  else await second.locator('textarea').click();
  await press('Escape');
  // Ticket 2692: each asks first, and only Enter (or a click) deletes.
  const popup = page.locator('.delete-popup');
  await press('Delete');
  check((await popup.count()) === 1, 'Delete on a closed row asks');
  for (let i = 0; i < 3; i++) await press('Backspace');
  check((await ids()).length === start.length, 'more Backspaces delete nothing');
  await press('Escape');
  check((await popup.count()) === 0, 'Escape keeps the row');
  await press('Delete');
  await press('Enter');
  let now = await ids();
  check(
    now.length === start.length - 1 && !now.includes(start[1]),
    `Delete on a closed row removes it: ${now.join(', ')}`
  );
  check((await where()) === `${start[2]} closed`, `and focuses the row below: ${await where()}`);
  check(await page.locator('button', { hasText: 'Undo' }).first().isVisible(), 'with Undo offered');
  // Backspace: that row goes too, and the focus is on the row above.
  await press('Backspace');
  await press('Enter');
  now = await ids();
  check(!now.includes(start[2]), `Backspace on a closed row removes it: ${now.join(', ')}`);
  check((await where()) === `${start[0]} closed`, `and focuses the row above: ${await where()}`);
  // A new empty cell: Backspace removes it and opens the row above.
  await page.locator('.cells-editor .add-cell', { hasText: 'Add cell' }).click();
  await settle(page);
  const before = (await ids()).length;
  check((await where()) === `${(await ids())[1]} open`, 'a new cell goes below the selected row');
  await page.keyboard.type('ab');
  // Held: each `down` after the first repeats.
  for (let i = 0; i < 6; i++) await page.keyboard.down('Backspace');
  await page.keyboard.up('Backspace');
  await settle(page);
  check(
    (await ids()).length === before && (await popup.count()) === 0,
    'Backspace held empties the text and stops there'
  );
  await press('Backspace');
  await press('Enter');
  check((await ids()).length === before - 1, 'Backspace in an empty cell removes it');
  check((await where()) === `${start[0]} open`, `and opens the row above: ${await where()}`);
  // In text that is not empty, Backspace edits it.
  await press('Backspace');
  check((await ids()).length === before - 1, 'in a non-empty text box Backspace edits text');
  // Ticket 2688: with a row open, a note goes below it, by the button and by the key.
  const noteAt = () =>
    rows.evaluateAll(els => els.findIndex(e => e.contains(document.activeElement)));
  await page.locator('.cells-editor .cell-adders .add-cell', { hasText: 'Add note' }).click();
  await settle(page);
  check((await noteAt()) === 1, `+ Add note adds below the open row: ${await noteAt()}`);
  await page.keyboard.type('One');
  await press('Alt+Shift+Enter');
  check((await noteAt()) === 2, `Alt+Shift+Enter adds a note below a row: ${await noteAt()}`);
  // Ticket 2805: with the focus on nothing, as after a click on a drawing, `j`
  // and `k` go on from where the deleted row was.
  for (const [key, side] of [
    ['j', 1],
    ['k', -1],
  ] as const) {
    await open(page, base, 'implicit-slider');
    const all = await ids();
    await rows.nth(1).locator('.cell-kind').focus();
    await settle(page);
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await press('Delete');
    await press('Enter');
    check(!(await ids()).includes(all[1]), 'Delete with the focus on nothing removes the cell');
    await press(key);
    check(
      (await where()) === `${all[1 + side]} closed`,
      `${key} goes on from where it was: ${await where()}, of ${all.join(', ')}`
    );
  }
  // And a blank cell left for the page goes, and `k` is on the one above it.
  await page.locator('.cells-editor .add-cell', { hasText: 'Add cell' }).click();
  await settle(page);
  const added = (await where()).split(' ')[0];
  const above = (await ids())[(await ids()).indexOf(added) - 1];
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await settle(page);
  check(!(await ids()).includes(added), 'a blank cell goes when the focus leaves it');
  await press('k');
  check((await where()) === `${above} closed`, `and k goes to the row above it: ${await where()}`);
}

/** A guide figure's rows, as their statements. */
async function figureRows(page: Page, slug: string): Promise<string[]> {
  return page
    .locator(`.guide-figure[data-figure="${slug}"] .cells-editor .cell textarea`)
    .evaluateAll(areas => areas.map(a => (a as HTMLTextAreaElement).value));
}

/** The guide's figures that have an editor and a plot now. */
async function mountedFigures(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      (window as unknown as { versieraGuide?: { mounted(): string[] } }).versieraGuide?.mounted() ??
      []
  );
}

/** Replace row `index`'s statement in figure `slug` with `text`, and leave it. */
async function retype(page: Page, slug: string, index: number, text: string): Promise<void> {
  const figure = page.locator(`.guide-figure[data-figure="${slug}"]`);
  const row = figure.locator('.cells-editor .cell').nth(index);
  const formula = row.locator('.cell-formula.rendered');
  if (await formula.isVisible()) await formula.click();
  else await row.locator('textarea').click();
  await page.keyboard.press(SELECT_ALL);
  await page.keyboard.type(text);
  await figure.locator('.cells-editor .add-cell', { hasText: 'Add note' }).focus();
  await settle(page, PAUSE_TIMERS_MS);
}

async function guideFigures(page: Page, base: string): Promise<void> {
  console.log('\n# A guide figure is its plot with the editor under it (ticket 2111)');
  await page.goto(`${base}guide/first-plot`);
  const first = 'first-plot-point';
  const second = 'first-plot-name';
  const figure = (slug: string) => page.locator(`.guide-figure[data-figure="${slug}"]`);
  const canvas = figure(first).locator('.viewer canvas');
  // A figure has a plot only near the viewport (G4), and this one is a
  // few steps into the lesson.
  await showFigure(figure(first));
  await canvas.waitFor();
  await settle(page, PAUSE_TIMERS_MS);
  check(
    await page.evaluate(() => !('versieraExample' in window)),
    'a guide page sets no window.versieraExample'
  );
  const bar = figure(first).locator('.mode-bar');
  check(
    (await bar.locator('.open-in-editor').isVisible()) &&
      (await bar.locator('.more-button').count()) === 0 &&
      (await bar.locator('.settings-button').count()) === 0,
    'the bar has Open in editor, and no ⋯ menu and no Plot settings (ticket 2524)'
  );
  check(!(await bar.locator('.reset').isVisible()), 'an unedited figure shows no Reset');
  // The next figure, mounted: its rows now, to compare after the edits.
  const visit = async (slug: string) => {
    await figure(slug).scrollIntoViewIfNeeded();
    await figure(slug).locator('.cells-editor .cell').first().waitFor();
    await settle(page);
  };
  await visit(second);
  const otherBefore = await figureRows(page, second);
  await visit(first);

  // The plot is above the editor, which grows under it (G9).
  const plotAt = await canvas.boundingBox();
  const paneAt = await figure(first).locator('.editor-pane').boundingBox();
  check(
    plotAt !== null && paneAt !== null && plotAt.y + plotAt.height <= paneAt.y,
    'the plot is above the editor'
  );
  // An edit redraws the plot; an undefined name is shown on its cell.
  const before = await canvas.screenshot();
  await retype(page, first, 0, 'y = a * sin(2 * x)');
  check(!before.equals(await canvas.screenshot()), 'an edit redraws the curve');
  check(await bar.locator('.reset').isVisible(), 'an edited figure shows Reset');
  await retype(page, first, 0, 'y = a * sin(q * x)');
  check(
    await figure(first)
      .locator('.cell')
      .first()
      .locator('.cell-problems .diagnostic.error')
      .isVisible(),
    'an undefined name shows its problem on the cell'
  );
  const pane = figure(first).locator('.editor-pane');
  check(
    same(plotAt, await canvas.boundingBox()) &&
      (await pane.evaluate(e => e.scrollHeight <= e.clientHeight + 1)),
    'the plot stays put while the editor grows, and the editor never scrolls inside'
  );
  await retype(page, first, 0, 'y = a * sin(2 * x)');

  // Cells | JSON: an edit in one face shows in the other.
  await figure(first).locator('.mode-bar button', { hasText: 'JSON' }).click();
  const json = figure(first).locator('.json-pane textarea');
  check(
    (await json.inputValue()).includes('sin(2 * x)'),
    'the JSON shows the edit made in the cells'
  );
  await json.fill((await json.inputValue()).replace('a := 2', 'a := 0.5'));
  await settle(page, PAUSE_TIMERS_MS);
  await figure(first).locator('.mode-bar button', { hasText: 'Cells' }).click();
  await settle(page);
  check(
    (await figureRows(page, first)).includes('a := 0.5'),
    'the cells show the edit made in the JSON'
  );
  await visit(second);
  const otherAfter = await figureRows(page, second);
  check(
    otherBefore.length > 0 &&
      JSON.stringify(otherAfter) === JSON.stringify(otherBefore) &&
      (await figure(second).locator('.cells-host').isVisible()),
    'the next figure keeps its own cells and face'
  );

  // Scrolled away and back, the figure keeps the edit and its height.
  await visit(first);
  const height = (await figure(first).boundingBox())?.height ?? 0;
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForFunction(
    s =>
      !(window as unknown as { versieraGuide: { mounted(): string[] } }).versieraGuide
        .mounted()
        .includes(s),
    first
  );
  const away = (await figure(first).boundingBox())?.height ?? 0;
  check(Math.abs(away - height) < 1, `an unmounted figure keeps its height: ${height} → ${away}`);
  await showFigure(figure(first));
  await figure(first).locator('.cells-editor .cell').first().waitFor();
  await settle(page, PAUSE_TIMERS_MS);
  check((await figureRows(page, first)).includes('a := 0.5'), 'back on screen, the edit is kept');
  await figure(first).locator('.mode-bar .reset').click();
  await settle(page);
  check(
    (await figureRows(page, first)).includes('a := 2'),
    'Reset returns to the figure as written'
  );
  check(!(await bar.locator('.reset').isVisible()), 'and hides itself again');

  // The page with the most figures mounts only those near the viewport.
  const longest = readdirSync(join(docsDir, 'guide'))
    .filter(f => f.endsWith('.md') && f !== 'README.md')
    .map(f => ({
      slug: f.slice(0, -3),
      n: readFileSync(join(docsDir, 'guide', f), 'utf8').split('```json id=').length - 1,
    }))
    .sort((x, y) => y.n - x.n)[0].slug;
  await page.goto(`${base}guide/${longest}`);
  await page.locator('.guide-figure .viewer canvas').first().waitFor();
  const all = await page.locator('.guide-figure').count();
  let most = 0;
  for (let i = 0; i < all; i++) {
    await page.locator('.guide-figure').nth(i).scrollIntoViewIfNeeded();
    // Mounting follows the IntersectionObserver, which reports by the next frame.
    await frames(page, 2);
    most = Math.max(most, (await mountedFigures(page)).length);
  }
  // A page has at most eight figures (the guide's budget); six is enough to
  // show that those far from the viewport are not mounted.
  check(all >= 6 && most <= 4, `${all} figures, at most ${most} mounted at once`);
}

/**
 * The top and the end of an example page (ticket 2524): one toolbar of
 * buttons on the cells, its ⋯ menu by keyboard, Plot settings in place
 * of the cell list and back to the list where it was, Edited and the
 * leave dialog, and what the example uses after the cells.
 */
async function exampleHeader(page: Page, base: string): Promise<void> {
  console.log('\n# The example page header (ticket 2524)');
  const slug = 'witch-of-agnesi';
  await page.goto(`${base}examples/${slug}`);
  await page.waitForFunction(
    s => (window as unknown as { versieraExample?: { slug: string } }).versieraExample?.slug === s,
    slug
  );
  await settle(page, PAUSE_TIMERS_MS);
  const pane = page.locator('.editor-pane');
  check(
    (await pane.locator('.back-link').count()) === 0 &&
      (await pane.locator('.mode-bar .reset').count()) === 0,
    'no "All examples" link and no Reset'
  );
  // The only row of buttons: every button above the cells is in the toolbar.
  const stray = await page.evaluate(() => {
    const paneEl = document.querySelector('.editor-pane');
    const cells = document.querySelector('.cells-host');
    return [...(paneEl?.querySelectorAll('button, a.open-in-editor') ?? [])].filter(
      b =>
        cells !== null &&
        b.compareDocumentPosition(cells) & Node.DOCUMENT_POSITION_FOLLOWING &&
        !b.closest('.mode-bar')
    ).length;
  });
  check(stray === 0, `nothing above the cells but the toolbar has a button (${stray})`);

  // The ⋯ menu, by keyboard.
  const more = page.locator(`${TOOLBAR} .more-button`);
  await more.focus();
  await page.keyboard.press('ArrowDown');
  const focused = () => page.evaluate(() => document.activeElement?.textContent ?? '');
  check((await focused()).startsWith('Edit as JSON'), 'ArrowDown opens the menu on its first item');
  await page.keyboard.press('ArrowDown');
  check((await focused()).startsWith('Copy definition'), 'ArrowDown moves to the next');
  await page.keyboard.press('Escape');
  check(
    (await page.locator('.more-list').isHidden()) &&
      (await page.evaluate(() => document.activeElement?.classList.contains('more-button'))) ===
        true,
    'Escape closes it, back on its button'
  );
  await more.click();
  await page.mouse.click(5, 300);
  check(await page.locator('.more-list').isHidden(), 'a click outside closes it');

  // Cells and JSON are one item of it (ticket 2763).
  const modeItem = page.locator(`${TOOLBAR} .mode-item`);
  await more.click();
  await modeItem.click();
  check(
    (await page.locator('.json-pane').isVisible()) &&
      (await page.locator('.cells-host').isHidden()),
    '"Edit as JSON" shows the JSON'
  );
  await more.click();
  check((await modeItem.textContent()) === 'Edit as cells', 'the item then leads back');
  await modeItem.click();
  check(await page.locator('.cells-host').isVisible(), 'and shows the cells again');
  const heights = await page.$$eval('.site-header-inner button', bs =>
    bs
      .filter(b => b.getClientRects().length > 0 && !b.closest('.more-list'))
      .map(b => b.getBoundingClientRect().height)
  );
  check(
    heights.length >= 6 && Math.max(...heights) - Math.min(...heights) < 0.5,
    `the header's buttons have one height (${heights.join(', ')})`
  );

  // Plot settings: a popover under its button, the cells left where they were (ticket 2716).
  const list = page.locator('.cells-view');
  await page.locator('.cells-editor .cell').last().scrollIntoViewIfNeeded();
  // The list scrolls in the editor pane on a wide window, else with the page.
  const scrollTop = () =>
    page.evaluate(
      () =>
        (document.querySelector('.editor-pane')?.scrollTop ?? 0) +
        (document.scrollingElement?.scrollTop ?? 0)
    );
  const scrolled = await scrollTop();
  await page.locator(SETTINGS_BUTTON).click();
  const popover = page.locator('.site-header > .settings-popover');
  check(
    (await popover.isVisible()) && (await list.isVisible()),
    'Plot settings opens as a popover, the cells left in place'
  );
  check(
    (await page.locator(SETTINGS_BUTTON).getAttribute('aria-pressed')) === 'true',
    'its button is pressed while it is open'
  );
  const heads = await page.$$eval('.plot-settings-heading', hs =>
    hs.map(h => h.firstChild?.textContent)
  );
  check(heads.length === 2, `two sections (${heads.join(', ')})`);
  check(
    (await page.locator('.plot-settings-kind').count()) > 0,
    'a card for each kind of drawing the plot has'
  );
  await page.locator('.plot-settings-close').click();
  const back = await scrollTop();
  check(
    !(await popover.isVisible()) && scrolled > 0 && Math.abs(back - scrolled) < 2,
    `Close closes it, the list where it was (${scrolled} → ${back})`
  );
  await page.locator(SETTINGS_BUTTON).click();
  await page.locator('.plot-settings .style-card-toggle').first().focus();
  await page.keyboard.press('Escape');
  check(!(await popover.isVisible()), 'Escape inside it closes it');
  check(!(await page.locator('.edited-mark').isVisible()), 'opening it is not an edit');

  // A pan is not an edit; a cell typed in is, and leaving then asks.
  const canvas = page.locator('.viewer canvas');
  const box = await canvas.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    await settle(page, PAUSE_TIMERS_MS);
  }
  check(!(await page.locator('.edited-mark').isVisible()), 'a pan is not an edit');
  await page.locator('.cells-editor .add-cell', { hasText: 'Add cell' }).click();
  await page.keyboard.type('y = 1');
  await page.locator('.cells-editor .add-cell', { hasText: 'Add note' }).focus();
  await settle(page, PAUSE_TIMERS_MS);
  check(await page.locator('.edited-mark').isVisible(), 'a new cell shows Edited');
  await page.locator('.site-nav a', { hasText: 'Examples' }).click();
  const dialog = page.locator('.site-dialog');
  await dialog.waitFor();
  check(
    (await dialog.locator('button.primary').textContent()) === 'Stay' &&
      (await page.evaluate(() => document.activeElement?.textContent)) === 'Stay',
    'a link asks, with Stay the default'
  );
  await page.keyboard.press('Escape');
  await settle(page);
  check(
    (await dialog.count()) === 0 && new URL(page.url()).pathname.endsWith(`/examples/${slug}`),
    'Escape stays'
  );

  // The end of the page: what the example uses, open.
  const end = page.locator('.example-end');
  await page.waitForFunction(() =>
    [...document.querySelectorAll('.example-end-heading')].some(h => h.textContent === 'Read next')
  );
  const order = await page.evaluate(() => {
    const cells = document.querySelector('.cells-host');
    const endEl = document.querySelector('.example-end');
    return cells && endEl ? cells.compareDocumentPosition(endEl) : 0;
  });
  check((order & 4) !== 0, 'it comes after the cells');
  const hrefs = await end.locator('a').evaluateAll(as => as.map(a => a.getAttribute('href')));
  check(hrefs.includes('/functions?s=fn-tex'), 'a chip links each function it calls');
  check(hrefs.includes('/guide/points'), 'Read next links its guide pages');
  check(!hrefs.includes('/definition'), 'no Reference row');
  const chip = end.locator('.fn-chip', { hasText: 'tex' }).first();
  await chip.focus();
  const tip = end.locator('.fn-chip:focus-visible + .fn-chip-tip, .fn-chip:focus + .fn-chip-tip');
  check(
    (await tip.count()) === 1 && ((await tip.textContent()) ?? '').startsWith('tex('),
    'focus shows its signature and summary'
  );
  check(
    (await end.locator('.read-next-kind').first().textContent()) !== '',
    'each page says what kind it is'
  );
  // The editor collapses and opens again; the plot takes the window meanwhile.
  const workspace = page.locator('.editor-page .workspace');
  const plotWidth = async () => (await page.locator('.viewer').boundingBox())?.width ?? 0;
  const wide = await plotWidth();
  await page.locator('.editor-collapse').click();
  await settle(page);
  check(
    ((await workspace.getAttribute('class')) ?? '').includes('editor-collapsed') &&
      (await plotWidth()) > wide + 100,
    'the divider’s tab hides the editor and the plot widens'
  );
  await page.locator('.editor-collapse').click();
  await settle(page);
  check(
    (await page.locator('.cells-view').isVisible()) && Math.abs((await plotWidth()) - wide) < 2,
    'and shows it again at its width'
  );
  const divider = await page.locator('.editor-divider').boundingBox();
  if (divider) {
    const y = divider.y + divider.height / 2;
    await page.mouse.move(divider.x + 3, y);
    await page.mouse.down();
    await page.mouse.move(20, y, { steps: 6 });
    await page.mouse.up();
    await settle(page);
  }
  check(
    ((await workspace.getAttribute('class')) ?? '').includes('editor-collapsed'),
    'dragging the divider near the edge hides it'
  );
  await page.locator('.editor-collapse').click();
  await settle(page);

  // The new cell deleted, the page is the example again: nothing to ask.
  await page.locator('.cells-editor .cell .cell-delete').last().click({ force: true });
  await page.keyboard.press('Enter');
  await settle(page, PAUSE_TIMERS_MS);
  check(!(await page.locator('.edited-mark').isVisible()), 'deleting it again clears Edited');
}

/**
 * The time bar under the plot (ticket 2763): it plays, pauses, seeks,
 * loops, follows the clock, collapses, and moves nothing as the time
 * gains digits.
 */
async function timeBar(page: Page, base: string): Promise<void> {
  console.log('\n# the time bar under the plot (ticket 2763)');
  type Clocked = {
    versieraExample: { plot: Promise<{ currentTime: number; paused: boolean; pause(): void }> };
  };
  const clock = () =>
    page.evaluate(async () => {
      const p = await (window as unknown as Clocked).versieraExample.plot;
      return { time: p.currentTime, paused: p.paused };
    });
  const seek = (time: number) =>
    page.evaluate(async t => {
      const p = await (window as unknown as Clocked).versieraExample.plot;
      p.currentTime = t;
    }, time);
  await page.goto(`${base}examples/animate-loop`);
  const bar = page.locator('.time-bar');
  const play = bar.locator('.time-play:enabled');
  await play.waitFor();
  const now = bar.locator('.time-now');
  const track = bar.locator('.time-track');
  const length = bar.locator('.time-length');
  const height = (await bar.boundingBox())?.height ?? 0;
  check(height >= 28 && height <= 34, `it is open where the plot reads @time, ${height}px high`);
  const viewer = (await page.locator('.viewer').boundingBox()) as Box;
  const at = (await bar.boundingBox()) as Box;
  check(Math.abs(viewer.y + viewer.height - at.y) < 1, 'and directly under the plot');
  check((await play.getAttribute('aria-label')) === 'Pause', 'the clock runs: its button pauses');
  await play.click();
  const held = await clock();
  await settle(page);
  check(
    held.paused && (await clock()).time === held.time && held.time > 0,
    `Pause holds it (${held.time})`
  );
  // Ticket 2864: rewind goes back to the start of the track, and comes back from it.
  await bar.locator('.time-rewind').click();
  await settle(page);
  check((await clock()).time === 0, 'Rewind: the time is the start of the track');
  await seek(held.time);
  await settle(page);
  check((await play.getAttribute('aria-label')) === 'Play', 'and the button plays');

  // More digits, and a stretch that doubles: nothing moves.
  const layout = async () =>
    JSON.stringify(
      await bar.locator('.time-row > *').evaluateAll(els =>
        els.map(e => {
          const r = e.getBoundingClientRect();
          return [r.x, r.width];
        })
      )
    );
  const text = async (want: string) => {
    await page
      .waitForFunction(w => document.querySelector('.time-now')?.textContent === w, want)
      .catch(() => {});
    return (await now.textContent()) === want;
  };
  await seek(1);
  check(await text('1.00'), 'it follows a seek from elsewhere');
  const before = await layout();
  await seek(12345.678);
  check(await text('12345.68'), `and prints a long time (${await now.textContent()})`);
  check((await layout()) === before, 'a longer time moves nothing');
  check((await length.inputValue()) === '20480', 'the track doubles to reach it');
  const roomy = await now.evaluate(e => e.scrollWidth <= e.clientWidth);
  check(roomy, 'the longest time printed has room');

  // A shorter stretch, looped.
  await length.fill('4');
  await length.press('Enter');
  check((await clock()).time < 4, 'a shorter track takes the time into it');
  await bar.locator('.time-loop').click();
  await seek(3.9);
  await play.click();
  await page.waitForFunction(async () => {
    const p = await (window as unknown as Clocked).versieraExample.plot;
    return p.currentTime < 2;
  });
  check((await length.inputValue()) === '4', 'Loop goes back to 0 at the end of the track');

  // Ticket 2775: the start is edited, below 0 too, and the clock moves there.
  const startField = bar.locator('.time-start');
  check((await startField.inputValue()) === '0', 'the track starts at 0');
  await startField.fill('-2');
  await startField.press('Enter');
  await page.waitForFunction(async () => {
    const p = await (window as unknown as Clocked).versieraExample.plot;
    return p.currentTime < 0;
  });
  check((await clock()).time < 0, 'a start of -2 takes the clock below 0');
  check((await track.getAttribute('min')) === '-2', 'and the track starts there');
  await startField.fill('0');
  await startField.press('Enter');

  // A drag of the mark holds the running clock, and lets it go on.
  const t = (await track.boundingBox()) as Box;
  await page.mouse.move(t.x + t.width * 0.25, t.y + t.height / 2);
  await page.mouse.down();
  await page.mouse.move(t.x + t.width * 0.5, t.y + t.height / 2, { steps: 4 });
  await settle(page);
  const dragged = await clock();
  check(dragged.paused && Math.abs(dragged.time - 2) < 0.1, `a drag seeks (${dragged.time})`);
  check((await play.getAttribute('aria-label')) === 'Pause', 'and still reads as playing');
  await page.mouse.up();
  check(!(await clock()).paused, 'released, the clock runs on');

  // Record is here, its panel over the plot and inside the window.
  await bar.locator('.record').click();
  const panel = (await bar.locator('.capture-panel').boundingBox()) as Box;
  check(panel.y >= 0 && panel.y + panel.height <= at.y, 'the Record panel opens above the bar');
  check(
    (await bar.locator('.capture-panel input[type=number]').nth(1).inputValue()) === '4',
    'and offers one loop'
  );
  await page.keyboard.press('Escape');
  check((await page.locator('.site-header .record').count()) === 0, 'the header has no Record');

  // The tab hides it and gives the plot its room.
  await bar.locator('.time-collapse').click();
  await settle(page);
  const taller = ((await page.locator('.viewer').boundingBox()) as Box).height;
  check(Math.abs(taller - viewer.height - height) < 1, 'the tab hides it, and the plot grows');
  await bar.locator('.time-collapse').click();
  check(await track.isVisible(), 'and shows it again');

  // Nothing reads @time: no bar and no tab, until something does.
  await page.goto(`${base}examples/witch-of-agnesi`);
  await page.locator('.viewer canvas').first().waitFor();
  await settle(page, PAUSE_TIMERS_MS);
  check(
    (await bar.isHidden()) && (await bar.locator('.time-collapse').isHidden()),
    'a plot that does not read @time has no bar and no tab'
  );
  const set = (value: string) =>
    page.evaluate(async v => {
      type Settable = { versieraExample: { plot: Promise<{ set(d: unknown): void }> } };
      const p = await (window as unknown as Settable).versieraExample.plot;
      p.set({ cells: [{ value: v }] });
    }, value);
  await set('y = sin(x - @time)');
  await play.waitFor();
  check(await track.isVisible(), 'it comes once a cell reads @time');
  await set('y = sin(x)');
  await bar.waitFor({ state: 'hidden' });
  check(await bar.isHidden(), 'and goes once none does');
}

/**
 * A slider's min, max and step fields show their values whole at every
 * editor width (ticket 2131): on a phone, a tablet and a wide screen, in
 * a guide figure, on `/editor`, in the narrowest editor pane the divider
 * allows, and at the larger text size. Each field's text box is at least
 * as wide as the value written, as the figure has it and after typing
 * long values; the fields stay inside the row; and where the row is wide,
 * the three share one line as before.
 */
const SLIDER_EDITOR = JSON.stringify({
  cells: [{ value: 'k := 2', slider: { min: 0.5, max: 6 } }, { value: 'y = sin(k * x) / (k * x)' }],
});
const LONG_BOUNDS = [
  ['-1000', '0.0001', '3.14159'],
  ['-0.125', '1000', '0.0001'],
];

async function sliderFields(browser: Browser, base: string): Promise<void> {
  console.log("\n# A slider's min, max and step show their values at every width (ticket 2131)");
  const errors: string[] = [];
  const cases: { width: number; where: 'guide' | 'editor'; pane?: number; size?: string }[] = [
    { width: 390, where: 'guide' },
    { width: 600, where: 'guide' },
    { width: 1440, where: 'guide' },
    { width: 390, where: 'editor' },
    { width: 600, where: 'editor' },
    { width: 1440, where: 'editor' },
    { width: 1440, where: 'editor', pane: 240 },
    { width: 390, where: 'guide', size: '1.5' },
  ];
  for (const { width, where, pane, size } of cases) {
    const at = `${width}px ${where === 'guide' ? 'guide figure' : '/editor'}${
      pane ? `, a ${pane}px editor` : ''
    }${size ? `, text ×${size}` : ''}`;
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await defineName(context);
    await context.addInitScript(trackTimers);
    await context.addInitScript(
      ([text, pane, size]) => {
        localStorage.setItem('versiera-docs-editor', JSON.stringify({ mode: 'cells', text }));
        if (pane) localStorage.setItem('versiera-docs-editor-width', pane);
        if (size) localStorage.setItem('versiera-docs-text-size', size);
      },
      [SLIDER_EDITOR, pane ? String(pane) : '', size ?? ''] as const
    );
    const page = await context.newPage();
    collectErrors(page, errors);
    let scope = page.locator('body');
    if (where === 'guide') {
      await page.goto(`${base}guide/editor`);
      scope = page.locator('.guide-figure[data-figure="editor-practice"]');
      await showFigure(scope);
    } else {
      await page.goto(`${base}editor`);
    }
    const row = scope
      .locator('.cells-editor .cell')
      .filter({ has: page.locator('.slider-range') })
      .first();
    await row.waitFor();
    await editorSettled(page);
    await row.locator('.cell-style-toggle').click({ force: true });
    const fields = row.locator('.slider-bound');
    /** Each field's value, and whether its text box holds it; the row's fit and lines. */
    const measure = () =>
      row.evaluate(r => {
        const bounds = r.querySelector('.settings-panel') as HTMLElement;
        const outer = bounds.getBoundingClientRect();
        const inputs = [...bounds.querySelectorAll<HTMLInputElement>('.slider-bound')];
        const fit = inputs.map(input => {
          const text = input.value || input.placeholder;
          const box = input.getBoundingClientRect();
          // A value: the input's scrollWidth is the value's width plus any
          // spin buttons, its clientWidth the room inside its padding. A
          // placeholder is not in scrollWidth; a probe in the input's font
          // measures it.
          let need = input.scrollWidth;
          if (input.value === '') {
            const cs = getComputedStyle(input);
            const probe = document.createElement('span');
            probe.style.cssText = 'position: fixed; visibility: hidden; white-space: pre';
            probe.style.fontFamily = cs.fontFamily;
            probe.style.fontSize = cs.fontSize;
            probe.textContent = text;
            document.body.append(probe);
            need = probe.getBoundingClientRect().width;
            probe.remove();
          }
          return {
            text,
            whole: need <= input.clientWidth + 0.5,
            inside: box.left >= outer.left - 0.5 && box.right <= outer.right + 0.5,
            top: Math.round(box.top),
          };
        });
        return { fit, width: outer.width, lines: new Set(fit.map(f => f.top)).size };
      });
    const report = async (what: string) => {
      const m = await measure();
      const shown = m.fit.map(f => `${f.text}${f.whole ? '' : ' (cut)'}`).join(', ');
      check(
        m.fit.length === 3 && m.fit.every(f => f.whole && f.inside),
        `${at}, ${what}: every field shows its value whole and stays in the row (${shown})`
      );
      return m;
    };
    await report('as written');
    for (const values of LONG_BOUNDS) {
      for (let i = 0; i < 3; i++) {
        await fields.nth(i).click();
        await page.keyboard.press(SELECT_ALL);
        await page.keyboard.type(values[i]);
        await page.keyboard.press('Enter');
        await editorSettled(page);
      }
      // The focused field too: it has no spin buttons to cover its digits.
      await fields.nth(2).focus();
      await report(`typed ${values.join(', ')}`);
    }
    await context.close();
  }
  check(errors.length === 0, `no console errors${errors.length ? `: ${errors[0]}` : ''}`);
}

/** The pages the header is checked on: outside the shell, and one in it. */
const HEADER_PAGES = ['examples', 'examples/witch-of-agnesi', 'editor', 'guide/points'];
const SITE_LINKS = ['Examples', 'Docs', 'Reference', 'Blog', 'Editor'];
/** The pages whose plot toolbar is in the header (tickets 2706, 2716). */
const BAR_IN_HEADER = (route: string) => route === 'editor' || route.startsWith('examples/');

/** The header's links that show in full, inside the header's own box. */
async function linksShown(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const nav = document.querySelector('.site-nav');
    if (!(nav instanceof HTMLElement) || nav.offsetWidth === 0) return [];
    const box = nav.getBoundingClientRect();
    return [...nav.querySelectorAll('a')]
      .filter(a => {
        const r = a.getBoundingClientRect();
        return r.width > 0 && r.left >= box.left - 0.5 && r.right <= box.right + 0.5;
      })
      .map(a => (a.textContent ?? '').trim());
  });
}

/**
 * The header at phone and tablet widths and on a wide screen (ticket
 * 2239): one way round the site on every page, and no sideways strip.
 */
async function header(browser: Browser, base: string): Promise<void> {
  console.log('\n# the header at every width (ticket 2239)');
  const errors: string[] = [];
  for (const width of [390, 768]) {
    const context = await browser.newContext({ viewport: { width, height: 844 } });
    await defineName(context);
    const page = await context.newPage();
    collectErrors(page, errors);
    for (const route of HEADER_PAGES) {
      const at = `${width}px /${route}`;
      await page.goto(`${base}${route}`);
      const menu = page.locator('#menu-toggle');
      await menu.waitFor();
      const wide = await page.evaluate(() => {
        const header = document.querySelector('.site-header-inner') as HTMLElement;
        const right = Math.max(...[...header.children].map(c => c.getBoundingClientRect().right));
        return { page: document.documentElement.scrollWidth, header: right };
      });
      check(
        (await linksShown(page)).length === 0 && wide.page <= width && wide.header <= width,
        `${at}: the header hides its links and fits (${wide.header}px), the page does not scroll sideways`
      );
      await menu.click();
      const drawer = page.locator('#doc-sidebar');
      await drawer.locator('.doc-group').first().waitFor();
      // Past the drawer's slide in.
      await page.waitForFunction(
        () => (document.getElementById('doc-sidebar')?.getBoundingClientRect().left ?? -1) >= 0
      );
      const inDrawer = await drawer.locator('.doc-sidebar-site a').allTextContents();
      const box = await drawer.boundingBox();
      check(
        SITE_LINKS.every(l => inDrawer.includes(l)) && box !== null && box.x >= 0,
        `${at}: Menu opens the drawer with the header's links (${inDrawer.join(', ')})`
      );
      const groups = await drawer.locator('.doc-group-toggle').allTextContents();
      check(groups.length >= 3, `${at}: and the documentation's tree (${groups.join(', ')})`);
      await page.keyboard.press('Escape');
      check(
        !(await page.evaluate(() => document.body.classList.contains('doc-drawer-open'))),
        `${at}: Escape closes it`
      );
    }
    // From the editor to the documentation, through the drawer.
    await page.goto(`${base}editor`);
    await page.locator('#menu-toggle').click();
    await page.locator('#doc-sidebar .doc-sidebar-site a', { hasText: 'Docs' }).click();
    await page.waitForFunction(() => location.pathname === '/guide');
    await page.locator('.doc-shell').waitFor();
    check(
      (await page.locator('#doc-sidebar').count()) === 1 &&
        !(await page.evaluate(() => document.body.classList.contains('doc-drawer-open'))),
      `${width}px: the drawer's Docs link reaches /guide, and the shell's drawer replaces the page's`
    );
    await context.close();
  }
  // Wide enough, the links show in full and there is no Menu, at every text size.
  for (const [width, size] of [
    [1440, '1'],
    [861, '1'],
    [861, '1.5'],
    [1001, '1.5'],
  ] as const) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await defineName(context);
    await context.addInitScript(s => localStorage.setItem('versiera-docs-text-size', s), size);
    const page = await context.newPage();
    collectErrors(page, errors);
    for (const route of HEADER_PAGES) {
      await page.goto(`${base}${route}`);
      // Where the bar is in the header the links may be in the Menu: wait for the bar instead.
      await page
        .locator(BAR_IN_HEADER(route) ? '.site-header .mode-bar' : '.site-nav a')
        .first()
        .waitFor();
      await frames(page, 2);
      const shown = await linksShown(page);
      const menu = await page.locator('#menu-toggle').isVisible();
      const all = SITE_LINKS.every(l => shown.includes(l)) && !menu;
      if (BAR_IN_HEADER(route)) {
        // The editor's and an example's bar is in the header (tickets 2706,
        // 2716): where the links no longer fit beside it, they are all in
        // the Menu, never cut.
        const fits = await page.evaluate(() => {
          const h = document.querySelector('.site-header-inner') as HTMLElement;
          return (
            Math.max(...[...h.children].map(c => c.getBoundingClientRect().right)) <= innerWidth
          );
        });
        check(
          (all || (shown.length === 0 && menu)) && fits,
          `${width}px, text ×${size}, /${route}: every header link shows, or Menu holds them (${shown.length} shown), and the bar fits`
        );
      } else {
        check(all, `${width}px, text ×${size}, /${route}: every header link shows, no Menu`);
      }
    }
    await context.close();
  }
  // The bar is as wide as the window on every page, so nothing in it moves
  // from one page to the next (ticket 2882).
  const context = await browser.newContext({ viewport: { width: 1920, height: 900 } });
  await defineName(context);
  const page = await context.newPage();
  collectErrors(page, errors);
  const places = new Map<string, string>();
  for (const route of HEADER_PAGES) {
    await page.goto(`${base}${route}`);
    await page
      .locator(BAR_IN_HEADER(route) ? '.site-header .mode-bar' : '.site-nav a')
      .first()
      .waitFor();
    await frames(page, 2);
    places.set(
      route,
      await page.evaluate(() => {
        // From the edges of the page's box: a page that scrolls may have a scroll bar.
        const right = document.documentElement.clientWidth;
        const box = (q: string) => document.querySelector(q)!.getBoundingClientRect();
        const links = [...document.querySelectorAll('.site-nav a')];
        const lefts = links.map(a => Math.round(a.getBoundingClientRect().left));
        const theme = Math.round(right - box('.site-header .theme-toggle').right);
        return `brand ${Math.round(box('.brand').left)}, links ${lefts.join(' ')}, theme ${theme} from the right`;
      })
    );
  }
  check(
    new Set(places.values()).size === 1,
    `1920px: the header is the same on every page (${[...places].map(([r, at]) => `/${r}: ${at}`).join('; ')})`
  );
  await context.close();
  check(errors.length === 0, `no console errors${errors.length ? `: ${errors[0]}` : ''}`);
}

/**
 * Plot settings on the editor page (ticket 2707): a popover under its
 * button in the header, the cells left in place, inside the window.
 */
async function settingsPopover(browser: Browser, base: string): Promise<void> {
  console.log('\n# Plot settings on the editor page is a popover (ticket 2707)');
  for (const width of [390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 800 } });
    await defineName(context);
    const page = await context.newPage();
    await page.goto(`${base}editor`);
    const button = page.locator('.site-header .mode-bar .settings-button');
    await page.locator('.cells-editor .cell').first().waitFor();
    await button.click();
    const popover = page.locator('.site-header > .settings-popover');
    await popover.waitFor();
    const box = await popover.boundingBox();
    const focus = await page.evaluate(() => document.activeElement?.textContent ?? '');
    check(
      box !== null && box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 800,
      `${width}px: it opens inside the window`
    );
    check(
      await page.locator('.cells-editor .cells-view').isVisible(),
      `${width}px: the cells stay in place`
    );
    check(focus === 'Close', `${width}px: its Close button has the focus (${focus})`);
    await page.keyboard.press('Escape');
    check(
      !(await popover.isVisible()) &&
        (await page.evaluate(() => document.activeElement?.closest('.settings-button') !== null)),
      `${width}px: Escape closes it, and the focus is back on Plot settings`
    );
    await context.close();
  }
}

async function main(): Promise<number> {
  await buildSite(siteDir);
  const { server, base } = await serve(siteDir);
  const browser = await chromium.launch(UNPINNED_LAUNCH);
  try {
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    await defineName(context);
    await context.addInitScript(trackTimers);
    const page = await context.newPage();
    const errors = collectErrors(page);
    page.setDefaultTimeout(30_000);
    await emptyEditor(page, base);
    await betweenRows(page, base);
    await folderRows(page, base);
    await dragWhileScrolling(page, base);
    await expressionField(page, base);
    await styleRowLine(page, base);
    await fixButtons(page, base);
    await completion(page, base);
    await warningsWhileEdited(page, base);
    await noteText(page, base);
    await pressOnThePlot(page, base);
    await escapeFromAnError(page, base);
    await severalLines(page, base);
    await altEnterAddsACell(page, base);
    await arrowsBetweenRows(page, base);
    await inserterAtTheCenter(page, base);
    await actionsWhileEditing(page, base);
    await deleteKeys(page, base);
    await sliderRow(page, base);
    await guideFigures(page, base);
    await exampleHeader(page, base);
    await timeBar(page, base);
    await header(browser, base);
    await settingsPopover(browser, base);
    await sliderFields(browser, base);
    check(errors.length === 0, `no console errors${errors.length ? `: ${errors[0]}` : ''}`);
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\n${checks - failures.length}/${checks} checks passed`);
  return failures.length > 0 ? 1 : 0;
}

main().then(
  code => process.exit(code),
  e => {
    console.error(e);
    process.exit(1);
  }
);
