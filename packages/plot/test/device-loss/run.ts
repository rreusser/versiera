/**
 * A lost GPU device (ticket 2607), in headless Chromium: the browser's GPU
 * process is ended, as a driver reset ends it, and every plot on the page
 * says so and then draws the same picture on another device. Also a device
 * destroyed on purpose and one that cannot be replaced, which are not
 * recovered: one error, and `whenIdle` and `pick` still resolve. And a
 * plot's own end (ticket 2822): what `destroy` and a start that fails
 * leave behind, which is nothing.
 *
 * Last, a GPU error nothing catches is said once (ticket 2820).
 *
 *   npm run test:device-loss
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import type { Plot } from '../../src/main.js';
import { LOCAL_GPU, UNPINNED_LAUNCH, collectErrors, defineName, servePages } from '../browser.js';

const here = dirname(fileURLToPath(import.meta.url));
const failures: string[] = [];
let checks = 0;
function check(ok: boolean, what: string): void {
  checks++;
  console.log(`${ok ? 'ok    ' : 'FAIL  '} ${what}`);
  if (!ok) failures.push(what);
}

/** What the page holds; `said` is every list of errors a plot published. */
interface Held {
  ready: Promise<Plot[]>;
  firstDraw: Promise<number>;
  said: string[][];
  /** The device each `init` of an attached layer was given, and how often it was destroyed. */
  layer: { devices: GPUDevice[]; destroyed: number };
}

const { server, base: url } = await servePages({
  scripts: { page: join(here, 'page.ts') },
  pages: { '/': { script: 'page', html: '' } },
});

const errors: string[] = [];
async function open(browser: Browser, quiet = false): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1200, height: 300 } });
  await defineName(page);
  // Its errors are what a quiet page is for.
  collectErrors(page, quiet ? [] : errors);
  await page.goto(url);
  await page.evaluate(async () => {
    const held = window as unknown as Held;
    const plots = await held.ready;
    await held.firstDraw;
    held.said = plots.map(() => []);
    plots.forEach((plot, i) =>
      plot.on('diagnostics', list => {
        const found = list.filter(d => d.severity === 'error').map(d => d.message);
        held.said[i].push(found.join(' | '));
      })
    );
    const layer = (held.layer = { devices: [], destroyed: 0 } as Held['layer']);
    plots[2].attachLayer({
      init: ({ device }) => void layer.devices.push(device),
      frame: () => {},
      destroy: () => void layer.destroyed++,
    });
    plots[0].setValue('a', 2);
    await Promise.all(plots.map(p => p.whenIdle()));
  });
  return page;
}

/** End the GPU process; resolve once every plot has published an error, with ms until it draws again. */
async function crash(browser: Browser, page: Page): Promise<number> {
  const session = await browser.newBrowserCDPSession();
  const recovered = page.evaluate(async () => {
    const held = window as unknown as Held;
    const plots = await held.ready;
    while (held.said.some(s => !s.some(m => m.includes('device was lost')))) {
      await new Promise(done => setTimeout(done, 1));
    }
    const t = performance.now();
    await Promise.all(plots.map(p => p.whenIdle()));
    return performance.now() - t;
  });
  await session.send('Browser.crashGpuProcess' as never).catch(() => {});
  return recovered;
}

/** What a plot says of a layer whose every frame has an error the device reports to nobody (ticket 2820). */
async function refused(
  browser: Browser
): Promise<{ frames: number; events: number; said: string[] }> {
  const page = await open(browser, true);
  const found = await page.evaluate(async () => {
    const plot = (await (window as unknown as Held).ready)[0];
    let frames = 0;
    let events = 0;
    let device: GPUDevice;
    plot.on('diagnostics', () => events++);
    plot.attachLayer({
      init: services => void (device = services.device),
      frame: () => {
        frames++;
        device.createBuffer({ size: 16, usage: 0 });
      },
      destroy: () => {},
    });
    const errors = () => plot.diagnostics().filter(d => d.severity === 'error');
    // Frames, not time: a busy machine draws fewer in as many turns.
    for (let i = 0; frames < 10 || i < 20 || errors().length === 0; i++) {
      plot.setValue('a', 1 + (i % 100) / 100);
      await new Promise(done => requestAnimationFrame(done));
    }
    await device!.queue.onSubmittedWorkDone();
    return { frames, events, said: errors().map(d => d.message) };
  });
  await page.close();
  return found;
}

/** What each end of a plot leaves behind or does that it should not; nothing, when it is right. */
async function lifetimes(browser: Browser): Promise<{ what: string; left: string[] }[]> {
  const page = await open(browser);
  const ends = await page.evaluate(async () => {
    const { Plot: P } = window as unknown as { Plot: typeof Plot };
    // Everything that outlives a plot unless it is let go, by kind.
    const held = new Map<string, Set<unknown>>();
    const of = (kind: string) => held.get(kind) ?? held.set(kind, new Set()).get(kind)!;
    const listeners = new Map<unknown, Map<string, Set<unknown>>>();
    const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype;
    // A canvas that is gone takes its own listeners with it.
    const outside = (target: unknown) =>
      target === window || target === document || target instanceof MediaQueryList;
    EventTarget.prototype.addEventListener = function (type, fn, o) {
      const on = this ?? window;
      if (outside(on)) {
        const types = listeners.get(on) ?? listeners.set(on, new Map()).get(on)!;
        (types.get(type) ?? types.set(type, new Set()).get(type)!).add(fn);
      }
      return add.call(on, type, fn, o);
    };
    EventTarget.prototype.removeEventListener = function (type, fn, o) {
      listeners
        .get(this ?? window)
        ?.get(type)
        ?.delete(fn);
      return remove.call(this ?? window, type, fn, o);
    };
    const { observe, disconnect } = ResizeObserver.prototype;
    ResizeObserver.prototype.observe = function (...a) {
      of('resize observer').add(this);
      return observe.apply(this, a);
    };
    ResizeObserver.prototype.disconnect = function () {
      of('resize observer').delete(this);
      return disconnect.call(this);
    };
    let made = 0;
    const request = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (d) {
      const device = await request.call(this, d);
      of('device').add(device);
      const end = device.destroy.bind(device);
      device.destroy = () => {
        of('device').delete(device);
        end();
      };
      return device;
    };
    for (const name of [
      'createBuffer',
      'createTexture',
      'createShaderModule',
      'createRenderPipeline',
      'createRenderPipelineAsync',
      'createBindGroup',
    ] as const) {
      const was = GPUDevice.prototype[name] as (...a: unknown[]) => unknown;
      GPUDevice.prototype[name] = function (this: GPUDevice, ...a: unknown[]) {
        made++;
        return was.apply(this, a);
      } as never;
    }
    const box = document.createElement('div');
    box.style.cssText = 'width:300px;height:200px';
    document.body.append(box);
    const left = () => [
      ...[...held].flatMap(([kind, set]) => (set.size ? [`${set.size} ${kind}`] : [])),
      ...[...listeners.values()].flatMap(types =>
        [...types].flatMap(([type, set]) => (set.size ? [`${set.size} ${type} listener`] : []))
      ),
      ...(box.childElementCount ? [`${box.childElementCount} element`] : []),
    ];
    const ends: { what: string; left: string[] }[] = [];
    const clear = () => {
      held.clear();
      listeners.clear();
      box.replaceChildren();
    };

    const plot = await P.create(box, { colorScheme: 'auto' });
    const cells = [{ value: 'a := 1', slider: { min: 0, max: 3 } }, { value: 'y = a * x' }];
    plot.set({ cells });
    let ended = 0;
    const attached = plot.attachLayer({ frame: () => {}, destroy: () => void ended++ });
    await plot.whenIdle();
    const during = left();
    ends.push({
      what: 'the counts see what a live plot holds',
      left: ['device', 'resize observer', 'change listener', 'element'].filter(
        kind => !during.some(l => l.endsWith(kind))
      ),
    });
    plot.destroy();
    ends.push({ what: '`destroy` leaves nothing behind', left: left() });

    made = 0;
    let started = 0;
    plot.set({ cells: [{ value: 'y = x^2' }, { value: 'sin(x) * y' }] });
    plot.setValue('a', 2);
    plot.setStyle({ axis: { color: 'red' } } as never);
    plot.setColorScheme('auto');
    const late = plot.attachLayer({ init: () => void started++, frame: () => {} });
    late.invalidate();
    late.detach();
    attached.detach();
    await plot.whenIdle();
    await new Promise(done => setTimeout(done, 200));
    ends.push({
      what: 'nor do calls after it, which make nothing',
      left: [
        ...left(),
        ...(made ? [`${made} GPU objects made`] : []),
        ...(started ? ['a layer started'] : []),
        ...(ended !== 1 ? [`a layer ended ${ended} times`] : []),
      ],
    });

    const bad = { atlasUrl: '/none.png', metadataUrl: '/none.json' };
    const requestAdapter = navigator.gpu.requestAdapter;
    const fails: [string, () => Promise<unknown>][] = [
      [
        'a bad selection halo',
        () => P.create(box, { selectionHalo: { width: 2, color: 'no such color' } }),
      ],
      ['a font that does not load', () => P.create(box, { text: bad })],
      [
        'a library that defines `sin` again',
        () =>
          P.create(box, {
            libraries: [
              {
                name: 'sine',
                operations: [
                  {
                    name: 'sin',
                    signatures: [{ argTypes: ['real'], returnType: 'real', targets: {} }],
                  },
                ],
              },
            ] as never,
          }),
      ],
      [
        'no WebGPU adapter',
        () => {
          navigator.gpu.requestAdapter = () => Promise.resolve(null);
          return P.create(box);
        },
      ],
    ];
    for (const [why, start] of fails) {
      clear();
      const threw = await start().then(
        () => false,
        () => true
      );
      ends.push({
        what: `a start that fails (${why}) leaves nothing`,
        left: [...(threw ? [] : ['it did not fail']), ...left()],
      });
    }
    navigator.gpu.requestAdapter = requestAdapter;
    return ends;
  });
  await page.close();
  // The font is missing on purpose.
  for (let i = errors.length - 1; i >= 0; i--) if (/404/.test(errors[i])) errors.splice(i, 1);
  return ends;
}

const launch = () => chromium.launch(UNPINNED_LAUNCH);
let browser = await launch();
try {
  let page = await open(browser);
  const before = await page.screenshot();
  const first = await page.evaluate(() => (window as unknown as Held).firstDraw);
  // SwiftShader takes seconds to draw these at all, the first time too.
  const most = LOCAL_GPU ? 1000 : 2 * first + 1000;
  const ms = await crash(browser, page);
  check(
    ms < most,
    `three plots draw again ${ms.toFixed(0)} ms after their devices are lost (the first time took ${first.toFixed(0)} ms)`
  );
  check((await page.screenshot()).equals(before), 'the same picture, the moved slider with it');
  const after = await page.evaluate(async () => {
    const held = window as unknown as Held;
    const plots = await held.ready;
    const errorsNow = plots.flatMap(p => p.diagnostics().filter(d => d.severity === 'error'));
    const box = document.querySelector('#plot-1 canvas')!.getBoundingClientRect();
    const hit = await plots[1].pick(box.width / 2, box.height / 2, { radius: 2 });
    plots[0].setValue('a', 1);
    await plots[0].whenIdle();
    const { devices, destroyed } = held.layer;
    const now = (plots[2] as unknown as { gpu: { device: GPUDevice } }).gpu.device;
    const layer = devices.length === 2 && devices[1] === now && destroyed === 1;
    return { said: held.said, errorsNow: errorsNow.length, hit: hit?.cellId, layer };
  });
  check(
    after.said.every(s => s.filter(m => m !== '').length === 1 && s.at(-1) === ''),
    `each says it once, and then that it is well (${JSON.stringify(after.said)})`
  );
  check(after.errorsNow === 0, 'no error is left');
  check(after.layer, 'an attached layer is set up again with the new device');
  check(after.hit === 'cell-2', `a pick works on the new device (got ${after.hit})`);
  check(!(await page.screenshot()).equals(before), 'a slider moves the drawing on it');
  await browser.close();

  browser = await launch();
  page = await open(browser);
  const destroyed = await page.evaluate(async () => {
    const plots = await (window as unknown as Held).ready;
    const inner = plots[0] as unknown as { gpu: { device: GPUDevice } };
    const { device } = inner.gpu;
    const waiting = plots[0].whenIdle();
    device.destroy();
    await device.lost;
    plots[0].setValue('a', 0.5);
    await waiting;
    await plots[0].whenIdle();
    plots[0].set({ cells: [{ value: 'y = x' }, { value: 'x * y' }] });
    await plots[0].whenIdle();
    const none = [await plots[0].pick(100, 100), (await plots[0].pickAll(100, 100)).length];
    const list = plots[0].diagnostics().filter(d => d.severity === 'error');
    return { same: inner.gpu.device === device, none, list };
  });
  check(
    destroyed.same &&
      destroyed.list.length === 1 &&
      /was destroyed/.test(destroyed.list[0].message),
    `a device destroyed on purpose: one error, no other device (${JSON.stringify(destroyed.list)})`
  );
  check(
    destroyed.none[0] === null && destroyed.none[1] === 0,
    '`set`, `whenIdle` and the picks return'
  );

  const again = await page.evaluate(async () => {
    const plot = (await (window as unknown as Held).ready)[2];
    const inner = plot as unknown as { deviceLost(reason: string): Promise<void> };
    const errors = () => plot.diagnostics().filter(d => d.severity === 'error').length;
    const left: number[] = [];
    for (let i = 0; i < 4; i++) {
      await inner.deviceLost('unknown');
      await plot.whenIdle();
      left.push(errors());
    }
    return left;
  });
  check(again.join() === '0,0,0,1', `the fourth loss in a row is the last (${again})`);

  await page.evaluate(() => {
    navigator.gpu.requestAdapter = () => Promise.resolve(null);
  });
  const gone = await page.evaluate(async () => {
    const held = window as unknown as Held;
    held.said.forEach(s => (s.length = 0));
    return (await held.ready).length;
  });
  const pending = page.evaluate(async () => {
    const plots = await (window as unknown as Held).ready;
    const lost = () => plots[1].diagnostics().some(d => d.message.includes('device was lost'));
    while (!lost()) await new Promise(done => setTimeout(done, 5));
    await plots[1].whenIdle();
    return plots[1]
      .diagnostics()
      .filter(d => d.severity === 'error')
      .map(d => d.message);
  });
  const session = await browser.newBrowserCDPSession();
  await session.send('Browser.crashGpuProcess' as never).catch(() => {});
  const said = await pending;
  check(
    gone === 3 && said.length === 1 && /no other device/.test(said[0]),
    `no other device to be had: it says so, and \`whenIdle\` resolves (${JSON.stringify(said)})`
  );

  const { frames, events, said: heard } = await refused(browser);
  check(
    frames >= 10 && events === 1 && heard.length === 1 && /refused part of a frame/.test(heard[0]),
    `an error nobody caught is one diagnostic, not one a frame (${frames} frames, ${events} events: ${JSON.stringify(heard)})`
  );

  const ends = await lifetimes(browser);
  for (const { what, left } of ends) {
    check(left.length === 0, `${what}${left.length ? `: ${left.join('; ')}` : ''}`);
  }
  check(errors.length === 0, `no console errors${errors.length ? `: ${errors.join('; ')}` : ''}`);
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${checks - failures.length}/${checks} checks passed`);
if (failures.length) process.exitCode = 1;
