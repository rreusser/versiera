/**
 * The perf harness's view of WebGPU, from outside the library (epic
 * 2250, ticket 2251). `installProbe` runs as an init script, before the
 * page's own code, and wraps WebGPU's prototypes the way `image-test.ts`
 * counts shader modules: nothing under `packages/plot` knows it is there.
 *
 * - **GPU time.** `requestDevice` asks for `timestamp-query` when the
 *   adapter has it; every render and compute pass then gets
 *   `timestampWrites` (unless it brought its own), and `finish` resolves
 *   the encoder's queries into a buffer that is read after `submit`.
 *   A submit's GPU time is the sum of its passes' end − begin. Without
 *   the feature (or with `noTimestamps`), only the delay from `submit`
 *   to `queue.onSubmittedWorkDone()` is known; it is recorded always.
 * - **Counters**: shader modules, pipelines, buffers and their bytes,
 *   `writeBuffer` and `writeTexture` bytes, bind groups, textures and
 *   their bytes, command encoders, submits, render and compute passes,
 *   draws with their vertex and instance counts, dispatches. Per
 *   animation frame (the `requestAnimationFrame` timestamp, shared by
 *   every callback of one frame) and outside frames.
 * - **Compile time**: `createShaderModule` to its `getCompilationInfo()`,
 *   and a pipeline creation to the next `onSubmittedWorkDone()` (Dawn
 *   builds a synchronous pipeline in order with the queue's work, so this
 *   is an upper bound that includes GPU work already queued); an async
 *   pipeline to its promise.
 * - **Frames drawn**: a submit whose pass draws into the canvas's current
 *   texture, so the harness can time `plot.set` to the first one.
 *
 * The probe's own query sets and buffers are not counted. Its cost is a
 * few JS calls per WebGPU call and one buffer map per timed submit.
 */

export interface ProbeOptions {
  /** Do not ask for `timestamp-query`: measure the fallback. */
  noTimestamps: boolean;
}

export interface GpuCounters {
  shaderModules: number;
  pipelines: number;
  buffers: number;
  bufferBytes: number;
  writeBuffer: number;
  writeBufferBytes: number;
  writeTexture: number;
  writeTextureBytes: number;
  bindGroups: number;
  textures: number;
  textureBytes: number;
  commandEncoders: number;
  submits: number;
  renderPasses: number;
  computePasses: number;
  draws: number;
  /** Vertices (or indices) per instance, summed over draws. */
  vertices: number;
  instances: number;
  /** Vertex shader invocations: vertices × instances, summed over draws. */
  invocations: number;
  indirectDraws: number;
  dispatches: number;
}

export interface SubmitRecord {
  /** The animation frame's timestamp, or null outside one. */
  frame: number | null;
  /** `performance.now()` just after `submit` returned. */
  at: number;
  /** Sum of the passes' GPU time, from timestamp queries; null without them. */
  gpuMs: number | null;
  /** `submit` to `onSubmittedWorkDone()`. */
  doneMs: number | null;
  /** Draws into the canvas's current texture. */
  presents: boolean;
}

export interface CompileRecord {
  kind: 'shader' | 'pipeline' | 'pipeline-async';
  at: number;
  ms: number;
}

export interface FrameRecord {
  frame: number;
  counters: GpuCounters;
  submits: number;
  gpuMs: number | null;
  doneMs: number | null;
  presents: boolean;
}

export interface ProbeTake {
  frames: FrameRecord[];
  outside: GpuCounters;
  total: GpuCounters;
  submits: SubmitRecord[];
  compile: CompileRecord[];
}

export interface ProbeInfo {
  gpuTimeSource: 'timestamp-query' | 'onSubmittedWorkDone' | 'none';
  adapter: Record<string, string> | null;
  adapterHasTimestampQuery: boolean;
  /**
   * The finest nonzero step between consecutive timestamps seen, in ns.
   * The probe times 31 empty compute passes when the device is made, so
   * this is near the timer's resolution plus a pass's overhead.
   */
  timestampStepNs: number | null;
  /** Every timestamp seen is a multiple of this many ns (their differences' GCD). */
  timestampUnitNs: number | null;
  /** Every timestamp seen is a multiple of 100 µs (Chrome's quantization). */
  timestampsQuantized: boolean | null;
  timestampCount: number;
}

export interface Probe {
  info: ProbeInfo;
  recording: boolean;
  total: GpuCounters;
  start(): void;
  stop(): void;
  /** Wait for every pending readback and `onSubmittedWorkDone`. */
  settle(): Promise<void>;
  take(): ProbeTake;
  /** While recording. */
  submits: SubmitRecord[];
  /** Always, since the page loaded or the last `start`. */
  compile: CompileRecord[];
}

/** In the page, before its scripts: wrap WebGPU. Sets `window.__probe`. */
export function installProbe(options: ProbeOptions): void {
  const zero = (): GpuCounters => ({
    shaderModules: 0,
    pipelines: 0,
    buffers: 0,
    bufferBytes: 0,
    writeBuffer: 0,
    writeBufferBytes: 0,
    writeTexture: 0,
    writeTextureBytes: 0,
    bindGroups: 0,
    textures: 0,
    textureBytes: 0,
    commandEncoders: 0,
    submits: 0,
    renderPasses: 0,
    computePasses: 0,
    draws: 0,
    vertices: 0,
    instances: 0,
    invocations: 0,
    indirectDraws: 0,
    dispatches: 0,
  });
  const info: ProbeInfo = {
    gpuTimeSource: 'none',
    adapter: null,
    adapterHasTimestampQuery: false,
    timestampStepNs: null,
    timestampUnitNs: null,
    timestampsQuantized: null,
    timestampCount: 0,
  };
  let currentFrame: number | null = null;
  let buckets = new Map<number | 'outside', GpuCounters>();
  const pending = new Set<Promise<unknown>>();
  const track = (p: Promise<unknown>) => {
    pending.add(p);
    void p.finally(() => pending.delete(p));
  };

  const probe: Probe = {
    info,
    recording: false,
    total: zero(),
    submits: [],
    compile: [],
    start() {
      buckets = new Map();
      probe.submits = [];
      probe.compile = [];
      probe.recording = true;
    },
    stop() {
      probe.recording = false;
    },
    async settle() {
      while (pending.size > 0) await Promise.allSettled([...pending]);
    },
    take() {
      const frames: FrameRecord[] = [];
      const byFrame = new Map<number, SubmitRecord[]>();
      for (const s of probe.submits) {
        if (s.frame === null) continue;
        const list = byFrame.get(s.frame) ?? [];
        list.push(s);
        byFrame.set(s.frame, list);
      }
      for (const [key, counters] of buckets) {
        if (key === 'outside') continue;
        const subs = byFrame.get(key) ?? [];
        const timed = subs.filter(s => s.gpuMs !== null);
        const done = subs.filter(s => s.doneMs !== null);
        frames.push({
          frame: key,
          counters,
          submits: subs.length,
          gpuMs: timed.length > 0 ? timed.reduce((a, s) => a + (s.gpuMs ?? 0), 0) : null,
          // From the frame's first submit to the GPU finishing its last.
          doneMs:
            done.length > 0
              ? Math.max(...done.map(s => s.at + (s.doneMs ?? 0))) -
                Math.min(...subs.map(s => s.at))
              : null,
          presents: subs.some(s => s.presents),
        });
      }
      frames.sort((a, b) => a.frame - b.frame);
      return {
        frames,
        outside: buckets.get('outside') ?? zero(),
        total: { ...probe.total },
        submits: probe.submits,
        compile: probe.compile,
      };
    },
  };
  (window as unknown as { __probe: Probe }).__probe = probe;

  /** Add to the running total and, while recording, to this frame's bucket. */
  const add = (key: keyof GpuCounters, n = 1) => {
    probe.total[key] += n;
    if (!probe.recording) return;
    const b = currentFrame ?? 'outside';
    let c = buckets.get(b);
    if (!c) {
      c = zero();
      buckets.set(b, c);
    }
    c[key] += n;
  };

  // Every callback of one animation frame gets the same timestamp: that is the frame's key.
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb: FrameRequestCallback) =>
    raf(t => {
      const prev = currentFrame;
      currentFrame = t;
      try {
        cb(t);
      } finally {
        currentFrame = prev;
      }
    });

  if (typeof GPUDevice === 'undefined') return;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- WebGPU methods of every signature
  type Fn = (...a: any[]) => any;
  const wrap = (proto: object, name: string, make: (original: Fn) => Fn) => {
    const p = proto as Record<string, Fn>;
    const original = p[name];
    if (typeof original === 'function') p[name] = make(original);
  };

  const D = GPUDevice.prototype;
  const createBufferRaw = D.createBuffer;

  // ── GPU time ──
  const CAPACITY = 64; // timestamps per encoder: 32 passes
  interface Slot {
    querySet: GPUQuerySet;
    resolve: GPUBuffer;
    read: GPUBuffer;
    n: number;
  }
  const timedDevices = new WeakSet<GPUDevice>();
  const pools = new WeakMap<GPUDevice, Slot[]>();
  const deviceOf = new WeakMap<GPUCommandEncoder, GPUDevice>();
  const slotOf = new WeakMap<GPUCommandEncoder, Slot>();
  const slotOfBuffer = new WeakMap<GPUCommandBuffer, { slot: Slot; device: GPUDevice }>();
  const canvasTextures = new WeakSet<GPUTexture>();
  const canvasViews = new WeakSet<GPUTextureView>();
  const presentingEncoders = new WeakSet<GPUCommandEncoder>();
  const presentingBuffers = new WeakSet<GPUCommandBuffer>();
  let lastTimestamp: bigint | null = null;
  let firstTimestamp: bigint | null = null;
  let unit = 0n;
  let quantized = true;
  const gcd = (a: bigint, b: bigint): bigint => {
    while (b !== 0n) [a, b] = [b, a % b];
    return a < 0n ? -a : a;
  };
  // Unwrapped, for the probe's own work.
  const raw = {
    createCommandEncoder: D.createCommandEncoder,
    beginComputePass: GPUCommandEncoder.prototype.beginComputePass,
    finish: GPUCommandEncoder.prototype.finish,
    submit: GPUQueue.prototype.submit,
  };

  const takeSlot = (device: GPUDevice): Slot => {
    const pool = pools.get(device) ?? [];
    pools.set(device, pool);
    const free = pool.pop();
    if (free) return free;
    // Unwrapped creations: the probe's own objects are not counted.
    return {
      querySet: device.createQuerySet({ type: 'timestamp', count: CAPACITY }),
      resolve: createBufferRaw.call(device, {
        size: CAPACITY * 8,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      }),
      read: createBufferRaw.call(device, {
        size: CAPACITY * 8,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST,
      }),
      n: 0,
    };
  };

  const readSlot = async (slot: Slot, device: GPUDevice): Promise<number | null> => {
    try {
      await slot.read.mapAsync(GPUMapMode.READ, 0, slot.n * 8);
      const v = new BigInt64Array(slot.read.getMappedRange(0, slot.n * 8).slice(0));
      slot.read.unmap();
      let ns = 0;
      for (let i = 0; i + 1 < slot.n; i += 2) {
        const d = v[i + 1] - v[i];
        if (d > 0n) ns += Number(d);
      }
      for (const t of v) {
        if (t === 0n) continue;
        info.timestampCount++;
        if (t % 100000n !== 0n) quantized = false;
        if (lastTimestamp !== null) {
          const step = Number(t > lastTimestamp ? t - lastTimestamp : lastTimestamp - t);
          if (step > 0 && (info.timestampStepNs === null || step < info.timestampStepNs)) {
            info.timestampStepNs = step;
          }
        }
        lastTimestamp = t;
        firstTimestamp ??= t;
        unit = gcd(unit, t - firstTimestamp);
        if (unit > 0n) info.timestampUnitNs = Number(unit);
      }
      info.timestampsQuantized = info.timestampCount > 0 ? quantized : null;
      return ns / 1e6;
    } catch {
      return null;
    } finally {
      slot.n = 0;
      pools.get(device)?.push(slot);
    }
  };

  /** Empty compute passes back to back: their timestamps step by about the timer's resolution. */
  const calibrate = async (device: GPUDevice): Promise<void> => {
    const slot = takeSlot(device);
    const encoder = raw.createCommandEncoder.call(device) as GPUCommandEncoder;
    for (let i = 0; i < 31; i++) {
      const pass = raw.beginComputePass.call(encoder, {
        timestampWrites: {
          querySet: slot.querySet,
          beginningOfPassWriteIndex: 2 * i,
          endOfPassWriteIndex: 2 * i + 1,
        },
      }) as GPUComputePassEncoder;
      pass.end();
    }
    slot.n = 62;
    encoder.resolveQuerySet(slot.querySet, 0, slot.n, slot.resolve, 0);
    encoder.copyBufferToBuffer(slot.resolve, 0, slot.read, 0, slot.n * 8);
    raw.submit.call(device.queue, [raw.finish.call(encoder)]);
    await readSlot(slot, device);
  };

  wrap(
    GPUAdapter.prototype,
    'requestDevice',
    original =>
      async function (this: GPUAdapter, desc?: GPUDeviceDescriptor) {
        const has = this.features.has('timestamp-query');
        info.adapterHasTimestampQuery = has;
        const i = this.info as unknown as Record<string, unknown> | undefined;
        if (i) {
          info.adapter = {};
          for (const k of ['vendor', 'architecture', 'device', 'description']) {
            const v = i[k];
            if (typeof v === 'string') info.adapter[k] = v;
          }
        }
        const timed = has && !options.noTimestamps;
        const d: GPUDeviceDescriptor = { ...(desc ?? {}) };
        if (timed) {
          d.requiredFeatures = [
            ...new Set([...(desc?.requiredFeatures ?? []), 'timestamp-query' as GPUFeatureName]),
          ];
        }
        const device = (await original.call(this, d)) as GPUDevice;
        if (timed) {
          timedDevices.add(device);
          track(calibrate(device));
        }
        info.gpuTimeSource = timed ? 'timestamp-query' : 'onSubmittedWorkDone';
        return device;
      }
  );

  // ── Creations ──
  wrap(
    D,
    'createShaderModule',
    original =>
      function (this: GPUDevice, ...a: unknown[]) {
        add('shaderModules');
        const t0 = performance.now();
        const module = original.apply(this, a) as GPUShaderModule;
        const rec: CompileRecord = { kind: 'shader', at: t0, ms: NaN };
        probe.compile.push(rec);
        track(
          module.getCompilationInfo().then(
            () => (rec.ms = performance.now() - t0),
            () => undefined
          )
        );
        return module;
      }
  );
  for (const name of ['createRenderPipeline', 'createComputePipeline']) {
    wrap(
      D,
      name,
      original =>
        function (this: GPUDevice, ...a: unknown[]) {
          add('pipelines');
          const t0 = performance.now();
          const pipeline = original.apply(this, a);
          const rec: CompileRecord = { kind: 'pipeline', at: t0, ms: NaN };
          probe.compile.push(rec);
          track(
            this.queue.onSubmittedWorkDone().then(
              () => (rec.ms = performance.now() - t0),
              () => undefined
            )
          );
          return pipeline;
        }
    );
  }
  for (const name of ['createRenderPipelineAsync', 'createComputePipelineAsync']) {
    wrap(
      D,
      name,
      original =>
        function (this: GPUDevice, ...a: unknown[]) {
          add('pipelines');
          const t0 = performance.now();
          const rec: CompileRecord = { kind: 'pipeline-async', at: t0, ms: NaN };
          probe.compile.push(rec);
          const p = original.apply(this, a) as Promise<unknown>;
          track(p.then(() => (rec.ms = performance.now() - t0)).catch(() => undefined));
          return p;
        }
    );
  }
  wrap(
    D,
    'createBuffer',
    original =>
      function (this: GPUDevice, desc: GPUBufferDescriptor) {
        add('buffers');
        add('bufferBytes', Number(desc?.size) || 0);
        return original.call(this, desc);
      }
  );
  wrap(
    D,
    'createBindGroup',
    original =>
      function (this: GPUDevice, ...a: unknown[]) {
        add('bindGroups');
        return original.apply(this, a);
      }
  );
  // Bytes per texel of common formats; others count 4.
  const TEXEL: Record<string, number> = {
    r8unorm: 1,
    r16float: 2,
    rg8unorm: 2,
    r32float: 4,
    rg16float: 4,
    rgba8unorm: 4,
    'rgba8unorm-srgb': 4,
    bgra8unorm: 4,
    'bgra8unorm-srgb': 4,
    depth24plus: 4,
    depth32float: 4,
    'depth24plus-stencil8': 4,
    rg32float: 8,
    rgba16float: 8,
    rgba32float: 16,
  };
  wrap(
    D,
    'createTexture',
    original =>
      function (this: GPUDevice, desc: GPUTextureDescriptor) {
        add('textures');
        const s = desc.size as unknown;
        const dims: number[] = Array.isArray(s)
          ? (s as number[])
          : (() => {
              const o = s as { width: number; height?: number; depthOrArrayLayers?: number };
              return [o.width, o.height ?? 1, o.depthOrArrayLayers ?? 1];
            })();
        const texels = (dims[0] ?? 1) * (dims[1] ?? 1) * (dims[2] ?? 1);
        add('textureBytes', texels * (TEXEL[desc.format] ?? 4) * (desc.sampleCount ?? 1));
        return original.call(this, desc);
      }
  );
  wrap(
    D,
    'createCommandEncoder',
    original =>
      function (this: GPUDevice, ...a: unknown[]) {
        add('commandEncoders');
        const encoder = original.apply(this, a) as GPUCommandEncoder;
        deviceOf.set(encoder, this);
        return encoder;
      }
  );

  // ── The canvas ──
  wrap(
    GPUCanvasContext.prototype,
    'getCurrentTexture',
    original =>
      function (this: GPUCanvasContext) {
        const t = original.call(this) as GPUTexture;
        canvasTextures.add(t);
        return t;
      }
  );
  wrap(
    GPUTexture.prototype,
    'createView',
    original =>
      function (this: GPUTexture, ...a: unknown[]) {
        const v = original.apply(this, a) as GPUTextureView;
        if (canvasTextures.has(this)) canvasViews.add(v);
        return v;
      }
  );

  // ── Passes ──
  const E = GPUCommandEncoder.prototype;
  const withTimestamps = <T extends GPURenderPassDescriptor | GPUComputePassDescriptor>(
    encoder: GPUCommandEncoder,
    desc: T
  ): T => {
    const device = deviceOf.get(encoder);
    if (!device || !timedDevices.has(device) || !desc || desc.timestampWrites) return desc;
    let slot = slotOf.get(encoder);
    if (!slot) {
      slot = takeSlot(device);
      slotOf.set(encoder, slot);
    }
    if (slot.n + 2 > CAPACITY) return desc;
    const timestampWrites = {
      querySet: slot.querySet,
      beginningOfPassWriteIndex: slot.n,
      endOfPassWriteIndex: slot.n + 1,
    };
    slot.n += 2;
    return { ...desc, timestampWrites };
  };
  wrap(
    E,
    'beginRenderPass',
    original =>
      function (this: GPUCommandEncoder, desc: GPURenderPassDescriptor) {
        add('renderPasses');
        for (const a of desc?.colorAttachments ?? []) {
          if (a && canvasViews.has(a.view as GPUTextureView)) presentingEncoders.add(this);
        }
        return original.call(this, withTimestamps(this, desc));
      }
  );
  wrap(
    E,
    'beginComputePass',
    original =>
      function (this: GPUCommandEncoder, desc?: GPUComputePassDescriptor) {
        add('computePasses');
        return original.call(this, withTimestamps(this, desc ?? {}));
      }
  );
  wrap(
    E,
    'finish',
    original =>
      function (this: GPUCommandEncoder, ...a: unknown[]) {
        const slot = slotOf.get(this);
        if (slot && slot.n > 0) {
          this.resolveQuerySet(slot.querySet, 0, slot.n, slot.resolve, 0);
          this.copyBufferToBuffer(slot.resolve, 0, slot.read, 0, slot.n * 8);
        }
        const buffer = original.apply(this, a) as GPUCommandBuffer;
        const device = deviceOf.get(this);
        if (slot && device) slotOfBuffer.set(buffer, { slot, device });
        if (presentingEncoders.has(this)) presentingBuffers.add(buffer);
        return buffer;
      }
  );

  // ── Draws ──
  const R = GPURenderPassEncoder.prototype;
  wrap(
    R,
    'draw',
    original =>
      function (
        this: GPURenderPassEncoder,
        vertexCount: number,
        instanceCount = 1,
        ...a: unknown[]
      ) {
        add('draws');
        add('vertices', vertexCount);
        add('instances', instanceCount);
        add('invocations', vertexCount * instanceCount);
        return original.call(this, vertexCount, instanceCount, ...a);
      }
  );
  wrap(
    R,
    'drawIndexed',
    original =>
      function (
        this: GPURenderPassEncoder,
        indexCount: number,
        instanceCount = 1,
        ...a: unknown[]
      ) {
        add('draws');
        add('vertices', indexCount);
        add('instances', instanceCount);
        add('invocations', indexCount * instanceCount);
        return original.call(this, indexCount, instanceCount, ...a);
      }
  );
  for (const name of ['drawIndirect', 'drawIndexedIndirect']) {
    wrap(
      R,
      name,
      original =>
        function (this: GPURenderPassEncoder, ...a: unknown[]) {
          add('draws');
          add('indirectDraws');
          return original.apply(this, a);
        }
    );
  }
  for (const name of ['dispatchWorkgroups', 'dispatchWorkgroupsIndirect']) {
    wrap(
      GPUComputePassEncoder.prototype,
      name,
      original =>
        function (this: GPUComputePassEncoder, ...a: unknown[]) {
          add('dispatches');
          return original.apply(this, a);
        }
    );
  }

  // ── The queue ──
  const Q = GPUQueue.prototype;
  const SharedArrayBufferCtor =
    typeof SharedArrayBuffer === 'undefined' ? ArrayBuffer : SharedArrayBuffer;
  /** Bytes a `writeBuffer` copies: `dataOffset` and `size` count elements of a typed array. */
  const writeBytes = (data: unknown, dataOffset = 0, size?: number): number => {
    if (data instanceof ArrayBuffer || data instanceof SharedArrayBufferCtor) {
      return size ?? (data as ArrayBuffer).byteLength - dataOffset;
    }
    if (ArrayBuffer.isView(data)) {
      const per = (data as unknown as { BYTES_PER_ELEMENT?: number }).BYTES_PER_ELEMENT ?? 1;
      const length = data.byteLength / per;
      return (size ?? length - dataOffset) * per;
    }
    return 0;
  };
  wrap(
    Q,
    'writeBuffer',
    original =>
      function (
        this: GPUQueue,
        buffer: GPUBuffer,
        offset: number,
        data: unknown,
        dataOffset?: number,
        size?: number
      ) {
        add('writeBuffer');
        add('writeBufferBytes', writeBytes(data, dataOffset ?? 0, size));
        return original.apply(this, arguments as unknown as unknown[]);
      }
  );
  wrap(
    Q,
    'writeTexture',
    original =>
      function (this: GPUQueue, dest: unknown, data: unknown, layout: GPUTexelCopyBufferLayout) {
        add('writeTexture');
        const total = data instanceof ArrayBuffer || ArrayBuffer.isView(data) ? data.byteLength : 0;
        add('writeTextureBytes', Math.max(0, total - (layout?.offset ?? 0)));
        return original.apply(this, arguments as unknown as unknown[]);
      }
  );
  wrap(
    Q,
    'submit',
    original =>
      function (this: GPUQueue, buffers: Iterable<GPUCommandBuffer>) {
        const list = [...buffers];
        add('submits');
        const result = original.call(this, list);
        const rec: SubmitRecord = {
          frame: currentFrame,
          at: performance.now(),
          gpuMs: null,
          doneMs: null,
          presents: list.some(b => presentingBuffers.has(b)),
        };
        if (probe.recording) probe.submits.push(rec);
        const timed = list.map(b => slotOfBuffer.get(b)).filter(x => x !== undefined);
        if (timed.length > 0) {
          track(
            Promise.all(timed.map(t => readSlot(t.slot, t.device))).then(ms => {
              if (ms.every(m => m !== null)) rec.gpuMs = ms.reduce((a, m) => a + (m ?? 0), 0);
            })
          );
        }
        track(
          this.onSubmittedWorkDone().then(
            () => (rec.doneMs = performance.now() - rec.at),
            () => undefined
          )
        );
        return result;
      }
  );
}
