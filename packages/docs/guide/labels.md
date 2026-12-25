---
title: Label a point, a value or the plot
kind: how-to
topic: drawing
label: Labels
summary: Put text or a formula at a point, show a live value in it, and pin a title or a legend to the frame
order: 25
---

`text(s, p)` puts the string `s` at the point `p`, and `tex(s, p)` typesets TeX there. Both
are styled by the `text-` properties.

## Label a point

Use `text-anchor` to say which part of the text sits at the point, and `text-offset` to
shift it by pixels. Both are under **Placement** in the cell's style panel :icon-style:.
`"bottom"` places the text above the point.

```json id=labeled-point
{
  "view": { "x-range": [-0.6, 7], "y-range": [-1.6, 1.6] },
  "cells": [
    { "value": "a := 2", "slider": { "min": 0, "max": 6.28 } },
    {
      "value": "text('(a, sin(a))', (a, sin(a)))",
      "display": {
        "text-anchor": "bottom",
        "text-offset": [0, -10],
        "text-size": 15,
        "text-halo-width": 3
      }
    },
    { "value": "y = sin(x)" },
    { "value": "(a, sin(a))", "display": { "point-size": 9, "point-color": "#c0392b" } },
    { "value": "{ (k*pi, 0) : k in 0..2..1 }", "display": { "point-size": 5 } },
    {
      "value": "{ text('zero', (k*pi, 0)) : k in 0..2..1 }",
      "display": { "text-anchor": "top-left", "text-offset": [4, 4], "text-opacity": 0.7 }
    }
  ]
}
```

Drag `a`. The halo around the letters, set by `text-halo-width`, keeps the label readable
where the curve passes behind it. The last cell is a set of labels, one for each `k`.

For a formula, use `tex(s, p)` with TeX in the string.

## Show a value in a label

Write `${…}` inside the string to show the value of an expression. It updates with the
sliders. `text-digits` sets the number of significant digits. To choose how one number is
written, use `format`: `${format(a, '.2f')}` always has two decimals, so the label keeps its
width as `a` moves.

```json id=interpolated-labels
{
  "view": { "x-range": [-0.4, 6.6], "y-range": [-1.6, 1.9] },
  "cells": [
    { "value": "a := 2", "slider": { "min": 0, "max": 6.28 } },
    { "value": "y = sin(x)" },
    { "value": "(a, sin(a))", "display": { "point-size": 9, "point-color": "#c0392b" } },
    {
      "value": "text('sin(${format(a, '.2f')}) = ${format(sin(a), '.2f')}', (a, sin(a)))",
      "display": { "text-anchor": "bottom", "text-offset": [0, -10], "text-size": 15 }
    },
    {
      "value": "text('e^(ia) = ${exp(i*a)}', view(0, 1))",
      "display": { "text-anchor": "left", "text-offset": [18, 34], "text-digits": 3 }
    },
    {
      "value": "text(if(sin(a) > 0, 'above', 'below') + ' the axis', view(0, 0))",
      "display": { "text-anchor": "left", "text-offset": [18, -22] }
    },
    { "value": "{ (k, sin(k)) : k in 1..6..1 }", "display": { "point-size": 5 } },
    {
      "value": "{ text('${sin(k)}', (k, sin(k))) : k in 1..6..1 }",
      "display": {
        "text-anchor": "top",
        "text-offset": [0, 6],
        "text-digits": 2,
        "text-opacity": 0.7
      }
    }
  ]
}
```

You can also choose the words with `if`, as the label at the bottom left does.

## Keep a label in place as the view moves

`view(u, v)` is a point at a fraction of the way across and up the visible plot.
`view(0, 1)` is the top left corner. Use it for titles and legends that should stay put.

```json id=view-anchored
{
  "view": { "x-range": [-12, 12], "y-range": [-0.6, 1.2] },
  "cells": [
    {
      "value": "tex('y = \\frac{\\sin x}{x}', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-size": 20 }
    },
    { "value": "entry(k, s) := text(s, view(0.76, 0.94 - 0.08 * k))" },
    { "value": "entry(0, 'sin x / x')", "display": { "text-anchor": "left", "text-size": 15 } },
    {
      "value": "entry(1, '(1 − cos x) / x')",
      "display": { "text-anchor": "left", "text-size": 15 }
    },
    {
      "value": "view(0.73, 0.94)",
      "display": { "point-color": "#e67e00", "point-size": 9, "point-draggable": false }
    },
    {
      "value": "view(0.73, 0.86)",
      "display": { "point-color": "#17a2b8", "point-size": 9, "point-draggable": false }
    },
    { "value": "y = sin(x) / x", "display": { "line-color": "#e67e00", "line-width": 2.5 } },
    { "value": "y = (1 - cos(x)) / x", "display": { "line-color": "#17a2b8", "line-width": 2.5 } }
  ]
}
```

Pan and zoom, and the title and the legend stay where they are.

Reference: [`text`](/language/drawings?s=text), [`tex`](/language/drawings?s=tex),
[`view`](/language/view?s=view), [`${…}`](/language/literals?s=placeholder),
[`format`](/language/literals?s=number-format) and the [text properties](/display?drawing=text). Next: [Style a drawing](/guide/display).
