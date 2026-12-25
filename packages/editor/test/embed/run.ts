/**
 * Two pages a reader could write, in headless Chromium, from the packages'
 * built `dist/` (D69 P5, tickets 2802, 2803): the plot alone runs an
 * animation, and the plot with its editor is edited and dragged. Neither
 * has a line of the docs site.
 *
 *   npm run test:embed            # `-- --shots <dir>` also saves pictures
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import type { Plot } from '@versiera/plot';
import type { AttachedEditor } from '../../src/main.js';
import { plotPayload, readPlotPayload } from '../../../docs/src/pages/plot-link.js';
import {
  UNPINNED_LAUNCH,
  collectErrors,
  defineName,
  servePages,
} from '../../../plot/test/browser.js';

const here = dirname(fileURLToPath(import.meta.url));
const packages = join(here, '../../..');
const shots = process.argv.includes('--shots')
  ? process.argv[process.argv.indexOf('--shots') + 1]
  : undefined;
const failures: string[] = [];
let checks = 0;
function check(ok: boolean, what: string): void {
  checks++;
  console.log(`${ok ? 'ok    ' : 'FAIL  '} ${what}`);
  if (!ok) failures.push(what);
}

/** What the pages put on `window`. */
interface Held {
  plot: Plot;
  editor: AttachedEditor;
  changes: unknown[];
}

const HTML = {
  plot: '<div id="plot" style="width:480px;height:300px"></div>',
  editor: `<link rel="stylesheet" href="/style.css">
    <style>:root{color-scheme:light dark} body{margin:0;display:grid;grid-template-columns:420px 640px}</style>
    <div id="editor"></div><div><div id="plot" style="height:400px"></div><div id="time"></div></div>`,
  two: `<link rel="stylesheet" href="/style.css">
    <style>body{margin:0;display:grid;grid-template-columns:420px 420px}</style>
    <div id="a"></div><div id="b"></div>
    <div id="plot-a" style="height:200px"></div><div id="plot-b" style="height:200px"></div>`,
};
// The packages' built files, not their sources: what a reader's page loads.
const {
  server,
  base: url,
  metafile,
} = await servePages({
  scripts: {
    plot: join(here, 'plot-page.ts'),
    editor: join(here, 'editor-page.ts'),
    two: join(here, 'two-page.ts'),
  },
  pages: Object.fromEntries(
    Object.entries(HTML).map(([name, html]) => [`/${name}`, { script: name, html }])
  ),
  file: path =>
    path === '/style.css'
      ? { type: 'text/css', path: join(packages, 'editor/dist/style.css') }
      : null,
  fontDir: join(packages, 'plot/dist/font'),
});
/** The sources a page loads or may load, its own chunks followed. */
function sourcesOf(entry: string): string[] {
  const outputs = metafile.outputs;
  const nameOf = (path: string) => Object.keys(outputs).find(k => k.endsWith(path))!;
  const seen = new Set<string>();
  const walk = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const i of outputs[name].imports) if (!i.external) walk(i.path);
  };
  walk(nameOf(`js/${entry}.js`));
  return [...seen].flatMap(name => Object.keys(outputs[name].inputs));
}

const errors: string[] = [];
async function open(
  browser: Browser,
  name: keyof typeof HTML,
  colorScheme: 'light' | 'dark' = 'light'
): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1060, height: 640 }, colorScheme });
  await defineName(page);
  collectErrors(page, errors);
  await page.goto(url + name);
  // Not `'plot' in window`: the element with that id is there from the start.
  await page.waitForFunction(
    () => typeof (window as unknown as Partial<Held>).plot?.whenIdle === 'function'
  );
  return page;
}
const time = (page: Page) => page.evaluate(() => (window as unknown as Held).plot.currentTime);
/** The plot's picture once a frame at `at` seconds is drawn, the clock held there. */
async function pictureAt(page: Page, at: number): Promise<string> {
  await page.evaluate(async t => {
    const { plot } = window as unknown as Held;
    plot.pause();
    plot.currentTime = t;
    await plot.whenIdle();
  }, at);
  return (await page.locator('#plot canvas').first().screenshot()).toString('base64');
}

async function plotAlone(browser: Browser): Promise<void> {
  const sources = sourcesOf('plot');
  check(
    sources.length > 50 && !sources.some(s => /packages\/(editor|docs)\/(?!test\/embed)/.test(s)),
    'plot alone: its page has no editor code, nor any of the site'
  );
  const page = await open(browser, 'plot');
  // The plan is ready a moment after `set`: it is made off the main thread.
  await page.waitForFunction(() => (window as unknown as Held).plot.animated);
  check(
    !(await page.evaluate(() => (window as unknown as Held).plot.paused)),
    'plot alone: a definition that reads @time runs once it is set'
  );
  // Its time at each frame, until it has come round (a slow start takes no step).
  const seen = await page.evaluate(
    () =>
      new Promise<number[]>(done => {
        const { plot } = window as unknown as Held;
        const times: number[] = [];
        const until = performance.now() + 15_000;
        const frame = () => {
          const t = plot.currentTime;
          const round = times.length > 0 && t < times[times.length - 1];
          times.push(t);
          if (round || performance.now() > until) done(times);
          else requestAnimationFrame(frame);
        };
        frame();
      })
  );
  check(new Set(seen).size > 3, 'plot alone: its time moves on');
  check(
    seen.every(t => t >= 0 && t <= 1) && seen[seen.length - 1] < seen[seen.length - 2],
    `plot alone: it loops over its time-range (${seen.length} frames, then ${seen[seen.length - 1].toFixed(2)})`
  );
  const [a, b, again] = [
    await pictureAt(page, 0.1),
    await pictureAt(page, 0.6),
    await pictureAt(page, 0.1),
  ];
  check(a !== b, 'plot alone: the picture changes with time');
  check(a === again, 'plot alone: a time draws the same picture again');
  const held = await time(page);
  await page.waitForTimeout(300);
  check((await time(page)) === held, 'plot alone: pause() holds the time');
  await page.evaluate(() => (window as unknown as Held).plot.play());
  await page.waitForTimeout(300);
  check((await time(page)) !== held, 'plot alone: play() goes on');
  await page.close();
}

/** The button that opens the plot in the site's editor (ticket 2883). */
async function editorLink(browser: Browser): Promise<void> {
  const page = await open(browser, 'plot');
  // The site is not asked for: what it would read is in the address.
  await page.context().route('https://versiera.xyz/**', r => r.fulfill({ body: 'the editor' }));
  const button = page.locator('.versiera-editor-link');
  const look = () =>
    button.evaluate(b => {
      const { opacity, pointerEvents } = getComputedStyle(b);
      return `${Number(opacity) > 0 ? 'shown' : 'hidden'}, ${pointerEvents}`;
    });
  const settled = () => page.waitForTimeout(250);
  check((await look()) === 'hidden, none', 'editor link: hidden, and takes no click, at first');
  await page.mouse.move(200, 150);
  await settled();
  check((await look()) === 'shown, auto', 'editor link: shows while the mouse is over the plot');
  const box = (await button.boundingBox())!;
  const plot = (await page.locator('#plot').boundingBox())!;
  check(
    box.x > plot.x + plot.width * 0.85 && box.y < plot.y + plot.height * 0.15 && box.y > plot.y,
    'editor link: in the top right corner'
  );
  if (shots) await page.screenshot({ path: join(shots, 'editor-link.png') });
  await page.evaluate(() => {
    const { plot } = window as unknown as Held;
    plot.pause();
    plot.set({
      view: { 'x-range': [-4, 4], 'y-range': [-2, 2] },
      style: { 'grid-major-width': 3 },
      cells: [{ value: 'k := 2', slider: { min: 1, max: 5 } }, { value: 'y = sin(k * x) + 0' }],
    });
    plot.setStyle({ 'grid-major-width': 9, 'text-scale': 1.5 });
    plot.setValue('k', 3);
  });
  const opens = page.context().waitForEvent('page');
  await button.click();
  const tab = await opens;
  await tab.waitForURL('https://versiera.xyz/**');
  const url = new URL(tab.url());
  const payload = plotPayload(url.hash);
  const sent = payload === null ? null : await readPlotPayload(payload);
  const cells = (sent?.cells ?? []) as { value: string }[];
  check(
    url.pathname === '/editor' && cells[0]?.value === 'k := 3' && cells.length === 2,
    `editor link: opens the editor with the plot as it is (${JSON.stringify(sent)})`
  );
  check(
    JSON.stringify(Object.entries(sent?.style ?? {}).sort()) ===
      '[["grid-major-width",3],["text-scale",1.5]]',
    "editor link: with the host's style, under the definition's own"
  );
  const hold = await tab.evaluate(() => ({
    opener: window.opener !== null,
    from: document.referrer,
  }));
  // A browser gives the site that a link was followed from, never the page.
  check(
    !hold.opener && (hold.from === '' || new URL(hold.from).pathname === '/'),
    `editor link: the new tab has no hold on the page (${JSON.stringify(hold)})`
  );
  await tab.close();
  await page.mouse.move(800, 600);
  await settled();
  check((await look()) === 'hidden, none', 'editor link: hides when the mouse leaves');
  // The click left the focus on it: away, and back.
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await settled();
  check((await look()) === 'shown, auto', 'editor link: shows when the keyboard reaches it');
  const left = await page.evaluate(async () => {
    const { plot } = window as unknown as Held;
    const box = document.getElementById('plot')!;
    plot.destroy();
    const after = box.querySelectorAll('.versiera-editor-link').length;
    const { Plot } = window as unknown as { Plot: typeof import('@versiera/plot').Plot };
    const off = await Plot.create(box, { editorLink: false });
    const without = box.querySelectorAll('.versiera-editor-link').length;
    off.destroy();
    return [after, without];
  });
  check(left[0] === 0, 'editor link: destroy() takes it away');
  check(left[1] === 0, 'editor link: `editorLink: false` makes none');
  await page.close();
}

async function withEditor(browser: Browser): Promise<void> {
  check(
    !sourcesOf('editor').some(s => s.includes('packages/docs/')),
    'editor: its page has none of the site'
  );
  const page = await open(browser, 'editor');
  const texts = () =>
    page.evaluate(() => (window as unknown as Held).editor.cells.cells().map(c => c.value));
  check((await page.locator('.cells > li').count()) === 3, 'editor: a row for each cell');
  if (shots) await page.screenshot({ path: join(shots, 'editor.png') });

  // Edit a statement: the plot draws what it says.
  await page.locator('.cells > li').nth(1).locator('.cell-field').click();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('y = cos(k * x) + si');
  await page.locator('.at-list').waitFor();
  check(
    (await page.locator('.at-list .at-name').allTextContents()).some(n => n.startsWith('sin')),
    'editor: typing a name lists the functions'
  );
  if (shots) await page.screenshot({ path: join(shots, 'editor-complete.png') });
  await page.keyboard.press('Escape');
  await page.keyboard.type('n(x)');
  await page.keyboard.press('Shift+Enter');
  await page.waitForFunction(() => {
    const { plot } = window as unknown as Held;
    const cells = plot.snapshot().cells as { value?: string }[];
    return cells[1]?.value === 'y = cos(k * x) + sin(x)';
  });
  check(true, 'editor: a statement typed in it is drawn');
  check(
    await page.evaluate(() => (window as unknown as Held).changes.length > 0),
    'editor: onChange hears of it'
  );

  // Drag the slider: the plot's value and the statement follow.
  await page.keyboard.press('Escape');
  const slider = page.locator('.cells input[type="range"]').first();
  const box = (await slider.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  const k = await page.evaluate(() => (window as unknown as Held).plot.getValue('k'));
  check(typeof k === 'number' && k > 3 && k < 5, `editor: dragging the slider sets k (${k})`);
  check((await texts())[0] === `k := ${k}`, 'editor: the statement says so');

  // A value set in the page's own code comes back to the text.
  await page.evaluate(() => (window as unknown as Held).plot.setValue('k', 1.5));
  check((await texts())[0] === 'k := 1.5', 'editor: a value set on the plot is in the text');

  await page.locator('.plot-settings-button').click();
  check(await page.locator('.plot-settings').isVisible(), 'editor: Plot settings opens');
  if (shots) await page.screenshot({ path: join(shots, 'editor-settings.png') });
  await page.locator('.plot-settings-button').click();

  // The time bar.
  await page.locator('.time-play').click();
  check(
    await page.evaluate(() => (window as unknown as Held).plot.paused),
    'editor: the time bar pauses the plot'
  );

  const left = await page.evaluate(() => {
    const { editor, plot } = window as unknown as Held;
    editor.destroy();
    return {
      nodes: document.getElementById('editor')!.childElementCount,
      bars: document.getElementById('time')!.childElementCount,
      display: plot.snapshot().display,
    };
  });
  check(
    left.nodes === 0 && left.bars === 0 && left.display === undefined,
    'editor: destroy() leaves the plot, without the editor or its display'
  );
  await page.close();
  if (shots) {
    const dark = await open(browser, 'editor', 'dark');
    await dark.locator('.plot-settings-button').click();
    await dark.screenshot({ path: join(shots, 'editor-dark.png') });
    await dark.close();
  }
}

/** Two editors on one page: keys pressed with the focus on nothing go to the one last used. */
async function twoEditors(browser: Browser): Promise<void> {
  const page = await open(browser, 'two');
  await page.waitForFunction(() => 'left' in window);
  /** The row with the focus: `b2` is B's second. */
  const focused = () =>
    page.evaluate(() => {
      const row = document.activeElement?.closest('.cells > li');
      if (!row) return null;
      const host = row.closest('#a, #b')!;
      return host.id + ([...host.querySelectorAll('.cells > li')].indexOf(row) + 1);
    });
  const left = () =>
    page.evaluate(() => (window as unknown as { left: string[] }).left.splice(0).join(''));
  await page.keyboard.press('j');
  check(
    (await focused()) === null && (await left()) === 'j',
    'two editors: unused, `j` is the page’s'
  );

  const field = (host: string) => page.locator(`#${host} .cells > li .cell-field`).first();
  for (const host of ['b', 'a', 'b']) {
    await field(host).click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    check((await focused()) === null, `two editors: Escape twice leaves ${host}'s row`);
    await left();
    await page.keyboard.press('j');
    const at = await focused();
    check(at === `${host}2`, `two editors: \`j\` goes on in ${host}, the one used (${at})`);
    check((await left()) === '', 'two editors: the page does not see it');
  }

  // A press in the other's plot, where nothing is drawn, is a use of it.
  await page.keyboard.press('Escape');
  await page.locator('#plot-a').click({ position: { x: 12, y: 60 } });
  await page.keyboard.press('j');
  const pressed = await focused();
  check(pressed?.[0] === 'a', `two editors: a press in a's plot is a use of a (${pressed})`);

  // Delete, with the focus on nothing and a drawing of each plot selected.
  await page.keyboard.press('Escape');
  for (const host of ['b', 'a', 'b']) {
    await page.locator(`#plot-${host}`).click({ position: { x: 12, y: 60 } });
    await page.evaluate(
      name => (window as unknown as { plots: Record<string, Plot> }).plots[name].select('cell-1'),
      host
    );
    await page.keyboard.press('Delete');
    await page.locator('.delete-popup').first().waitFor();
    const [inA, inB] = [
      await page.locator('#a .delete-popup').count(),
      await page.locator('#b .delete-popup').count(),
    ];
    check(
      inA === (host === 'a' ? 1 : 0) && inB === (host === 'b' ? 1 : 0),
      `two editors: Delete asks in ${host}, whose drawing was selected last`
    );
    await page.keyboard.press('Escape');
  }
  await page.close();
}

const browser = await chromium.launch(UNPINNED_LAUNCH);
try {
  await plotAlone(browser);
  await editorLink(browser);
  await withEditor(browser);
  await twoEditors(browser);
} finally {
  await browser.close();
  server.close();
}
check(errors.length === 0, `no console error${errors.map(e => `\n         ${e}`).join('')}`);
if (failures.length > 0) {
  console.error(`\ntest:embed: ${failures.length} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`\ntest:embed: ${checks} checks passed`);
