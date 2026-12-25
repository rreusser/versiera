/** A page with a plot and its editor, and nothing from the docs site (ticket 2802). */
import { Plot } from '@versiera/plot';
import { editorSupport } from '@versiera/plot/editor-support';
import { attachEditor } from '../../dist/main.js';

const viewer = document.getElementById('plot')!;
const plot = await Plot.create(viewer, { colorScheme: 'auto' });
plot.set({
  view: { 'x-range': [-6, 6], 'y-range': [-2, 2] },
  cells: [
    { value: 'k := 2', slider: { min: 1, max: 5 } },
    { value: 'y = sin(k * x - @time)' },
    { value: '(cos(@time), sin(@time))' },
  ],
});
const changes: unknown[] = [];
const editor = attachEditor(document.getElementById('editor')!, plot, {
  support: editorSupport(plot),
  timeBar: document.getElementById('time')!,
  viewer,
  onChange: definition => changes.push(definition()),
});
Object.assign(window, { plot, editor, changes });
