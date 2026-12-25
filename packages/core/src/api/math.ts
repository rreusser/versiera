/**
 * `@versiera/core` convenience entry point — the recommended default.
 *
 * Instantiates and wires the whole library (type registry, a real+complex
 * library, compiler, CAS) so callers don't repeat boilerplate. Raw
 * building blocks remain importable from the package's subpaths /
 * barrel for power users who want to assemble their own context.
 *
 * This entry has the JIT capability: it compiles expressions to a JS
 * string and runs them via `new Function` (fast). Where a page's content
 * security policy forbids that, or with `unsafeEval: false`, it runs the
 * same code as closures, several times slower (ticket 0857). To be sure
 * from the code alone (a sandbox, supply-chain assurance), import
 * `@versiera/core/safe` instead — a separate entry whose import graph
 * provably cannot construct a function from a string.
 */

import type { CompilationTarget, Constraint } from '@versiera/mathlib';
import { analyzeExpression, type AnalyzedExpression } from '../analysis/analyze.js';
import type { ValueShape } from '../analysis/cell-value.js';
import type { CompileContext, ProgramInput } from '../analysis/input.js';
import { limitMessage } from '../analysis/limits.js';
import { withinTheStack } from '../analysis/overflow.js';
import { createCASContext } from '../cas/context.js';
import { simplify } from '../cas/simplify.js';
import { normalizeConstraintMap, type ConstraintSpec } from '../compiler/constraint-helpers.js';
import {
  jsExpression,
  wgslExpression,
  type CodeInput,
  type ShaderCode,
} from '../compiler/expression-code.js';
import { toLatex } from '../compiler/latex.js';
import { compileProgram } from '../compiler/program.js';
import { instantiateKernels, type CodeOptions as RunOptions } from '../evaluator/kernels.js';
import { isExpressionStatementNode, isFunctionDefinitionNode, type AST } from '../parser/ast.js';
import { collectFreeIdentifiers } from '../parser/free-identifiers.js';
import { parse } from '../parser/parse.js';
import { serialize } from '../parser/serialize.js';
import { tokenize } from '../parser/tokenize.js';
import { firstError, MathCore, type CoreOptions, type Prepared } from './core.js';
import { inlineBindings } from './inlining/substitute.js';
import { programOf } from './program.js';
import { lowerFitCalls } from './fit-calls.js';

export type { ShaderCode } from '../compiler/expression-code.js';
export type { Trust, CoreOptions, MathValue } from './core.js';
export interface MathOptions extends CoreOptions, RunOptions {}

export interface CodeOptions {
  target?: CompilationTarget;
  /**
   * `{ x: 'nonnegative' }` shorthand or full `{ x: { domain, bounds } }`.
   * A non-real domain (`'complex'`, `'imaginary'`) makes the variable a
   * complex input.
   */
  constraints?: Record<string, string | ConstraintSpec>;
}

/** JIT-backed math context. Has the `new Function` capability. */
export class JitMath extends MathCore {
  private readonly unsafeEval: boolean;

  constructor(options: MathOptions = {}) {
    super(options);
    this.unsafeEval = options.unsafeEval ?? true;
  }

  protected override prepare(input: ProgramInput): Prepared {
    const { value: compiled, diagnostics } = compileProgram(input, { registry: this.ops });
    const made = instantiateKernels(compiled, this.ops, { unsafeEval: this.unsafeEval });
    return {
      plan: compiled.plan,
      kernels: made.kernels,
      steps: made.steps,
      diagnostics: [...diagnostics, ...made.diagnostics],
    };
  }

  /** Render an expression as LaTeX. */
  latex(expr: string): string {
    return toLatex(parse(tokenize(expr)), { registry: this.ops });
  }

  /**
   * An expression as text for a target (default `'js-eval'`): always one
   * expression. Names given by `define` are read, except in LaTeX, which
   * prints them.
   *
   * JavaScript and WGSL are what a plot runs, over ℂ where that matters
   * (ticket 0498). The value is a number, or complex where the expression
   * is written with `i` or has a complex input:
   *
   * | | a number | no value there | a complex value |
   * |---|---|---|---|
   * | JavaScript | `number` | `NaN` | `{ re, im }` |
   * | WGSL | `f32` | `3.4028234e38` | `vec2<f32>` |
   *
   * WGSL has no reliable `NaN`, so it gives the marker a plot's shaders do.
   * JavaScript gives a tuple, a list or a set as an array of its items; a
   * shader has no one type for one, so ask for an item, `p[0]`.
   *
   * The code calls functions by name: on JavaScript the library's
   * (`registry.runtimeBindings()`), and on WGSL those `shader` returns.
   *
   * A free variable is a real number unless `constraints` says it may not
   * be (`{ z: 'complex' }` or `'imaginary'`): then it is a complex input,
   * `{ re, im }` or a `vec2<f32>` (ticket 0987).
   */
  code(expr: string, options: CodeOptions = {}): string {
    const { target = 'js-eval' } = options;
    if (target === 'wgsl') return this.shader(expr, options).code;
    if (target === 'js-eval' || target === 'js-runtime') {
      return this.written(expr, options, jsExpression);
    }
    const constraints = constraintsOf(options);
    const cas = createCASContext(this.ops, constraints, 'complex');
    const simplified = (ast: AST) => (this.optimize ? simplify(ast, cas) : ast);
    const ast = parse(tokenize(expr));
    if (target === 'string') return serialize(simplified(inlineBindings(ast, this.defs)));
    // LaTeX is the expression as written, `p[k]` and its definitions' names included.
    const written = simplified(lowerFitCalls(ast, name => this.defs.has(name)));
    return toLatex(written, { registry: this.ops });
  }

  /**
   * `code` for WGSL with the functions it calls: a module that declares
   * each of `helpers` can use the expression. They are keyed by name, so
   * two expressions' helpers merge into one module (ticket 2828).
   */
  shader(expr: string, options: Pick<CodeOptions, 'constraints'> = {}): ShaderCode {
    return this.written(expr, options, wgslExpression);
  }

  /** Analyze an expression as a plot does, its inputs read by name, and write it. */
  private written<T>(
    expr: string,
    options: CodeOptions,
    write: (
      expression: AnalyzedExpression,
      shape: ValueShape,
      inputs: readonly CodeInput[],
      ctx: CompileContext
    ) => T
  ): T {
    const ast = parse(tokenize(expr));
    const aFunction = () => limitMessage('compile-value', `\`${serialize(ast)}\` is a function`);
    if (isFunctionDefinitionNode(isExpressionStatementNode(ast) ? ast.expression : ast)) {
      throw new Error(aFunction());
    }
    // A plot gives `@time` and the like their values, and no name in the
    // code can be spelled so (D63).
    const host = [...collectFreeIdentifiers(ast)].find(name => name.startsWith('@'));
    if (host) throw new Error(limitMessage('compile-value', `a plot gives \`${host}\` its value`));
    const { input, cell, inputs } = programOf({
      ast,
      definitions: this.statements,
      isInput: name => !this.fnNames.has(name) && !Object.hasOwn(this.constants, name),
      simplify: this.optimize,
      axes: constraintsOf(options) ?? new Map<string, Constraint>(),
    });
    const ctx = { registry: this.ops };
    return withinTheStack(input, within => {
      const { value: expression, diagnostics } = analyzeExpression(within, ctx);
      const error = firstError(diagnostics, cell);
      if (error) throw new Error(error);
      const { shape } = expression;
      if (!shape) throw new Error(aFunction());
      return write(expression, shape, inputs, ctx);
    });
  }
}

const constraintsOf = ({ constraints = {} }: CodeOptions): Map<string, Constraint> | undefined =>
  normalizeConstraintMap(
    Object.fromEntries(
      Object.entries(constraints).map(([name, spec]) => [
        name,
        typeof spec === 'string' ? { domain: spec as ConstraintSpec['domain'] } : spec,
      ])
    )
  );

/** Create a JIT-backed math context preloaded with a real+complex library. */
export function createMath(options?: MathOptions): JitMath {
  return new JitMath(options);
}
