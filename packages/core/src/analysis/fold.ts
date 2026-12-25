/**
 * Phase 9: fold (docs/compiler.md §2.9, ADR D29, D25 as amended).
 *
 * Every maximal constant subtree that is not already a literal is
 * evaluated once and replaced by a `literal` node. The literal keeps the
 * original node's `id`, `origin` and annotations (minus `match`), and
 * sets `folded.from`. Definitions fold too, and a constant `ref` to a
 * definition becomes its folded value: `m := gamma(3.5)` folds into every
 * use of `m` ("a literal is a constant and folds", D25).
 *
 * Evaluation is a small interpreter over the IR that calls the registry's
 * `js-runtime` implementations through `findOperation`, the mechanism the
 * CAS's constant folding uses (`cas/runtime-operations.ts`). It is not the
 * evaluator (§6): folding happens at plan time, before any stage exists.
 * A constant subtree the interpreter cannot evaluate (no `js-runtime`
 * implementation, a result that is not a number of the node's type) is
 * left in place, and whatever stage contains it emits it inline.
 *
 * Hashes are recomputed bottom-up, so structural equality still implies
 * semantic equality on the folded tree (§3 rule 3): two constant subtrees
 * that fold to the same value now share a hash. Capability is re-inferred
 * on the result, because a folded literal runs on every target where
 * `gamma(3.5)` ran only on `js`.
 *
 * No diagnostics of its own: a constant that cannot be evaluated is not
 * an error, it is simply computed later.
 */

import type { NumericType, OperationRegistry } from '@versiera/mathlib';
import type { Capable } from './capability.js';
import { inferCapability } from './capability.js';
import type { DrawnProgram } from './drawable.js';
import { redrawn } from './drawable.js';
import type { CompileContext, PhaseResult } from './input.js';
import type { ElaboratedStatement, ListNode, Node, NodeId, Program } from './ir.js';
import {
  callArguments,
  callList,
  children,
  indexNodes,
  iterateParts,
  listMisplaced,
  pickCount,
  pickList,
  mapColorStatement,
  mapFits,
  mapDrawing,
  mapFamily,
  mapPoints,
  payloadOf,
  structuralHash,
} from './ir.js';
import type { Rated } from './rate.js';
import { partiallyDefined, realSample } from './realness.js';
import { REDUCE_ONCE_MAX, reduceCount, stepCount } from './type.js';
import type { Scalar, SymbolId, SymbolTable } from './symbols.js';

type Complex = { re: number; im: number };

const NO_BOUND: ReadonlyMap<SymbolId, number | Complex> = new Map();

/** A node's folded value, or `undefined` when it cannot be computed now. */
type Value = Scalar | undefined;

/** The bound symbols a part of a loop's term reads; undefined where that is not known. */
type Reads = ReadonlySet<SymbolId> | undefined;
const NOTHING: ReadonlySet<SymbolId> = new Set();

/** A part of a loop's term, read into a function that computes it (`prepare`). */
interface Prepared {
  run: () => Value;
  /** It reads nothing bound, and is computed once. */
  fixed: boolean;
  reads: Reads;
  /** Not worth keeping: an index itself, or a value already computed once. */
  cheap: boolean;
  /** `run`, its values kept by the indices it reads, once something asks for that. */
  kept?: () => Value;
}

/** The most values kept of one part of a loop's term. */
const KEPT_MAX = 16384;

function union(a: Reads, b: Reads): Reads {
  if (!a || !b) return undefined;
  if (a.size === 0 || a === b) return b;
  return [...b].every(r => a.has(r)) ? a : new Set([...a, ...b]);
}

function readsOf(parts: readonly Prepared[]): Reads {
  return parts.reduce<Reads>((all, p) => union(all, p.reads), NOTHING);
}

export function fold(program: DrawnProgram, ctx: CompileContext): PhaseResult<DrawnProgram> {
  const { symbols } = program;
  const evaluator = createInterpreter(ctx.registry, symbols);
  const done = new Map<NodeId, Node<Capable>>();
  const definitions = new Map<SymbolId, Node<Capable>>();

  const visit = (node: Node<Capable>): Node<Capable> => {
    const cached = done.get(node.id);
    if (cached) return cached;
    let out: Node<Capable>;
    // A list is not a number (ticket 2736): one of constants is the list
    // of its folded members, for the pick or the call that reads it.
    if (node.ann.rate.kind === 'constant' && node.op !== 'literal' && node.op !== 'list') {
      const value = evaluator.value(node, definitions);
      out =
        value === undefined
          ? rebuild(node, children(node).map(visit))
          : literal(node, value, isNone(value) && partiallyDefined(node, s => definitions.get(s)));
    } else {
      // A boolean's "no value" is false (D45 B2, ticket 1061): a missing
      // last value of a boolean `if` becomes the literal.
      const kids = children(node).map(k =>
        node.op === 'pick' && node.ann.type === 'boolean' && k.origin.missing
          ? isFalse(k)
          : visit(k)
      );
      out = kids.every((k, i) => k === children(node)[i]) ? node : rebuild(node, kids);
    }
    done.set(node.id, out);
    return out;
  };

  for (const [symbol, body] of program.definitions) definitions.set(symbol, visit(body));
  const cells = new Map<string, ElaboratedStatement<Capable>>();
  for (const [id, stmt] of program.cells) {
    switch (stmt.form) {
      case 'definition':
        cells.set(id, {
          form: 'definition',
          symbol: stmt.symbol,
          body: definitions.get(stmt.symbol) ?? visit(stmt.body),
        });
        break;
      case 'expression':
        cells.set(id, {
          form: 'expression',
          body: visit(stmt.body),
          ...(stmt.family ? { family: mapFamily(stmt.family, visit) } : {}),
          ...mapFits(stmt.fits, visit),
        });
        break;
      case 'relation':
        cells.set(id, {
          form: 'relation',
          left: visit(stmt.left),
          right: visit(stmt.right),
          ...(stmt.family ? { family: mapFamily(stmt.family, visit) } : {}),
        });
        break;
      case 'function-definition':
      case 'tuple':
      case 'collection':
        cells.set(id, stmt);
        break;
      case 'shader':
        cells.set(id, { ...stmt, refs: stmt.refs.map(visit) });
        break;
      case 'color':
        // Each leaf folds as a display expression's body does (ticket 1311).
        cells.set(id, mapColorStatement(stmt, visit));
        break;
      case 'numbers':
        // Each member folds as a display expression's body does (ticket 2272).
        cells.set(id, { ...stmt, elements: stmt.elements.map(visit) });
        break;
      case 'points':
        cells.set(id, mapPoints(stmt, visit));
        break;
      case 'drawing':
        cells.set(id, mapDrawing(stmt, visit));
        break;
    }
  }

  const folded: Program<Rated> = {
    symbols,
    graph: program.graph,
    ...(program.texts ? { texts: program.texts } : {}),
    order: program.order,
    cells,
    definitions,
    node: indexNodes(definitions, cells),
  };
  // A literal offers every target; let capability see that. Folding only
  // adds targets, so this cannot exclude a cell the first run kept.
  const recap = inferCapability(folded).value;
  // An implicit curve's synthesized `left − right` is not in the cells:
  // build it again over the folded sides (ticket 0073).
  return { value: redrawn(recap, program.drawings, ctx), diagnostics: [] };
}

/** A boolean conditional's missing last value as `false` (D45 B2): it has a value. */
function isFalse(node: Node<Capable>): Node<Capable> {
  const { missing: _missing, ...origin } = node.origin;
  const { constraint: _constraint, match: _match, ...ann } = node.ann;
  return {
    id: node.id,
    origin,
    hash: structuralHash(
      'literal',
      payloadOf({ op: 'literal', value: false } as Node<unknown>),
      []
    ),
    ann: { ...ann, type: 'boolean' },
    op: 'literal',
    value: false,
  };
}

/** `NaN`, or a complex value with a `NaN` part: what "no value" folds to (D45 B2). */
function isNone(v: Scalar | undefined): boolean {
  if (typeof v === 'number') return v !== v;
  return typeof v === 'object' && (v.re !== v.re || v.im !== v.im);
}

/**
 * A constant node replaced by its value. A node that may have no value
 * and folds to `NaN` (`missing`) stays marked as a missing value (D45 B2,
 * ticket 2085), so the phases after this one still read it as "no
 * value": the CAS cancels nothing with it, JS tests it under a power, and
 * WGSL gives it the guard `false`.
 */
function literal(node: Node<Capable>, value: Scalar, missing = false): Node<Capable> {
  const { match: _match, ...ann } = node.ann;
  return {
    id: node.id,
    origin: missing ? { ...node.origin, missing: true } : node.origin,
    hash: structuralHash('literal', payloadOf({ op: 'literal', value } as Node<unknown>), []),
    ann,
    op: 'literal',
    value,
    folded: { from: node.id },
  };
}

/** `l cmp r` on two reals; undefined for anything else. */
function compare(cmp: string, l: Value, r: Value): boolean | undefined {
  if (typeof l !== 'number' || typeof r !== 'number') return undefined;
  switch (cmp) {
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
      return undefined;
  }
}

/**
 * Which of a `pick`'s `n` members `c` chooses, -1 for none. A condition
 * chooses member 0 where false, 1 where true (ticket 1383).
 */
function memberIndex(c: Value, n: number): number {
  const i = typeof c === 'boolean' ? Number(c) : c;
  return typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < n ? i : -1;
}

/** A node with new children; its hash follows them. */
function rebuild(node: Node<Capable>, kids: readonly Node<Capable>[]): Node<Capable> {
  const base = {
    id: node.id,
    origin: node.origin,
    hash: structuralHash(
      node.op,
      payloadOf(node),
      kids.map(k => k.hash)
    ),
    ann: node.ann,
  };
  switch (node.op) {
    case 'literal':
    case 'ref':
      return node;
    case 'call':
      return { ...base, op: 'call', fn: node.fn, args: kids };
    case 'not':
      return { ...base, op: 'not', arg: kids[0] };
    case 'compare':
      return { ...base, op: 'compare', cmp: node.cmp, left: kids[0], right: kids[1] };
    case 'reduce':
      return {
        ...base,
        op: 'reduce',
        reducer: node.reducer,
        symbol: node.symbol,
        domain: node.domain,
        bounds: kids.slice(0, -1),
        body: kids[kids.length - 1],
      };
    case 'flow': {
      const n = node.field.length;
      return {
        ...base,
        op: 'flow',
        index: node.index,
        state: node.state,
        field: kids.slice(0, n),
        start: kids.slice(n, kids.length - 1),
        time: kids[kids.length - 1],
        ...(node.complex ? { complex: true as const } : {}),
      };
    }
    case 'iterate':
      return {
        ...base,
        op: 'iterate',
        index: node.index,
        state: node.state,
        ...(node.counter !== undefined ? { counter: node.counter } : {}),
        ...iterateParts(node, kids),
      };
    case 'list':
      return { ...base, op: 'list', members: kids };
    default:
      return { ...base, op: node.op, terms: kids } as Node<Capable>;
  }
}

/**
 * The constant interpreter. Values are what the registry's `js-runtime`
 * implementations take: a real is a number, a complex value `{ re, im }`.
 */
export function createInterpreter(registry: OperationRegistry, symbols: SymbolTable) {
  const typeOf = (v: number | Complex): NumericType => (typeof v === 'number' ? 'real' : 'complex');

  const call = (
    name: string,
    args: readonly (number | Complex)[]
  ): number | Complex | undefined => {
    const op = registry.findOperation(name, args.map(typeOf));
    if (!op) return undefined;
    // Left as a call, so that running it reports the limit (ticket 2596).
    const limit = registry.findSignatureMatch(name, args.map(typeOf))?.signature.limit;
    if (limit?.beyond(...args)) return undefined;
    try {
      return asNumber(op.evaluate(...args));
    } catch {
      // Everything a library's own code throws: left as a call, so that running it says why.
      return undefined;
    }
  };

  /** Pairwise, left to right for `+` and `*`, right to left for `**` (as `type` folds them). */
  const arithmetic = (
    name: 'add' | 'multiply' | 'pow',
    terms: readonly (number | Complex)[],
    /** `pow` only: the bases that have no value, whatever the exponent. */
    none: readonly boolean[] = []
  ): number | Complex | undefined => {
    if (name === 'pow') {
      let acc: number | Complex | undefined = terms[terms.length - 1];
      for (let k = terms.length - 2; k >= 0 && acc !== undefined; k--) {
        acc = none[k]
          ? typeof terms[k] === 'object' || typeof acc === 'object'
            ? { re: NaN, im: NaN }
            : NaN
          : call(name, [terms[k], acc]);
      }
      return acc;
    }
    let acc: number | Complex | undefined = terms[0];
    for (let k = 1; k < terms.length && acc !== undefined; k++) acc = call(name, [acc, terms[k]]);
    return acc;
  };

  /**
   * Each node's value during one `raw` or `value` call, with no index or
   * state bound. A node is shared wherever a definition reads it (a list's
   * member read by later lists: `U2 := [ min([ max(U1[…], U1[…]) : … ]) … ]`);
   * walked without it, such a DAG is a tree, exponential in its depth
   * (ticket 2501).
   */
  let memo: Map<Node<Capable>, Value> | undefined;
  /**
   * What `value` has found with one map of definitions, for its later calls
   * with that map: the members of a list each read what the others do, 120
   * samples for each of 120 coefficients in `fft(S)` (ticket 2719). A
   * definition may be added to the map between calls, never changed, so a
   * value found stays right; "no value yet" is not kept.
   */
  const found = new WeakMap<ReadonlyMap<SymbolId, Node<Capable>>, Map<Node<Capable>, Scalar>>();
  let keep: Map<Node<Capable>, Scalar> | undefined;
  /** An `iterate` with no index or state bound, at the last number of steps asked for (ticket 2601). */
  interface Orbit {
    at: number;
    parts: readonly Node<Capable>[];
    definitions: ReadonlyMap<SymbolId, Node<Capable>>;
    to(steps: number): readonly (number | Complex)[] | undefined;
  }
  /** By its state's first symbol, which is its own. */
  const orbits = new Map<SymbolId, Orbit>();
  const evaluate = (
    node: Node<Capable>,
    definitions: ReadonlyMap<SymbolId, Node<Capable>>,
    /** The values of the sums' indices and the iterated states in scope (D53 §6, ticket 2160). */
    bound: ReadonlyMap<SymbolId, number | Complex> = NO_BOUND
  ): Value => {
    if (!memo || bound !== NO_BOUND) return evaluateNode(node, definitions, bound);
    let gone = never.get(definitions);
    if (!gone) never.set(definitions, (gone = new WeakSet()));
    if (gone.has(node)) return undefined;
    if (memo.has(node)) {
      const known = memo.get(node);
      if (known === undefined) waiting++;
      return known;
    }
    const before = waiting;
    const v = keep?.get(node) ?? evaluateNode(node, definitions, bound);
    memo.set(node, v);
    if (v !== undefined) keep?.set(node, v);
    else if (waiting === before) gone.add(node);
    return v;
  };
  /**
   * The nodes that have no value now and never will, by the map of
   * definitions they were read with (ticket 2745): one that reads an axis
   * or a slider, or whose operation has no value at its arguments. Every
   * other missing value comes of a definition not in the map yet, which
   * `waiting` counts; a node found missing while it did not move is kept
   * here. Without it each condition of a chain, `if(a1 > 0, …)` in `a2`,
   * `if(a2 > 0, …)` in `a3`, was followed down to the axis when it was
   * decided, n² nodes for n definitions.
   */
  const never = new WeakMap<ReadonlyMap<SymbolId, Node<Capable>>, WeakSet<Node<Capable>>>();
  let waiting = 0;
  const evaluateNode = (
    node: Node<Capable>,
    definitions: ReadonlyMap<SymbolId, Node<Capable>>,
    bound: ReadonlyMap<SymbolId, number | Complex>
  ): Value => {
    // An argument read in ℝ (`project`, D30 P3 and §5) is its real part
    // where it is real, and NaN elsewhere.
    const project = node.ann.project ?? [];
    // A call that takes a list takes its members as arguments (ticket 2736).
    const kids = (): Value[] =>
      (node.op === 'call' ? callArguments(node.args) : children(node)).map((c, i) => {
        const v = evaluate(c, definitions, bound);
        return project.includes(i) && typeof v === 'object' ? realSample(v.re, v.im) : v;
      });
    // The node's ℂ-correct signature (`match`, D30 §2): a complex one takes
    // its real arguments promoted, so `sqrt(-4)` folds to `2i`, not to the
    // real `NaN` (ticket 0220).
    const overC = node.ann.match?.signature.argTypes.every(t => t === 'complex') ?? false;
    const numbers = (vs: Value[]): (number | Complex)[] | undefined =>
      vs.every(v => v !== undefined && typeof v !== 'boolean')
        ? (vs as (number | Complex)[]).map(v =>
            overC && typeof v === 'number' ? { re: v, im: 0 } : v
          )
        : undefined;
    switch (node.op) {
      case 'literal':
        return node.value;
      case 'ref': {
        const s = symbols.get(node.symbol);
        if (s.kind === 'library-constant') return s.value;
        if (s.kind === 'bound') return bound.get(node.symbol);
        if (s.kind === 'definition' && !s.slider) {
          const body = definitions.get(node.symbol);
          if (!body) waiting++;
          return body ? evaluate(body, definitions) : undefined;
        }
        return undefined;
      }
      case 'call': {
        const args = numbers(kids());
        return args && call(symbols.get(node.fn).name, args);
      }
      case 'sum':
      case 'product': {
        const terms = numbers(kids());
        return terms && arithmetic(node.op === 'sum' ? 'add' : 'multiply', terms);
      }
      case 'power': {
        const terms = numbers(kids());
        if (!terms) return undefined;
        // D45 B2 (ticket 2085): a base with no value has none under any
        // power, `NaN ** 0` included, as the generated code (ticket 1062)
        // and the reference interpreter test it.
        const none = terms.map(
          (b, k) =>
            k < terms.length - 1 &&
            isNone(b) &&
            partiallyDefined(node.terms[k], s => definitions.get(s))
        );
        return arithmetic('pow', terms, none);
      }
      case 'not': {
        const [v] = kids();
        return typeof v === 'boolean' ? !v : undefined;
      }
      case 'and':
      case 'or': {
        const vs = kids();
        if (!vs.every(v => typeof v === 'boolean')) return undefined;
        return node.op === 'and' ? vs.every(Boolean) : vs.some(Boolean);
      }
      case 'compare': {
        const [l, r] = kids();
        return compare(node.cmp, l, r);
      }
      case 'reduce': {
        // D53 §2, §6: an all-constant sum folds to its value over the
        // members a + i*h; past REDUCE_ONCE_MAX terms (a range that folded
        // long) or with a step of 0 it is NaN, as the loops say.
        // Walking the body again for each term took microseconds a term
        // (ticket 1365): it is read once, into closures.
        const inner = new Map(bound);
        indices.add(node.symbol);
        let term: (() => Value) | undefined;
        const bounds = node.bounds.map(n => evaluate(n, definitions, bound));
        return loop(
          node,
          bounds,
          () => (term ??= prepare(node.body, definitions, inner).run)(),
          inner
        );
      }
      case 'iterate': {
        // Ticket 2160: the loop the generated code runs, `count` steps; NaN
        // past REDUCE_ONCE_MAX of them, or for a count that is not whole.
        const c = evaluate(node.count, definitions, bound);
        if (typeof c !== 'number') return undefined;
        const steps = stepCount(c);
        if (!(steps <= REDUCE_ONCE_MAX)) return NaN;
        const numbers = (vs: Value[]): (number | Complex)[] | undefined =>
          vs.every(v => v !== undefined && typeof v !== 'boolean')
            ? (vs as (number | Complex)[])
            : undefined;
        // The members of an orbit (ticket 2601): the states after 0, 1, 2, …
        // steps, each going on from the one before it.
        const parts = [...node.step, ...node.start, ...(node.done ? [node.done] : [])];
        const last = bound === NO_BOUND ? orbits.get(node.state[0]) : undefined;
        if (
          last &&
          last.at <= steps &&
          last.definitions === definitions &&
          last.parts.length === parts.length &&
          last.parts.every((p, k) => p.hash === parts[k].hash)
        ) {
          return last.to(steps)?.[node.index];
        }
        let s = numbers(node.start.map(n => evaluate(n, definitions, bound)));
        const inner = new Map(bound);
        // Read once, into closures (ticket 1365), as a sum's term is.
        const read = new Map<Node<Capable>, Prepared>();
        const next = node.step.map(n => prepare(n, definitions, inner, read).run);
        const done = node.done && prepare(node.done, definitions, inner, read).run;
        let stopped = false;
        const orbit: Orbit = {
          at: 0,
          parts,
          definitions,
          to(steps) {
            for (; this.at < steps && s && !stopped; this.at++) {
              const now = s;
              node.state.forEach((symbol, k) => inner.set(symbol, now[k]));
              if (node.counter) inner.set(node.counter, this.at);
              if (done) {
                const d = done();
                if (typeof d !== 'boolean') {
                  s = undefined;
                  break;
                }
                if (d) {
                  stopped = true;
                  break;
                }
              }
              s = numbers(next.map(run => run()));
            }
            return s;
          },
        };
        if (bound === NO_BOUND) orbits.set(node.state[0], orbit);
        return orbit.to(steps)?.[node.index];
      }
      case 'pick': {
        // Ticket 1372: member `i`, or NaN where `i` is not one of 0..n-1.
        const c = evaluate(node.terms[0], definitions, bound);
        const list = pickList(node);
        const i = memberIndex(c, pickCount(node));
        return i >= 0
          ? evaluate(list ? list.members[i] : node.terms[i + 1], definitions, bound)
          : typeof c === 'number' || typeof c === 'boolean'
            ? NaN
            : undefined;
      }
      case 'list':
        return listMisplaced(node, 'was read as a number by the constant interpreter');
    }
  };

  /**
   * A `reduce`, given its bounds' values and its term as a function to
   * call at each value of its index, which is set in `at` meanwhile.
   */
  const loop = (
    node: Node<Capable> & { op: 'reduce' },
    [a, b, h]: readonly Value[],
    term: () => Value,
    at: Map<SymbolId, number | Complex>
  ): Value => {
    if (typeof a !== 'number' || typeof b !== 'number' || typeof h !== 'number') return undefined;
    const count = reduceCount(a, b, h);
    if (!(count <= REDUCE_ONCE_MAX)) return NaN;
    // `min` and `max` (ticket 1372) start from the first term; of no
    // terms they are NaN.
    const extreme = node.reducer === 'min' || node.reducer === 'max';
    let acc: number | Complex | undefined = extreme ? NaN : node.reducer === 'sum' ? 0 : 1;
    const combine = caller(extreme ? node.reducer : node.reducer === 'sum' ? 'add' : 'multiply');
    const outer = at.get(node.symbol);
    for (let i = 0; i < count && acc !== undefined; i++) {
      at.set(node.symbol, a + i * h);
      const v = term();
      if (v === undefined || typeof v === 'boolean') {
        acc = undefined;
        break;
      }
      acc = extreme && i === 0 ? v : combine(acc, v);
    }
    if (outer === undefined) at.delete(node.symbol);
    else at.set(node.symbol, outer);
    return acc;
  };

  /** `call(name, [a, b])`, its operation on two reals looked up once. */
  const caller = (name: string) => {
    let real: ReturnType<OperationRegistry['findOperation']> | undefined;
    return (a: number | Complex, b: number | Complex): number | Complex | undefined => {
      if (typeof a !== 'number' || typeof b !== 'number') return call(name, [a, b]);
      real ??= registry.findOperation(name, ['real', 'real']);
      if (!real) return undefined;
      try {
        return asNumber(real.evaluate(a, b));
      } catch {
        // Everything a library's own code throws: left as a call, so that running it says why.
        return undefined;
      }
    };
  };

  /** The indices of the loops prepared so far: the bound symbols that take the same values again. */
  const indices = new Set<SymbolId>();

  /**
   * `part`'s value for something that reads `reads` (ticket 2756). A part
   * that reads fewer indices is asked again at each value of the others,
   * so it is computed once for each value of its own and kept by it:
   * `E[m]` in `(u - E[m]) / (E[j] - E[m])` once for each `m`, not for each
   * `u` and `j`. Of one or two indices, and at most `KEPT_MAX` values.
   */
  const kept = (
    part: Prepared,
    reads: Reads,
    bound: ReadonlyMap<SymbolId, number | Complex>
  ): (() => Value) => {
    const { run } = part;
    if (part.cheap || !part.reads || !reads || part.reads.size >= reads.size) return run;
    if (part.reads.size > 2 || ![...part.reads].every(r => indices.has(r))) return run;
    if (part.kept) return part.kept;
    const [first, second] = part.reads;
    const rows = new Map<unknown, Map<unknown, Value>>();
    let size = 0;
    let row: Map<unknown, Value> | undefined;
    let rowAt: unknown;
    return (part.kept = () => {
      const a = bound.get(first);
      const b = second === undefined ? 0 : bound.get(second);
      // A map takes -0 for 0, and 1/x does not.
      if (Object.is(a, -0) || Object.is(b, -0)) return run();
      if (!row || a !== rowAt) {
        row = rows.get(a);
        if (!row) {
          if (size >= KEPT_MAX) return run();
          rows.set(a, (row = new Map()));
        }
        rowAt = a;
      }
      const known = row.get(b);
      if (known !== undefined) return known;
      const v = run();
      if (v !== undefined && size < KEPT_MAX) {
        row.set(b, v);
        size++;
      }
      return v;
    });
  };

  /**
   * `evaluate(node, definitions, bound)` as a function to call again each
   * time `bound` changes (ticket 1365): what a long sum's term needs. Each
   * node is read once; a part that reads nothing bound is computed once,
   * `fixed`, and one that reads fewer indices than what it is part of, once
   * for each value of those (`kept`, ticket 2756). The operations a term is
   * made of most are here, in the words of `evaluateNode`; any other is
   * evaluated by it.
   */
  const prepare = (
    node: Node<Capable>,
    definitions: ReadonlyMap<SymbolId, Node<Capable>>,
    bound: Map<SymbolId, number | Complex>,
    seen = new Map<Node<Capable>, Prepared>()
  ): Prepared => {
    const known = seen.get(node);
    if (known) return known;
    const keep = (run: () => Value, reads: Reads, cheap = false): Prepared => {
      const fixed = reads?.size === 0;
      let out: Prepared = { run, fixed, reads, cheap };
      if (fixed) {
        // When first asked for: an unchosen branch may have no value.
        let done = false;
        let value: Value;
        out = {
          run: () => {
            if (!done) [value, done] = [run(), true];
            return value;
          },
          fixed,
          reads,
          cheap: true,
        };
      }
      seen.set(node, out);
      return out;
    };
    const whole = () => evaluateNode(node, definitions, bound);
    if (node.op === 'literal') return keep(whole, NOTHING);
    if (node.op === 'ref') {
      const { symbol } = node;
      return symbols.get(symbol).kind === 'bound'
        ? keep(() => bound.get(symbol), new Set([symbol]), true)
        : keep(whole, NOTHING);
    }
    if (node.op === 'iterate' || node.op === 'flow') return keep(whole, undefined);
    if (node.op === 'list') {
      return listMisplaced(node, 'was read as a number by the constant interpreter');
    }
    // Ticket 2736: a list's members are read once for all that read it.
    const membersOf = (list: ListNode<Capable>) => {
      let lists = preparedLists.get(seen);
      if (!lists) preparedLists.set(seen, (lists = new Map()));
      let known = lists.get(list);
      if (!known) {
        const members = list.members.map(m => prepare(m, definitions, bound, seen));
        lists.set(list, (known = { members, reads: readsOf(members) }));
      }
      return known;
    };
    const picked = node.op === 'pick' ? pickList(node) : undefined;
    if (node.op === 'pick' && picked) {
      const index = prepare(node.terms[0], definitions, bound, seen);
      const { members, reads: ofMembers } = membersOf(picked);
      const reads = union(index.reads, ofMembers);
      if (reads?.size === 0) return keep(whole, NOTHING);
      const at = kept(index, reads, bound);
      return keep(() => {
        const c = at();
        const i = memberIndex(c, members.length);
        return i >= 0
          ? members[i].run()
          : typeof c === 'number' || typeof c === 'boolean'
            ? NaN
            : undefined;
      }, reads);
    }
    const taken = node.op === 'call' ? callList(node.args) : undefined;
    // Known to be an index before its term is read.
    if (node.op === 'reduce') indices.add(node.symbol);
    const parts =
      node.op === 'call' && taken
        ? [
            ...node.args.slice(0, -1).map(c => prepare(c, definitions, bound, seen)),
            ...membersOf(taken).members,
          ]
        : children(node).map(c => prepare(c, definitions, bound, seen));
    const reads = readsOf(parts);
    const kids = parts.map(p => kept(p, reads, bound));
    // A loop in a loop's term (ticket 2708): read once too, not once for
    // each term of the outer one.
    if (node.op === 'reduce') {
      const term = kids[kids.length - 1];
      const bounds = kids.slice(0, -1);
      const outside = reads && new Set([...reads].filter(r => r !== node.symbol));
      return keep(
        () =>
          loop(
            node,
            bounds.map(run => run()),
            term,
            bound
          ),
        outside
      );
    }
    if (reads?.size === 0) return keep(whole, NOTHING);
    const project = node.ann.project ?? [];
    if (node.op === 'pick') {
      return keep(() => {
        const c = kids[0]();
        const i = memberIndex(c, kids.length - 1);
        return i >= 0
          ? kids[i + 1]()
          : typeof c === 'number' || typeof c === 'boolean'
            ? NaN
            : undefined;
      }, reads);
    }
    if (node.op === 'compare' && project.length === 0) {
      return keep(() => compare(node.cmp, kids[0](), kids[1]()), reads);
    }
    if (!['call', 'sum', 'product', 'power'].includes(node.op)) return keep(whole, reads);

    const overC = node.ann.match?.signature.argTypes.every(t => t === 'complex') ?? false;
    const at = kids.map(() => 0 as number | Complex);
    /** The operands, into `at`; false where one is not a number. */
    const read = (): boolean => {
      for (let i = 0; i < kids.length; i++) {
        let v = kids[i]();
        if (v === undefined || typeof v === 'boolean') return false;
        if (typeof v === 'object') {
          if (project.includes(i)) v = realSample(v.re, v.im);
        }
        at[i] = overC && typeof v === 'number' ? { re: v, im: 0 } : v;
      }
      return true;
    };
    if (node.op === 'call') {
      const { name } = symbols.get(node.fn);
      if (kids.length === 2) {
        const both = caller(name);
        return keep(() => (read() ? both(at[0], at[1]) : undefined), reads);
      }
      let real: ReturnType<OperationRegistry['findOperation']> | undefined;
      return keep(() => {
        if (!read()) return undefined;
        if (at.length !== 1 || typeof at[0] !== 'number') return call(name, at);
        real ??= registry.findOperation(name, ['real']);
        if (!real) return undefined;
        try {
          return asNumber(real.evaluate(at[0]));
        } catch {
          // Everything a library's own code throws: left as a call, so that running it says why.
          return undefined;
        }
      }, reads);
    }
    if (node.op === 'power') {
      const { terms } = node;
      const partial = terms.map(
        (b, k) => k < terms.length - 1 && partiallyDefined(b, s => definitions.get(s))
      );
      if (terms.length !== 2 || partial.some(Boolean)) {
        // A base with no value has none under any power, as in `evaluateNode`.
        return keep(
          () =>
            read()
              ? arithmetic(
                  'pow',
                  at,
                  partial.map((p, k) => p && isNone(at[k]))
                )
              : undefined,
          reads
        );
      }
      const pow = caller('pow');
      return keep(() => (read() ? pow(at[0], at[1]) : undefined), reads);
    }
    const combine = caller(node.op === 'sum' ? 'add' : 'multiply');
    return keep(() => {
      if (!read()) return undefined;
      let acc: number | Complex | undefined = at[0];
      for (let k = 1; k < at.length && acc !== undefined; k++) acc = combine(acc, at[k]);
      return acc;
    }, reads);
  };

  /** The members of each list read by the closures of one `prepare` (ticket 2736). */
  const preparedLists = new WeakMap<
    object,
    Map<Node<Capable>, { members: Prepared[]; reads: Reads }>
  >();

  /** `run` with a memo of its own, so that a missing value does not outlive the call. */
  const memoized = (run: () => Value): Value => {
    const outer = memo;
    memo = new Map();
    try {
      return run();
    } finally {
      memo = outer;
    }
  };

  return {
    /**
     * The value of an unannotated node built only from literals, library
     * constants, calls and the definitions given (ticket 1344: a
     * comprehension's condition decided while elaborating), or undefined.
     */
    raw(node: Node<object>, definitions: ReadonlyMap<SymbolId, Node<object>>): Value {
      return memoized(() =>
        evaluate(node as Node<Capable>, definitions as ReadonlyMap<SymbolId, Node<Capable>>)
      );
    },
    /** The value of a constant node, as a literal of the node's type, or undefined. */
    value(node: Node<Capable>, definitions: ReadonlyMap<SymbolId, Node<Capable>>): Value {
      keep = found.get(definitions);
      if (!keep) found.set(definitions, (keep = new Map()));
      try {
        return ofType(
          memoized(() => evaluate(node, definitions)),
          node.ann.type
        );
      } finally {
        keep = undefined;
      }
    },
  };
}

/** A registry result as a number or complex value; anything else is undefined. */
function asNumber(result: unknown): number | Complex | undefined {
  if (typeof result === 'number') return result;
  if (
    typeof result === 'object' &&
    result !== null &&
    typeof (result as Complex).re === 'number' &&
    typeof (result as Complex).im === 'number'
  ) {
    return { re: (result as Complex).re, im: (result as Complex).im };
  }
  return undefined;
}

/**
 * A value as a literal of the node's inferred type. A `real` node computed
 * in ℂ (constraint narrowing, §2.5) becomes its real part when the
 * imaginary part is zero; a mismatch is left unfolded.
 */
function ofType(v: Value, type: Capable['type']): Value {
  if (v === undefined) return undefined;
  switch (type) {
    case 'boolean':
      return typeof v === 'boolean' ? v : undefined;
    case 'real':
      if (typeof v === 'number') return v;
      if (typeof v === 'object' && v.im === 0) return v.re;
      return undefined;
    case 'complex':
      if (typeof v === 'number') return { re: v, im: 0 };
      return typeof v === 'object' ? v : undefined;
  }
}
