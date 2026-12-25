import test from 'tape';
import { SchemaError, type PlotCreateOptions } from '@versiera/plot';
import {
  mountViewer,
  describeCreateError,
  siteEvaluation,
  type ViewerPlot,
} from '../src/viewer.js';

class FakePlot implements ViewerPlot {
  sets: unknown[] = [];
  destroyed = false;
  set(definition: unknown): void {
    if (definition === 'bad') throw new SchemaError(['cells'], 'expected array');
    this.sets.push(definition);
  }
  destroy(): void {
    this.destroyed = true;
  }
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => ((resolve = res), (reject = rej)));
  return { promise, resolve, reject };
}

const fakeEl = () => ({ textContent: '' }) as unknown as HTMLElement;

test('viewer: sets before ready are applied in order once ready', async t => {
  const d = deferred<FakePlot>();
  const v = mountViewer(fakeEl(), { text: null, create: () => d.promise });
  v.set({ cells: ['a'] });
  v.set({ display: {} });
  t.equal(v.plot, null, 'no plot yet');
  const fake = new FakePlot();
  d.resolve(fake);
  await v.ready;
  t.equal(v.plot, fake);
  t.deepEqual(fake.sets, [{ cells: ['a'] }, { display: {} }]);
  v.set({ cells: ['b'] });
  t.deepEqual(fake.sets.at(-1), { cells: ['b'] }, 'later sets go straight through');
  t.end();
});

test('viewer: SchemaError from set goes to onError (queued and direct)', async t => {
  const errors: Error[] = [];
  const fake = new FakePlot();
  const v = mountViewer(fakeEl(), {
    text: null,
    create: async () => fake,
    onError: e => errors.push(e),
  });
  v.set('bad');
  v.set({ cells: ['ok'] });
  await v.ready;
  t.doesNotThrow(() => v.set('bad'));
  t.equal(errors.length, 2);
  t.ok(errors.every(e => e instanceof SchemaError));
  t.deepEqual(fake.sets, [{ cells: ['ok'] }], 'a bad definition does not block later ones');
  t.end();
});

test('viewer: no WebGPU shows a one-line explanation', async t => {
  const el = fakeEl();
  const errors: Error[] = [];
  const err = new Error('WebGPU not available: navigator.gpu is undefined');
  err.name = 'WebGPUNotSupportedError';
  const v = mountViewer(el, {
    text: null,
    create: async () => {
      throw err;
    },
    onError: e => errors.push(e),
  });
  v.set({ cells: ['a'] });
  t.equal(await v.ready, null);
  t.equal(el.textContent, describeCreateError(err));
  t.match(el.textContent ?? '', /^WebGPU not available: navigator\.gpu is undefined$/);
  t.notOk(/\n/.test(el.textContent ?? ''), 'one line');
  t.equal(errors[0], err);
  t.end();
});

test('viewer: destroy before ready destroys the plot when it arrives', async t => {
  const d = deferred<FakePlot>();
  const v = mountViewer(fakeEl(), { text: null, create: () => d.promise });
  v.set({ cells: ['a'] });
  v.destroy();
  const fake = new FakePlot();
  d.resolve(fake);
  t.equal(await v.ready, null);
  t.ok(fake.destroyed);
  t.deepEqual(fake.sets, []);
  t.end();
});

test('viewer: text is left to Plot.create unless set (ticket 0155)', async t => {
  const seen: PlotCreateOptions[] = [];
  const create = async (_el: HTMLElement, o: PlotCreateOptions) => (seen.push(o), new FakePlot());
  await mountViewer(fakeEl(), { create }).ready;
  await mountViewer(fakeEl(), { text: null, create }).ready;
  await mountViewer(fakeEl(), { text: false, create }).ready;
  const atlas = { atlasUrl: 'a.png', metadataUrl: 'a.json' };
  await mountViewer(fakeEl(), { text: atlas, create }).ready;
  const text = (o: PlotCreateOptions) => ('text' in o ? { text: o.text } : {});
  t.deepEqual(text(seen[0]), {}, 'omitted → no text option, so the bundled default applies');
  t.deepEqual(text(seen[1]), { text: false }, 'null → text off');
  t.deepEqual(text(seen[2]), { text: false }, 'false → text off');
  t.deepEqual(text(seen[3]), { text: atlas }, 'explicit atlas passed through');
  t.end();
});

test('viewer: passes the extended math library to Plot.create (ticket 0080)', async t => {
  const seen: PlotCreateOptions[] = [];
  const create = async (_el: HTMLElement, o: PlotCreateOptions) => (seen.push(o), new FakePlot());
  await mountViewer(fakeEl(), { create }).ready;
  await mountViewer(fakeEl(), { libraries: [], create }).ready;
  t.deepEqual(
    seen[0].libraries?.map(l => l.name),
    ['extended'],
    'by default, the site passes the extended library'
  );
  t.deepEqual(seen[1].libraries, [], 'an explicit list replaces it');
  t.end();
});

test("viewer: the site's worker, and the address's choice of place (ticket 0854)", async t => {
  const seen: PlotCreateOptions[] = [];
  const create = async (_el: HTMLElement, o: PlotCreateOptions) => (seen.push(o), new FakePlot());
  await mountViewer(fakeEl(), { create }).ready;
  await mountViewer(fakeEl(), { libraries: [], create }).ready;
  await mountViewer(fakeEl(), { evaluation: 'main', create }).ready;
  const own = seen[0].evaluation;
  t.ok(typeof own === 'object' && typeof own.worker === 'function', 'the site’s worker');
  t.equal(typeof own === 'object' ? own.inlineMs : 'none', undefined, 'placed by cost');
  t.equal(seen[1].evaluation, undefined, 'other libraries: Plot.create chooses');
  t.equal(seen[2].evaluation, 'main', 'an explicit choice is passed through');
  t.equal(siteEvaluation('?evaluation=main'), 'main', '?evaluation=main');
  const all = siteEvaluation('?a=1&evaluation=worker');
  t.equal(typeof all === 'object' ? all.inlineMs : 'none', 0, '?evaluation=worker: every run');
  t.end();
});

test('viewer: checks WebGPU support before creating (ticket 0131)', async t => {
  const el = fakeEl();
  const errors: Error[] = [];
  let created = 0;
  const v = mountViewer(el, {
    text: null,
    supported: async () => false,
    create: async () => (created++, new FakePlot()),
    onError: e => errors.push(e),
  });
  t.equal(await v.ready, null);
  t.equal(created, 0, 'Plot.create is not called');
  t.equal(errors[0]?.name, 'WebGPUNotSupportedError');
  t.match(el.textContent ?? '', /^WebGPU not available: no WebGPU adapter/);
  t.notOk(/\n/.test(el.textContent ?? ''), 'one line');

  const ok = mountViewer(fakeEl(), {
    supported: async () => true,
    create: async () => (created++, new FakePlot()),
  });
  t.ok(await ok.ready, 'supported → created');
  t.equal(created, 1);
  t.end();
});

test('viewer: the plot is created in the theme and follows it (ticket 0311)', async t => {
  let current: 'light' | 'dark' = 'dark';
  const listeners = new Set<(theme: 'light' | 'dark') => void>();
  const theme = {
    current: () => current,
    subscribe: (l: (theme: 'light' | 'dark') => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  const themes: string[] = [];
  const fake = Object.assign(new FakePlot(), { setColorScheme: (x: string) => themes.push(x) });
  let created: PlotCreateOptions | null = null;
  const v = mountViewer(fakeEl(), {
    text: null,
    theme,
    create: async (_el, o) => ((created = o), fake),
  });
  await v.ready;
  t.equal(created!.colorScheme, 'dark', 'created dark');
  current = 'light';
  for (const l of listeners) l('light');
  t.deepEqual(themes, ['light'], 'a change reaches the plot');
  v.destroy();
  t.equal(listeners.size, 0, 'destroy unsubscribes');
  t.end();
});

test('viewer: the plot takes the site text size as its text-scale (ticket 0451)', async t => {
  let current = 1.25;
  const listeners = new Set<(scale: number) => void>();
  const textScale = {
    current: () => current,
    subscribe: (l: (scale: number) => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
  const styles: unknown[] = [];
  const fake = Object.assign(new FakePlot(), { setStyle: (s: unknown) => styles.push(s) });
  let created: PlotCreateOptions | null = null;
  const v = mountViewer(fakeEl(), {
    text: null,
    textScale,
    create: async (_el, o) => ((created = o), fake),
  });
  await v.ready;
  t.deepEqual(created!.style, { 'text-scale': 1.25 }, 'created at the site size');
  current = 1.5;
  for (const l of listeners) l(1.5);
  t.deepEqual(styles, [{ 'text-scale': 1.5 }], 'a change reaches the plot');
  v.destroy();
  t.equal(listeners.size, 0, 'destroy unsubscribes');

  current = 1;
  let plain: PlotCreateOptions | null = null;
  const w = mountViewer(fakeEl(), {
    text: null,
    textScale,
    create: async (_el, o) => ((plain = o), new FakePlot()),
  });
  await w.ready;
  t.equal(plain!.style, undefined, 'at 1 the plot gets no style option');
  w.destroy();
  t.end();
});
