/**
 * The page of `run.ts`: one real `Plot`, with every call it makes to the
 * GPU recorded.
 *
 * Nothing in the plot is changed. The recorder wraps the browser's own
 * WebGPU methods (`GPUDevice.prototype.createBuffer` and the like), and
 * the methods of the plot's layers, so that each call is written down
 * with what the plot was doing when it made it: `set`, a layer's
 * constructor, frame 3's `draw` of `cell-2`.
 */
import { Plot } from '../../src/main.js';
import { RENDERERS } from '../../src/plot-types/main.js';
import { PickPass } from '../../src/render/webgpu/pick-pass.js';
import type { Layer, LayerCreateContext, LayerUpdateContext } from '../../src/declarative/layer.js';
import type { Evaluator } from '@versiera/core/evaluator';
import { slotLayout, type Stage } from '@versiera/core/analysis';
import type { CompiledPlan } from '@versiera/core/evaluator';

// ─── What is recorded ───────────────────────────────────────────────────────

/** One thing the plot did, and where it was when it did it. */
interface Entry {
  /** What the plot was doing: `['frame 1', 'cell-2 Function1DLayer', 'draw']`. */
  during: string[];
  /** What kind of thing happened; the totals count by it. */
  what:
    | 'shader'
    | 'pipeline asked'
    | 'pipeline made'
    | 'buffer'
    | 'texture'
    | 'bind group'
    | 'write'
    | 'write texture'
    | 'pass'
    | 'draw'
    | 'compute'
    | 'copy'
    | 'read back'
    | 'submit'
    | 'run'
    | 'set uniform'
    | 'destroy'
    | 'call';
  /** The line the listing prints. */
  text: string;
  bytes?: number;
}

const log: Entry[] = [];
const stack: string[] = [];

/** Where an entry is filed when the plot did it from a callback: a promise, a timer, an event. */
const BETWEEN = 'between frames';

function note(what: Entry['what'], text: string, bytes?: number): void {
  const during = stack.length > 0 ? [...stack] : [BETWEEN];
  log.push({ during, what, text, ...(bytes !== undefined ? { bytes } : {}) });
}

/** Run `f` with `name` on the stack of what the plot is doing. */
function within<T>(name: string, f: () => T): T {
  stack.push(name);
  try {
    return f();
  } finally {
    stack.pop();
  }
}

// ─── The GPU's calls ────────────────────────────────────────────────────────

/** The label a GPU object was made with, or what it was made from. */
const names = new WeakMap<object, string>();
const nameOf = (o: object | null | undefined): string =>
  (o && (names.get(o) ?? (o as { label?: string }).label)) || '(no label)';

type AnyFn = (this: unknown, ...args: never[]) => unknown;
/** Replace `proto[name]` by a function that records and then calls it. */
function record(
  proto: object,
  name: string,
  before: (args: unknown[], self: object) => void,
  after?: (result: object, args: unknown[]) => void
): void {
  const original = (proto as Record<string, AnyFn>)[name];
  if (typeof original !== 'function') return;
  (proto as Record<string, unknown>)[name] = function (this: object, ...args: unknown[]) {
    before(args, this);
    const result = original.apply(this, args as never[]);
    if (after && result && typeof result === 'object') after(result as object, args);
    return result;
  };
}

function flags(value: number, table: Record<string, number>): string {
  return Object.entries(table)
    .filter(([, bit]) => (value & bit) !== 0)
    .map(([name]) => name.toLowerCase().replace('_', '-'))
    .join(' | ');
}

function bytesOf(data: unknown, dataOffset: unknown, size: unknown): number {
  const view = data as ArrayBufferView & { BYTES_PER_ELEMENT?: number };
  const each = view.BYTES_PER_ELEMENT ?? 1;
  const total = (data as { byteLength: number }).byteLength;
  if (typeof size === 'number') return size * each;
  return total - (typeof dataOffset === 'number' ? dataOffset * each : 0);
}

const fmtBytes = (n: number): string =>
  n < 1024
    ? `${n} B`
    : n < 1024 * 1024
      ? `${(n / 1024).toFixed(1)} kB`
      : `${(n / 1048576).toFixed(1)} MB`;

/** The entry points of a WGSL module: `vertex vs, fragment fs`. */
function entryPoints(code: string): string {
  const found = [...code.matchAll(/@(vertex|fragment|compute)[\s\S]*?fn\s+(\w+)/g)];
  return found.map(m => `${m[1]} ${m[2]}`).join(', ');
}

function pipelineText(d: GPURenderPipelineDescriptor): string {
  const target = d.fragment?.targets ? [...d.fragment.targets][0] : undefined;
  const parts = [
    `shader ${nameOf(d.vertex.module)}`,
    d.primitive?.topology ?? 'triangle-list',
    target ? `→ ${target.format}${target.blend ? ', blended' : ''}` : 'no color target',
    d.depthStencil ? 'depth' : 'no depth',
  ];
  return `${d.label ?? '(no label)'}   ${parts.join(', ')}`;
}

/** What each render pass is drawing with, to name a draw call. */
/** The texture `createView` is being called on. */
let lastTexture = '(no label)';

const passState = new WeakMap<object, { pipeline: string; scissor: string }>();

function recordGpu(): void {
  record(
    GPUDevice.prototype,
    'createShaderModule',
    ([d]) => {
      const { label, code } = d as GPUShaderModuleDescriptor;
      const lines = code.split('\n').length;
      note(
        'shader',
        `shader module  ${label ?? '(no label)'}   ${lines} lines of WGSL: ${entryPoints(code)}`
      );
    },
    (module, [d]) => {
      const { label, code } = d as GPUShaderModuleDescriptor;
      names.set(module, label ?? `(${entryPoints(code)})`);
    }
  );
  for (const [method, how] of [
    ['createRenderPipelineAsync', 'pipeline asked'],
    ['createRenderPipeline', 'pipeline made'],
  ] as const) {
    record(GPUDevice.prototype, method, ([d]) => {
      const text = pipelineText(d as GPURenderPipelineDescriptor);
      note(
        how,
        `${how === 'pipeline asked' ? 'render pipeline asked for' : 'render pipeline made'}  ${text}`
      );
    });
  }
  for (const [method, how] of [
    ['createComputePipelineAsync', 'pipeline asked'],
    ['createComputePipeline', 'pipeline made'],
  ] as const) {
    record(GPUDevice.prototype, method, ([d]) => {
      const { label, compute } = d as GPUComputePipelineDescriptor;
      const text = `${label ?? '(no label)'}   shader ${nameOf(compute.module)}`;
      note(
        how,
        `${how === 'pipeline asked' ? 'compute pipeline asked for' : 'compute pipeline made'}  ${text}`
      );
    });
  }
  record(
    GPUDevice.prototype,
    'createBuffer',
    ([d]) => {
      const { label, size, usage } = d as GPUBufferDescriptor;
      note(
        'buffer',
        `buffer  ${label ?? '(no label)'}   ${fmtBytes(size)}, ${flags(usage, GPUBufferUsage as never)}`,
        size
      );
    },
    (buffer, [d]) => {
      const { label, usage } = d as GPUBufferDescriptor;
      names.set(buffer, label ?? `(${flags(usage, GPUBufferUsage as never)})`);
    }
  );
  record(
    GPUDevice.prototype,
    'createTexture',
    ([d]) => {
      const { label, size, format, usage } = d as GPUTextureDescriptor;
      const dims = Array.isArray(size)
        ? size.join('×')
        : `${(size as GPUExtent3DDict).width}×${(size as GPUExtent3DDict).height ?? 1}`;
      note(
        'texture',
        `texture  ${label ?? '(no label)'}   ${dims} ${format}, ${flags(usage, GPUTextureUsage as never)}`
      );
    },
    (texture, [d]) => {
      const { label, format } = d as GPUTextureDescriptor;
      names.set(texture, label ?? `(${format})`);
    }
  );
  record(
    GPUTexture.prototype,
    'createView',
    (_args, texture) => void (lastTexture = nameOf(texture)),
    view => void names.set(view, lastTexture)
  );
  record(GPUDevice.prototype, 'createBindGroup', ([d]) => {
    const { label, entries } = d as GPUBindGroupDescriptor;
    const of = [...entries].map(e => {
      const r = e.resource as { buffer?: GPUBuffer };
      if (r.buffer) return nameOf(r.buffer);
      return r instanceof GPUSampler ? 'a sampler' : `texture ${nameOf(r)}`;
    });
    note('bind group', `bind group${label ? ` ${label}` : ''}   [${of.join(', ')}]`);
  });
  record(GPUQueue.prototype, 'writeBuffer', ([buffer, , data, dataOffset, size]) => {
    const n = bytesOf(data, dataOffset, size);
    // A few floats are worth reading: a stage's uniforms are its sliders.
    const floats =
      n <= 32 && n % 4 === 0 && (data instanceof Float32Array || data instanceof ArrayBuffer)
        ? `   as f32: [${[...new Float32Array(data instanceof ArrayBuffer ? data : data.buffer, data instanceof ArrayBuffer ? 0 : data.byteOffset, n / 4)].map(fmtNumber).join(', ')}]`
        : '';
    note('write', `write  ${nameOf(buffer as GPUBuffer)}   ${fmtBytes(n)}${floats}`, n);
  });
  record(GPUQueue.prototype, 'writeTexture', ([to, data]) => {
    const n = (data as { byteLength: number }).byteLength;
    note(
      'write texture',
      `write texture  ${nameOf((to as GPUTexelCopyTextureInfo).texture)}   ${fmtBytes(n)}`,
      n
    );
  });
  record(GPUQueue.prototype, 'copyExternalImageToTexture', ([, to]) => {
    note(
      'write texture',
      `copy image to texture  ${nameOf((to as GPUTexelCopyTextureInfo).texture)}`
    );
  });
  record(GPUQueue.prototype, 'submit', () => note('submit', 'submit'));
  record(
    GPUCommandEncoder.prototype,
    'beginRenderPass',
    ([d]) => {
      const { label, colorAttachments, depthStencilAttachment } = d as GPURenderPassDescriptor;
      const first = [...colorAttachments][0];
      const load = first ? first.loadOp : 'no color';
      note(
        'pass',
        `render pass${label ? ` ${label}` : ''}   ${load}${depthStencilAttachment ? ', with the depth buffer' : ''}`
      );
    },
    pass => void passState.set(pass, { pipeline: '(none)', scissor: '' })
  );
  record(GPUCommandEncoder.prototype, 'beginComputePass', ([d]) => {
    const label = (d as GPUComputePassDescriptor | undefined)?.label;
    note('pass', `compute pass${label ? ` ${label}` : ''}`);
  });
  record(GPUCommandEncoder.prototype, 'copyTextureToBuffer', ([from, to]) => {
    const source = nameOf((from as GPUTexelCopyTextureInfo).texture);
    note(
      'copy',
      `copy texture ${source} → buffer ${nameOf((to as GPUTexelCopyBufferInfo).buffer)}`
    );
  });
  record(GPUCommandEncoder.prototype, 'copyBufferToBuffer', ([from, , to]) => {
    note('copy', `copy buffer ${nameOf(from as GPUBuffer)} → ${nameOf(to as GPUBuffer)}`);
  });
  record(GPUBuffer.prototype, 'destroy', (_args, self) => {
    note('destroy', `destroy buffer  ${nameOf(self)}`);
  });
  record(GPUTexture.prototype, 'destroy', (_args, self) => {
    note('destroy', `destroy texture  ${nameOf(self)}`);
  });
  record(GPUBuffer.prototype, 'mapAsync', (_args, self) => {
    note('read back', `read back  ${nameOf(self)}`);
  });
  record(
    GPUDevice.prototype,
    'createRenderPipeline',
    () => {},
    (pipeline, [d]) =>
      void names.set(
        pipeline,
        (d as GPURenderPipelineDescriptor).label ??
          nameOf((d as GPURenderPipelineDescriptor).vertex.module)
      )
  );
  record(
    GPUDevice.prototype,
    'createComputePipeline',
    () => {},
    (pipeline, [d]) =>
      void names.set(pipeline, (d as GPUComputePipelineDescriptor).label ?? '(compute)')
  );
  record(GPURenderPassEncoder.prototype, 'setPipeline', ([pipeline], pass) => {
    const state = passState.get(pass);
    if (state) state.pipeline = nameOf(pipeline as GPURenderPipeline);
  });
  const draw = (indexed: boolean) => (args: unknown[], pass: object) => {
    const [count, instances = 1] = args as number[];
    const what = indexed ? 'indices' : 'vertices';
    const times = instances === 1 ? '' : ` × ${instances} instances`;
    note('draw', `draw  ${passState.get(pass)?.pipeline ?? '?'}   ${count} ${what}${times}`);
  };
  record(GPURenderPassEncoder.prototype, 'draw', draw(false));
  record(GPURenderPassEncoder.prototype, 'drawIndexed', draw(true));
  record(GPUComputePassEncoder.prototype, 'dispatchWorkgroups', ([x, y = 1]) => {
    note('compute', `dispatch  ${x}×${y} workgroups`);
  });
}

// ─── The plot's own calls ───────────────────────────────────────────────────

/** The private fields of `Plot` this script reads. Nothing is written. */
interface Internals {
  gpu: { device: GPUDevice; format: GPUTextureFormat; adapter?: GPUAdapter };
  canvas: HTMLCanvasElement;
  view: {
    viewport: { xRange: [number, number]; yRange: [number, number] };
    plotRect: { x: number; y: number; width: number; height: number };
    cssWidth: number;
    cssHeight: number;
    dpr: number;
  };
  axesBackground: Layer;
  axesForeground: Layer;
  readoutLayer: Layer | null;
  dataLayers: Map<string, Layer>;
  customLayers: Layer[];
  evaluator: Evaluator | null;
  compiled: CompiledPlan | null;
  lastPlan?: object;
  programInput: unknown;
  live: {
    sliders: Map<string, { name: string; cellId: string; min: number; max: number; value: number }>;
  };
  currentResolutions: {
    cell: { id: string };
    drawing: { meaning: string; displayType: string; kind: string } | null;
    reason?: string;
    drawable?: { kind: string; reason: string };
    stage?: { stage: Stage; key: string };
  }[];
  hiddenCells?: Set<string>;
  framesDrawn: number;
  render(): void;
  replan(): void;
  rebuildOn(...args: never[]): void;
}

const wrapped = new WeakSet<object>();

/** Record a layer's `update`, `rerun`, `setView`, `draw` and `drawPick` under its name. */
function watchLayer(layer: Layer, name: string): void {
  if (wrapped.has(layer)) return;
  wrapped.add(layer);
  const own = layer as unknown as Record<string, AnyFn | undefined>;
  for (const method of ['update', 'rerun', 'setView', 'draw', 'drawPick', 'destroy']) {
    const original = own[method];
    if (typeof original !== 'function') continue;
    own[method] = function (this: unknown, ...args: never[]) {
      if (method === 'update') {
        const stage = (args[0] as LayerUpdateContext).stage;
        if (stage) watchEvaluator(stage.evaluator);
      }
      const call = (): unknown => {
        const at = log.length;
        const result = original.apply(this, args);
        // A call that reached neither the evaluator nor the GPU is
        // listed too, but for the two every layer gets every frame.
        if (log.length === at && method !== 'setView' && method !== 'draw') {
          note('call', '(nothing to do)');
        }
        return result;
      };
      // A method the layer calls on itself is listed under the first.
      if (stack.includes(name)) return within(`its own ${method}`, call);
      return within(name, () => within(method, call));
    };
  }
}

/** Record what an evaluator is asked: `setUniform` and `run`. */
function watchEvaluator(ev: Evaluator): void {
  if (wrapped.has(ev)) return;
  wrapped.add(ev);
  const own = ev as unknown as Record<string, AnyFn>;
  const { run, setUniform } = own;
  own.run = function (this: unknown, ...args: never[]) {
    const stages = args[0] as readonly string[];
    const out = run.apply(this, args) as { ran: readonly string[] };
    const kinds = stages.map(id => `${id} ${ev.plan.stages.find(s => s.id === id)?.kind ?? ''}`);
    const output = describeOutput(out);
    const nothing = out.ran.length === 0 && output === '' ? '   (nothing ran)' : '';
    note('run', `evaluator.run([${kinds.join(', ')}])${nothing}${output}`);
    return out;
  };
  own.setUniform = function (this: unknown, ...args: never[]) {
    const [symbol, value] = args as unknown as [string, number];
    const before = ev.value(symbol as never);
    const stages = setUniform.apply(this, args) as readonly string[];
    // A host value the plot writes every frame, unchanged, is not news.
    if (!Object.is(before, value) && before !== undefined) {
      note(
        'set uniform',
        `evaluator.setUniform(${symbol}, ${fmtNumber(value)})   → re-run [${stages.join(', ')}]`
      );
    }
    return stages;
  };
}

const fmtNumber = (n: number): string =>
  Number.isInteger(n) ? String(n) : String(+n.toPrecision(6));

/** What a run returned, in a few words. */
function describeOutput(out: object): string {
  const o = out as Record<string, Record<string, Record<string, unknown>>>;
  const parts: string[] = [];
  for (const [id, c] of Object.entries(o.curves ?? {})) {
    const xs = c.xs as Float64Array;
    const breaks = (c.breakBefore as number[] | undefined)?.length ?? 0;
    const span =
      xs.length > 0
        ? `, ${String(c.independent).replace(/^axis:/, '')} from ${fmtNumber(xs[0])} to ${fmtNumber(xs[xs.length - 1])}`
        : '';
    parts.push(`${id}: ${xs.length} samples${span}${breaks ? `, ${breaks} breaks` : ''}`);
  }
  for (const [id, c] of Object.entries(o.sets ?? {})) {
    parts.push(`${id}: ${(c.xs as Float64Array).length} ${String(c.kind)} vertices`);
  }
  for (const [id, c] of Object.entries(o.contours ?? {})) {
    parts.push(`${id}: ${(c.xs as Float64Array).length} contour vertices`);
  }
  for (const [id, c] of Object.entries(o.drawings ?? {})) {
    parts.push(`${id}: ${String(c.count)} ${String(c.drawing)} drawings`);
  }
  for (const [id, c] of Object.entries(o.bakes ?? {})) {
    parts.push(`${id}: a table of ${(c.values as Float32Array).length} values`);
  }
  return parts.length > 0 ? `   → ${parts.join('; ')}` : '';
}

const layerName = (id: string, layer: Layer): string => `${id}  ${layer.constructor.name}`;

/** Watch every layer the plot holds now. */
function watchLayers(plot: Internals): void {
  watchLayer(plot.axesBackground, 'axes background  AxesBackgroundLayer');
  watchLayer(plot.axesForeground, 'axes foreground  AxesForegroundLayer');
  if (plot.readoutLayer) watchLayer(plot.readoutLayer, 'readout  ReadoutLayer');
  for (const [id, layer] of plot.dataLayers) watchLayer(layer, layerName(id, layer));
  if (plot.evaluator) watchEvaluator(plot.evaluator);
}

/** Record a layer's construction under its cell, whenever its renderer's module is loaded. */
function watchRenderers(): void {
  for (const [kind, renderer] of Object.entries(RENDERERS)) {
    let inner = renderer.create;
    Object.defineProperty(renderer, 'create', {
      configurable: true,
      get: () =>
        inner &&
        ((ctx: LayerCreateContext): Layer => {
          watchEvaluator(ctx.stage.evaluator);
          return within(`${ctx.cell.id}  new layer (renderer kind ${kind})`, () => inner!(ctx));
        }),
      set: (create: typeof inner) => {
        if (create && !inner) loaded.push(kind);
        inner = create;
      },
    });
  }
}
/** Renderer kinds whose module arrived since the last step. */
const loaded: string[] = [];

/** File what a pick pass draws under its own heading. */
function watchPickPass(): void {
  const proto = PickPass.prototype as unknown as Record<string, AnyFn>;
  const { capture } = proto;
  proto.capture = function (this: unknown, ...args: never[]) {
    return within('pick pass', () => capture.apply(this, args));
  };
}

function watchPlot(plot: Plot): void {
  const p = plot as unknown as Internals & Record<string, AnyFn>;
  const { render, replan, rebuildOn } = p;
  let frames = 0;
  p.render = function (this: unknown) {
    watchLayers(p);
    within(`frame ${++frames}`, () => render.apply(this, []));
  } as never;
  p.rebuildOn = function (this: unknown, ...args: never[]) {
    return within('a new GPU device: everything is made again', () => rebuildOn.apply(this, args));
  } as never;
  p.replan = function (this: unknown) {
    const at = stack.length === 0 ? ['a renderer’s module arrived: plan again'] : [];
    stack.push(...at);
    try {
      replan.apply(this, []);
    } finally {
      stack.length -= at.length;
      watchLayers(p);
    }
  } as never;
  watchLayers(p);
}

// ─── Printing ───────────────────────────────────────────────────────────────

/**
 * Entries as an outline: what the plot was doing, then what it did. A
 * line, or a run of up to six lines, that repeats is printed once with
 * its count.
 */
function outline(entries: readonly Entry[], indent = '  '): string {
  const lines: string[] = [];
  let path: string[] = [];
  let k = 0;
  while (k < entries.length) {
    const e = entries[k];
    let same = 0;
    while (same < path.length && same < e.during.length && path[same] === e.during[same]) same++;
    for (let d = same; d < e.during.length; d++) lines.push(indent.repeat(d + 1) + e.during[d]);
    path = e.during;
    // The entries that follow under the same heading.
    let end = k;
    while (end < entries.length && entries[end].during.join('\0') === path.join('\0')) end++;
    const pad = indent.repeat(path.length + 1);
    while (k < end) {
      let best = { period: 1, times: 1 };
      for (let period = 1; period <= 6; period++) {
        let times = 1;
        const equal = (n: number): boolean => {
          for (let j = 0; j < period; j++) {
            if (k + n * period + j >= end) return false;
            if (entries[k + n * period + j].text !== entries[k + j].text) return false;
          }
          return true;
        };
        while (equal(times)) times++;
        if (times > 1 && period * times > best.period * best.times) best = { period, times };
      }
      const block = entries.slice(k, k + best.period).map(b => b.text);
      const width = Math.max(...block.map(t => t.length));
      for (let j = 0; j < best.period; j++) {
        const mark =
          best.times === 1
            ? ''
            : best.period === 1
              ? `   (${best.times} times)`
              : j === 0
                ? `   ┐ these ${best.period} lines,`
                : j === best.period - 1
                  ? `   ┘ ${best.times} times`
                  : '   │';
        const text = best.period > 1 && best.times > 1 ? block[j].padEnd(width) : block[j];
        lines.push(pad + text + mark);
      }
      k += best.period * best.times;
    }
  }
  return lines.join('\n');
}

/** One row per frame, and per stretch between frames: what was done in it. */
function byFrame(entries: readonly Entry[]): string {
  const groups: { name: string; entries: Entry[] }[] = [];
  for (const e of entries) {
    const name = e.during[0];
    const last = groups[groups.length - 1];
    if (last && last.name === name) last.entries.push(e);
    else groups.push({ name, entries: [e] });
  }
  const done = (g: { entries: Entry[] }): boolean =>
    g.entries.some(e =>
      ['run', 'shader', 'pipeline made', 'buffer', 'write', 'draw'].includes(e.what)
    );
  const rows = groups.filter(done).map(g => {
    const written = g.entries
      .filter(e => e.what === 'write')
      .reduce((n, e) => n + (e.bytes ?? 0), 0);
    const ran = g.entries
      .filter(e => e.what === 'run')
      .map(e => /\[(.*?)\]/.exec(e.text)?.[1] ?? '');
    return [
      g.name,
      ran.join(', ') || '—',
      String(count(g.entries, 'shader')),
      String(count(g.entries, 'pipeline made')),
      String(count(g.entries, 'buffer')),
      `${count(g.entries, 'write')} (${fmtBytes(written)})`,
      String(count(g.entries, 'draw')),
    ];
  });
  return table([
    ['', 'CPU stages run', 'shader modules', 'pipelines', 'buffers', 'buffer writes', 'draw calls'],
    ...rows,
  ]);
}

const count = (entries: readonly Entry[], what: Entry['what']): number =>
  entries.filter(e => e.what === what).length;

/** What a step cost: the counts a reader compares between steps. */
function cost(entries: readonly Entry[], before: State, after: State): string {
  const frames = new Set(entries.map(e => e.during[0]).filter(d => d?.startsWith('frame '))).size;
  const written = entries.filter(e => e.what === 'write').reduce((n, e) => n + (e.bytes ?? 0), 0);
  const runs = entries.filter(e => e.what === 'run').length;
  const rows: [string, string][] = [
    ['compiled the program', after.plan !== before.plan ? 'yes' : 'no'],
    ['evaluator', after.evaluator !== before.evaluator ? 'a new one' : 'kept'],
    ['layers', layersChange(before, after)],
    ['CPU stage runs', String(runs)],
    ['shader modules made', String(count(entries, 'shader'))],
    ['pipelines made', String(count(entries, 'pipeline made'))],
    ['buffers made', String(count(entries, 'buffer'))],
    ['buffer writes', `${count(entries, 'write')} (${fmtBytes(written)})`],
    ['frames drawn', String(frames)],
    ['draw calls', String(count(entries, 'draw'))],
  ];
  const width = Math.max(...rows.map(r => r[0].length));
  return rows.map(([k, v]) => `  ${k.padEnd(width)}  ${v}`).join('\n');
}

interface State {
  plan: object | undefined;
  evaluator: object | null;
  layers: Map<string, Layer>;
}

function layersChange(before: State, after: State): string {
  const made = [...after.layers].filter(([id, l]) => before.layers.get(id) !== l).map(([id]) => id);
  const kept = [...after.layers].filter(([id, l]) => before.layers.get(id) === l).map(([id]) => id);
  const gone = [...before.layers].filter(([id, l]) => after.layers.get(id) !== l).map(([id]) => id);
  const parts = [
    kept.length ? `kept ${kept.join(', ')}` : '',
    made.length ? `made ${made.join(', ')}` : '',
    gone.length ? `destroyed ${gone.join(', ')}` : '',
  ].filter(Boolean);
  return parts.join('; ') || 'none';
}

const table = (rows: readonly (readonly string[])[], indent = '  '): string => {
  const widths = rows[0].map((_, k) => Math.max(...rows.map(r => r[k]?.length ?? 0)));
  return rows
    .map(r =>
      (
        indent + r.map((c, k) => (k === r.length - 1 ? c : c.padEnd(widths[k]))).join('  ')
      ).trimEnd()
    )
    .join('\n');
};

const round = (n: number): number => +n.toPrecision(5);
const range = (r: readonly [number, number]): string => `[${round(r[0])}, ${round(r[1])}]`;

// ─── The steps ──────────────────────────────────────────────────────────────

let plot: Plot;
let internals: Internals;
let box: HTMLElement;
/** Where in the log the step began, and how far it has been printed. */
let at = 0;
let shown = 0;
let before: State;
let stopHover: (() => void) | null = null;
/** What the plot's events said since the step began. */
const events: string[] = [];

const stateNow = (): State => ({
  plan: internals.lastPlan,
  evaluator: internals.evaluator,
  layers: new Map(internals.dataLayers),
});

function begin(): void {
  at = shown = log.length;
  before = stateNow();
  events.length = 0;
  loaded.length = 0;
}

function viewText(): string {
  const v = internals.view;
  const r = v.plotRect;
  const { width, height } = internals.canvas;
  return table([
    [
      'canvas',
      `${v.cssWidth} × ${v.cssHeight} CSS pixels × pixel ratio ${v.dpr} = ${width} × ${height} device pixels`,
    ],
    [
      'plot rect',
      `${round(r.width)} × ${round(r.height)} CSS pixels at (${round(r.x)}, ${round(r.y)}): the canvas less its margins`,
    ],
    [
      'viewport',
      `x ${range(v.viewport.xRange)}, y ${range(v.viewport.yRange)}: the data the plot rect shows`,
    ],
  ]);
}

function layersText(): string {
  const rows: string[][] = [];
  const add = (name: string, layer: Layer, note = ''): void =>
    void rows.push([
      String(layer.zOrder),
      name,
      layer.constructor.name,
      layer.clipToPlotRect ? 'yes' : 'no',
      note,
    ]);
  add('axes background', internals.axesBackground);
  for (const [id, layer] of [...internals.dataLayers].reverse()) {
    add(id, layer, internals.hiddenCells?.has(id) ? 'hidden: not drawn' : '');
  }
  for (const layer of internals.customLayers) add('(attached)', layer);
  add('axes foreground', internals.axesForeground);
  if (internals.readoutLayer) add('readout', internals.readoutLayer);
  // A stable sort, as the frame's: equal z orders keep the order above.
  rows.sort((a, b) => Number(a[0]) - Number(b[0]));
  return table([['z order', 'layer', 'class', 'clipped to the plot rect', ''], ...rows]);
}

function diagnosticsText(): string {
  const all = plot.diagnostics();
  if (all.length === 0) return '  (none)';
  return table(
    all.map(d => [d.severity, d.phase, d.cellId ?? '', (d.path ?? []).join('.'), d.message])
  );
}

const bare = (symbol: string): string => symbol.replace(/^axis:/, '');

function triggerText(t: Stage['triggers'][number]): string {
  if (t.kind === 'uniform') return `a change of ${t.symbols.join(', ')}`;
  if (t.kind === 'view') return `the view's ${t.axes.map(bare).join(', ')} range`;
  return 'every frame';
}

function planText(): string {
  const compiled = internals.compiled;
  const ev = internals.evaluator;
  if (!compiled || !ev) return '  (no plan: no cell to compile)';
  const plan = compiled.plan;
  const { offsets } = slotLayout(plan);
  const slots = plan.slots.map(s => {
    const source = s.source as { kind: string; symbol?: string; name?: string };
    return [
      s.id,
      s.type,
      source.kind,
      source.symbol ?? source.name ?? '',
      fmtNumber(ev.slots[offsets[s.id]]),
    ];
  });
  const stages = plan.stages.map(s => {
    const reads =
      s.kind === 'gpu-field' || s.kind === 'gpu-shader' ? s.uniforms : 'reads' in s ? s.reads : [];
    const code = compiled.code[s.id];
    const has =
      code === undefined
        ? 'none: it reads its slots'
        : code.kind === 'js'
          ? `JavaScript, ${code.source.split('\n').length} lines`
          : `WGSL, ${code.module.split('\n').length} lines`;
    return [
      s.id,
      s.kind,
      'cellId' in s ? s.cellId : '',
      reads.join(', ') || '—',
      s.triggers.map(triggerText).join('; ') || '—',
      has,
    ];
  });
  const blocks: string[] = [];
  for (const s of plan.stages) {
    const code = compiled.code[s.id];
    if (code?.kind !== 'wgsl' || code.uniformLayout.fields.length === 0) continue;
    const layout = code.uniformLayout;
    const packed = new Float32Array(ev.packUniforms(s.id));
    blocks.push(
      `\n\n  ${s.id}'s uniform block: ${layout.size} bytes at @group(${layout.group}) @binding(${layout.binding})\n` +
        table(
          [
            ['byte', 'field', 'type', 'value now'],
            ...layout.fields.map(f => [
              String(f.offset),
              f.name,
              f.type,
              fmtNumber(packed[f.offset / 4]),
            ]),
          ],
          '    '
        )
    );
  }
  return (
    '  slots: the numbers the evaluator holds\n' +
    table([['id', 'type', 'from', 'symbol', 'value now'], ...slots], '    ') +
    '\n\n  stages: the units of work\n' +
    table(
      [['id', 'kind', 'cell', 'reads slots', 'runs again on', 'generated code'], ...stages],
      '    '
    ) +
    blocks.join('')
  );
}

function slotsText(): string {
  const ev = internals.evaluator;
  if (!ev) return '  (no evaluator)';
  const { offsets } = slotLayout(ev.plan);
  const rows = ev.plan.slots.map(s => {
    const source = s.source as { kind: string; symbol?: string };
    return [s.id, source.symbol ?? `(${source.kind})`, fmtNumber(ev.slots[offsets[s.id]])];
  });
  return table([['slot', 'symbol', 'value'], ...rows]);
}

/** JSON on one line, with a space after each colon and comma. */
function compact(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(compact).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    const fields = Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${compact(v)}`);
    return fields.length > 0 ? `{ ${fields.join(', ')} }` : '{}';
  }
  return JSON.stringify(value);
}

/** A line wrapped at commas, the rest indented under its start. */
function wrap(line: string, indent: string, width = 96): string {
  const out: string[] = [];
  let now = '';
  for (const part of line.split(/(?<=, )/)) {
    if (now.length + part.length > width && now.trim() !== '') {
      out.push(now.trimEnd());
      now = indent;
    }
    now += part;
  }
  out.push(now.trimEnd());
  return out.join('\n');
}

/** The compiler's input, a cell to a line; what every cell carries alike is printed once. */
function inputText(): string {
  const input = internals.programInput as { cells: Record<string, unknown>[] } & Record<
    string,
    unknown
  >;
  if (!input) return '  (none)';
  const { cells, ...rest } = input;
  const defaults = cells.map(c => JSON.stringify(c.colorDefaults));
  const shared =
    defaults.length > 0 && defaults.every(d => d === defaults[0]) && defaults[0] !== undefined;
  const lines = cells.map(c => {
    const { colorDefaults: _same, ...own } = c;
    return `    ${compact(shared ? own : c)}`;
  });
  const others = Object.entries(rest).map(([k, v]) => wrap(`  ${k}: ${compact(v)}`, '      '));
  return [
    '  cells:',
    ...lines,
    ...(shared
      ? [
          wrap(
            `  colorDefaults, the same on every cell: ${compact(cells[0].colorDefaults)}`,
            '      '
          ),
        ]
      : []),
    ...others,
  ].join('\n');
}

function cellsText(): string {
  const rows: string[][] = [
    ['id', 'value', 'what it is', 'drawable', 'display.type', 'renderer kind', 'layer', 'stage'],
  ];
  const byId = new Map(internals.currentResolutions.map(r => [r.cell.id, r]));
  const definition = plot.snapshot() as {
    cells?: { id?: string; value?: string; text?: string; shader?: string }[];
  };
  const ids = plot.cellIds();
  (definition.cells ?? []).forEach((cell, i) => {
    const id = ids[i] ?? '?';
    const r = byId.get(id);
    const layer = internals.dataLayers.get(id);
    const d = plot.describe(id);
    rows.push([
      id,
      cell.value ?? (cell.text !== undefined ? '(a note)' : '(a shader)'),
      d?.type ?? d?.reason ?? '',
      r?.drawable?.kind ?? '',
      r?.drawing?.displayType ?? '—',
      r?.drawing?.kind ?? '—',
      layer ? layer.constructor.name : r?.reason === 'loading' ? '(its renderer is loading)' : '—',
      r?.stage ? `${r.stage.stage.id} ${r.stage.stage.kind}` : '—',
    ]);
  });
  return table(rows);
}

function describeText(): string {
  return plot
    .cellIds()
    .map(id => {
      const d = plot.describe(id);
      return `  plot.describe('${id}')   drawnAs: ${JSON.stringify(d?.drawnAs ?? null)}, reason: ${JSON.stringify(d?.reason ?? '')}`;
    })
    .join('\n');
}

export interface StepOptions {
  /** `'outline'` (default) lists every call; `'frames'` one row a frame; `'none'` only the totals. */
  list?: 'outline' | 'frames' | 'none';
}

const steps = {
  /** Make the plot and let it draw its first, empty frame. */
  async create(size: { width: number; height: number }, extended: boolean): Promise<string> {
    recordGpu();
    watchRenderers();
    watchPickPass();
    box = document.createElement('div');
    box.style.cssText = `position:absolute;left:0;top:0;width:${size.width}px;height:${size.height}px`;
    document.body.append(box);
    const libraries = extended
      ? [(await import('@versiera/mathlib-extended')).createExtendedLibrary()]
      : [];
    stack.push('Plot.create');
    plot = await Plot.create(box, { colorScheme: 'light', libraries });
    stack.pop();
    internals = plot as unknown as Internals;
    watchPlot(plot);
    plot.on('view', v => void events.push(`view         ${JSON.stringify(v)}`));
    plot.on('value', e => void events.push(`value        ${JSON.stringify(e)}`));
    plot.on('diagnostics', all => {
      const errors = all.filter(d => d.severity === 'error').map(d => JSON.stringify(d.message));
      const said =
        errors.length > 0 ? `, ${errors.length} of them errors: ${errors.join(', ')}` : '';
      events.push(`diagnostics  ${all.length} entries${said}`);
    });
    plot.on('select', s => void events.push(`select       ${JSON.stringify(s)}`));
    await plot.whenIdle();
    const info = (await navigator.gpu.requestAdapter())?.info;
    const made = log.slice();
    begin();
    return [
      table([
        [
          'adapter',
          info ? `${info.vendor} ${info.architecture} ${info.description}`.trim() : 'none',
        ],
        ['canvas format', internals.gpu.format],
      ]),
      viewText(),
      '',
      'what Plot.create did, and the frame that followed',
      '',
      outline(made),
      '',
      'layers, in the order a frame draws them',
      '',
      layersText(),
    ].join('\n');
  },

  /** `plot.set(definition)`: what it built before it returned. */
  set(definition: unknown): Record<string, string> {
    begin();
    within('set', () => plot.set(definition));
    const during = log.slice(shown);
    shown = log.length;
    return {
      ids: table([
        ['plot.cellIds()', compact(plot.cellIds())],
        ...[...internals.live.sliders.values()].map(s => [
          `slider ${s.name}`,
          `cell ${s.cellId}, from ${s.min} to ${s.max}, now ${s.value}`,
        ]),
      ]),
      input: inputText(),
      plan: planText(),
      cells: cellsText(),
      during: outline(during),
    };
  },

  /** Wait for the plot to be idle, and say what happened since the step began. */
  async finish(options: StepOptions = {}): Promise<string> {
    await plot.whenIdle();
    const entries = log.slice(at);
    const rest = log.slice(shown);
    shown = log.length;
    const after = stateNow();
    const parts: string[] = [];
    if (loaded.length > 0) parts.push(`renderer modules that arrived: ${loaded.join(', ')}`, '');
    const list = options.list ?? 'outline';
    if (list === 'outline' && rest.length > 0) parts.push(outline(rest), '');
    if (list === 'frames' && rest.length > 0) parts.push(byFrame(rest), '');
    parts.push('what the step cost', cost(entries, before, after));
    if (events.length > 0) parts.push('', 'events the plot sent', ...events.map(e => `  ${e}`));
    return parts.join('\n');
  },

  begin,
  cells: cellsText,
  describe: describeText,
  layers: layersText,
  diagnostics: diagnosticsText,
  view: viewText,
  slots: slotsText,
  plan: planText,

  /** Listen to `hover`, as a host that shows what is under the pointer does; `false` stops. */
  hover(on: boolean): void {
    stopHover?.();
    stopHover = on
      ? plot.on('hover', h => {
          events.push(`hover        ${JSON.stringify(h && { cellId: h.cellId, kind: h.kind })}`);
        })
      : null;
  },
  setValue(name: string, value: number): void {
    within(`setValue('${name}', ${value})`, () => plot.setValue(name, value));
  },
  setAgain(definition: unknown): void {
    within('set', () => plot.set(definition));
  },
  async pick(x: number, y: number): Promise<string> {
    const hit = await within(`pick(${x}, ${y})`, () => plot.pick(x, y));
    return JSON.stringify(hit, (_k, v: unknown) => (typeof v === 'number' ? round(v) : v), 2);
  },
  snapshot(): string {
    return JSON.stringify(plot.snapshot(), null, 2);
  },
  resize(width: number, height: number): void {
    box.style.width = `${width}px`;
    box.style.height = `${height}px`;
  },
  /** Where a data point is on the page, in CSS pixels. */
  pixelOf(x: number, y: number): [number, number] {
    const { viewport, plotRect } = internals.view;
    const u = (x - viewport.xRange[0]) / (viewport.xRange[1] - viewport.xRange[0]);
    const v = (y - viewport.yRange[0]) / (viewport.yRange[1] - viewport.yRange[0]);
    return [plotRect.x + u * plotRect.width, plotRect.y + (1 - v) * plotRect.height];
  },
  /** The picture now, as a PNG data URL. */
  async png(): Promise<string> {
    const bitmap = await plot.capture();
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
    return canvas.toDataURL('image/png');
  },
};

export type Steps = typeof steps;
Object.assign(window, { steps });
