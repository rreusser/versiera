/**
 * What the viewer does, step by step, with a real `Plot` in headless
 * Chromium: `docs/architecture/viewer.md` is written from this output.
 *
 *   npx tsx examples/viewer-steps/run.ts
 *   npx tsx examples/viewer-steps/run.ts 'x^2 + y^2 = 1'
 *   npx tsx examples/viewer-steps/run.ts --slider a=0:3 'a := 1' 'y = a * sin(x)'
 *
 * With no cells it carries the page's definition through every step:
 * `Plot.create`, `set`, the first frame, a slider move, a pan, a zoom, an
 * edit, a display change, hiding a cell, a pick, a resize, a snapshot.
 * With cells it does the first five for them, and a slider move when
 * there is a slider.
 *
 * Every call the plot makes to the GPU is recorded by `page.ts`, which
 * wraps the browser's WebGPU methods; the plot's code is not changed.
 *
 * Options:
 *   --slider name=min:max   make the cell that defines `name` a slider
 *   --display key=value     a display property for the last cell given
 *   --view x0:x1,y0:y1      the view's ranges (without it the view fits the drawings)
 *   --extended                create the plot with the extended math library
 *   --png file.png          also save the picture after the first frame
 *
 * The browser is the one the plot's tests use: on a machine with no GPU
 * it draws on SwiftShader (in a cloud container, see CLAUDE.md "WebGPU in
 * a cloud container").
 */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { UNPINNED_LAUNCH, collectErrors, defineName, servePages } from '../../test/browser.js';
import type { Steps, StepOptions } from './page.js';

const here = dirname(fileURLToPath(import.meta.url));

// ─── The definition ─────────────────────────────────────────────────────────

interface Cell {
  id?: string;
  value: string;
  slider?: { min: number; max: number };
  display?: Record<string, unknown>;
}
interface Definition {
  view?: Record<string, unknown>;
  cells: Cell[];
}

/** The page's definition: a slider, a curve and a point that read it, and a field. */
const PAGE: Definition = {
  view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
  cells: [
    { id: 'a', value: 'a := 1', slider: { min: 0, max: 3 } },
    { value: 'y = a * sin(x)' },
    { value: '(a, a * sin(a))' },
    { value: 'cos(x) * cos(y) + a' },
  ],
};

const args = process.argv.slice(2);
const sliders = new Map<string, { min: number; max: number }>();
let extended = false;
let png: string | undefined;
let view: Record<string, unknown> | undefined;
const given: Cell[] = [];
for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === '--slider') {
    const [name, span] = (args[++i] ?? '').split('=');
    const [min, max] = (span ?? '').split(':').map(Number);
    sliders.set(name, { min, max });
  } else if (arg === '--display') {
    const [key, ...rest] = (args[++i] ?? '').split('=');
    const text = rest.join('=');
    const last = given[given.length - 1];
    if (last)
      last.display = {
        ...last.display,
        [key]:
          text === 'true'
            ? true
            : text === 'false'
              ? false
              : Number.isNaN(Number(text))
                ? text
                : Number(text),
      };
  } else if (arg === '--view') {
    const [x, y] = (args[++i] ?? '').split(',').map(r => r.split(':').map(Number));
    view = { 'x-range': x, ...(y ? { 'y-range': y } : {}) };
  } else if (arg === '--extended') extended = true;
  else if (arg === '--png') png = args[++i];
  else given.push({ value: arg });
}
for (const cell of given) {
  const name = /^\s*([A-Za-z_]\w*)\s*:=/.exec(cell.value)?.[1];
  const slider = name !== undefined ? sliders.get(name) : undefined;
  if (slider) cell.slider = slider;
}
const whole = given.length === 0;
const definition: Definition = whole ? PAGE : { ...(view ? { view } : {}), cells: given };
const slider = definition.cells.find(c => c.slider);
const sliderName = slider ? /^\s*([A-Za-z_]\w*)/.exec(slider.value)![1] : undefined;
/** Where the slider is moved to: half way from where it is to its greatest value. */
const moved = slider
  ? +((Number(/:=\s*(.*)$/.exec(slider.value)?.[1]) + slider.slider!.max) / 2).toPrecision(3)
  : 0;

// ─── The page ───────────────────────────────────────────────────────────────

const { server, base: url } = await servePages({
  scripts: { page: join(here, 'page.ts') },
  pages: { '/': { script: 'page', html: '<body style="margin:0">' } },
});

const SIZE = { width: 640, height: 400 };
const browser = await chromium.launch(UNPINNED_LAUNCH);
const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
await defineName(page);
const errors = collectErrors(page);
await page.goto(url);
await page.waitForFunction(() => 'steps' in window);

type Held = { steps: Steps };
/** Call one of the page's steps. */
function call<K extends keyof Steps>(
  name: K,
  ...rest: Parameters<Steps[K]>
): Promise<Awaited<ReturnType<Steps[K]>>> {
  return page.evaluate(
    ([n, a]) => {
      const steps = (window as unknown as Held).steps as unknown as Record<
        string,
        (...x: unknown[]) => unknown
      >;
      return steps[n as string](...(a as unknown[]));
    },
    [name, rest] as const
  ) as Promise<Awaited<ReturnType<Steps[K]>>>;
}
const finish = (options: StepOptions = {}): Promise<string> => call('finish', options);

let section = 0;
function head(title: string): void {
  const text = `── ${++section} ${title} `;
  console.log(`\n${text}${'─'.repeat(Math.max(3, 78 - text.length))}\n`);
}
const say = (text: string): void => console.log(text);
const json = (v: unknown): string =>
  JSON.stringify(v, null, 2).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)\s+\]/g, '[$1, $2]');

// ─── The steps ──────────────────────────────────────────────────────────────

try {
  console.log(`\n── the definition ${'─'.repeat(61)}\n`);
  say(json(definition));

  head('Plot.create(container)');
  say(await call('create', SIZE, extended));

  head('plot.set(definition): the cells, and the program for the compiler');
  const set = await call('set', definition);
  say(set.ids);
  say('\nthe program handed to compileProgram\n');
  say(set.input);

  head('plot.set(definition): the plan that came back');
  say(set.plan);

  head('plot.set(definition): a drawing and a layer for each cell');
  say('the cells when set returned\n');
  say(set.cells);
  say('\nwhat set did, in order\n');
  say(set.during || '  (nothing on the GPU)');

  head('after set returned: the first frames');
  say(await finish());
  say('\nthe cells now\n');
  say(await call('cells'));
  say('\nlayers, in the order a frame draws them\n');
  say(await call('layers'));
  say('\nplot.diagnostics()\n');
  say(await call('diagnostics'));
  say('');
  say(await call('describe'));
  if (png !== undefined) {
    const data = await call('png');
    writeFileSync(png, Buffer.from(data.split(',')[1], 'base64'));
    say(`\nsaved ${png}`);
  }

  if (sliderName !== undefined) {
    head(`plot.setValue('${sliderName}', ${moved}): a slider move`);
    await call('begin');
    await call('setValue', sliderName, moved);
    say(await finish());
    say('\nthe evaluator’s slots now\n');
    say(await call('slots'));
  }

  if (whole) {
    // A point of the curve y = 2 sin(x), and the middle of the plot.
    const onCurve = (await call('pixelOf', Math.PI / 2, 2)).map(Math.round) as [number, number];
    const center = (await call('pixelOf', 0, 0)).map(Math.round) as [number, number];

    head("plot.on('hover', …): the pointer comes to rest on the curve");
    await call('begin');
    await call('hover', true);
    await page.mouse.move(onCurve[0] - 40, onCurve[1] - 30);
    await page.mouse.move(onCurve[0], onCurve[1], { steps: 4 });
    await page.waitForTimeout(300);
    say(await finish());

    head('plot.pick(x, y): what is at a pixel');
    await call('begin');
    say(
      `plot.pick(${onCurve[0]}, ${onCurve[1]}), the pixel of the data point (π/2, 2), resolved to\n`
    );
    say(await call('pick', onCurve[0], onCurve[1]));
    say('');
    say(await finish());
    // No listener from here on: a plot nobody asks is not picked from.
    await call('hover', false);

    head('a pan: the pointer drags the plot 120 pixels to the right');
    await page.mouse.move(center[0], center[1]);
    await page.waitForTimeout(300);
    await call('finish');
    await call('begin');
    await page.mouse.down();
    for (let k = 1; k <= 6; k++) {
      await page.mouse.move(center[0] + 20 * k, center[1]);
      await page.waitForTimeout(40);
    }
    await page.mouse.up();
    await page.waitForTimeout(300);
    say(await finish({ list: 'frames' }));
    say('\nthe view now\n');
    say(await call('view'));

    head('a zoom: the wheel turns four notches over the middle of the plot');
    await call('begin');
    for (let k = 0; k < 4; k++) {
      await page.mouse.wheel(0, -120);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(300);
    say(await finish({ list: 'frames' }));
    say('\nthe view now\n');
    say(await call('view'));

    const cells = definition.cells.map(c => ({ ...c }));
    const again = (): Promise<void> =>
      call('setAgain', { ...definition, cells: cells.map(c => ({ ...c })) });

    head('a readout: set again with display.readout true on the curve');
    // The curve y = 2 sin(x) passes through the origin, which is in view.
    const origin = (await call('pixelOf', 0, 0)).map(Math.round) as [number, number];
    cells[1] = { ...cells[1], display: { readout: true } };
    await call('begin');
    await again();
    await page.mouse.move(origin[0], origin[1]);
    await page.waitForTimeout(400);
    say(await finish());
    say('\nlayers, in the order a frame draws them\n');
    say(await call('layers'));
    // The pointer leaves, so that no later step draws a readout.
    await page.mouse.move(790, 590);
    await page.waitForTimeout(300);
    await call('finish');

    head('an edit: set again with the curve’s text changed to y = a * cos(x)');
    cells[1] = { ...cells[1], value: 'y = a * cos(x)' };
    await call('begin');
    await again();
    say(await finish());

    head('an edit: set again with the field’s text changed to cos(x) * sin(y) + a');
    cells[3] = { ...cells[3], value: 'cos(x) * sin(y) + a' };
    await call('begin');
    await again();
    say(await finish());

    head('a display change: set again with the curve’s line-width 5');
    cells[1] = { ...cells[1], display: { readout: true, 'line-width': 5 } };
    await call('begin');
    await again();
    say(await finish());

    head('hiding a cell: set again with display.visible false on the field');
    cells[3] = { ...cells[3], display: { visible: false } };
    await call('begin');
    await again();
    say(await finish());
    say('\nlayers, in the order a frame draws them\n');
    say(await call('layers'));

    head('removing a cell: set again without the point');
    cells.splice(2, 1);
    await call('begin');
    await again();
    say(await finish());
    say('\nthe cells now\n');
    say(await call('cells'));

    head('a resize: the container goes from 640 × 400 to 480 × 300');
    await call('begin');
    await call('resize', 480, 300);
    await page.waitForTimeout(300);
    say(await finish({ list: 'frames' }));
    say('\nthe view now\n');
    say(await call('view'));

    head('plot.snapshot(): the live state as a definition');
    say(json(JSON.parse(await call('snapshot'))));

    head('the GPU device is lost: the browser’s GPU process ends');
    await call('begin');
    const session = await browser.newBrowserCDPSession();
    await session.send('Browser.crashGpuProcess' as never).catch(() => {});
    await page.waitForTimeout(1500);
    say(await finish({ list: 'frames' }));
    say('\nplot.diagnostics()\n');
    say(await call('diagnostics'));
  }

  if (errors.length > 0) {
    console.log(`\n── console errors ${'─'.repeat(61)}\n`);
    for (const e of errors) say(e);
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}
