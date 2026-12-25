---
title: Use it in an Observable notebook
kind: how-to
topic: sharing
label: Observable
summary: Put a plot in an Observable Notebook Kit notebook, move it from an input, and read it from other cells
order: 25
---

In [Observable Notebook Kit](https://observablehq.com/notebook-kit/) there is no import map, so
import from the full address. `Plot` is already Observable Plot in every notebook, so give this
one another name. Each block here is a JavaScript cell.

```javascript
import { Plot as Versiera } from '%LIBRARY_URL%/esm/plot.js';
```

```javascript
const k = view(Inputs.range([1, 5], { label: 'k', value: 2, step: 0.01 }));
```

```javascript
const el = display(document.createElement('div'));
el.style = 'width: 100%; height: 400px';

const plot = await Versiera.create(el);
invalidation.then(() => plot.destroy());

plot.set({
  view: { 'x-range': [-6.5, 6.5], 'y-range': [-1.5, 1.5] },
  cells: [{ value: 'k := 2', slider: { min: 1, max: 5 } }, { value: 'y = sin(k * x)' }],
});
```

```javascript
plot.setValue('k', k);
```

```javascript
plot.setColorScheme(dark ? 'dark' : 'light');
```

Keep `setValue` in a cell of its own. A cell runs again when a value it names changes, so if the
cell that creates the plot named `k`, each move of the slider would make a new plot. The
`invalidation` line frees the old plot's GPU memory when its cell does run again.

To read the plot from other cells, make a value of one of its events. This one is the range of
x, and it changes as the reader pans or zooms:

```javascript
const range = Generators.observe(notify => {
  notify(plot.snapshot().view['x-range']);
  return plot.on('view', view => notify(view['x-range']));
});
```

## Typeset formulas

A `tex(…)` cell, or a label with `$…$` in it, needs the TeX typesetter. Import it in a cell:

```javascript
import { createTexTypesetter } from '%LIBRARY_URL%/esm/tex.js';
```

Then pass it when you create the plot. `String.raw` keeps the backslashes as you write them:

```javascript
const formula = display(document.createElement('div'));
formula.style = 'width: 100%; height: 400px';

const texPlot = await Versiera.create(formula, { tex: createTexTypesetter() });
invalidation.then(() => texPlot.destroy());

texPlot.set({
  cells: [{ value: 'y = sin(x) / 2' }, { value: String.raw`tex('y = \frac{\sin x}{2}', (0, 2))` }],
});
```

The rest is as [on any page](/guide/embed). The library's other modules, such as
`%LIBRARY_URL%/esm/extended.js`, are imported by their full address too.
