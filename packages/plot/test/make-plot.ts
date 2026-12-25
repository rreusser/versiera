/**
 * A `Plot` for a test, made by its constructor (ticket 2833) with no page
 * and no GPU: a device that does nothing, a 640 × 480 box over
 * `-1 <= x <= 1`, no frame drawn and no gesture attached.
 */

import './renderers.js';
import type { MultiTargetLibrary } from '@versiera/core';
import type { FramePacer } from '../src/declarative/frame-pacer.js';
import { Plot } from '../src/declarative/plot.js';
import { View, type ViewSpec } from '../src/render/view.js';
import type { TextRenderer } from '../src/render/webgpu/text-renderer.js';

const g = globalThis as Record<string, unknown>;
g.GPUBufferUsage ??= new Proxy({}, { get: () => 0 });
g.GPUShaderStage ??= new Proxy({}, { get: () => 0 });
g.GPUTextureUsage ??= new Proxy({}, { get: () => 0 });
g.window ??= { devicePixelRatio: 1 };
// No frame comes, unless a test runs its own.
g.requestAnimationFrame ??= () => 0;
g.cancelAnimationFrame ??= () => {};

/** A device whose every call does nothing and gives something that can be called. */
export function idleDevice(): GPUDevice {
  const fn: () => unknown = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : proxy),
    apply: () => proxy,
  });
  const own: Record<string, unknown> = {
    createBuffer: () => ({ destroy: () => {} }),
    createShaderModule: () => ({ getCompilationInfo: async () => ({ messages: [] }) }),
    popErrorScope: async () => null,
  };
  return new Proxy(own, {
    get: (t, key) => t[key as string] ?? proxy,
  }) as unknown as GPUDevice;
}

/** `device` with the one limit a plot reads. */
const limited = (device: GPUDevice): GPUDevice =>
  new Proxy(device, {
    get: (t, key) =>
      key === 'limits' ? { maxTextureDimension2D: 8192 } : (Reflect.get(t, key) as unknown),
  });

export interface PlotStub {
  /** What the cells' layers draw on. */
  device?: GPUDevice;
  text?: Partial<TextRenderer> | null;
  /** After the core functions. */
  libraries?: readonly MultiTargetLibrary[];
  shaders?: boolean;
  /** What is shown at first, or a view of the test's own. */
  view?: ViewSpec | View;
  canvas?: unknown;
  cssWidth?: number;
  /** Make the axes on `device` too, for a test of them; else it records only the cells. */
  axes?: boolean;
  /** Ask for frames as a plot in a page does. */
  frames?: boolean;
}

/** The plot, with the private fields `T` names in reach and those in `fields` replaced. */
export function makePlot<T = unknown>(stub: PlotStub = {}, fields: object = {}): Plot & T {
  const {
    device = idleDevice(),
    text = null,
    libraries,
    shaders,
    canvas = {},
    cssWidth = 640,
    axes,
    frames,
  } = stub;
  const container = { getBoundingClientRect: () => ({ width: cssWidth, height: 480 }) };
  const view =
    stub.view instanceof View ? stub.view : new View(container as unknown as HTMLElement);
  const saved = { raf: g.requestAnimationFrame, caf: g.cancelAnimationFrame };
  // The first frame is asked for as the plot is made: it is none of a test's.
  Object.assign(g, { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} });
  const Make = Plot as unknown as new (parts: object) => Plot & T;
  const plot = new Make({
    container,
    canvas,
    gpu: { device: limited(axes ? device : idleDevice()), format: 'bgra8unorm', context: {} },
    text: axes ? text : null,
    view,
    libraries,
    shaders,
    evaluation: 'main',
  });
  if (!(stub.view instanceof View)) view.apply(stub.view ?? { xRange: [-1, 1] });
  g.requestAnimationFrame = saved.raf;
  g.cancelAnimationFrame = saved.caf;
  const { services, frames: pacer } = plot as unknown as { services: object; frames: object };
  Object.assign(services, { device, text });
  Object.assign(pacer, { handle: null, asked: false, sceneAsked: false });
  Object.assign(plot, {
    viewEventHandle: null,
    detachInteractions: () => {},
    ...(frames ? {} : { scheduleRender() {} }),
    ...fields,
  });
  return plot;
}

/**
 * Have frames come, a moment apart, each drawn by `draw` in place of the
 * plot's own drawing, on a GPU that has always finished; returns what ends
 * that. For a test of `whenIdle`.
 */
export function drawFrames(plot: Plot, animating: boolean, draw: () => void): () => void {
  const { frames } = plot as unknown as { frames: FramePacer };
  Object.assign(plot, {
    render: draw,
    animating: () => animating,
    gpu: { device: { queue: { onSubmittedWorkDone: () => Promise.resolve() } } },
  });
  const before = g.requestAnimationFrame;
  g.requestAnimationFrame = (f: () => void) =>
    setTimeout(() => {
      frames.drawNow();
      f();
    }, 0);
  return () => {
    frames.end();
    g.requestAnimationFrame = before;
  };
}
