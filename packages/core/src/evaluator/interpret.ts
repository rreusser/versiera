/**
 * A plan run with no generated code: kernels that walk the folded IR
 * (ticket 2827). `@versiera/core/safe` computes with them, and tests hold
 * the generated kernels to them.
 *
 * SECURITY: nothing this module imports may make a function from a string.
 */

import type { Capable } from '../analysis/capability.js';
import type { DrawnProgram } from '../analysis/drawable.js';
import type { CompileContext } from '../analysis/input.js';
import type { Node, NodeId } from '../analysis/ir.js';
import { callArguments, children, listMisplaced, pickCount, pickList } from '../analysis/ir.js';
import type { Plan, SlotId, StageId } from '../analysis/plan.js';
import { sweepComponents } from '../analysis/plan.js';
import { partiallyDefined, realSample } from '../analysis/realness.js';
import { slotLayout } from '../analysis/slot-layout.js';
import { readsTime, uniformDepsOf } from '../analysis/slot-reads.js';
import type { Lift, Presence } from '../analysis/lift.js';
import { liftOf } from '../analysis/lift.js';
import type { SymbolId } from '../analysis/symbols.js';
import { drawnValueId } from '../analysis/symbols.js';
import { REDUCE_MAX, REDUCE_ONCE_MAX, reduceCount, stepCount } from '../analysis/type.js';
import type { NumericType } from '@versiera/mathlib';
import { flowState } from './flow-value.js';
import type { StageKernel, StageKernels } from './kernels.js';
import type { StepCounter } from './steps.js';

type Complex = { re: number; im: number };
type Value = number | Complex | boolean;

/**
 * Kernels that interpret the folded IR directly. `program` is the folded
 * program the plan's node ids refer to (`analyzeAndPlan(...).value.program`).
 *
 * Inside a sampling stage a hoisted node reads its slot, the stage's axis
 * reads `t`, and a ref to a non-slider definition evaluates its body. A
 * `cpu-uniforms` stage evaluates each derived slot's expression from the
 * slider and host slots under it.
 */
export function referenceKernels(
  plan: Plan,
  program: DrawnProgram,
  ctx: Pick<CompileContext, 'registry'>,
  /** What the loops count their steps in, as the generated ones do (ticket 2599); uncounted without one. */
  steps?: StepCounter
): StageKernels {
  /** Whether a loop of `n` steps may start; what it takes is spent. */
  const maySpend = (n: number): boolean => {
    if (!steps) return true;
    if (steps.left <= 0) return false;
    if ((steps.left -= n) <= 0) steps.end(n);
    return true;
  };
  const { symbols } = program;
  const { offsets } = slotLayout(plan);
  const slotType = new Map(plan.slots.map(s => [s.id, s.type]));
  const symbolSlot = new Map<SymbolId, SlotId>();
  for (const slot of plan.slots) {
    if (slot.source.kind !== 'derived') symbolSlot.set(slot.source.symbol, slot.id);
  }

  const typeOf = (v: Value): NumericType =>
    typeof v === 'number' ? 'real' : typeof v === 'boolean' ? 'boolean' : 'complex';
  /**
   * The registry operation for `args`. A node computed over ℂ from real
   * arguments (`sqrt(x)` where `x` may be negative, ticket 0211) passes its
   * chosen signature's types, so the real arguments are promoted.
   */
  const call = (name: string, args: readonly Value[], types?: readonly string[]): Value => {
    const op = ctx.registry.findOperation(
      name,
      (types as NumericType[] | undefined) ?? args.map(typeOf)
    );
    if (!op) return NaN;
    const r: unknown = op.evaluate(...args);
    if (typeof r === 'number' || typeof r === 'boolean') return r;
    if (r && typeof r === 'object' && typeof (r as Complex).re === 'number') {
      return { re: (r as Complex).re, im: (r as Complex).im };
    }
    return NaN;
  };
  const read = (slot: SlotId, u: Float64Array): Value => {
    const o = offsets[slot];
    return slotType.get(slot) === 'complex' ? { re: u[o], im: u[o + 1] } : u[o];
  };

  interface Env {
    u: Float64Array;
    axis?: SymbolId;
    t: number;
    /** A plane stage's second axis and its value. */
    axis2?: SymbolId;
    t2?: number;
    /** An explicit curve's drawn value, `value` (D40 C5, ticket 1313): read as `t2`. */
    drawn?: SymbolId;
    /**
     * Definitions already computed at this point, outside every loop: a
     * chain in which each reads the last twice is computed once.
     */
    kept?: Map<SymbolId, Value>;
    /** Read hoisted nodes from their slots (sampling stages). */
    hoisted: boolean;
    /** A sweep stage's parameters and their values; a loop's index and state (ticket 2160). */
    bound?: ReadonlyMap<SymbolId, Value>;
    /** D45 B8 (ticket 1067): lifted picks, by hash → the member evaluated instead. */
    lift?: Lift['picks'];
  }

  /** A stage's lifted roots (ticket 1067), and the picks they lift. */
  const liftsOf = (lifted: readonly NodeId[] | undefined) => {
    const lifts = (lifted ?? []).flatMap(id => liftOf(program.node(id), program) ?? []);
    return {
      lifts,
      ...(lifts.length > 0 ? { lift: new Map(lifts.flatMap(l => [...l.picks])) } : {}),
    };
  };
  /** Whether a lifted root has no value at `env` (D45 B8). */
  const absent = (p: Presence, env: Env): boolean => {
    if (p.kind === 'value') return false;
    if (p.kind === 'missing') return true;
    return absent(evaluate(p.condition, env) === true ? p.whenTrue : p.whenFalse, env);
  };

  /** `partiallyDefined` (D45 B2), by node. */
  const noValue = new Map<NodeId, boolean>();
  const mayHaveNoValue = (node: Node<Capable>): boolean => {
    let v = noValue.get(node.id);
    if (v === undefined) {
      v = partiallyDefined(node, s => program.definitions.get(s));
      noValue.set(node.id, v);
    }
    return v;
  };

  const evaluate = (node: Node<Capable>, env: Env): Value => {
    if (env.hoisted) {
      const slot = plan.hoisted[node.id as NodeId];
      if (slot !== undefined) return read(slot, env.u);
    }
    const lifted = env.lift?.get(node.hash);
    if (lifted) return evaluate(lifted, env);
    // D30 P3 (ticket 0211): an argument read in ℝ is its real part where it
    // is real, and NaN elsewhere.
    const project = new Set(node.ann.project ?? []);
    // A call that takes a list takes its members as arguments (ticket 2736).
    const kids = () =>
      (node.op === 'call' ? callArguments(node.args) : children(node)).map((c, i) => {
        const v = evaluate(c, env);
        return project.has(i) && typeof v === 'object' ? realSample(v.re, v.im) : v;
      });
    // The signature `select` chose, when it computes real arguments over ℂ.
    const impl = node.ann.impl ?? node.ann.match;
    const promoted = (vs: readonly Value[]) =>
      impl && impl.signature.argTypes.includes('complex') && vs.every(v => typeof v === 'number')
        ? impl.signature.argTypes
        : undefined;
    switch (node.op) {
      case 'literal':
        return node.value;
      case 'ref': {
        const s = symbols.get(node.symbol);
        if (s.kind === 'axis') {
          if (s.id === env.axis) return env.t;
          return s.id === env.axis2 ? (env.t2 ?? NaN) : NaN;
        }
        if (s.kind === 'bound') {
          const v = env.bound?.get(s.id);
          if (v !== undefined) return v;
          // A family's parameter (ticket 1346): its stage writes it per
          // member, in its slot, as the generated kernels read it.
          const member = symbolSlot.get(s.id);
          return member !== undefined ? read(member, env.u) : NaN;
        }
        if (s.id === env.drawn) return env.t2 ?? NaN;
        if (s.kind === 'library-constant') return s.value;
        const slot = symbolSlot.get(node.symbol);
        if (slot !== undefined) return read(slot, env.u);
        const kept = env.kept?.get(node.symbol);
        if (kept !== undefined) return kept;
        const body = program.definitions.get(node.symbol);
        const v = body ? evaluate(body, env) : NaN;
        if (!env.bound) env.kept?.set(node.symbol, v);
        return v;
      }
      case 'call': {
        const vs = kids();
        return call(symbols.get(node.fn).name, vs, promoted(vs));
      }
      case 'sum':
      case 'product': {
        const vs = kids();
        const name = node.op === 'sum' ? 'add' : 'multiply';
        const types = promoted(vs)?.slice(0, 2);
        return vs.slice(1).reduce<Value>((acc, v) => call(name, [acc, v], types), vs[0]);
      }
      case 'power': {
        const vs = kids();
        const types = promoted(vs)?.slice(0, 2);
        let acc = vs[vs.length - 1];
        for (let k = vs.length - 2; k >= 0; k--) {
          // D45 B2 (ticket 1062): a base with no value has none under any
          // power, `NaN ** 0` included, as the generated code tests.
          const b = vs[k];
          const none = typeof b === 'number' ? b !== b : typeof b === 'object' && b.re !== b.re;
          acc =
            none && mayHaveNoValue(node.terms[k])
              ? node.ann.type === 'complex'
                ? { re: NaN, im: NaN }
                : NaN
              : call('pow', [b, acc], types);
        }
        return acc;
      }
      case 'not':
        return !evaluate(node.arg, env);
      case 'and':
        return kids().every(Boolean);
      case 'or':
        return kids().some(Boolean);
      case 'compare': {
        const [l, r] = kids();
        if (typeof l !== 'number' || typeof r !== 'number') {
          if (node.cmp !== '==' && node.cmp !== '!=') return NaN;
          // By their parts; a real number's imaginary part is 0.
          const [p, q] = [l, r].map(v => (typeof v === 'object' ? v : { re: Number(v), im: 0 }));
          return (p.re === q.re && p.im === q.im) === (node.cmp === '==');
        }
        switch (node.cmp) {
          case '<':
            return l < r;
          case '<=':
            return l <= r;
          case '>':
            return l > r;
          case '>=':
            return l >= r;
          case '==':
            return l === r;
          case '!=':
            return l !== r;
          default:
            return NaN;
        }
      }
      case 'reduce': {
        // D53 §2, §6: k over the members a + i*h of a..b..h; 0 or 1 when
        // empty, NaN past REDUCE_MAX terms or with a step of 0 (as the
        // generated loops).
        const [a, b, h] = node.bounds
          .map(n => evaluate(n, env))
          .map(v => (typeof v === 'number' ? v : NaN));
        const count = reduceCount(a, b, h);
        const most = node.ann.rate.kind === 'sample' ? REDUCE_MAX : REDUCE_ONCE_MAX;
        if (!(count <= most) || !maySpend(count)) {
          return node.ann.type === 'complex' ? { re: NaN, im: NaN } : NaN;
        }
        const extreme = node.reducer === 'min' || node.reducer === 'max';
        const name = extreme ? node.reducer : node.reducer === 'sum' ? 'add' : 'multiply';
        const bound = new Map(env.bound ?? []);
        const inner: Env = { ...env, bound };
        // `min` and `max` (ticket 1372): the first term, then the rest; NaN of none.
        let acc: Value = extreme ? NaN : node.reducer === 'sum' ? 0 : 1;
        for (let i = 0; i < count; i++) {
          bound.set(node.symbol, a + i * h);
          const v = evaluate(node.body, inner);
          acc = extreme && i === 0 ? v : call(name, [acc, v]);
        }
        return acc;
      }
      case 'pick': {
        // Ticket 1372: member `i`, or NaN where `i` is not one of 0..n-1.
        // A condition chooses member 0 where false, 1 where true (ticket 1383).
        const c = evaluate(node.terms[0], env);
        const i = typeof c === 'boolean' ? Number(c) : c;
        const list = pickList(node);
        const n = pickCount(node);
        if (typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < n) {
          const v = evaluate(list ? list.members[i] : node.terms[i + 1], env);
          return node.ann.type === 'complex' && typeof v === 'number' ? { re: v, im: 0 } : v;
        }
        return node.ann.type === 'complex' ? { re: NaN, im: NaN } : NaN;
      }
      case 'list':
        return listMisplaced(node, 'was read as a number by the reference interpreter');
      case 'iterate': {
        // Ticket 2160: the loop the generated code runs, `count` steps;
        // NaN past the cap of them.
        const c = evaluate(node.count, env);
        const count = stepCount(typeof c === 'number' ? c : NaN);
        const none = node.ann.type === 'complex' ? { re: NaN, im: NaN } : NaN;
        const most = node.ann.rate.kind === 'sample' ? REDUCE_MAX : REDUCE_ONCE_MAX;
        if (!(count <= most) || !maySpend(count)) return none;
        const bound = new Map(env.bound ?? []);
        const inner: Env = { ...env, bound };
        // A component is complex where its start or its step is (the type phase's rule).
        const complex = node.state.map(
          (_, k) => node.start[k].ann.type === 'complex' || node.step[k].ann.type === 'complex'
        );
        const as = (v: Value, k: number): Value =>
          complex[k] && typeof v === 'number' ? { re: v, im: 0 } : v;
        let state = node.start.map((n, k) => as(evaluate(n, env), k));
        for (let i = 0; i < count; i++) {
          node.state.forEach((symbol, k) => bound.set(symbol, state[k]));
          if (node.counter) bound.set(node.counter, i);
          if (node.done && evaluate(node.done, inner) === true) break;
          state = node.step.map((n, k) => as(evaluate(n, inner), k));
        }
        const v = state[node.index];
        return node.ann.type === 'complex' && typeof v === 'number' ? { re: v, im: 0 } : v;
      }
      case 'flow': {
        // Ticket 1347: in a trajectory's sweep the state is bound; else
        // integrated from the start to the time.
        const own = env.bound?.get(node.state[node.index]);
        if (own !== undefined) return own;
        const start = node.start.map(n => real(evaluate(n, env)));
        const time = real(evaluate(node.time, env));
        const bound = new Map(env.bound ?? []);
        const inner: Env = { ...env, bound };
        const state = flowState(
          (_t, y, out) => {
            node.state.forEach((symbol, k) => bound.set(symbol, y[k]));
            node.field.forEach((f, k) => (out[k] = real(evaluate(f, inner))));
          },
          start,
          time
        );
        return state[node.index];
      }
    }
  };

  // A sample of a real drawing: a complex value is drawn where it is real
  // by D30's per-sample test, and is NaN (not drawn) elsewhere (ticket 0213).
  const real = (v: Value): number =>
    typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : realSample(v.re, v.im);

  const kernels: Record<StageId, StageKernel> = {};
  for (const stage of plan.stages) {
    switch (stage.kind) {
      case 'cpu-uniforms': {
        const computes = stage.computes.map(c => ({
          offset: offsets[c.slot],
          complex: slotType.get(c.slot) === 'complex',
          node: program.node(c.expr),
          animated: readsTime(c.slot, plan),
        }));
        const write = (only: boolean, need?: Uint8Array) => (u: Float64Array) => {
          const kept = new Map<SymbolId, Value>();
          for (const [j, c] of computes.entries()) {
            if (only && !c.animated) continue;
            if (need && !need[j]) continue;
            const v = evaluate(c.node, { u, t: NaN, hoisted: false, kept });
            if (c.complex) {
              const z = typeof v === 'object' ? v : { re: real(v), im: 0 };
              u[c.offset] = z.re;
              u[c.offset + 1] = z.im;
            } else {
              u[c.offset] = real(v);
            }
          }
        };
        const depsOf = uniformDepsOf(stage.computes, plan, program);
        const animated = computes.filter(c => c.animated).length;
        kernels[stage.id] = {
          kind: 'uniforms',
          run: write(false),
          ...(animated > 0 && animated < computes.length ? { frame: write(true) } : {}),
          ...(computes.length > 1
            ? {
                select: {
                  run: (u: Float64Array, need: Uint8Array) => write(false, need)(u),
                  deps: computes.map((_, j) => depsOf(j)),
                },
              }
            : {}),
        };
        break;
      }
      case 'cpu-sample-curve':
      case 'cpu-bake-1d': {
        const node = program.node(stage.expr);
        const axis = stage.kind === 'cpu-sample-curve' ? stage.independent : stage.axis;
        const attrs = stage.kind === 'cpu-sample-curve' ? (stage.attributes ?? []) : [];
        // D36 §2 (ticket 0487): the condition reads the sample and the drawn value.
        const omit =
          stage.kind === 'cpu-sample-curve' && stage.omit !== undefined
            ? program.node(stage.omit)
            : undefined;
        // D45 B8 (ticket 1067): a lifted root's conditions read the sample only.
        const { lifts, lift } = liftsOf(
          stage.kind === 'cpu-sample-curve' ? stage.lifted : undefined
        );
        const dependent = stage.kind === 'cpu-sample-curve' ? stage.dependent : undefined;
        const drawn = stage.kind === 'cpu-sample-curve' ? drawnValueId(stage.cellId) : undefined;
        kernels[stage.id] = {
          kind: 'sample',
          run: (t, u) =>
            real(evaluate(node, { u, axis, t, hoisted: true, ...(lift ? { lift } : {}) })),
          // D36 §3 (ticket 0770): the condition on its own, reading the
          // sample and the drawn value; the curve clips at its edge.
          ...(omit !== undefined || lifts.length > 0
            ? {
                omit: (t: number, v: number, u: Float64Array) =>
                  (omit !== undefined &&
                    evaluate(omit, {
                      u,
                      axis,
                      t,
                      axis2: dependent,
                      t2: v,
                      drawn,
                      hoisted: true,
                    }) === true) ||
                  lifts.some(l => absent(l.presence, { u, axis, t, hoisted: true }))
                    ? 1
                    : 0,
              }
            : {}),
          ...(attrs.length > 0
            ? {
                attributes: attrs.map(a => {
                  const attr = program.node(a.expr);
                  return {
                    property: a.property,
                    // D40 C5 (ticket 0562): the dependent axis is the drawn value.
                    run: (t: number, v: number, u: Float64Array) =>
                      real(
                        evaluate(attr, {
                          u,
                          axis,
                          t,
                          axis2: dependent,
                          t2: v,
                          drawn,
                          hoisted: true,
                        })
                      ),
                  };
                }),
              }
            : {}),
        };
        break;
      }
      case 'cpu-contour': {
        const node = program.node(stage.expr);
        const [axis, axis2] = stage.axes;
        const attrs = stage.attributes ?? [];
        const omit = stage.omit === undefined ? undefined : program.node(stage.omit);
        const { lifts, lift } = liftsOf(stage.lifted);
        kernels[stage.id] = {
          kind: 'plane',
          run: (x, y, u) => {
            const v = evaluate(node, {
              u,
              axis,
              t: x,
              axis2,
              t2: y,
              hoisted: true,
              ...(lift ? { lift } : {}),
            });
            // A region's side that is a condition (ticket 2787): negative where it holds.
            return typeof v === 'boolean' ? (v ? -1 : 1) : real(v);
          },
          // D36 §3 (ticket 0489): the condition on its own; the contour clips at its edge.
          ...(omit !== undefined || lifts.length > 0
            ? {
                omit: (x: number, y: number, u: Float64Array) => {
                  const at = { u, axis, t: x, axis2, t2: y, hoisted: true };
                  return (omit !== undefined && evaluate(omit, at) === true) ||
                    lifts.some(l => absent(l.presence, at))
                    ? 1
                    : 0;
                },
              }
            : {}),
          ...(attrs.length > 0
            ? {
                attributes: attrs.map(a => {
                  const attr = program.node(a.expr);
                  return {
                    property: a.property,
                    run: (x: number, y: number, u: Float64Array) =>
                      real(evaluate(attr, { u, axis, t: x, axis2, t2: y, hoisted: true })),
                  };
                }),
              }
            : {}),
        };
        break;
      }
      case 'cpu-sample-sweep': {
        // The element, or every argument of a drawing, in order.
        const components = sweepComponents(stage).map(c => ({
          node: program.node(c.node),
          as: c.as,
        }));
        const symbolsIn = stage.parameters.map(p => p.symbol);
        const omit = stage.omit === undefined ? undefined : program.node(stage.omit);
        const screen = program.drawings.get(stage.cellId)?.screen ?? [];
        // Ticket 0770: on lines the condition is a kernel of its own; on
        // a flow too, as it reads the integrated state (D46 V5).
        const lined =
          stage.output.kind === 'curves' ||
          stage.output.kind === 'region' ||
          stage.flow !== undefined;
        const flow = stage.flow;
        const flowField = flow?.field.map(id => program.node(id)) ?? [];
        const flowSymbols = flow ? [...flow.state, ...symbolsIn] : [];
        /** `nodes` at `b`, read as `names`: one real each into `out`. */
        const over =
          (names: readonly SymbolId[], nodes: readonly Node<Capable>[]) =>
          (b: Float64Array, u: Float64Array, out: Float64Array) => {
            const bound = new Map(names.map((s, i) => [s, b[i]]));
            const env: Env = { u, t: NaN, hoisted: true, bound };
            nodes.forEach((node, i) => (out[i] = real(evaluate(node, env))));
          };
        const { lifts, lift } = liftsOf(stage.lifted);
        const omitAt = (b: Float64Array, u: Float64Array, out: Float64Array): boolean => {
          const bound = new Map(symbolsIn.map((s, i) => [s, b[i]]));
          if (lifts.some(l => absent(l.presence, { u, t: NaN, hoisted: true, bound }))) return true;
          const at = {
            u,
            hoisted: true,
            bound,
            axis: screen[0],
            t: out[0],
            axis2: screen[1],
            t2: out[1],
          };
          return omit !== undefined && evaluate(omit, at) === true;
        };
        kernels[stage.id] = {
          kind: 'sweep',
          run: (b, u, out) => {
            const bound = new Map(symbolsIn.map((s, i) => [s, b[i]]));
            const env: Env = { u, t: NaN, hoisted: true, bound, ...(lift ? { lift } : {}) };
            let k = 0;
            for (const c of components) {
              if (c.as === 'complex') {
                const w = evaluate(c.node, env);
                out[k++] = typeof w === 'object' ? w.re : real(w);
                out[k++] = typeof w === 'object' ? w.im : 0;
              } else out[k++] = real(evaluate(c.node, env));
            }
            if (omit === undefined || lined) return;
            if (omitAt(b, u, out)) out[0] = out[1] = NaN;
          },
          ...((omit !== undefined || lifts.length > 0) && lined
            ? {
                omit: (b: Float64Array, u: Float64Array, out: Float64Array) =>
                  omitAt(b, u, out) ? 1 : 0,
              }
            : {}),
          ...(flow
            ? {
                flow: over(flowSymbols, flowField),
                ...(flow.begin
                  ? {
                      begin: over(
                        symbolsIn,
                        flow.begin.map(id => program.node(id))
                      ),
                    }
                  : {}),
                ...(flow.project
                  ? {
                      project: over(
                        flowSymbols,
                        flow.project.map(id => program.node(id))
                      ),
                    }
                  : {}),
              }
            : {}),
          ...(stage.follow
            ? {
                follow: stage.follow.map(f => {
                  const by = f.by.map(id => program.node(id));
                  return (b: Float64Array, u: Float64Array, o: Float64Array) => {
                    const bound = new Map(symbolsIn.map((s, i) => [s, b[i]]));
                    const env: Env = { u, t: NaN, hoisted: true, bound };
                    by.forEach((node, i) => {
                      const w = evaluate(node, env);
                      o[2 * i] = typeof w === 'object' ? w.re : real(w);
                      o[2 * i + 1] = typeof w === 'object' ? w.im : 0;
                    });
                  };
                }),
              }
            : {}),
          ...(stage.attributes && stage.attributes.length > 0
            ? {
                attributes: stage.attributes.map(a => {
                  const attr = program.node(a.expr);
                  return {
                    property: a.property,
                    run: (b: Float64Array, u: Float64Array) => {
                      const bound = new Map(symbolsIn.map((s, i) => [s, b[i]]));
                      return real(evaluate(attr, { u, t: NaN, hoisted: true, bound }));
                    },
                  };
                }),
              }
            : {}),
        };
        break;
      }
      case 'cpu-points': {
        if (stage.omit === undefined) break;
        const omit = program.node(stage.omit);
        const [axis, axis2] = program.drawings.get(stage.cellId)?.screen ?? [];
        kernels[stage.id] = {
          kind: 'plane',
          run: (x, y, u) =>
            evaluate(omit, { u, axis, t: x, axis2, t2: y, hoisted: true }) === true ? 1 : 0,
        };
        break;
      }
      case 'gpu-field':
      case 'gpu-shader':
      case 'cpu-drawings':
        break;
    }
  }
  return kernels;
}
