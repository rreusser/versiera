/**
 * Capability-free core shared by the two entry points.
 *
 * SECURITY: this module — and everything it imports — must never be able
 * to construct a function from a string. It deliberately does NOT import
 * `../evaluator/kernels.js` (the only module with `new Function`), or
 * anything that transitively reaches it, except for types. The `@versiera/core/safe` entry point depends only on this
 * core, so its import graph provably lacks the capability.
 *
 * The main `@versiera/core` entry extends this core with a `new Function`
 * JIT path; that capability lives there, not here.
 */

import { tokenize } from '../parser/tokenize.js';
import { parse } from '../parser/parse.js';
import { parseRecovering } from '../parser/recover.js';
import { serialize } from '../parser/serialize.js';
import { collectFreeIdentifiers } from '../parser/free-identifiers.js';
import {
  isAssignmentExpressionNode,
  isExpressionStatementNode,
  isFunctionDefinitionNode,
  type AST,
} from '../parser/ast.js';
import type { OperationRegistry, MultiTargetLibrary } from '@versiera/mathlib';
import { composeRegistry } from '../registry/compose-registry.js';
import { simplify } from '../cas/simplify.js';
import { createCASContext, type CASContext } from '../cas/context.js';
import type { Diagnostic, ProgramInput } from '../analysis/input.js';
import type { Plan } from '../analysis/plan.js';
import { isConditionalName } from '../analysis/conditional.js';
import { isFitFunctionName } from '../analysis/fit.js';
import { limitMessage } from '../analysis/limits.js';
import type { StageKernels } from '../evaluator/kernels.js';
import type { StepCounter } from '../evaluator/steps.js';
import { valueRunner } from '../evaluator/value.js';
import { astAsBindings, type Binding } from './inlining/binding.js';
import { collectCallees, programOf } from './program.js';

export type Trust = 'all' | 'untrusted';

/**
 * What an expression evaluates to: a number, or for a tuple (D52 §3), a
 * list or a set (D53) an array of its items, `(1, (2, 3))` as `[1, [2, 3]]`. The methods
 * that return one are typed `number` unless asked otherwise:
 * `evaluate<number[]>('(1, 2)')`.
 */
export type MathValue = number | readonly MathValue[];

export interface CoreOptions {
  /**
   * `'untrusted'` rejects any name that is not a declared/defined
   * variable, a registered constant, or a registered function.
   */
  trust?: Trust;
  /** Run CAS optimization before evaluating/compiling. Default `true`. */
  optimize?: boolean;
  /**
   * Operation libraries registered after the defaults
   * (`createCoreLibraries()`: builtin-real, builtin-complex), the same
   * way `Plot.create`'s `libraries` option is. Their functions and
   * constants reach `evaluate`, `compile`, `code` and the untrusted
   * allowlist, and `simplify` folds through the same registry (ticket
   * 0262), so a call folds exactly when it evaluates. Pass
   * `createExtendedLibrary()` from `@versiera/mathlib-extended` for
   * besselj0, gamma, erf, …
   */
  libraries?: readonly MultiTargetLibrary[];
}

type Compiled = (values?: Readonly<Record<string, number>>) => MathValue;

/** The most expressions `evaluate` keeps compiled. */
const EVALUATED_MAX = 256;

/** The first error a plot would report, one of the expression's own cell before any other. */
export function firstError(diagnostics: readonly Diagnostic[], cell: string): string | undefined {
  const errors = diagnostics.filter(d => d.severity === 'error');
  return (errors.find(d => d.cellId === cell) ?? errors[0])?.message;
}

/** A plan and what runs it. */
export interface Prepared {
  plan: Plan;
  kernels: StageKernels;
  steps: StepCounter;
  /** The steps the loops of one call may take, `STAGE_STEPS_MAX` unless given. */
  budget?: number;
  diagnostics: readonly Diagnostic[];
}

/**
 * What both entries do: parsing, definitions, the allowlist, and planning
 * an expression as a program of one cell (`programOf`, ticket 2826). They
 * differ in what runs the plan ({@link MathCore#prepare}).
 */
export abstract class MathCore {
  protected readonly ops: OperationRegistry;
  protected readonly cas: CASContext;
  protected readonly bindings: Record<string, unknown>;
  protected readonly constants: Record<string, number>;
  protected readonly fnNames: Set<string>;
  protected readonly defs = new Map<string, Binding>();
  /** The statement that gives each defined name its value: one for all the names of `(u, v) := …`. */
  protected readonly statements = new Map<string, AST>();
  /** What `evaluate` compiled lately, by the expression's text and its inputs. */
  private readonly evaluated = new Map<string, Compiled | null>();
  protected readonly trust: Trust;
  protected readonly optimize: boolean;

  constructor(options: CoreOptions = {}) {
    this.trust = options.trust ?? 'all';
    this.optimize = options.optimize ?? true;

    const libraries = options.libraries ?? [];
    this.ops = composeRegistry(libraries);
    // The facade computes over ℂ, as plots do (D30, ticket 0498).
    this.cas = createCASContext(this.ops, undefined, 'complex');

    this.bindings = this.ops.runtimeBindings();
    this.constants = {};
    this.fnNames = new Set();
    for (const [name, value] of Object.entries(this.bindings)) {
      if (typeof value === 'number') this.constants[name] = value;
      else if (typeof value === 'function') this.fnNames.add(name);
    }
  }

  /** Plan a program and make what runs it: with generated code, or without. */
  protected abstract prepare(input: ProgramInput): Prepared;

  /**
   * Register a deferred definition: `pi := 4`, `r := pi + 1`,
   * `f(x) := x**2`, `(u, v) := (1, 2)`. Registration order is irrelevant. Chainable.
   * Definitions are single-assignment (D18): defining a name twice
   * throws. A definition may shadow a library name (`pi := 4`).
   */
  define(src: string): this {
    const ast = parse(tokenize(src));
    if (astAsBindings(ast).length === 0) {
      throw new Error(`define() expects a definition like 'name := expr', got: ${src}`);
    }
    this.register([ast]);
    return this;
  }

  /**
   * Evaluate an expression to a number, or a tuple, a list or a set to an
   * array ({@link MathValue}), registering it if it's a `:=`.
   */
  evaluate<T extends MathValue = number>(expr: string, vars: Record<string, number> = {}): T {
    const ast = parse(tokenize(expr));
    if (astAsBindings(ast).length > 0) {
      this.register([ast]);
      return this.defined<T>(ast, vars);
    }
    this.check(ast, vars);
    return this.value<T>(ast, vars);
  }

  /** The value a definition gives its name or names; `NaN` for a function's. */
  private defined<T extends MathValue>(ast: AST, vars: Record<string, number>): T {
    const inner = isExpressionStatementNode(ast) ? ast.expression : ast;
    if (isFunctionDefinitionNode(inner)) return NaN as MathValue as T;
    return this.value<T>(isAssignmentExpressionNode(inner) ? inner.right : inner, vars);
  }

  /**
   * Evaluate many expressions with order-independent semantics: every
   * `:=` is registered first, then every computation is resolved against
   * the complete environment.
   */
  evaluateAll<T extends MathValue = number>(exprs: string[]): T[] {
    const parsed = exprs.map(e => parse(tokenize(e)));
    const bindings = parsed.map(astAsBindings);
    this.register(parsed);
    return parsed.map((ast, k) => {
      if (bindings[k].length > 0) return this.defined<T>(ast, {});
      this.check(ast, {});
      return this.value<T>(ast, {});
    });
  }

  /**
   * Compile once into a fast, reusable `(values?) => value`, a
   * {@link MathValue}. The expression's free names are its inputs, set on
   * each call; one a call leaves out is `NaN`. `vars` gives a name one
   * number for good, which is then a constant of the plan: a list's
   * length may read it. A name that a definition or the library gives a
   * value is an input for the calls that name it, as it is in `evaluate`.
   */
  compile<T extends MathValue = number>(
    expr: string,
    vars: Record<string, number> = {}
  ): (values?: Record<string, number>) => T {
    const ast = parse(tokenize(expr));
    this.check(ast, vars);
    // A function has no numbers, as in `evaluate`.
    if (isFunctionDefinitionNode(isExpressionStatementNode(ast) ? ast.expression : ast)) {
      return () => NaN as MathValue as T;
    }
    const free = (name: string) => !this.fnNames.has(name) && !Object.hasOwn(this.constants, name);
    const { run, defined } = this.plan(ast, free, vars);
    const constants = [...collectFreeIdentifiers(ast)].filter(n =>
      Object.hasOwn(this.constants, n)
    );
    const valued = [...defined, ...constants].filter(name => !Object.hasOwn(vars, name));
    if (valued.length === 0) return (values = {}) => run(values) as T;
    // The plans for calls that give one of those names, by the names given.
    const others = new Map<string, Compiled>();
    return (values = {}) => {
      let given = '';
      for (const name of valued) if (Object.hasOwn(values, name)) given += `${name} `;
      if (given === '') return run(values) as T;
      let other = others.get(given);
      if (!other) {
        const names = new Set(given.trim().split(' '));
        other = this.plan(ast, name => names.has(name) || free(name), vars, names).run;
        others.set(given, other);
      }
      return other(values) as T;
    };
  }

  /**
   * The value at one point. The plan is the one `compile` makes, so the
   * numbers are the same; where it cannot be made because it depends on
   * the inputs' values (a list's length), they are made constants of it.
   */
  protected value<T extends MathValue>(ast: AST, vars: Record<string, number>): T {
    const names = Object.keys(vars)
      .filter(name => !this.fnNames.has(name))
      .sort();
    const key = `${names.join(' ')}|${serialize(ast)}`;
    let run = this.evaluated.get(key);
    if (run === undefined) {
      try {
        const given = new Set(names);
        run = this.plan(ast, name => given.has(name), {}, given).run;
      } catch {
        run = null;
      }
      if (this.evaluated.size >= EVALUATED_MAX) this.evaluated.clear();
      this.evaluated.set(key, run);
    }
    if (run) return run(vars) as T;
    const constants = Object.fromEntries(names.map(name => [name, vars[name]]));
    return this.plan(ast, () => false, constants).run() as T;
  }

  /** Plan an expression (`programOf`) and instantiate its kernel, or throw the first error a plot would report. */
  private plan(
    ast: AST,
    isInput: (name: string) => boolean,
    constants: Record<string, number>,
    shadowed: ReadonlySet<string> = new Set()
  ): { run: Compiled; defined: readonly string[] } {
    const definitions = new Map([...this.statements].filter(([name]) => !shadowed.has(name)));
    const { input, cell, inputs, defined } = programOf({
      ast,
      definitions,
      constants,
      isInput,
      simplify: this.optimize,
    });
    const { plan, kernels, steps, budget, diagnostics } = this.prepare(input);
    const error = firstError(diagnostics, cell);
    if (error) throw new Error(error);
    // What has a meaning and no numbers, and nothing wrong with it.
    if (!plan.value) {
      throw new Error(limitMessage('compile-value', `\`${serialize(ast)}\` is a function`));
    }
    return { run: valueRunner(plan, kernels, steps, inputs, budget), defined };
  }

  /**
   * Parse a source string into an AST using this context's type
   * registry. The one place a string becomes an AST; the AST-in/AST-out
   * methods (`simplify`) compose from here without any string round-trip.
   *
   * Strict by default: text that ends early (`1 + `) throws. With
   * `{ recover: true }` it is completed at its end as a plot cell is
   * (`1 + 0`, `a * (1)`, `sin(x)`; ticket 0545); `parseRecovering` gives
   * the warning and the completed text too.
   */
  parse(src: string, options: { recover?: boolean } = {}): AST {
    const known = { isFunction: (name: string) => this.ops.getArities(name).length > 0 };
    if (!options.recover) return parse(tokenize(src), known);
    // `y = ` reads as nothing in a plot; as an AST there is none to give.
    return parseRecovering(src, known).ast ?? parse(tokenize(src), known);
  }

  /**
   * Algebraically simplify an AST, returning an AST. Monomorphic: AST in,
   * AST out. Use `parse` to get an AST from text and the `serialize`
   * export to turn one back into text.
   */
  simplify(ast: AST): AST {
    return simplify(ast, this.cas);
  }

  // ── shared internals ────────────────────────────────────────────────

  /**
   * Add the definitions among `statements`, all or none: a name already
   * defined, or defined twice, throws before any is added (D18 rule 2).
   */
  protected register(statements: readonly AST[]): void {
    const bindings = statements.flatMap(astAsBindings);
    const seen = new Set<string>();
    for (const { name } of bindings) {
      if (this.defs.has(name) || seen.has(name)) {
        throw new Error(`${name} is already defined; definitions are single-assignment`);
      }
      seen.add(name);
    }
    for (const b of bindings) this.defs.set(b.name, b);
    for (const ast of statements) {
      for (const { name } of astAsBindings(ast)) this.statements.set(name, ast);
    }
    this.evaluated.clear();
  }

  protected check(ast: AST, vars: Record<string, number>): void {
    if (this.trust !== 'untrusted') return;
    const allowed = new Set([
      ...Object.keys(vars),
      ...this.defs.keys(),
      ...Object.keys(this.constants),
    ]);
    for (const name of collectFreeIdentifiers(ast)) {
      if (!allowed.has(name)) {
        throw new Error(`unsafe expression: disallowed name '${name}'`);
      }
    }
    const callees = new Set<string>();
    collectCallees(ast, callees);
    for (const name of callees) {
      if (
        !this.fnNames.has(name) &&
        !this.defs.has(name) &&
        !isFitFunctionName(name) &&
        !isConditionalName(name)
      ) {
        throw new Error(`unsafe expression: disallowed call '${name}'`);
      }
    }
  }
}
