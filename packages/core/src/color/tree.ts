/**
 * A color as data (D40 C1, C10; ticket 1311): a small tree of color
 * functions whose inputs are real leaves. The analysis builds one with
 * IR nodes as its leaves (`ColorTree<Node<A>>`) and plans one with each
 * leaf saying where its number comes from (`ColorTree<ColorLeafPlan>`).
 * Ticket 1974's evaluator computes a tree's color; this file only says
 * what a tree is, so `color/` stays a leaf that imports nothing outside
 * itself.
 */

import type { Rgba } from './css.js';
import type { PhaseStyle } from './arb.js';
import { COLOR_MAPS } from './maps.js';

/** A gradient's space, as `gradient`'s first argument writes it. */
export type GradientSpace = 'oklab' | 'srgb' | 'linear';

/** The spaces `gradient` takes, in the order a message lists them. */
export const GRADIENT_SPACES: readonly GradientSpace[] = ['oklab', 'srgb', 'linear'];

/** A color: color functions over real leaves `L` (D40 C1, C10). */
export type ColorTree<L> =
  /** `color('…')`, parsed when it is elaborated and stored unclamped (D40 C4). */
  | { op: 'css'; rgba: Rgba; text: string }
  /** A built-in map: `map` is a `COLOR_MAPS` name, such as `'viridis'`. */
  | { op: 'map'; map: string; t: L }
  /** An Arb phase style (ticket 2236): a phase `t` in turns and a lightness `l`. */
  | { op: 'phaseStyle'; style: PhaseStyle; t: L; l: L }
  | { op: 'rgb' | 'hsl' | 'oklch'; channels: readonly [L, L, L]; alpha?: L }
  | {
      op: 'interpolateOklab' | 'interpolateSRGB' | 'interpolateLinear';
      a: ColorTree<L>;
      b: ColorTree<L>;
      t: L;
    }
  /**
   * `gradient(space, t, c0, c1, …)` (D40 C3, ticket 0568): two or more
   * evenly spaced stops, mixed in `space` at `t` clamped to [0, 1].
   */
  | { op: 'gradient'; space: GradientSpace; stops: readonly ColorTree<L>[]; t: L }
  | { op: 'withAlpha'; color: ColorTree<L>; alpha: L }
  | { op: 'lighten' | 'darken'; color: ColorTree<L>; amount: L }
  | { op: 'fallback'; color: ColorTree<L>; otherwise: ColorTree<L> }
  /**
   * `if(c, yes, no)` between two colors (D45 B3, ticket 2536): `t` is 1
   * where `c` holds and 0 where it does not. Undefined only where `t` or
   * the color chosen is, unlike a mix, which is undefined where either is.
   * `text` is the call as written.
   */
  | { op: 'if'; no: ColorTree<L>; yes: ColorTree<L>; t: L; text: string };

/** `tree` with every leaf replaced by `f(leaf, k)`, `k` its place in `colorLeaves`. */
export function mapColorTree<L, M>(tree: ColorTree<L>, f: (leaf: L, k: number) => M): ColorTree<M> {
  let k = 0;
  const leaf = (l: L): M => f(l, k++);
  const walk = (t: ColorTree<L>): ColorTree<M> => {
    switch (t.op) {
      case 'css':
        return t;
      case 'map':
        return { op: 'map', map: t.map, t: leaf(t.t) };
      case 'phaseStyle': {
        const x = leaf(t.t);
        return { op: 'phaseStyle', style: t.style, t: x, l: leaf(t.l) };
      }
      case 'rgb':
      case 'hsl':
      case 'oklch': {
        const channels = [leaf(t.channels[0]), leaf(t.channels[1]), leaf(t.channels[2])] as const;
        return t.alpha === undefined
          ? { op: t.op, channels }
          : { op: t.op, channels, alpha: leaf(t.alpha) };
      }
      case 'interpolateOklab':
      case 'interpolateSRGB':
      case 'interpolateLinear': {
        const a = walk(t.a);
        const b = walk(t.b);
        return { op: t.op, a, b, t: leaf(t.t) };
      }
      case 'gradient': {
        const stops = t.stops.map(walk);
        return { op: 'gradient', space: t.space, stops, t: leaf(t.t) };
      }
      case 'withAlpha': {
        const color = walk(t.color);
        return { op: 'withAlpha', color, alpha: leaf(t.alpha) };
      }
      case 'lighten':
      case 'darken': {
        const color = walk(t.color);
        return { op: t.op, color, amount: leaf(t.amount) };
      }
      case 'fallback': {
        const color = walk(t.color);
        return { op: 'fallback', color, otherwise: walk(t.otherwise) };
      }
      case 'if': {
        const no = walk(t.no);
        const yes = walk(t.yes);
        return { op: 'if', no, yes, t: leaf(t.t), text: t.text };
      }
    }
  };
  return walk(tree);
}

/** The leaves of `tree` in a fixed order: depth first, left to right, as written. */
export function colorLeaves<L>(tree: ColorTree<L>): L[] {
  const out: L[] = [];
  mapColorTree(tree, l => out.push(l));
  return out;
}

/**
 * The first of `colorLeaves(tree)`, or undefined for a tree with none,
 * without listing the rest (ticket 2745): asked at each read of a named
 * color, where a color mixed from the one before it, n times over, listed
 * n² leaves.
 */
export function firstColorLeaf<L>(tree: ColorTree<L>): L | undefined {
  const first = (trees: readonly ColorTree<L>[], otherwise?: L): L | undefined => {
    for (const t of trees) {
      const found = firstColorLeaf(t);
      if (found !== undefined) return found;
    }
    return otherwise;
  };
  switch (tree.op) {
    case 'css':
      return undefined;
    case 'map':
    case 'phaseStyle':
      return tree.t;
    case 'rgb':
    case 'hsl':
    case 'oklch':
      return tree.channels[0];
    case 'interpolateOklab':
    case 'interpolateSRGB':
    case 'interpolateLinear':
      return first([tree.a, tree.b], tree.t);
    case 'gradient':
      return first(tree.stops, tree.t);
    case 'withAlpha':
      return first([tree.color], tree.alpha);
    case 'lighten':
    case 'darken':
      return first([tree.color], tree.amount);
    case 'fallback':
      return first([tree.color, tree.otherwise]);
    case 'if':
      return first([tree.no, tree.yes], tree.t);
  }
}

/**
 * Where a tree's constant numbers sit (ticket 1974), from one walk in
 * `colorLeaves` order (depth first, left to right): each `css` node
 * gives its four channels r, g, b, a; each `map` node the map's place in
 * `COLOR_MAPS`, its row (ticket 2061), before its `t`; and each constant
 * leaf its value. Any other leaf gives nothing. `leaf[k]` is the position of leaf `k`'s value,
 * `css[j]` that of the `j`-th `css` node's first channel, and `map[j]`
 * that of the `j`-th `map` node's row. The positions
 * depend only on the tree's shape and on which leaves `constant` gives a
 * number for, never on the values: so not on which map a `map` node
 * names.
 */
export function colorConstantPositions<L>(
  tree: ColorTree<L>,
  constant: (leaf: L) => number | undefined
): { values: number[]; leaf: (number | undefined)[]; css: number[]; map: number[] } {
  const values: number[] = [];
  const leafAt: (number | undefined)[] = [];
  const css: number[] = [];
  const map: number[] = [];
  const leaf = (l: L) => {
    const v = constant(l);
    leafAt.push(v === undefined ? undefined : values.length);
    if (v !== undefined) values.push(v);
  };
  const walk = (t: ColorTree<L>): void => {
    switch (t.op) {
      case 'css':
        css.push(values.length);
        values.push(...t.rgba);
        return;
      case 'map': {
        const row = COLOR_MAPS.findIndex(m => m.name === t.map);
        if (row < 0) throw new Error(`no color map ${t.map}`);
        map.push(values.length);
        values.push(row);
        leaf(t.t);
        return;
      }
      case 'phaseStyle':
        leaf(t.t);
        leaf(t.l);
        return;
      case 'rgb':
      case 'hsl':
      case 'oklch':
        t.channels.forEach(leaf);
        if (t.alpha !== undefined) leaf(t.alpha);
        return;
      case 'interpolateOklab':
      case 'interpolateSRGB':
      case 'interpolateLinear':
        walk(t.a);
        walk(t.b);
        leaf(t.t);
        return;
      case 'gradient':
        t.stops.forEach(walk);
        leaf(t.t);
        return;
      case 'withAlpha':
        walk(t.color);
        leaf(t.alpha);
        return;
      case 'lighten':
      case 'darken':
        walk(t.color);
        leaf(t.amount);
        return;
      case 'fallback':
        walk(t.color);
        walk(t.otherwise);
        return;
      case 'if':
        walk(t.no);
        walk(t.yes);
        leaf(t.t);
        return;
    }
  };
  walk(tree);
  return { values, leaf: leafAt, css, map };
}

/**
 * A planned tree's constants in a fixed order (ticket 1974): depth first,
 * left to right; a `css` node gives its four channels, a `map` node its
 * row (ticket 2061), a `constant` leaf its value. A field's module names
 * the `n`-th `c_<property>_<n>`, so a name depends only on the tree's shape.
 */
export function colorConstants(tree: ColorTree<{ kind: string; value?: number }>): number[] {
  return colorConstantPositions(tree, l => (l.kind === 'constant' ? l.value : undefined)).values;
}
