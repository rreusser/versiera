---
title: Your first plot
kind: tutorial
topic: start
label: First plot
summary: Build a wave with a slider, a point you can drag and a label, in ten minutes in the browser
order: 1
---

In this lesson you draw a wave, control its height with a slider, and add a labeled
point that you can drag. Everything happens in the figures on this page, so there is
nothing to install.

## 1. Draw a curve

The figure below is a plot with one cell, `y = sin(x)`. Click the formula, change it to
`y = 2 * sin(x)`, and press <kbd>Shift</kbd>+<kbd>Enter</kbd>.

```json id=first-plot-curve
{
  "view": { "x-range": [-7, 7], "y-range": [-5, 5] },
  "cells": [{ "value": "y = sin(x)" }]
}
```

The wave is now twice as tall. Each figure on this page starts where the step before it
ended. If you would rather keep going in one figure, you can.

## 2. Control it with a slider

Click "+ Add cell" and type `a := 2`. Change the curve to `y = a * sin(x)`. Then point
at the `a := 2` cell, click its settings button :icon-style: at the right of the row,
set **Type** to **Slider**, and drag the slider that appears.

```json id=first-plot-name
{
  "view": { "x-range": [-7, 7], "y-range": [-5, 5] },
  "cells": [{ "value": "y = 2 * sin(x)" }]
}
```

The wave grows and flattens as you drag. Writing `:=` gives a value a name that other
cells can use.

## 3. Add a point you can drag

Click "+ Add cell" and type `(pi / 2, a)`. A point appears on top of the wave. Drag it
up and down.

```json id=first-plot-point
{
  "view": { "x-range": [-7, 7], "y-range": [-5, 5] },
  "cells": [{ "value": "y = a * sin(x)" }, { "value": "a := 2", "slider": { "min": 0, "max": 4 } }]
}
```

The point sits at height `a`, so dragging it changes `a`. The slider and the wave both
follow.

## 4. Label the point

Click "+ Add cell" and type `text('drag me', (pi / 2, a + 0.8))`.

```json id=first-plot-label
{
  "view": { "x-range": [-7, 7], "y-range": [-5, 5] },
  "cells": [
    { "value": "y = a * sin(x)" },
    { "value": "a := 2", "slider": { "min": 0, "max": 4 } },
    { "value": "(pi / 2, a)" }
  ]
}
```

The label stands just above the point. Its position uses `a` too, so it moves with the
point when you drag.

## 5. Color it and keep it

Point at the curve's cell, click its style button :icon-style: at the right of the row, and
pick a color. Open the point's style the same way and type `20` as its size. Then click **JSON** above
the figure's cells.

```json id=first-plot-style
{
  "view": { "x-range": [-7, 7], "y-range": [-5, 5] },
  "cells": [
    { "value": "y = a * sin(x)" },
    { "value": "a := 2", "slider": { "min": 0, "max": 4 } },
    { "value": "(pi / 2, a)" },
    { "value": "text('drag me', (pi / 2, a + 0.8))" }
  ]
}
```

The JSON is the whole plot as text, including the slider's range and the style you
picked. To keep your plot, click "Open in editor". The editor page holds it for when
you come back, and its "Copy definition" button copies the text.

You now have a wave, a slider that changes it, and a labeled point you can drag. From
here you can:

- [Put it on a web page of your own](/guide/embed).
- Browse the [guide](/guide) for how to do a particular thing, or the [gallery](/examples) for
  ideas.
- Look up what you can write in a cell in the [language reference](/language).
