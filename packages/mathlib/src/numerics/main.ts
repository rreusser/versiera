/**
 * @versiera/mathlib/numerics: the kernels the core functions are made of,
 * for code that calls them directly (the compiler's inline forms, the
 * evaluator's integrator). Not registered anywhere, and not in the
 * package's main entry point.
 */
export * from '../complex-functions.js';
export { binomial, factorial } from '../builtin-real.js';
export { fourier } from '../fourier.js';
export { inPolygon, polygonDistance } from '../polygon.js';
export { polynomialRoots } from '../polynomial-roots.js';
export * from './dp45.js';
