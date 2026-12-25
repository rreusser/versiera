/** A page with two plots, each with its editor (ticket 2821). */
import { Plot } from '@versiera/plot';
import { editorSupport } from '@versiera/plot/editor-support';
import { attachEditor } from '../../dist/main.js';

const plots: Record<string, Plot> = {};
for (const name of ['a', 'b']) {
  const viewer = document.getElementById(`plot-${name}`)!;
  const plot = await Plot.create(viewer);
  plot.set({
    view: { 'x-range': [-6, 6], 'y-range': [-2, 2] },
    cells: [{ value: 'y = x' }, { value: 'y = 1' }, { value: 'y = -x' }],
  });
  attachEditor(document.getElementById(name)!, plot, {
    support: editorSupport(plot),
    viewer,
  });
  plots[name] = plot;
}
// The keys the page is left with.
const left: string[] = [];
document.addEventListener('keydown', e => {
  if (!e.defaultPrevented) left.push(e.key);
});
Object.assign(window, { left, plots, plot: plots.b });
