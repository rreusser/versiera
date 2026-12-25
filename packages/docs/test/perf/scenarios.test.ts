/**
 * The perf scenarios (ticket 2252, `test/images/perf-scenarios.json`)
 * cover the library: every stage kind and every renderer is the main cost
 * of a scenario, and each scenario's claims hold for its definition,
 * planned headless. A new stage kind fails the type check below until a
 * scenario stresses it; a new renderer file fails the renderer test.
 */
import test from 'tape';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { corpusFiles } from '../corpus-files.js';
import { RENDERERS, STAGE_KINDS, plannedKinds } from './plan-kinds.js';
import { loadScenarios, quickSubset, scenarioProblems, type ScenariosFile } from './scenarios.js';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..', '..', '..');
const RENDERER_DIR = join(repo, 'packages', 'plot', 'src', 'render', 'webgpu');

/** Files of the renderer directory that draw nothing themselves, and why no scenario names them. */
const NOT_RENDERERS: Record<string, string> = {
  'frame-depth': 'the depth buffer the line renderer counts in',
  mark: 'the types of a selection’s halo',
  'far-geometry': 'the f64 clip of shapes far larger than the view',
  main: 'the directory’s exports',
  device: 'the device and canvas, made once per plot',
  'shader-check': 'reads a module’s compile status',
  'ask-pipeline': 'asks for the renderers’ pipelines together (ticket 2648)',
  'uniform-layout': 'a uniform struct’s WGSL and offsets, from one table (ticket 2843)',
  'domain-coloring-wgsl': 'the complex field’s shader, in parts (ticket 2843)',
  dash: 'a WGSL chunk every line and shape includes',
  pick: 'the pick variants’ shared WGSL and uniforms (ticket 2312), drawn only when something picks',
  'pick-pass': 'the pick target and its readback (ticket 2312), drawn only when something picks',
};

const file = loadScenarios();
const corpus = new Map(corpusFiles().map(f => [f.slug, f]));

const definitionOf = (slug: string, own: unknown): unknown =>
  own !== undefined ? own : corpus.get(slug)?.load().definition;

test('perf scenarios: the file is well formed', t => {
  t.deepEqual(scenarioProblems(file), [], 'no problems');
  const bad = {
    scenarios: [
      { name: 'A', slug: 's', about: '', stresses: { stages: [], renderers: [] }, gestures: [] },
      {
        name: 'b',
        slug: 's',
        about: 'x',
        stresses: { stages: [], renderers: [] },
        gestures: [{ kind: 'fling' }, { kind: 'pan', dx: 1, dy: 2 }, { kind: 'time', ms: 5, x: 1 }],
      },
    ],
    plans: [{ slug: 'p' }, { slug: 'p' }],
  } as unknown as ScenariosFile;
  t.deepEqual(scenarioProblems(bad), [
    'scenarios[0] (A): name is a kebab-case string',
    'scenarios[0] (A): about says what it measures',
    'scenarios[0] (A): gestures is a non-empty list',
    'scenarios[1] (b).gestures[0]: kind is one of pan, wheel, slider, time, resize',
    'scenarios[1] (b).gestures[1]: pan needs steps, a number',
    'scenarios[1] (b).gestures[2]: time has no x',
    'plans[1]: p is listed twice',
  ]);
  t.end();
});

test('perf scenarios: every stage kind is the main cost of a scenario, and of a quick one', t => {
  const quick = quickSubset(file);
  for (const kind of Object.keys(STAGE_KINDS)) {
    const by = file.scenarios.filter(s => s.stresses.stages.includes(kind)).map(s => s.name);
    t.ok(by.length > 0, `${kind}: ${by.join(', ') || 'no scenario stresses it'}`);
    t.ok(
      quick.scenarios.some(s => s.stresses.stages.includes(kind)),
      `${kind}: a --quick scenario stresses it`
    );
  }
  for (const s of file.scenarios) {
    for (const k of s.stresses.stages) t.ok(k in STAGE_KINDS, `${s.name}: ${k} is a stage kind`);
  }
  t.end();
});

test('perf scenarios: every renderer is the main cost of a scenario', t => {
  const files = readdirSync(RENDERER_DIR)
    .filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map(f => f.slice(0, -3));
  for (const f of files) {
    if (f in NOT_RENDERERS) continue;
    t.ok(f in RENDERERS, `${f}.ts: listed in RENDERERS with the drawables that use it`);
    const by = file.scenarios.filter(s => s.stresses.renderers.includes(f)).map(s => s.name);
    t.ok(by.length > 0, `${f}: ${by.join(', ') || 'no scenario stresses it'}`);
  }
  for (const s of file.scenarios) {
    for (const r of s.stresses.renderers) t.ok(files.includes(r), `${s.name}: ${r}.ts exists`);
  }
  t.end();
});

for (const s of file.scenarios) {
  test(`perf scenario ${s.name}: its definition does what it claims`, t => {
    t.ok(corpus.has(s.slug), `${s.slug} is a docs entry`);
    const definition = definitionOf(s.slug, s.definition);
    const planned = plannedKinds(definition);
    t.deepEqual(planned.errors, [], 'plans with no errors');
    for (const k of s.stresses.stages) {
      t.ok(planned.stages.has(k), `plans a ${k} stage (has ${[...planned.stages].join(', ')})`);
    }
    for (const r of s.stresses.renderers) {
      const uses = RENDERERS[r];
      if (!uses) continue;
      t.ok(
        uses.some(d => planned.drawables.has(d)),
        `draws with ${r}: one of ${uses.join(', ')} (draws ${[...planned.drawables].join(', ')})`
      );
    }
    const cells =
      (definition as { cells?: { value?: unknown; slider?: unknown; editable?: unknown }[] })
        .cells ?? [];
    // A slider, or a name an editable cell defines, a destructure's parts
    // included (D60 E5): what `setValue` moves.
    const sliders = cells
      .filter(c => (c.slider !== undefined || c.editable === true) && typeof c.value === 'string')
      .flatMap(c =>
        (c.value as string)
          .split(':=')[0]
          .replace(/[()]/g, '')
          .split(',')
          .map(n => n.trim())
      );
    for (const g of s.gestures) {
      if (g.kind === 'slider')
        t.ok(
          sliders.includes(g.name),
          `${g.name} is a value setValue moves (${sliders.join(', ')})`
        );
      if (g.kind === 'time')
        t.ok(planned.host.has('time'), 'a time gesture watches a plot that reads time');
    }
    t.end();
  });
}

test('perf scenarios: the plot.set entries exist', t => {
  for (const p of file.plans) t.ok(corpus.has(p.slug), `${p.slug} is a docs entry`);
  t.ok(quickSubset(file).plans.length > 0, '--quick times plot.set too');
  t.end();
});

test('perf scenarios: docs/performance.md lists every scenario', t => {
  const path = join(repo, 'docs', 'performance.md');
  if (!existsSync(path)) {
    t.skip('docs/ is not in the public mirror');
    return t.end();
  }
  const doc = readFileSync(path, 'utf8');
  for (const s of file.scenarios) t.ok(doc.includes(`\`${s.name}\``), `${s.name} is listed`);
  t.end();
});
