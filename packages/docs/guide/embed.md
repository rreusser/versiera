---
title: Embed a plot with a fallback
kind: how-to
topic: sharing
label: On your own page
summary: Put a plot on your page with a fallback for browsers without WebGPU, then size it, animate it, add the editor, save, pick and select
order: 20
---

This page covers what you need to put a plot on a real page: loading the library, a
message for browsers without WebGPU, sizing, light and dark, saving, and responding to
clicks. Each section stands alone. In a notebook, start with
[Observable](/guide/observable).

## Load the library

Save this as `plot.html` and open it in a browser with WebGPU, such as a recent Chrome,
Edge or Safari. The import map tells the browser where the library, `versiera`, is.
`Plot.create` puts a plot in the `div`, and `plot.set` draws a definition: the cells to
draw, as the editor's **JSON** view shows them. Any plot on this site gives you its
definition with **Copy definition**.

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>My plot</title>
    <script type="importmap">
      {
        "imports": {
          "versiera": "%LIBRARY_URL%/esm/plot.js",
          "versiera/extended": "%LIBRARY_URL%/esm/extended.js",
          "versiera/tex": "%LIBRARY_URL%/esm/tex.js",
          "versiera/editor": "%LIBRARY_URL%/esm/editor.js"
        }
      }
    </script>
  </head>
  <body>
    <div id="plot" style="width: 640px; height: 400px"></div>
    <p><input type="range" min="1" max="5" step="0.01" value="2" /> <output></output></p>
    <script type="module">
      import { Plot } from 'versiera';

      const plot = await Plot.create(document.getElementById('plot'));
      plot.set({
        view: { 'x-range': [-6.5, 6.5], 'y-range': [-1.5, 1.5] },
        cells: [{ value: 'k := 2', slider: { min: 1, max: 5 } }, { value: 'y = sin(k * x)' }],
      });

      // Move the plot from the page's own slider, and show the value beside it.
      const slider = document.querySelector('input');
      const output = document.querySelector('output');
      slider.addEventListener('input', () => plot.setValue('k', slider.valueAsNumber));
      plot.on('value', ({ name, value }) => {
        output.textContent = `${name} = ${Number(value).toFixed(2)}`;
      });
    </script>
  </body>
</html>
```

A cell declared as a `slider` is the plot's to move: `plot.setValue` moves it from your
page, and `plot.on('value', …)` tells you when it moves, from either side. Every method is
in [the `Plot` API](/api).

A small button in the plot's corner opens a copy in this site's editor. Create the plot with
`editorLink: false` to leave it out.

The page downloads only the modules it imports.

**The library is experimental**: a new version may change or break anything. A published
version never changes, so your page keeps working with the one it names, here
`%LIBRARY_VERSION%`.

## Load the extended math library

The extended math library adds about fifty special functions, such as `besselj0`, `gamma` and
`erf`. This site loads it on every page; on yours, pass it to `Plot.create`:

```javascript
import { Plot } from 'versiera';
import { createExtendedLibrary } from 'versiera/extended';

const plot = await Plot.create(document.getElementById('plot'), {
  libraries: [createExtendedLibrary()],
});
```

Without it, a cell that calls one of its functions says which library to load.

A field is computed on the GPU, and a few of the library's functions have no GPU form.
When such a call depends on one axis alone, as the sine integral `si` does below, the plot
computes it on the CPU into a table that the GPU reads.
[Where a drawing is computed](/guide/cpu-and-gpu) says what runs on each.

```json id=lookup-table
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3], "aspect": 1 },
  "cells": [
    { "value": "si(k * x) + si(k * y)" },
    { "value": "k := 1.2", "slider": { "min": 0.3, "max": 3 } }
  ]
}
```

A call that depends on both axes, such as `si(x * y)`, is an error.

## Typeset formulas

A `tex(…)` cell, or a label with `$…$` in it, needs the TeX typesetter. Pass it to
`Plot.create`. It loads KaTeX the first time a plot has a formula.

```javascript
import { Plot } from 'versiera';
import { createTexTypesetter } from 'versiera/tex';

const plot = await Plot.create(document.getElementById('plot'), { tex: createTexTypesetter() });
```

## Show a message without WebGPU

Some browsers do not have WebGPU, and some have it turned off. Check first, and show a
message instead of a blank box.

```javascript
import { Plot, isWebGPUSupported, WebGPUNotSupportedError } from 'versiera';

const el = document.getElementById('plot');
const definition = { cells: [{ value: 'y = sin(x)' }] };

if (!(await isWebGPUSupported())) {
  el.textContent = 'This plot needs a browser with WebGPU, such as a recent Chrome.';
} else {
  try {
    const plot = await Plot.create(el);
    plot.set(definition);
  } catch (e) {
    // The adapter can still go away between the check and the call.
    if (!(e instanceof WebGPUNotSupportedError)) throw e;
    el.textContent = e.message;
  }
}
```

Keep the `catch` too: `Plot.create` can still fail to open a GPU that the check found, and then
throws `WebGPUNotSupportedError`. Rethrow anything else: it is a real error.

## Size the plot

The plot fills the element you give `Plot.create`, so size the element with CSS. Without a
height, the plot is half as tall as it is wide.

```html
<div id="plot" style="width: 100%; aspect-ratio: 16 / 9"></div>
```

When the element changes size, the plot redraws to fit.

## Follow the page's light and dark

The plot is light by default. To follow the reader's system setting, create it with
`colorScheme: 'auto'`.

```javascript
import { Plot } from 'versiera';

const plot = await Plot.create(document.getElementById('plot'), { colorScheme: 'auto' });
```

If your page has its own light and dark switch, call `setColorScheme` from it with
`'light'` or `'dark'`. `plot.colorScheme` reads the scheme in effect.

```javascript
document.getElementById('theme').addEventListener('click', () => {
  plot.setColorScheme(plot.colorScheme === 'dark' ? 'light' : 'dark');
});
```

The scheme changes the default background, grid, axes and curve colors, and every
`if(@colorScheme == 'dark', …, …)` in the definition. A plain color in the definition stays
the same in both.

## Run an animation

A definition that reads `@time` runs as soon as it is set. The plot has the clock:
`plot.pause()` holds it, `plot.play()` goes on, and `plot.currentTime` reads or sets the
time in seconds. `time-range` and `time-loop` in the view say where the clock starts and
whether it comes round.

```javascript
plot.set({
  view: { 'time-range': [0, 4], 'time-loop': true },
  cells: [{ value: 'y = sin(x - pi * @time / 2)' }],
});
document.getElementById('pause').addEventListener('click', () => {
  if (plot.paused) plot.play();
  else plot.pause();
});
```

## Add the editor

The editor on this site is a module of its own, `versiera/editor`, with a style sheet for
the page's `head`:

```html
<link rel="stylesheet" href="%LIBRARY_URL%/style/editor.css" />
```

Give `attachEditor` an element and the plot. It shows the plot's cells, sends each edit to the plot, and follows
what a reader drags in it.

```javascript
import { Plot } from 'versiera';
import { attachEditor, editorSupport } from 'versiera/editor';

const plot = await Plot.create(document.getElementById('plot'));
plot.set({ cells: [{ value: 'y = sin(x - @time)' }] });

const editor = attachEditor(document.getElementById('editor'), plot, {
  support: editorSupport(plot),
  timeBar: document.getElementById('time'),
});
```

`editorSupport` tells the editor which properties, themes and functions there are. If you
created the plot with `libraries`, pass the same list: `editorSupport(plot, { libraries })`.
`timeBar` is optional. `editor.definition()` returns what the reader has made, and
`onChange` in the options is called as they make it.

Set the editor's colors and type with its custom properties, such as `--editor-accent` and
`--editor-surface`; the style sheet lists them. It is light or dark as the page's `color-scheme`
says. To show formulas typeset, pass `typeset: (el, tex) => katex.render(tex, el)`.

## Save and restore a plot

`plot.snapshot()` returns a definition of the plot as the reader left it, with their view
and slider values. Save it as JSON.

```javascript
localStorage.setItem('my-plot', JSON.stringify(plot.snapshot()));
```

On the next visit, give it back to `plot.set`.

```javascript
const saved = localStorage.getItem('my-plot');
if (saved !== null) plot.set(JSON.parse(saved));
```

The view and the sliders are the plot's live state: they are not in the definition you
passed until you ask for a snapshot.

## Find what is under the pointer

`plot.pick(x, y)` tells you what is drawn at a position on the plot. Give it the `offsetX`
and `offsetY` of a click. It returns a promise of the cell, the member of its collection
(counted from 0) and the point in the plot's coordinates, or `null` where nothing is
drawn.

```javascript
document.getElementById('plot').addEventListener('click', async event => {
  const hit = await plot.pick(event.offsetX, event.offsetY, { radius: 6 });
  if (hit === null) return;
  const [x, y] = hit.point;
  console.log(`${hit.cellId}, member ${hit.member}, at (${x}, ${y})`);
});
```

The drawing on top wins. Set a `radius`, in pixels, so the reader does not have to click
exactly on a thin curve. Within it, points and labels win over lines, and lines over fills.
`plot.pickAll` returns everything at the position, the top drawing first.

On a curve, `point` is the nearest point on the curve, and `parameter` is the value of the
curve's own variable there. On a field, `value` is the field's value, and a complex field
adds `modulus` and `argument`.

```javascript
const hit = await plot.pick(120, 80, { radius: 6 });
if (hit?.parameter !== undefined) console.log(`t = ${hit.parameter}`);
if (typeof hit?.value === 'number') console.log(`value ${hit.value}`);
```

## Show the selected drawing

A click on a drawing selects it, and so does dragging a point that can be dragged. A click
on empty space clears the selection. You decide what a selected drawing looks like. In a display expression, `selected` is true for
the selected drawing and false for the rest. Click a curve or a point below.

```json id=selected-drawing show=json
{
  "display": {
    "line-width": "if(selected, 4, 1.5)",
    "point-size": "if(selected, 16, 8)",
    "point-color": "interpolateSRGB(color('#8ecae6'), color('#e76f51'), if(selected, 1, 0))"
  },
  "cells": [
    { "id": "wave", "value": "y = sin(x)" },
    { "id": "ripple", "value": "y = 0.5 * cos(2 * x) - 1.2" },
    { "id": "dots", "value": "[(-2, 1.8), (0, 2.2), (2, 1.8)]" }
  ],
  "view": {
    "x-range": [-4, 4],
    "y-range": [-3, 3]
  }
}
```

In a list or a set, only the member you click is selected, such as one of the three dots
above.

To mark the selection the same way on every definition, ask for a halo when you create the
plot. It goes round the whole drawing, every dot of a list, and replaces any halo the
definition gives it. The editor on this site uses
one.

```javascript
const plot = await Plot.create(document.getElementById('plot'), {
  selectionHalo: { width: 6, color: '#ffd000' },
});
```

`plot.on('select', …)` reports the hit a click selected, or `null` when the selection
is cleared. `plot.select(cellId, member)` selects from your own code, `plot.select(null)`
clears, and `plot.selection()` reads it. `plot.on('hover', …)` reports the hit under
the pointer each time it changes.

```javascript
plot.on('select', hit => {
  document.getElementById('picked').textContent = hit ? hit.cellId : '';
});
const element = document.getElementById('plot');
plot.on('hover', hit => (element.style.cursor = hit ? 'pointer' : ''));
plot.select('wave');
```

## Put several plots on one page

Create one `Plot` for each element. Call `plot.destroy()` when you take a plot off the
page, to free its GPU memory. A `set` or `setValue` that arrives after it does nothing.

```javascript
import { Plot } from 'versiera';

const definitions = {
  sine: { cells: [{ value: 'y = sin(x)' }] },
  circle: { cells: [{ value: 'x^2 + y^2 = 4' }] },
};
for (const [id, definition] of Object.entries(definitions)) {
  const plot = await Plot.create(document.getElementById(id));
  plot.set(definition);
}
```

The keys are the ids of the elements, here `<div id="sine">` and `<div id="circle">`.

On a long page with many plots, keep only the ones on screen. Create each plot when its
element scrolls into view, and destroy it when the element leaves. This replaces the loop
above:

```javascript
for (const [id, definition] of Object.entries(definitions)) {
  const el = document.getElementById(id);
  let plot = null;
  new IntersectionObserver(([entry]) => {
    if (entry.isIntersecting && plot === null) {
      plot = Plot.create(el);
      plot.then(p => p.set(definition));
    } else if (!entry.isIntersecting && plot !== null) {
      plot.then(p => p.destroy());
      plot = null;
    }
  }).observe(el);
}
```

`plot` holds the promise `Plot.create` returns, so an element that leaves before its
plot is ready still has it destroyed.

Reference: [`Plot.create`](/api?s=create), [`isWebGPUSupported`](/api?s=iswebgpusupported),
[`WebGPUNotSupportedError`](/api?s=webgpunotsupportederror),
[`setColorScheme`](/api?s=setcolorscheme), [`colorScheme`](/api?s=colorscheme),
[`snapshot`](/api?s=snapshot), [`set`](/api?s=set) and [`destroy`](/api?s=destroy).
