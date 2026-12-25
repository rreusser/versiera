/**
 * Pipelines asked for together (ticket 2648).
 *
 * A pipeline takes a browser 70 to 160 ms the first time it sees it, and
 * the synchronous call compiles them one after another. The asynchronous
 * one lets it compile side by side, and a synchronous call for the same
 * pipeline made after it waits for that work instead of doing it again.
 * So a renderer *asks* for its pipelines when it is built, and the
 * pipeline is taken at the next frame (`takeAsked`), when every renderer
 * the plot's definition builds has asked. A layer still has its pipeline
 * in its first frame, but for one whose WGSL is generated from the reader's
 * expression, which draws from the frame after the device accepts it
 * (`shader-check.ts`).
 *
 * What is made from a pipeline (a bind group has its layout) must not be
 * made before that frame, or the pipelines queue again: it is a `Late`
 * value too, made when it is first read.
 */

import { FRAME_DEPTH } from './frame-depth.js';

/** A value made the first time it is read. */
export class Late<T> {
  private made: { value: T } | undefined;

  constructor(private readonly make: () => T) {}

  get value(): T {
    return (this.made ??= { value: this.make() }).value;
  }

  /** The value, made elsewhere, unless it has been read already. */
  give(value: T): void {
    this.made ??= { value };
  }

  /** The value if it has been made: for `destroy`, which makes nothing. */
  get ifMade(): T | undefined {
    return this.made?.value;
  }
}

/** A pipeline asked for, and what was wrong with it. */
export class Asked<T> extends Late<T> {
  constructor(
    make: () => T,
    /** Settles once the browser has compiled it: the problem, or null. */
    readonly problem: Promise<string | null>
  ) {
    super(make);
  }
}

const waiting = new WeakMap<GPUDevice, Set<Late<unknown>>>();

/** Whether pipelines are being asked for ahead of need (`askAhead`). */
let ahead = false;

/**
 * Build renderers that nothing draws with yet (ticket 2713). The next frame
 * does not wait for the pipelines they ask for: each is the asynchronous
 * call's own, once the browser has compiled it. One drawn with before that
 * is waited for, as any other.
 */
export function askAhead<T>(build: () => T): T {
  const before = ahead;
  ahead = true;
  try {
    return build();
  } finally {
    ahead = before;
  }
}

function ask<T>(device: GPUDevice, started: Promise<T> | undefined, make: () => T): Asked<T> {
  if (!(started instanceof Promise)) {
    // A device with the synchronous calls alone (a test's): as it always was.
    const made = new Asked(make, Promise.resolve(null));
    void made.value;
    return made;
  }
  const asked = new Asked(
    make,
    started.then(
      () => null,
      (e: unknown) => (e instanceof Error ? e.message : String(e))
    )
  );
  if (ahead) {
    started.then(
      pipeline => asked.give(pipeline),
      () => {} // `problem` has it, and a read throws it
    );
    return asked;
  }
  let list = waiting.get(device);
  if (!list) waiting.set(device, (list = new Set()));
  list.add(asked);
  return asked;
}

/**
 * Ask for a render pipeline that draws in the frame: with no
 * `depthStencil` of its own it ignores the frame's depth buffer (`null`
 * for one that draws elsewhere). An invalid one is reported when it is taken,
 * as by `createRenderPipeline`; with `checked`, only by its `problem`.
 */
export function askRender(
  device: GPUDevice,
  asked: Omit<GPURenderPipelineDescriptor, 'depthStencil'> & {
    depthStencil?: GPUDepthStencilState | null;
  },
  checked = false
): Asked<GPURenderPipeline> {
  const { depthStencil = FRAME_DEPTH, ...rest } = asked;
  const descriptor: GPURenderPipelineDescriptor = depthStencil ? { ...rest, depthStencil } : rest;
  const started = device.createRenderPipelineAsync?.(descriptor);
  const make = () => device.createRenderPipeline(descriptor);
  return ask(device, started, checked && started instanceof Promise ? quietly(device, make) : make);
}

/** Ask for a compute pipeline, as `askRender` does. */
export function askCompute(
  device: GPUDevice,
  descriptor: GPUComputePipelineDescriptor,
  checked = false
): Asked<GPUComputePipeline> {
  const started = device.createComputePipelineAsync?.(descriptor);
  const make = () => device.createComputePipeline(descriptor);
  return ask(device, started, checked && started instanceof Promise ? quietly(device, make) : make);
}

/** `make` with its validation error dropped: the asynchronous call reported it already. */
function quietly<T>(device: GPUDevice, make: () => T): () => T {
  return () => {
    device.pushErrorScope('validation');
    const pipeline = make();
    void Promise.resolve(device.popErrorScope()).catch(() => {});
    return pipeline;
  };
}

/**
 * Take every pipeline asked for on `device`: at the start of a frame. All
 * of them, drawn with in this frame or not, so that a slider which shows
 * a drawing later builds nothing.
 */
export function takeAsked(device: GPUDevice): void {
  const list = waiting.get(device);
  if (!list) return;
  waiting.delete(device);
  for (const asked of list) void asked.value;
}

/**
 * Ask for the one pipeline a library's `build` makes, and make what it
 * builds late. `build` is run once on a device that keeps its shader
 * modules and makes nothing else, to learn the pipeline, and once for
 * real.
 */
export function askThrough<T>(device: GPUDevice, build: (device: GPUDevice) => T): Late<T> {
  const modules = new Map<string, GPUShaderModule>();
  let pipeline: Asked<GPURenderPipeline> | undefined;
  const instead = (calls: Partial<Record<keyof GPUDevice, unknown>>): GPUDevice =>
    new Proxy(device, {
      get(target, prop) {
        if (prop in calls) return calls[prop as keyof GPUDevice];
        const v = Reflect.get(target, prop, target) as unknown;
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
  const createShaderModule = (d: GPUShaderModuleDescriptor): GPUShaderModule => {
    let module = modules.get(d.code);
    if (!module) modules.set(d.code, (module = device.createShaderModule(d)));
    return module;
  };
  build(
    instead({
      createShaderModule,
      createRenderPipeline: (d: GPURenderPipelineDescriptor) => {
        pipeline = askRender(device, d);
        return { getBindGroupLayout: () => null };
      },
      createBuffer: () => ({ destroy: () => {} }),
      createBindGroup: () => null,
    })
  );
  const late = new Late(() =>
    build(instead({ createShaderModule, createRenderPipeline: () => pipeline!.value }))
  );
  // Made already, by a device with the synchronous calls alone.
  if (pipeline?.ifMade) void late.value;
  return late;
}
