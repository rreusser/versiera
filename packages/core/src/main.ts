/**
 * @versiera/core - Main entry point
 *
 * This is the consolidated math package containing:
 * - Parser: Expression parsing and AST manipulation
 * - Registry: the function libraries (`@versiera/mathlib`) composed for the language
 * - CAS: Computer Algebra System for simplification
 * - Compiler: the pipeline's generated code (JS, WGSL), and LaTeX
 * - Analysis, the evaluator and the plan: `@versiera/core/analysis`,
 *   `@versiera/core/evaluator` and `compileProgram` (docs/compiler.md)
 */

// Re-export everything from parser
export * from './parser/main.js';

// The library interface and the core functions, from the package that holds them
export * from '@versiera/mathlib';

// The registry both front doors compose
export * from './registry/main.js';

// Runtime values, and "did you mean" (ticket 1430)
export * from './values/main.js';

// Re-export everything from CAS
export * from './cas/main.js';

// Re-export everything from compiler
export * from './compiler/main.js';

// The catalog: every name a cell can write (ticket 1433)
export * from './catalog/main.js';

// High-level facade — the recommended default entry point.
export * from './api/math.js';

// Curve sampling (uniform grid + domain-edge bisection)
export * from './sampling/sample-1d.js';
