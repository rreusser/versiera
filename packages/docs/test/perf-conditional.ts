/**
 * Real control flow for the conditional (ticket 1068, D45 B5 (a)).
 *
 * Two parts, in headless Chromium with the image test's SwiftShader flags
 * (`site.ts`), as `perf-gestures.ts` runs:
 *
 * 1. **Tint.** `createShaderModule` and `getCompilationInfo` on small
 *    modules: a derivative (`dpdx`) and a `textureSample` inside an `if`
 *    whose condition reads only a uniform buffer (D45's unchecked claim),
 *    the per-pixel controls D45 *Checked* already lists, and a derivative
 *    of the field function ticket 1062 generates (`select` and its flag).
 * 2. **Frame time while a slider drags**, on a field whose untaken value
 *    is costly (a `sum` of `TERMS` terms), drawn five ways: the field cell
 *    as the pipeline builds it (`select`, or `if`/`else` on a uniform
 *    condition since ticket 2096), and four hand-written shader
 *    cells that compute the same value: `select` and `if`/`else` on a
 *    uniform condition, and `select` and `if`/`else` on a per-pixel one
 *    (the costly value inside a disc of radius 0.5, 2% of the view). The
 *    slider moves the cheap branch only, so the costly branch is the one
 *    not taken (on a uniform condition) or taken in the disc only.
 *    Scenarios are interleaved run by run; each run records the deltas
 *    between animation frames during the drag.
 *
 *   npx tsx test/perf-conditional.ts                 Tint checks and 5 runs
 *   npx tsx test/perf-conditional.ts --runs 9 --no-build
 *   npx tsx test/perf-conditional.ts --json out.json also write the raw numbers
 *   npx tsx test/perf-conditional.ts --gpu --headed  on the machine's GPU (perf/harness.ts)
 *
 * Caveats (as perf-gestures.ts): SwiftShader runs the fragment shader on
 * the CPU, in Chromium's GPU process, on cores other processes share, so
 * frame deltas measure SwiftShader's cost, not a GPU's: its SIMD groups
 * are a few lanes wide and it may skip a branch no lane takes, where a
 * GPU's warp is 32 or 64 lanes. Compare medians over several runs on
 * the same machine. Needs `npm run build:libs` and Chromium.
 */
import { writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { type Page } from 'playwright';
import {
  OperationRegistry,
  compileProgram,
  createBuiltinRealLibrary,
  createComplexLibrary,
} from '@versiera/core';
import { serve } from './site.js';
import { PERF_SITE_DIR, browserOptions, ensureSite, launch } from './perf/harness.js';
/** The costly value's terms. */
const TERMS = 40;
/** Slider steps per drag, one per animation frame. */
const STEPS = 40;

const argv = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const at = argv.indexOf(name);
  return at >= 0 ? argv[at + 1] : undefined;
};
const RUNS = Math.max(1, Number(flag('--runs') ?? 5) || 5);
const JSON_OUT = flag('--json');
const options = browserOptions(argv, new Set(['--runs', '--json']));

// ── 1. Tint ────────────────────────────────────────────────────────────

const UNIFORM = `
struct U { c: f32, n: f32 };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var t: texture_2d<f32>;
@group(0) @binding(2) var s: sampler;
`;

/** A fragment entry around `body`, which reads `pos` and returns `out`. */
const fragment = (body: string, extra = '') =>
  `${UNIFORM}${extra}
@fragment fn main(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  var out = vec4f(0.0);
${body}
  return out;
}`;

/** The field function the pipeline generates for `cell`, with a derivative of it after the call. */
function generatedFieldWithDerivative(cell: string): string {
  const registry = new OperationRegistry();
  registry.registerLibrary(createBuiltinRealLibrary());
  registry.registerLibrary(createComplexLibrary());
  const compiled = compileProgram(
    { cells: [{ id: 'c', source: cell }], axes: ['x', 'y'], complex: 'z' },
    { registry }
  ).value;
  const code = Object.values(compiled.code).find(c => c.kind === 'wgsl');
  if (!code || code.kind !== 'wgsl') throw new Error(`no field for ${cell}`);
  return `${code.module}
@fragment fn main(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let v = versiera_field(pos.xy / 100.0);
  return vec4f(dpdx(v), dpdy(v), fwidth(v), 1.0);
}`;
}

const TINT_CASES: { name: string; code: () => string; expect: 'ok' | 'error' }[] = [
  {
    name: '`dpdx` inside an `if` on a uniform buffer',
    code: () => fragment('  if (u.c > 0.5) { out.x = dpdx(pos.x * pos.y); }'),
    expect: 'ok',
  },
  {
    name: '`textureSample` inside an `if` on a uniform buffer',
    code: () => fragment('  if (u.c > 0.5) { out = textureSample(t, s, pos.xy / 512.0); }'),
    expect: 'ok',
  },
  {
    name: '`dpdx` inside an `if`/`else` on a uniform buffer, in a helper function',
    code: () =>
      fragment(
        '  out.x = f(pos.xy);',
        `
fn f(p: vec2f) -> f32 {
  var v: f32;
  if (u.c > 0.5) { v = dpdx(p.x * p.y); } else { v = dpdy(p.x); }
  return v;
}`
      ),
    expect: 'ok',
  },
  {
    name: '`dpdx` after a `for` loop over a uniform count with an early `break` on it',
    code: () =>
      fragment(
        '  var a = 0.0;\n  for (var k = 0; k < 40; k++) { if (f32(k) > u.n) { break; } a += sin(f32(k) * pos.x); }\n  out.x = dpdx(a);'
      ),
    expect: 'ok',
  },
  {
    name: 'control: `dpdx` inside a per-pixel `if` (D45 Checked: rejected)',
    code: () => fragment('  if (pos.x > 100.0) { out.x = dpdx(pos.y); }'),
    expect: 'error',
  },
  {
    name: 'control: `textureSample` inside a per-pixel `if` (D45 Checked: rejected)',
    code: () => fragment('  if (pos.x > 100.0) { out = textureSample(t, s, pos.xy / 512.0); }'),
    expect: 'error',
  },
  {
    name: 'ticket 1062: `dpdx` of `versiera_field` for `if(x^2 + y^2 < 4, sqrt(x * y))` (select and flag)',
    code: () => generatedFieldWithDerivative('if(x^2 + y^2 < 4, sqrt(x * y))'),
    expect: 'ok',
  },
  {
    name: 'ticket 1062: `dpdx` of `versiera_field` for `if(x < y, x * y, x^2 + y^2)` (select, no flag)',
    code: () => generatedFieldWithDerivative('if(x < y, x * y, x^2 + y^2)'),
    expect: 'ok',
  },
];

async function tint(page: Page): Promise<{ name: string; result: string; expect: string }[]> {
  const out: { name: string; result: string; expect: string }[] = [];
  for (const c of TINT_CASES) {
    const code = c.code();
    const result = await page.evaluate(async source => {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return 'no adapter';
      const device = await adapter.requestDevice();
      device.pushErrorScope('validation');
      const module = device.createShaderModule({ code: source });
      const info = await module.getCompilationInfo();
      const scoped = await device.popErrorScope();
      const errors = info.messages.filter(m => m.type === 'error').map(m => m.message);
      device.destroy();
      if (errors.length > 0) return `error: ${errors.join('; ')}`;
      return scoped ? `error: ${scoped.message}` : 'ok';
    }, code);
    out.push({ name: c.name, result, expect: c.expect });
  }
  return out;
}

// ── 2. Frame time ──────────────────────────────────────────────────────

const SLIDER = { value: 'n := 0', slider: { min: 0, max: 1 } };
const VIEW = { 'x-range': [-3, 3], 'y-range': [-3, 3], aspect: 1 };
/** The costly value, in WGSL: `sum(sin(k*x + n) * cos(k*y) / k, k in 1..TERMS)`. */
const COSTLY_WGSL = `var a = 0.0;
  for (var k = 1; k <= ${TERMS}; k++) { let f = f32(k); a += sin(f * p.x + u.n) * cos(f * p.y) / f; }`;
const COLOR_WGSL = `let s = 0.5 + 0.5 * tanh(v);
return vec4f(s, 0.4, 1.0 - s, 1.0);`;
const COSTLY = `sum(sin(k*x + n) * cos(k*y) / k, k in 1..${TERMS})`;
const CHEAP = 'n * x * y';

interface Scenario {
  name: string;
  definition: unknown;
}

const shader = (body: string) => ({
  view: VIEW,
  cells: [SLIDER, { shader: `fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f {\n${body}\n}` }],
});
const SCENARIOS: Scenario[] = [
  {
    name: 'uniform: field cell (generated if/else, ticket 2096)',
    definition: { view: VIEW, cells: [SLIDER, { value: `if(n > 0.5, ${COSTLY}, ${CHEAP})` }] },
  },
  {
    name: 'uniform: shader, select',
    definition: shader(
      `${COSTLY_WGSL}\nlet b = u.n * p.x * p.y;\nlet v = select(b, a, u.n > 0.5);\n${COLOR_WGSL}`
    ),
  },
  {
    name: 'uniform: shader, if/else',
    definition: shader(
      `var v: f32;\nif (u.n > 0.5) {\n  ${COSTLY_WGSL}\n  v = a;\n} else {\n  v = u.n * p.x * p.y;\n}\n${COLOR_WGSL}`
    ),
  },
  {
    name: 'per-pixel: field cell (generated select)',
    definition: {
      view: VIEW,
      cells: [SLIDER, { value: `if(x^2 + y^2 < 0.25, ${COSTLY}, ${CHEAP})` }],
    },
  },
  {
    name: 'per-pixel: shader, select',
    definition: shader(
      `${COSTLY_WGSL}\nlet b = u.n * p.x * p.y;\nlet v = select(b, a, dot(p, p) < 0.25);\n${COLOR_WGSL}`
    ),
  },
  {
    name: 'per-pixel: shader, if/else',
    definition: shader(
      `var v: f32;\nif (dot(p, p) < 0.25) {\n  ${COSTLY_WGSL}\n  v = a;\n} else {\n  v = u.n * p.x * p.y;\n}\n${COLOR_WGSL}`
    ),
  },
  {
    name: 'baseline: field cell, the costly value only',
    definition: { view: VIEW, cells: [SLIDER, { value: COSTLY }] },
  },
  {
    name: 'baseline: field cell, the cheap value only',
    definition: { view: VIEW, cells: [SLIDER, { value: CHEAP }] },
  },
  {
    name: 'baseline: shader, the costly value only',
    definition: shader(`${COSTLY_WGSL}\nlet v = a;\n${COLOR_WGSL}`),
  },
  {
    name: 'baseline: shader, the cheap value only',
    definition: shader(`let v = u.n * p.x * p.y;\n${COLOR_WGSL}`),
  },
];

interface Run {
  frames: number[];
  wall: number;
  diagnostics: string[];
}

async function runScenario(page: Page, base: string, s: Scenario): Promise<Run> {
  await page.goto('about:blank');
  await page.goto(`${base}examples/sine-wave`);
  await page.waitForFunction(
    () =>
      (window as unknown as { versieraExample?: { slug: string } }).versieraExample?.slug ===
      'sine-wave'
  );
  await page.locator('.viewer canvas').scrollIntoViewIfNeeded();
  return page.evaluate(
    async ({ definition, steps }) => {
      interface P {
        set(d: unknown): void;
        whenIdle(): Promise<void>;
        setValue(n: string, v: number): void;
        diagnostics?: () => { severity: string; message: string }[];
      }
      const w = window as unknown as { versieraExample: { plot: Promise<P | null> } };
      const plot = await w.versieraExample.plot;
      if (!plot) throw new Error('no plot');
      plot.set(definition);
      await plot.whenIdle();
      // A few frames to settle (pipeline creation is not what is measured).
      for (let i = 0; i < 5; i++) await new Promise(r => requestAnimationFrame(r));
      const frames: number[] = [];
      let last = 0;
      let on = true;
      const tick = (t: number) => {
        if (!on) return;
        if (last > 0) frames.push(t - last);
        last = t;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      const t0 = performance.now();
      // The cheap branch moves; the condition stays false (n <= 0.4).
      for (let i = 1; i <= steps; i++) {
        plot.setValue('n', (0.4 * i) / steps);
        await new Promise(r => requestAnimationFrame(r));
      }
      await plot.whenIdle();
      await new Promise(r => requestAnimationFrame(r));
      on = false;
      const wall = performance.now() - t0;
      const diagnostics = (plot.diagnostics?.() ?? [])
        .filter(d => d.severity === 'error')
        .map(d => d.message);
      return { frames, wall, diagnostics };
    },
    { definition: s.definition, steps: STEPS }
  );
}

const median = (xs: readonly number[]): number => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const ms = (v: number) => (Number.isFinite(v) ? v.toFixed(1) : '–');

async function main(): Promise<void> {
  await ensureSite(options);
  const { server, base } = await serve(PERF_SITE_DIR, { isolated: true });
  const { browser, context } = await launch(options);
  const raw: Record<string, unknown> = {};
  try {
    const page = await context.newPage();
    page.on('pageerror', e => console.log(`page error: ${e.message}`));
    await page.goto(base);
    console.log(
      `machine: ${cpus().length} × ${cpus()[0]?.model ?? '?'}; Chromium ${browser.version()}; ${options.args.join(' ')}`
    );

    console.log('\n1. Tint (createShaderModule, getCompilationInfo)');
    const checks = await tint(page);
    for (const c of checks) {
      const as = c.result.startsWith(c.expect) ? 'as expected' : `EXPECTED ${c.expect}`;
      console.log(`  ${c.name}: ${c.result} (${as})`);
    }
    raw.tint = checks;

    console.log(
      `\n2. Frame time while a slider drags (${STEPS} steps, ${RUNS} runs interleaved, ${TERMS}-term costly value)`
    );
    const runs = new Map<string, Run[]>(SCENARIOS.map(s => [s.name, []]));
    for (let r = 0; r < RUNS; r++) {
      for (const s of SCENARIOS) runs.get(s.name)!.push(await runScenario(page, base, s));
    }
    for (const s of SCENARIOS) {
      const rs = runs.get(s.name)!;
      const perRun = rs.map(x => median(x.frames));
      const pooled = rs.flatMap(x => x.frames);
      const errors = [...new Set(rs.flatMap(x => x.diagnostics))];
      console.log(
        `  ${s.name.padEnd(42)} frame median ${ms(median(pooled))} ms ` +
          `(per-run medians ${ms(Math.min(...perRun))}–${ms(Math.max(...perRun))}), ` +
          `frames per drag ${ms(median(rs.map(x => x.frames.length)))}, ` +
          `wall ${ms(median(rs.map(x => x.wall)))} ms` +
          (errors.length > 0 ? `; errors: ${errors.join('; ')}` : '')
      );
    }
    raw.frames = Object.fromEntries(runs);
  } finally {
    await browser.close();
    server.close();
  }
  if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify(raw, null, 1));
}

await main();
