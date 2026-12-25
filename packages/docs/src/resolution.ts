import { Plot, parsePlotSpec } from '@versiera/plot';

/**
 * A one-line report that `@versiera/plot` loaded: its public entry points
 * resolve and a minimal definition parses.
 */
export function describeResolution(): string {
  const spec = parsePlotSpec({ cells: [{ id: 'c', value: 'y = x' }] });
  return `@versiera/plot loaded; Plot.create is a ${typeof Plot.create}; a definition with ${spec.cells?.length ?? 0} cell parses`;
}
