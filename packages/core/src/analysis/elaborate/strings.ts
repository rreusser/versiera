/**
 * Strings as values (D52 §6, ticket 1343): templates, `+`, and `==`. A
 * string is its text around the holes of its placeholders (`StringValue`).
 */

import { textIndex } from '../editable.js';
import { textEquality } from '../string-equality.js';
import { serialize } from '../../parser/serialize.js';
import { literal, make, originOf, pickNode } from './nodes.js';
import { fillHole, isFormatHole, isLive, isLiveHole, isTextHole, joinedStrings } from './text.js';
import { FORMAT_MESSAGES, isNumberFormat } from '../number-format.js';
import { componentsOf, describeValue } from './values.js';
import { bare } from './context.js';
import type { TextCondition } from '../string-equality.js';
import { SAME_TEXT, sameTextArguments } from '@versiera/mathlib';
import type { Hole, LiveHole, StringValue, TextHole, TupleValue, Value } from './values.js';
import { ElaborationError, limitError, typeError } from './errors.js';
import { DRAWING_MESSAGES } from '../drawings.js';
import type { Context } from './context.js';
import type { ComparisonOperator, Node } from '../ir.js';
import type { Body, Library } from './nodes.js';
import type { AST, CallExpressionNode, ComparisonNode, TemplateNode } from '../../parser/ast.js';

/** What strings are read with. */
export interface StringParts {
  value: (ast: AST, ctx: Context) => Value;
  /** A value where one is expected: a collection is read once per member. */
  single: (v: Value, ast: AST, ctx: Context) => Value;
  library: Library;
  /** The program's table of editable strings' texts, added to here (ticket 2391). */
  texts: string[];
}

export function createStrings({ value, single, library, texts }: StringParts) {
  const text = (t: string): StringValue => ({ kind: 'string', parts: [t], holes: [], written: t });
  const hole = (h: Hole): StringValue => ({ ...text(''), parts: ['', ''], holes: [h] });

  /** A tuple's pieces, `(x, y)` as it is written (ticket 1391), each number a hole. */
  const tuplePieces = (t: TupleValue, number: (n: Node<object>) => Hole): StringValue[] => [
    ...componentsOf(t).flatMap((c, j) => [
      text(j === 0 ? '(' : ', '),
      ...(c.kind === 'tuple' ? tuplePieces(c, number) : [hole(number(c.node))]),
    ]),
    text(')'),
  ];

  /** `'peak at ${a}'`: each `${…}` a number of the cell (ticket 0469). */
  const template = (ast: TemplateNode, ctx: Context): Value => {
    // A hole that holds a string is spliced in (D52 §6): its parts and
    // its own holes take the placeholder's place.
    const pieces: StringValue[] = [text(ast.parts[0])];
    let written = ast.parts[0];
    ast.holes.forEach((h, k) => {
      const v = single(value(h, ctx), h, ctx);
      const after = ast.parts[k + 1];
      if (v.kind === 'string') {
        pieces.push(v, text(after));
        written += v.written + after;
        return;
      }
      if (v.kind === 'tuple') {
        pieces.push(...tuplePieces(v, n => n), text(after));
        written += `\${${serialize(h)}}${after}`;
        return;
      }
      if (v.kind !== 'scalar') {
        throw new ElaborationError(
          DRAWING_MESSAGES.placeholderType,
          h.range,
          'type',
          'placeholder-value'
        );
      }
      pieces.push(hole(v.node), text(after));
      written += `\${${serialize(h)}}${after}`;
    });
    return joinedStrings(pieces, written);
  };

  /**
   * `format(v, '.2f')` (ticket 2862): the text of a number, or of each
   * number of a tuple, as a d3-format specifier writes it.
   */
  const formatCall = (ast: CallExpressionNode, ctx: Context): Value => {
    if (ast.args.length !== 2) {
      throw typeError(FORMAT_MESSAGES.arity(ast.args.length), ast, 'wrong-argument-count');
    }
    const [v, spec] = ast.args.map(a => single(value(a, ctx), a, ctx));
    if (v.kind !== 'scalar' && v.kind !== 'tuple') {
      throw typeError(FORMAT_MESSAGES.notANumber(describeValue(v)), ast.args[0], 'wrong-argument');
    }
    const written = `\${${serialize(bare(ast))}}`;
    if (spec.kind !== 'string') {
      // A function checked with placeholder numbers for its parameters.
      if (ctx.dry && spec.kind === 'scalar') return { ...text(''), written };
      throw typeError(
        FORMAT_MESSAGES.notAString(describeValue(spec)),
        ast.args[1],
        'wrong-argument'
      );
    }
    if (spec.holes.length > 0) throw limitError('format-chosen', ast.args[1].range);
    const format = spec.parts.join('');
    if (!isNumberFormat(format)) {
      throw typeError(FORMAT_MESSAGES.notASpecifier(format), ast.args[1], 'wrong-argument');
    }
    const number = (at: Node<object>): Hole => ({ at, format });
    return joinedStrings(
      v.kind === 'tuple' ? tuplePieces(v, number) : [hole(number(v.node))],
      written
    );
  };

  /** `s + t` joins two strings (D52 §6): parts in order, holes included. */
  const joinStrings = (
    vs: readonly Value[],
    terms: readonly AST[],
    ast: AST,
    ctx: Context
  ): Value => {
    const bad = vs.findIndex(v => v.kind !== 'string');
    // A function checked with placeholder numbers for its parameters.
    if (bad >= 0 && ctx.dry) return { kind: 'string', parts: [''], holes: [], written: '' };
    if (bad >= 0) {
      // `'a' + 1`: no conversion; a placeholder says what to write.
      const fix = vs
        .map((v, k) => (v.kind === 'string' ? v.written : `\${${serialize(bare(terms[k]))}}`))
        .join('');
      throw typeError(
        `\`${serialize(bare(ast))}\` adds a string and ${describeValue(vs[bad])}; a number is not converted to a string: write '${fix}'`,
        ast,
        'string-arithmetic'
      );
    }
    const strings = vs as readonly StringValue[];
    return joinedStrings(strings, strings.map(t => t.written).join(''));
  };

  /**
   * `s == t`, `s != t` (D52 §6): the same text. Two strings with no
   * placeholders fold; a placeholder is compared by its number (ticket 1373).
   */
  const compareStrings = (
    left: Value,
    right: Value,
    ast: ComparisonNode,
    ctx: Context
  ): Node<object> => {
    const op = ast.operator;
    const written = serialize(bare(ast));
    if ((left.kind !== 'string' || right.kind !== 'string') && ctx.dry) {
      return make({ op: 'literal', value: false }, originOf(ctx, ast), ctx.alloc);
    }
    if (left.kind !== 'string' || right.kind !== 'string') {
      const other = left.kind === 'string' ? right : left;
      throw typeError(
        `\`${written}\` compares a string and ${describeValue(other)}; they are never equal, and a number is not converted to a string`,
        ast,
        'string-arithmetic'
      );
    }
    if (op !== '==' && op !== '!=') {
      throw typeError(
        `\`${written}\`: strings have no order; they compare with == and != only`,
        ast,
        'string-arithmetic'
      );
    }
    const truth = (value: boolean) => make({ op: 'literal', value }, originOf(ctx, ast), ctx.alloc);
    // The same text is a condition on the placeholders' numbers (ticket 1373);
    // a text known only when it runs, on each text it may be.
    const equalTexts = (l: StringValue, r: StringValue): Node<object> => {
      for (const [s, other] of [
        [l, r],
        [r, l],
      ]) {
        const k = s.holes.findIndex(isTextHole);
        if (k < 0) continue;
        const h = s.holes[k] as TextHole;
        const { at, strings } = s.oneOf ?? {
          at: h.at,
          strings: h.of.map(text => fillHole(s, k, text)),
        };
        const each = strings.map(x => equalTexts(x, other));
        const [first] = each;
        return first.op === 'literal' &&
          each.every(n => n.op === 'literal' && n.value === first.value)
          ? first
          : pickNode(at, each, ast, ctx);
      }
      if ([...l.holes, ...r.holes].some(isFormatHole)) {
        throw limitError('formatted-string-use', ast.range);
      }
      if (isLive(l) || isLive(r)) return equalLive(l, r);
      const same: TextCondition<Node<object>> = textEquality(
        l as StringValue & { holes: readonly Node<object>[] },
        r as StringValue & { holes: readonly Node<object>[] }
      );
      if (same.kind === 'true' || same.kind === 'false') return truth(same.kind === 'true');
      return textCondition(same, ast, ctx);
    };
    // With an editable string's text in one (ticket 2391), each text is its
    // index in the program's table, so this compares numbers on any target.
    const equalLive = (l: StringValue, r: StringValue): Node<object> => {
      type Item = string | Node<object> | LiveHole;
      const items = (s: StringValue): Item[] =>
        s.parts.flatMap((p, k): Item[] => [
          ...p,
          ...(k < s.holes.length ? [s.holes[k] as Node<object> | LiveHole] : []),
        ]);
      const [a, b] = [items(l), items(r)];
      const chars = (x: Item, y: Item) => typeof x === 'string' && typeof y === 'string';
      for (const end of ['shift', 'pop'] as const) {
        const i = end === 'shift' ? 0 : -1;
        while (a.length > 0 && b.length > 0 && chars(a.at(i)!, b.at(i)!)) {
          if (a[end]() !== b[end]()) return truth(false);
        }
      }
      const at = (side: readonly Item[]): Node<object> | undefined => {
        const [only] = side;
        if (side.length === 1 && typeof only !== 'string') {
          return isLiveHole(only) ? only.at : undefined;
        }
        return side.every(x => typeof x === 'string')
          ? literal(textIndex(texts, side.join('')), ast, ctx)
          : undefined;
      };
      const [x, y] = [at(a), at(b)];
      if (!x || !y) throw limitError('editable-string-use', ast.range);
      if (x.op === 'literal' && y.op === 'literal') return truth(x.value === y.value);
      return make({ op: 'compare', cmp: '==', left: x, right: y }, originOf(ctx, ast), ctx.alloc);
    };
    const equal = equalTexts(left, right);
    if (op === '==') return equal;
    if (equal.op === 'literal') return truth(equal.value !== true);
    return make({ op: 'not', arg: equal }, originOf(ctx, ast), ctx.alloc);
  };

  /** A `TextCondition` as IR: `NaN` is the one number not equal to itself. */
  const textCondition = (c: TextCondition<Node<object>>, ast: AST, ctx: Context): Node<object> => {
    const node = (body: Body) => make(body, originOf(ctx, ast), ctx.alloc);
    const cmp = (cmp: ComparisonOperator, l: Node<object>, r: Node<object>) =>
      node({ op: 'compare', cmp, left: l, right: r });
    // Without the complex library every number is real: `re(h)` is `h`, `im(h)` is 0.
    const part = (name: 're' | 'im', of: Node<object>) => {
      const fn = library(name);
      if (fn) return node({ op: 'call', fn, args: [of] });
      return name === 're' ? of : node({ op: 'literal', value: 0 });
    };
    const isNaN = (v: Node<object>) => cmp('!=', v, v);
    switch (c.kind) {
      case 'true':
      case 'false':
        return node({ op: 'literal', value: c.kind === 'true' });
      case 'and':
      case 'or':
        return node({ op: c.kind, terms: c.terms.map(t => textCondition(t, ast, ctx)) });
      case 'same': {
        // Equal numbers, or both parts NaN where either is.
        const partSame = (name: 're' | 'im') => {
          const [a, b] = [part(name, c.left), part(name, c.right)];
          return node({
            op: 'or',
            terms: [cmp('==', a, b), node({ op: 'and', terms: [isNaN(a), isNaN(b)] })],
          });
        };
        return node({ op: 'and', terms: [partSame('re'), partSame('im')] });
      }
      case 'is': {
        // Part by part, so a NaN part matches only NaN.
        const { re, im } = c.value;
        const partIs = (name: 're' | 'im', v: number) => {
          const p = part(name, c.hole);
          return Number.isNaN(v) ? isNaN(p) : cmp('==', p, node({ op: 'literal', value: v }));
        };
        return node({ op: 'and', terms: [partIs('re', re), partIs('im', im)] });
      }
      case 'text': {
        // Decided when it runs (ticket 1955): 1 where the texts are the same.
        const literal = (v: number) => node({ op: 'literal', value: v });
        const args = sameTextArguments(c.left, c.right, literal);
        return cmp('==', node({ op: 'call', fn: library(SAME_TEXT)!, args }), literal(1));
      }
    }
  };

  return { template, joinStrings, compareStrings, formatCall };
}
