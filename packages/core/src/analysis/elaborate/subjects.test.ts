/**
 * The subjects of `elaborate` that are modules (ticket 2836), each read with
 * a small reader of its own: numbers, strings, arithmetic, and the names a
 * test gives a value. No program, resolver or plan is needed.
 */

import test from 'tape';
import { isRealValue, isStringValue } from '../../values/main.js';
import type { AST, CallExpressionNode, ComparisonNode } from '../../parser/ast.js';
import {
  isCallExpressionNode,
  isComparisonNode,
  isExpressionStatementNode,
  isIdentifierNode,
  isPowerNode,
  isProductNode,
  isSumNode,
  isTemplateNode,
  isValueNode,
} from '../../parser/ast.js';
import { parse } from '../../parser/parse.js';
import { tokenize } from '../../parser/tokenize.js';
import type { Node, NodeId } from '../ir.js';
import { children } from '../ir.js';
import { nodeText } from '../node-text.js';
import type { ResolvedCell } from '../resolve.js';
import type { Symbol as SymbolDef, SymbolId } from '../symbols.js';
import { symbolId } from '../symbols.js';
import type { Context, DisplayFits, FunctionValue } from './context.js';
import { newPass } from './context.js';
import { createColors } from './colors.js';
import { createDerivatives } from './derivatives.js';
import { ElaborationError } from './errors.js';
import { createFits } from './fits.js';
import { constant, literal, make, originOf } from './nodes.js';
import { createRoots } from './roots.js';
import { createStrings } from './strings.js';
import type { Collection, StringValue, Value } from './values.js';

/** `x` is an axis; every other name is a cell's, unless a test gives it a value. */
const symbols = {
  get: (id: SymbolId): SymbolDef =>
    ({ kind: id === symbolId('x') ? 'axis' : 'definition', id, name: String(id) }) as SymbolDef,
};
const library = (name: string): SymbolId | undefined => symbolId(name);
const scalar = (node: Node<object>): Value => ({ kind: 'scalar', node });
const string = (text: string): StringValue => ({
  kind: 'string',
  parts: [text],
  holes: [],
  written: text,
});

/** The written expression, and the context and parts that read it. */
function reading(source: string, given: Record<string, Value> = {}) {
  const top = parse(tokenize(source));
  const ast = isExpressionStatementNode(top) ? top.expression : top;
  let id = 0;
  const ctx: Context = {
    cell: { id: 'c', source, bindings: new Map() } as unknown as ResolvedCell,
    subst: new Map(),
    inlining: [],
    pass: newPass(),
    alloc: () => ++id as NodeId,
  };
  const number = (a: AST, c: Context): Node<object> => asScalar(value(a, c), a, c);
  const value = (a: AST, c: Context): Value => {
    const node = (body: Parameters<typeof make>[0]) => scalar(make(body, originOf(c, a), c.alloc));
    if (isExpressionStatementNode(a)) return value(a.expression, c);
    if (isValueNode(a) && isStringValue(a.value)) return string(a.value.value);
    if (isValueNode(a) && isRealValue(a.value)) return scalar(literal(a.value.value, a, c));
    if (isTemplateNode(a)) return strings.template(a, c);
    if (isIdentifierNode(a)) return given[a.name] ?? node({ op: 'ref', symbol: symbolId(a.name) });
    if (isSumNode(a)) return node({ op: 'sum', terms: a.terms.map(t => number(t, c)) });
    if (isProductNode(a)) return node({ op: 'product', terms: a.factors.map(t => number(t, c)) });
    if (isPowerNode(a)) return node({ op: 'power', terms: a.terms.map(t => number(t, c)) });
    if (isCallExpressionNode(a)) {
      return node({ op: 'call', fn: symbolId('sin'), args: a.args.map(t => number(t, c)) });
    }
    throw new Error(`the test's reader does not read ${a.type}`);
  };
  const single = (v: Value): Value => v;
  const asScalar = (v: Value, a: AST, _c: Context): Node<object> => {
    if (v.kind === 'scalar') return v.node;
    throw new ElaborationError('not a number', a.range, 'type', 'number-needed');
  };
  const reader = { value, single, asScalar, library };
  const strings = createStrings({ ...reader, texts: [] });
  return { ast, ctx, reader, strings };
}

/** What `f` throws, as its message. */
function refusal(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (e instanceof ElaborationError) return e.message;
    throw e;
  }
  return 'nothing thrown';
}

const text = (n: Node<object>): string => nodeText(n, symbols as never);
const numberOf = (v: Value): Node<object> => (v as Extract<Value, { kind: 'scalar' }>).node;

test('strings: a template joins the strings and numbers its placeholders hold', t => {
  const { ast, ctx, reader } = reading("'n = ${n}, ${name}!'", { name: string('a') });
  const s = reader.value(ast, ctx) as StringValue;
  t.deepEqual(s.parts, ['n = ', ', a!'], 'a string is part of the text');
  t.deepEqual(
    s.holes.map(h => text(h as Node<object>)),
    ['n'],
    'a number is a hole'
  );
  t.end();
});

test('strings: == is decided where it can be, and is a condition otherwise', t => {
  const compared = (source: string): string => {
    const { ast, ctx, reader, strings } = reading(source);
    if (!isComparisonNode(ast)) throw new Error('not a comparison');
    const { left, right } = ast as ComparisonNode;
    return text(
      strings.compareStrings(reader.value(left, ctx), reader.value(right, ctx), ast, ctx)
    );
  };
  t.equal(compared("'ab' == 'ab'"), 'true');
  t.equal(compared("'ab' != 'ab'"), 'false');
  t.equal(compared("'a${n}' == 'b'"), 'false', 'at any number');
  t.match(compared("'a${n}' == 'a2'"), /re\(n\) == 2/, 'a condition on the number');
  t.match(
    refusal(() => compared("'a' < 'b'")),
    /strings have no order/
  );
  t.match(
    refusal(() => compared("'a' == 1")),
    /compares a string and a number/
  );
  t.end();
});

const themed = (source: string, themeColors?: string[]) => {
  const { ast, ctx, reader } = reading(source);
  const colors = createColors({
    ...reader,
    known: constant,
    theme: themeColors ? { themeColors } : {},
  });
  const call = ast as CallExpressionNode;
  const name = isIdentifierNode(call.callee) ? call.callee.name : '';
  return (colors.colorCall(call, name as never, ctx) as Extract<Value, { kind: 'color' }>).tree;
};

test('colors: a call is a tree over its numbers, and a string is the color it names', t => {
  t.deepEqual(themed("color('#f00')"), { op: 'css', rgba: [1, 0, 0, 1], text: '#f00' });
  const rgb = themed('rgb(1, n, 0)');
  t.equal(rgb.op, 'rgb');
  t.deepEqual(rgb.op === 'rgb' && rgb.channels.map(text), ['1', 'n', '0']);
  const spelled = themed("color('hsl(${h} 50% 50%)')");
  t.equal(spelled.op, 'hsl', 'a placeholder in a channel function is that function');
  t.match(
    refusal(() => themed('rgb(1)')),
    /rgb/
  );
  t.end();
});

test('colors: themeColor wraps around the theme, and needs one', t => {
  const theme = ['#f00', '#0f0'];
  const at = (n: string) => {
    const tree = themed(`themeColor(${n})`, theme);
    return tree.op === 'css' ? tree.text : tree.op;
  };
  t.deepEqual(['0', '1', '2', '3'].map(at), ['#f00', '#0f0', '#f00', '#0f0']);
  t.equal(at('n'), 'rgb', 'known only when it runs: each channel is picked');
  t.match(
    refusal(() => themed('themeColor(0)')),
    /this plot has none/
  );
  t.end();
});

/** A fit call read in the display cell `c/fill-color` of `c`, or outside a display. */
function fitted(sources: readonly string[], inDisplay = true) {
  const declared: SymbolDef[] = [];
  let fits: ReturnType<typeof createFits> | undefined;
  return sources.map(source => {
    const { ast, ctx, reader } = reading(source);
    fits ??= createFits({ ...reader, symbols, declare: s => declared.push(s) });
    const own: DisplayFits = { owner: 'c', display: 'c/fill-color', added: [], calls: new Map() };
    const call = ast as CallExpressionNode;
    const name = (call.callee as { name: string }).name as 'normalize' | 'centered';
    const pass = inDisplay ? { ...ctx.pass, fits: own } : ctx.pass;
    const node = numberOf(fits.fitCall(call, name, { ...ctx, pass }));
    return { node, calls: fits.commit(own), declared: declared.map(s => String(s.id)) };
  });
}

test('fits: a call is arithmetic on what the viewer measures', t => {
  const [first, again, other] = fitted(['normalize(x)', 'normalize(x)', 'centered(x)']);
  t.deepEqual(first.declared.slice(0, 2), ['fit:c/0/lo', 'fit:c/0/hi']);
  t.deepEqual(
    first.calls.map(c => [c.index, c.kind, c.text]),
    [[0, 'normalize', 'x']]
  );
  t.equal(again.calls[0].index, 0, 'one expression is measured once for a drawing');
  t.equal(other.calls[0].index, 1, 'another call has a place of its own');
  t.end();
});

test('fits: ends that are written need no drawing, and measured ones do', t => {
  const [{ node, calls, declared }] = fitted(['normalize(x, 0, 2)'], false);
  t.deepEqual([calls.length, declared.length], [0, 0], 'nothing registered');
  t.deepEqual(children(node).length, 2, 'the quotient');
  t.match(
    refusal(() => fitted(['normalize(x)'], false)),
    /normalize|display/
  );
  t.end();
});

function solver(source: string, samples?: readonly number[]) {
  const { ast, ctx, reader } = reading(source);
  const listed = (ordered: boolean, items: readonly Value[], a: AST, c: Context): Collection => ({
    kind: 'collection',
    ordered,
    count: literal(items.length, a, c),
    items,
    member: 'number',
  });
  const roots = createRoots({
    ...reader,
    closed: reader.value,
    asComplex: items => items[0],
    symbols,
    complexVariable: undefined,
    known: constant,
    readsOf: () => ({ rate: 0 }),
    membersOf: (a, _name, _call, c) => samples?.map(z => scalar(literal(z, a, c))),
    listed,
    inRange: (_i, _count, v) => v,
    freshIndex: name => symbolId(name),
  });
  return { ast: ast as CallExpressionNode, ctx, ...roots };
}

test('roots: a polynomial is expanded into its coefficients, lowest first', t => {
  const of = (source: string) => {
    const { ast, ctx, rootsSet } = solver(source);
    const items = (rootsSet(symbolId('roots'), ast, ctx) as Collection).items!;
    const [first] = items.map(numberOf);
    return [items.length, ...children(first).map(n => constant(n) ?? text(n))];
  };
  t.deepEqual(of('roots((x - 1) * (x - 2))'), [2, 0, 2, -3, 1], 'its index, then 2 - 3x + x²');
  t.deepEqual(of('roots((x + 1)^3)'), [3, 0, 1, 3, 3, 1]);
  t.deepEqual(of('roots(x^2 - n)').slice(0, 2), [2, 0], 'a coefficient may be a slider');
  t.match(
    refusal(() => of('roots(sin(x))')),
    /applies a function to its variable/
  );
  t.match(
    refusal(() => of('roots(2^x)')),
    /its variable is in an exponent/
  );
  t.end();
});

test('zeros: the function is sampled at every point, and the last member counts them', t => {
  const { ast, ctx, aaaSet } = solver('zeros(sin(x), Z)', [1, 2, 3]);
  const c = aaaSet(symbolId('zeros'), 'zeros', ast, ctx) as Collection;
  t.equal(c.most, 2, 'one fewer than the points');
  const member = numberOf(c.at!(literal(0, ast, ctx)));
  t.deepEqual(children(member).map(text), ['0', '1', '2', '3', 'sin(1)', 'sin(2)', 'sin(3)']);
  const unknown = solver('zeros(sin(x), Z)');
  t.match(
    refusal(() => unknown.aaaSet(symbolId('zeros'), 'zeros', unknown.ast, unknown.ctx)),
    /follows a slider/
  );
  t.end();
});

test('derivatives: diff takes a function and returns the function of its rate', t => {
  const { ast, ctx, reader } = reading('diff(f)');
  const call = ast as CallExpressionNode;
  const cell = {
    ...ctx.cell,
    bindings: new Map([[call.callee, symbolId('diff')]]),
  } as unknown as ResolvedCell;
  const site: Context = { ...ctx, cell };
  const square: FunctionValue = {
    kind: 'function',
    key: 'user:f',
    text: 'f',
    params: ['u'],
    apply: ([a], at, c) =>
      scalar(
        make(
          { op: 'product', terms: [numberOf(a as Value), numberOf(a as Value)] },
          originOf(c, at),
          c.alloc
        )
      ),
  };
  const variables: string[] = [];
  const checked: Value[] = [];
  const derivativesOf = (f: FunctionValue | undefined) =>
    createDerivatives({
      ...reader,
      symbols: {
        get: id =>
          id === symbolId('diff')
            ? ({ kind: 'language-function', id, name: 'diff' } as SymbolDef)
            : symbols.get(id),
      },
      functionValue: () => f,
      ruleOf: () => undefined,
      variable: name => {
        variables.push(name);
        return symbolId(`diff/${name}`);
      },
      readsAxes: () => false,
      recordChecked: v => checked.push(v),
      mustBeReal: () => t.fail('a product needs no real argument'),
    });
  const { derivativeFunction } = derivativesOf(square);
  const rate = derivativeFunction(call, site)!;
  t.deepEqual([rate.text, rate.key, rate.params], ['diff(f)', 'diff(user:f)', ['u']]);
  const at3 = numberOf(rate.apply([scalar(literal(3, call, site))], call, site));
  t.equal(constant(at3), 6, 'the rate of u² at 3');
  t.deepEqual(variables, ['u'], 'in a variable of its own');
  t.equal(constant(numberOf(checked[0])), 9, 'f(3) is typed, so that its errors show');
  t.match(
    refusal(() => derivativesOf({ ...square, params: ['u', 'v'] }).derivativeFunction(call, site)),
    /f/,
    'diff takes a function of one number'
  );
  t.end();
});
