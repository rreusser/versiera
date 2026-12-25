/**
 * Stage kernels: the callable form of a plan's CPU stages (ticket 0056).
 *
 * The evaluator runs kernels and never looks at where they came from.
 * There are two sources:
 *
 * - `instantiateKernels(compiled, registry)`: codegen's JS source
 *   (ticket 0055, §2.11), instantiated once with `new Function` and bound
 *   to `registry.runtimeBindings()` only (known-issue A3). The production
 *   path. Where a page forbids making code, or the plot is asked not to
 *   (`unsafeEval`), the same source runs as closures (`closures.ts`,
 *   ticket 0857), several times slower.
 * - `referenceKernels(plan, program, ctx)`: a direct interpreter over the
 *   folded IR, calling the registry's `js-runtime` implementations, the
 *   way `fold` evaluates constants. Slow and obviously correct: the oracle
 *   codegen's output is checked against, and what the evaluator's tests
 *   and the docs corpus comparison run before 0055 lands.
 */

import type { Diagnostic } from '../analysis/input.js';
import type { Stage, StageId } from '../analysis/plan.js';
import type { OperationRegistry } from '@versiera/mathlib';
import type { CompiledPlan } from '../compiler/stage-codegen.js';
import { ORBIT_NAME, STEPS_NAME } from '../compiler/reduce-loop.js';
import { createOrbitReader } from './orbit-value.js';
import { createStepCounter, STAGE_STEPS_MAX, type StepCounter } from './steps.js';
import { createFlowReader } from './flow-value.js';
import { compileClosures } from './closures.js';

/** A `cpu-contour` stage's interval kernel: whether `[xa, xb] × [ya, yb]` is proven free of zeros. */
export type PlaneNoZeroKernel = (
  xa: number,
  xb: number,
  ya: number,
  yb: number,
  u: Float64Array
) => boolean;

/** A `cpu-uniforms` stage: writes its derived slots into `u`. */
export type UniformsKernel = (u: Float64Array) => void;

/** A `cpu-sample-curve` or `cpu-bake-1d` stage: one sample at `t`. */
export type SampleKernel = (t: number, u: Float64Array) => number;

/**
 * An explicit curve's condition (`display.omit`, ticket 0770): 1 where the
 * sample `t` with the drawn value `v` is left out.
 */
export type CurveOmitKernel = (t: number, v: number, u: Float64Array) => number;

/**
 * An explicit curve's display attribute (tickets 0065, 0562): its value at
 * the sample `t` whose drawn value is `v` (D40 C5: the dependent axis reads it).
 */
export type CurveAttributeKernel = (t: number, v: number, u: Float64Array) => number;

/** A `cpu-contour` stage: the implicit curve's `left − right` at `(x, y)`. */
export type PlaneKernel = (x: number, y: number, u: Float64Array) => number;

/**
 * A `cpu-sample-sweep` stage: the set's element at the parameter
 * values `b` (in the stage's order), written to `out[0]`, `out[1]`.
 */
export type SweepKernel = (b: Float64Array, u: Float64Array, out: Float64Array) => void;

/**
 * A sweep's condition when it is drawn as lines (`display.omit`, ticket
 * 0770): 1 where the point `out[0]`, `out[1]` at the parameter values `b`
 * is left out.
 */
export type SweepOmitKernel = (b: Float64Array, u: Float64Array, out: Float64Array) => number;

/** A sweep's display attribute (tickets 0540, 0581): its value at the parameter values `b`. */
export type SweepAttributeKernel = (b: Float64Array, u: Float64Array) => number;

/**
 * A field's value at the point `(x, y)` of the cell's screen, in f64
 * (D59 P1, ticket 2313): its real and imaginary parts into `out[0]`,
 * `out[1]`.
 */
export type FieldKernel = (x: number, y: number, u: Float64Array, out: Float64Array) => void;

export type StageKernel =
  | {
      /** A `gpu-field` stage's value on the CPU, for picking (ticket 2313); never run to draw. */
      kind: 'field';
      run: FieldKernel;
      /** It calls a function that has a limit (ticket 2590). */
      limited?: true;
    }
  | {
      kind: 'uniforms';
      run: UniformsKernel;
      /** Only the slots that read `time` (ticket 2168), for a frame where nothing else changed. */
      frame?: UniformsKernel;
      /**
       * Ticket 2512: only the slots `need` marks (their index in the
       * stage's `computes`), for a drag's trial position; `deps[j]` are
       * the slots slot `j` reads. `slots`, when given, are the only ones
       * it computes (ticket 2734): the whole kernel computes any other.
       */
      select?: {
        run: (u: Float64Array, need: Uint8Array) => void;
        deps: readonly (readonly number[])[];
        slots?: ReadonlySet<number>;
      };
    }
  | {
      kind: 'sample';
      run: SampleKernel;
      /** A curve's display attributes (ticket 0065), in `stage.attributes` order. */
      attributes?: readonly { property: string; run: CurveAttributeKernel }[];
      /**
       * An explicit curve's condition (`display.omit`, ticket 0770): the
       * curve is sampled as without it and clipped at its edge.
       */
      omit?: CurveOmitKernel;
    }
  | {
      kind: 'plane';
      run: PlaneKernel;
      /** True only when the expression is proven to have no zero on the box (`interval-codegen.ts`). */
      noZero?: PlaneNoZeroKernel;
      /** An implicit curve's display attributes (ticket 0400), in `stage.attributes` order. */
      attributes?: readonly { property: string; run: PlaneKernel }[];
      /**
       * An implicit curve's condition (`display.omit`, ticket 0489): 1
       * where the point is left out. The contour clips at its edge.
       */
      omit?: PlaneKernel;
    }
  | {
      kind: 'sweep';
      run: SweepKernel;
      /** Display attributes per element (tickets 0540, 0581), in `stage.attributes` order. */
      attributes?: readonly { property: string; run: SweepAttributeKernel }[];
      /**
       * The condition of a sweep drawn as lines (`display.omit`, ticket
       * 0770): its curves are sampled as without it and clipped at its
       * edge. Points and drawings keep it in `run`. A flow's always has
       * one: it reads the integrated state.
       */
      omit?: SweepOmitKernel;
      /**
       * A flow's field (D46, ticket 1071): `b` the moving state, then the
       * stage's parameters (`FlowPlan`); one real per component in `out`.
       * `run` is the start.
       */
      flow?: SweepKernel;
      /** A flow's whole start (`FlowPlan.begin`, ticket 1347): `b` the stage's parameters. */
      begin?: SweepKernel;
      /** What is drawn of a flow's state (`FlowPlan.project`): `b` as `flow`'s; a point in `out`. */
      project?: SweepKernel;
      /** The members to follow along the curves (`SweepFollow`): two numbers for each of `by`. */
      follow?: readonly SweepKernel[];
    };

export type StageKernels = Readonly<Record<StageId, StageKernel>>;

export interface KernelsResult {
  kernels: StageKernels;
  /** A source that does not instantiate is a `codegen` error on its cell, never a throw (D28). */
  diagnostics: readonly Diagnostic[];
  /** What the kernels' loops count their steps in (ticket 2599). */
  steps: StepCounter;
}

const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function kernelKind(stage: Stage): Exclude<StageKernel['kind'], 'field'> | undefined {
  switch (stage.kind) {
    case 'cpu-uniforms':
      return 'uniforms';
    case 'cpu-sample-curve':
    case 'cpu-bake-1d':
      return 'sample';
    case 'cpu-contour':
      return 'plane';
    case 'cpu-sample-sweep':
      return 'sweep';
    case 'cpu-points':
      // Its condition (ticket 0487), when it has one.
      return stage.omit === undefined ? undefined : 'plane';
    case 'gpu-field':
    case 'gpu-shader':
    case 'cpu-drawings':
      return undefined;
  }
}

function cellOf(stage: Stage): string | undefined {
  return stage.kind === 'cpu-uniforms' ? undefined : stage.cellId;
}

/**
 * Every free name a kernel's source may read: the registry's operations;
 * `__flow` (ticket 1347), a flow integrated where its kernel runs, its
 * trajectories kept by the kernel (D57); `__orbit` (ticket 2601), the
 * states of an `iterate` that several members read, kept the same way;
 * and `__steps`, what its loops count in (ticket 2599). For one kernel:
 * another has others.
 */
export function kernelBindings(
  registry: OperationRegistry,
  steps: StepCounter = createStepCounter()
): Record<string, unknown> {
  return { ...operationBindings(registry, steps), ...keptBindings(steps) };
}

/** The registry's operations that a source can name: the same for every kernel. */
function operationBindings(
  registry: OperationRegistry,
  steps: StepCounter
): Record<string, unknown> {
  const noted = registry.runtimeBindings(limit => (steps.beyond ??= limit.detail));
  const all = Object.entries(noted);
  return Object.fromEntries(all.filter(([name]) => IDENTIFIER.test(name)));
}

/** What one kernel keeps between its runs, and the steps it shares with the others. */
function keptBindings(steps: StepCounter): Record<string, unknown> {
  return {
    __flow: createFlowReader(),
    [ORBIT_NAME]: createOrbitReader(steps),
    [STEPS_NAME]: steps,
  };
}

let allowed: boolean | undefined;

/**
 * Whether this page lets a script make code from text: its content
 * security policy, if it has one, says `unsafe-eval`. Asked once, since a
 * refusal is reported to the page's console.
 */
export function allowsUnsafeEval(): boolean {
  if (allowed === undefined) {
    try {
      new Function('');
      allowed = true;
    } catch {
      allowed = false;
    }
  }
  return allowed;
}

/** How generated code runs (ticket 0857). */
export interface CodeOptions {
  /**
   * `true` (the default): made into functions with `new Function`, where
   * the page allows it. `false`: never. It then runs as closures, to the
   * same numbers, several times slower.
   */
  unsafeEval?: boolean;
}

/**
 * Instantiate every `js` stage's source once. The only free names a
 * kernel sees are `kernelBindings`.
 */
export function instantiateKernels(
  compiled: CompiledPlan,
  registry: OperationRegistry,
  { unsafeEval = true }: CodeOptions = {}
): KernelsResult {
  const kernels: Record<StageId, StageKernel> = {};
  const diagnostics: Diagnostic[] = [];
  const steps = createStepCounter();
  // Once for all of them: a registry has hundreds of operations.
  const operations = operationBindings(registry, steps);
  const limited = registry.limitedBindings().filter(name => IDENTIFIER.test(name));
  const names = [...Object.keys(operations), ...Object.keys(keptBindings(steps))];
  const values = Object.values(operations);
  const makesCode = unsafeEval && allowsUnsafeEval();
  const instantiate = (source: string): unknown => {
    if (!makesCode) {
      const kept = keptBindings(steps);
      return compileClosures(source, name =>
        Object.hasOwn(kept, name)
          ? kept[name]
          : Object.hasOwn(operations, name)
            ? operations[name]
            : undefined
      );
    }
    const factory = new Function(...names, `"use strict";\nreturn (${source});`);
    const fn: unknown = factory(...values, ...Object.values(keptBindings(steps)));
    if (typeof fn !== 'function') throw new Error('the source is not a function');
    return fn;
  };
  for (const stage of compiled.plan.stages) {
    // A field's value for picking (ticket 2313): instantiated on its
    // first call, since most plots never ask; a source that does not
    // instantiate leaves the value NaN.
    if (stage.kind === 'gpu-field') {
      const code = compiled.code[stage.id];
      if (code?.kind !== 'wgsl' || code.probe === undefined) continue;
      const probe = code.probe;
      let fn: FieldKernel | undefined;
      const run: FieldKernel = (x, y, u, out) => {
        if (!fn) {
          try {
            fn = instantiate(probe) as FieldKernel;
          } catch {
            fn = (_x, _y, _u, o) => o.fill(NaN);
          }
        }
        // One point's value is a run of its own.
        steps.left = STAGE_STEPS_MAX;
        fn(x, y, u, out);
      };
      const asks = limited.some(name => probe.includes(`${name}(`));
      kernels[stage.id] = { kind: 'field', run, ...(asks ? { limited: true as const } : {}) };
      continue;
    }
    const kind = kernelKind(stage);
    if (kind === undefined) continue;
    const code = compiled.code[stage.id];
    const fail = (message: string) =>
      diagnostics.push({
        severity: 'error',
        phase: 'codegen',
        message,
        code: 'internal-error',
        ...(cellOf(stage) !== undefined ? { cellId: cellOf(stage) } : {}),
      });
    // A point stage's condition that did not compile was reported at the
    // property (D36 §6); the points are drawn whole.
    if (!code && stage.kind === 'cpu-points') continue;
    if (!code || code.kind !== 'js') {
      fail(`stage ${stage.id} (${stage.kind}) has no JavaScript code`);
      continue;
    }
    try {
      const fn = instantiate(code.source);
      const attributes = code.attributes?.map(a => ({
        property: a.property,
        run: instantiate(a.source) as SampleKernel,
      }));
      kernels[stage.id] =
        kind === 'uniforms'
          ? {
              kind,
              run: fn as UniformsKernel,
              ...(code.frame ? { frame: instantiate(code.frame) as UniformsKernel } : {}),
              ...(code.select
                ? {
                    select: {
                      run: instantiate(code.select.source) as (
                        u: Float64Array,
                        need: Uint8Array
                      ) => void,
                      deps: code.select.deps,
                      ...(code.select.slots ? { slots: new Set(code.select.slots) } : {}),
                    },
                  }
                : {}),
            }
          : kind === 'plane'
            ? {
                kind,
                run: fn as PlaneKernel,
                ...(code.omit ? { omit: instantiate(code.omit) as PlaneKernel } : {}),
                ...(code.noZero ? { noZero: instantiate(code.noZero) as PlaneNoZeroKernel } : {}),
                ...(attributes
                  ? {
                      attributes: attributes.map(a => ({
                        property: a.property,
                        run: a.run as unknown as PlaneKernel,
                      })),
                    }
                  : {}),
              }
            : kind === 'sweep'
              ? {
                  kind,
                  run: fn as SweepKernel,
                  ...(code.omit ? { omit: instantiate(code.omit) as SweepOmitKernel } : {}),
                  ...(code.flow ? { flow: instantiate(code.flow) as SweepKernel } : {}),
                  ...(code.begin ? { begin: instantiate(code.begin) as SweepKernel } : {}),
                  ...(code.project ? { project: instantiate(code.project) as SweepKernel } : {}),
                  ...(code.follow
                    ? { follow: code.follow.map(f => instantiate(f) as SweepKernel) }
                    : {}),
                  ...(attributes
                    ? {
                        attributes: attributes.map(a => ({
                          property: a.property,
                          run: a.run as unknown as SweepAttributeKernel,
                        })),
                      }
                    : {}),
                }
              : {
                  kind,
                  run: fn as SampleKernel,
                  ...(code.omit ? { omit: instantiate(code.omit) as CurveOmitKernel } : {}),
                  ...(attributes
                    ? {
                        attributes: attributes.map(a => ({
                          property: a.property,
                          run: a.run as unknown as CurveAttributeKernel,
                        })),
                      }
                    : {}),
                };
    } catch (e) {
      fail(
        `this is a bug in Versiera, not in the plot: stage ${stage.id} (${stage.kind}) did not compile: ${(e as Error).message}`
      );
    }
  }
  return { kernels, diagnostics, steps };
}
