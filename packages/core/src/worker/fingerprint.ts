import type { MultiTargetLibrary, OperationRegistry } from '@versiera/mathlib';

/**
 * What a kernel's source can bind in a registry (D42 W2, D12): the
 * libraries' names in order, then the sorted names of its runtime
 * bindings. Two registries with equal fingerprints bind the same names,
 * so a name folds on the main thread exactly when it evaluates in the
 * worker.
 */
export function registryFingerprint(
  registry: OperationRegistry,
  libraries: readonly MultiTargetLibrary[] = []
): string {
  const names = libraries.map(l => l.name).join(',');
  const bound = Object.keys(registry.runtimeBindings()).sort().join(',');
  return `libraries:${names};bindings:${bound}`;
}
