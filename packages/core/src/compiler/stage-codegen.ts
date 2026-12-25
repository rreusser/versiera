/**
 * Phase 11: codegen per stage (docs/compiler.md §2.11, §5; ADR D29 O4;
 * ticket 0055).
 *
 * `codegenPlan(plan, program, ctx)` writes the source of every stage in
 * the plan: one scalar JS kernel per CPU stage and one WGSL module per GPU
 * stage. It returns text only; the evaluator instantiates it (§6).
 *
 * **Reuse (O4).** The node generators in `codegen.ts` work on parser
 * ASTs, so each stage's IR is *lowered* to one:
 *
 * - a hoisted node (`plan.hoisted`) becomes its slot: an identifier
 *   (`u_a` in JS, bound from `u`; `U.u_a` in WGSL);
 * - an axis becomes the kernel's parameter (`t` in JS; `p.x`, `p.y` in
 *   WGSL) and the view's complex variable becomes the point `p`;
 * - a ref to any other definition is replaced by its body (`fold` already
 *   made every constant one a literal);
 * - `constraint` is set from the IR annotation (D8's permitted annotation
 *   field, on fresh nodes), which is what the generator's type-directed choices read;
 * - a real node the type phase computes in ℂ (its signature returns
 *   complex, and the constraint proves the value real) is wrapped in
 *   `re(…)`, so every lowered node has the representation its IR type
 *   says (`f32` or `vec2<f32>`; a number or `{ re, im }`);
 * - on the JS targets, arithmetic with a complex operand becomes a call to
 *   the registry's `add`, `multiply` or `pow` (JS `+` cannot add
 *   `{ re, im }` values); codegen picks the `$complex$complex` binding.
 *
 * **Complex values on JS (ticket 0980).** Before any of that, the JS
 * lowering writes the complex operations that have an inline form on two
 * numbers, as WGSL writes them on a `vec2<f32>`: a sum, a product, an
 * integer power (`|n| ≤ 64`, which `cpow` takes by repeated
 * multiplication) and `conj`, `abs`, `arg`, `re`, `im` of a complex
 * argument, when the registry's signature for them is builtin-complex's.
 * Each such node is a pair of `const`s (`_c3`, `_c4`), computed with the
 * boxed helper's own formula (`stage-js-complex.ts`), so the values are
 * the same, edge cases included. A complex slot is read as `u_d0$re`,
 * `u_d0$im`. A value is boxed as `{ re, im }` only where a call with no
 * inline form (`exp`, `log`, a library function) takes it, and such a
 * call's result is unboxed where an inline operation reads it. A kernel's
 * complex result is written from the pair (a sweep's `out`, a derived
 * slot, the realness test), so it is not boxed either.
 *
 * **CSE** runs on the IR, per stage, by structural hash: after
 * elaboration equal hashes mean equal values (§3 rule 3), so a subtree
 * used twice (a definition read twice, `w * w`) is emitted once as a
 * `let`/`const` temporary.
 *
 * **JS slot layout.** Every JS kernel reads the same `Float64Array` `u`,
 * the evaluator's slot mirror: the plan's slots in `plan.slots` order, a
 * real slot in one element and a complex slot in two (re, im). That is
 * `slotLayout(plan)` (`analysis/slot-layout.ts`), the one layout codegen
 * and the evaluator share (ticket 0302): slot `s` is `u[offsets[s]]`.
 *
 * A generator error (`MissingEmitError`) is a `codegen` diagnostic on the
 * cell and the stage gets no code; capability should make it unreachable.
 */

import { regionTree } from './region-field.js';
import { intervalSource } from './interval-codegen.js';
import type { Capable } from '../analysis/capability.js';
import type { DrawnProgram } from '../analysis/drawable.js';
import type { ProgramNames } from '../analysis/program-names.js';
import type { CompileContext, Diagnostic, PhaseResult, ProblemCode } from '../analysis/input.js';
import type { IterateNode, ListNode, Node, NodeId } from '../analysis/ir.js';
import {
  callList,
  children,
  listMisplaced,
  longChain,
  pickCount,
  pickList,
  pickMembers,
  readsSymbol,
} from '../analysis/ir.js';
import { limitMessage, limitProblem } from '../analysis/limits.js';
import { FLOW_USAGE } from '../analysis/flow.js';
import { isOverflow } from '../analysis/overflow.js';
import type {
  PixelFillPlan,
  Plan,
  SlotId,
  Stage,
  StageId,
  UniformSlot,
  ValuePlan,
} from '../analysis/plan.js';
import type { Lift, Presence } from '../analysis/lift.js';
import { liftOf, presenceConditions } from '../analysis/lift.js';
import { stageScreen, sweepComponents } from '../analysis/plan.js';
import type { SymbolId } from '../analysis/symbols.js';
import { drawnValueId } from '../analysis/symbols.js';
import type { SlotLayout } from '../analysis/slot-layout.js';
import { readsTime, slotIndex, uniformDepsOf } from '../analysis/slot-reads.js';
import { slotLayout } from '../analysis/slot-layout.js';
import type { Hash } from '../parser/hash.js';
import type { AST } from '../parser/ast.js';
import {
  CallExpressionNode,
  ComparisonNode,
  IdentifierNode,
  LogicalAndNode,
  LogicalNotNode,
  LogicalOrNode,
  PowerNode,
  ProductNode,
  SumNode,
  createBooleanNode,
  createComplexNode,
  createRealNode,
} from '../parser/ast.js';
import {
  type Constraint,
  realConstraint,
  unboundedConstraint,
  realDomainGuard,
  realDomainStatus,
  type NumericType,
  type OperationRegistry,
} from '@versiera/mathlib';
import {
  NOT_DRAWN_WGSL,
  REALNESS_TOLERANCE,
  jsRealSample,
  partiallyDefinedIn,
  wgslRealSample,
} from '../analysis/realness.js';
import { codegen } from './codegen.js';
import { REDUCE_MAX, REDUCE_ONCE_MAX } from '../analysis/type.js';
import {
  emitIterateLoop,
  emitReduceLoop,
  emitTables,
  iterateStateName,
  ORBIT_NAME,
} from './reduce-loop.js';
import type { Num, Pair } from './stage-js-complex.js';
import {
  CPOW_MAX_INTEGER,
  ONE,
  ZERO,
  add,
  cabs,
  cadd,
  carg,
  cconj,
  cmul,
  isSimple,
  lit,
  mul,
  name as numName,
  neg,
  realSample,
  term,
} from './stage-js-complex.js';
import { shaderModule } from './shader-module.js';
import { cinv, MODULUS_FAST_MIN } from '@versiera/mathlib/numerics';
import { COLOR_OPERATIONS_WGSL } from '../color/wgsl.js';
import { colorMapTableWgsl } from '../color/map-table.js';
import { colorConstantPositions, colorLeaves } from '../color/tree.js';
import { colorFunctionWgsl, type ColorWgslInputs } from '../color/tree-wgsl.js';
import { NoTargetFormError, hasNoTargetForm, isMissingEmitError } from './errors.js';
import type { UniformLayout } from './uniform-layout.js';
import { USER_UNIFORM_BINDING, USER_UNIFORM_GROUP } from './uniform-layout.js';
import { bakeRangeName, layoutUniforms, uniformDeclaration } from './uniform-layout.js';

export { emitReduceLoop, type ReduceLoop } from './reduce-loop.js';

export type { UniformField, UniformLayout } from './uniform-layout.js';

/** The entry point of every GPU field module. */
export const FIELD_ENTRY = 'versiera_field';

/**
 * A WGSL identifier for a display property or an attribute named after
 * one: a property's name is kebab-case (D47), and `-` is not a WGSL
 * identifier's character.
 */
export function wgslPropertyName(property: string): string {
  return property.replace(/-/g, '_');
}

/** `versiera_field_<property>`: the function a field's per-pixel property is (ticket 0400). */
export function fieldFunctionName(property: string): string {
  return `${FIELD_ENTRY}_${wgslPropertyName(property)}`;
}

export type StageCode =
  | {
      kind: 'js';
      stage: StageId;
      /**
       * Source of one JS arrow function. CPU kernels are scalar: the loop
       * lives in the evaluator.
       *   cpu-uniforms:     (u) => void           writes its derived slots into u
       *   cpu-sample-curve: (t, u) => number
       *   cpu-bake-1d:      (t, u) => number
       *   cpu-contour:      (px, py, u) => number   (the plane's two axes, in view order)
       * Free names are the registry's runtime bindings
       * (`registry.runtimeBindings()`).
       */
      source: string;
      /**
       * A drawing's display attributes (tickets 0065, 0400): one source per
       * `stage.attributes` entry, in its order, with the stage kernel's
       * signature (`(t, u) => number` on a curve, `(px, py, u) => number`
       * on a contour), or `(b, u) => number` on a sweep (tickets 0540,
       * 0581: the parameters' values, as the sweep kernel takes them).
       */
      attributes?: readonly { property: string; source: string }[];
      /**
       * cpu-contour: `(xa, xb, ya, yb, u) => boolean`, true only when the
       * expression is proven to have no zero on the box
       * (`interval-codegen.ts`). Absent when nothing can be proven.
       */
      noZero?: string;
      /**
       * A drawing's condition (`display.omit`, D36 §3), 1 where the point
       * is left out, as a kernel of its own beside the value's, which is
       * computed as without it. The drawing clips its lines at the
       * condition's edge.
       *   cpu-contour (ticket 0489):      (px, py, u) => number
       *   cpu-sample-curve (ticket 0770): (t, $v, u) => number   ($v: the drawn value)
       *   cpu-sample-sweep drawn as lines, a curve or a grid (ticket 0770):
       *                                   (b, u, out) => number  (out: the drawn point)
       * A sweep drawn as points or drawings keeps its condition in its
       * kernel, which writes `NaN` for a point left out (ticket 0487).
       */
      omit?: string;
      /**
       * A sweep's flow (D46, ticket 1071): the field, `(b, u, out) =>
       * void`, `b` the moving state then the stage's parameters
       * (`FlowPlan`), writing one real per component into `out`; `NaN`
       * where a component is not real.
       */
      flow?: string;
      /**
       * `cpu-uniforms` (ticket 2168): `(u) => void` writing only the derived
       * slots that read `time`, for a frame where nothing else changed.
       * Absent when every slot or none reads `time`.
       */
      frame?: string;
      /**
       * cpu-uniforms (ticket 2512): `(u, $need) => void`, computing only
       * the slots `$need[j]` marks (`j` their index in `stage.computes`),
       * and for each slot the indices of the others it reads. Absent on a
       * stage of one slot.
       *
       * It computes the slots a drag can ask for (ticket 2734): a point's
       * coordinates and what they read. `slots` lists them when they are
       * not all of `computes`; any other is computed by the whole kernel.
       * Absent, too, on a stage no point reads.
       */
      select?: {
        source: string;
        deps: readonly (readonly number[])[];
        slots?: readonly number[];
      };
      /** The flow's whole start (`FlowPlan.begin`): `(b, u, out)`, `b` the stage's parameters. */
      begin?: string;
      /** The members to follow along the curves (`SweepFollow`, ticket 2564), in the stage's order. */
      follow?: readonly string[];
      /** What is drawn of the flow's state (`FlowPlan.project`): as `flow`, writing a point. */
      project?: string;
      /**
       * `cpu-contour`: the stage's expression as a real field in WGSL,
       * `fn versiera_field(p: vec2<f32>) -> f32` in `module`, for a caller
       * that draws a dense curve per pixel (`ViewRanges.perPixel`). Absent
       * where the expression has no WGSL form, and for a family, lifted
       * roots, attributes or `omit`.
       */
      field?: { module: string; entry: string; uniformLayout: UniformLayout };
    }
  | {
      kind: 'wgsl';
      stage: StageId;
      /** Helpers (deduplicated), the user uniform struct, and the entry function. */
      module: string;
      /** `fn versiera_field(p: vec2<f32>) -> f32` for a scalar field, `-> vec2<f32>` for a complex one, `-> bool` for a region. */
      entry: string;
      /**
       * A field's display attributes (ticket 0400), in `stage.attributes`
       * order: each `fn versiera_field_<property>(p: vec2<f32>) -> f32` in
       * `module`, reading the same uniforms and lookup tables as `entry`.
       * `valueEntry` (ticket 2010), present exactly when the attribute
       * reads `value` (D40 C5): the signature of its form that takes the
       * pixel's value, `fn versiera_field_<property>_at(p: vec2<f32>,
       * versiera_value_in: T) -> f32` with `T` the field's value type, so a
       * caller that holds `versiera_field(p)` passes it rather than having
       * the cell's expression computed again.
       */
      attributes?: readonly { property: string; entry: string; valueEntry?: string }[];
      /**
       * A scalar field's value and gradient in one evaluation (ticket 1002),
       * when `stage.gradient` has one: `fn versiera_field_grad(p: vec2<f32>)
       * -> vec3<f32>`, `f`, then its derivatives along `p.x` and `p.y`.
       * Where the field has no value, `f` is the not-drawn marker and the
       * rest is 0. `display.omit` is not applied: it is `entry`'s.
       */
      gradient?: string;
      /**
       * A field's per-pixel colors (ticket 1974, D40 C6): for each color
       * property planned `{ kind: 'color', rate: 'sample' }` on this stage,
       * `fn versiera_field_<property>(p: vec2<f32>) -> vec4<f32>` in
       * `module`, the pixel's color clamped, or alpha −1 where it is
       * undefined. `valueEntry`, as for `attributes`: the form that takes
       * the pixel's value, present exactly when a leaf reads `value`.
       */
      colors?: readonly {
        property: string;
        entry: string;
        valueEntry?: string;
        /**
         * Ticket 1316: no per-sample leaf of the color, and no fitted
         * call's argument it reads, reads a view axis except through
         * `value`. So the color is a function of the pixel's value (and
         * of uniforms), and a scalar field may draw it as a legend's bar.
         */
        valueOnly: boolean;
      }[];
      /**
       * A region's (`valueType` `'boolean'`, ticket 1005): the number of
       * sides of its condition (`region-field.ts`), and whether it may
       * turn over where none passes through 0. With `S` the type
       * `array<f32, sides>`, `module` has beside `entry`, `fn
       * versiera_field(p: vec2<f32>) -> bool`:
       * - `versiera_field_sides(p: vec2<f32>) -> S`, negative or positive
       *   on either side of an edge, or the not-drawn marker;
       * - `versiera_field_truths(h: S) -> S`, −1 where a side holds and 1
       *   where it does not;
       * - `versiera_field_combine(s: S) -> f32`, the condition's signed
       *   distance from its sides', negative where it holds;
       * - `versiera_field_left_out(p: vec2<f32>) -> bool`, `display.omit`.
       */
      region?: { sides: number; jumps: boolean };
      uniformLayout: UniformLayout;
      textures: readonly { binding: string; group: number; index: number }[];
      /**
       * The table of every color map (ticket 2061, D40 C6), present
       * exactly when a color function in `module` calls a map: the
       * `texture_2d<f32>` `binding` at `@group(1) @binding(index)`, after
       * the lookup tables, which the caller fills from `colorMapTable()`
       * (`@versiera/core/color`). Which map is read is uniform data.
       */
      colorMaps?: { binding: string; index: number };
      /**
       * A field's (`gpu-field`) value at a point in f64, for picking (D59
       * P1, ticket 2313): the source of `(px, py, u, out) => void`, the
       * cell's screen coordinates in, the value's real and imaginary parts
       * out. Absent where the expression has no JavaScript form.
       */
      probe?: string;
      /**
       * A shader stage's (D31): where the cell's text sits in `module`,
       * `[start, end)`, so a compile message maps back into it (§6).
       */
      userText?: [number, number];
    };

export interface CompiledPlan {
  plan: Plan;
  code: Readonly<Record<StageId, StageCode>>;
  /** The per-pixel fills (`PixelFillPlan`, ticket 2547), by their drawing's stage. */
  fills?: Readonly<Record<StageId, FillCode>>;
  /** The names the program adds to the language's, for the catalog (ticket 1433). */
  names?: ProgramNames;
}

/**
 * A fill computed per pixel (ticket 2547), in the shape of a field's code:
 * `colors` and `attributes` name the functions of the fill's properties,
 * `fn versiera_field_<property>(p: vec2<f32>)`. There is no `entry`
 * function. Each function reads the drawing's numbers from the module's
 * private `versiera_in: array<f32, N>`, which the caller fills first with
 * the stage's attributes `inputs`, in order; one that is not finite is
 * given as the not-drawn marker.
 */
export type FillCode = Extract<StageCode, { kind: 'wgsl' }> & { inputs: readonly string[] };

/** The private array a fill's functions read a drawing's numbers from. */
export const FILL_INPUTS = 'versiera_in';

export function codegenPlan(
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext
): PhaseResult<CompiledPlan> {
  const diagnostics: Diagnostic[] = [];
  const code: Record<StageId, StageCode> = {};
  const fills: Record<StageId, FillCode> = {};
  const offsets = slotLayout(plan).offsets;
  for (const stage of plan.stages) {
    if ((stage.kind === 'cpu-sample-sweep' || stage.kind === 'cpu-drawings') && stage.fill) {
      // One that cannot be compiled is said at the property, and the
      // drawing takes the inherited fill.
      try {
        fills[stage.id] = fillModule(stage, stage.fill, plan, program, ctx);
      } catch (e) {
        diagnostics.push({
          severity: 'error',
          phase: 'codegen',
          ...codegenProblem(e),
          cellId: stage.cellId,
          path: ['cells', stage.cellId, 'display', stage.fill.properties[0]],
        });
      }
    }
    // D36 §6 (ticket 0487): a condition that cannot be compiled leaves
    // the drawing whole, with an error at the property.
    const omitFailed: OmitFailed = error => {
      const { message, ...problem } = codegenProblem(error);
      diagnostics.push({
        severity: 'error',
        phase: 'codegen',
        message: `\`omit\` is left out, and the whole drawing is shown: ${message}`,
        ...problem,
        cellId: stageCell(stage, program),
        path: ['cells', stageCell(stage, program), 'display', 'omit'],
      });
    };
    // Points read their slots directly: nothing to compile (ticket 0077),
    // unless a condition leaves some out (ticket 0487).
    // Drawings read theirs directly too (ticket 0465).
    if (stage.kind === 'cpu-drawings') continue;
    if (stage.kind === 'cpu-points') {
      if (stage.omit === undefined) continue;
      const kernel = pointsOmitKernel(stage, stage.omit, plan, program, ctx, offsets, omitFailed);
      if (kernel) code[stage.id] = kernel;
      continue;
    }
    try {
      code[stage.id] = stageCode(stage, plan, program, ctx, offsets, omitFailed);
    } catch (e) {
      diagnostics.push({
        severity: 'error',
        phase: 'codegen',
        ...codegenProblem(e),
        cellId: stageCell(stage, program),
      });
    }
  }
  return {
    value: { plan, code, ...(Object.keys(fills).length > 0 ? { fills } : {}) },
    diagnostics,
  };
}

/** The module of a fill that varies across each drawing (`FillCode`, ticket 2547). */
function fillModule(
  stage: Extract<Stage, { kind: 'cpu-sample-sweep' | 'cpu-drawings' }>,
  fill: PixelFillPlan,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext
): FillCode {
  const code = fieldModule(
    {
      kind: 'gpu-field',
      id: stage.id,
      cellId: stage.cellId,
      valueType: 'real',
      expr: fill.attributes[0].expr,
      uniforms: fill.uniforms,
      textures: [],
      attributes: fill.attributes,
      ...(fill.screen ? { screen: fill.screen } : {}),
      triggers: stage.triggers,
    },
    plan,
    program,
    ctx,
    () => undefined,
    fill
  );
  if (code.kind !== 'wgsl') throw new Error('the fill has no shader');
  return { ...code, inputs: fill.inputs.map(i => i.attribute) };
}

function stageCell(stage: Stage, program: DrawnProgram): string {
  if (stage.kind !== 'cpu-uniforms') return stage.cellId;
  const first = stage.computes[0];
  return first ? program.node(first.expr).origin.cellId : '';
}

function stageCode(
  stage: Exclude<Stage, { kind: 'cpu-points' | 'cpu-drawings' }>,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets'],
  omitFailed: OmitFailed
): StageCode {
  switch (stage.kind) {
    case 'cpu-uniforms':
      return uniformsKernel(stage, plan, program, ctx, offsets);
    case 'cpu-sample-curve': {
      // D45 B8 (ticket 1067): a missing last value at the root joins the
      // condition; its conditions read the sample `t`, never the drawn `$v`
      // (the planner lifts only those).
      const { lifts, picks } = liftsOf(stage.lifted, program);
      const omit = omitBlock(
        program,
        plan,
        ctx,
        stage.omit,
        s =>
          s === stage.independent
            ? 't'
            : s === stage.dependent || s === drawnValueId(stage.cellId)
              ? '$v'
              : undefined,
        omitFailed,
        lifts
      );
      // D36 §3 (ticket 0770): the condition is a kernel of its own; the
      // curve is sampled as without it and clipped at its edge.
      const code = {
        ...sampleKernel(
          stage.id,
          stage.independent,
          stage.expr,
          plan,
          program,
          ctx,
          offsets,
          picks
        ),
        ...(omit ? { omit: curveOmitKernel(omit, plan, offsets) } : {}),
      };
      if (!stage.attributes || stage.attributes.length === 0 || code.kind !== 'js') return code;
      // D40 C5 (ticket 0562): an attribute reads the dependent axis as the
      // drawn value `$v`, which the evaluator passes in: the curve's own
      // sample, not a second evaluation of it.
      const attributes = stage.attributes.map(a => ({
        property: a.property,
        source: curveAttributeKernel(stage, a.expr, plan, program, ctx, offsets),
      }));
      return { ...code, attributes };
    }
    case 'cpu-bake-1d':
      return sampleKernel(stage.id, stage.axis, stage.expr, plan, program, ctx, offsets);
    case 'cpu-contour': {
      const [ax, ay] = stage.axes;
      // D45 B8 (ticket 1067): a side's missing last value joins the condition.
      const { lifts, picks } = liftsOf(stage.lifted, program);
      const omit = omitBlock(
        program,
        plan,
        ctx,
        stage.omit,
        s => (s === ax ? 'px' : s === ay ? 'py' : undefined),
        omitFailed,
        lifts
      );
      // D36 §3 (ticket 0489): the condition is a kernel of its own, which
      // the contour clips each polyline against; the value is computed
      // as without it.
      // Spike: the expression over a box, for the contour to skip what it proves empty.
      // A region's side may change with no zero (ticket 2787).
      const noZero = stage.edge?.jumps
        ? undefined
        : intervalSource(stage, plan, program, offsets, ctx.registry);
      const code = {
        ...contourKernel(stage, stage.expr, plan, program, ctx, offsets, picks),
        ...(omit ? { omit: planeOmitKernel(omit, plan, offsets) } : {}),
        ...(noZero ? { noZero } : {}),
        ...contourField(stage, plan, program, ctx),
      };
      if (!stage.attributes || stage.attributes.length === 0) return code;
      const attributes = stage.attributes.map(a => ({
        property: a.property,
        source: contourKernel(stage, a.expr, plan, program, ctx, offsets).source,
      }));
      return { ...code, attributes };
    }
    case 'gpu-field': {
      const module = fieldModule(stage, plan, program, ctx, omitFailed);
      if (module.kind !== 'wgsl') return module;
      const probe = fieldProbe(stage, plan, program, ctx, offsets);
      return probe === undefined ? module : { ...module, probe };
    }
    case 'gpu-shader':
      return shaderModule(stage);
    case 'cpu-sample-sweep':
      return sweepKernel(stage, plan, program, ctx, offsets, omitFailed);
  }
}

/**
 * A field's value at a point of the plane in f64 (D59 P1, ticket 2313):
 * `(px, py, u, out) => void`, `px`, `py` the cell's screen coordinates,
 * writing the value's real and imaginary parts into `out[0]`, `out[1]`
 * (a real field's imaginary part is 0, and its value `NaN` where it is
 * not real). The whole expression is computed, lookup tables' subtrees
 * included, so it is the value the field approximates. `display.omit` is
 * not applied: a pick never hits a pixel it leaves out. Undefined when
 * the expression has no JavaScript form.
 */
function fieldProbe(
  stage: Extract<Stage, { kind: 'gpu-field' }>,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets']
): string | undefined {
  try {
    const expr = program.node(stage.expr);
    const [ax, ay] = stageScreen(stage, plan);
    const lowerer = new Lowerer(program, plan, ctx, JS_TARGET, {
      axis: s => (s === ax ? 'px' : s === ay ? 'py' : undefined),
      point: undefined,
    });
    const body = lowerer.lowerRoots([expr]);
    const lines = [...jsSlotReads(lowerer.slotsRead, plan, offsets), ...body.temps];
    const pair = body.pairs[0];
    const value = body.values[0];
    if (stage.valueType === 'complex') {
      if (pair) lines.push(`out[0] = ${pair.re.code};`, `out[1] = ${pair.im.code};`);
      else {
        lines.push(`const $w = ${value};`);
        lines.push(`out[0] = typeof $w === 'number' ? $w : $w.re;`);
        lines.push(`out[1] = typeof $w === 'number' ? 0 : $w.im;`);
      }
    } else if (pair) {
      lines.push(`out[0] = ${realSample(pair, REALNESS_TOLERANCE.js)};`, 'out[1] = 0;');
    } else if (expr.ann.type === 'complex') {
      lines.push(`const $w = ${value};`, `out[0] = ${jsRealSample('$w')};`, 'out[1] = 0;');
    } else if (expr.ann.type === 'boolean') {
      lines.push(`out[0] = Number(${value});`, 'out[1] = 0;');
    } else lines.push(`out[0] = ${value};`, 'out[1] = 0;');
    return jsArrow('px, py, u, out', lines);
  } catch (e) {
    // No JS form (a function without one): there is no value to pick.
    if (!hasNoTargetForm(e)) throw e;
    return undefined;
  }
}

/** A contour stage's expression as a real field (`StageCode.field`), where it has one. */
function contourField(
  stage: Extract<Stage, { kind: 'cpu-contour' }>,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext
): { field?: { module: string; entry: string; uniformLayout: UniformLayout } } {
  if (stage.family || stage.lifted || stage.omit !== undefined || stage.edge) return {};
  if (stage.attributes && stage.attributes.length > 0) return {};
  const type = new Map(plan.slots.map(s => [s.id, s.type]));
  const rank = (id: SlotId) => (type.get(id) === 'complex' ? 0 : 1);
  const uniforms = [...stage.reads].sort(
    (a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0)
  );
  const swapped = stage.axes[0] !== plan.axes[0] || stage.axes[1] !== plan.axes[1];
  try {
    const code = fieldModule(
      {
        kind: 'gpu-field',
        id: stage.id,
        cellId: stage.cellId,
        valueType: 'real',
        expr: stage.expr,
        uniforms,
        textures: [],
        ...(swapped ? { screen: stage.axes } : {}),
        triggers: stage.triggers,
      },
      plan,
      program,
      ctx,
      () => undefined
    );
    if (code.kind !== 'wgsl') return {};
    return { field: { module: code.module, entry: code.entry, uniformLayout: code.uniformLayout } };
  } catch (e) {
    // No WGSL form (a function without one): the contour draws lines.
    if (!hasNoTargetForm(e)) throw e;
    return {};
  }
}

/**
 * A set-builder's kernel: the element at one point of the
 * parameters' product. `b` holds the parameters' values in the stage's
 * order; the kernel writes the point into `out[0]` and `out[1]` (a
 * complex element is its real and imaginary parts, D52 §3), so sampling
 * allocates nothing.
 */
function sweepKernel(
  stage: Extract<Stage, { kind: 'cpu-sample-sweep' }>,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets'],
  omitFailed: OmitFailed
): StageCode {
  const names = new Map(stage.parameters.map((p, i) => [p.symbol, `b${i}`]));
  // D45 B8 (ticket 1067): on lines, a component's missing last value
  // joins the condition, which reads the parameters only.
  const { lifts, picks } = liftsOf(stage.lifted, program);
  const lowerer = new Lowerer(program, plan, ctx, JS_TARGET, {
    axis: s => names.get(s),
    point: undefined,
    ...(picks ? { lift: picks } : {}),
  });
  // A set's element, or every argument of a drawing, in order.
  const components = sweepComponents(stage);
  const nodes = components.map(c => program.node(c.node));
  const body = lowerer.lowerRoots(nodes);
  // D36 §2: the condition reads the drawn point in the cell's screen
  // symbols, and the set's parameters.
  const screen = program.drawings.get(stage.cellId)?.screen ?? [];
  const omit = omitBlock(
    program,
    plan,
    ctx,
    stage.omit,
    s => (s === screen[0] ? 'out[0]' : s === screen[1] ? 'out[1]' : names.get(s)),
    omitFailed,
    lifts
  );
  // A flow's condition (D46 V5) reads the integrated state, which the
  // start kernel does not compute: always a kernel of its own.
  const lined =
    stage.output.kind === 'curves' || stage.output.kind === 'region' || stage.flow !== undefined;
  if (!lined) for (const slot of omit?.slots ?? []) lowerer.slotsRead.add(slot);
  const lines = [
    ...stage.parameters.map((_, i) => `const b${i} = b[${i}];`),
    ...jsSlotReads(lowerer.slotsRead, plan, offsets),
    ...body.temps,
  ];
  let k = 0;
  const out = (index: number, v: Num) => lines.push(`out[${index}] = ${v.code};`);
  components.forEach((c, i) => {
    const n = nodes[i];
    const pair = body.pairs[i];
    if (pair && c.as === 'complex') {
      out(k, pair.re);
      out(k + 1, pair.im);
      k += 2;
    } else if (pair) {
      lines.push(`out[${k++}] = ${realSample(pair, REALNESS_TOLERANCE.js)};`);
    } else if (c.as === 'complex') {
      // A complex position (D52 §3); a real one lies on the real axis.
      const w = components.length === 1 ? 'w' : `$w${i}`;
      lines.push(`const ${w} = ${body.values[i]};`);
      lines.push(`out[${k}] = typeof ${w} === 'number' ? ${w} : ${w}.re;`);
      lines.push(`out[${k + 1}] = typeof ${w} === 'number' ? 0 : ${w}.im;`);
      k += 2;
    } else if (n.ann.type === 'complex') {
      // Real, or `partial` (D30 §4, ticket 0213): a complex-typed one is
      // drawn where it is real and is NaN elsewhere.
      lines.push(`const $w${i} = ${body.values[i]};`);
      lines.push(`out[${k++}] = ${jsRealSample(`$w${i}`)};`);
    } else lines.push(`out[${k++}] = ${body.values[i]};`);
  });
  // A condition (ticket 0487) leaves out a point of a set, an element of
  // a set of drawings, or a vertex of `polygon(S)` (tickets 0467, 0468):
  // the sweep drops an element with a number that is not finite. On a
  // curve or a grid it is a kernel of its own (ticket 0770): the lines
  // are sampled as without it and clipped at its edge.
  if (omit && !lined) {
    // A polygon's sets among single vertices (tickets 0973, 1015): each
    // set's element pair. The evaluator runs one set at a time, the
    // others' parameters NaN, and reads only that set's pair, so a
    // condition on one set's parameter leaves out that set's points only.
    const at =
      stage.output.kind === 'vertices' && stage.output.sets
        ? stage.output.sets.map(s => 2 * s.at)
        : [0];
    lines.push(
      ...omit.block,
      'if ($omit) {',
      ...at.flatMap(k => [`  out[${k}] = NaN;`, `  out[${k + 1}] = NaN;`]),
      '}'
    );
  }
  const code = {
    kind: 'js' as const,
    stage: stage.id,
    source: jsArrow('b, u, out', lines),
    ...(omit && lined
      ? {
          omit: jsArrow('b, u, out', [
            ...stage.parameters.map((_, i) => `const b${i} = b[${i}];`),
            ...jsSlotReads(omit.slots, plan, offsets),
            ...omit.block,
            'return $omit ? 1 : 0;',
          ]),
        }
      : {}),
    ...(stage.flow
      ? {
          flow: flowKernel(stage, stage.flow.state, stage.flow.field, plan, program, ctx, offsets),
          ...(stage.flow.begin
            ? { begin: flowKernel(stage, [], stage.flow.begin, plan, program, ctx, offsets) }
            : {}),
          ...(stage.flow.project
            ? {
                project: flowKernel(
                  stage,
                  stage.flow.state,
                  stage.flow.project,
                  plan,
                  program,
                  ctx,
                  offsets
                ),
              }
            : {}),
        }
      : {}),
    ...(stage.follow
      ? { follow: stage.follow.map(f => followKernel(stage, f.by, plan, program, ctx, offsets)) }
      : {}),
  };
  if (!stage.attributes || stage.attributes.length === 0) return code;
  return {
    ...code,
    attributes: stage.attributes.map(a => ({
      property: a.property,
      source: sweepAttributeKernel(stage, a.expr, plan, program, ctx, offsets),
    })),
  };
}

/**
 * A flow's field (D46 V2, ticket 1071), or its start or projection
 * (ticket 1347): `(b, u, out) => void`, `b` the moving state's
 * components (none for the start) and then the stage's parameters, the
 * time parameter at the running time. Each component is real, or `NaN` where
 * a complex-typed one (`partial`, D30 §4) is not, which the integrator
 * reads as a field that is not defined there.
 */
function flowKernel(
  stage: Extract<Stage, { kind: 'cpu-sample-sweep' }>,
  state: readonly SymbolId[],
  roots: readonly NodeId[],
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets']
): string {
  const n = state.length;
  const names = new Map<SymbolId, string>([
    ...state.map((s, i): [SymbolId, string] => [s, `b${i}`]),
    ...stage.parameters.map((p, i): [SymbolId, string] => [p.symbol, `b${n + i}`]),
  ]);
  const lowerer = new Lowerer(program, plan, ctx, JS_TARGET, {
    axis: s => names.get(s),
    point: undefined,
  });
  const nodes = roots.map(id => program.node(id));
  const body = lowerer.lowerRoots(nodes);
  const lines = [
    ...[...state, ...stage.parameters].map((_, i) => `const b${i} = b[${i}];`),
    ...jsSlotReads(lowerer.slotsRead, plan, offsets),
    ...body.temps,
  ];
  nodes.forEach((node, i) => {
    const pair = body.pairs[i];
    if (pair) lines.push(`out[${i}] = ${realSample(pair, REALNESS_TOLERANCE.js)};`);
    else if (node.ann.type === 'complex') {
      lines.push(`const $w${i} = ${body.values[i]};`);
      lines.push(`out[${i}] = ${jsRealSample(`$w${i}`)};`);
    } else lines.push(`out[${i}] = ${body.values[i]};`);
  });
  return jsArrow('b, u, out', lines);
}

/**
 * A set's member at the stage's parameters (`SweepFollow`, ticket 2564):
 * `(b, u, out) => void`, the real and imaginary part of each of `by`.
 */
function followKernel(
  stage: Extract<Stage, { kind: 'cpu-sample-sweep' }>,
  by: readonly NodeId[],
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets']
): string {
  const names = new Map(stage.parameters.map((p, i) => [p.symbol, `b${i}`]));
  const lowerer = new Lowerer(program, plan, ctx, JS_TARGET, {
    axis: s => names.get(s),
    point: undefined,
  });
  const body = lowerer.lowerRoots(by.map(id => program.node(id)));
  const lines = [
    ...stage.parameters.map((_, i) => `const b${i} = b[${i}];`),
    ...jsSlotReads(lowerer.slotsRead, plan, offsets),
    ...body.temps,
  ];
  by.forEach((_, i) => {
    const pair = body.pairs[i];
    if (pair) {
      lines.push(`out[${2 * i}] = ${pair.re.code};`, `out[${2 * i + 1}] = ${pair.im.code};`);
      return;
    }
    lines.push(
      `const $w${i} = ${body.values[i]};`,
      `out[${2 * i}] = typeof $w${i} === 'number' ? $w${i} : $w${i}.re;`,
      `out[${2 * i + 1}] = typeof $w${i} === 'number' ? 0 : $w${i}.im;`
    );
  });
  return jsArrow('b, u, out', lines);
}

/**
 * A display attribute of a sweep (tickets 0540, 0581): a real function
 * of the set's parameters, `(b, u) => number`, undefined (`NaN`) where it
 * is not real (`realReturn`, D38).
 */
function sweepAttributeKernel(
  stage: Extract<Stage, { kind: 'cpu-sample-sweep' }>,
  root: NodeId,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets']
): string {
  const names = new Map(stage.parameters.map((p, i) => [p.symbol, `b${i}`]));
  const lowerer = new Lowerer(program, plan, ctx, JS_TARGET, {
    axis: s => names.get(s),
    point: undefined,
  });
  const expr = program.node(root);
  const body = lowerer.lowerRoots([expr]);
  const lines = [
    ...stage.parameters.map((_, i) => `const b${i} = b[${i}];`),
    ...jsSlotReads(lowerer.slotsRead, plan, offsets),
    ...body.temps,
    ...realReturn(expr, body.values[0], body.pairs[0]),
  ];
  return jsArrow('b, u', lines);
}

// ---------------------------------------------------------------------------
// Stage wrappers

const JS_TARGET = 'js-eval' as const;

function sampleKernel(
  id: StageId,
  axis: SymbolId,
  exprId: NodeId,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets'],
  lift?: ReadonlyMap<Hash, Node<Capable>>
): StageCode {
  const expr = program.node(exprId);
  const lowerer = new Lowerer(program, plan, ctx, JS_TARGET, {
    axis: s => (s === axis ? 't' : undefined),
    point: undefined,
    ...(lift ? { lift } : {}),
  });
  const body = lowerer.lowerRoots([expr]);
  const lines = [...jsSlotReads(lowerer.slotsRead, plan, offsets), ...body.temps];
  lines.push(...realReturn(expr, body.values[0], body.pairs[0]));
  return { kind: 'js', stage: id, source: jsArrow('t, u', lines) };
}

/**
 * An explicit curve's display attribute (tickets 0065, 0562):
 * `(t, $v, u) => number`, its value at the sample `t` whose drawn value
 * (after the realness test) is `$v`.
 */
function curveAttributeKernel(
  stage: Extract<Stage, { kind: 'cpu-sample-curve' }>,
  exprId: NodeId,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets']
): string {
  const expr = program.node(exprId);
  const drawn = drawnValueId(stage.cellId);
  const lowerer = new Lowerer(program, plan, ctx, JS_TARGET, {
    axis: s =>
      s === stage.independent ? 't' : s === stage.dependent || s === drawn ? '$v' : undefined,
    point: undefined,
  });
  const body = lowerer.lowerRoots([expr]);
  const lines = [...jsSlotReads(lowerer.slotsRead, plan, offsets), ...body.temps];
  lines.push(...realReturn(expr, body.values[0], body.pairs[0]));
  return jsArrow('t, $v, u', lines);
}

/** The name a field's display function reads its value by (D40 C5, ticket 1313). */
const DRAWN_VALUE = 'versiera_value';
/** The parameter a field display function's `_at` form takes the value by (ticket 2010). */
const VALUE_PARAMETER = 'versiera_value_in';
/** The value `versiera_field` computed, when its `omit` reads it (ticket 2010). */
const FIELD_VALUE = 'versiera_v';

/** Reports a condition that could not be compiled (D36 §6). */
type OmitFailed = (error: unknown) => void;

/**
 * An error thrown while emitting, as a diagnostic's fields: a function
 * with no form for the target is a limit (D55 §2), a wrong call is the
 * writer's, and anything else is a bug here.
 */
function codegenProblem(e: unknown): { message: string } & ProblemCode {
  if (isOverflow(e)) {
    return limitProblem('deep-nesting');
  }
  if (isMissingEmitError(e)) {
    if (e.reason === 'no-target-impl') {
      return { message: e.userMessage, code: 'not-supported', limit: 'function-target' };
    }
    if (e.reason !== 'not-registered') {
      return {
        message: e.userMessage,
        code: e.reason === 'wrong-arity' ? 'wrong-argument-count' : 'wrong-argument',
      };
    }
  }
  const message = e instanceof Error ? e.message : String(e);
  return {
    message: `this is a bug in Versiera, not in the plot: ${message}`,
    code: 'internal-error',
  };
}

/**
 * A condition (`display.omit`, D36; ticket 0487), lowered apart from the
 * value it guards: `block` sets `$omit`, inside its own `{ }` so its
 * temps never meet the value's. `axis` binds the drawn point. `slots`
 * are what it reads, for the kernel's slot reads.
 */
interface OmitBlock {
  slots: ReadonlySet<SlotId>;
  block: string[];
}

/**
 * JS: where a lifted root has no value (D45 B8, ticket 1067), from its
 * conditions' code: `c ? t : f` over the members' absence, written
 * shorter where a side is a literal.
 */
function absenceCode(p: Presence, code: ReadonlyMap<Node<Capable>, string>): string {
  if (p.kind === 'value') return 'false';
  if (p.kind === 'missing') return 'true';
  const c = `(${code.get(p.condition)!})`;
  const t = absenceCode(p.whenTrue, code);
  const f = absenceCode(p.whenFalse, code);
  if (t === 'true' && f === 'false') return c;
  if (t === 'false' && f === 'true') return `!${c}`;
  if (f === 'false') return `${c} && (${t})`;
  if (t === 'true') return `${c} || (${f})`;
  if (f === 'true') return `!${c} || (${t})`;
  if (t === 'false') return `!${c} && (${f})`;
  return `${c} ? (${t}) : (${f})`;
}

/** A stage's lifted roots (ticket 1067), and the picks they lift, by hash. */
function liftsOf(
  lifted: readonly NodeId[] | undefined,
  program: DrawnProgram
): { lifts: Lift[]; picks?: ReadonlyMap<Hash, Node<Capable>> } {
  const lifts = (lifted ?? []).flatMap(id => liftOf(program.node(id), program) ?? []);
  if (lifts.length === 0) return { lifts };
  return { lifts, picks: new Map(lifts.flatMap(l => [...l.picks])) };
}

/**
 * `omit`'s block, or undefined when it cannot be compiled: then
 * `failed` says why and the drawing is computed whole (D36 §6).
 */
function omitBlock(
  program: DrawnProgram,
  plan: Plan,
  ctx: CompileContext,
  omit: NodeId | undefined,
  axis: (s: SymbolId) => string | undefined,
  failed: OmitFailed,
  lifts: readonly Lift[] = []
): OmitBlock | undefined {
  if (omit === undefined && lifts.length === 0) return undefined;
  try {
    const lowerer = new Lowerer(program, plan, ctx, JS_TARGET, { axis, point: undefined });
    // D45 B8 (ticket 1067): a lifted root's conditions, beside the cell's own.
    const conditions = lifts.flatMap(l => presenceConditions(l.presence));
    const unique = conditions.filter((c, i) => conditions.indexOf(c) === i);
    const roots = [...(omit !== undefined ? [program.node(omit)] : []), ...unique];
    const out = lowerer.lowerRoots(roots);
    const offset = omit !== undefined ? 1 : 0;
    const code = new Map(unique.map((c, i) => [c, out.values[offset + i]]));
    const terms = [
      ...(omit !== undefined ? [out.values[0]] : []),
      ...lifts.map(l => absenceCode(l.presence, code)),
    ];
    return {
      slots: lowerer.slotsRead,
      block: [
        'let $omit;',
        '{',
        ...out.temps.map(t => `  ${t}`),
        `  $omit = ${terms.length === 1 ? terms[0] : terms.map(t => `(${t})`).join(' || ')};`,
        '}',
      ],
    };
  } catch (e) {
    failed(e);
    return undefined;
  }
}

/**
 * An explicit curve's condition (ticket 0770): `(t, $v, u) => 1 | 0`, 1
 * where the sample `t` with the drawn value `$v` (after the realness
 * test, D36 §5) is left out.
 */
function curveOmitKernel(block: OmitBlock, plan: Plan, offsets: SlotLayout['offsets']): string {
  const lines = [
    ...jsSlotReads(block.slots, plan, offsets),
    ...block.block,
    'return $omit ? 1 : 0;',
  ];
  return jsArrow('t, $v, u', lines);
}

/**
 * A point stage's condition (ticket 0487): `(px, py, u)`, 1 where the
 * point at (px, py), in the cell's screen symbols, is left out.
 */
function pointsOmitKernel(
  stage: Extract<Stage, { kind: 'cpu-points' }>,
  omit: NodeId,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets'],
  failed: OmitFailed
): StageCode | undefined {
  const screen = program.drawings.get(stage.cellId)?.screen ?? [];
  const block = omitBlock(
    program,
    plan,
    ctx,
    omit,
    s => (s === screen[0] ? 'px' : s === screen[1] ? 'py' : undefined),
    failed
  );
  if (!block) return undefined;
  return { kind: 'js', stage: stage.id, source: planeOmitKernel(block, plan, offsets) };
}

/** A condition as `(px, py, u) => 1 | 0`, 1 where the point is left out. */
function planeOmitKernel(block: OmitBlock, plan: Plan, offsets: SlotLayout['offsets']): string {
  const lines = [
    ...jsSlotReads(block.slots, plan, offsets),
    ...block.block,
    'return $omit ? 1 : 0;',
  ];
  return jsArrow('px, py, u', lines);
}

/**
 * A real drawing's sample (D30 §4, ticket 0213), the last lines of a JS
 * kernel: a boolean (`y = x > 0`) is 0 or 1; a complex-typed (`partial`)
 * value is its real part where it is real by the per-sample test, and
 * `NaN`, the not-drawn marker, elsewhere. A real value is returned as it
 * is, so a real path's code does not change. A complex value computed as
 * two numbers (`pair`, ticket 0980) is tested on them.
 */
function realReturn(expr: Node<Capable>, value: string, pair?: Pair): string[] {
  if (pair) return [`return ${realSample(pair, REALNESS_TOLERANCE.js)};`];
  if (expr.ann.type === 'complex') return [`const $w = ${value};`, `return ${jsRealSample('$w')};`];
  if (expr.ann.type === 'boolean') return [`return Number(${value});`];
  return [`return ${value};`];
}

/**
 * An implicit curve's kernel (ticket 0073): `left − right` at a point of
 * the plane, as a real drawing's sample (`realReturn`). With `root` one
 * of the stage's display attributes (ticket 0400), that value instead.
 *
 * The difference is 0 on the curve, so a rounding error in its imaginary
 * part is not small beside it, and the curve had gaps (ticket 2592). It is
 * real where the imaginary part is small beside the largest of its terms.
 */
function contourKernel(
  stage: Extract<Stage, { kind: 'cpu-contour' }>,
  root: NodeId,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets'],
  lift?: ReadonlyMap<Hash, Node<Capable>>
): Extract<StageCode, { kind: 'js' }> {
  const expr = program.node(root);
  const [ax, ay] = stage.axes;
  const lowerer = new Lowerer(program, plan, ctx, JS_TARGET, {
    axis: s => (s === ax ? 'px' : s === ay ? 'py' : undefined),
    point: undefined,
    ...(lift ? { lift } : {}),
  });
  const terms =
    root === stage.expr && expr.ann.type === 'complex' && expr.op === 'sum' ? children(expr) : [];
  const body = lowerer.lowerRoots([expr, ...terms]);
  const lines = [...jsSlotReads(lowerer.slotsRead, plan, offsets), ...body.temps];
  if (stage.edge && root === stage.expr && expr.ann.type === 'boolean') {
    // A region's side that is a condition (ticket 2787): negative where it holds.
    lines.push(`return ${body.values[0]} ? -1 : 1;`);
  } else if (terms.length === 0) {
    lines.push(...realReturn(expr, body.values[0], body.pairs[0]));
  } else {
    const sizes = terms.map((n, i) => {
      const pair = body.pairs[i + 1];
      if (pair) return `Math.abs(${pair.re.code})`;
      const value = body.values[i + 1];
      return n.ann.type === 'complex' ? `Math.abs($re(${value}))` : `Math.abs(${value})`;
    });
    const whole = body.pairs[0];
    if (sizes.some(s => s.includes('$re('))) {
      lines.push("const $re = v => (typeof v === 'number' ? v : v.re);");
    }
    if (whole) {
      lines.push(`const $r = ${whole.re.code};`, `const $i = ${whole.im.code};`);
    } else {
      lines.push(
        `const $w = ${body.values[0]};`,
        "const $r = typeof $w === 'number' ? $w : $w.re;",
        "const $i = typeof $w === 'number' ? 0 : $w.im;"
      );
    }
    lines.push(
      `return Number.isFinite($r) && ($i === 0 || Math.abs($i) <= ${REALNESS_TOLERANCE.js} * Math.max(${sizes.join(', ')})) ? $r : NaN;`
    );
  }
  return { kind: 'js', stage: stage.id, source: jsArrow('px, py, u', lines) };
}

function uniformsKernel(
  stage: Extract<Stage, { kind: 'cpu-uniforms' }>,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets']
): StageCode {
  const source = uniformsSource(stage.computes, plan, program, ctx, offsets);
  // The slots a frame changes (ticket 2168): those that read `time`. A
  // frame runs only these, so a list of sliders' values is computed once
  // per slider change even beside an animation.
  const animated = stage.computes.filter(c => readsTime(c.slot, plan));
  const frame =
    animated.length > 0 && animated.length < stage.computes.length
      ? uniformsSource(animated, plan, program, ctx, offsets)
      : undefined;
  // Ticket 2512: a drag's trial position needs only the slots its point
  // reads; this kernel computes the slots `need` marks, each on its own.
  // Each slot lowered alone writes again what the slots share, so it has
  // only the slots a point's coordinates are, and those they read (ticket
  // 2734): it was half the code of the docs' plots, most of it for slots
  // no drag asks for.
  //
  // What a slot reads is found when a point asks (ticket 2735), and listed
  // for the slots the kernel has a block for: n sums of one list of n
  // slots each read all n, and listing that for a stage no point reads
  // was n² numbers.
  const depsOf = uniformDepsOf(stage.computes, plan, program);
  const asked =
    stage.computes.length > 1 ? draggedSlots(stage.computes, depsOf, plan) : new Set<number>();
  const select =
    asked.size > 0
      ? {
          source: uniformsSource(stage.computes, plan, program, ctx, offsets, asked),
          deps: stage.computes.map((_, j) => (asked.has(j) ? depsOf(j) : [])),
          ...(asked.size < stage.computes.length
            ? { slots: [...asked].sort((a, b) => a - b) }
            : {}),
        }
      : undefined;
  return {
    kind: 'js',
    stage: stage.id,
    source,
    ...(frame ? { frame } : {}),
    ...(select ? { select } : {}),
  };
}

/**
 * The slots of `computes`, by index, that a drag's trial position can ask
 * for: the coordinates of a point that a drag can solve for (the viewer's
 * handles are the points of the plan's `cpu-points` stages, and a solve
 * needs a coordinate computed from a slider), and the slots those read
 * (`depsOf`).
 *
 * A point that reads more than half of a stage of some size is left out:
 * its trial runs the whole kernel, which computes what the slots share
 * once, where a block a slot computes it again in each (the tip of a
 * chain of epicycles reads every coefficient: its blocks were six times
 * the whole kernel).
 *
 * So is a point that reads more than `MOST_SLOTS_READ` slots, however
 * large the stage (ticket 2742): what a point reads is found by following
 * it, and n points along one chain of n slots followed n² slots in all.
 */
const MOST_OF_A_STAGE_MIN = 32;
const MOST_SLOTS_READ = 512;
function draggedSlots(
  computes: Extract<Stage, { kind: 'cpu-uniforms' }>['computes'],
  depsOf: (j: number) => readonly number[],
  plan: Plan
): Set<number> {
  const out = new Set<number>();
  const index = new Map(computes.map((c, j) => [c.slot, j]));
  const { byId } = slotIndex(plan);
  const solved = (v: ValuePlan): boolean => {
    const source = v.kind === 'slot' ? byId.get(v.slot)?.source : undefined;
    return source?.kind === 'derived' && source.reads.length > 0;
  };
  for (const stage of plan.stages) {
    if (stage.kind !== 'cpu-points') continue;
    for (const p of stage.points) {
      const coordinates = 'x' in p ? [p.x, p.y] : [p.complex];
      if (!coordinates.some(solved)) continue;
      const read = new Set<number>();
      const most = () =>
        read.size > MOST_SLOTS_READ ||
        (read.size > MOST_OF_A_STAGE_MIN && read.size * 2 > computes.length);
      const add = (j: number): void => {
        if (read.has(j) || most()) return;
        read.add(j);
        for (const k of depsOf(j)) add(k);
      };
      for (const v of coordinates) {
        const j = v.kind === 'slot' ? index.get(v.slot) : undefined;
        if (j !== undefined) add(j);
      }
      if (most()) continue;
      for (const j of read) out.add(j);
    }
  }
  return out;
}

function uniformsSource(
  computes: Extract<Stage, { kind: 'cpu-uniforms' }>['computes'],
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  offsets: SlotLayout['offsets'],
  /** For the kernel of ticket 2512: the slots it computes, by index. */
  select?: ReadonlySet<number>
): string {
  // A slot that indexes a block of slots this kernel computes (ticket
  // 2168) is computed after it: each level is written before the next
  // one reads it.
  const levels = uniformLevels(computes, plan, program);
  const out: string[] = [];
  // Ticket 2512: with `select`, each slot is lowered alone, in a block
  // that runs when `need` marks it (its index in `computes`).
  const index = new Map(computes.map((c, j) => [c.slot, j]));
  const groups = select
    ? levels.flatMap(level => level.filter(c => select.has(index.get(c.slot)!)).map(c => [c]))
    : levels;
  for (const level of groups) {
    const roots = level.map(c => program.node(c.expr));
    const lowerer = new Lowerer(program, plan, ctx, JS_TARGET, {
      axis: () => undefined,
      point: undefined,
    });
    const body = lowerer.lowerRoots(roots, { rootsAreSlots: true });
    const lines = [...jsSlotReads(lowerer.slotsRead, plan, offsets), ...body.temps];
    level.forEach((c, i) => {
      const k = offsets[c.slot];
      const value = body.values[i];
      const pair = body.pairs[i];
      if (pair && slotType(plan, c.slot) === 'complex') {
        lines.push(`u[${k}] = ${pair.re.code};`, `u[${k + 1}] = ${pair.im.code};`);
      } else if (slotType(plan, c.slot) === 'complex') {
        lines.push(
          `{ const v = ${value}; ` +
            `u[${k}] = typeof v === 'number' ? v : v.re; ` +
            `u[${k + 1}] = typeof v === 'number' ? 0 : v.im; }`
        );
      } else {
        lines.push(`u[${k}] = ${value};`);
      }
    });
    if (select)
      out.push(`if ($need[${index.get(level[0].slot)}]) {`, ...lines.map(l => `  ${l}`), '}');
    else if (levels.length === 1) out.push(...lines);
    else out.push('{', ...lines.map(l => `  ${l}`), '}');
  }
  return jsArrow(select ? 'u, $need' : 'u', out);
}

/**
 * The derived slots in the order they can be computed: a slot whose
 * expression reads another slot of `computes` (a pick of a block's
 * members, ticket 2168) comes in a later level than it.
 */
function uniformLevels<C extends { slot: SlotId; expr: NodeId }>(
  computes: readonly C[],
  plan: Plan,
  program: DrawnProgram
): C[][] {
  const bySlot = new Map(computes.map(c => [c.slot, c]));
  const level = new Map<SlotId, number>();
  /** The level a subtree needs: one past the slots of `computes` it reads. */
  const under = new Map<NodeId, number>();
  const visiting = new Set<SlotId>();
  const needs = (n: Node<Capable>, root: boolean): number => {
    const known = root ? undefined : under.get(n.id);
    if (known !== undefined) return known;
    let l = 0;
    const slot = root ? undefined : plan.hoisted[n.id];
    const dep = slot !== undefined ? bySlot.get(slot) : undefined;
    if (dep) l = levelOf(dep) + 1;
    else if (slot === undefined) {
      if (n.op === 'ref') {
        const s = program.symbols.get(n.symbol);
        const body =
          s.kind === 'definition' && !s.slider ? program.definitions.get(n.symbol) : undefined;
        const left = (d: SymbolId) => {
          const b = program.definitions.get(d);
          return b && under.has(b.id) ? undefined : b;
        };
        if (body && !under.has(body.id)) for (const b of longChain(n, left)) needs(b, false);
        if (body) l = needs(body, false);
      } else {
        for (const k of children(n)) l = Math.max(l, needs(k, false));
      }
    }
    if (!root) under.set(n.id, l);
    return l;
  };
  const levelOf = (c: C): number => {
    const known = level.get(c.slot);
    if (known !== undefined) return known;
    if (visiting.has(c.slot)) return 0;
    visiting.add(c.slot);
    const l = needs(program.node(c.expr), true);
    visiting.delete(c.slot);
    level.set(c.slot, l);
    return l;
  };
  const out: C[][] = [];
  for (const c of computes) (out[levelOf(c)] ??= []).push(c);
  return out.filter(l => l !== undefined);
}

/**
 * A field's fitted numbers by their place in the drawing (ticket 2455):
 * fit `index`'s end `end` is the struct field `f_<index>_<end>`. Their slot
 * ids are unique over the program (`u_fit_0_m`, then `u_fit_0_m_1` for
 * the next cell's), which would make two cells with the same field and
 * color write different WGSL; by place, they write the same module and
 * each binds its own numbers. A stage reads its own cell's fits only, so
 * places do not meet; were two to, the second keeps its slot id.
 */
function fieldSlotNames(uniforms: readonly SlotId[], plan: Plan): Map<SlotId, string> {
  const names = new Map<SlotId, string>();
  const taken = new Set<string>();
  for (const id of uniforms) {
    const source = slotIndex(plan).byId.get(id)?.source;
    if (source?.kind !== 'fit') continue;
    const name = `f_${source.index}_${source.end}`;
    if (taken.has(name)) continue;
    taken.add(name);
    names.set(id, name);
  }
  return names;
}

function fieldModule(
  stage: Extract<Stage, { kind: 'gpu-field' }>,
  plan: Plan,
  program: DrawnProgram,
  ctx: CompileContext,
  omitFailed: OmitFailed,
  /** A fill's module instead (`FillCode`): no value, and its drawing's numbers for inputs. */
  fill?: PixelFillPlan
): StageCode {
  const expr = program.node(stage.expr);
  // The cell's screen symbols (D33 §2): `p.x` is horizontal, `p.y` vertical.
  const [ax, ay] = stageScreen(stage, plan);
  // `p` is the complex variable only where the screen is the view's: in a
  // swapped cell z is still x + i*y, with x vertical, so it is inlined.
  const point = stage.screen === undefined ? complexPoint(program) : undefined;
  const axisName = (s: SymbolId) => (s === ax ? 'p.x' : s === ay ? 'p.y' : undefined);

  // Lookup tables (ticket 0059): each baked subtree, by hash, is a call
  // to its sampling helper at the bake's axis.
  const baked = new Map<Hash, string>();
  const textures: { binding: string; group: number; index: number }[] = [];
  const bakeFns: string[] = [];
  stage.textures.forEach((t, k) => {
    const bake = plan.stages.find(s => s.id === t.from);
    if (bake?.kind !== 'cpu-bake-1d') throw new Error(`no lookup stage ${t.from}`);
    const at = axisName(t.axis);
    if (at === undefined) throw new Error(`a lookup table over ${t.axis} is not an axis here`);
    const fn = `versiera_bake_${t.binding}`;
    baked.set(program.node(bake.expr).hash, `${fn}(${at})`);
    const index = USER_UNIFORM_BINDING + 1 + k;
    textures.push({ binding: t.binding, group: USER_UNIFORM_GROUP, index });
    bakeFns.push(bakeSampler(t.binding, fn, USER_UNIFORM_GROUP, index));
  });

  // `value` (D40 C5, ticket 1313): a display expression that reads it
  // calls the field's value function, which holds the cell's expression
  // once; `versiera_field` is then that function with `omit` applied.
  const drawnSymbol = drawnValueId(stage.cellId);
  const readsValue = [
    ...(stage.attributes ?? []).map(a => a.expr),
    ...(stage.omit !== undefined ? [stage.omit] : []),
  ].some(id => readsSymbol(program.node(id), drawnSymbol));
  const drawn = readsValue
    ? {
        symbol: drawnSymbol,
        read: `${FIELD_ENTRY}_value(p)`,
        vector: stage.valueType === 'complex',
      }
    : undefined;
  const slotNames = fieldSlotNames(stage.uniforms, plan);
  const inputs = fill
    ? new Map(fill.inputs.map((i, k) => [program.node(i.expr).hash, `${FILL_INPUTS}[${k}]`]))
    : undefined;
  const env = {
    axis: axisName,
    point,
    baked,
    slotNames,
    ...(drawn ? { drawn } : {}),
    ...(inputs ? { inputs } : {}),
  };
  const returnType =
    stage.valueType === 'complex' ? 'vec2<f32>' : stage.valueType === 'boolean' ? 'bool' : 'f32';
  const lowerer = new Lowerer(program, plan, ctx, 'wgsl', env);
  const isRegion = stage.valueType === 'boolean';
  const body = fill || isRegion ? { values: ['0.0'], temps: [] } : lowerer.lowerRoots([expr]);
  /**
   * A second function of `p` in the module (tickets 0400, 0488): `root`
   * lowered apart (a lowerer's temps belong to one function), sharing the
   * module's helpers, uniforms and lookup tables, so a slider it reads is
   * the same uniform the entry reads. `finish` turns its value and its own
   * guards into what the function returns.
   *
   * One that reads `value` (ticket 2010) is written in a second form,
   * `<name>_at(p, versiera_value_in)`, which reads the value from its
   * parameter, and the plain form calls it with `versiera_field_value(p)`.
   * A caller that holds the pixel's value calls `_at`, so the cell's
   * expression runs once per pixel (D40 C5: "not a second evaluation").
   */
  const second = (
    name: string,
    fnReturn: string,
    root: Node<Capable>,
    finish: (value: string, guards: readonly string[], temps: string[]) => string
  ) => {
    const at = drawn !== undefined && readsSymbol(root, drawnSymbol);
    const ownEnv = at && drawn ? { ...env, drawn: { ...drawn, read: VALUE_PARAMETER } } : env;
    const own = new Lowerer(program, plan, ctx, 'wgsl', ownEnv);
    const out = own.lowerRoots([root]);
    const temps = [...out.temps];
    const value = finish(out.values[0], own.guards, temps);
    for (const [k, v] of own.helpers) if (!lowerer.helpers.has(k)) lowerer.helpers.set(k, v);
    for (const slot of own.slotsRead) lowerer.slotsRead.add(slot);
    const fn = fieldFunctionName(name);
    const entry = `fn ${fn}(p: vec2<f32>) -> ${fnReturn}`;
    const body = `{\n${temps.map(t => `  ${t}\n`).join('')}  return ${value};\n}\n`;
    if (!at) return { entry, text: `${entry} ${body}` };
    const valueEntry = `fn ${fn}_at(p: vec2<f32>, ${VALUE_PARAMETER}: ${returnType}) -> ${fnReturn}`;
    const text =
      `${valueEntry} ${body}\n` + `${entry} {\n  return ${fn}_at(p, ${FIELD_ENTRY}_value(p));\n}\n`;
    return { entry, valueEntry, text };
  };
  // Display attributes (ticket 0400), each a real function of `p`.
  const attributeFns = (stage.attributes ?? []).map(a => {
    const root = program.node(a.expr);
    const fn = second(a.property, 'f32', root, (value, guards, temps) => {
      // A complex-typed (`partial`) attribute computed over ℂ (D38 §2, §5):
      // the realness test at its root, as the value's below, so where it
      // is not real it is the not-drawn marker, which the adapter reads as
      // undefined.
      if (root.ann.type === 'complex') {
        temps.push(`let versiera_w = ${value};`);
        value = wgslRealSample('versiera_w');
      }
      // Its own guards (ticket 0211), as the entry's below: off a real
      // domain (`asin(x)`, |x| > 1, or an ℝ⊥ `sqrt(x)` for x < 0, D38 §4)
      // the attribute is the not-drawn marker, never WGSL's indeterminate
      // value.
      return guards.length > 0
        ? `select(${NOT_DRAWN_WGSL}, ${value}, ${conjunction(guards)})`
        : value;
    });
    return { property: a.property, ...fn };
  });
  // `display.omit` (D36 §3, ticket 0488): a condition of `p`, true where
  // the pixel is left out. A comparison keeps its operands' realness
  // flags to itself (`flag && (a < b)`, D36 §5), so one that is not real
  // there is false; any flag left over guards the whole condition the
  // same way. One that cannot be compiled is reported, and the field is
  // drawn whole (D36 §6).
  let omitFn: { entry: string; valueEntry?: string; text: string } | undefined;
  if (stage.omit !== undefined) {
    try {
      omitFn = second('omit', 'bool', program.node(stage.omit), (value, guards) =>
        guards.length > 0 ? `(${conjunction(guards)}) && (${value})` : value
      );
    } catch (e) {
      omitFailed(e);
    }
  }

  // A region's condition (ticket 1005): each side a function of its own,
  // since one that is undefined makes its comparison false, not the rest.
  let region: { sides: number; jumps: boolean; text: string } | undefined;
  if (isRegion) {
    const tree = regionTree(expr, program.symbols, s => program.definitions.get(s));
    const S = `array<f32, ${tree.sides.length}>`;
    const side = (k: number) => fieldFunctionName(`side_${k}`);
    const fns = tree.sides.map(({ node, compares }, k) => {
      const own = new Lowerer(program, plan, ctx, 'wgsl', env);
      const compared = compares && node.op === 'compare' ? [node.left, node.right] : undefined;
      const out = own.lowerRoots(compared ?? [node]);
      const lines = [...out.temps];
      let value: string;
      if (compared) {
        const guards = [...own.guards];
        out.values.forEach((v, j) => {
          const name = `versiera_${'ab'[j]}`;
          if (compared[j].ann.type === 'complex') {
            lines.push(`let ${name}_w = ${v};`, `let ${name} = ${wgslRealSample(`${name}_w`)};`);
            guards.push(`${name} != ${NOT_DRAWN_WGSL}`);
          } else lines.push(`let ${name}: f32 = ${v};`);
        });
        value = 'versiera_a - versiera_b';
        if (guards.length > 0) {
          value = `select(${NOT_DRAWN_WGSL}, ${value}, ${conjunction(guards)})`;
        }
      } else value = `select(1.0, -1.0, ${conjunction([...own.guards, out.values[0]])})`;
      for (const [key, v] of own.helpers) {
        if (!lowerer.helpers.has(key)) lowerer.helpers.set(key, v);
      }
      for (const slot of own.slotsRead) lowerer.slotsRead.add(slot);
      return `fn ${side(k)}(p: vec2<f32>) -> f32 {\n${lines.map(t => `  ${t}\n`).join('')}  return ${value};\n}\n`;
    });
    const truths = tree.sides.map(({ node, compares }, k) => {
      const cmp = compares && node.op === 'compare' ? node.cmp : '<';
      return `select(1.0, -1.0, abs(h[${k}]) < 3.4e38 && h[${k}] ${cmp} 0.0)`;
    });
    const text =
      fns.join('\n') +
      `fn ${FIELD_ENTRY}_sides(p: vec2<f32>) -> ${S} {\n  return ${S}(${fns.map((_f, k) => `${side(k)}(p)`).join(', ')});\n}\n` +
      `fn ${FIELD_ENTRY}_truths(h: ${S}) -> ${S} {\n  return ${S}(${truths.join(', ')});\n}\n` +
      `fn ${FIELD_ENTRY}_combine(s: ${S}) -> f32 {\n${tree.temps.map(t => `  ${t}\n`).join('')}  return ${tree.combine};\n}\n` +
      `fn ${FIELD_ENTRY}_left_out(p: vec2<f32>) -> bool {\n  return ${omitFn ? `${FIELD_ENTRY}_omit(p)` : 'false'};\n}\n`;
    region = { sides: tree.sides.length, jumps: tree.jumps, text };
  }

  // The value with its gradient (ticket 1002), lowered as one function so
  // that what the three share is computed once.
  let gradientFn: { entry: string; text: string } | undefined;
  if (stage.gradient && 'exprs' in stage.gradient) {
    const own = new Lowerer(program, plan, ctx, 'wgsl', env);
    const roots = [expr, ...stage.gradient.exprs.map(id => program.node(id))];
    const out = own.lowerRoots(roots);
    const lines = [...out.temps];
    const [f, ...partials] = out.values.map((value, k) => {
      if (roots[k].ann.type !== 'complex') return value;
      // A real function's derivative along a real axis is real, so its
      // imaginary part is rounding; the value is tested, as the entry's is.
      if (k > 0) return `(${value}).x`;
      lines.push(`let versiera_w = ${value};`);
      return wgslRealSample('versiera_w');
    });
    lines.push(`let versiera_g = vec3<f32>(${f}, ${partials.join(', ')});`);
    const drawn = conjunction([...own.guards, `versiera_g.x != ${NOT_DRAWN_WGSL}`]);
    const entry = `fn ${fieldFunctionName('grad')}(p: vec2<f32>) -> vec3<f32>`;
    const text =
      `${entry} {\n${lines.map(t => `  ${t}\n`).join('')}` +
      `  return select(vec3<f32>(${NOT_DRAWN_WGSL}, 0.0, 0.0), versiera_g, ${drawn});\n}\n`;
    gradientFn = { entry, text };
    for (const [k, v] of own.helpers) if (!lowerer.helpers.has(k)) lowerer.helpers.set(k, v);
    for (const slot of own.slotsRead) lowerer.slotsRead.add(slot);
  }

  // Per-pixel colors (ticket 1974): one function per color property,
  // its constants fields of the struct.
  const colorFns = fieldColors(
    stage,
    plan,
    program,
    attributeFns,
    returnType,
    lowerer.slotsRead,
    slotNames,
    fill?.properties
  );

  const types = new Map(plan.slots.map(s => [s.id, s.type] as const));
  const layout = layoutUniforms(
    stage.uniforms,
    types,
    stage.textures,
    colorFns.flatMap(c => c.constants),
    slotNames
  );
  const declared = new Set(layout.fields.flatMap(f => (f.slot === undefined ? [] : [f.slot])));
  for (const slot of lowerer.slotsRead) {
    if (!declared.has(slot)) {
      throw new Error(`the field reads uniform slot ${slot}, which the plan does not list`);
    }
  }

  // A complex field drawn by choice may be real-typed (`x * y` as a domain
  // coloring, D33 §1): it is widened to ℂ with imaginary part 0.
  // A scalar field of a complex-typed (`partial`) value draws its real
  // part where it is real, and the not-drawn marker elsewhere (D30 §4,
  // ticket 0213): WGSL has no reliable NaN, so the marker is the largest
  // f32, which the field renderer leaves out as it does a non-finite value.
  let value = body.values[0];
  const temps = [...body.temps];
  if (fill) {
    // A fill has no value of its own.
  } else if (region) {
    value = `${FIELD_ENTRY}_combine(${FIELD_ENTRY}_truths(${FIELD_ENTRY}_sides(p))) < 0.0`;
  } else if (stage.valueType === 'complex' && expr.ann.type !== 'complex') {
    value = `vec2<f32>(${value}, 0.0)`;
  } else if (stage.valueType !== 'complex' && expr.ann.type === 'complex') {
    temps.push(`let versiera_w = ${value};`);
    value = wgslRealSample('versiera_w');
  }
  // ℝ⊥ nodes (D30 §2, §6; ticket 0211): WGSL has no reliable NaN, so each
  // real call that may leave its real domain ANDed its in-domain test into
  // one flag, and a sample with the flag false is not drawn. Strictness
  // makes one flag per sample enough. A complex field applies the flag
  // at its root too (D45 B2, ticket 1062): a missing last value of `if`
  // is the marker there, which the renderer leaves transparent.
  if (lowerer.guards.length > 0) {
    const marker =
      stage.valueType === 'complex' ? `vec2<f32>(${NOT_DRAWN_WGSL}, 0.0)` : NOT_DRAWN_WGSL;
    value = `select(${marker}, ${value}, ${conjunction(lowerer.guards)})`;
  }
  // The value before the condition, for `value` to read (ticket 1313).
  const valueFn = readsValue
    ? `fn ${FIELD_ENTRY}_value(p: vec2<f32>) -> ${returnType} {\n${temps
        .map(t => `  ${t}\n`)
        .join('')}  return ${value};\n}\n`
    : undefined;
  if (valueFn) {
    temps.length = 0;
    value = `${FIELD_ENTRY}_value(p)`;
  }
  // The condition reads the pixel, not the value, so it is applied last,
  // after the realness test: where it holds, the marker (D36 §3).
  if (omitFn && !region) {
    const marker =
      stage.valueType === 'complex' ? `vec2<f32>(${NOT_DRAWN_WGSL}, 0.0)` : NOT_DRAWN_WGSL;
    // An `omit` that reads `value` (ticket 2010) is handed the value this
    // function already computed, not a second evaluation of it.
    if (omitFn.valueEntry !== undefined) {
      temps.push(`let ${FIELD_VALUE} = ${value};`);
      value = `select(${FIELD_VALUE}, ${marker}, ${FIELD_ENTRY}_omit_at(p, ${FIELD_VALUE}))`;
    } else {
      value = `select(${value}, ${marker}, ${FIELD_ENTRY}_omit(p))`;
    }
  }
  const entry = `fn ${FIELD_ENTRY}(p: vec2<f32>) -> ${returnType}`;
  const helpers = [...lowerer.helpers.values()];
  // The table of the maps (ticket 2061): once, after the lookup tables.
  const colorMaps = colorFns.some(c => c.maps)
    ? { binding: COLOR_MAP_TABLE, index: USER_UNIFORM_BINDING + 1 + stage.textures.length }
    : undefined;
  const parts = [
    ...(helpers.length > 0 ? [helpers.join('\n\n') + '\n'] : []),
    ...(fill && fill.inputs.length > 0
      ? [`var<private> ${FILL_INPUTS}: array<f32, ${fill.inputs.length}>;\n`]
      : []),
    ...(colorFns.length > 0 ? [COLOR_OPERATIONS_WGSL] : []),
    ...(layout.fields.length > 0 ? [uniformDeclaration(layout)] : []),
    ...bakeFns,
    ...(colorMaps
      ? [colorMapTableWgsl(colorMaps.binding, USER_UNIFORM_GROUP, colorMaps.index)]
      : []),
    ...(valueFn ? [valueFn] : []),
    ...(region ? [region.text] : []),
    ...(fill ? [] : [`${entry} {\n${temps.map(t => `  ${t}\n`).join('')}  return ${value};\n}\n`]),
    ...(gradientFn ? [gradientFn.text] : []),
    ...attributeFns.map(a => a.text),
    ...(omitFn ? [omitFn.text] : []),
    ...colorFns.map(c => c.text),
  ];
  return {
    kind: 'wgsl',
    stage: stage.id,
    module: parts.join('\n'),
    entry,
    ...(gradientFn ? { gradient: gradientFn.entry } : {}),
    ...(attributeFns.length > 0
      ? {
          attributes: attributeFns.map(a => ({
            property: a.property,
            entry: a.entry,
            ...(a.valueEntry !== undefined ? { valueEntry: a.valueEntry } : {}),
          })),
        }
      : {}),
    ...(colorFns.length > 0
      ? {
          colors: colorFns.map(c => ({
            property: c.property,
            entry: c.entry,
            ...(c.valueEntry !== undefined ? { valueEntry: c.valueEntry } : {}),
            valueOnly: c.valueOnly,
          })),
        }
      : {}),
    ...(region ? { region: { sides: region.sides, jumps: region.jumps } } : {}),
    uniformLayout: layout,
    textures,
    ...(colorMaps ? { colorMaps } : {}),
  };
}

/** The name of the table of every color map in a field's module (ticket 2061). */
const COLOR_MAP_TABLE = 'versiera_color_maps';

/**
 * A field's per-pixel color functions (ticket 1974, D40 C6): one for
 * each color property of the stage's cell planned per sample on this
 * stage, `versiera_field_<property>(p)`, from `colorFunctionWgsl`.
 *
 * - A per-sample leaf calls its attribute function (`versiera_field_color_0`).
 * - A slot leaf reads `U.<slot id>` (the stage lists the slot, ticket
 *   1311), with the realness test on a complex-typed one.
 * - A constant leaf, and each channel of a `css` color, is a constant
 *   field of the struct, `U.c_<property>_<n>` with `n` its place in
 *   `colorConstants`: never text, so changing one builds no shader.
 * - A map (ticket 2061, D40 C6) reads the table of every map,
 *   `color_map_table(U.c_<property>_<n>, t)`: its row is one more
 *   constant field, so changing the map builds no shader either.
 *
 * Where a leaf reads `value` (ticket 2010) the function is written as
 * `versiera_field_<property>_at(p, versiera_value_in)`, which hands the
 * value to each such leaf's `_at` form, and the plain form calls it once
 * with `versiera_field_value(p)`.
 */
function fieldColors(
  stage: Extract<Stage, { kind: 'gpu-field' }>,
  plan: Plan,
  program: DrawnProgram,
  attributeFns: readonly { property: string; entry: string; valueEntry?: string }[],
  returnType: string,
  slotsRead: Set<SlotId>,
  slotNames: ReadonlyMap<SlotId, string>,
  /** A fill's properties (ticket 2547): its drawing's other colors are the CPU's. */
  only?: readonly string[]
): {
  property: string;
  entry: string;
  valueEntry?: string;
  valueOnly: boolean;
  text: string;
  constants: { name: string; value: number }[];
  /** Whether it calls a map, so reads the table (ticket 2061). */
  maps: boolean;
}[] {
  const out = [];
  const drawn = drawnValueId(stage.cellId);
  const nodeOf = (attribute: string) => {
    const a = stage.attributes?.find(x => x.property === attribute);
    return a ? program.node(a.expr) : undefined;
  };
  for (const [property, v] of Object.entries(plan.display?.[stage.cellId] ?? {})) {
    if (v.kind !== 'color' || v.rate !== 'sample' || v.stage !== stage.id) continue;
    if (only && !only.includes(property)) continue;
    const leaves = colorLeaves(v.tree);
    const positions = colorConstantPositions(v.tree, l =>
      l.kind === 'constant' ? l.value : undefined
    );
    const field = (n: number) => `U.c_${wgslPropertyName(property)}_${n}`;
    const attribute = (name: string) => attributeFns.find(a => a.property === name);
    const at = leaves.some(l => l.kind === 'sample' && attribute(l.attribute)?.valueEntry);
    const inputs: ColorWgslInputs = {
      leaf: k => {
        const l = leaves[k];
        if (l.kind === 'constant') return field(positions.leaf[k]!);
        if (l.kind === 'slot') {
          slotsRead.add(l.slot);
          const name = `U.${slotNames.get(l.slot) ?? l.slot}`;
          return slotType(plan, l.slot) === 'complex' ? wgslRealSample(name) : name;
        }
        const fn = fieldFunctionName(l.attribute);
        return at && attribute(l.attribute)?.valueEntry
          ? `${fn}_at(p, ${VALUE_PARAMETER})`
          : `${fn}(p)`;
      },
      map: (j, _name, t) => `color_map_table(${field(positions.map[j])}, ${t})`,
      css: j => {
        const n = positions.css[j];
        return `vec4<f32>(${[0, 1, 2, 3].map(i => field(n + i)).join(', ')})`;
      },
    };
    const fn = fieldFunctionName(property);
    const entry = `fn ${fn}(p: vec2<f32>) -> vec4<f32>`;
    const constants = positions.values.map((value, n) => ({
      name: `c_${wgslPropertyName(property)}_${n}`,
      value,
    }));
    const roots = [
      ...leaves.flatMap(l => (l.kind === 'sample' ? [nodeOf(l.attribute)] : [])),
      ...(v.fits ?? []).map(i => nodeOf(`fit_${i}`)),
    ];
    const valueOnly = roots.every(n => n === undefined || readsAxesOnlyThrough(n, drawn));
    const maps = positions.map.length > 0;
    if (!at) {
      const text = colorFunctionWgsl(fn, 'p: vec2<f32>', v.tree, inputs);
      out.push({ property, entry, valueOnly, text, constants, maps });
      continue;
    }
    const parameters = `p: vec2<f32>, ${VALUE_PARAMETER}: ${returnType}`;
    const valueEntry = `fn ${fn}_at(${parameters}) -> vec4<f32>`;
    const text =
      colorFunctionWgsl(`${fn}_at`, parameters, v.tree, inputs) +
      `\n${entry} {\n  return ${fn}_at(p, ${FIELD_ENTRY}_value(p));\n}\n`;
    out.push({ property, entry, valueEntry, valueOnly, text, constants, maps });
  }
  return out;
}

/**
 * Whether `node` varies over the drawing only through `value` (ticket
 * 1316): every per-sample reference in it is `value` (`drawn`). A
 * reference to anything else that varies (an axis, or a definition that
 * reads one) is not.
 */
function readsAxesOnlyThrough(node: Node<Capable>, drawn: SymbolId): boolean {
  if (node.op === 'ref' && node.symbol === drawn) return true;
  if (node.ann.rate.kind !== 'sample') return true;
  if (node.op === 'ref') return false;
  const kids = children(node);
  return kids.length > 0 && kids.every(c => readsAxesOnlyThrough(c, drawn));
}

/**
 * A lookup table's declaration and sampler (ticket 0059). The table is an
 * `r32float` `texture_1d` of `n ≥ 2` samples at even steps over the range
 * `U.<binding>_range` (both ends included). It is read with `textureLoad`
 * and interpolated linearly by hand: a 32-bit float texture is not
 * filterable without the optional `float32-filterable` feature, and a
 * 16-bit one would lose four digits. Outside the range it holds the end
 * value (the evaluator re-bakes before the view leaves it).
 */
function bakeSampler(binding: string, fn: string, group: number, index: number): string {
  return (
    `@group(${group}) @binding(${index}) var ${binding}: texture_1d<f32>;\n` +
    `fn ${fn}(v: f32) -> f32 {\n` +
    `  let r = U.${bakeRangeName(binding)};\n` +
    `  let n = i32(textureDimensions(${binding}));\n` +
    `  let s = clamp((v - r.x) / (r.y - r.x), 0.0, 1.0) * f32(n - 1);\n` +
    `  let i = clamp(i32(floor(s)), 0, n - 2);\n` +
    `  let a = textureLoad(${binding}, i, 0).x;\n` +
    `  let b = textureLoad(${binding}, i + 1, 0).x;\n` +
    `  return mix(a, b, s - f32(i));\n` +
    `}\n`
  );
}

function jsArrow(params: string, lines: readonly string[]): string {
  return `(${params}) => {\n${lines.map(l => `  ${l}\n`).join('')}}`;
}

/**
 * `const u_a = u[0];` for each slot a JS kernel reads; a complex slot as
 * its two parts, `const u_d0$re = u[1]; const u_d0$im = u[2];` (ticket
 * 0980). The lowerer boxes one where a call takes it boxed.
 */
function jsSlotReads(
  slots: ReadonlySet<SlotId>,
  plan: Plan,
  offsets: SlotLayout['offsets']
): string[] {
  return [...slots].sort().flatMap(slot => {
    const k = offsets[slot];
    return slotType(plan, slot) === 'complex'
      ? [`const ${slotPart(slot, 're')} = u[${k}];`, `const ${slotPart(slot, 'im')} = u[${k + 1}];`]
      : [`const ${slot} = u[${k}];`];
  });
}

/** A complex slot's part, as a JS kernel reads it (ticket 0980). */
function slotPart(slot: SlotId, part: 're' | 'im'): string {
  return `${slot}$${part}`;
}

function slotType(plan: Plan, slot: SlotId): UniformSlot['type'] {
  const s = slotIndex(plan).byId.get(slot);
  if (!s) throw new Error(`unknown uniform slot ${slot}`);
  return s.type;
}

/** Operations in a value of a per-pixel `if` from which WGSL branches (`Lowerer.dearArms`). */
const DEAR_ARM = 32;

/** The view's complex variable, when there is one: a definition synthesized by the view. */
function complexPoint(program: DrawnProgram): SymbolId | undefined {
  return program.symbols.all().find(s => s.kind === 'definition' && s.origin === 'view')?.id;
}

// ---------------------------------------------------------------------------
// Lowering: IR → parser AST, with per-stage CSE

export interface Env {
  /** The identifier an axis is read as in this kernel, if it may read it. */
  axis(symbol: SymbolId): string | undefined;
  /** The view's complex variable, read as the point `p` (WGSL only). */
  point: SymbolId | undefined;
  /** Baked subtrees by hash (ticket 0059): the WGSL that samples each one's table. */
  baked?: ReadonlyMap<Hash, string>;
  /**
   * A fill's inputs by hash (ticket 2547): the WGSL `f32` that holds each
   * one's value for the drawing, the not-drawn marker where it has none,
   * 1 or 0 for a condition.
   */
  inputs?: ReadonlyMap<Hash, string>;
  /**
   * `value` in a field's display expression (D40 C5, ticket 1313): its
   * symbol, and the WGSL that reads the field's own value at `p`
   * (`vector`: a `vec2<f32>`, of which a real `value` is `.x`).
   */
  drawn?: { symbol: SymbolId; read: string; vector: boolean };
  /**
   * D45 B8 (ticket 1067): picks whose missing last value is lifted into
   * the stage's omit, by hash → the member computed in the pick's place.
   */
  lift?: ReadonlyMap<Hash, Node<Capable>>;
  /** WGSL: a slot's field in the struct, when not its id (`fieldSlotNames`). */
  slotNames?: ReadonlyMap<SlotId, string>;
  /**
   * The code runs without an evaluator (`expression-code.ts`, ticket
   * 2828): its complex inputs are definitions read by name, and it uses
   * none of the names a kernel is given: a loop is not counted, an orbit
   * is computed where it is read, and a `flow` is a limit.
   */
  alone?: { complex(symbol: SymbolId): string | undefined };
}

const REAL: Constraint = realConstraint(-Infinity, false, Infinity, false);

type ReduceNode = Extract<Node<Capable>, { op: 'reduce' }>;

export class Lowerer {
  /** What is known of each name written so far, for the generator. */
  private readonly constraints = new Map<string, Constraint>();
  /** Slots this stage reads, by id. */
  readonly slotsRead = new Set<SlotId>();
  /** Helper functions the generators asked for, deduplicated by name, in first-use order. */
  readonly helpers = new Map<string, string>();

  /** Whether a node may have no value (`partiallyDefined`), each definition asked once. */
  private mayHaveNoValue?: (node: Node<Capable>) => boolean;
  private readonly uses = new Map<Hash, number>();
  private temps: string[] = [];
  private readonly tempOf = new ScopedMap<Hash, string>();
  private readonly memo = new ScopedMap<NodeId, AST>();
  private readonly slotOfSymbol: ReadonlyMap<SymbolId, SlotId>;
  private roots = new Set<NodeId>();
  private readonly bakeOf = new Map<Hash, string>();
  /**
   * WGSL: the in-domain tests of the ℝ⊥ calls lowered so far (D30 §6,
   * ticket 0211), each a boolean expression over temporaries. The field
   * draws a sample only where all hold.
   */
  readonly guards: string[] = [];
  /** WGSL (ticket 2091): the guards each lowered subtree pushed, by hash and by node id. */
  private readonly guardsOfHash = new Map<Hash, string[]>();
  private readonly guardsOfId = new Map<NodeId, string[]>();
  private scratch = 0;
  /** The loop variable of each `sum`/`prod` index being lowered (D53 §6). */
  private readonly loopVars = new Map<SymbolId, string>();
  private loops = 0;
  /** JS (ticket 0980): each complex value computed as two numbers, by hash. */
  private readonly pairOf = new ScopedMap<Hash, Pair>();
  /** JS: the `{ re, im }` box of a pair a call takes boxed, by hash. */
  private readonly boxOf = new ScopedMap<Hash, string>();
  /** JS: complex slots boxed for a call (`const u_d0 = { re: u_d0$re, … }`). */
  private readonly boxedSlots = new ScopedMap<SlotId, true>();
  /** JS: whether builtin-complex owns an operation's all-complex signature. */
  private readonly builtin = new Map<string, boolean>();

  constructor(
    private readonly program: DrawnProgram,
    private readonly plan: Plan,
    private readonly ctx: CompileContext,
    private readonly target: 'js-eval' | 'wgsl',
    private readonly env: Env
  ) {
    this.slotOfSymbol = slotIndex(plan).ofSymbol;
  }

  /**
   * Lower and generate each root. With `rootsAreSlots`, a root is the
   * value of a derived slot, computed here rather than read from it.
   * Returns the temporaries' declarations and each root's code.
   */
  lowerRoots(
    roots: readonly Node<Capable>[],
    options: { rootsAreSlots?: boolean } = {}
  ): { temps: string[]; values: string[]; pairs: (Pair | undefined)[] } {
    this.roots = new Set(options.rootsAreSlots ? roots.map(r => r.id) : []);
    this.blocks.clear();
    const seen = new Set<Hash>();
    // A long chain of definitions (ticket 2604): each is counted and
    // lowered before the ones that read it, so neither recurses along the
    // chain, and has a temporary, so the code does not nest along it.
    const chained = this.chainUnder(roots);
    for (const body of chained) this.count(body, seen);
    for (const r of roots) this.count(r, seen);
    for (const body of chained) {
      // Where it has no value matters only to what reads it, which takes
      // its guards again: a branch not taken empties nothing.
      const mark = this.guards.length;
      this.lower(body);
      this.guards.length = mark;
    }
    // A complex root computed as two numbers (ticket 0980) is handed back
    // as the pair, which the kernel writes out without boxing it; its value
    // is the box as an expression, for a caller that wants one.
    const pairs = roots.map(r => (this.inlineRoot(r) ? this.pair(r) : undefined));
    const asts = roots.map((r, i) => (pairs[i] ? undefined : this.lower(r)));
    const values = asts.map((a, i) => {
      const p = pairs[i];
      return p ? `({ re: ${p.re.code}, im: ${p.im.code} })` : this.generate(a!);
    });
    return { temps: this.temps, values, pairs };
  }

  private layout: SlotLayout['offsets'] | undefined;
  /** `slotBlock` of each pick's members asked about, null for none: the roots are set once. */
  private readonly blocks = new Map<NodeId, { base: number; width: number } | null>();
  /**
   * Where `members` are slots consecutive in the slot array, one width
   * apart and of the pick's type: the first one's offset and the width
   * (ticket 2168). The stage hoists a pick's uniform members as one block.
   */
  private slotBlock(
    members: readonly Node<Capable>[]
  ): { base: number; width: number } | undefined {
    const slots = members.map(m => this.hoisted(m));
    if (slots.some(s => s === undefined)) return undefined;
    const types = slots.map(s => slotType(this.plan, s!));
    if (types.some(t => t !== types[0])) return undefined;
    const width = types[0] === 'complex' ? 2 : 1;
    const offsets = (this.layout ??= slotLayout(this.plan).offsets);
    const base = offsets[slots[0]!];
    if (slots.some((s, k) => offsets[s!] !== base + width * k)) return undefined;
    return { base, width };
  }

  /**
   * JS: `slotBlock` of a pick's members, kept by the pick (ticket 2735).
   * One read under n loops, the terms of `[ sum(L[j], j in 0..k) : k in
   * 0..n - 1 ]`, is lowered in each, and asking each time looked at its n
   * members n times.
   */
  private blockOf(
    node: Extract<Node<Capable>, { op: 'pick' }>
  ): { base: number; width: number } | undefined {
    if (this.target === 'wgsl') return undefined;
    // Members that are a list are asked about once for every pick of it (ticket 2736).
    const of = pickList(node) ?? node;
    let block = this.blocks.get(of.id);
    if (block === undefined) {
      this.blocks.set(of.id, (block = this.slotBlock(pickMembers(node)) ?? null));
    }
    return block ?? undefined;
  }

  private hoisted(node: Node<Capable>): SlotId | undefined {
    if (this.roots.has(node.id)) return undefined;
    return this.plan.hoisted[node.id];
  }

  /** The body a ref is replaced by, if it is a definition that is neither a slot nor the point. */
  private inlined(node: Node<Capable>): Node<Capable> | undefined {
    if (node.op !== 'ref') return undefined;
    const s = this.program.symbols.get(node.symbol);
    if (s.kind !== 'definition' || s.slider) return undefined;
    if (this.target === 'wgsl' && node.symbol === this.env.point) return undefined;
    if (this.env.alone?.complex(node.symbol) !== undefined) return undefined;
    // A drawn value (D40 C5) is read from the drawing, never computed
    // again, where this kernel can read it (one of sliders only is a slot).
    if (this.readsDrawn(node.symbol)) return undefined;
    return this.program.definitions.get(node.symbol);
  }

  /** The definitions written into this kernel under `roots`, when they are many: `longChain`, stopping at slots. */
  private chainUnder(roots: readonly Node<Capable>[]): readonly Node<Capable>[] {
    return longChain(
      roots,
      symbol => {
        const body = this.program.definitions.get(symbol);
        if (!body || this.hoisted(body) !== undefined) return undefined;
        const s = this.program.symbols.get(symbol);
        if (s.kind !== 'definition' || s.slider) return undefined;
        if (this.target === 'wgsl' && symbol === this.env.point) return undefined;
        if (this.env.alone?.complex(symbol) !== undefined) return undefined;
        return this.readsDrawn(symbol) ? undefined : body;
      },
      // A slot is read, not written: what is under it is another kernel's.
      // Without this a field that read the last of 64 definitions of a
      // slider wrote them all, and so read the slider's uniform, which its
      // plan does not list (ticket 2745).
      node => this.hoisted(node) !== undefined
    );
  }

  /** How many places use each subtree, counting a shared subtree's own children once. */
  private count(node: Node<Capable>, seen: Set<Hash>, uses: Map<Hash, number> = this.uses): void {
    if (this.env.inputs?.has(node.hash)) return;
    if (this.hoisted(node) !== undefined) return;
    if (this.env.baked?.has(node.hash)) return;
    const lifted = this.env.lift?.get(node.hash);
    if (lifted) return this.count(lifted, seen, uses);
    const body = this.inlined(node);
    if (body) return this.count(body, seen, uses);
    if (node.op === 'literal' || node.op === 'ref') return;
    uses.set(node.hash, (uses.get(node.hash) ?? 0) + 1);
    if (seen.has(node.hash)) return;
    seen.add(node.hash);
    if (node.op === 'iterate') {
      const key = this.orbitKey(node);
      const counts = this.orbitCounts.get(key) ?? new Set<Hash>();
      this.orbitCounts.set(key, counts.add(node.count.hash));
    }
    for (const c of children(node)) this.count(c, seen, uses);
    // A shader integer power is emitted as repeated multiplication
    // (`cmul(b, b)`, `(b * b)`), which writes its base once per factor.
    // Count the base as used twice so it is bound to a temporary: else a
    // composed definition (`g(g(w))`, `g(w) := w^2 + c`) doubles the code
    // at every level (ticket 0831).
    const base = this.repeatedBase(node);
    if (base) uses.set(base.hash, (uses.get(base.hash) ?? 0) + 1);
  }

  /**
   * The base of a WGSL power the generator may write more than once (an
   * integer exponent of magnitude 2 or more), resolved through inlined
   * definitions; undefined when there is none or it is already a name.
   */
  private repeatedBase(node: Node<Capable>): Node<Capable> | undefined {
    if (this.target !== 'wgsl' || node.op !== 'power' || node.terms.length !== 2) return undefined;
    const exponent = node.terms[1];
    if (exponent.op !== 'literal' || typeof exponent.value !== 'number') return undefined;
    if (!Number.isInteger(exponent.value) || Math.abs(exponent.value) < 2) return undefined;
    let base = node.terms[0];
    for (let body = this.inlined(base); body; body = this.inlined(base)) base = body;
    if (this.hoisted(base) !== undefined || this.env.baked?.has(base.hash)) return undefined;
    if (this.env.inputs?.has(base.hash)) return undefined;
    if (base.op === 'literal' || base.op === 'ref') return undefined;
    return base;
  }

  /** Set by `listArray` for the one `lower` that may meet a list. */
  private listWanted = false;

  /**
   * JS: a list node as the array of its members (ticket 2736), a real
   * member promoted where the list is complex. One temporary where it is
   * read more than once, as any subtree is: the n picks of one list at n
   * indexes, the n members of `fft(L)`, read one array.
   */
  private listArray(list: ListNode<Capable>): string {
    this.listWanted = true;
    return this.generate(this.lower(list));
  }

  private lower(node: Node<Capable>): AST {
    // A list is not a number: only `listArray` lowers one (ticket 2736).
    const wanted = this.listWanted;
    this.listWanted = false;
    if (node.op === 'list' && !wanted) listMisplaced(node, 'was lowered as a number');
    const input = this.env.inputs?.get(node.hash);
    if (input !== undefined) {
      if (node.ann.type === 'boolean') {
        return this.identifier(`(${input} != 0.0)`, constraintOf(node));
      }
      this.guards.push(`(abs(${input}) < ${NOT_DRAWN_WGSL})`);
      return this.identifier(input, constraintOf(node));
    }
    const slot = this.hoisted(node);
    if (slot !== undefined) return this.slot(slot);
    const lookup = this.env.baked?.get(node.hash);
    if (lookup !== undefined) return this.bakedValue(node, lookup);
    // D45 B8 (ticket 1067): a lifted pick is its other member here; the
    // stage's omit leaves out where it has no value.
    const lifted = this.env.lift?.get(node.hash);
    if (lifted) return this.lower(lifted);
    // D45 B2 (ticket 2092): a constant with no value (a `NaN` literal, such
    // as the missing value a constant condition decides to) is the guard
    // `false` on WGSL, which has no `NaN`; its value is any finite number.
    // Not memoized: each place that reads it pushes its guard, so a flag
    // per branch (`conditional`) sees it wherever it is read.
    if (this.target === 'wgsl' && noValueLiteral(node)) {
      this.guards.push('false');
      return node.ann.type === 'complex' ? createComplexNode(0, 0) : createRealNode(0);
    }
    // A subtree computed once is read again by its temporary or its code;
    // its guards go with it (ticket 2091), so each conditional branch that
    // reads it gets them in its own flag, not only the first one lowered.
    const temp = this.tempOf.get(node.hash);
    if (temp !== undefined) {
      this.guards.push(...(this.guardsOfHash.get(node.hash) ?? []));
      return this.identifier(temp, constraintOf(node));
    }
    const cached = this.memo.get(node.id);
    if (cached) {
      this.guards.push(...(this.guardsOfId.get(node.id) ?? []));
      return cached;
    }

    // JS (ticket 0980): an operation with an inline form is computed as two
    // numbers; a call that takes it gets it boxed.
    if (this.inlineKind(node)) {
      const p = this.pair(node);
      const inline = node.ann.type === 'complex' ? this.box(node, p) : this.realValue(p.re, node);
      this.memo.set(node.id, inline);
      return inline;
    }

    const mark = this.guards.length;
    let ast = this.build(node);
    const own = this.guards.slice(mark);
    if (own.length > 0) {
      this.guardsOfHash.set(node.hash, own);
      this.guardsOfId.set(node.id, own);
    }
    if (node.op !== 'literal' && node.op !== 'ref') {
      if (node.ann.type !== 'boolean') {
        if (node.ann.constraint) ast.constraint = node.ann.constraint;
      }
      // A real value computed in ℂ: take its real part, so the lowered node
      // is a real number (f32) as its type says.
      const impl = node.ann.impl ?? node.ann.match;
      if (node.ann.type === 'real' && impl?.signature.returnType === 'complex') {
        ast = new CallExpressionNode(new IdentifierNode('re'), [ast]);
        if (node.ann.constraint) ast.constraint = node.ann.constraint;
      }
      if ((this.uses.get(node.hash) ?? 0) > 1 || this.named.has(node.hash)) {
        const name = `_t${this.tempOf.size}`;
        this.tempOf.set(node.hash, name);
        const code = this.generate(ast);
        this.temps.push(
          this.target === 'wgsl' ? `let ${name} = ${code};` : `const ${name} = ${code};`
        );
        ast = this.identifier(name, constraintOf(node));
      }
    }
    this.memo.set(node.id, ast);
    return ast;
  }

  private build(node: Node<Capable>): AST {
    switch (node.op) {
      case 'literal': {
        const v = node.value;
        if (typeof v === 'boolean') return createBooleanNode(v);
        if (typeof v === 'number') return createRealNode(v);
        return createComplexNode(v.re, v.im);
      }
      case 'ref':
        return this.ref(node);
      case 'call': {
        const name = this.program.symbols.get(node.fn).name;
        const list = callList(node.args);
        // A function of a list (ticket 2736) is called with the list's
        // array spread after its other arguments: the call as it was
        // written with the members, which every member of `fft(L)` wrote.
        const own = list ? node.args.slice(0, -1) : node.args;
        if (list && node.ann.project?.includes(node.args.length - 1)) {
          listMisplaced(list, 'was to be read in real numbers');
        }
        let args = this.project(
          node,
          own,
          own.map(a => this.lower(a))
        );
        args = this.guard(node, own, args);
        if (list) {
          args.push(this.identifier(`...${this.listArray(list)}`, constraintOf(list)));
        }
        return this.dispatched(new CallExpressionNode(new IdentifierNode(name), args), node);
      }
      case 'list': {
        if (this.target === 'wgsl') return listMisplaced(node, 'was to be an array on the GPU');
        const complex = node.ann.type === 'complex';
        const codes = node.members.map(m => {
          const code = this.generate(this.lower(m));
          return complex && m.ann.type !== 'complex' ? `{ re: ${code}, im: 0 }` : code;
        });
        return this.identifier(`[${codes.join(', ')}]`, constraintOf(node));
      }
      case 'sum':
        return this.arithmetic(node, 'add', ts => new SumNode(ts));
      case 'product':
        return this.arithmetic(node, 'multiply', ts => new ProductNode(ts));
      case 'power': {
        const squared = this.modulusSquared(node);
        if (squared) return squared;
        const terms = this.guard(
          node,
          node.terms,
          this.project(
            node,
            node.terms,
            node.terms.map(t => this.lower(t))
          )
        );
        // Real terms computed over ℂ (`x ** 0.5` off its domain, ticket 0211):
        // the complex `pow`, called with the real terms promoted.
        if (terms.length === 2 && this.promoted(node)) {
          return this.dispatched(this.call('pow', terms), node);
        }
        if (!this.jsComplex(node.terms, node)) {
          return this.noValuePower(node, terms) ?? new PowerNode(terms);
        }
        // Right-associative: a ** b ** c = pow(a, pow(b, c)).
        return terms.reduceRight((acc, t) => this.call('pow', [t, acc]));
      }
      case 'not':
        return new LogicalNotNode(this.lower(node.arg));
      case 'and':
        return new LogicalAndNode(node.terms.map(t => this.lower(t)));
      case 'or':
        return new LogicalOrNode(node.terms.map(t => this.lower(t)));
      case 'compare': {
        // A projected (`partial`) side is ordered in ℝ (D30 P3): false where
        // it is not real. JS gets that from NaN; WGSL from the side's own
        // guards, kept local to this comparison. So is a side off a real
        // domain (an ℝ⊥ or real-only call's guard, a slot that may be NaN):
        // its comparison is false there, as NaN's is (D36 M5), whatever
        // encloses it (`!(asin(x) < 0)` is true where |x| > 1).
        const mark = this.guards.length;
        const kids = [node.left, node.right];
        // `=`, `==` and `!=` compare complex values (the type phase allows
        // them, and only them): both parts. Emitted as is, WGSL compared a
        // vec2 with a scalar (invalid), and JS an object with a number
        // (`z == 1` false at z = 1; ticket 2171).
        const projected = node.ann.project ?? [];
        if (
          node.cmp !== '<' &&
          node.cmp !== '>' &&
          node.cmp !== '<=' &&
          node.cmp !== '>=' &&
          kids.some((k, i) => k.ann.type === 'complex' && !projected.includes(i))
        ) {
          const equal = this.complexEquality(kids, node.cmp === '!=');
          const local = this.guards.splice(mark);
          if (local.length === 0) return equal;
          return new LogicalAndNode([this.flag(conjunction(local)), equal]);
        }
        // An order (not an equality, which rounding decides) with |z| on one
        // side and a literal on the other compares length(z) (ticket 2443).
        const ordered =
          node.cmp === '<' || node.cmp === '>' || node.cmp === '<=' || node.cmp === '>=';
        const [l, r] = this.project(
          node,
          kids,
          kids.map(
            (k, i) => (ordered ? this.modulusAgainst(k, kids[1 - i]) : undefined) ?? this.lower(k)
          )
        );
        const cmp = new ComparisonNode(node.cmp, l, r);
        const local = this.guards.splice(mark);
        if (local.length === 0) return cmp;
        return new LogicalAndNode([this.flag(conjunction(local)), cmp]);
      }
      case 'reduce':
        return this.reduce(node);
      case 'pick':
        return this.pick(node);
      case 'flow':
        return this.flow(node);
      case 'iterate':
        return this.iterate(node);
    }
  }

  /**
   * `pick(i, m0, m1, …)` (ticket 1372): member `i`, chosen when it runs.
   * Every member is computed (each is one expression, as a `select`
   * chain's arms are); the value is the one at `i`. On JS an index that is
   * not one of `0..n-1` reads past the array: `NaN`. WGSL has no reliable
   * `NaN` (D30 §6): a `switch` writes the member, and a guard says the
   * index is in range and whole, with each member's own guards where it is
   * the one chosen.
   */
  private pick(node: Extract<Node<Capable>, { op: 'pick' }>): AST {
    if (node.terms.length === 3 && node.terms[0].ann.type === 'boolean') {
      return this.conditional(node);
    }
    const [indexNode] = node.terms;
    const [index] = this.project(node, [indexNode], [this.lower(indexNode)]);
    // A condition as the index (ticket 1383): member 0 where false, 1 where true.
    const code = this.generate(index);
    const i = this.temp(
      indexNode.ann.type !== 'boolean'
        ? code
        : this.target === 'wgsl'
          ? `select(0.0, 1.0, ${code})`
          : `(${code} ? 1 : 0)`,
      REAL
    );
    const type = node.ann.type;
    const direct = this.blockOf(node);
    if (direct) {
      // Members that are one block of slots (ticket 2168): read member `i`
      // by its offset, `NaN` where `i` is not one of `0..n-1`.
      const name = `_p${this.scratch++}`;
      const at = `_pk${this.scratch++}`;
      this.temps.push(
        `const ${at} = Number.isInteger(${i}) && ${i} >= 0 && ${i} < ${pickCount(node)} ? ${direct.base} + ${direct.width} * ${i} : NaN;`,
        type === 'complex'
          ? `const ${name} = { re: u[${at}] ?? NaN, im: u[${at} + 1] ?? NaN };`
          : `const ${name} = u[${at}] ?? NaN;`
      );
      const out = this.identifier(name, constraintOf(node));
      return out;
    }
    const list = pickList(node);
    if (list && this.target !== 'wgsl') {
      // Members that are a list (ticket 2736) are its array, written once
      // for every pick of it, where each wrote them all.
      const array = this.listArray(list);
      const name = `_p${this.scratch++}`;
      const out = this.identifier(name, constraintOf(node));
      const missing =
        type === 'complex' ? '{ re: NaN, im: NaN }' : type === 'boolean' ? 'false' : 'NaN';
      this.temps.push(`const ${name} = ${array}[${i}] ?? ${missing};`);
      return out;
    }
    const members = pickMembers(node);
    const own: string[][] = [];
    const codes = members.map(m => {
      const mark = this.guards.length;
      let code = this.generate(this.lower(m));
      own.push(this.guards.splice(mark));
      // A real member of a list with complex members is promoted.
      if (type === 'complex' && m.ann.type !== 'complex') {
        code = this.target === 'wgsl' ? `vec2<f32>(${code}, 0.0)` : `{ re: ${code}, im: 0 }`;
      }
      return code;
    });
    const name = `_p${this.scratch++}`;
    const out = this.identifier(name, constraintOf(node));
    if (this.target !== 'wgsl') {
      const missing =
        type === 'complex' ? '{ re: NaN, im: NaN }' : type === 'boolean' ? 'false' : 'NaN';
      this.temps.push(`const ${name} = [${codes.join(', ')}][${i}] ?? ${missing};`);
      return out;
    }
    const typeName = type === 'complex' ? 'vec2<f32>' : type === 'boolean' ? 'bool' : 'f32';
    const zero = type === 'complex' ? 'vec2<f32>(0.0, 0.0)' : type === 'boolean' ? 'false' : '0.0';
    this.temps.push(
      `var ${name}: ${typeName} = ${zero};`,
      `switch (i32(${i})) {`,
      ...codes.map((c, k) => `  case ${k}: { ${name} = ${c}; }`),
      `  default: { }`,
      `}`
    );
    const inRange = `(${i} >= 0.0 && ${i} < ${members.length}.0 && ${i} == floor(${i}))`;
    const chosen = own.flatMap((g, k) =>
      g.length > 0 ? [`(${i} != ${k}.0 || (${conjunction(g)}))`] : []
    );
    this.guards.push([inRange, ...chosen].join(' && '));
    return out;
  }

  /**
   * A pick by a condition, `if(c, a, b)` as `pick(c, b, a)` (D45 B5,
   * ticket 1062). JS writes `c ? a : b`, so a kernel computes only the
   * taken branch (a temporary the generator hoisted out of a branch is
   * still computed). WGSL, on a condition that varies per pixel, writes
   * `select(b, a, c)` and no control flow, so a renderer may take
   * derivatives anywhere in the code; on a uniform condition (sliders,
   * checkboxes, host values) it branches, and computes only the taken
   * branch (`branched`, ticket 2096). Realness flags
   * are per branch: each branch's guards are taken back while it is
   * lowered, and the conditional pushes one, `select(gB, gA, c)`, with
   * `true` for a branch that pushed none and `false` for a missing last
   * value (B2), whose value is then any finite number (`0.0`).
   */
  private conditional(node: Extract<Node<Capable>, { op: 'pick' }>): AST {
    const [condition, ...members] = node.terms;
    const wgsl = this.target === 'wgsl';
    const type = node.ann.type;
    const [lowered] = this.project(node, [condition], [this.lower(condition)]);
    const code = this.generate(lowered);
    const missingCode =
      type === 'complex'
        ? wgsl
          ? 'vec2<f32>(0.0, 0.0)'
          : '{ re: NaN, im: NaN }'
        : type === 'boolean'
          ? 'false'
          : wgsl
            ? '0.0'
            : 'NaN';
    // D45 B5 (ticket 2096): a condition that reads only sliders and host
    // values is the same at every pixel, so WGSL computes one branch.
    if (wgsl && (condition.ann.rate.kind === 'uniform' || this.dearArms(members)))
      return this.branched(node, code, missingCode);
    const own: string[] = [];
    const [whenFalse, whenTrue] = members.map(m => {
      if (m.origin.missing) {
        own.push('false');
        return missingCode;
      }
      const mark = this.guards.length;
      let value = this.generate(this.lower(m));
      const guards = this.guards.splice(mark);
      own.push(guards.length === 0 ? 'true' : conjunction(guards));
      // A real branch beside a complex one is promoted.
      if (type === 'complex' && m.ann.type !== 'complex') {
        value = wgsl ? `vec2<f32>(${value}, 0.0)` : `{ re: ${value}, im: 0 }`;
      }
      return value;
    });
    const name = `_p${this.scratch++}`;
    const out = this.identifier(name, constraintOf(node));
    if (!wgsl) {
      this.temps.push(`const ${name} = (${code}) ? (${whenTrue}) : (${whenFalse});`);
      return out;
    }
    const [gFalse, gTrue] = own;
    if (gFalse === 'true' && gTrue === 'true') {
      this.temps.push(`let ${name} = select(${whenFalse}, ${whenTrue}, ${code});`);
      return out;
    }
    // The condition is read twice: once for the value, once for the flag.
    const c = `_c${this.scratch++}`;
    this.temps.push(
      `let ${c} = ${code};`,
      `let ${name} = select(${whenFalse}, ${whenTrue}, ${c});`
    );
    this.guards.push(chooseFlag(gFalse, gTrue, c));
    return out;
  }

  /**
   * WGSL, a conditional on a uniform condition `c` (D45 B5, ticket 2096):
   *
   *     var _p0: f32 = 0.0;  var _p1: bool = false;
   *     if (c) { …a's temps…; _p0 = a; _p1 = gA; }
   *     else   { …b's temps…; _p0 = b; _p1 = gB; }
   *
   * so a pixel computes only the branch taken. `c` reads only the uniform
   * buffer, so this is uniform control flow, inside which a derivative and
   * a `textureSample` are legal (ticket 1068). Each arm is lowered in a
   * scope of its own (`loopScope`): its temporaries are declared in it and
   * forgotten after it. A subtree an arm shares with the other arm or the
   * rest of the stage is computed once, before the `if` (`hoistShared`).
   * The flag `var` (only when an arm has a guard or is missing) is each
   * arm's own guards, never the stage's.
   */
  private branched(
    node: Extract<Node<Capable>, { op: 'pick' }>,
    c: string,
    missingCode: string
  ): AST {
    const type = node.ann.type;
    const members = node.terms.slice(1);
    this.hoistShared(members.filter(m => !m.origin.missing));
    const [whenFalse, whenTrue] = members.map(m => {
      if (m.origin.missing) return { body: [] as string[], value: missingCode, guard: 'false' };
      const { value, body, guards } = this.loopScope([], () => {
        const v = this.generate(this.lower(m));
        // A real branch beside a complex one is promoted.
        return type === 'complex' && m.ann.type !== 'complex' ? `vec2<f32>(${v}, 0.0)` : v;
      });
      return { body, value, guard: guards.length === 0 ? 'true' : conjunction(guards) };
    });
    const name = `_p${this.scratch++}`;
    const out = this.identifier(name, constraintOf(node));
    const typeName = type === 'complex' ? 'vec2<f32>' : type === 'boolean' ? 'bool' : 'f32';
    const zero = type === 'complex' ? 'vec2<f32>(0.0, 0.0)' : type === 'boolean' ? 'false' : '0.0';
    const flag =
      whenFalse.guard === 'true' && whenTrue.guard === 'true' ? undefined : `_p${this.scratch++}`;
    const arm = (a: { body: string[]; value: string; guard: string }) => [
      ...a.body.map(line => `  ${line}`),
      `  ${name} = ${a.value};`,
      ...(flag !== undefined ? [`  ${flag} = ${a.guard};`] : []),
    ];
    this.temps.push(
      `var ${name}: ${typeName} = ${zero};`,
      ...(flag !== undefined ? [`var ${flag}: bool = false;`] : []),
      `if (${c}) {`,
      ...arm(whenTrue),
      `} else {`,
      ...arm(whenFalse),
      `}`
    );
    if (flag !== undefined) this.guards.push(flag);
    return out;
  }

  /**
   * WGSL, a condition that varies per pixel (ticket 2651): whether its
   * values are dear enough to branch on, so that a pixel computes one of
   * them: a loop, or `DEAR_ARM` operations that are not yet a temporary.
   * A `select` is cheaper for anything small. Generated code has no
   * derivative and no `textureSample`, the two that may not stand in such
   * a branch.
   */
  private dearArms(arms: readonly Node<Capable>[]): boolean {
    return arms.some(arm => {
      if (arm.origin.missing) return false;
      const uses = new Map<Hash, number>();
      this.count(arm, new Set(), uses);
      let fresh = 0;
      for (const hash of uses.keys()) if (!this.tempOf.has(hash)) fresh++;
      return fresh >= DEAR_ARM || this.runsLoop(arm);
    });
  }

  /** Whether computing `node` here runs a loop. Each node is asked once (ticket 2733). */
  private runsLoop(node: Node<Capable>, seen = new Set<NodeId>()): boolean {
    if (seen.has(node.id)) return false;
    seen.add(node.id);
    if (this.env.inputs?.has(node.hash) || this.env.baked?.has(node.hash)) return false;
    if (this.hoisted(node) !== undefined || this.tempOf.has(node.hash)) return false;
    const inner = this.env.lift?.get(node.hash) ?? this.inlined(node);
    if (inner) return this.runsLoop(inner, seen);
    if (node.op === 'reduce' || node.op === 'iterate' || node.op === 'flow') return true;
    return children(node).some(c => this.runsLoop(c, seen));
  }

  /**
   * Before a `branched` conditional (ticket 2096): lowers, in the current
   * scope, each largest subtree of the arms that is used more often in
   * the stage than in its own arm, so it is a temporary both arms and the
   * code after the `if` can read. Its guards are taken back here; each
   * reader pushes them again (ticket 2091). A `sum`'s body is not entered:
   * it may read the loop's index, and a loop scopes its own temporaries.
   *
   * A node is visited once (ticket 2733). What the walk decides at a node
   * reads counts that do not change during it, and the temporaries, which
   * only grow and only end a visit: a second visit would do nothing new.
   */
  private hoistShared(arms: readonly Node<Capable>[]): void {
    for (const arm of arms) {
      const local = new Map<Hash, number>();
      this.count(arm, new Set(), local);
      const seen = new Set<NodeId>();
      const visit = (node: Node<Capable>): void => {
        if (seen.has(node.id)) return;
        seen.add(node.id);
        if (this.env.inputs?.has(node.hash)) return;
        if (this.hoisted(node) !== undefined || this.env.baked?.has(node.hash)) return;
        const lifted = this.env.lift?.get(node.hash);
        if (lifted) return visit(lifted);
        const body = this.inlined(node);
        if (body) return visit(body);
        if (node.op === 'literal' || node.op === 'ref') return;
        if (this.tempOf.has(node.hash) || this.memo.has(node.id)) return;
        // A list is an array on JS alone (ticket 2736); elsewhere its
        // members are looked at, as they were under each pick.
        const array = node.op === 'list' && this.target !== 'wgsl';
        if (
          (node.op !== 'list' || array) &&
          (this.uses.get(node.hash) ?? 0) > (local.get(node.hash) ?? 0)
        ) {
          const mark = this.guards.length;
          if (node.op === 'list') this.listArray(node);
          else this.lower(node);
          this.guards.splice(mark);
          return;
        }
        const kids = node.op === 'reduce' ? node.bounds : children(node);
        for (const k of kids) visit(k);
      };
      visit(arm);
    }
  }

  /**
   * JS (D45 B2, ticket 1062): `NaN ** 0` is 1, so a base that may have no
   * value (`partiallyDefined`) under an exponent that is not a non-zero
   * constant is tested, `b !== b ? NaN : b ** e`. WGSL needs no test: the
   * base's flag is already false there. Undefined when no base needs it.
   */
  private noValuePower(
    node: Extract<Node<Capable>, { op: 'power' }>,
    terms: AST[]
  ): AST | undefined {
    if (this.target === 'wgsl') return undefined;
    const last = node.terms.length - 1;
    // The exponent is looked at first, and the base asked about with the
    // answers kept (ticket 2734): asking walks what the base reads, which
    // for each `1 / a` of a long chain of names was the chain.
    this.mayHaveNoValue ??= partiallyDefinedIn(s => this.program.definitions.get(s));
    const tested = node.terms.map((t, k) => {
      if (k === last) return false;
      const e = node.terms[k + 1];
      if (k + 1 === last && e.op === 'literal' && typeof e.value === 'number' && e.value !== 0) {
        return false;
      }
      return this.mayHaveNoValue!(t);
    });
    if (!tested.some(Boolean)) return undefined;
    let acc = this.generate(terms[last]);
    for (let k = last - 1; k >= 0; k--) {
      const base = this.generate(terms[k]);
      if (tested[k]) {
        const b = /^[A-Za-z_$][\w$]*$/.test(base) ? base : this.tempName(base);
        acc = `(${b} !== ${b} ? NaN : ${b} ** (${acc}))`;
      } else {
        acc = `((${base}) ** (${acc}))`;
      }
    }
    return this.identifier(this.temp(acc, constraintOf(node)), constraintOf(node));
  }

  /**
   * Each `iterate` loop written in this scope (ticket 2160), by its state
   * and its children's hashes: the components of one call read one loop.
   */
  private readonly iterates = new ScopedMap<
    string,
    { n: number; guards: string[]; kept?: string }
  >();

  /** The counts each `iterate` is read at (`orbitKey`), by their hashes: an orbit's members. */
  private readonly orbitCounts = new Map<string, Set<Hash>>();
  /** JS: each orbit whose states are kept (ticket 2601), by `orbitKey`: the function that reads them. */
  private readonly orbits = new ScopedMap<string, string>();

  /** What an `iterate`'s states depend on, whatever the number of steps. */
  private orbitKey(node: IterateNode<Capable>): string {
    const parts = [...node.step, ...node.start, ...(node.done ? [node.done] : [])];
    return `${node.state.join(',')}|${parts.map(c => c.hash).join(',')}`;
  }

  /**
   * Whether the states are kept and read (`evaluator/orbit-value.ts`)
   * rather than computed by a loop here: where the kernel reads them after
   * several numbers of steps, as it does an orbit's members, and they are
   * the same at every sample.
   */
  private readsKept(node: IterateNode<Capable>): boolean {
    if (this.target === 'wgsl' || this.env.alone) return false;
    const varies = (c: Node<Capable>) =>
      c.op === 'ref' && (this.env.axis(c.symbol) !== undefined || this.loopVars.has(c.symbol));
    const own = new Set(node.counter === undefined ? node.state : [...node.state, node.counter]);
    const parts = [...node.step, ...(node.done ? [node.done] : [])];
    if (this.freeReads(parts, own).some(varies)) return false;
    if (this.freeReads(node.start, new Set()).some(varies)) return false;
    return (
      (this.orbitCounts.get(this.orbitKey(node))?.size ?? 0) > 1 ||
      this.freeReads([node.count], new Set()).some(varies)
    );
  }

  /** The states of `node`, read from its orbit's: the step is written once for all its members. */
  private keptStates(node: IterateNode<Capable>): { n: number; guards: string[]; kept: string } {
    const key = this.orbitKey(node);
    const n = this.loops++;
    const complex = iterateComplex(node);
    let states = this.orbits.get(key);
    if (states === undefined) {
      states = `_og${n}`;
      const code = this.stateCode(complex);
      const start = node.start.map(code);
      const own = new Set(node.counter === undefined ? node.state : [...node.state, node.counter]);
      const parts = [...node.step, ...(node.done ? [node.done] : [])];
      const reads = this.freeReads(parts, own).map(c => this.generate(this.lower(c)));
      const bound: (readonly [SymbolId, string])[] = node.state.map(
        (symbol, k) => [symbol, `_s${n}[${k}]`] as const
      );
      if (node.counter) bound.push([node.counter, `_k${n}`]);
      const { value, body } = this.loopScope(bound, () => {
        const done = node.done && this.generate(this.lower(node.done));
        const before = this.temps.splice(0);
        return { done, before, next: node.step.map(code) };
      });
      const lines = [
        ...value.before,
        ...(value.done === undefined ? [] : [`if (${value.done}) return true;`]),
        ...body,
        ...value.next.map((v, k) => `_o${n}[${k}] = ${v};`),
        'return false;',
      ];
      const none = complex.map(c => (c ? '{ re: NaN, im: NaN }' : 'NaN'));
      this.temps.push(
        `const ${states} = ${ORBIT_NAME}((_s${n}, _k${n}, _o${n}) => { ${lines.join(' ')} }, [${start.join(', ')}], '${key}', [${reads.join(', ')}], [${none.join(', ')}]);`
      );
      this.orbits.set(key, states);
    }
    const kept = `_or${n}`;
    const count = this.generate(this.lower(node.count));
    const most = node.ann.rate.kind === 'sample' ? REDUCE_MAX : REDUCE_ONCE_MAX;
    this.temps.push(`const ${kept} = ${states}(${count}, ${most});`);
    return { n, guards: [], kept };
  }

  /** Component `k` of a state as code: a complex one a `vec2<f32>` on WGSL, a `{ re, im }` box on JS. */
  private stateCode(complex: readonly boolean[]): (c: Node<Capable>, k: number) => string {
    const wgsl = this.target === 'wgsl';
    return (c, k) => {
      if (!complex[k] || (wgsl && c.ann.type === 'complex')) return this.generate(this.lower(c));
      if (wgsl) return `vec2<f32>(${this.generate(this.lower(c))}, 0.0)`;
      const p = this.pair(c);
      return `{ re: ${p.re.code}, im: ${p.im.code} }`;
    };
  }

  /**
   * Component `index` of `iterate`, `orbit` or `fold` (ticket 2160): the
   * loop is written once per call (`emitIterateLoop`), its start and count
   * in the enclosing scope, the condition and the step in a scope of its
   * own (`loopScope`) with the state bound to the loop's variables. A
   * complex component is a `vec2<f32>` on WGSL and a `{ re, im }` box on
   * JS; a real one a number.
   */
  private iterate(node: Extract<Node<Capable>, { op: 'iterate' }>): AST {
    const key = `${node.state.join(',')}|${children(node)
      .map(c => c.hash)
      .join(',')}`;
    const complex = node.ann.type === 'complex';
    let loop = this.iterates.get(key);
    if (loop === undefined) {
      loop = this.readsKept(node) ? this.keptStates(node) : this.iterateLoop(node);
      this.iterates.set(key, loop);
    }
    this.guards.push(...loop.guards);
    return this.identifier(
      loop.kept ? `${loop.kept}[${node.index}]` : iterateStateName(loop.n, node.index),
      complex ? unboundedConstraint() : REAL
    );
  }

  private iterateLoop(node: Extract<Node<Capable>, { op: 'iterate' }>): {
    n: number;
    guards: string[];
  } {
    const n = this.loops++;
    const complex = iterateComplex(node);
    const code = this.stateCode(complex);
    const start = node.start.map(code);
    const count = this.generate(this.lower(node.count));
    const bound: (readonly [SymbolId, string])[] = node.state.map(
      (symbol, k) => [symbol, iterateStateName(n, k)] as const
    );
    if (node.counter) bound.push([node.counter, `_k${n}`]);
    const {
      value: parts,
      body,
      guards,
    } = this.loopScope(bound, () => {
      let done: { body: string[]; value: string; guards: string[] } | undefined;
      if (node.done) {
        const mark = this.guards.length;
        const value = this.generate(this.lower(node.done));
        done = { body: this.temps.splice(0), value, guards: this.guards.splice(mark) };
      }
      return { done, values: node.step.map(code) };
    });
    const loop = emitIterateLoop({
      target: this.target,
      counted: this.env.alone === undefined,
      n,
      complex,
      start,
      count,
      counter: node.counter !== undefined,
      ...(node.ann.rate.kind !== 'sample' ? { most: REDUCE_ONCE_MAX } : {}),
      ...(parts.done ? { done: { ...parts.done, guards: [...new Set(parts.done.guards)] } } : {}),
      step: { body, values: parts.values, guards: [...new Set(guards)] },
    });
    this.temps.push(...loop.lines);
    return { n, guards: loop.guards };
  }

  /** JS: each `flow(…)` integrated in this kernel, by its children's hashes (ticket 1347). */
  private readonly flows = new ScopedMap<string, string>();

  /**
   * Component `index` of `flow(F, p, t)` (D52 §8, ticket 1347). In a
   * trajectory's sweep the state is a kernel argument, as a set's
   * parameter is. Elsewhere, on JS, the flow is integrated once per
   * kernel run, by the `__flow` binding, from the start to the time: a
   * temporary holds the state, and each component reads it. `__flow` keeps
   * the trajectory (D57), by the field's hash and the values it reads.
   */
  private flow(node: Extract<Node<Capable>, { op: 'flow' }>): AST {
    const axis = this.env.axis(node.state[node.index]);
    if (axis !== undefined) return this.identifier(axis, REAL);
    if (this.target === 'wgsl') {
      throw new NoTargetFormError('flow(…) is integrated on the CPU');
    }
    if (this.env.alone) {
      throw new NoTargetFormError(
        limitMessage('compile-value', `${FLOW_USAGE} is integrated by a plot`)
      );
    }
    const key = children(node)
      .map(c => c.hash)
      .join(',');
    let name = this.flows.get(key);
    if (name === undefined) {
      const n = this.loops++;
      name = `_fl${n}`;
      // A part typed complex is real where it is defined (D30 P3, the
      // interpreter's `real`): its real part there, `NaN` elsewhere. Passed
      // as it is, the integrator got a ℂ value and drew nothing (ticket 2164).
      const real = (c: Node<Capable>) =>
        c.ann.type === 'complex' ? term(this.projected(c)) : this.generate(this.lower(c));
      const start = node.start.map(real);
      const time = real(node.time);
      const reads = this.freeReads(node.field, new Set(node.state)).map(c =>
        this.generate(this.lower(c))
      );
      const state = `_s${n}`;
      const out = `_o${n}`;
      const { value: field, body } = this.loopScope(
        node.state.map((symbol, k) => [symbol, `${state}[${k}]`] as const),
        () => node.field.map(real)
      );
      const writes = field.map((code, k) => `${out}[${k}] = ${code};`);
      this.temps.push(
        `const ${name} = __flow((_t, ${state}, ${out}) => { ${[...body, ...writes].join(' ')} }, [${start.join(', ')}], ${time}, '${node.field.map(c => c.hash).join(' ')}', [${reads.join(', ')}]);`
      );
      this.flows.set(key, name);
    }
    return this.identifier(`${name}[${node.index}]`, REAL);
  }

  /**
   * What `parts` read besides their `own` state, one `ref` a symbol: the
   * sliders, parameters and indexes that a flow's trajectory (D57 F2) or an
   * orbit's states depend on.
   */
  private freeReads(
    parts: readonly Node<Capable>[],
    ownState: ReadonlySet<SymbolId>
  ): Node<Capable>[] {
    const reads = new Map<SymbolId, Node<Capable>>();
    const visit = (
      nodes: readonly Node<Capable>[],
      own: ReadonlySet<SymbolId>,
      seen: Set<Node<Capable>>
    ) => {
      for (const n of nodes) {
        if (seen.has(n)) continue;
        seen.add(n);
        const within = (inner: readonly Node<Capable>[], symbols: readonly SymbolId[]) =>
          visit(inner, new Set([...own, ...symbols]), new Set());
        if (n.op === 'ref') {
          const body = this.inlined(n);
          if (body) visit([body], own, seen);
          else if (
            !own.has(n.symbol) &&
            this.program.symbols.get(n.symbol).kind !== 'library-constant'
          ) {
            reads.set(n.symbol, n);
          }
        } else if (n.op === 'reduce') {
          visit(n.bounds, own, seen);
          within([n.body], [n.symbol]);
        } else if (n.op === 'flow') {
          visit([...n.start, n.time], own, seen);
          within(n.field, n.state);
        } else if (n.op === 'iterate') {
          visit([...n.start, n.count], own, seen);
          within(
            [...n.step, ...(n.done ? [n.done] : [])],
            [...n.state, ...(n.counter === undefined ? [] : [n.counter])]
          );
        } else visit(children(n), own, seen);
      }
    };
    visit(parts, ownState, new Set());
    return [...reads.values()];
  }

  /**
   * `sum(body, k in a..b..h)` / `prod(…)` (D53 §6, tickets 1010 and 1369): the ends and step,
   * then the body lowered in a scope of its own (`loopScope`), then
   * `emitReduceLoop` writes the loop into the temporaries. The value is
   * the accumulator's name. On WGSL the body's guards become one flag
   * over the loop, and a range past `REDUCE_MAX` another. A complex sum on
   * JS is accumulated as two numbers instead (`reducePair`).
   */
  private reduce(node: ReduceNode): AST {
    if (this.pairedReduce(node)) return this.box(node, this.pair(node));
    const n = this.loops++;
    const [start, end, step] = node.bounds.map(b => this.generate(this.lower(b)));
    const planned = this.computeBefore(node);
    const type = node.ann.type === 'complex' ? 'complex' : 'real';
    const accumulator = this.identifier(`_r${n}`, constraintOf(node));
    const {
      value: update,
      body,
      guards,
    } = this.loopScope([[node.symbol, `_k${n}`]], () => {
      this.readTables(node, n);
      const term = this.lower(node.body);
      if (node.reducer === 'min' || node.reducer === 'max') {
        // Ticket 1372: the first term, then the least or greatest so far.
        const v = `_v${n}`;
        const wgsl = this.target === 'wgsl';
        this.temps.push(`${wgsl ? 'let' : 'const'} ${v} = ${this.generate(term)};`);
        return wgsl
          ? `select(${node.reducer}(_r${n}, ${v}), ${v}, _i${n} == 0u)`
          : `(_i${n} === 0 ? ${v} : Math.${node.reducer}(_r${n}, ${v}))`;
      }
      const u =
        this.target !== 'wgsl' && type === 'complex'
          ? this.call(node.reducer === 'sum' ? 'add' : 'multiply', [accumulator, term])
          : node.reducer === 'sum'
            ? new SumNode([accumulator, term])
            : new ProductNode([accumulator, term]);
      return this.generate(u);
    });
    const loop = emitReduceLoop({
      target: this.target,
      counted: this.env.alone === undefined,
      ...(node.ann.rate.kind !== 'sample' ? { most: REDUCE_ONCE_MAX } : {}),
      reducer: node.reducer,
      type,
      n,
      start,
      end,
      step,
      body,
      update,
      guards: [...new Set(guards)],
    });
    for (const id of planned) this.tables.delete(id);
    this.temps.push(...loop.lines);
    this.guards.push(...loop.guards);
    return accumulator;
  }

  /**
   * JS (ticket 0980): whether a complex sum or product is accumulated as
   * two numbers, which it is when builtin-complex's `add` or `multiply`
   * (whose formulas `cadd`, `cmul` copy) is the one a call would use.
   */
  private pairedReduce(node: Node<Capable>): boolean {
    return (
      this.target !== 'wgsl' &&
      node.op === 'reduce' &&
      node.ann.type === 'complex' &&
      this.isBuiltin(node.reducer === 'sum' ? 'add' : 'multiply', 2)
    );
  }

  /**
   * A complex `sum`/`prod` on JS as two numbers (tickets 1010, 0980):
   * accumulators `_r<n>$re`, `_r<n>$im`, the term's pair computed in the
   * loop, combined with `cadd`/`cmul`.
   */
  private reducePair(node: ReduceNode): Pair {
    const n = this.loops++;
    const [start, end, step] = node.bounds.map(b => this.generate(this.lower(b)));
    const acc: Pair = { re: numName(`_r${n}$re`), im: numName(`_r${n}$im`) };
    const planned = this.computeBefore(node);
    const { value: update, body } = this.loopScope([[node.symbol, `_k${n}`]], () => {
      this.readTables(node, n);
      const term = this.pair(node.body);
      const v = node.reducer === 'sum' ? cadd(acc, term) : cmul(acc, term);
      // Both parts read the old accumulator: bind them before assigning.
      const p = node.reducer === 'sum' ? v : this.bindPair(v);
      return { re: p.re.code, im: p.im.code };
    });
    const loop = emitReduceLoop({
      target: this.target,
      counted: this.env.alone === undefined,
      ...(node.ann.rate.kind !== 'sample' ? { most: REDUCE_ONCE_MAX } : {}),
      reducer: node.reducer,
      type: 'complex',
      n,
      start,
      end,
      step,
      body,
      update,
      guards: [],
    });
    for (const id of planned) this.tables.delete(id);
    this.temps.push(...loop.lines);
    return acc;
  }

  /** JS (ticket 2641): what gets a temporary however often it is used, since a loop reads it. */
  private readonly named = new Set<Hash>();
  /** JS: by a nested loop's node id, the arrays filled before the loops around it. */
  private readonly tables = new Map<NodeId, { hash: Hash; array: string; node: Node<Capable> }[]>();
  /** The symbols loops bind that each node reads, by id (`boundReads`). */
  private readonly boundReadsOf = new Map<NodeId, ReadonlySet<SymbolId>>();

  /** The symbols `node` reads that a loop outside it binds. */
  private boundReads(node: Node<Capable>): ReadonlySet<SymbolId> {
    const known = this.boundReadsOf.get(node.id);
    if (known) return known;
    const out = new Set<SymbolId>();
    const take = (nodes: readonly Node<Capable>[], own: readonly SymbolId[] = []) => {
      for (const n of nodes) {
        for (const s of this.boundReads(n)) if (!own.includes(s)) out.add(s);
      }
    };
    const inner = this.written(node);
    if (inner === undefined) return out;
    if (inner !== node) take([inner]);
    else if (node.op === 'ref') {
      if (this.program.symbols.get(node.symbol).kind === 'bound') out.add(node.symbol);
    } else if (node.op === 'reduce') {
      take(node.bounds);
      take([node.body], [node.symbol]);
    } else if (node.op === 'flow') {
      take([...node.start, node.time]);
      take(node.field, node.state);
    } else if (node.op === 'iterate') {
      take([...node.start, node.count]);
      const own = node.counter === undefined ? node.state : [...node.state, node.counter];
      take([...node.step, ...(node.done ? [node.done] : [])], own);
    } else take(children(node));
    this.boundReadsOf.set(node.id, out);
    return out;
  }

  /** What is written for `node`: its definition's body, itself, or undefined where it is read from a slot. */
  private written(node: Node<Capable>): Node<Capable> | undefined {
    if (this.env.inputs?.has(node.hash)) return undefined;
    if (this.hoisted(node) !== undefined || this.env.baked?.has(node.hash)) return undefined;
    return this.env.lift?.get(node.hash) ?? this.inlined(node) ?? node;
  }

  /**
   * JS (ticket 2641): before a loop, computes what its steps would compute
   * over again, so each value is computed at the depth of what it reads.
   *
   * - What reads neither the loop's index nor one bound inside it becomes
   *   a temporary here.
   * - What a loop nested in it computes from that loop's own index alone
   *   (`X[m]`, a list's member with its range test) is written to an array
   *   here, one entry a step, and read there (`readTables`). Only where the
   *   nested loop's range is the same at every step of this one.
   *
   * Out of a branch that may not be taken comes only what has no loop and
   * no watched limit: those would spend steps, or report a limit, for a
   * value nobody reads. A trajectory or an orbit keeps its own states and
   * is left where it is. Returns the nested loops it made arrays for.
   */
  private computeBefore(loop: ReduceNode): NodeId[] {
    const planned: NodeId[] = [];
    if (this.target === 'wgsl') return planned;
    const visit = (
      at: Node<Capable>,
      inside: ReadonlySet<SymbolId>,
      branch: boolean,
      seen: Set<NodeId>
    ): void => {
      const node = this.written(at);
      if (node === undefined) return;
      if (node !== at) return visit(node, inside, branch, seen);
      if (node.op === 'literal' || node.op === 'ref' || seen.has(node.id)) return;
      seen.add(node.id);
      if (this.tempOf.has(node.hash) || this.memo.has(node.id)) return;
      if (disjoint(this.boundReads(node), inside) && this.movable(node, branch)) {
        this.named.add(node.hash);
        // A list goes ahead whole, as one array (ticket 2736): the loops of
        // one kernel that read it at their own indexes then read one.
        if (node.op === 'list') this.listArray(node);
        else this.lower(node);
        return;
      }
      if (node.op === 'iterate' || node.op === 'flow') return;
      // Members that are a block of slots are read, not written: only the
      // index is looked at, not each of them in every loop (ticket 2735).
      if (node.op === 'pick' && this.blockOf(node)) {
        return visit(node.terms[0], inside, branch, seen);
      }
      if (node.op !== 'reduce')
        return this.eachOperand(node, branch, (n, b) => visit(n, inside, b, seen));
      for (const b of node.bounds) visit(b, inside, branch, seen);
      // An index bound again hides the one outside: left as written.
      if (inside.has(node.symbol) || this.loopVars.has(node.symbol)) return;
      visit(node.body, new Set([...inside, node.symbol]), branch, new Set());
      const fixed = node.bounds.every(b => disjoint(this.boundReads(b), inside));
      if (!branch && fixed && !this.tables.has(node.id) && this.fillTables(node, inside)) {
        planned.push(node.id);
      }
    };
    visit(loop.body, new Set([loop.symbol]), false, new Set());
    return planned;
  }

  /** `node`'s operands, each with whether it may go unread: a branch of an `if`, or what `and` skips. */
  private eachOperand(
    node: Node<Capable>,
    branch: boolean,
    f: (n: Node<Capable>, branch: boolean) => void
  ): void {
    const choice =
      (node.op === 'pick' && node.terms.length === 3 && node.terms[0].ann.type === 'boolean') ||
      node.op === 'and' ||
      node.op === 'or';
    children(node).forEach((n, k) => f(n, branch || (choice && k > 0)));
  }

  /** Whether `node` may be computed ahead of where it is written: a real number, and cheap if unread. */
  private movable(node: Node<Capable>, branch: boolean): boolean {
    // A list is an array whatever its members are (ticket 2736).
    if (node.op !== 'list' && node.ann.type !== 'real') return false;
    const seen = new Set<NodeId>();
    const fine = (at: Node<Capable>): boolean => {
      const n = this.written(at);
      if (n === undefined || seen.has(n.id)) return true;
      if (n !== at) return fine(n);
      seen.add(n.id);
      if (n.op === 'iterate' || n.op === 'flow') return false;
      const impl = n.ann.impl ?? n.ann.match;
      if (branch && (n.op === 'reduce' || impl?.signature.limit)) return false;
      return children(n).every(fine);
    };
    return fine(node);
  }

  /** Arrays of what `loop` computes from its own index alone. False when there is nothing worth one. */
  private fillTables(loop: ReduceNode, inside: ReadonlySet<SymbolId>): boolean {
    const found = new Map<Hash, Node<Capable>>();
    const visit = (
      at: Node<Capable>,
      outer: ReadonlySet<SymbolId>,
      branch: boolean,
      seen: Set<NodeId>
    ): void => {
      const node = this.written(at);
      if (node === undefined) return;
      if (node !== at) return visit(node, outer, branch, seen);
      if (node.op === 'literal' || node.op === 'ref' || seen.has(node.id)) return;
      seen.add(node.id);
      const reads = this.boundReads(node);
      if (!reads.has(loop.symbol)) return;
      // A list is not an entry of a table (ticket 2736): its members may be.
      if (node.op === 'list') return node.members.forEach(m => visit(m, outer, branch, seen));
      if (disjoint(reads, outer) && this.movable(node, branch)) {
        if (this.worthKeeping(node)) found.set(node.hash, node);
        return;
      }
      if (node.op === 'iterate' || node.op === 'flow') return;
      if (node.op !== 'reduce')
        return this.eachOperand(node, branch, (n, b) => visit(n, outer, b, seen));
      for (const b of node.bounds) visit(b, outer, branch, seen);
      if (node.symbol === loop.symbol) return;
      visit(node.body, new Set([...outer, node.symbol]), branch, new Set());
    };
    visit(loop.body, inside, false, new Set());
    if (found.size === 0) return false;
    const n = this.loops++;
    const [start, end, step] = loop.bounds.map(b => this.generate(this.lower(b)));
    const nodes = [...found.values()];
    const { value: values, body } = this.loopScope([[loop.symbol, `_k${n}`]], () =>
      nodes.map(v => this.generate(this.lower(v)))
    );
    const tables = nodes.map((node, k) => ({ hash: node.hash, array: `_m${n}_${k}`, node }));
    this.temps.push(
      ...emitTables({
        n,
        start,
        end,
        step,
        body,
        ...(loop.ann.rate.kind !== 'sample' ? { most: REDUCE_ONCE_MAX } : {}),
        entries: tables.map(({ array }, k) => ({ array, value: values[k] })),
      })
    );
    this.tables.set(loop.id, tables);
    return true;
  }

  /** Whether a value costs more to compute than to read from an array: more than a product or a sum of names. */
  private worthKeeping(node: Node<Capable>, seen = new Set<NodeId>()): boolean {
    if (seen.has(node.id)) return false;
    seen.add(node.id);
    const n = this.written(node);
    if (n === undefined) return false;
    if (n !== node) return this.worthKeeping(n, seen);
    if (n.op === 'call' || n.op === 'pick' || n.op === 'power' || n.op === 'reduce') return true;
    return children(n).some(c => this.worthKeeping(c, seen));
  }

  /** In a nested loop's body: its entries of the arrays filled before the loops around it. */
  private readTables(loop: ReduceNode, n: number): void {
    for (const { hash, array, node } of this.tables.get(loop.id) ?? []) {
      const name = `_t${this.tempOf.size}`;
      this.tempOf.set(hash, name);
      this.identifier(name, constraintOf(node));
      this.temps.push(`const ${name} = ${array}[_i${n}];`);
    }
  }

  /**
   * Runs `lower` with the index `k` bound to `_k<n>` and the temporaries
   * going to a list of their own (the loop's body). CSE entries, pairs and
   * boxes made in the body are dropped after it, since they live in the
   * loop's block; a loop that shadows an enclosing one's index starts
   * with none.
   */
  private loopScope<T>(
    bound: readonly (readonly [SymbolId, string])[],
    lower: () => T
  ): { value: T; body: string[]; guards: string[] } {
    // Each map is put back by undoing what the body changed (ticket 2735),
    // not by copying it before and after: a kernel of n loops copied its
    // temporaries n times.
    const scoped = [
      this.tempOf,
      this.memo,
      this.pairOf,
      this.boxOf,
      this.boxedSlots,
      this.iterates,
      this.flows,
      this.orbits,
    ];
    const marks = scoped.map(m => m.mark());
    const outer = this.temps;
    const mark = this.guards.length;
    const shadowed = bound.map(([symbol]) => this.loopVars.get(symbol));
    if (shadowed.some(x => x !== undefined)) {
      this.tempOf.clear();
      this.memo.clear();
      this.pairOf.clear();
      this.boxOf.clear();
      this.iterates.clear();
      this.orbits.clear();
    }
    this.temps = [];
    for (const [symbol, name] of bound) this.loopVars.set(symbol, name);
    const value = lower();
    const body = this.temps;
    const guards = this.guards.splice(mark);

    this.temps = outer;
    scoped.forEach((m, k) => m.rollback(marks[k]));
    bound.forEach(([symbol], k) => {
      const was = shadowed[k];
      if (was !== undefined) this.loopVars.set(symbol, was);
      else this.loopVars.delete(symbol);
    });
    return { value, body, guards };
  }

  /**
   * The node is computed over ℂ from real terms only (`impl` is a complex
   * signature, every term is real-typed), which codegen cannot see from
   * the terms: ticket 0211. With a complex term, codegen's own operand
   * typing already picks the complex signature.
   */
  private promoted(node: Node<Capable>): boolean {
    const impl = node.ann.impl ?? node.ann.match;
    if (!impl || !impl.signature.argTypes.some(t => t === 'complex')) return false;
    return children(node).every(k => k.ann.type === 'real');
  }

  /** A call to `impl`'s signature, whatever its arguments' own types (ticket 0211). */
  private dispatched(ast: CallExpressionNode, node: Node<Capable>): AST {
    const impl = node.ann.impl ?? node.ann.match;
    if (impl && this.promoted(node)) ast.dispatch = impl.signature.argTypes as NumericType[];
    return ast;
  }

  /**
   * D30 P3 (ticket 0211): each argument the node reads in ℝ
   * (`Typed.project`) that is still complex-typed becomes its real part
   * where it is real by the per-sample test. On JS that is `NaN`
   * elsewhere; on WGSL the test is a guard.
   */
  private project(node: Node<Capable>, kids: readonly Node<Capable>[], asts: AST[]): AST[] {
    const project = node.ann.project;
    if (!project) return asts;
    return asts.map((ast, i) => {
      if (!project.includes(i) || kids[i].ann.type !== 'complex') return ast;
      const w = this.temp(this.generate(ast), unboundedConstraint());
      if (this.target === 'wgsl') {
        const tau = REALNESS_TOLERANCE.wgsl;
        this.guards.push(
          `(abs(${w}.y) <= ${tau} * abs(${w}.x) && abs(${w}.x) < ${NOT_DRAWN_WGSL})`
        );
        return this.identifier(this.tempName(`${w}.x`), REAL);
      }
      return this.identifier(this.tempName(jsRealSample(w)), REAL);
    });
  }

  /**
   * WGSL (D30 §6, ticket 0211): an ℝ⊥ node (or a real-only function, P3)
   * whose real signature declares a real domain its arguments may leave
   * runs the real algorithm, whose value off the domain is indeterminate
   * in WGSL where JS gives `NaN`. Its in-domain test,
   * over its arguments (each held in a temporary), goes into `guards`.
   */
  private guard(node: Node<Capable>, kids: readonly Node<Capable>[], asts: AST[]): AST[] {
    // A real-only function off its domain (`asin(2)`, D30 P3) is `NaN` on
    // JS; on WGSL it is guarded the same way.
    if (this.target !== 'wgsl' || (node.ann.mode !== 'real-or-nan' && node.ann.mode !== 'real')) {
      return asts;
    }
    const domain = node.ann.impl?.signature.realDomain;
    if (!domain) return asts;
    const constraints = kids.map(k => k.ann.constraint ?? REAL);
    if (realDomainStatus(domain, constraints) === 'inside') return asts;
    const names = asts.map((ast, i) => {
      const code = this.generate(ast);
      return /^[\w.]+$/.test(code) ? code : this.temp(code, constraintOf(kids[i]));
    });
    const test = realDomainGuard(domain, 'wgsl', names);
    if (test === null) return asts;
    this.guards.push(test);
    return names.map((name, i) =>
      name === this.generate(asts[i]) ? asts[i] : this.identifier(name, constraintOf(kids[i]))
    );
  }

  /** A derived slot's subtree has an ℝ⊥ node, or another that may be NaN: its value may be NaN. */
  private mayBeNotReal(id: SlotId): boolean {
    const source = slotIndex(this.plan).byId.get(id)?.source;
    if (source?.kind !== 'derived') return false;
    const seen = new Set<NodeId>();
    const visit = (n: Node<Capable>): boolean => {
      if (seen.has(n.id)) return false;
      seen.add(n.id);
      if (n.ann.mode === 'real-or-nan') return true;
      // A missing last value of `if` has no value (D45 B2); a pick by a
      // condition is otherwise one of its members, read below.
      if (n.origin.missing) return true;
      // A member read off its list's indices, or `min`/`max` of no
      // members, is NaN (ticket 1372).
      const conditional = n.op === 'pick' && n.terms[0].ann.type === 'boolean';
      if (
        (n.op === 'pick' && !conditional) ||
        (n.op === 'reduce' && (n.reducer === 'min' || n.reducer === 'max')) ||
        // A loop past its cap, or a state that left a step's domain (ticket 2160).
        n.op === 'iterate'
      ) {
        return true;
      }
      const body = this.inlined(n);
      return body ? visit(body) : children(n).some(visit);
    };
    return visit(this.program.node(source.node));
  }

  /** A fresh temporary holding `code`; returns its name. */
  private temp(code: string, constraint: Constraint | undefined): string {
    const name = `_g${this.scratch++}`;
    this.temps.push(this.target === 'wgsl' ? `let ${name} = ${code};` : `const ${name} = ${code};`);
    this.identifier(name, constraint);
    return name;
  }

  /**
   * WGSL (ticket 2443): `z` when `node` is `abs(z)` of a complex `z`,
   * builtin-complex's, computed here (not a slot, a table, a lifted pick
   * or a temporary another reader shares).
   */
  private modulusOf(node: Node<Capable>): Node<Capable> | undefined {
    if (this.target !== 'wgsl' || node.op !== 'call' || node.args.length !== 1) return undefined;
    if (node.ann.type !== 'real' || node.args[0].ann.type !== 'complex') return undefined;
    if (this.program.symbols.get(node.fn).name !== 'abs' || !this.isBuiltin('abs', 1)) {
      return undefined;
    }
    if (
      this.hoisted(node) !== undefined ||
      this.env.baked?.has(node.hash) ||
      this.env.inputs?.has(node.hash) ||
      this.env.lift?.has(node.hash) ||
      this.tempOf.has(node.hash)
    ) {
      return undefined;
    }
    return node.args[0];
  }

  /**
   * WGSL (ticket 2443): `abs(z)` ordered against a literal `c` in
   * `[MODULUS_LITERAL_MIN, MODULUS_LITERAL_MAX]` (`abs(w) > 16`, an escape
   * test) is `length(z)`, not `cabs(z)`. `cabs` scales by the larger part
   * (a branch and two divisions), so that |z| does not overflow past
   * 1.8e19 or underflow below 1e-19; per step of an escape-time loop it
   * cost more than the step (on SwiftShader, julia-set's loop ran 1.7×
   * slower). `length` overflows or underflows only where |z| is far from
   * `c`, so the comparison's answer is the same, and an infinite part,
   * which makes `cabs` NaN, compares as infinite.
   */
  private modulusAgainst(side: Node<Capable>, other: Node<Capable>): AST | undefined {
    if (other.op !== 'literal' || typeof other.value !== 'number') return undefined;
    const c = Math.abs(other.value);
    if (!(c >= MODULUS_LITERAL_MIN && c <= MODULUS_LITERAL_MAX)) return undefined;
    const z = this.modulusOf(side);
    if (!z) return undefined;
    const name = this.temp(`length(${this.generate(this.lower(z))})`, side.ann.constraint);
    return this.identifier(name, side.ann.constraint);
  }

  /**
   * WGSL (ticket 2443): `abs(z)^2` of a complex `z` is `dot(z, z)`, as
   * exact as `cabs(z)` squared and as far from overflow (the sum of the
   * squares overflows only where its square root squared does), without
   * `cabs`'s scaling.
   */
  private modulusSquared(node: Extract<Node<Capable>, { op: 'power' }>): AST | undefined {
    if (node.terms.length !== 2 || integerExponent(node.terms[1]) !== 2) return undefined;
    if (node.ann.type !== 'real') return undefined;
    const z = this.modulusOf(node.terms[0]);
    if (!z) return undefined;
    const w = this.temp(this.generate(this.lower(z)), unboundedConstraint());
    const name = this.temp(`dot(${w}, ${w})`, node.ann.constraint);
    return this.identifier(name, node.ann.constraint);
  }

  /** A fresh temporary holding the expression `code`; returns its name. */
  private tempName(code: string): string {
    return this.temp(code, REAL);
  }

  /** A boolean temporary holding `code`, as an identifier. */
  private flag(code: string): AST {
    const name = `_g${this.scratch++}`;
    this.temps.push(`let ${name} = ${code};`);
    return new IdentifierNode(name);
  }

  /** JS arithmetic cannot take `{ re, im }`: with a complex operand, call the registry op. */
  private arithmetic(
    node: Extract<Node<Capable>, { op: 'sum' | 'product' }>,
    op: 'add' | 'multiply',
    raw: (terms: AST[]) => AST
  ): AST {
    const terms = node.terms;
    // A term read in ℝ (`project`, a ℂ definition in an ℝ cell, ticket
    // 0212) is real once projected.
    const lowered = this.project(
      node,
      terms,
      terms.map(t => this.lower(t))
    );
    if (!this.jsComplex(terms, node)) return raw(lowered);
    return lowered.reduce((acc, t) => this.call(op, [acc, t]));
  }

  /** On JS, some term is complex (and not read in ℝ by `node`'s `project`). */
  private jsComplex(terms: readonly Node<Capable>[], node?: Node<Capable>): boolean {
    const project = node?.ann.project ?? [];
    return (
      this.target !== 'wgsl' &&
      terms.some((t, i) => t.ann.type === 'complex' && !project.includes(i))
    );
  }

  /**
   * Two values compared in ℂ, part by part, as a boolean: equal (or, with
   * `negate`, unequal) where both the real and the imaginary parts are.
   * A real side is the complex value with imaginary part 0.
   */
  private complexEquality(kids: readonly Node<Capable>[], negate: boolean): AST {
    if (this.target === 'wgsl') {
      const [a, b] = kids.map(k => {
        const code = this.generate(this.lower(k));
        return k.ann.type === 'complex' ? code : `vec2<f32>(${code}, 0.0)`;
      });
      return this.flag(negate ? `any((${a}) != (${b}))` : `all((${a}) == (${b}))`);
    }
    const [a, b] = kids.map(k => this.pair(k));
    const same = `(${term(a.re)} === ${term(b.re)} && ${term(a.im)} === ${term(b.im)})`;
    return this.flag(negate ? `!${same}` : same);
  }

  private call(name: string, args: AST[]): CallExpressionNode {
    return new CallExpressionNode(new IdentifierNode(name), args);
  }

  private ref(node: Extract<Node<Capable>, { op: 'ref' }>): AST {
    const body = this.inlined(node);
    if (body) return this.lower(body);
    const s = this.program.symbols.get(node.symbol);
    switch (s.kind) {
      case 'axis':
      case 'bound': {
        // A sum's index (D53 §6) is its loop's variable.
        const loop = this.loopVars.get(node.symbol);
        if (loop !== undefined) return this.identifier(loop, node.ann.constraint ?? REAL);
        // A family's parameter (ticket 1346): its stage writes it per member.
        const member = this.slotOfSymbol.get(node.symbol);
        if (member !== undefined) return this.slot(member);
        // A set's parameter is read like an axis, by its kernel argument.
        const name = this.env.axis(node.symbol);
        if (name === undefined) throw new Error(`this stage cannot read the ${s.kind} ${s.name}`);
        return this.identifier(name, REAL);
      }
      case 'definition': {
        if (node.symbol === this.env.point) return this.identifier('p', unboundedConstraint());
        const input = this.env.alone?.complex(node.symbol);
        if (input !== undefined) return this.identifier(input, unboundedConstraint());
        if (this.readsDrawn(node.symbol)) return this.drawnValue(node);
        const slot = this.slotOfSymbol.get(node.symbol);
        if (slot === undefined) throw new Error(`the slider ${s.name} has no uniform slot`);
        return this.slot(slot);
      }
      case 'host':
      case 'fit': {
        // A fitted number (ticket 1982) is a uniform, as a host value is.
        const slot = this.slotOfSymbol.get(node.symbol);
        if (slot === undefined) throw new Error(`${s.name} has no uniform slot`);
        return this.slot(slot);
      }
      case 'library-constant': {
        const v = s.value;
        if (typeof v === 'boolean') return createBooleanNode(v);
        if (typeof v === 'number') return createRealNode(v);
        return createComplexNode(v.re, v.im);
      }
      default:
        throw new Error(`cannot generate code for ${s.kind} ${s.name}`);
    }
  }

  /**
   * `value` (D40 C5, ticket 1313): the drawing's own value at the sample,
   * as this kernel reads it: an explicit curve's `$v` (`env.axis`), or the
   * field's value function, called once per function (`env.drawn`).
   */
  private drawnValue(node: Extract<Node<Capable>, { op: 'ref' }>): AST {
    const name = this.env.axis(node.symbol);
    if (name !== undefined) return this.identifier(name, constraintOf(node));
    const drawn = this.env.drawn;
    if (drawn === undefined) throw new Error(`this stage cannot read ${node.symbol}`);
    if (!this.drawnRead) {
      this.drawnRead = true;
      const read = drawn.vector && node.ann.type !== 'complex' ? `${drawn.read}.x` : drawn.read;
      this.temps.push(`let ${DRAWN_VALUE} = ${read};`);
    }
    return this.identifier(DRAWN_VALUE, constraintOf(node));
  }
  private drawnRead = false;

  /** Whether this kernel reads `symbol`, a drawn value, from the drawing. */
  private readsDrawn(symbol: SymbolId): boolean {
    const s = this.program.symbols.get(symbol);
    if (s.kind !== 'definition' || !s.drawn) return false;
    return this.env.axis(symbol) !== undefined || this.env.drawn?.symbol === symbol;
  }

  /** A baked subtree: one `let` per table, read wherever the subtree occurs. */
  private bakedValue(node: Node<Capable>, lookup: string): AST {
    let name = this.bakeOf.get(node.hash);
    if (name === undefined) {
      name = `_b${this.bakeOf.size}`;
      this.bakeOf.set(node.hash, name);
      this.temps.push(`let ${name} = ${lookup};`);
    }
    return this.identifier(name, constraintOf(node));
  }

  private slot(id: SlotId): AST {
    this.slotsRead.add(id);
    const complex = slotType(this.plan, id) === 'complex';
    const name = this.target === 'wgsl' ? `U.${this.env.slotNames?.get(id) ?? id}` : id;
    // JS (ticket 0980): a complex slot is read as its two parts; a call
    // that takes it boxed gets one box per kernel.
    if (this.target !== 'wgsl' && complex && !this.boxedSlots.has(id)) {
      this.boxedSlots.set(id, true);
      this.temps.push(`const ${id} = { re: ${slotPart(id, 're')}, im: ${slotPart(id, 'im')} };`);
    }
    // A derived slot computed in ℝ⊥ may be NaN (D30 §6, ticket 0211). The
    // evaluator writes NaN to the GPU as the not-drawn marker, never as
    // NaN; the field draws nothing while the slot holds it.
    if (this.target === 'wgsl' && !complex && this.mayBeNotReal(id)) {
      this.guards.push(`(abs(${name}) < ${NOT_DRAWN_WGSL})`);
    }
    return this.identifier(name, complex ? unboundedConstraint() : REAL);
  }

  // -------------------------------------------------------------------------
  // JS: complex values as two numbers (ticket 0980)

  /**
   * The inline form `node` is computed with on JS, if it has one: a sum or
   * product with a complex term, an integer power of a complex base, or
   * `conj`, `abs`, `arg`, `re`, `im` of a complex argument, each only when
   * the registry would call builtin-complex's own helper for it (a
   * library's override keeps its call).
   */
  private inlineKind(node: Node<Capable>): InlineKind | undefined {
    if (this.target === 'wgsl') return undefined;
    const project = node.ann.project ?? [];
    switch (node.op) {
      case 'sum':
        return this.jsComplex(node.terms, node) && this.isBuiltin('add', 2) ? 'sum' : undefined;
      case 'product':
        return this.jsComplex(node.terms, node) && this.isBuiltin('multiply', 2)
          ? 'product'
          : undefined;
      case 'power': {
        if (node.terms.length !== 2 || project.length > 0) return undefined;
        const [base, exponent] = node.terms;
        if (base.ann.type !== 'complex' || integerExponent(exponent) === undefined)
          return undefined;
        return this.isBuiltin('pow', 2) ? 'power' : undefined;
      }
      case 'call': {
        if (node.args.length !== 1 || project.length > 0) return undefined;
        if (node.args[0].ann.type !== 'complex') return undefined;
        const fn = this.program.symbols.get(node.fn).name;
        if (!INLINE_CALLS.has(fn as InlineKind)) return undefined;
        return this.isBuiltin(fn, 1) ? (fn as InlineKind) : undefined;
      }
      default:
        return undefined;
    }
  }

  /** A complex root computed inline, through the definitions it names. */
  private inlineRoot(root: Node<Capable>): boolean {
    if (root.ann.type !== 'complex' || this.hoisted(root) !== undefined) return false;
    let node = root;
    for (let body = this.inlined(node); body; body = this.inlined(node)) {
      node = body;
      if (this.hoisted(node) !== undefined) return false;
    }
    return this.inlineKind(node) !== undefined || this.pairedReduce(node);
  }

  private isBuiltin(op: string, arity: number): boolean {
    const key = `${op}/${arity}`;
    let known = this.builtin.get(key);
    if (known === undefined) {
      known = builtinComplexOwns(this.ctx.registry, op, arity);
      this.builtin.set(key, known);
    }
    return known;
  }

  /**
   * `node`'s value as two numbers. A real value is `(x, 0)`, as
   * `asComplex` makes it; a value with no inline form is the call's
   * result, unboxed.
   */
  private pair(node: Node<Capable>): Pair {
    const slot = this.hoisted(node);
    if (slot !== undefined) return this.slotPair(slot);
    const known = this.pairOf.get(node.hash);
    if (known) return known;
    const body = this.inlined(node);
    if (body) return this.pair(body);
    let p: Pair;
    const constant = constantOf(node, this.program);
    const refSlot = node.op === 'ref' ? this.slotOfSymbol.get(node.symbol) : undefined;
    const kind = this.inlineKind(node);
    if (constant !== undefined) {
      p =
        typeof constant === 'number'
          ? { re: lit(constant), im: ZERO }
          : { re: lit(constant.re), im: lit(constant.im) };
    } else if (refSlot !== undefined) {
      p = this.slotPair(refSlot);
    } else if (node.op === 'reduce' && this.pairedReduce(node)) {
      p = this.reducePair(node);
    } else if (kind) {
      const v = this.compute(node, kind);
      // A real value computed in ℂ is its real part (`re(…)` in `lower`).
      p = node.ann.type === 'complex' ? this.bindPair(v) : { re: this.bindNum(v.re), im: ZERO };
    } else if (node.ann.type === 'complex') {
      p = this.unbox(this.generate(this.lower(node)));
    } else {
      p = { re: this.realNum(node), im: ZERO };
    }
    this.pairOf.set(node.hash, p);
    return p;
  }

  private slotPair(id: SlotId): Pair {
    this.slotsRead.add(id);
    return slotType(this.plan, id) === 'complex'
      ? { re: numName(slotPart(id, 're')), im: numName(slotPart(id, 'im')) }
      : { re: numName(id), im: ZERO };
  }

  /** The arithmetic of an inline node, on its operands' pairs. */
  private compute(node: Node<Capable>, kind: InlineKind): Pair {
    switch (kind) {
      case 'sum':
      case 'product': {
        const terms = (node as Extract<Node<Capable>, { op: 'sum' | 'product' }>).terms;
        const project = node.ann.project ?? [];
        // As `arithmetic`: a term read in ℝ is real once projected, and the
        // terms are combined left to right, two reals with the real
        // operator, else with the complex one.
        const operands = terms.map((t, i) =>
          project.includes(i) && t.ann.type === 'complex'
            ? { pair: { re: this.projected(t), im: ZERO }, real: true }
            : { pair: this.pair(t), real: t.ann.type !== 'complex' }
        );
        let acc = operands[0];
        for (const t of operands.slice(1)) {
          if (acc.real && t.real) {
            const v = kind === 'sum' ? add(acc.pair.re, t.pair.re) : mul(acc.pair.re, t.pair.re);
            acc = { pair: { re: this.bindNum(v), im: ZERO }, real: true };
          } else {
            const v = kind === 'sum' ? cadd(acc.pair, t.pair) : cmul(acc.pair, t.pair);
            acc = { pair: this.bindPair(v), real: false };
          }
        }
        return acc.pair;
      }
      case 'power': {
        const [base, exponent] = (node as Extract<Node<Capable>, { op: 'power' }>).terms;
        return this.integerPower(this.pair(base), integerExponent(exponent)!);
      }
      case 'conj':
        return cconj(this.pair(this.argOf(node)));
      case 'abs':
        return { re: cabs(this.pair(this.argOf(node)), n => this.bindNum(n)), im: ZERO };
      case 'arg':
        return { re: carg(this.pair(this.argOf(node))), im: ZERO };
      case 're':
        return { re: this.pair(this.argOf(node)).re, im: ZERO };
      case 'im':
        return { re: this.pair(this.argOf(node)).im, im: ZERO };
    }
  }

  private argOf(node: Node<Capable>): Node<Capable> {
    return (node as Extract<Node<Capable>, { op: 'call' }>).args[0];
  }

  /**
   * `cpow(z, n)` for an integer `n`, `|n| ≤ 64`, step for step: `z^0` is
   * 1; `0^n` is 0 for `n > 0` and `∞` for `n < 0`; else binary
   * exponentiation from `(1, 0)` with `cmul`, and `complex-functions`'
   * `cinv` for a negative `n`.
   */
  private integerPower(z: Pair, n: number): Pair {
    if (n === 0) return { re: ONE, im: ZERO };
    let m = Math.abs(n);
    let base = z;
    let acc: Pair = { re: ONE, im: ZERO };
    while (m > 0) {
      if (m & 1) acc = this.bindPair(cmul(acc, base));
      m >>= 1;
      if (m > 0) base = this.bindPair(cmul(base, base));
    }
    if (n < 0) {
      acc = this.inverse(acc);
    }
    const atZero: Pair = n > 0 ? { re: ZERO, im: ZERO } : { re: lit(Infinity), im: ZERO };
    if (z.re.lit !== undefined && z.im.lit !== undefined) {
      return z.re.lit === 0 && z.im.lit === 0 ? atZero : acc;
    }
    const zero = this.bindCode(`${term(z.re)} === 0 && ${term(z.im)} === 0`);
    return {
      re: { code: `${zero} ? ${atZero.re.code} : ${term(acc.re)}` },
      im: { code: `${zero} ? ${atZero.im.code} : ${term(acc.im)}` },
    };
  }

  /** `cinv` (`complex-functions.ts`) on a pair, the same operations inline (ticket 2594). */
  private inverse(a: Pair): Pair {
    if (a.re.lit !== undefined && a.im.lit !== undefined) {
      const { re, im } = cinv({ re: a.re.lit, im: a.im.lit });
      return { re: lit(re), im: lit(im) };
    }
    const d = this.bindNum(add(mul(a.re, a.re), mul(a.im, a.im)));
    const inRange = this.bindCode(`${term(d)} >= ${MODULUS_FAST_MIN} && ${term(d)} < Infinity`);
    const h = `Math.hypot(${a.re.code}, ${a.im.code})`;
    const part = (n: Num): Num => ({
      code: `${inRange} ? ${term(n)} / ${term(d)} : ${term(n)} / ${h} / ${h}`,
    });
    return this.bindPair({ re: part(a.re), im: part(neg(a.im)) });
  }

  /** A complex operand read in ℝ (D30 P3): its real part where it is real, else `NaN`. */
  private projected(node: Node<Capable>): Num {
    if (this.inlineKind(node) && this.hoisted(node) === undefined) {
      return numName(this.bindCode(realSample(this.pair(node), REALNESS_TOLERANCE.js)));
    }
    const w = this.temp(this.generate(this.lower(node)), unboundedConstraint());
    return numName(this.tempName(jsRealSample(w)));
  }

  /** A real node's code as an operand, held in a temporary unless it is a name. */
  private realNum(node: Node<Capable>): Num {
    const code = this.generate(this.lower(node));
    return /^[\w$]+$/.test(code) ? numName(code) : numName(this.temp(code, constraintOf(node)));
  }

  /** A call's result as two numbers (it may be a plain number). */
  private unbox(code: string): Pair {
    const g = /^[\w$]+$/.test(code) ? code : this.temp(code, unboundedConstraint());
    return {
      re: numName(this.bindCode(`typeof ${g} === 'number' ? ${g} : ${g}.re`)),
      im: numName(this.bindCode(`typeof ${g} === 'number' ? 0 : ${g}.im`)),
    };
  }

  private bindPair(p: Pair): Pair {
    return { re: this.bindNum(p.re), im: this.bindNum(p.im) };
  }

  private bindNum(n: Num): Num {
    return isSimple(n) ? n : numName(this.bindCode(n.code));
  }

  /** A fresh `const` holding `code`; returns its name. */
  private bindCode(code: string): string {
    const name = `_c${this.scratch++}`;
    this.temps.push(`const ${name} = ${code};`);
    return name;
  }

  /** A complex pair boxed for a call (one box per value). */
  private box(node: Node<Capable>, p: Pair): AST {
    let name = this.boxOf.get(node.hash);
    if (name === undefined) {
      name = this.bindCode(`{ re: ${p.re.code}, im: ${p.im.code} }`);
      this.boxOf.set(node.hash, name);
    }
    return this.identifier(name, constraintOf(node));
  }

  /** A real inline value as an identifier the generators can read. */
  private realValue(n: Num, node: Node<Capable>): AST {
    const name = n.lit === undefined && isSimple(n) ? n.code : this.bindCode(n.code);
    return this.identifier(name, constraintOf(node));
  }

  private identifier(name: string, constraint: Constraint | undefined): AST {
    if (constraint) this.constraints.set(name, constraint);
    else this.constraints.delete(name);
    return new IdentifierNode(name);
  }

  private generate(ast: AST): string {
    const result = codegen(ast, {
      target: this.target,
      registry: this.ctx.registry,
      constraints: this.constraints,
    });
    for (const [name, body] of result.helpers) {
      if (!this.helpers.has(name)) this.helpers.set(name, body);
    }
    return result.code;
  }
}

/** The operations the JS target writes inline on complex values (ticket 0980). */
type InlineKind = 'sum' | 'product' | 'power' | 'conj' | 'abs' | 'arg' | 're' | 'im';
const INLINE_CALLS = new Set<InlineKind>(['conj', 'abs', 'arg', 're', 'im']);

/**
 * The literals `abs(z)` of a complex `z` is compared with as `length(z)`
 * on WGSL (ticket 2443): where `c` is between them, `|z|`'s square
 * overflows or underflows f32 only far from `c`.
 */
const MODULUS_LITERAL_MIN = 1e-15;
const MODULUS_LITERAL_MAX = 1e15;

/** The integer `cpow` takes by repeated multiplication, when `node` is one. */
function integerExponent(node: Node<Capable>): number | undefined {
  if (node.op !== 'literal') return undefined;
  const v = node.value;
  const n = typeof v === 'number' ? v : typeof v === 'object' && v.im === 0 ? v.re : undefined;
  return n !== undefined && Number.isInteger(n) && Math.abs(n) <= CPOW_MAX_INTEGER ? n : undefined;
}

/** A literal's or a library constant's number, if `node` is one. */
function constantOf(
  node: Node<Capable>,
  program: DrawnProgram
): number | { re: number; im: number } | undefined {
  if (node.op === 'literal') return typeof node.value === 'boolean' ? undefined : node.value;
  if (node.op !== 'ref') return undefined;
  const s = program.symbols.get(node.symbol);
  if (s.kind !== 'library-constant' || typeof s.value === 'boolean') return undefined;
  return s.value;
}

/**
 * Whether the registry's all-complex signature of `op` is builtin-complex's
 * own, whose formulas the inline forms copy (ticket 0980).
 */
function builtinComplexOwns(registry: OperationRegistry, op: string, arity: number): boolean {
  const signature = registry.findSignature(op, Array<string>(arity).fill('complex'));
  if (!signature) return false;
  const library = registry.getLibraries().find(l => l.name === BUILTIN_COMPLEX);
  return library?.operations.some(o => o.name === op && o.signatures.includes(signature)) ?? false;
}

const BUILTIN_COMPLEX = 'builtin-complex';

/** WGSL: guards joined by `&&`, each once (ticket 2091: a shared subtree's guard is pushed where each reader is). */
export function conjunction(guards: readonly string[]): string {
  return [...new Set(guards)].join(' && ');
}

/** A numeric literal with no value (D45 B2): `NaN`, or a complex one with a `NaN` part. */
function noValueLiteral(node: Node<Capable>): boolean {
  if (node.op !== 'literal') return false;
  const v = node.value;
  if (typeof v === 'number') return Number.isNaN(v);
  if (typeof v === 'boolean') return false;
  return Number.isNaN(v.re) || Number.isNaN(v.im);
}

/** Puts `saved`'s entries back in `map`, dropping the rest. */
/** The type phase's rule: a component of the state is complex where its start or its step is. */
function iterateComplex(node: IterateNode<Capable>): boolean[] {
  return node.state.map(
    (_, k) => node.start[k].ann.type === 'complex' || node.step[k].ann.type === 'complex'
  );
}

/**
 * A map whose changes since a mark can be undone (`Lowerer.loopScope`,
 * ticket 2735): the cost of a scope is what its body changed, not the size
 * of the map. Entries keep their order, which names read (`_t<size>`).
 */
class ScopedMap<K, V> extends Map<K, V> {
  /** What each change since the outermost mark replaced: one entry, or all of them for a `clear`. */
  private undo: ({ key: K; had: boolean; was: V | undefined } | { all: [K, V][] })[] = [];
  private marks = 0;

  /** Starts keeping what changes; `rollback` of the number returned undoes it. */
  mark(): number {
    this.marks++;
    return this.undo.length;
  }

  rollback(mark: number): void {
    this.marks--;
    for (let i = this.undo.length - 1; i >= mark; i--) {
      const u = this.undo[i];
      if ('all' in u) {
        super.clear();
        for (const [k, v] of u.all) super.set(k, v);
      } else if (u.had) super.set(u.key, u.was as V);
      else super.delete(u.key);
    }
    this.undo.length = mark;
  }

  override set(key: K, value: V): this {
    // `Map`'s constructor has not set the fields yet.
    if (this.marks > 0) this.undo.push({ key, had: super.has(key), was: super.get(key) });
    return super.set(key, value);
  }

  override delete(key: K): boolean {
    if (this.marks > 0 && super.has(key)) this.undo.push({ key, had: true, was: super.get(key) });
    return super.delete(key);
  }

  override clear(): void {
    if (this.marks > 0 && this.size > 0) this.undo.push({ all: [...this] });
    super.clear();
  }
}

/** A temporary's constraint: its node's, or the widest for its type. */
/**
 * WGSL: `select(gFalse, gTrue, c)`, the flag of a conditional (D45 B5),
 * written without `select` where a side is the literal `true` or `false`.
 */
function chooseFlag(gFalse: string, gTrue: string, c: string): string {
  const literal = (g: string) => g === 'true' || g === 'false';
  if (gFalse === gTrue) return gFalse;
  if (literal(gFalse) && literal(gTrue)) {
    return gTrue === 'true' ? c : `!${c}`;
  }
  if (gFalse === 'false') return `(${c} && (${gTrue}))`;
  if (gFalse === 'true') return `(!${c} || (${gTrue}))`;
  if (gTrue === 'false') return `(!${c} && (${gFalse}))`;
  if (gTrue === 'true') return `(${c} || (${gFalse}))`;
  return `select(${gFalse}, ${gTrue}, ${c})`;
}

function constraintOf(node: Node<Capable>): Constraint | undefined {
  if (node.ann.type === 'boolean') return undefined;
  if (node.ann.constraint) return node.ann.constraint;
  return node.ann.type === 'complex' ? unboundedConstraint() : REAL;
}

/** Whether no symbol of `a` is in `b`. */
function disjoint(a: ReadonlySet<SymbolId>, b: ReadonlySet<SymbolId>): boolean {
  for (const s of a) if (b.has(s)) return false;
  return true;
}
