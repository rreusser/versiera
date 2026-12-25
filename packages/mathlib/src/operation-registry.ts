/**
 * Registry for Multi-Target Math Operations
 *
 * Manages registration and lookup of operations with multiple type signatures
 * and target implementations.
 */

import type {
  FunctionLimit,
  DerivativeRule,
  MultiTargetOperation,
  OperationSignature,
  CompilationTarget,
  LibraryConstant,
} from './operation.js';
import { acceptsArgCount } from './operation.js';
import type { NumericType } from './numeric-types.js';
import { coercionCost, isCompatible } from './numeric-types.js';
import type { Constraint } from './constraints.js';

/**
 * Runtime operation interface (simplified view of a signature's js-runtime target)
 * Compatible with the old MathOperation interface for backward compatibility
 */
export interface RuntimeOperation {
  /** Input argument types */
  argTypes: NumericType[];
  /** Return type */
  returnType: NumericType;
  /** Evaluation function */
  evaluate: (...args: unknown[]) => unknown;
  /** Optional constraint rule for tracking value ranges */
  constraintRule?: (argConstraints: Constraint[]) => Constraint;
}

/**
 * Result of a signature lookup that may include implicit type coercions.
 *
 * For each input argument, `coercions[i]` is `null` when no coercion is
 * needed (the caller's type already matches the signature's expected type)
 * or a `NumericType` indicating the type the caller's argument should be
 * coerced TO before invocation.
 *
 * This is the type phase → codegen contract for promoted calls. The compiler
 * can emit explicit conversions (e.g. wrap a real arg as `vec2(x, 0)` for
 * a complex shader function) without re-running the type-resolution work.
 */
export interface SignatureMatch {
  signature: OperationSignature;
  coercions: (NumericType | null)[];
  /** Sum of priority deltas across coercions; 0 means an exact match */
  cost: number;
}

/**
 * A math library containing a collection of operations and constants.
 *
 * Constants share the registry with operations because both are looked
 * up by *bare name* in compiled code (`pi` and `sin(x)` both reduce to
 * an identifier the runtime closure must resolve). Keeping them in one
 * registry keeps that source-of-truth single.
 */
export interface MultiTargetLibrary {
  /** Library name */
  name: string;

  /** Library version */
  version?: string;

  /** Priority (lower = higher priority, checked first) */
  priority: number;

  /** Operations provided by this library */
  operations: MultiTargetOperation[];

  /**
   * Named constants provided by this library (e.g. pi, e, eulerGamma).
   * Optional; libraries that ship only operations omit this field.
   */
  constants?: LibraryConstant[];
}

/**
 * Registry for math libraries and operations
 */
export class OperationRegistry {
  private libraries: MultiTargetLibrary[] = [];
  private operationIndex = new Map<string, OperationSignature[]>();
  /**
   * Constant index. The first registration for a given name wins —
   * libraries are sorted by priority before indexing, so higher-priority
   * (numerically-lower) libraries provide the canonical value when names
   * collide.
   */
  private constantIndex = new Map<string, LibraryConstant>();

  /**
   * Who registered each `(name, argTypes)`, keyed by
   * `signatureBindingName`. One entry per key: a duplicate throws unless
   * it is marked `override`, which replaces the entry (ADR D12).
   */
  private signatureOwners = new Map<
    string,
    { library: MultiTargetLibrary; signature: OperationSignature }
  >();

  /**
   * Register a math library.
   *
   * Throws if the library registers a `(name, argTypes)` that is already
   * registered, by an earlier library or earlier in this one, unless the
   * new signature is marked `override: true`; an override replaces the
   * earlier signature. Nothing is registered when it throws.
   *
   * `priority` (lower = checked first) no longer decides between
   * duplicates, since there are none; it orders signatures, which breaks
   * ties between equal-cost matches at lookup.
   */
  registerLibrary(library: MultiTargetLibrary): void {
    const claimed = new Map<
      string,
      { library: MultiTargetLibrary; signature: OperationSignature }
    >();
    for (const operation of library.operations) {
      for (const signature of operation.signatures) {
        const key = OperationRegistry.signatureBindingName(operation.name, signature.argTypes);
        const earlier = claimed.get(key) ?? this.signatureOwners.get(key);
        if (earlier && !signature.override) {
          throw new Error(
            `Duplicate operation ${operation.name}(${signature.argTypes.join(', ')}): ` +
              `already registered by library "${earlier.library.name}", registered again by ` +
              `library "${library.name}". Mark the new signature \`override: true\` to ` +
              `replace it.`
          );
        }
        claimed.set(key, { library, signature });
      }
    }
    for (const [key, owner] of claimed) this.signatureOwners.set(key, owner);

    this.libraries.push(library);
    this.libraries.sort((a, b) => a.priority - b.priority);

    // Index all operations
    this.rebuildIndex();
  }

  /**
   * Register a single operation
   */
  registerOperation(operation: MultiTargetOperation, priority: number = 100): void {
    this.registerLibrary({
      name: `inline-${operation.name}`,
      priority,
      operations: [operation],
    });
  }

  /**
   * Rebuild the operation + constant indexes for fast lookup
   */
  private rebuildIndex(): void {
    this.operationIndex.clear();
    this.constantIndex.clear();

    for (const library of this.libraries) {
      for (const operation of library.operations) {
        // Only the signature that currently owns its key: one an
        // override replaced stays out.
        const live = operation.signatures.filter(
          sig =>
            this.signatureOwners.get(
              OperationRegistry.signatureBindingName(operation.name, sig.argTypes)
            )?.signature === sig
        );
        if (live.length === 0) continue;
        const existing = this.operationIndex.get(operation.name) || [];
        this.operationIndex.set(operation.name, [...existing, ...live]);
      }
      // Constants: first wins (libraries are pre-sorted by priority).
      for (const constant of library.constants ?? []) {
        if (!this.constantIndex.has(constant.name)) {
          this.constantIndex.set(constant.name, constant);
        }
      }
    }
  }

  /**
   * Find the best matching operation signature for given argument types.
   *
   * Returns the signature only — discards the coercion plan. Use
   * `findSignatureMatch` if the caller needs to know which arguments
   * require implicit type promotion.
   *
   * @param name - Operation name (e.g., 'add', 'multiply')
   * @param argTypes - Types of arguments
   * @returns Matching signature or null
   */
  findSignature(name: string, argTypes: string[]): OperationSignature | null {
    return this.findSignatureMatch(name, argTypes)?.signature ?? null;
  }

  /**
   * Find the best matching signature *and* the per-argument coercion plan.
   *
   * Algorithm:
   *  1. Walk all candidate signatures.
   *  2. For each, check whether every argument is `isCompatible` with the
   *     signature's expected type. If not, the signature is rejected.
   *  3. Compute a cost: per-argument priority delta (0 for exact match, >0
   *     when the argument type must be promoted up the type hierarchy).
   *  4. Return the lowest-cost match. Exact matches naturally win since
   *     they cost 0 across all arguments.
   *
   * Per the project's strict-type policy, promotion only happens when no
   * exact match is available — `sin(real)` always resolves to the real
   * overload (cost 0) even when a complex overload is present.
   *
   * @returns SignatureMatch with the signature, per-arg coercions, and
   *   cumulative cost; or null if no compatible signature exists.
   */
  findSignatureMatch(name: string, argTypes: string[]): SignatureMatch | null {
    const signatures = this.operationIndex.get(name);
    if (!signatures) return null;

    let best: SignatureMatch | null = null;

    for (const sig of signatures) {
      const match = this.tryMatch(sig, argTypes);
      if (!match) continue;
      if (!best || match.cost < best.cost) {
        best = match;
      }
    }

    return best;
  }

  /**
   * Find a runtime operation for direct evaluation (simplified API)
   * This provides backward compatibility with the old MathRegistry API
   *
   * @param name - Operation name (e.g., 'add', 'multiply', 'sin')
   * @param argTypes - Types of arguments
   * @returns Runtime operation or null if not found or no js-runtime target
   */
  findOperation(name: string, argTypes: NumericType[]): RuntimeOperation | null {
    const sig = this.findSignature(name, argTypes);
    if (!sig) return null;

    const jsRuntime = sig.targets['js-runtime'];
    if (!jsRuntime) return null;

    return {
      argTypes: sig.argTypes as NumericType[],
      returnType: sig.returnType as NumericType,
      evaluate: jsRuntime.evaluate,
      constraintRule: jsRuntime.constraintRule,
    };
  }

  /**
   * Get all signatures for an operation
   */
  getAllSignatures(name: string): OperationSignature[] {
    return this.operationIndex.get(name) || [];
  }

  /**
   * Check if a target is supported for a given operation + arg types
   */
  hasTarget(name: string, argTypes: string[], target: CompilationTarget): boolean {
    const sig = this.findSignature(name, argTypes);
    return sig?.targets[target] !== undefined;
  }

  /**
   * Get target implementation for an operation
   */
  getTargetImpl(
    name: string,
    argTypes: string[],
    target: CompilationTarget
  ): OperationSignature['targets'][CompilationTarget] | null {
    const sig = this.findSignature(name, argTypes);
    if (!sig) return null;

    return sig.targets[target] || null;
  }

  /**
   * Get a target implementation for an operation by name only, regardless
   * of argument types. Returns the first signature that has the requested
   * target filled.
   *
   * Codegen uses this when it doesn't yet have type-resolved arguments —
   * useful for type-naive emit paths (e.g. LaTeX, JS-runtime) where the
   * generated code is the same across signatures. Type-aware lookup
   * should still go through `getTargetImpl(name, argTypes, target)`.
   */
  getAnyTargetImpl(
    name: string,
    target: CompilationTarget
  ): OperationSignature['targets'][CompilationTarget] | null {
    const signatures = this.operationIndex.get(name);
    if (!signatures) return null;
    for (const sig of signatures) {
      const impl = sig.targets[target];
      if (impl) return impl;
    }
    return null;
  }

  /**
   * Targets for which at least one signature of `name` has an
   * implementation, in first-seen order. Empty if `name` is not registered.
   * Used to explain a `MissingEmitError`.
   */
  getAvailableTargets(name: string): CompilationTarget[] {
    const out: CompilationTarget[] = [];
    for (const sig of this.operationIndex.get(name) ?? []) {
      for (const t of Object.keys(sig.targets) as CompilationTarget[]) {
        if (sig.targets[t] && !out.includes(t)) out.push(t);
      }
    }
    return out;
  }

  /**
   * The distinct argument counts the signatures of `name` accept, ascending.
   * Empty if `name` is not registered. Used to reject `sin(x, x, x)` at
   * codegen time with a `MissingEmitError` of reason `wrong-arity`.
   */
  getArities(name: string): number[] {
    const arities = new Set<number>();
    for (const sig of this.operationIndex.get(name) ?? []) arities.add(sig.argTypes.length);
    return [...arities].sort((a, b) => a - b);
  }

  /**
   * The fewest arguments a variadic signature of `name` takes, or
   * undefined when none is variadic (ticket 0510). `getArities` lists
   * that count too; with this, it reads "or more".
   */
  getVariadicArity(name: string): number | undefined {
    const counts = (this.operationIndex.get(name) ?? [])
      .filter(sig => sig.variadic)
      .map(sig => sig.argTypes.length);
    return counts.length > 0 ? Math.min(...counts) : undefined;
  }

  /** The names `name`'s documentation gives its arguments (`OperationDefinition.params`). */
  getParams(name: string): readonly string[] | undefined {
    let found: readonly string[] | undefined;
    for (const library of this.getLibraries()) {
      for (const op of library.operations) if (op.name === name && op.params) found = op.params;
    }
    return found;
  }

  /** Whether some signature of `name` takes `count` arguments (ticket 0510). */
  acceptsArity(name: string, count: number): boolean {
    return (this.operationIndex.get(name) ?? []).some(sig => acceptsArgCount(sig, count));
  }

  /** Whether a signature of `name` takes points (D52 §3) for its complex arguments (ticket 0612). */
  acceptsPoints(name: string): boolean {
    return (this.operationIndex.get(name) ?? []).some(sig => sig.points === true);
  }

  /**
   * The derivative rule of `name` (ticket 2196): the last registered
   * library's that declares one, so a library may replace it.
   */
  getDerivative(name: string): DerivativeRule | undefined {
    let found: DerivativeRule | undefined;
    for (const library of this.getLibraries()) {
      for (const op of library.operations) {
        if (op.name === name && op.derivative) found = op.derivative;
      }
    }
    return found;
  }

  /** Whether any signature named `name` is registered. */
  hasOperation(name: string): boolean {
    return (this.operationIndex.get(name)?.length ?? 0) > 0;
  }

  /**
   * Check if operation is commutative for given arg types
   */
  isCommutative(name: string, argTypes: string[]): boolean {
    const sig = this.findSignature(name, argTypes);
    return sig?.properties?.commutative ?? false;
  }

  /**
   * Check if operation is associative for given arg types
   */
  isAssociative(name: string, argTypes: string[]): boolean {
    const sig = this.findSignature(name, argTypes);
    return sig?.properties?.associative ?? false;
  }

  /**
   * Get all registered libraries (for debugging)
   */
  getLibraries(): readonly MultiTargetLibrary[] {
    return this.libraries;
  }

  /**
   * Look up a registered constant by name. Returns the full descriptor
   * (with metadata) or null if no library has registered it.
   */
  getConstant(name: string): LibraryConstant | null {
    return this.constantIndex.get(name) ?? null;
  }

  /**
   * The runtime binding name of one signature: `sin$complex`,
   * `pow$real$complex`. `$` cannot appear in a parsed identifier, so it
   * never collides with a user name.
   */
  static signatureBindingName(name: string, argTypes: readonly string[]): string {
    return [name, ...argTypes].join('$');
  }

  /**
   * The runtime binding a signature is called by: its
   * `signatureBindingName`, or for a variadic signature (ticket 0510),
   * which takes any count, `name$variadic` whatever the count.
   */
  static bindingNameOf(name: string, sig: OperationSignature): string {
    return sig.variadic
      ? `${name}$variadic`
      : OperationRegistry.signatureBindingName(name, sig.argTypes);
  }

  /**
   * Build the `{ name → fn|value }` map the runtime evaluator injects
   * into compiled JS closures. The registry is the single source of
   * truth: every bare-name lookup in compiled code (a `besselj0(x)`
   * call, a `pi` reference) resolves through here, derived from the
   * libraries that have been registered.
   *
   * Functions: each registered operation contributes a binding under
   * its name. The first signature with a `js-runtime` impl wins —
   * matching `getAnyTargetImpl(name, 'js-runtime')` semantics. Every
   * signature with a `js-runtime` impl also gets a binding under
   * `signatureBindingName(name, argTypes)` (`sin$complex`), which JS
   * codegen emits when a call's argument types pick a signature other
   * than the by-name one (ticket 0219). The binding is the operation's
   * `evaluate` itself, so a kernel's `floor(x)` calls `Math.floor`
   * (ticket 2642); only a signature whose limit is watched is wrapped.
   *
   * Constants: each registered LibraryConstant contributes its `value`.
   * Function bindings are added first; constants overwrite if a name
   * collides — a name registered as both is exceedingly unusual but
   * the constant is what a bare reference resolves to.
   */
  runtimeBindings(onBeyond?: (limit: FunctionLimit) => void): Record<string, unknown> {
    const bindings: Record<string, unknown> = {};

    for (const [name, signatures] of this.operationIndex) {
      for (const sig of signatures) {
        const impl = sig.targets['js-runtime'];
        if (impl) {
          const evaluate = impl.evaluate;
          const { limit } = sig;
          const bound =
            limit && onBeyond
              ? (...args: unknown[]) => {
                  if (limit.beyond(...args)) onBeyond(limit);
                  return evaluate(...args);
                }
              : evaluate;
          if (!(name in bindings)) bindings[name] = bound;
          bindings[OperationRegistry.bindingNameOf(name, sig)] = bound;
        }
      }
    }

    for (const [name, constant] of this.constantIndex) {
      bindings[name] = constant.value;
    }

    return bindings;
  }

  /**
   * The names `runtimeBindings` gives the signatures that have a limit
   * (ticket 2590): the plain name too, for the one it stands for.
   */
  limitedBindings(): string[] {
    return [...this.operationIndex].flatMap(([name, signatures]) => {
      const first = signatures.find(s => s.targets['js-runtime']);
      return signatures
        .filter(s => s.limit)
        .flatMap(s => {
          const own = OperationRegistry.bindingNameOf(name, s);
          return s === first ? [name, own] : [own];
        });
    });
  }

  /**
   * All registered constants, in insertion order.
   */
  getAllConstants(): readonly LibraryConstant[] {
    return Array.from(this.constantIndex.values());
  }

  /**
   * Clear all registrations
   */
  clear(): void {
    this.libraries = [];
    this.signatureOwners.clear();
    this.operationIndex.clear();
    this.constantIndex.clear();
  }

  /**
   * Try to match a candidate signature against caller arg types.
   *
   * For each argument:
   *   - If the types are equal, no coercion is needed (per-arg cost 0).
   *   - Otherwise, if the caller's type can promote to the expected type
   *     (real → complex, imaginary → complex), record a coercion and
   *     charge the priority delta as cost.
   *   - Otherwise, the signature does not apply (return null).
   *
   * Returns null if the signature is rejected, or a SignatureMatch with
   * coercions + cumulative cost.
   */
  private tryMatch(candidate: OperationSignature, argTypes: string[]): SignatureMatch | null {
    if (!acceptsArgCount(candidate, argTypes.length)) return null;
    const sig = specializeSignature(candidate, argTypes.length);

    const coercions: (NumericType | null)[] = [];
    let cost = 0;

    for (let i = 0; i < sig.argTypes.length; i++) {
      const expected = sig.argTypes[i];
      const actual = argTypes[i];

      if (expected === actual) {
        coercions.push(null);
        continue;
      }

      // Use the numeric-type table's compatibility rules. `isCompatible`
      // already encodes the promotion graph (real → complex, imaginary →
      // complex). Anything not in that graph is rejected.
      if (!isCompatible(actual as NumericType, expected as NumericType)) {
        return null;
      }

      coercions.push(expected as NumericType);
      // Cost = rank delta. real(0) → complex(2) = 2, imaginary(1) →
      // complex(2) = 1. Lower-cost matches are preferred when multiple
      // signatures are compatible.
      cost += coercionCost(actual as NumericType, expected as NumericType);
    }

    return { signature: sig, coercions, cost };
  }
}

const specialized = new WeakMap<OperationSignature, Map<number, OperationSignature>>();

/**
 * A variadic signature (ticket 0510) with its `argTypes` spelled out to
 * `count` arguments, the last type repeated; any other signature as it
 * is. One object per signature and count, so identity comparisons hold.
 * It shares the targets (and every other field) with the declaration.
 */
export function specializeSignature(sig: OperationSignature, count: number): OperationSignature {
  if (!sig.variadic || count === sig.argTypes.length) return sig;
  let byCount = specialized.get(sig);
  if (!byCount) specialized.set(sig, (byCount = new Map()));
  let out = byCount.get(count);
  if (!out) {
    const last = sig.argTypes[sig.argTypes.length - 1];
    const argTypes = [
      ...sig.argTypes,
      ...Array.from({ length: count - sig.argTypes.length }, () => last),
    ];
    out = { ...sig, argTypes };
    byCount.set(count, out);
  }
  return out;
}
