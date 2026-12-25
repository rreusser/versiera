/**
 * The uniform slots of a plan (`stage.ts`, step 1): which subtrees are
 * computed once and read by the stages that need them, and their ids.
 *
 * In two parts, because an id depends on every slot of the program (the
 * sliders and hosts are named first, so a derived id never takes a user's
 * name). `SlotDrafts` hoists, giving each slot a key; `Slots`, which its
 * `name` makes, has the ids.
 */

import type { Capable } from './capability.js';
import type { DrawnProgram } from './drawable.js';
import type { HostName } from './input.js';
import type { Node, NodeId } from './ir.js';
import {
  children,
  definitionBody,
  listMisplaced,
  longChain,
  pickList,
  pickMembers,
  walkNodes,
} from './ir.js';
import { sliderDefault, sliderRange } from './live-cells.js';
import type { SlotId, StageId, UniformSlot, ValuePlan } from './plan.js';
import { readsOf } from './rate.js';
import type { FitEnd, SymbolId } from './symbols.js';

/** The derived-slot stage's id, when there is one: it always runs first. */
export const UNIFORMS_STAGE: StageId = 's0';

/** A subtree read by several derived slots is a slot of its own from this many operations. */
const SHARED_FROM = 32;

type Hash = Node<Capable>['hash'];
type Pick = Extract<Node<Capable>, { op: 'pick' }>;

/** A slot before ids are assigned. */
type PendingSlot =
  | { kind: 'slider'; symbol: SymbolId }
  | { kind: 'host'; symbol: SymbolId; name: HostName }
  | { kind: 'fit'; symbol: SymbolId; cellId: string; index: number; end: FitEnd; value?: number }
  | { kind: 'derived'; node: Node<Capable>; block?: { id: number; index: number; size: number } };

/** A value that is one number for the whole cell: folded, or a slot by its key. */
export type ValueDraft =
  | { kind: 'constant'; value: number | { re: number; im: number } }
  | { kind: 'key'; key: string };

/** The key of a slider's, a host value's or a fitted number's slot. */
export const symbolKey = (symbol: SymbolId): string => `sym:${symbol}`;

export class SlotDrafts {
  /** Every slot so far, by key, in the order they were asked for. */
  private readonly pending = new Map<string, PendingSlot>();
  /** The slot each hoisted node is read from. */
  private readonly keyOfNode = new Map<NodeId, string>();
  /**
   * The slots only `share` made, each with the nodes that read it. A
   * block with the same value as a member takes the slot's place (ticket
   * 2600), so a value is computed into one slot, not two.
   */
  private readonly sharedOnly = new Map<string, NodeId[]>();
  /** The block member that holds a value, by the value's hash. */
  private readonly inBlock = new Map<Hash, string>();
  private readonly blocks = new Map<string, number>();
  /** The keys of each list hoisted as a block (ticket 2736): every pick of it has the same. */
  private readonly listBlocks = new Map<NodeId, string[]>();
  /** The nodes `blocksUnder` has walked: a subtree's blocks are hoisted once. */
  private readonly walked = new Set<NodeId>();
  /** The lists whose members `share` was asked about: once is every time. */
  private readonly listsShared = new Set<NodeId>();
  /** How many operations each node writes inline, up to `SHARED_FROM`. */
  private readonly written = new Map<NodeId, number>();
  /** `uniformMembers` of each pick asked about: a walk asks of one pick under each reader. */
  private readonly uniformPicks = new Map<NodeId, boolean>();
  /** `uniformMembers` of each list, which every pick of it asks (ticket 2736). */
  private readonly uniformLists = new Map<NodeId, boolean>();

  constructor(private readonly program: DrawnProgram) {}

  /** The slot of a slider, a host value or a fitted number. */
  addSymbol(symbol: SymbolId): string {
    const key = symbolKey(symbol);
    if (!this.pending.has(key)) {
      const s = this.program.symbols.get(symbol);
      this.pending.set(
        key,
        s.kind === 'host'
          ? { kind: 'host', symbol, name: s.name }
          : s.kind === 'fit'
            ? {
                kind: 'fit',
                symbol,
                cellId: s.cellId,
                index: s.index,
                end: s.end,
                ...(s.value !== undefined ? { value: s.value } : {}),
              }
            : { kind: 'slider', symbol }
      );
    }
    return key;
  }

  /** The slot of a uniform value: a symbol's own, or a derived one. */
  hoist(node: Node<Capable>): string {
    if (node.op === 'list') listMisplaced(node, 'was to be a slot');
    if (this.hasOwnSlot(node) && node.op === 'ref') return this.addSymbol(node.symbol);
    const key = `hash:${node.hash}`;
    if (!this.pending.has(key)) this.addDerived(key, { kind: 'derived', node });
    this.sharedOnly.delete(key);
    return key;
  }

  /** `hoist`, for a node that a stage's code reads from the slot. */
  read(node: Node<Capable>): string {
    const key = this.hoist(node);
    this.keyOfNode.set(node.id, key);
    return key;
  }

  /** A value that is one number for the whole cell. */
  value(node: Node<Capable>): ValueDraft {
    if (node.op === 'literal' && typeof node.value !== 'boolean') {
      return { kind: 'constant', value: node.value };
    }
    if (node.ann.rate.kind === 'constant') return { kind: 'constant', value: Number.NaN };
    return { kind: 'key', key: this.read(node) };
  }

  /**
   * Hoist the maximal uniform subtrees under `root`; returns their keys.
   * The walk stops at subtrees whose hash is in `stop` (a field's baked
   * subtrees, wherever they occur: their uniforms are the bake's).
   */
  hoistUnder(root: Node<Capable>, stop?: ReadonlySet<Hash>): Set<string> {
    const keys = new Set<string>();
    const seen = new Set<NodeId>();
    const enter = (node: Node<Capable>): readonly Node<Capable>[] | undefined => {
      if (stop?.has(node.hash)) return undefined;
      const rate = node.ann.rate.kind;
      if (rate === 'constant') return undefined;
      // A list is its members (ticket 2736): each a slot where it is
      // uniform, the list never.
      if (node.op === 'list') return node.members;
      if (rate === 'uniform' && !this.canHoist(node)) return children(node);
      if (rate === 'uniform' && node.ann.type !== 'boolean') {
        keys.add(this.read(node));
        return undefined;
      }
      if (node.op === 'pick' && this.uniformMembers(node)) {
        walkNodes(node.terms[0], enter, seen);
        // A list's keys are added once for the picks of it under this root.
        const list = pickList(node);
        if (list && seen.has(list.id)) return undefined;
        if (list) seen.add(list.id);
        for (const key of this.hoistBlock(node)) keys.add(key);
        return undefined;
      }
      const body = definitionBody(node, this.program);
      return body ? [body] : children(node);
    };
    walkNodes(root, enter, seen);
    return keys;
  }

  /**
   * Whether a uniform value may be a slot. A fitted number (ticket 1982)
   * is read as its own slot, never inside a derived one: on a field the
   * viewer may write it on the GPU, where a slot the CPU derives from it
   * would not follow (ticket 1314).
   */
  canHoist(node: Node<Capable>): boolean {
    return this.hasOwnSlot(node) || !this.readsFit(node);
  }

  /** The slots with their ids. `members` are the families' parameters, each a slot its stage writes. */
  name(members: readonly SymbolId[]): Slots {
    return new Slots(this.program, this.pending, this.keyOfNode, members);
  }

  /** A slider, a host value and a fitted number are slots of their own. */
  private hasOwnSlot(node: Node<Capable>): boolean {
    if (node.op !== 'ref') return false;
    const s = this.program.symbols.get(node.symbol);
    return (
      (s.kind === 'definition' && s.slider !== undefined) || s.kind === 'host' || s.kind === 'fit'
    );
  }

  private readsFit(node: Node<Capable>): boolean {
    return readsOf(node.ann.rate).some(r => this.program.symbols.get(r).kind === 'fit');
  }

  /** A derived slot reads the sliders and host values under it, and the blocks. */
  private addDerived(key: string, slot: Extract<PendingSlot, { kind: 'derived' }>): void {
    this.pending.set(key, slot);
    for (const symbol of readsOf(slot.node.ann.rate)) this.addSymbol(symbol);
    this.blocksUnder(slot.node);
  }

  private writtenSize(node: Node<Capable>): number {
    const { written, program } = this;
    const known = written.get(node.id);
    if (known !== undefined) return known;
    // A list writes its members and nothing of its own (ticket 2736), so
    // that what reads one is as large as with its members written out.
    let n = node.op === 'list' ? 0 : 1;
    if (!this.hasOwnSlot(node)) {
      const body = definitionBody(node, program);
      if (body && !written.has(body.id)) {
        const left = (s: SymbolId) => {
          const b = program.definitions.get(s);
          return b && written.has(b.id) ? undefined : b;
        };
        for (const b of longChain(node, left)) this.writtenSize(b);
      }
      for (const c of body ? [body] : children(node)) {
        if (n >= SHARED_FROM) break;
        n += this.writtenSize(c);
      }
    }
    written.set(node.id, n);
    return n;
  }

  /**
   * A subtree that derived slots read more than once is a slot of its own
   * (ticket 2220): lists built one from another (`U2` from `U1`'s members)
   * share their members' nodes, and written out at each read they are a
   * tree, exponential in how many lists there are.
   */
  private share(node: Node<Capable>): void {
    if (
      node.ann.rate.kind !== 'uniform' ||
      (node.ann.type !== 'real' && node.ann.type !== 'complex') ||
      this.hasOwnSlot(node) ||
      this.keyOfNode.has(node.id) ||
      this.readsFit(node) ||
      this.writtenSize(node) < SHARED_FROM
    ) {
      return;
    }
    const key = `hash:${node.hash}`;
    const readers = this.sharedOnly.get(key);
    const known = this.inBlock.get(node.hash) ?? (this.pending.has(key) ? key : undefined);
    this.keyOfNode.set(node.id, known ?? this.hoist(node));
    if (known === undefined) this.sharedOnly.set(key, [node.id]);
    else readers?.push(node.id);
  }

  /**
   * The blocks a derived slot reads (ticket 2168): a list of uniforms read
   * inside it at an index it loops over (`sum(C[q], q in 0..N)`) is
   * computed once, as for a stage that reads it, not once per read.
   */
  private blocksUnder(root: Node<Capable>): void {
    // Without recursion along definitions: a chain may be long (ticket 2604).
    const stack = [root];
    for (let node = stack.pop(); node; node = stack.pop()) {
      if (this.walked.has(node.id)) {
        // A list read again (ticket 2736) is its members read again, as
        // they were under each reader with the list written out; a list
        // is never a slot.
        if (node.op !== 'list') this.share(node);
        else if (!this.listsShared.has(node.id)) {
          this.listsShared.add(node.id);
          for (const member of node.members) this.share(member);
        }
        continue;
      }
      this.walked.add(node.id);
      if (node.ann.rate.kind === 'constant') continue;
      if (node.op === 'pick' && this.uniformMembers(node)) {
        this.blocksUnder(node.terms[0]);
        this.hoistBlock(node);
        continue;
      }
      const body = definitionBody(node, this.program);
      if (body) stack.push(body);
      else stack.push(...[...children(node)].reverse());
    }
  }

  /**
   * A pick by a number whose members are all uniform numbers of one type
   * (ticket 2168: a list of sliders' values read at an index that varies
   * per sample). Its members are one block of slots, consecutive in the
   * slot array, so a JS kernel reads member `i` by its offset.
   */
  private uniformMembers(node: Pick): boolean {
    let uniform = this.uniformPicks.get(node.id);
    if (uniform === undefined) {
      const members = pickMembers(node);
      if (node.terms[0].ann.type === 'boolean' || members.length < 2) uniform = false;
      else {
        const list = node.terms[1].op === 'list' ? node.terms[1] : undefined;
        uniform = (list && this.uniformLists.get(list.id)) ?? this.allUniform(members);
        if (list) this.uniformLists.set(list.id, uniform);
      }
      this.uniformPicks.set(node.id, uniform);
    }
    return uniform;
  }

  private allUniform(members: readonly Node<Capable>[]): boolean {
    const type = members[0].ann.type;
    return members.every(
      m =>
        m.ann.rate.kind === 'uniform' &&
        m.ann.type === type &&
        (type === 'real' || type === 'complex') &&
        !this.hasOwnSlot(m) &&
        !this.readsFit(m)
    );
  }

  /** Hoist a block's members, each its own slot; equal blocks share theirs. */
  private hoistBlock(pick: Pick): string[] {
    const list = pickList(pick);
    const known = list && this.listBlocks.get(list.id);
    if (known) return known;
    const keys = this.hoistMembers(pickMembers(pick));
    if (list) this.listBlocks.set(list.id, keys);
    return keys;
  }

  private hoistMembers(members: readonly Node<Capable>[]): string[] {
    const hashes = members.map(m => m.hash).join(',');
    const id = this.blocks.get(hashes) ?? this.blocks.size;
    this.blocks.set(hashes, id);
    return members.map((node, index) => {
      const key = `block:${id}:${index}`;
      if (!this.pending.has(key)) {
        this.addDerived(key, {
          kind: 'derived',
          node,
          block: { id, index, size: members.length },
        });
        if (!this.inBlock.has(node.hash)) this.inBlock.set(node.hash, key);
        const twin = `hash:${node.hash}`;
        for (const reader of this.sharedOnly.get(twin) ?? []) this.keyOfNode.set(reader, key);
        if (this.sharedOnly.delete(twin)) this.pending.delete(twin);
      }
      this.keyOfNode.set(node.id, key);
      return key;
    });
  }
}

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** The slots, named. */
export class Slots {
  /** Every slot, by id. */
  readonly all: UniformSlot[] = [];
  /** What the `cpu-uniforms` stage computes, in the order it does. */
  readonly derived: { slot: SlotId; node: Node<Capable> }[] = [];
  private readonly idOfKey = new Map<string, SlotId>();
  private readonly idOfMember = new Map<SymbolId, SlotId>();
  private readonly typeOf: ReadonlyMap<SlotId, 'real' | 'complex'>;

  constructor(
    private readonly program: DrawnProgram,
    private readonly pending: ReadonlyMap<string, PendingSlot>,
    private readonly keyOfNode: ReadonlyMap<NodeId, string>,
    members: readonly SymbolId[]
  ) {
    const claim = this.assignIds();
    for (const [key, p] of pending) {
      const id = this.id(key);
      this.all.push(this.describe(id, p));
      if (p.kind === 'derived') this.derived.push({ slot: id, node: p.node });
    }
    for (const symbol of members) {
      const id = claim(`u_${program.symbols.get(symbol).name}_member`);
      this.idOfMember.set(symbol, id);
      this.all.push({ id, type: 'real', source: { kind: 'member', symbol } });
    }
    this.all.sort((a, b) => byText(a.id, b.id));
    this.typeOf = new Map(this.all.map(s => [s.id, s.type]));
  }

  id(key: string): SlotId {
    return this.idOfKey.get(key)!;
  }

  /** The slot of a slider, a host value or a fitted number. */
  ofSymbol(symbol: SymbolId): SlotId {
    return this.id(symbolKey(symbol));
  }

  /** The slot a family's stage writes `symbol` to, per member (ticket 1346). */
  ofMember(symbol: SymbolId): SlotId {
    return this.idOfMember.get(symbol)!;
  }

  /** The ids of `keys`, each once, sorted. */
  ids(keys: Iterable<string>): SlotId[] {
    return [...new Set([...keys].map(k => this.id(k)))].sort(byText);
  }

  /** `ids` in §5's field order: complex (vec2) slots first, then real, each by slot id. */
  layout(keys: Iterable<string>): SlotId[] {
    const rank = (id: SlotId) => (this.typeOf.get(id) === 'complex' ? 0 : 1);
    return this.ids(keys).sort((a, b) => rank(a) - rank(b) || byText(a, b));
  }

  value(v: ValueDraft): ValuePlan {
    return v.kind === 'constant' ? v : { kind: 'slot', slot: this.id(v.key) };
  }

  /** The stage that computes `keys`' slots, when one is derived. */
  stageFor(keys: Iterable<string>): StageId[] {
    return [...keys].some(k => this.pending.get(k)?.kind === 'derived') ? [UNIFORMS_STAGE] : [];
  }

  /** The slot each hoisted node is read from. */
  hoisted(): Record<NodeId, SlotId> {
    const out: Record<NodeId, SlotId> = {};
    for (const [node, key] of [...this.keyOfNode].sort(([a], [b]) => a - b)) {
      out[node] = this.id(key);
    }
    return out;
  }

  /**
   * Sliders and hosts by name, then derived slots in hoisting order.
   * Returns what claims one more id.
   *
   * An id is an identifier in generated code (JS, WGSL). A symbol's
   * name need not be one: the window's corners (`view.x0`, ticket 1301)
   * have a dot, and a collection written in a cell (`x^2 + y^2 = {1, 2}`,
   * ticket 2264) names its member by its source text. Every run of other
   * characters becomes one `_`.
   */
  private assignIds(): (raw: string) => SlotId {
    const taken = new Set<SlotId>();
    const claim = (raw: string): SlotId => {
      const want = raw
        .replace(/[^A-Za-z0-9_]+/g, '_')
        .replace(/_+$/, '')
        .replace(/__+/g, '_');
      let id = want;
      for (let k = 1; taken.has(id); k++) id = `${want}_${k}`;
      taken.add(id);
      return id;
    };
    for (const [key, p] of [...this.pending].sort(([a], [b]) => byText(a, b))) {
      if (p.kind === 'derived') continue;
      this.idOfKey.set(key, claim(`u_${this.program.symbols.get(p.symbol).name}`));
    }
    let derivedCount = 0;
    for (const [key, p] of this.pending) {
      if (p.kind !== 'derived') continue;
      if (p.block) {
        // A block's ids sort in member order: `u_l0_00`, `u_l0_01`, …
        const digits = String(p.block.size - 1).length;
        const index = String(p.block.index).padStart(digits, '0');
        this.idOfKey.set(key, claim(`u_l${p.block.id}_${index}`));
        continue;
      }
      let id: SlotId;
      do id = `u_d${derivedCount++}`;
      while (taken.has(id));
      taken.add(id);
      this.idOfKey.set(key, id);
    }
    return claim;
  }

  private describe(id: SlotId, p: PendingSlot): UniformSlot {
    switch (p.kind) {
      case 'slider':
        return {
          id,
          type: 'real',
          source: {
            kind: 'slider',
            symbol: p.symbol,
            default: sliderDefault(p.symbol, this.program),
            ...sliderRange(p.symbol, this.program),
          },
        };
      case 'host':
        return { id, type: 'real', source: { kind: 'host', name: p.name, symbol: p.symbol } };
      case 'fit':
        return {
          id,
          type: 'real',
          source: {
            kind: 'fit',
            cellId: p.cellId,
            index: p.index,
            end: p.end,
            symbol: p.symbol,
            ...(p.value !== undefined ? { value: p.value } : {}),
          },
        };
      case 'derived':
        return {
          id,
          type: p.node.ann.type === 'complex' ? 'complex' : 'real',
          source: {
            kind: 'derived',
            stage: UNIFORMS_STAGE,
            node: p.node.id,
            reads: [...readsOf(p.node.ann.rate)].sort(),
          },
        };
    }
  }
}
