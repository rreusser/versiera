/**
 * The minimal page the bundle size check measures (ticket 0084): one
 * curve, no libraries beyond the defaults, nothing from the docs site.
 * It is bundled by `scripts/size-check.mjs`, never served.
 */
import { Plot } from '@versiera/plot';

const el = document.getElementById('plot');
if (el) {
  const plot = await Plot.create(el);
  plot.set({ cells: [{ value: 'y = sin(x)' }] });
}
