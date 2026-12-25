/**
 * One expression as code of its inputs (`createMath().code` and `.shader`,
 * ticket 2828), written by the code generator a plot's kernels use
 * (`Lowerer`) and with the algorithms a plot chooses. The result is always
 * one expression. What it computes on the way goes inside a function
 * called where it is written on JavaScript, and in a function of its own,
 * beside the library's helpers, on WGSL.
 */

import type { AnalyzedExpression } from '../analysis/analyze.js';
import type { ValueShape } from '../analysis/cell-value.js';
import type { Capable } from '../analysis/capability.js';
import type { CompileContext } from '../analysis/input.js';
import type { Node } from '../analysis/ir.js';
import { limitMessage } from '../analysis/limits.js';
import type { Plan } from '../analysis/plan.js';
import { NOT_DRAWN_WGSL, jsRealSample, wgslRealSample } from '../analysis/realness.js';
import { conjunction, Lowerer, type Env } from './stage-codegen.js';

/** Code that calls functions its module must have. */
export interface ShaderCode {
  /** One expression of the inputs. */
  code: string;
  /**
   * The functions it calls, by name. The name is the function's: two
   * expressions that need one function have it under one name, so a module
   * for both declares it once. WGSL takes them in any order.
   */
  helpers: Readonly<Record<string, string>>;
}

/** An input of the expression, held by an axis of the program or by a complex definition. */
export interface CodeInput {
  name: string;
  symbol: string;
  complex: boolean;
}

/** No slots and no stages: the code reads its inputs by name. */
const NO_PLAN: Pick<Plan, 'slots' | 'hoisted' | 'stages'> = { slots: [], hoisted: {}, stages: [] };

/** Lowers over `inputs`, noting which of them the code reads. */
function lowererOf(
  { program }: AnalyzedExpression,
  inputs: readonly CodeInput[],
  target: 'js-eval' | 'wgsl',
  ctx: CompileContext
): { lowerer: Lowerer; read: ReadonlySet<CodeInput> } {
  const bySymbol = new Map(inputs.map(input => [input.symbol, input]));
  const read = new Set<CodeInput>();
  const nameOf = (symbol: string, complex: boolean): string | undefined => {
    const input = bySymbol.get(symbol);
    if (input?.complex !== complex) return undefined;
    read.add(input);
    return input.name;
  };
  const env: Env = {
    axis: symbol => nameOf(symbol, false),
    point: undefined,
    alone: { complex: symbol => nameOf(symbol, true) },
  };
  return { lowerer: new Lowerer(program, NO_PLAN as Plan, ctx, target, env), read };
}

/** A number of the value, and whether its value is complex (`AnalyzedExpression.complex`). */
interface NumberOf {
  node: Node<Capable>;
  complex: boolean;
}

/** The numbers of a value, in the order it is written. */
function numbersOf(shape: ValueShape, expression: AnalyzedExpression): NumberOf[] {
  if (shape.kind === 'string') throw new Error(limitMessage('compile-value', 'this is a string'));
  if (shape.kind !== 'number') return shape.items.flatMap(item => numbersOf(item, expression));
  const node = expression.program.definitions.get(shape.symbol);
  if (!node) throw new Error(`${shape.symbol} has no value`);
  return [{ node, complex: node.ann.type === 'complex' && expression.complex.has(shape.symbol) }];
}

/**
 * JavaScript that gives the value: a number (`NaN` where it has none), a
 * boolean, `{ re, im }` for a complex value, or an array of the items of a
 * tuple, a list or a set. It calls the library's functions by the names
 * `registry.runtimeBindings()` gives them.
 */
export function jsExpression(
  expression: AnalyzedExpression,
  shape: ValueShape,
  inputs: readonly CodeInput[],
  ctx: CompileContext
): string {
  const { lowerer } = lowererOf(expression, inputs, 'js-eval', ctx);
  const numbers = numbersOf(shape, expression);
  const { temps, values } = lowerer.lowerRoots(numbers.map(n => n.node));
  const lines = [...temps];
  const texts = values.map((value, k) => {
    const { node, complex } = numbers[k];
    if (complex || node.ann.type !== 'complex') return value;
    lines.push(`const _v${k} = ${value};`);
    return jsRealSample(`_v${k}`);
  });
  const text = arraysOf(shape, texts[Symbol.iterator]());
  return lines.length === 0
    ? text
    : `(() => { ${lines.map(line => line.trim()).join(' ')} return ${text}; })()`;
}

/** The value's items as nested arrays, each number the next of `texts`. */
function arraysOf(shape: ValueShape, texts: Iterator<string>): string {
  if (!('items' in shape)) return texts.next().value as string;
  return `[${shape.items.map(item => arraysOf(item, texts)).join(', ')}]`;
}

/**
 * WGSL that gives the value: an `f32`, a `bool`, or a `vec2<f32>` for a
 * complex value. Where it has none it is the not-drawn marker a plot's
 * shaders give, since WGSL has no reliable `NaN`.
 */
export function wgslExpression(
  expression: AnalyzedExpression,
  shape: ValueShape,
  inputs: readonly CodeInput[],
  ctx: CompileContext
): ShaderCode {
  if (shape.kind !== 'number') {
    throw new Error(
      limitMessage('compile-value', `this is a ${shape.kind}, and the target is wgsl`)
    );
  }
  const [{ node, complex }] = numbersOf(shape, expression);
  const { lowerer, read } = lowererOf(expression, inputs, 'wgsl', ctx);
  const { temps, values } = lowerer.lowerRoots([node]);
  const lines = [...temps];
  let [value] = values;
  const type = complex ? 'vec2<f32>' : node.ann.type === 'boolean' ? 'bool' : 'f32';
  if (node.ann.type === 'complex' && !complex) {
    lines.push(`let _v = ${value};`);
    value = wgslRealSample('_v');
  }
  if (lowerer.guards.length > 0) {
    const holds = conjunction(lowerer.guards);
    if (type === 'bool') value = `(${holds} && ${value})`;
    else {
      const none = complex ? `vec2<f32>(${NOT_DRAWN_WGSL}, 0.0)` : NOT_DRAWN_WGSL;
      value = `select(${none}, ${value}, ${holds})`;
    }
  }
  const helpers = Object.fromEntries(lowerer.helpers);
  if (lines.length === 0) return { code: value, helpers };
  const used = inputs.filter(input => read.has(input));
  const parameters = used.map(i => `${i.name}: ${i.complex ? 'vec2<f32>' : 'f32'}`).join(', ');
  const rest =
    `(${parameters}) -> ${type} {\n` +
    `${lines.map(line => `  ${line}\n`).join('')}  return ${value};\n}`;
  const name = `expression_${textHash(rest)}`;
  return {
    code: `${name}(${used.map(i => i.name).join(', ')})`,
    helpers: { ...helpers, [name]: `fn ${name}${rest}` },
  };
}

/** A name for a text: FNV-1a, 32 bits, in base 36. */
function textHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36);
}
