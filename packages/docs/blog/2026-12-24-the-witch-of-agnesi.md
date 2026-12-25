# The curve behind the name

Versiera is the Italian name of a bell-shaped curve that [Maria Gaetana Agnesi](https://en.wikipedia.org/wiki/Witch_of_Agnesi) described in her 1748 calculus textbook. In English it is called the witch of Agnesi, thanks to a mistranslation.

I picked the name somewhat arbitrarily, while looking for a nice curve to name the project after. It was called Agnesi at first.

It makes a good first plot, though.

## Derivation

Rest a circle of diameter $2a$ on the origin $O$, and draw the tangent line $y = 2a$ through its top, $M$. A ray from $O$ meets the circle again at $A$ and the tangent line at $N$. The point $P$ takes its $x$ from $N$ and its $y$ from $A$, and the curve is the path of $P$ as the ray turns.

Say $N$ is at $(x, 2a)$. Then $A$ is some fraction $t$ of the way from $O$ to $N$, at $(tx, 2at)$. The circle is $x^2 + y^2 = 2ay$, and putting $A$ into it gives

$$t = \frac{4a^2}{x^2 + 4a^2}.$$

$P$ is at the height of $A$, which is $2at$, so the curve is

$$y = \frac{8a^3}{x^2 + 4a^2}.$$

## Drawing it

In Versiera, the construction is nearly what you type:

```plot size=large
{
  "view": { "x-range": [-6, 6], "y-range": [-1, 5], "aspect": 1 },
  "cells": [
    { "value": "theta := 1.43", "slider": { "min": 0, "max": 6.28318530718 } },
    { "value": "a := 2" },
    { "value": "(q, r) := a * (sin(theta), 1 - cos(theta))" },
    { "value": "h := 2 * a * q / r" },
    { "value": "O := (0, 0)" },
    { "value": "M := (0, 2 * a)" },
    { "value": "A := (q, r)" },
    { "value": "N := (h, 2 * a)" },
    { "value": "P := (h, r)" },
    {
      "value": "{ tex('O', O), tex('A', A), tex('P', P) }",
      "display": { "text-anchor": "top-left", "text-offset": [6, 6], "text-size": 16 }
    },
    {
      "value": "{ tex('M', M), tex('N', N) }",
      "display": { "text-anchor": "bottom-left", "text-offset": [6, -6], "text-size": 16 }
    },
    { "value": "{ O, M, A, N, P }" },
    { "value": "y = 8 * a^3 / (x^2 + 4 * a^2)" },
    { "value": "segment(O, N)" },
    { "value": "x^2 + (y - a)^2 = a^2" },
    { "value": "y = 2 * a" },
    { "value": "polygon(A, P, N)" }
  ]
}
```

The `:=` lines only define things. The rest draw, each over the cells below it: the labels, the five points, the curve, the ray $ON$, the circle, the tangent line and the triangle $APN$. Drag `theta`, and $P$ traces the curve out.

The [gallery's version](/examples/witch-of-agnesi) is this plot with paint. Open it and change anything, or start with [your first plot](/guide/first-plot).
