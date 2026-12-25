/**
 * A node of the IR as source-like text, for messages and `describe`
 * (ticket 0535). Its own module so that any phase can word a message
 * with it (ticket 2094).
 */

import { readSameText, SAME_TEXT } from '@versiera/mathlib';
import { pickList } from './ir.js';
import type { Node } from './ir.js';
import type { SymbolTable } from './symbols.js';

const PRECEDENCE: Partial<Record<Node<unknown>['op'], number>> = {
  or: 1,
  and: 2,
  compare: 3,
  sum: 4,
  product: 5,
  power: 6,
  not: 7,
};

/**
 * A node as source-like text: names for symbols, `**` for powers. For
 * humans only. The IR writes `a - b` as `a + -1 * b` and `a / b` as
 * `a * b ** -1`; this writes them back as the source does (ticket 0535).
 *
 * At most `NODE_TEXT_LIMIT` characters, the rest written `…` (ticket
 * 0961). Inlining shares an argument read three times, so the IR is a
 * DAG, but its text writes every path: `N8(z)` with `N(w)` reading `w`
 * three times was 112 kB and took seconds to print for every node of the
 * plan. Each node's text is built once, from its children's shortened
 * texts, so printing a whole program is linear in its nodes.
 */
export function nodeText(node: Node<unknown>, symbols: SymbolTable): string {
  return formatNode(node, symbols).text;
}

/** The longest `nodeText`, in characters, before the `…`. */
export const NODE_TEXT_LIMIT = 2000;

/** `text` cut to `NODE_TEXT_LIMIT` characters and an ellipsis. */
function shortened(f: Formatted): Formatted {
  if (f.text.length <= NODE_TEXT_LIMIT) return f;
  // Whole code points, so a cut never splits a surrogate pair; text with
  // none is cut as it is, which is much faster (ticket 2220).
  const start = f.text.slice(0, NODE_TEXT_LIMIT + 1);
  const head = /[\uD800-\uDFFF]/.test(start)
    ? Array.from(start).slice(0, NODE_TEXT_LIMIT).join('')
    : start.slice(0, NODE_TEXT_LIMIT);
  return { text: `${head}…`, prec: f.prec };
}

/** Each node's text, per symbol table: a shared node is printed once. */
const formatted = new WeakMap<SymbolTable, WeakMap<object, Formatted>>();

/** The number before `i`: `i`, `-i`, `2i`. */
const unit = (im: number) => (im === 1 ? '' : im === -1 ? '-' : String(im));

/** The precedence of a negation (`-x`): it binds as a product does. */
const NEGATION = 5;

interface Formatted {
  readonly text: string;
  /** The precedence of the text's outermost operator. */
  readonly prec: number;
}

function negativeLiteral(node: Node<unknown>): number | undefined {
  return node.op === 'literal' && typeof node.value === 'number' && node.value < 0
    ? node.value
    : undefined;
}

/** `b ** -k` (a literal `k > 0`): a denominator `b ** k`. */
function denominator(node: Node<unknown>): { base: Node<unknown>; exponent: number } | undefined {
  if (node.op !== 'power' || node.terms.length !== 2) return undefined;
  const k = negativeLiteral(node.terms[1]);
  return k === undefined ? undefined : { base: node.terms[0], exponent: -k };
}

function formatNode(node: Node<unknown>, symbols: SymbolTable): Formatted {
  let memo = formatted.get(symbols);
  if (!memo) formatted.set(symbols, (memo = new WeakMap()));
  const hit = memo.get(node);
  if (hit) return hit;
  const out = shortened(formatNodeOnce(node, symbols));
  memo.set(node, out);
  return out;
}

function formatNodeOnce(node: Node<unknown>, symbols: SymbolTable): Formatted {
  const prec = PRECEDENCE[node.op] ?? 8;
  const wrap = (child: Node<unknown>, min: number) => {
    const f = formatNode(child, symbols);
    return f.prec < min ? `(${f.text})` : f.text;
  };
  switch (node.op) {
    case 'literal': {
      const v = node.value;
      if (typeof v === 'object') {
        return v.re === 0
          ? { text: `${unit(v.im)}i`, prec: v.im < 0 ? NEGATION : 8 }
          : { text: `(${v.re} ${v.im < 0 ? '-' : '+'} ${unit(Math.abs(v.im))}i)`, prec: 8 };
      }
      return { text: String(v), prec: typeof v === 'number' && v < 0 ? NEGATION : 8 };
    }
    case 'ref': {
      const { kind, name } = symbols.get(node.symbol);
      // `@pointer`'s parts (ticket 1391) are written as its components.
      if (name === 'pointer.x' || name === 'pointer.y') {
        return { text: `@pointer[${name === 'pointer.x' ? 0 : 1}]`, prec };
      }
      // A value the viewer sets is written with its `@`.
      if (kind === 'host' && !name.startsWith('view.')) return { text: `@${name}`, prec };
      return { text: name, prec };
    }
    case 'call':
      if (symbols.get(node.fn).name === SAME_TEXT) {
        // Ticket 1955: the two strings it compares, as they were written.
        const [left, right] = readSameText(
          node.args,
          a => (a.op === 'literal' && typeof a.value === 'number' ? a.value : NaN),
          a => `\${${nodeText(a, symbols)}}`
        );
        return { text: `'${left}' == '${right}'`, prec: PRECEDENCE.compare ?? 0 };
      }
      return {
        text: `${symbols.get(node.fn).name}(${node.args.map(a => nodeText(a, symbols)).join(', ')})`,
        prec,
      };
    case 'sum': {
      // `view(u, v)` expanded (ticket 1301) is written as the call again:
      // its x is `view(u, 0)[0]`, its y `view(0, v)[1]`, which are exact.
      const fraction = viewFraction(node, symbols);
      if (fraction) {
        const u = nodeText(fraction.of, symbols);
        return {
          text: fraction.axis === 0 ? `view(${u}, 0)[0]` : `view(0, ${u})[1]`,
          prec: 8,
        };
      }
      const parts = node.terms.map((t, i) => {
        if (i === 0) return wrap(t, prec);
        const f = formatNode(t, symbols);
        // A negated term (`-1 * b`, `-2 * b`, `-3`) is written `- b`.
        if (f.prec === NEGATION && f.text.startsWith('-')) return `- ${f.text.slice(1)}`;
        return `+ ${f.prec < prec + 1 ? `(${f.text})` : f.text}`;
      });
      return { text: parts.join(' '), prec };
    }
    case 'product': {
      const terms = [...node.terms];
      let negative = false;
      const k = terms.length > 1 ? negativeLiteral(terms[0]) : undefined;
      const literal = terms[0];
      if (k !== undefined && literal.op === 'literal') {
        negative = true;
        if (k === -1) terms.shift();
        else terms[0] = { ...literal, value: -k } as Node<unknown>;
      }
      const numerator: string[] = [];
      const divisors: string[] = [];
      for (const t of terms) {
        const d = denominator(t);
        if (!d) numerator.push(wrap(t, prec + 1));
        else
          divisors.push(
            d.exponent === 1 ? wrap(d.base, prec + 1) : `${wrap(d.base, 7)} ** ${d.exponent}`
          );
      }
      const body =
        (numerator.length > 0 ? numerator.join(' * ') : '1') +
        divisors.map(d => ` / ${d}`).join('');
      return negative ? { text: `-${body}`, prec: NEGATION } : { text: body, prec };
    }
    case 'power': {
      const d = denominator(node);
      if (d) {
        const below = d.exponent === 1 ? wrap(d.base, 6) : `${wrap(d.base, 7)} ** ${d.exponent}`;
        return { text: `1 / ${below}`, prec: PRECEDENCE.product! };
      }
      // Right-associative: only a left operand needs parentheses at equal precedence.
      return {
        text: node.terms
          .map((t, i) => wrap(t, i === node.terms.length - 1 ? prec : prec + 1))
          .join(' ** '),
        prec,
      };
    }
    case 'and':
      return { text: node.terms.map(t => wrap(t, prec + 1)).join(' && '), prec };
    case 'or':
      return { text: node.terms.map(t => wrap(t, prec + 1)).join(' || '), prec };
    case 'not':
      return { text: `!${wrap(node.arg, prec)}`, prec };
    case 'compare':
      // `text$same(…) == 1` is the comparison of the strings (ticket 1955).
      if (node.left.op === 'call' && symbols.get(node.left.fn).name === SAME_TEXT) {
        return formatNode(node.left, symbols);
      }
      return {
        text: `${wrap(node.left, prec + 1)} ${node.cmp} ${wrap(node.right, prec + 1)}`,
        prec,
      };
    case 'reduce': {
      // As written (D53 §6): `sum(body, k in a..b)`, `k in a..b..h`.
      const [a, b, h] = node.bounds.map(n => wrap(n, 7));
      const k = symbols.get(node.symbol).name;
      const range = h === undefined || h === '1' ? `${a}..${b}` : `${a}..${b}..${h}`;
      return {
        text: `${node.reducer}(${nodeText(node.body, symbols)}, ${k} in ${range})`,
        prec: 8,
      };
    }
    case 'list':
      // Ticket 2736: the members as a call's arguments or between a list's
      // brackets are written, which is where a list node is.
      return { text: node.members.map(n => nodeText(n, symbols)).join(', '), prec: 8 };
    case 'pick': {
      const list = pickList(node);
      if (list) {
        return {
          text: `[${nodeText(list, symbols)}][${nodeText(node.terms[0], symbols)}]`,
          prec: 8,
        };
      }
      const [i, ...members] = node.terms;
      // `if(c, a, b)` (D45, ticket 1061): `pick(c, b, a)`, as written, with
      // the pairs of one call in one call and a missing last value left out.
      if (node.origin.conditional && members.length === 2) {
        const args: string[] = [];
        let n: Node<unknown> | undefined = node;
        while (n) {
          const terms: readonly Node<unknown>[] = (n as Extract<Node<unknown>, { op: 'pick' }>)
            .terms;
          const [c, otherwise, value] = terms;
          args.push(nodeText(c, symbols), nodeText(value, symbols));
          const next: Node<unknown> = otherwise;
          if (next.origin.missing) n = undefined;
          else if (
            next.op === 'pick' &&
            next.origin.conditional?.call === node.origin.conditional.call &&
            next.terms.length === 3
          ) {
            n = next;
          } else {
            args.push(nodeText(next, symbols));
            n = undefined;
          }
        }
        return { text: `if(${args.join(', ')})`, prec: 8 };
      }
      // Ticket 1372: member `i` of the members written out, as `[…][i]`.
      return {
        text: `[${members.map(n => nodeText(n, symbols)).join(', ')}][${nodeText(i, symbols)}]`,
        prec: 8,
      };
    }
    case 'flow': {
      // Ticket 1347: component `index` of the state, as `flow(…)[k]`.
      const start = node.start.map(n => nodeText(n, symbols)).join(', ');
      return {
        text: `flow(…, (${start}), ${nodeText(node.time, symbols)})[${node.index}]`,
        prec: 8,
      };
    }
    case 'iterate': {
      // Ticket 2160: component `index` of the state after `count` steps.
      const start = node.start.map(n => nodeText(n, symbols)).join(', ');
      const what = node.counter ? 'fold' : 'iterate';
      const done = node.done ? ', …' : '';
      const x = node.start.length === 1 ? start : `(${start})`;
      const read = node.start.length === 1 ? '' : `[${node.index}]`;
      return {
        text: `${what}(…, ${x}, ${nodeText(node.count, symbols)}${done})${read}`,
        prec: 8,
      };
    }
  }
}

/** A window corner's host name, if `node` reads one (ticket 1301). */
function cornerOf(node: Node<unknown>, symbols: SymbolTable): string | undefined {
  if (node.op !== 'ref') return undefined;
  const s = symbols.get(node.symbol);
  return s.kind === 'host' && s.name.startsWith('view.') ? s.name : undefined;
}

/**
 * `lo + f * (hi + -1 * lo)` over a window axis's corners, as `view(u, v)`
 * expands (ticket 1301): the axis (0 for x, 1 for y) and the fraction `f`.
 */
export function viewFraction(
  node: Node<unknown>,
  symbols: SymbolTable
): { axis: 0 | 1; of: Node<unknown> } | undefined {
  if (node.op !== 'sum' || node.terms.length !== 2) return undefined;
  const [lo, scaled] = node.terms;
  const loName = cornerOf(lo, symbols);
  if (!loName || !loName.endsWith('0') || scaled.op !== 'product' || scaled.terms.length !== 2) {
    return undefined;
  }
  const [of, span] = scaled.terms;
  if (span.op !== 'sum' || span.terms.length !== 2) return undefined;
  const [hi, minusLo] = span.terms;
  const hiName = cornerOf(hi, symbols);
  if (!hiName || hiName !== `${loName.slice(0, -1)}1`) return undefined;
  if (
    minusLo.op !== 'product' ||
    minusLo.terms.length !== 2 ||
    minusLo.terms[0].op !== 'literal' ||
    minusLo.terms[0].value !== -1 ||
    cornerOf(minusLo.terms[1], symbols) !== loName
  ) {
    return undefined;
  }
  return { axis: loName === 'view.x0' ? 0 : 1, of };
}
