/** The device-loss test's page (ticket 2607): three plots, each on a device of its own. */
import { Plot } from '../../src/main.js';

const DEFINITIONS = [
  {
    view: { 'x-range': [-4, 4], 'y-range': [-3, 3] },
    cells: [
      { id: 'a', value: 'a := 1', slider: { min: 0, max: 3 } },
      { value: 'y = a * sin(x)' },
      { value: "text('label', (1, 2))" },
      { value: '(2, -2)' },
    ],
  },
  { cells: [{ value: 'x^2 + y^2 = 1' }, { value: 'sin(x) * cos(y)' }] },
  { cells: [{ value: '(z^2 - 1) / (z^2 + 1)' }] },
];

async function create(definition: unknown, i: number): Promise<Plot> {
  const box = document.createElement('div');
  box.id = `plot-${i}`;
  box.style.cssText = `position:absolute;left:${i * 400}px;top:0;width:390px;height:300px`;
  document.body.append(box);
  const plot = await Plot.create(box, { colorScheme: 'light' });
  plot.set(definition);
  return plot;
}

const start = performance.now();
const ready = Promise.all(DEFINITIONS.map(create));
/** ms from nothing to the three plots drawn. */
const firstDraw = ready.then(async plots => {
  await Promise.all(plots.map(p => p.whenIdle()));
  return performance.now() - start;
});
Object.assign(window, { ready, firstDraw, Plot });
