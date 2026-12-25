/** Finding the layer that draws a cell's points. */

// Type only: the points renderer is a lazy chunk (ticket 0484).
import type { PointsLayer } from '../plot-types/points.js';
import { CompositeLayer } from './composite-layer.js';
import type { Layer } from './layer.js';

/** A points layer (ticket 0494), told apart without importing its lazily loaded class. */
export function isPointsLayer(layer: Layer | undefined): layer is PointsLayer {
  return (
    layer !== undefined && (layer as { kind?: unknown }).kind === 'points' && 'setHandles' in layer
  );
}

/** The layer that draws a cell's points: its own, or a part of it beside drawings (ticket 2785). */
export function pointsOf(layer: Layer | undefined): PointsLayer | null {
  if (isPointsLayer(layer)) return layer;
  const parts = layer instanceof CompositeLayer ? layer.parts.map(p => p.layer) : [];
  return parts.find(isPointsLayer) ?? null;
}
