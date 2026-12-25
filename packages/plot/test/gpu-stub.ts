/**
 * A GPU-free Plot for tests that need a device which compiles (tickets
 * 0314, 0067, 0068): every call is a no-op, except that it counts shader
 * modules and pipelines, records uniform writes and draws, and answers
 * `getCompilationInfo` with whatever `compile(code)` returns.
 */

import './renderers.js';
import { type MultiTargetLibrary } from '@versiera/core';
import { Plot, type CellResolution } from '../src/declarative/plot.js';
import { View } from '../src/render/view.js';
import type { Layer } from '../src/declarative/layer.js';
import { makePlot } from './make-plot.js';

// A field bakes into a texture: without this a file run alone failed
// with "GPUTextureUsage is not defined" (it passed only after a file
// that sets it ran in the same process).

export interface StubMessage {
  type: 'error' | 'warning' | 'info';
  message: string;
  /** Offset into the module's code; 0 with lineNum 0 means no location. */
  offset: number;
  length: number;
  lineNum: number;
  linePos: number;
}

export interface GpuLog {
  shaders: string[];
  pipelines: number;
  /** `[label, floats]` of every `writeBuffer` on a labeled buffer. */
  writes: [string, number[]][];
  /** Pipelines set on a render pass, by their label. */
  drawn: string[];
  /** Copy no `writeBuffer` into `writes`: for a bench, whose time the copies would fill. */
  quiet?: boolean;
}

/** A no-op device that compiles every module with `compile(code)`'s messages. */
export function stubDevice(log: GpuLog, compile: (code: string) => StubMessage[]): GPUDevice {
  const fn: () => unknown = () => proxy;
  const proxy: unknown = new Proxy(fn, {
    get: (_t, key) => (key === Symbol.toPrimitive ? () => 0 : key === 'then' ? undefined : proxy),
    apply: () => proxy,
  });
  const labels = new Map<unknown, string>();
  const device: Record<string, unknown> = {
    createShaderModule: (desc: { code: string }) => {
      log.shaders.push(desc.code);
      const messages = compile(desc.code);
      return { getCompilationInfo: async () => ({ messages }) };
    },
    createRenderPipeline: (desc: { label?: string }) => {
      log.pipelines++;
      return { label: desc.label ?? '', getBindGroupLayout: () => proxy };
    },
    createBuffer: (desc: { label?: string }) => {
      const buffer = { destroy: () => {} };
      labels.set(buffer, desc.label ?? '');
      return buffer;
    },
    pushErrorScope: () => {},
    popErrorScope: async () => null,
    queue: {
      submit: () => {},
      onSubmittedWorkDone: () => Promise.resolve(),
      writeTexture: () => {},
      writeBuffer: (buffer: unknown, _offset: number, data: ArrayBufferView) => {
        const label = labels.get(buffer);
        if (label && !log.quiet) {
          const floats = new Float32Array(data.buffer, data.byteOffset, data.byteLength / 4);
          log.writes.push([label, [...floats]]);
        }
      },
    },
  };
  return new Proxy(device, {
    get: (t, key) => (key in t ? t[key as string] : proxy),
  }) as unknown as GPUDevice;
}

/** A render pass that records the pipelines it is given. */
export function stubPass(log: GpuLog): GPURenderPassEncoder {
  return new Proxy(
    {
      setPipeline: (p: { label: string }) => log.drawn.push(p.label),
    } as Record<string, unknown>,
    { get: (t, key) => (key in t ? t[key as string] : () => {}) }
  ) as unknown as GPURenderPassEncoder;
}

export interface Internals {
  dataLayers: Map<string, Layer>;
  currentResolutions: CellResolution[];
}

export function newLog(): GpuLog {
  return { shaders: [], pipelines: 0, writes: [], drawn: [] };
}

export function stubPlot(
  log: GpuLog,
  compile: (code: string) => StubMessage[] = () => [],
  options: { shaders?: boolean; libraries?: readonly MultiTargetLibrary[] } = {}
): Plot & Internals {
  return makePlot<Internals>({ device: stubDevice(log, compile), ...options });
}

/** Let `getCompilationInfo` and the error scope settle. */
export const settle = () => new Promise(resolve => setTimeout(resolve, 0));

/** Draw every data layer into a recording pass. */
export function drawAll(plot: Plot & Internals, log: GpuLog): void {
  const pass = stubPass(log);
  const frame = { canvasPxWidth: 640, canvasPxHeight: 480, cssWidth: 640, cssHeight: 480, dpr: 1 };
  const view = (plot as unknown as { view: View }).view;
  for (const layer of plot.dataLayers.values()) {
    layer.setView(view);
    layer.draw(pass, frame);
  }
}
