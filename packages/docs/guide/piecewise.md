---
title: Draw a piecewise function
kind: how-to
topic: drawing
label: Piecewise
summary: Write a function in pieces, restrict a curve to part of its domain, and switch pieces with a slider or a checkbox
order: 50
---

Use `if(c, a, b)` to define a function in pieces. It is `a` where the condition `c` holds
and `b` where it does not. This curve is $-x$ to the left of the origin and $x^2$ to the
right.

```json id=piecewise-function
{
  "view": { "x-range": [-3, 3], "y-range": [-1, 4], "aspect": 1 },
  "cells": [{ "value": "y = if(x < 0, -x, x^2)", "display": { "line-width": 3 } }]
}
```

A condition is a comparison such as `x < 0` or `0 <= x <= 2`. Combine conditions with `&&`
(and), `||` (or) and `!` (not).

`if` changes the value itself, so every cell that uses it sees the change. To hide part of
a picture and leave the value alone, use [`omit`](/guide/omit).

## Write a function in several pieces

List each condition with its value, and put the value for everything else last. The first
condition that holds is used.

```json id=piecewise-chain
{
  "view": { "x-range": [-3, 3], "y-range": [-2, 2], "aspect": 1 },
  "cells": [
    { "value": "f(x) := if(x < -1, -1, x < 1, x, 1)" },
    { "value": "y = f(x)", "display": { "line-width": 3 } },
    { "value": "y = f(x)^3" }
  ]
}
```

Here `f` holds `x` between $-1$ and $1$. The second curve cubes it.

> **Limit** A true or false value is not a number, so `x * (x > 0)` is an error. Write
> `if(x > 0, x, 0)`.

## Restrict a curve to a domain

Leave out the last value, `if(c, a)`, and the function has no value where the condition
fails. Nothing is drawn there.

```json id=domain-restriction
{
  "view": { "x-range": [-3, 3], "y-range": [-1.5, 2.5], "aspect": 1 },
  "cells": [
    {
      "value": "y = if(abs(x) <= 1, sqrt(1 - x^2))",
      "display": { "line-width": 3 }
    },
    {
      "value": "y = if(0 <= x <= 2, x * (2 - x))",
      "display": { "line-width": 3 }
    }
  ]
}
```

Anything computed from a missing value is missing too, so the domain carries over to every
cell that uses it. Below, `g` exists only for $x > 0$, and so do the three curves.

```json id=no-value-definition
{
  "view": { "x-range": [-3, 3], "y-range": [-3, 3], "aspect": 1 },
  "cells": [
    { "value": "g := if(x > 0, log(x))" },
    { "value": "y = g", "display": { "line-width": 3 } },
    { "value": "y = 2 * g" },
    { "value": "y = exp(g)" }
  ]
}
```

Without the condition, `exp(log(x))` would be $x$ everywhere, because it is computed with
complex numbers ([Drawn where real](/language/numbers?s=real-where-real)).

> **Limit** A missing term would leave a whole `sum` without a value, so
> `sum(if(k > 2, k), k in 1..5)` is an error. Write `if(k > 2, k, 0)`.

## Switch pieces with a slider

A condition that uses only sliders switches the whole drawing at once. Drag `n` past one
half to change sine to cosine, in the curve and in the field behind it, and the circle to a
square: the two branches may be different kinds of drawing, or strings, as in the label.

```json id=conditional-slider
{
  "view": { "x-range": [-3, 3], "y-range": [-3, 3], "aspect": 1 },
  "cells": [
    { "value": "n := 1", "slider": { "min": 0, "max": 1 } },
    { "value": "if(n > 0.5, sin(x * y), cos(x * y))", "display": { "scalar-field-opacity": 0.5 } },
    { "value": "y = if(n > 0.5, sin(x), cos(x))", "display": { "line-width": 3 } },
    {
      "value": "if(n > 0.5, circle((2, 2), 0.5), polygon((1.5, 1.5), (2.5, 1.5), (2.5, 2.5), (1.5, 2.5)))"
    },
    { "value": "text(if(n > 0.5, 'sine, n = ${n}', 'cosine'), (-1.5, 2.4))" }
  ]
}
```

> **Limit** A choice between different kinds of drawing, such as a circle and a polygon,
> cannot yet be a member of a list or a set. Give it a cell of its own.

## Switch pieces with a checkbox

For a choice between two things, define a name as `true` or `false`, click the settings
button :icon-style: at the right of its row, and set **Type** to **Checkbox**. This sets `"checkbox": true`. Tick `rectify` below to fold the sine onto its absolute value.

```json id=checkbox-switch
{
  "view": { "x-range": [-7, 7], "y-range": [-1.6, 1.6] },
  "cells": [
    { "value": "rectify := false", "checkbox": true },
    { "value": "y = if(rectify, abs(sin(x)), sin(x))", "display": { "line-width": 3 } },
    { "value": "(-pi / 2, 1)", "display": { "point-size": 9, "visible": "rectify" } }
  ]
}
```

The dot uses the same name in its `visible` property, so it appears with the fold. That
property is **Visible**, under **Drawing** in the dot's style panel :icon-style:.

Reference: [Conditionals](/language/conditionals),
[`checkbox`](/definition?s=cells-checkbox) and [`omit`](/display?s=omit). Next: [Leave
part of a drawing out](/guide/omit).
