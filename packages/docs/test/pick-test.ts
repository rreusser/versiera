/**
 * Picking in the browser (ticket 2312, D59 P1, P2): `plot.pick` and
 * `plot.pickAll` at known points of the fixtures `pick-drawings` and
 * `pick-fields`, in headless Chromium on SwiftShader.
 *
 * For each pick it checks the cell and the member returned: a point of a
 * set (counting one `omit` leaves out), a text and a TeX label, a member
 * of a set of curves, overlapping discs (the one on top), a triangle, a
 * thin line over a field (found within a radius, not without), a scalar
 * and a complex field, a per-pixel implicit curve and a shader cell where
 * it draws and where its alpha is 0. It also checks that a plot nobody
 * picks from makes no pick target or pipeline, and that two picks at
 * rest draw the pass once. Ticket 2313: where on the drawing a hit lies,
 * each checked against the expression: the nearest point of a graph and
 * of a parametric curve with their parameters, a point's and a label's
 * own point, a scalar and a complex field's value. Ticket 2314: hover,
 * a click selects, a second click and a drag fire nothing, a click on
 * empty space (on the guide figure `selected-drawing`) clears, and
 * `plot.select` fires `select`. Ticket 2316: the editor marks the cell of
 * a drawing that is clicked, and focusing a cell selects its drawing.
 *
 *   npm run test:pick
 *
 * Needs the libraries built (`npm run build:libs`) and Chromium installed
 * (`npx playwright install chromium`, once). CI runs it in the `images`
 * job, which has both.
 */
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Locator, type Page } from 'playwright';
import { UNPINNED_LAUNCH, buildSite, collectErrors, defineName, serve } from './site.js';

const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const siteDir = join(docsDir, 'test-output', 'pick-site');
const failures: string[] = [];
let checks = 0;

function check(ok: boolean, what: string): void {
  checks++;
  console.log(`${ok ? 'ok    ' : 'FAIL  '} ${what}`);
  if (!ok) failures.push(what);
}

/** Before the page's scripts: count the pick targets, the pick pipelines and the pick passes. */
function instrument(): void {
  const counts = { targets: 0, pipelines: 0, passes: 0 };
  (window as unknown as { __pick: typeof counts }).__pick = counts;
  if (typeof GPUDevice === 'undefined') return;
  const pickTextures = new WeakSet<object>();
  const pickViews = new WeakSet<object>();
  type Fn = (...a: unknown[]) => unknown;
  const wrap = (proto: object, name: string, after: (result: unknown, a: unknown[]) => void) => {
    const p = proto as Record<string, Fn>;
    const original = p[name];
    p[name] = function (this: unknown, ...a: unknown[]) {
      const result = original.apply(this, a);
      after.call(this, result, a);
      return result;
    };
  };
  wrap(GPUDevice.prototype, 'createTexture', (texture, [desc]) => {
    if ((desc as GPUTextureDescriptor).format === 'rg32uint') {
      counts.targets++;
      pickTextures.add(texture as object);
    }
  });
  wrap(GPUTexture.prototype, 'createView', function (this: unknown, view) {
    if (pickTextures.has(this as object)) pickViews.add(view as object);
  });
  const isPick = (desc: GPURenderPipelineDescriptor) =>
    [...(desc.fragment?.targets ?? [])].some(t => t?.format === 'rg32uint');
  wrap(GPUDevice.prototype, 'createRenderPipeline', (_p, [desc]) => {
    if (isPick(desc as GPURenderPipelineDescriptor)) counts.pipelines++;
  });
  wrap(GPUCommandEncoder.prototype, 'beginRenderPass', (_p, [desc]) => {
    const attachments = [...(desc as GPURenderPassDescriptor).colorAttachments];
    if (attachments.some(a => a && pickViews.has(a.view as object))) counts.passes++;
  });
}

interface Hit {
  cellId: string;
  member: number;
  kind: string;
  point: [number, number];
  parameter?: number;
  value?: number | [number, number];
  modulus?: number;
  argument?: number;
}

/** Open fixture `slug` and wait for its plot to be idle. */
async function open(page: Page, base: string, slug: string): Promise<void> {
  await page.goto(`${base}examples/${slug}`);
  await page.waitForFunction(
    s => (window as unknown as { versieraExample?: { slug: string } }).versieraExample?.slug === s,
    slug
  );
  await page.evaluate(async () => {
    const w = window as unknown as {
      versieraExample: { plot: Promise<{ whenIdle(): Promise<void> } | null> };
    };
    await (await w.versieraExample.plot)?.whenIdle();
  });
}

/** Pick (or `pickAll`) at data point (x, y) of the open plot: canvas CSS px from its view. */
async function pickAt(
  page: Page,
  x: number,
  y: number,
  radius: number,
  all = false
): Promise<{ hits: (Hit | null)[]; ids: string[] }> {
  return page.evaluate(
    async ([x, y, radius, all]) => {
      interface P {
        pick(x: number, y: number, o: { radius: number }): Promise<Hit | null>;
        pickAll(x: number, y: number, o: { radius: number }): Promise<Hit[]>;
        cellIds(): string[];
        view: {
          viewport: { xRange: [number, number]; yRange: [number, number] };
          plotRect: { x: number; y: number; width: number; height: number };
        };
      }
      const w = window as unknown as { versieraExample: { plot: Promise<P> } };
      const plot = await w.versieraExample.plot;
      const { viewport, plotRect: r } = plot.view;
      const [x0, x1] = viewport.xRange;
      const [y0, y1] = viewport.yRange;
      const cx = r.x + ((x - x0) / (x1 - x0)) * r.width;
      const cy = r.y + ((y1 - y) / (y1 - y0)) * r.height;
      const hits = all
        ? await plot.pickAll(cx, cy, { radius })
        : [await plot.pick(cx, cy, { radius })];
      return { hits, ids: plot.cellIds() };
    },
    [x, y, radius, all] as const
  );
}

async function counts(page: Page): Promise<{ targets: number; pipelines: number; passes: number }> {
  return page.evaluate(
    () =>
      (
        window as unknown as {
          __pick: { targets: number; pipelines: number; passes: number };
        }
      ).__pick
  );
}

/** One pick: its cell is cell `cell` of the definition (0-based) and its member `member`. */
async function expectHit(
  page: Page,
  what: string,
  [x, y]: [number, number],
  radius: number,
  cell: number | null,
  member = 0
): Promise<void> {
  const { hits, ids } = await pickAt(page, x, y, radius);
  const hit = hits[0];
  if (cell === null) {
    check(hit === null, `${what}: nothing (got ${JSON.stringify(hit)})`);
    return;
  }
  const want = ids[cell];
  check(
    hit !== null && hit.cellId === want && hit.member === member && hit.kind === 'drawing',
    `${what}: ${want} member ${member} (got ${JSON.stringify(hit)})`
  );
}

/** Data point (x, y) of the open plot in page pixels, for the mouse. */
async function pagePoint(page: Page, x: number, y: number): Promise<[number, number]> {
  return page.evaluate(
    async ([x, y]) => {
      interface P {
        view: {
          viewport: { xRange: [number, number]; yRange: [number, number] };
          plotRect: { x: number; y: number; width: number; height: number };
        };
      }
      const w = window as unknown as { versieraExample: { plot: Promise<P> } };
      const plot = await w.versieraExample.plot;
      const { viewport, plotRect: r } = plot.view;
      const [x0, x1] = viewport.xRange;
      const [y0, y1] = viewport.yRange;
      const box = document.querySelector('.viewer canvas')!.getBoundingClientRect();
      return [
        box.left + r.x + ((x - x0) / (x1 - x0)) * r.width,
        box.top + r.y + ((y1 - y) / (y1 - y0)) * r.height,
      ] as [number, number];
    },
    [x, y] as const
  );
}

/** The `select` and `hover` events the open plot fired since the last call (ticket 2314). */
async function events(page: Page): Promise<{ select: unknown[]; hover: unknown[] }> {
  return page.evaluate(() => {
    const w = window as unknown as { __events: { select: unknown[]; hover: unknown[] } };
    const out = { select: [...w.__events.select], hover: [...w.__events.hover] };
    w.__events.select.length = 0;
    w.__events.hover.length = 0;
    return out;
  });
}

/** Cells of `pick-drawings`: the filled region, with the unfilled one after it, and the field under all. */
const REGION = 8;
const FIELD = 10;

async function main(): Promise<void> {
  console.log('building the site…');
  await buildSite(siteDir);
  const { server, base } = await serve(siteDir);
  const browser = await chromium.launch(UNPINNED_LAUNCH);
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await defineName(context);
    await context.addInitScript(instrument);
    const page = await context.newPage();
    const errors = collectErrors(page, [], { everyWarning: true });

    await open(page, base, 'pick-drawings');
    const idle = await counts(page);
    check(
      idle.targets === 0 && idle.pipelines === 0 && idle.passes === 0,
      `never picked: no pick target, pipeline or pass (${JSON.stringify(idle)})`
    );
    await expectHit(page, 'a point of a set', [-3, 2], 0, 0, 0);
    const once = await counts(page);
    await expectHit(page, 'the point after one omit leaves out', [-2, 2], 0, 0, 2);
    const twice = await counts(page);
    check(
      once.passes === 1 && twice.passes === 1 && twice.targets === 1,
      `two picks at rest draw the pass once (${JSON.stringify(once)}, ${JSON.stringify(twice)})`
    );
    await expectHit(page, 'where omit left a point out: the field', [-2.5, 2], 0, FIELD);
    await expectHit(page, 'a text label', [2, 2], 12, 1);
    await expectHit(page, 'a TeX label', [2, 0.7], 12, 2);
    await expectHit(page, 'a curve of a set', [-2, 0], 2, 3, 1);
    await expectHit(page, 'another curve of the set', [-1, -0.5], 2, 3, 2);
    await expectHit(page, 'the disc on top, where two overlap', [-2.3, -2], 0, 4);
    await expectHit(page, 'the disc below, where it shows', [-1.75, -2], 0, 5);
    await expectHit(page, 'a triangle', [2, -2.2], 0, 6);
    await expectHit(page, 'inside its hole: the field', [2.47, -2.42], 0, FIELD);
    await expectHit(page, 'the inside of a region', [-0.2, 2.2], 0, REGION);
    await expectHit(page, 'a region: its outline', [-1, 2.2], 1, REGION);
    await expectHit(page, 'inside a region with no fill: the field', [-0.2, -2.2], 0, FIELD);
    await expectHit(page, 'a region with no fill: its outline', [-1, -2.2], 1, REGION + 1);
    const region = await pickAt(page, -0.2, 2.2, 0, true);
    check(
      region.hits.filter(h => h?.cellId === region.ids[REGION]).length === 1,
      'pickAll: a region once'
    );
    const inside = region.hits.find(h => h?.cellId === region.ids[REGION])?.point ?? [NaN, NaN];
    check(
      Math.hypot(inside[0] + 0.2, inside[1] - 2.2) < 1e-6,
      `a hit inside a region is where the pointer is (got ${JSON.stringify(inside)})`
    );
    // The thin line y = x / 2 - 1/2, a few pixels beside it.
    await expectHit(page, 'beside a thin line: the field', [3, 1.05], 0, FIELD);
    await expectHit(page, 'beside a thin line, within a radius: the line', [3, 1.05], 6, 7);
    await expectHit(page, 'a curve: on it', [3.5, 1.25], 0, 7);
    await expectHit(page, 'off the plot rectangle: nothing', [0, -3.6], 0, null);

    const all = await pickAt(page, -2.3, -2, 0, true);
    const allIds = all.hits.map(h => h?.cellId);
    check(
      JSON.stringify(allIds) === JSON.stringify([all.ids[4], all.ids[5], all.ids[FIELD]]),
      `pickAll: both discs and the field, top first (got ${JSON.stringify(allIds)})`
    );
    const point = (await pickAt(page, 2, -2.2, 0)).hits[0];
    check(
      !!point && Math.abs(point.point[0] - 2) < 0.03 && Math.abs(point.point[1] + 2.2) < 0.03,
      `a hit's point is in data units (got ${JSON.stringify(point?.point)})`
    );

    // Where on the drawing (ticket 2313), each checked against its expression.
    const pixel = 8 / 500; // about a CSS pixel of this view, in data units
    const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
    const line = (await pickAt(page, 3, 1.05, 6)).hits[0];
    check(
      !!line &&
        near(line.point[1], 0.5 * line.point[0] - 0.5, pixel) &&
        line.parameter === line.point[0] &&
        near(line.point[0], 3, 0.1),
      `a graph: the nearest point lies on y = x / 2 - 1/2 and its parameter is x (got ${JSON.stringify(line)})`
    );
    const onSet = (await pickAt(page, -1.98, 0.3, 3)).hits[0];
    check(
      !!onSet &&
        onSet.member === 1 &&
        onSet.point[0] === -2 &&
        near(onSet.parameter ?? NaN, onSet.point[1], 1e-9) &&
        near(onSet.point[1], 0.3, pixel),
      `a parametric curve: on x = -2, its parameter t is y (got ${JSON.stringify(onSet)})`
    );
    const ofSet = (await pickAt(page, -2.97, 2.02, 0)).hits[0];
    check(
      !!ofSet && ofSet.point[0] === -3 && ofSet.point[1] === 2 && ofSet.parameter === undefined,
      `a point of a set: the point itself (got ${JSON.stringify(ofSet)})`
    );
    const label = (await pickAt(page, 2.1, 2, 12)).hits[0];
    check(
      !!label && label.point[0] === 2 && label.point[1] === 2,
      `a text label: its anchor (got ${JSON.stringify(label)})`
    );
    const field = (await pickAt(page, 3, 1.05, 0)).hits[0];
    check(
      !!field &&
        typeof field.value === 'number' &&
        near(field.value, (field.point[0] * field.point[1]) / 4, 1e-12) &&
        near(field.point[0], 3, pixel) &&
        near(field.point[1], 1.05, pixel),
      `a scalar field: x y / 4 at the position (got ${JSON.stringify(field)})`
    );
    const triangle = (await pickAt(page, 2, -2.2, 0)).hits[0];
    check(
      !!triangle && triangle.parameter === undefined && triangle.value === undefined,
      `a shape: nothing to refine, the hit as it was (got ${JSON.stringify(triangle)})`
    );

    // Ticket 2314 (D59 P3): a click selects, a drag does not, `select` and
    // `hover` fire once per change, and `plot.select` fires `select` too.
    {
      await page.evaluate(async () => {
        interface P {
          on(e: string, h: (v: unknown) => void): () => void;
        }
        const w = window as unknown as {
          versieraExample: { plot: Promise<P> };
          __events: { select: unknown[]; hover: unknown[] };
        };
        const plot = await w.versieraExample.plot;
        w.__events = { select: [], hover: [] };
        plot.on('select', s => w.__events.select.push(s));
        plot.on('hover', h => w.__events.hover.push(h));
      });
      const ids = (await pickAt(page, 0, 0, 0)).ids;
      const settle = () => page.waitForTimeout(250);
      const [px, py] = await pagePoint(page, -3, 2);
      await page.mouse.move(px, py);
      await settle();
      const hovered = (await events(page)).hover as (Hit | null)[];
      check(
        hovered.length === 1 && hovered[0]?.cellId === ids[0] && hovered[0]?.member === 0,
        `hover: the point under the pointer, once (got ${JSON.stringify(hovered)})`
      );
      await page.mouse.down();
      await page.mouse.up();
      await settle();
      const clicked = await events(page);
      const hit = clicked.select[0] as Hit | undefined;
      check(
        clicked.select.length === 1 &&
          hit?.cellId === ids[0] &&
          hit.member === 0 &&
          hit.point[0] === -3,
        `a click selects the point, with its hit (got ${JSON.stringify(clicked.select)})`
      );
      await page.mouse.down();
      await page.mouse.up();
      await settle();
      check((await events(page)).select.length === 0, 'a second click there fires nothing');
      const [ex, ey] = await pagePoint(page, 0, 2.6);
      await page.mouse.move(ex, ey);
      await page.mouse.down();
      await page.mouse.move(px, py, { steps: 4 });
      await page.mouse.up();
      await settle();
      check(
        (await events(page)).select.length === 0,
        'a drag that ends on a drawing selects nothing'
      );
      // The pan above draws the plot again, so this pick waits for a frame.
      await page.mouse.move(ex, ey);
      await page.mouse.down();
      await page.mouse.up();
      await page.waitForFunction(
        () => (window as unknown as { __events: { select: unknown[] } }).__events.select.length > 0
      );
      const field = (await events(page)).select as (Hit | null)[];
      check(
        field.length === 1 && field[0]?.cellId === ids[FIELD],
        `a click on the field under it selects the field (got ${JSON.stringify(field)})`
      );
      const selected = await page.evaluate(
        async ([id]) => {
          interface P {
            select(id: string | null, member?: number): void;
            selection(): unknown;
          }
          const w = window as unknown as { versieraExample: { plot: Promise<P> } };
          const plot = await w.versieraExample.plot;
          plot.select(id, 1);
          return plot.selection();
        },
        [ids[3]] as const
      );
      const fired = (await events(page)).select;
      check(
        JSON.stringify(selected) === JSON.stringify({ cellId: ids[3], member: 1 }) &&
          JSON.stringify(fired) === JSON.stringify([{ cellId: ids[3], member: 1 }]),
        `plot.select sets it and fires select (got ${JSON.stringify([selected, fired])})`
      );
    }

    // Ticket 2316: the editor marks the cell of a drawing clicked in the
    // plot, and a cell focused in the editor selects its drawing.
    await open(page, base, 'pick-drawings');
    {
      const state = () =>
        page.evaluate(async () => {
          interface P {
            whenIdle(): Promise<void>;
            cellIds(): string[];
            selection(): { cellId: string; member: number } | null;
            diagnostics(): { severity: string; message: string }[];
          }
          const w = window as unknown as { versieraExample: { plot: Promise<P> } };
          const plot = await w.versieraExample.plot;
          await plot.whenIdle();
          const rows = [...document.querySelectorAll('.cells > .cell')];
          // A note is a row and a cell too: both lists are the definition's.
          const at = plot.selection();
          return {
            selected: at ? plot.cellIds().indexOf(at.cellId) : -1,
            member: at?.member,
            marked: rows.flatMap((r, i) => (r.matches('.is-selected') ? [i] : [])),
            problems: plot
              .diagnostics()
              .filter(d => d.severity === 'error')
              .map(d => d.message),
          };
        });
      // A point of each drawing, by its cell among those that draw.
      const places: [string, number, number, number, number][] = [
        ['a point of a list', 0, 2, -2, 2],
        ['a label', 1, 0, 2, 2],
        ['a curve of a set', 3, 1, -2, 0],
        ['a disc', 4, 0, -2.8, -2],
        ['a triangle', 6, 0, 2, -2.2],
        ['a line', 7, 0, 0, -0.5],
        ['a field', FIELD, 0, 0, 1.3],
      ];
      const first = await page.evaluate(() =>
        [...document.querySelectorAll('.cells > .cell')].findIndex(r => !r.matches('.note'))
      );
      for (const [what, cell, member, x, y] of places) {
        await page.mouse.click(...(await pagePoint(page, x, y)));
        await page
          .waitForFunction(
            i => document.querySelectorAll('.cells > .cell')[i]?.matches('.is-selected'),
            first + cell,
            { timeout: 5000 }
          )
          .catch(() => {});
        const s = await state();
        check(
          s.selected === first + cell &&
            s.member === member &&
            JSON.stringify(s.marked) === JSON.stringify([first + cell]) &&
            s.problems.length === 0,
          `a click on ${what} marks its cell (got ${JSON.stringify(s)})`
        );
      }
      for (const [what, cell] of places) {
        const row = page.locator('.cells > .cell').nth(first + cell);
        await row.locator('.cell-kind').focus();
        const s = await state();
        check(
          s.selected === first + cell &&
            JSON.stringify(s.marked) === JSON.stringify([first + cell]),
          `focusing the cell of ${what} selects it (got ${JSON.stringify(s)})`
        );
      }
      await page.locator('.mode-bar .more-button').click();
      await page.locator('.mode-bar .mode-item').click();
      const text = await page.locator('textarea').last().inputValue();
      check(
        text.includes('"cells"') && !text.includes('selected') && !text.includes('halo'),
        'the JSON has nothing of the editor’s display'
      );
    }

    // Ticket 2314: on the guide figure, a click on empty space clears.
    await open(page, base, 'selected-drawing');
    {
      await page.evaluate(async () => {
        interface P {
          on(e: string, h: (v: unknown) => void): () => void;
        }
        const w = window as unknown as {
          versieraExample: { plot: Promise<P> };
          __events: { select: unknown[]; hover: unknown[] };
        };
        const plot = await w.versieraExample.plot;
        w.__events = { select: [], hover: [] };
        plot.on('select', s => w.__events.select.push(s));
      });
      const until = (n: number) =>
        page.waitForFunction(
          k =>
            (window as unknown as { __events: { select: unknown[] } }).__events.select.length >= k,
          n
        );
      const [wx, wy] = await pagePoint(page, 0, 0);
      await page.mouse.click(wx, wy);
      await until(1);
      const [ox, oy] = await pagePoint(page, 0, -2.5);
      await page.mouse.click(ox, oy);
      await until(2);
      const fired = (await events(page)).select as (Hit | null)[];
      check(
        fired.length === 2 && fired[0]?.cellId === 'wave' && fired[1] === null,
        `a click on the curve selects it, one on empty space clears it (got ${JSON.stringify(fired)})`
      );
    }

    // Ticket 2670: a row scrolled to is in view at the top of the pane (the
    // bar is in the site header, tickets 2706, 2716).
    {
      const size = page.viewportSize()!;
      await page.setViewportSize({ width: size.width, height: 480 });
      await open(page, base, 'pick-drawings');
      const toEnd = () =>
        page.evaluate(() => {
          const pane = document.querySelector('.editor-pane')!;
          pane.scrollTop = pane.scrollHeight;
          return pane.scrollTop;
        });
      /** How far row `i`'s top is below the pane's top, px. */
      const clear = (i: number) =>
        page.evaluate(i => {
          const pane = document.querySelector('.editor-pane')!.getBoundingClientRect();
          const row = document.querySelectorAll('.cells > .cell')[i].getBoundingClientRect();
          return row.top - pane.top;
        }, i);
      const first = await page.evaluate(() =>
        [...document.querySelectorAll('.cells > .cell')].findIndex(r => !r.matches('.note'))
      );
      check((await toEnd()) > 0, 'the list scrolls');
      await page.mouse.click(...(await pagePoint(page, -3, 2)));
      await page.waitForFunction(
        i => document.querySelectorAll('.cells > .cell')[i]?.matches('.is-selected'),
        first
      );
      const clicked = await clear(first);
      check(
        clicked >= 0,
        `a click in the plot: its row is in view at the pane's top (by ${clicked} px)`
      );
      await toEnd();
      await page
        .locator('.cells > .cell')
        .nth(first + 1)
        .locator('.cell-formula')
        .evaluate(e => (e as HTMLElement).focus({ preventScroll: true }));
      await page.keyboard.press('k');
      const moved = await clear(first);
      check(moved >= 0, `k: the row above is in view at the pane's top (by ${moved} px)`);
      await page.setViewportSize(size);
    }

    // Ticket 2315 (D59 P4): `readout`, under the mouse and at a tap.
    await open(page, base, 'readout');
    {
      const shown = () =>
        page.evaluate(async () => {
          interface P {
            whenIdle(): Promise<void>;
            readout: { layer: { shown: { lines: string[]; dot?: number[] } | null } | null };
          }
          const w = window as unknown as { versieraExample: { plot: Promise<P> } };
          const plot = await w.versieraExample.plot;
          await plot.whenIdle();
          return plot.readout.layer?.shown ?? null;
        });
      const says = (what: string, got: Awaited<ReturnType<typeof shown>>, want: RegExp | null) =>
        check(
          want === null ? got === null : want.test(got?.lines.join('; ') ?? ''),
          `readout, ${what} (got ${JSON.stringify(got)})`
        );
      says('before the pointer is over the plot: none', await shown(), null);
      const [cx, cy] = await pagePoint(page, -2.4, 0);
      await page.mouse.move(cx, cy);
      const curve = await shown();
      says('on a curve: its point and parameter', curve, /^\(−2\.4, [^;]*\); t = 3\.1\d*$/);
      check(curve?.dot !== undefined, 'readout, on a curve: a dot');
      await page.mouse.move(...(await pagePoint(page, 0, 2.4)));
      says('on a point of a list: its index', await shown(), /^\(0, 2\.4\); index 1$/);
      const [fx, fy] = await pagePoint(page, -1, -2);
      await page.mouse.move(fx, fy);
      const field = await shown();
      says('on a field: its value', field, /^0\.35\d*$/);
      check(field?.dot === undefined, 'readout, on a field: no dot');
      await page.mouse.move(1, 1);
      says('the mouse left: none', await shown(), null);
      const tap = (x: number, y: number) =>
        page.evaluate(
          async ([x, y]) => {
            const target = document.elementFromPoint(x, y);
            const o = { pointerId: 7, pointerType: 'touch', clientX: x, clientY: y, bubbles: true };
            for (const e of ['pointerdown', 'pointerup', 'pointerleave']) {
              target?.dispatchEvent(new PointerEvent(e, { ...o, button: 0 }));
            }
            // The pick and the frame it asks for.
            for (let i = 0; i < 10; i++) await new Promise(r => requestAnimationFrame(r));
          },
          [x, y] as const
        );
      await tap(fx, fy);
      says('a tap: shown after the finger lifts', await shown(), /^0\.35\d*$/);
      await tap(...(await pagePoint(page, 0, 2.4)));
      says('another tap moves it', await shown(), /index 1$/);

      // Ticket 2691: a dragged point keeps its readout, with the pointer far off it.
      await page.evaluate(async () => {
        interface P {
          set(definition: unknown): void;
          whenIdle(): Promise<void>;
        }
        const w = window as unknown as { versieraExample: { plot: Promise<P> } };
        const plot = await w.versieraExample.plot;
        plot.set({
          display: { readout: true },
          cells: [
            { value: 'a := 0', slider: { min: -3, max: 3 } },
            { value: '(a, 0)', display: { 'point-size': 12 } },
          ],
        });
        await plot.whenIdle();
      });
      await page.mouse.move(...(await pagePoint(page, 0, 0)));
      await page.mouse.down();
      // No wait between the moves: each frame makes the last pick stale.
      for (const x of [0.5, 1, 1.5, 2]) await page.mouse.move(...(await pagePoint(page, x, 2)));
      says('a dragged point: its own, off the pointer', await shown(), /^\(2(\.0\d*)?, 0\)$/);
      await page.mouse.up();
      says('released off the point: none', await shown(), null);
    }

    await open(page, base, 'pick-fields');
    {
      const at: [number, number] = [12, (-Math.PI / 2 - 6 * Math.PI) / 12];
      const w = (await pickAt(page, at[0], at[1], 0)).hits[0];
      const [x, y] = w?.point ?? [NaN, NaN];
      const want = [x * x - y * y, 2 * x * y];
      const v = Array.isArray(w?.value) ? w.value : [NaN, NaN];
      check(
        !!w &&
          near(v[0], want[0], 1e-9) &&
          near(v[1], want[1], 1e-9) &&
          near(w.modulus ?? NaN, Math.hypot(want[0], want[1]), 1e-9) &&
          near(w.argument ?? NaN, Math.atan2(want[1], want[0]), 1e-12),
        `a complex field: z^2 at the position, its modulus and argument (got ${JSON.stringify(w)})`
      );
      const curve = (await pickAt(page, 1, Math.PI / 6, 2)).hits[0];
      check(
        !!curve && curve.parameter === undefined && curve.value === undefined,
        `a curve drawn per pixel: the pixel hit, nothing to refine (got ${JSON.stringify(curve)})`
      );
    }
    await expectHit(page, 'a per-pixel implicit curve', [1, Math.PI / 6], 2, 0);
    // sin(x y) = -1 there: the curve's nearest branch is pixels away.
    await expectHit(
      page,
      'a shader cell where it draws',
      [-12, (-Math.PI / 2 - 34 * Math.PI) / -12],
      0,
      1
    );
    await expectHit(page, 'a complex field', [12, (-Math.PI / 2 - 6 * Math.PI) / 12], 0, 2);
    await expectHit(page, 'a scalar field', [0.2, 0.2], 0, 3);
    await expectHit(
      page,
      'under the shader where its alpha is 0: the scalar field',
      [-12, (-Math.PI / 2 - 10 * Math.PI) / -12],
      0,
      3
    );

    // Ticket 2656: a field leaves no empty space to click, so Escape and a
    // click on the page around the plot clear its selection.
    {
      const selected = () =>
        page.evaluate(async () => {
          interface P {
            whenIdle(): Promise<void>;
            selection(): unknown;
          }
          const w = window as unknown as { versieraExample: { plot: Promise<P> } };
          const plot = await w.versieraExample.plot;
          await plot.whenIdle();
          return {
            on: plot.selection() !== null,
            marked: document.querySelectorAll('.cell.is-selected').length,
          };
        });
      const settles = async (on: boolean, what: string) => {
        let now = await selected();
        for (let i = 0; i < 40 && (now.on !== on || now.marked !== (on ? 1 : 0)); i++) {
          await page.waitForTimeout(50);
          now = await selected();
        }
        check(now.on === on && now.marked === (on ? 1 : 0), `${what} (${JSON.stringify(now)})`);
      };
      await open(page, base, 'complex-power-slider');
      const canvas = page.locator('.viewer canvas').first();
      const clickField = async () => {
        const box = (await canvas.boundingBox())!;
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        await settles(true, 'a click on a field selects it');
      };
      await clickField();
      await page.keyboard.press('Escape');
      await settles(false, 'Escape clears it, with the focus on the page');
      await clickField();
      await page.locator('.cells > .cell.is-selected .cell-formula.rendered').click();
      await page.keyboard.press('Escape');
      await settles(true, 'Escape in a text box closes it, and keeps the selection');
      await page.keyboard.press('Escape');
      await settles(false, 'and Escape on the closed row clears it');
      await clickField();
      await page.locator('.mode-bar button').first().focus();
      await page.keyboard.press('Escape');
      await settles(false, 'Escape on a toolbar button clears it');
      await clickField();
      await page
        .locator('header')
        .first()
        .click({ position: { x: 4, y: 4 } });
      await settles(false, 'a click on the page away from the plot clears it');

      // Ticket 2687: Delete removes the cell whose drawing was clicked, once; Undo puts it back.
      const rowCount = () => page.locator('.cells > .cell').count();
      const rowsBefore = await rowCount();
      await clickField();
      await page.keyboard.press('Delete');
      await page.keyboard.press('Enter');
      await settles(false, 'Delete, then Enter, leaves nothing selected');
      check((await rowCount()) === rowsBefore - 1, 'and removes the cell of the field');
      await page.keyboard.press('Delete');
      check((await rowCount()) === rowsBefore - 1, 'a second Delete removes nothing');
      await page.locator('.cell-undo-button').click();
      check((await rowCount()) === rowsBefore, 'Undo puts the cell back');

      // Tickets 2659, 2663: a row that draws nothing clears it, and so does using its slider.
      await open(page, base, 'implicit-slider');
      // The slider's row, then two curves.
      const curve = page.locator('.cells > .cell .cell-formula.rendered').nth(1);
      await curve.click();
      await settles(true, 'a click on the cell of a curve selects it');
      await page.keyboard.press('Escape');
      await page.locator('.slider-range').first().focus();
      await page.keyboard.press('ArrowRight');
      await settles(false, 'moving a slider clears it: one row is selected');
      await curve.focus();
      await settles(true, 'the row of the curve selects it again');
      await page.keyboard.press('k');
      await settles(false, 'k, to the row of the slider, clears it');
      await page.keyboard.press('j');
      await settles(true, 'and j, back to the curve, selects it again');

      // Ticket 2662: an open color map menu takes Escape first, wherever the focus is.
      await open(page, base, 'airy-disc');
      const field = page.locator('.cells > .cell').last();
      const color = field.locator('.style-row[data-name="scalar-field-color"]');
      const menu = color.locator('.style-expr-menu');
      const written = () => color.locator('.style-expr-source').innerText();
      await field.locator('.cell-kind').focus();
      await settles(true, 'the row of a field selects it');
      await field.locator('.cell-style-toggle').click({ force: true });
      const before = await written();
      for (const inside of [false, true]) {
        const where = inside ? 'in the menu' : 'outside the menu';
        await color.locator('.style-map-chip').click();
        await menu.waitFor();
        if (inside) await menu.locator('button').nth(4).focus();
        else await menu.locator('button').nth(4).hover();
        await page.keyboard.press('Escape');
        check(await menu.isHidden(), `with the focus ${where}, Escape closes the menu`);
        await settles(true, 'and keeps the selection');
        check((await written()) === before, 'and the color map');
      }

      // Tickets 2671, 2679: the style panel closes on Escape, a field typed in first, and follows the selection.
      const shut = async (row: Locator, want: boolean, what: string) => {
        const box = row.locator('.cell-style');
        for (let i = 0; i < 40 && (await box.isHidden()) !== want; i++)
          await page.waitForTimeout(50);
        check((await box.isHidden()) === want, what);
      };
      await color.locator('.style-expr-source').focus();
      await page.keyboard.press('Escape');
      check(
        await color.locator('.style-expr-source').evaluate(e => e !== document.activeElement),
        'Escape in a field of the style panel leaves the field'
      );
      await shut(field, false, 'with the panel still open');
      await page.keyboard.press('Escape');
      await shut(field, true, 'and the next Escape closes the panel');
      await settles(true, 'and keeps the selection');
      await page.keyboard.press('Escape');
      await settles(false, 'and the next Escape clears it');

      await open(page, base, 'pick-drawings');
      const at = (i: number) => page.locator('.cells > .cell').nth(i);
      const openStyle = async (i: number) => {
        await at(i).locator('.cell-style-toggle').click({ force: true });
        await shut(at(i), false, `the style icon of row ${i} opens its panel`);
      };
      await openStyle(0);
      await settles(true, 'and selects its drawing');
      const next = at(3).locator('.cell-formula.rendered');
      await next.scrollIntoViewIfNeeded();
      const top = (await next.boundingBox())!.y;
      await next.click();
      await shut(at(0), true, 'a click on a row below closes it');
      await shut(at(3), false, 'and opens that row’s');
      check(
        await at(3).evaluate(
          e => e.contains(document.activeElement) && !!e.querySelector('textarea')
        ),
        'and the click still opens that row'
      );
      check(top > 0, 'a row below it was in view');
      await at(4).locator('.cell-kind').focus();
      await shut(at(4), false, 'it follows the focus to the next');
      await shut(at(3), true, 'and closes there');
      const [px, py] = await pagePoint(page, -0.2, 0.2);
      await page.mouse.move(px, py);
      await page.mouse.down();
      await page.mouse.move(px + 30, py, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(300);
      await shut(at(4), false, 'panning the plot keeps it open');
      await page.keyboard.press('Escape');
      await shut(at(4), true, 'Escape with the focus on the page closes it');
      await settles(true, 'and keeps the selection');
      await openStyle(4);
      const [qx, qy] = await pagePoint(page, -2, 2);
      await page.mouse.click(qx, qy);
      await shut(at(4), true, 'a click on another drawing closes it');
      const now = page.locator('.cells > .cell.is-selected');
      await shut(now, false, 'and opens that drawing’s');
      await page.waitForTimeout(100);
      check(
        await now.evaluate(e => {
          const pane = e.closest('.cells-editor')!.parentElement!.getBoundingClientRect();
          const style = e.querySelector('.cell-style')!.getBoundingClientRect();
          return style.top < pane.bottom - 40 && style.bottom > pane.top;
        }),
        'in view'
      );
      await page.keyboard.press('Escape');
      await shut(now, true, 'closed with Escape');
      await at(0).locator('.cell-kind').focus();
      await shut(at(0), true, 'it stays closed for the next');

      // A guide page's figure, its cells shown so that the mark can be read.
      await page.goto(`${base}guide/color-fields`);
      const figure = page.locator('.guide-figure-live').first();
      await figure.getByRole('button', { name: 'Cells' }).click();
      const plot = figure.locator('canvas').first();
      const marked = figure.locator('.cell.is-selected');
      const marks = async (count: number, what: string) => {
        for (let i = 0; i < 60 && (await marked.count()) !== count; i++)
          await page.waitForTimeout(50);
        check((await marked.count()) === count, `in a guide figure, ${what}`);
      };
      await plot.waitFor();
      for (const [clear, how] of [
        [() => page.keyboard.press('Escape'), 'Escape'],
        [() => page.locator('h1').first().click(), 'a click on the page'],
      ] as const) {
        // The figure's plot is made as it comes into view: the first click may be early.
        for (let i = 0; i < 20 && (await marked.count()) === 0; i++) {
          await plot.click({ position: { x: 250, y: 150 } });
          await page.waitForTimeout(150);
        }
        await marks(1, 'a click on the field marks its cell');
        await clear();
        await marks(0, `${how} clears it`);
      }
    }

    // Ticket 2606: a canvas past the GPU's largest texture is drawn at a
    // lower pixel ratio, and a pick still finds what is under it.
    const sharp = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 3,
    });
    await defineName(sharp);
    await sharp.addInitScript(instrument);
    const wide = await sharp.newPage();
    const oversized = collectErrors(wide, [], { everyWarning: true });
    await open(wide, base, 'pick-drawings');
    for (const [width, height] of [
      [12000, 300],
      [600, 400],
    ]) {
      const got = await wide.evaluate(
        async ([width, height]) => {
          interface P {
            whenIdle(): Promise<void>;
            diagnostics(): { severity: string; message: string }[];
            view: { dpr: number; cssWidth: number; maxCanvasPx: number };
            container: HTMLElement;
            canvas: HTMLCanvasElement;
          }
          const w = window as unknown as { versieraExample: { plot: Promise<P> } };
          const plot = await w.versieraExample.plot;
          const { style } = plot.container;
          style.cssText += `;position:fixed;left:0;top:0;max-width:none;width:${width}px;height:${height}px`;
          const frame = () => new Promise(done => requestAnimationFrame(done));
          while (plot.view.cssWidth !== width) await frame();
          await frame();
          await plot.whenIdle();
          return {
            px: plot.canvas.width,
            most: plot.view.maxCanvasPx,
            dpr: plot.view.dpr,
            said: plot.diagnostics().filter(d => d.message.includes("screen's resolution")),
          };
        },
        [width, height] as const
      );
      const clamped = width * 3 > got.most;
      check(
        clamped
          ? got.px === got.most && got.said.length === 1 && got.said[0].severity === 'info'
          : got.px === width * 3 && got.dpr === 3 && got.said.length === 0,
        `${width} px wide at ratio 3: ${clamped ? 'the largest canvas, said once' : 'full resolution'} (${JSON.stringify(got)})`
      );
      const name = `${width} px wide`;
      await expectHit(wide, `${name}, a point of a set`, [-3, 2], 0, 0, 0);
      await expectHit(wide, `${name}, a curve of a set`, [-2, 0], 2, 3, 1);
      await expectHit(wide, `${name}, a triangle`, [2, -2.2], 0, 6);
      await expectHit(wide, `${name}, off the plot rectangle: nothing`, [0, -3.9], 0, null);
    }
    await sharp.close();
    errors.push(...oversized.map(e => `oversized: ${e}`));

    check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join('; ')}` : ''}`);
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\n${checks - failures.length}/${checks} checks passed`);
  if (failures.length) {
    console.log(`\n${failures.length} failed:\n${failures.map(f => `  ${f}`).join('\n')}`);
    process.exitCode = 1;
  }
}

await main();
