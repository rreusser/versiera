/**
 * Multi-Target Math Operation System
 *
 * Defines operations that can compile to multiple targets (JS, WGSL, LaTeX)
 * with type-aware dispatch and optimization properties.
 */

import type { Constraint, Range } from './constraints.js';

/**
 * Compilation targets supported by the system
 */
export type CompilationTarget =
  | 'js-runtime' // Direct JavaScript evaluation (fastest)
  | 'js-eval' // String-based eval (when security allows)
  | 'wgsl' // WebGPU Shading Language
  | 'latex' // LaTeX for pretty-printing
  | 'string'; // String serialization

/**
 * Properties of an operation for optimization
 */
export interface OperationProperties {
  /** Whether the operation is commutative: f(a,b) = f(b,a) */
  commutative?: boolean;

  /** Whether the operation is associative: f(f(a,b),c) = f(a,f(b,c)) */
  associative?: boolean;

  /**
   * Whether this signature commutes with other signatures (for cross-type operations)
   * Array of argType signatures that commute with this one.
   * Example: ['real', 'matrix'] commutes with ['matrix', 'real']
   */
  commutesWith?: string[][];

  /** Identity element for this operation (if any) */
  identity?: unknown;

  /** Whether the operation is pure (no side effects, same input → same output) */
  pure?: boolean;
}

/**
 * Helper function collection for a compilation target
 * Maps helper name to helper code
 */
export interface TargetHelpers {
  [helperName: string]: string;
}

/**
 * Helper function dependency map
 * Maps helper name to array of helper names it depends on
 */
export interface HelperDependencies {
  [helperName: string]: string[];
}

/**
 * Code generation result for a target
 */
export interface CodeGenResult {
  /** Generated code for this operation */
  code: string;

  /** Helper functions required by this code */
  helpers?: string[];
}

/**
 * Implementation for JavaScript runtime evaluation.
 *
 * `evaluate` is the direct-call form the runtime evaluator and
 * `runtimeBindings()` use. The optional `codegen`/`helpers` pair lets a
 * signature also participate in *string* code generation for the
 * `js-runtime` target (the compiler emits an expression rather than
 * calling `evaluate` directly) — used by complex arithmetic, which emits
 * a `__cmul(a, b)`-style call plus a self-contained helper declaration.
 */
export interface JSRuntimeImpl {
  /** Direct function evaluation */
  evaluate: (...args: unknown[]) => unknown;

  /** Optional constraint propagation */
  constraintRule?: (argConstraints: Constraint[]) => Constraint;

  /** Optional JS expression codegen (parallels {@link JSEvalImpl}). */
  codegen?: (...args: string[]) => string | CodeGenResult;

  /**
   * Helper function declarations this codegen depends on. Collected by
   * the compiler and emitted once, inside an IIFE, ahead of the
   * expression — the same `helpers` mechanism shader targets use.
   */
  helpers?: TargetHelpers;
}

/**
 * Implementation for JavaScript eval-based compilation
 */
export interface JSEvalImpl {
  /** Generate JavaScript expression string */
  codegen: (...args: string[]) => string | CodeGenResult;

  /**
   * Helper function declarations this codegen depends on. Collected by
   * the compiler and emitted once, inside an IIFE, ahead of the
   * expression — the same `helpers` mechanism shader targets use.
   */
  helpers?: TargetHelpers;
}

/**
 * Implementation for the shader language (WGSL)
 */
export interface ShaderImpl {
  /** Generate shader code */
  codegen: (...args: string[]) => string | CodeGenResult;

  /** Helper functions required (will be collected and emitted) */
  helpers?: TargetHelpers;

  /**
   * Dependencies for each helper function
   * Maps helper name to array of helper names it depends on
   * Used for topological sorting to ensure correct definition order
   */
  helperDependencies?: HelperDependencies;
}

/**
 * Implementation for LaTeX pretty-printing
 */
export interface LaTeXImpl {
  /** Generate LaTeX expression */
  codegen: (...args: string[]) => string;
}

/**
 * Implementation for string serialization
 */
export interface StringImpl {
  /** Generate string representation */
  codegen: (...args: string[]) => string;
}

/**
 * Target implementations for an operation signature
 */
export interface TargetImplementations {
  /** JavaScript runtime (direct evaluation) */
  'js-runtime'?: JSRuntimeImpl;

  /** JavaScript eval-based compilation */
  'js-eval'?: JSEvalImpl;

  /** WGSL shader compilation */
  wgsl?: ShaderImpl;

  /** LaTeX pretty-printing */
  latex?: LaTeXImpl;

  /** String serialization */
  string?: StringImpl;
}

/** Where a set of argument constraints lies against a real domain. */
export type DomainStatus = 'inside' | 'outside' | 'maybe';

/**
 * A real signature's real domain (ADR D30 §1): where its real algorithm
 * returns the ℂ-correct value. Non-finite values count as equal when both
 * give the same one (`log(0)` is `-∞` in both). An endpoint is included
 * only when both algorithms agree there.
 */
export interface RealDomain {
  /**
   * One real interval per argument: the domain is their product. Use
   * `test` instead for a domain that is not a product of intervals
   * (`pow`, `|x| ≥ 1`, the poles of `gamma`).
   */
  args?: readonly Range[];
  /**
   * The domain as a test over the arguments' constraints: `inside` when
   * every point they allow is in the domain, `outside` when none is,
   * `maybe` otherwise. It must answer `inside` or `outside` for point
   * constraints, which is how the sampling check reads it.
   */
  test?: (args: readonly Constraint[]) => DomainStatus;
  /**
   * Off the domain, is the ℂ-correct value non-real (or non-finite), and
   * does the real algorithm return `NaN` (or the same non-finite value)?
   * `true` enables D30's drop rule (§2, case B). If unsure, `false`.
   */
  nonRealOutside: boolean;
  /**
   * Whether the points off the domain that `args` reach are isolated (the
   * poles of `gamma`), so a term cancelled there fills no interval. Absent
   * means they are not.
   */
  isolated?: (args: readonly Constraint[]) => boolean;
  /**
   * For targets without reliable `NaN` (WGSL, D30 §6): the in-domain test
   * as code over the emitted arguments. Derived from `args` when omitted
   * (`realDomainGuard`).
   */
  guard?: Partial<Record<CompilationTarget, (...args: string[]) => string>>;
  /**
   * How the function reference writes the domain, e.g. `|x| ≥ 1`.
   * Derived from `args` when omitted; required with `test`.
   */
  description?: string;
}

/**
 * Whether argument `position` of a complex signature is strict (ADR D30
 * §2), given every argument's constraint.
 */
export type StrictRule = (position: number, args: readonly Constraint[]) => boolean;

/**
 * Where a function is not computed yet, though it has a value there (D55
 * §2, ticket 2590). Every target gives `NaN` beyond it; the evaluator
 * notes a call that goes beyond, and the cell gets the limit
 * `function-range`.
 */
export interface FunctionLimit {
  /** Whether the arguments are beyond the limit. */
  beyond: (...args: unknown[]) => boolean;
  /** Where it is computed, for the message: a clause, the name in backticks. */
  detail: string;
}

/**
 * A single operation signature with type information and target implementations
 */
export interface OperationSignature {
  /** Input argument types */
  argTypes: string[];

  /** Return type */
  returnType: string;

  /** Operation properties for optimization */
  properties?: OperationProperties;

  /** Implementations for different compilation targets */
  targets: TargetImplementations;

  /**
   * Real signatures only (ADR D30 §1, ticket 0209): where the real
   * algorithm gives the ℂ-correct value. Absent means the real domain is
   * all of ℝ (the function is total: no finite argument gives `NaN`).
   * `realDomainStatus` (`real-domain.ts`) reads it; nothing selects an
   * algorithm from it yet (ticket 0211).
   */
  realDomain?: RealDomain;

  /** Where the targets stop computing it (ticket 2590). Absent: nowhere. */
  limit?: FunctionLimit;

  /**
   * Complex signatures only (ADR D30 §2, ticket 0209): the argument
   * positions at which a non-real input always gives a non-real output
   * (given the other arguments' constraints), and a `NaN` input gives
   * `NaN` in the real algorithm. Declared only with a proof. Absent
   * means "not strict anywhere".
   */
  strict?: StrictRule;

  /**
   * Replace an earlier registration of the same `(name, argTypes)`
   * (ADR D12). Without it, registering a signature that is already
   * registered throws. The override replaces the whole earlier
   * signature, every target included: carry over the targets you still
   * want.
   */
  override?: boolean;

  /**
   * The last of `argTypes` repeats (ticket 0510): the signature takes
   * `argTypes.length` arguments or more, each one past the end of the
   * type of the last. A lookup with n arguments returns the signature
   * with `argTypes` spelled out to n (`specializeSignature`), so callers
   * read fixed argument types; each target's emit takes the arguments as
   * a rest parameter.
   */
  variadic?: boolean;

  /**
   * A complex argument of this signature may be written as a point
   * `(x, y)`, read as `x + y i` (ticket 0612): `inpolygon(z, (0, 0),
   * (1, 0), (0, 1))`. A 2-tuple given for any other complex argument
   * is read the same way (D52 §3).
   */
  points?: boolean;
}

/** Whether a signature takes `count` arguments (ticket 0510). */
export function acceptsArgCount(sig: OperationSignature, count: number): boolean {
  return sig.variadic ? count >= sig.argTypes.length : count === sig.argTypes.length;
}

/**
 * An operation's derivative (ticket 2196), as an expression in the
 * language: `cos(x) * dx` for `sin`. `x`, `y` and `u` are its arguments in
 * order, `dx`, `dy` and `du` their derivatives. It names no target.
 */
export interface DerivativeRule {
  tangent: string;
  /**
   * The rule holds along a real variable alone, as for `abs` and `conj`,
   * which are not analytic: they have no derivative in a complex one.
   */
  alongReal?: true;
}

/**
 * A multi-target math operation with metadata and multiple signatures
 */
export interface MultiTargetOperation {
  /** Operation name (e.g., 'add', 'multiply', 'sin') */
  name: string;

  /** Human-readable name */
  fullName?: string;

  /** Documentation string */
  documentation?: string;

  /** External docs URL. */
  url?: string;

  /**
   * The arguments' names as the documentation writes them, e.g.
   * `['n', 'x']` for `besselj` (ticket 1368). The function reference
   * prints the call's notation with them (`J_n(x)`). Absent, arguments
   * are named by type: `x`, `y` for reals, `z`, `w` for complex numbers.
   */
  params?: string[];

  /** Its derivative (ticket 2196). Absent, `diff` through it is a limit that names it. */
  derivative?: DerivativeRule;

  /** List of operation signatures for different type combinations */
  signatures: OperationSignature[];
}

/**
 * A named mathematical constant (pi, e, eulerGamma, …) carried by a
 * library alongside its operations. The registry indexes these so the
 * runtime evaluator can resolve a bare `pi` reference in compiled code
 * by the same channel that resolves a `sin(x)` call — the registry is
 * the single source of truth for both.
 *
 * Only `name` + `value` are required; the rest is metadata that lets
 * editors/inspectors surface documentation for the symbol.
 */
export interface LibraryConstant {
  /** Identifier used in source expressions (e.g. 'pi', 'e'). */
  name: string;

  /** The numeric (or other) value at runtime. */
  value: unknown;

  /** Human-readable name (e.g. 'Pi'). */
  fullName?: string;

  /** Documentation string. */
  documentation?: string;

  /** External docs URL. */
  url?: string;
}
