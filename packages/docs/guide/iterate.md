---
title: Repeat a step
kind: how-to
topic: motion
label: Iteration
summary: Apply a function over and over, count the steps until a condition holds, list the states, or run a step along a list
order: 30
---

Use `iterate` to apply a function repeatedly. This plot uses it to draw the Mandelbrot
set. At each point $z$ it repeats $w \mapsto w^2 + z$, starting from 0, and counts the
steps until $|w|$ passes 2.

```json id=escape-time-count size=large
{
  "view": { "x-range": [-2.4, 1.1], "y-range": [-1.25, 1.25], "aspect": 1 },
  "cells": [
    { "value": "N := 40", "slider": { "min": 1, "max": 200, "step": 1 } },
    { "value": "F((w, n)) := (w^2 + z, n + 1)" },
    { "value": "escaped((w, n)) := abs(w) > 2" },
    {
      "value": "iterate(F, (0, 0), N, escaped)[1]",
      "display": { "scalar-field-color": "@value / N" }
    }
  ]
}
```

Drag `N`, the largest number of steps, and the edge of the set sharpens.

## Repeat a step n times

`iterate(f, x, n)` applies `f` to `x`, then to the result, `n` times in all. Write the
step as a function of one argument and pass it by name. Below, the curve is the cosine
applied `n` times to $x$.

```json id=repeated-cosine size=small
{
  "view": { "x-range": [-6.5, 6.5], "y-range": [-1.3, 1.3] },
  "cells": [
    { "value": "n := 2", "slider": { "min": 0, "max": 20, "step": 1 } },
    { "value": "f(u) := cos(u)" },
    { "value": "y = iterate(f, x, n)", "display": { "line-width": 3 } },
    { "value": "y = x", "display": { "line-color": "#8a8a8a", "line-dash": "dashed" } }
  ]
}
```

Drag `n` up. Wherever $x$ starts, the values settle on the same number, about 0.739,
where $\cos x = x$. At most 65536 steps run at each $x$,
and 33554432 over the whole curve.

## Stop where a condition holds

The fourth argument is a condition on the state. The steps stop at the first state where
it holds, and that state is the result. To count the steps, put a counter in the state.
The Mandelbrot plot above does this with a pair:

```versiera
F((w, n)) := (w^2 + z, n + 1)
escaped((w, n)) := abs(w) > 2
iterate(F, (0, 0), N, escaped)[1]
```

`F` takes the pair `(w, n)` and returns the next one, with 1 added to the count. The
result is the last pair, and `[1]` takes the count out of it. Where $|w|$ never passes 2
the count is `N`.

## List every state

`orbit(f, x, n)` returns the list of states from `x` to `f` applied `n` times, which is
`n + 1` values. Below, each step turns a point by the angle `a` and moves it 5% closer
to the center.

```json id=orbit-spiral
{
  "view": { "x-range": [-3.2, 3.2], "y-range": [-3.2, 3.2], "aspect": 1 },
  "cells": [
    { "value": "a := 0.4", "slider": { "min": -1, "max": 1 } },
    { "value": "n := 30", "slider": { "min": 0, "max": 100, "step": 1 } },
    {
      "value": "f(p) := (0.95 * (cos(a) * p[0] - sin(a) * p[1]), 0.95 * (sin(a) * p[0] + cos(a) * p[1]))"
    },
    { "value": "Q := orbit(f, (3, 0), n)" },
    { "value": "Q", "display": { "point-color": "#3a86ff", "point-draggable": false } },
    {
      "value": "{ segment(Q[k], Q[k + 1]) : k in 0..n - 1 }",
      "display": { "line-color": "#3a86ff" }
    }
  ]
}
```

`Q` draws the points, and the last cell joins each `Q[k]` to the next. `orbit` takes a
condition too. The states after the first one where it holds repeat that state, so the
list keeps its length.

A state can be a list too. [De Casteljau's construction](/examples/de-casteljau) uses
`orbit` on a list of points that gets one shorter at each step.

## Run a step along a list

`fold(f, x, L)` takes a step for each member of the list `L`. The step `f` has two
arguments, the state so far and the member. Horner's rule evaluates a polynomial this
way from its coefficients, highest power first.

```json id=fold-horner size=small
{
  "view": { "x-range": [-2.5, 2.5], "y-range": [-3, 3] },
  "cells": [{ "value": "g(acc, c) := acc * x + c" }, { "value": "y = fold(g, 0, [1, 0, -3, 1])" }]
}
```

The curve is $x^3 - 3x + 1$. Change the coefficients, or add one, to draw another
polynomial. A range is a list too, so `fold(g, 1, 1..n)` with `g(acc, k) := acc * k` is
$n!$.

Reference: `iterate`, `orbit` and `fold` in the [function reference](/functions). For a
gallery of what repetition draws, see [Newton's method](/examples/newton-fractal), the
[logistic map](/examples/logistic-cobweb) and the [standard
map](/examples/standard-map).
