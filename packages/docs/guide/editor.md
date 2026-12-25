---
title: Use the editor
kind: how-to
topic: start
label: The editor
summary: Add, change, move, hide and style cells, set the view, and switch between the cells and the JSON
order: 2
---

Every example page and every figure in this guide has an editor, and there is a [full
editor](/editor) for plots of your own. This page shows how to do each thing in it. Every
key is listed in [Editor keys](/guide/editor-keys).

Practice on this figure. It draws a wave that dies away on both sides.

```json id=editor-practice
{
  "view": { "x-range": [-5, 5], "y-range": [-1.25, 1.25] },
  "cells": [
    { "text": "A wave that dies away. Change any cell, or add one." },
    { "value": "y = exp(-d * x^2) * cos(k * x)" },
    { "value": "d := 0.2" },
    { "value": "k := 4", "slider": { "min": 1, "max": 10 } }
  ]
}
```

A row's buttons are at its right, and appear when you point at it. After you change a
figure, **Reset** in the bar above its cells puts it back. Changes to a figure are not kept
when you leave the page.

## Add a cell

Click **+ Add cell** under the cells and type a statement. It goes below the
selected cell, or at the end when none is selected. From the keyboard, press
<kbd>⌥ Option</kbd>+<kbd>Return</kbd> (<kbd>Alt</kbd>+<kbd>Enter</kbd> on Windows and Linux)
on any row. Add the envelope on its own:

```versiera
y = exp(-d * x^2)
```

## Edit a cell

Click a cell to open its text. Press <kbd>Shift</kbd>+<kbd>Enter</kbd> to send it to the
plot, or click away to send it and close it. If there is a problem, it appears under the
cell. A cell left empty is removed.

<kbd>Enter</kbd> starts a new line. Only a string has to stay on one.

A problem with an exact way out has a button that makes the change, such as **Write
`2 * x`**. **Why?** opens the rule in the reference.

When no text box is open, <kbd>↑</kbd> and <kbd>↓</kbd> move between rows and
<kbd>Enter</kbd> opens one. Make the wave die away more slowly:

```versiera
d := 0.05
```

## Complete a name

As you type, a list shows the names that match, yours first and then the functions and
constants. Press <kbd>Tab</kbd> to insert the chosen one. Type `@` to list what the plot
provides, such as `@width`. Add a cell, type `y = co`, press <kbd>Tab</kbd> and finish it:

```versiera
y = cos(k * x)
```

## Write a note

Point midway along the line between two rows, click **+ note** (or **+ cell**) and type markdown:
`**bold**`, `` `code` ``, links, `$…$` for a formula in a line and `$$…$$` for one on its own
line. **+ Add note** and <kbd>⌥ Option</kbd>+<kbd>Shift</kbd>+<kbd>Return</kbd> add one below
the selected cell. Click away or press <kbd>Esc</kbd> to typeset it; click it to edit.
<kbd>⌥ Option</kbd>+<kbd>Return</kbd> splits a note or a statement at the caret.

```markdown
The envelope is $e^{-d x^2}$: a **smaller** `d` makes it wider.
```

## Move, copy or delete a cell

- **Move** a row by dragging the icon at its left, such as :icon-curve:. A note's is a grip at its left edge. A higher row draws in front.
- **Copy** a row by holding <kbd>⌥ Option</kbd> (<kbd>Alt</kbd>) as you start to drag.
- **Delete** a row with the delete button :icon-delete: at its right, then press <kbd>Enter</kbd> or click again to
  confirm. **Undo** under the cells brings it back until your next edit.

Each of these also has [a key](/guide/editor-keys). After you copy a definition, rename the
copy, because a name can be defined only once:

```versiera
d := 0.05
e := 0.05
```

## Put cells in a folder

Click the folder button :icon-add-folder: at a cell's right to put it in a new folder, then
drag more cells in. The triangle :icon-disclosure: opens and closes the folder. The buttons
at its right hide :icon-shown: or [style](#style-a-cell) :icon-style: all its cells, remove
the folder and keep the cells :icon-ungroup:, or delete both :icon-delete:.

```text
{ "folder": "Labels", "collapsed": true, "cells": [{ "value": "text('peak', (0, 1))" }] }
```

## Make a constant a slider

Click the settings button :icon-style: beside a plain number such as `d := 0.05`, and set
**Type** to **Slider**. A slider appears under the cell, from 0 to twice the value, and the
panel holds its **Min**, **Max** and **Step**; an empty **Step** slides freely. Set **Scale**
to **Log** for several powers of ten, or click ƒ for any function. The editor writes `slider`:

```text
{ "value": "d := 0.05", "slider": { "min": 0.001, "max": 1, "transform": "log" } }
```

On `on := false`, **Type** offers **Checkbox**. **Editable** lets a dragged point change the value.

## Find a drawing's cell

Click a drawing in the plot, or drag a point. The editor marks its cell and scrolls to it. Move to a cell in the
editor, with a click or the arrow keys, and its drawing is outlined in the plot. Either way, a
label shows the drawing's value under the pointer. To clear it, press <kbd>Esc</kbd>, or click an
empty part of the plot or of the page. Moving to a cell that draws nothing clears it too.

```json id=find-a-cell
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3] },
  "cells": [
    { "value": "y = 2 * sin(x)" },
    { "value": "y = x^2 / 4 - 2" },
    { "value": "circle((2, 1), 0.8)", "display": { "circle-fill-opacity": 0.4 } },
    { "value": "[(-3, 2), (-2, 2.4), (-1, 2)]", "display": { "point-size": 10 } },
    { "value": "text('a label', (-2.5, -2))" }
  ]
}
```

The outline and the label belong to the editor: they are not in the definition you copy. To have
the label in your own plot, see [Show a value under the pointer](/guide/display).

## Hide a cell

Click the icon at the left of a drawing to hide it, and again to show it. The icon
pictures what the cell draws, such as :icon-curve: or :icon-point:. This writes
`"visible": false` in its `display`. The cell is still part of the
program. Below, the sine curve is hidden. Click its icon to show it.

```json id=hidden-cells
{
  "view": { "x-range": [-3, 3], "y-range": [-2, 2] },
  "cells": [
    { "value": "a := 0.5", "slider": { "min": -1, "max": 1 } },
    { "value": "g(x) := a * x^2" },
    { "value": "y = g(x) - 1", "display": { "line-color": "#d62728", "line-width": 3 } },
    {
      "value": "y = sin(2 * x)",
      "display": { "visible": false, "line-color": "#1f77b4", "line-width": 4 }
    }
  ]
}
```

Click a folder's icon :icon-folder: to hide everything in it. A cell you had
hidden stays hidden when you show the folder again.

## Show a drawing on a condition

`visible` can also be a condition on sliders. The drawing is shown while it holds. Write
one under **Drawing** in the style panel :icon-style:, with the **ƒ** beside **Visible**. To hide only part of a drawing, use [`omit`](/guide/omit).

Below, each Taylor polynomial of $\sin x$ appears when `n` is large enough. Drag `n` to 4,
and watch how much further each one follows the sine.

```json id=visible-condition
{
  "view": { "x-range": [-6, 6], "y-range": [-2, 2] },
  "cells": [
    { "value": "n := 2", "slider": { "min": 1, "max": 4, "step": 1 } },
    { "value": "y = sin(x)", "display": { "line-color": "#aaaaaa", "line-width": 5 } },
    { "value": "y = x" },
    { "value": "y = x - x^3 / 6", "display": { "visible": "n >= 2", "line-color": "#ff7f0e" } },
    {
      "value": "y = x - x^3 / 6 + x^5 / 120",
      "display": { "visible": "n >= 3", "line-color": "#2ca02c" }
    },
    {
      "value": "y = x - x^3 / 6 + x^5 / 120 - x^7 / 5040",
      "display": { "visible": "n >= 4" }
    }
  ]
}
```

## Style a cell

Click the style button :icon-style: at a drawing's right. A panel opens with the drawing's
properties, in cards. The last card, **Drawing**, starts closed and holds **Visible**,
**Readout** and, for a point, **Draggable**. Empty a field, or set a
checkbox back, to return to the default. Click **ƒ** to write an
expression instead of a fixed value, and press <kbd>Shift</kbd>+<kbd>Enter</kbd> to send
it. The editor writes the cell's `display`:

```text
"display": { "line-color": "#d62728", "line-dash": [6, 4] }
```

The panel stays open and follows the drawing you select. Click the button again or press <kbd>Esc</kbd> to close it.

## Set the view and the plot's style

The figures in this guide leave this out, so click **Open in editor** first. Then click
**Plot settings** :icon-plot-settings: at the top of the page. It opens over the plot, beside
the cells; **Close** or <kbd>Esc</kbd> closes it.

- **View** sets the ranges. **1:1** makes the two axes the same scale, and **Use the current
  view** saves where you have panned and zoomed to.
- The style cards set the grid, the axes and the colors.
- **Defaults for drawings** styles every drawing of a kind that has no style of its own.

```text
"view": { "x-range": [-3.14159, 3.14159], "y-range": [-1.5, 1.5], "aspect": 1 }
```

## Switch to JSON and back

Click **JSON** above a figure's cells for the definition as text and **Cells** to go
back. On a page with a **⋯** menu, choose **Edit as JSON** there. Use the JSON to paste a definition, or for keys the cells do not
show.

```text
{
  "cells": [
    { "value": "y = exp(-d * x^2) * cos(k * x)" },
    { "value": "d := 0.05" }
  ]
}
```

The **‹** tab on the divider hides the editor; **›** brings it back.

## Keep what you made

Click **Open in editor** to take a figure, as you left it, to [the full editor](/editor). It
replaces the plot that was there. On an example page the button is in the **⋯** menu. The
full editor keeps your work when you reload.

**Copy definition**, in its **⋯** menu, copies the plot as JSON, with the view, sliders and
points where you left them:

```text
{ "view": { "x-range": [-2.5, 2.5], "y-range": [-1, 1] }, "cells": [ … ] }
```

Reference: [Editor keys](/guide/editor-keys) lists every key and where it applies; the
definition reference has [`slider`](/definition?s=cells-slider),
[`editable`](/definition?s=cells-editable), the [display
properties](/display) (`visible` among them),
[`view`](/definition?s=view) and [`style`](/display?s=style).
