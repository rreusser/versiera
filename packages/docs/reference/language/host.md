# System values

Names written with `@`: the drawing, the plot and the pointer; `selected` and `draggable`.

## System values {#host-values}

- **Form:** `@time, @width, @value, @index, @cell, …`
- **In short:** values the system provides, written with `@`

A name that starts with `@` is the system's; a bare name is yours, an axis or the library's. A change re-runs only the cells that read one: a plot that reads `@time` redraws every frame, and one that reads the pointer redraws when it moves.

<!-- the system names, from math -->

`@min(v)` and `@max(v)` are the least and the greatest of the expression
`v` over the samples this drawing shows; where a pole dominates a field, the 1st
and the 99th percentile. They are read in color
properties. The bare `min` and `max` are the library's, of the numbers they
are given.

They follow the view: pan or zoom and they are measured again once it settles. In
`if(@value > 0.5 * @max(@value), @foreground, colormap(normalize(@value)))` the
mark is what is above half the peak in view, and it moves when a taller peak
comes in.

A bare name is never the system's: a cell may be named `time`, `width` or
`value`, and `@time` beside it is still the clock. A bare `width` that no
cell defines is an unknown name, and the error names `@width`. No cell can
define an `@` name: `@a = 3` is an error.

`@colorScheme` is a constant of the plot: a comparison with it is decided when
the plot is made, so `if(@colorScheme == 'dark', …, …)` is one value, and a
change of scheme makes the plot again.

A shader cell reads `u.time`, `u.pointer` as a `vec2f` and `u.pointerOver`,
`u.pressed` as `u32`. In a text, `'${@pointer}'` shows the point as `(x, y)`.

```samples
source: y = sin(x - @time)
reads as: y = sin(x - @time)
status: draws
note: A traveling wave, redrawn every frame.

source: y = x * @height / @width
reads as: y = x * @height / @width
status: draws
note: The diagonal of the plot area, whatever its shape.

source: text('${@colorScheme} scheme', (0, 0))
reads as: text("${@colorScheme} scheme", (0, 0))
status: draws
note: "light scheme" or "dark scheme"; in a color property, `if(@colorScheme == 'dark', …, …)` chooses by it, folded to one color when the plot is made.

source: text('${@pointer}', @pointer)
reads as: text("${@pointer}", @pointer)
status: draws
note: The coordinates under the mouse, beside it.

source: y = sin(x - time)
reads as: y = sin(x - time)
status: error
error: `time` is not defined; the system's time is written `@time`
note: A bare name is yours: the clock is `@time`.
```

Limits:

- A list or a set read in a shader, `u.L`: name the number it needs, `a := L[0]`, and read `u.a`. ([Limits today](/language/limits?s=limit-shader-collection))

See also: [Animate a plot with time](/guide/animate) · [Follow the pointer](/guide/animate?s=follow-the-pointer)

## The selected drawing {#selected}

- **Form:** `selected`
- **In short:** whether the drawing is selected

In a drawing's display expressions, `selected` is true for the drawing a click or `plot.select` selected and false otherwise; in a collection, true for the selected member only.

`"line-width": "if(selected, 3, 1.5)"` at the plot level thickens the
selected curve and leaves the rest. Selecting changes a value the plot holds,
as a slider does: nothing is compiled. A cell's value is not a drawing's
display, so it cannot read `selected`.

In a collection, each member reads `selected` for itself: a width, a size,
a color or a value along a curve follows it per member. A property the
collection draws as one value for all its members cannot yet, as "Limits
today" says.

A cell that defines `selected` replaces it. How each property
reads it is on [Display properties](/display).

```samples
source: y = if(selected, 2, 1)
reads as: y = if(selected, 2, 1)
status: error
error: `selected` is not defined
note: A cell value is not a drawing: `selected` is read in display expressions.
```

See also: [Embed a plot with a fallback](/guide/embed)

## A draggable point {#draggable}

- **Form:** `draggable`
- **In short:** whether a pointer can drag the point

In a point's display expressions, `draggable` is true for a point a pointer can drag and false otherwise; in a list, per point.

`"point-size": "if(draggable, 10, 5)"` draws the handles larger. The
handle's white ring and dark edge are the defaults of the point's border and
halo on a draggable point, so a display expression can restyle them. It is a
value the plot sets, as a slider is; a cell's value cannot read it.

In a list of draggable and fixed points, each point reads `draggable` for
itself: a width, a size, an opacity or a color follows it per point, and the
halo's color, one for the whole list, cannot yet, as "Limits today" says.

A cell that defines `draggable` replaces it. How each property
reads it is on [Display properties](/display).

```samples
source: y = if(draggable, 2, 1)
reads as: y = if(draggable, 2, 1)
status: error
error: `draggable` is not defined
note: A cell value is not a drawing: `draggable` is read in display expressions.
```

See also: [Plot points and make them draggable](/guide/points)

```json live
{
  "title": "A traveling wave",
  "definition": {
    "view": {
      "x-range": [-6, 6],
      "y-range": [-2, 2]
    },
    "cells": [
      {
        "id": "wave",
        "value": "y = sin(x - @time) * exp(-x * x / 16)"
      },
      {
        "id": "carrier",
        "value": "y = 0.5 * cos(2 * x + 3 * @time)"
      }
    ]
  }
}
```
