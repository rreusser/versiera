/**
 * Checking that a generated WGSL module compiled (ticket 0314, D28's
 * `gpu` phase, D31 §6).
 *
 * WebGPU reports a bad module asynchronously: `createShaderModule` and
 * `createRenderPipeline` always return objects, an invalid pipeline
 * poisons the render pass it is used in, and the whole frame is
 * dropped. So every module with WGSL generated from the reader's
 * expression is built by `compileChecked`, which hands out its pipeline
 * only once the device has accepted it (`ready`, null before): a renderer
 * has nothing to draw with until then. Its layer keeps the last good
 * renderer on screen meanwhile and reports a refusal (`RendererSlot`,
 * ticket 2820). A pipeline asked for (ticket 2648) says itself what is
 * wrong with it. It must be asked for as `checked`, so that only `status`
 * reports it.
 *
 * Messages are mapped into a *region* of the module: the part that
 * came from one place (a field stage's generated function, a shader
 * cell's text). A message inside the region gets a line, a column and a
 * `[start, end)` range relative to it; one outside (the prelude) has
 * none.
 */

import { type Asked } from './ask-pipeline.js';

/** One WGSL problem, relative to the region it was mapped into. */
export interface WgslProblem {
  message: string;
  /** 1-based line and column inside the region; absent when the message points outside it or nowhere. */
  line?: number;
  column?: number;
  /** Half-open offsets into the region's text; absent with `line`. */
  range?: [number, number];
}

export type CompileStatus = { ok: true } | { ok: false; problems: WgslProblem[] };

type Pipeline = GPURenderPipeline | GPUComputePipeline;

export interface CheckedPipeline<T extends Pipeline = GPURenderPipeline> {
  /** The pipeline once the device has accepted it; null while it compiles, and for good if it is refused. */
  readonly ready: T | null;
  readonly module: GPUShaderModule;
  /** Settles once the device has compiled the module and validated the pipeline. */
  readonly status: Promise<CompileStatus>;
}

export interface CompileOptions<T extends Pipeline = GPURenderPipeline> {
  code: string;
  label: string;
  /** Ask for the pipeline (and anything else that depends on it) from the module. */
  createPipeline: (module: GPUShaderModule) => Asked<T>;
  /** The part of `code` messages are mapped into: `[start, end)` offsets. Default: all of it. */
  region?: [number, number];
}

/**
 * Create the module and pipeline in a validation error scope and check
 * both. Errors from `getCompilationInfo` win (they carry a location); a
 * pipeline error with a valid module (a layout mismatch) is reported
 * with no location.
 */
export function compileChecked<T extends Pipeline = GPURenderPipeline>(
  device: GPUDevice,
  options: CompileOptions<T>
): CheckedPipeline<T> {
  const { code } = options;
  const region = options.region ?? [0, code.length];
  device.pushErrorScope('validation');
  const module = device.createShaderModule({ label: options.label, code });
  const pipeline = options.createPipeline(module);
  const scope = device.popErrorScope();
  let accepted = false;
  const status = (async (): Promise<CompileStatus> => {
    const [info, error, problem] = await Promise.all([
      module.getCompilationInfo().catch(() => null),
      Promise.resolve(scope).catch(() => null),
      pipeline.problem,
    ]);
    const errors = (info?.messages ?? []).filter(m => m.type === 'error');
    if (errors.length > 0) {
      return { ok: false, problems: errors.map(m => mapMessage(m, code, region)) };
    }
    const wrong = error?.message ?? problem;
    if (wrong) return { ok: false, problems: [{ message: wrong }] };
    accepted = true;
    return { ok: true };
  })();
  return {
    get ready() {
      return accepted ? pipeline.value : null;
    },
    module,
    status,
  };
}

/** One status for several modules of a renderer: good when all are, else every distinct problem. */
export async function allCompiled(
  statuses: readonly Promise<CompileStatus>[]
): Promise<CompileStatus> {
  const problems = new Map<string, WgslProblem>();
  for (const status of await Promise.all(statuses)) {
    if (status.ok) continue;
    for (const p of status.problems) problems.set(`${p.line}:${p.column}:${p.message}`, p);
  }
  return problems.size > 0 ? { ok: false, problems: [...problems.values()] } : { ok: true };
}

/**
 * A compilation message relative to `region`. `offset` and `length` are
 * in UTF-16 code units, like JS string indices (WebGPU spec); a message
 * with neither line nor offset points nowhere.
 */
export function mapMessage(
  m: Pick<GPUCompilationMessage, 'message' | 'lineNum' | 'linePos' | 'offset' | 'length'>,
  code: string,
  region: readonly [number, number]
): WgslProblem {
  const message = m.message;
  if (m.lineNum === 0 && m.offset === 0) return { message };
  const start = m.offset;
  if (start < region[0] || start > region[1]) return { message };
  const local = code.slice(region[0], start);
  const line = local.split('\n').length;
  const column = start - region[0] - (local.lastIndexOf('\n') + 1) + 1;
  const end = Math.min(region[1], start + Math.max(m.length, 0));
  return { message, line, column, range: [start - region[0], end - region[0]] };
}

/** `WGSL compile error at line 3:7 of <where>: message`; no location when it has none. */
export function formatProblem(p: WgslProblem, where: string): string {
  return p.line === undefined
    ? `WGSL compile error: ${p.message}`
    : `WGSL compile error at line ${p.line}:${p.column} of ${where}: ${p.message}`;
}
