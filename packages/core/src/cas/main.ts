/**
 * @versiera/cas
 *
 * Computer Algebra System for Versiera
 * Provides simplification, expansion, and other mathematical transformations
 */

// Re-export context and type inference utilities
export type { CASContext } from './context.js';
export { createCASContext } from './context.js';

// Export simplification function
export { simplify } from './simplify.js';
