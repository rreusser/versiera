/**
 * @versiera/mathlib (D69 P1): the core functions, and the interface a
 * library of functions implements: operations and their targets, the
 * numeric types, constraints and real domains they declare, and the
 * registry that holds them. It imports nothing of ours.
 */

// Export numeric type system
export type { NumericType } from './numeric-types.js';
export {
  promoteTypes,
  inferBinaryOpType,
  inferFunctionType,
  isCompatible,
  coercionCost,
} from './numeric-types.js';

// Export multi-target operation system
export type {
  CompilationTarget,
  OperationProperties,
  TargetHelpers,
  CodeGenResult,
  JSRuntimeImpl,
  JSEvalImpl,
  ShaderImpl,
  LaTeXImpl,
  StringImpl,
  TargetImplementations,
  OperationSignature,
  DerivativeRule,
  MultiTargetOperation,
  LibraryConstant,
  DomainStatus,
  RealDomain,
  FunctionLimit,
  StrictRule,
} from './operation.js';
export { acceptsArgCount } from './operation.js';
export { withDerivatives } from './derivatives.js';

// Real domains and strict positions as registry data (ADR D30, ticket 0209).
export type { RealDomainFinding } from './real-domain.js';
export {
  ALWAYS_STRICT,
  INTEGER_ARGS_DOMAIN,
  NONZERO_SECOND_DOMAIN,
  POW_DOMAIN,
  POWER_STRICT,
  PRODUCT_STRICT,
  QUOTIENT_STRICT,
  REAL_DOMAIN_SAMPLES,
  REAL_DOMAIN_SAMPLES_2D,
  SUM_STRICT,
  auditRealDomains,
  describeRealDomain,
  exceptPointDomain,
  formatRange,
  interval,
  intervalDomain,
  isRealSignature,
  isStrictAt,
  poleDomain,
  rangeWithin,
  rangesDisjoint,
  realDomainGuard,
  realDomainStatus,
  realPoint,
  unionDomain,
} from './real-domain.js';

// Export operation registry
export type { MultiTargetLibrary, RuntimeOperation, SignatureMatch } from './operation-registry.js';
export { OperationRegistry, specializeSignature } from './operation-registry.js';

// Export built-in complex arithmetic library (add/sub/mul/div/neg/inv
// with shader helpers for cmul/cdiv/cinv).
export { createComplexLibrary, createComplexOperations } from './builtin-complex.js';
export { latexCall, latexForm, latexOperator, latexParens } from './latex-notation.js';
export {
  REAL_WGSL_HELPERS,
  REAL_WGSL_HELPER_DEPENDENCIES,
  realWgslHelperClosure,
  realWgslHelperTarget,
} from './real-shaders.js';

// Export built-in real-arithmetic library (Math.* + pi/e). Wraps JS
// Math.* into the registry so the runtime evaluator can resolve every
// bare name through `runtimeBindings()` — no parallel shadow contexts.
export {
  createBuiltinRealLibrary,
  createBuiltinRealOperations,
  createBuiltinRealConstants,
} from './builtin-real.js';

// `text$same`, the operation that compares what two numbers print, and
// the Fourier transforms' names: the language reads both by name.
export {
  SAME_TEXT,
  exactRealText,
  exactText,
  readSameText,
  sameTextArguments,
  type TextItem,
} from './same-text.js';
export { isFourierName } from './fourier.js';

// The libraries that are always there: real, then complex.
export { createCoreLibraries } from './core-libraries.js';

// Export constraint system
export type { Bound, Range, Constraint } from './constraints.js';
export {
  createBound,
  createRange,
  createConstraint,
  unboundedRange,
  pointRange,
  unboundedConstraint,
  realConstraint,
  imaginaryConstraint,
  realLiteralConstraint,
  imaginaryLiteralConstraint,
  complexLiteralConstraint,
  isZeroRange,
  isUnboundedRange,
  isPointRange,
  getPointValue,
  isPurelyReal,
  isPurelyImaginary,
  isComplex,
  isUnbounded,
  rangeContains,
  boundsEqual,
  rangesEqual,
  intersectRanges,
  unionRanges,
  addRanges,
  negateRange,
  subtractRanges,
  multiplyRanges,
  reciprocalRange,
  powerRange,
  monotoneRange,
  absRange,
  unionConstraints,
  addConstraints,
  negateConstraint,
  multiplyConstraints,
  reciprocalConstraint,
  powerConstraint,
} from './constraints.js';
