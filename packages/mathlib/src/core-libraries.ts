import { createComplexLibrary } from './builtin-complex.js';
import { createBuiltinRealLibrary } from './builtin-real.js';
import type { MultiTargetLibrary } from './operation-registry.js';

/**
 * The libraries every context registers before any caller-supplied
 * ones: `builtin-real` (`Math.*`, the reciprocals, `pi`, `e`, `phi`)
 * and `builtin-complex` (complex arithmetic and the elementary
 * functions over ℂ). Fresh objects on each call.
 */
export function createCoreLibraries(): MultiTargetLibrary[] {
  return [createBuiltinRealLibrary(), createComplexLibrary()];
}
