/** A page with the plot alone (D69 P5): it loads an animation and runs it. */
import { Plot } from '@versiera/plot';

const plot = await Plot.create(document.getElementById('plot')!);
plot.set({
  view: { 'x-range': [-4, 4], 'y-range': [-2, 2], 'time-range': [0, 1], 'time-loop': true },
  cells: [{ value: 'y = sin(x - 3 * @time)' }],
});
Object.assign(window, { plot, Plot });
