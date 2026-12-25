---
tags: [implicit, points, drawings, sliders, editable, 2d]
order: 155.05
section: covers
see: [points, piecewise]
---

```json
{
  "view": { "x-range": [-2.42, 4.87], "y-range": [-3.42, 3.66], "aspect": 1 },
  "style": {
    "background": "#efc14f",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "frame-visible": true,
    "frame-color": "#1f1c2c",
    "frame-width": 3,
    "axis-color": "#1f1c2c",
    "axis-width": 3,
    "tick-color": "#1f1c2c",
    "label-color": "#1f1c2c"
  },
  "cells": [
    { "text": "# Adding points on an elliptic curve\n\nThe points of a cubic curve $y^2 = x^3 + ax + b$ can be added. The line through `P` and `Q` meets the curve in one more point, and the mirror image of that point in the $x$-axis is $P + Q$, drawn in purple. Drag `P` and `Q`, and the curve bends to pass through both. The cream points are the multiples $2P, 3P, \\dots$ of `P`. Set how many with `n`." },
    { "value": "n := 5", "slider": { "min": 1, "max": 12, "step": 1 } },
    { "value": "still := false", "checkbox": true },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('\\textsf{The Group Law}', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [16, 14],
            "text-size": 23,
            "text-color": "#1f1c2c",
            "text-halo-width": 4,
            "text-halo-color": "#efc14f"
          }
        },
        {
          "value": "tex('y^2 = x^3 + ax + b', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [16, 52],
            "text-size": 27,
            "text-color": "#1f1c2c",
            "text-halo-width": 4,
            "text-halo-color": "#efc14f"
          }
        },
        {
          "value": "tex('P', P)",
          "display": {
            "text-size": 22,
            "text-color": "#1f1c2c",
            "text-halo-width": 3,
            "text-halo-color": "#efc14f",
            "text-anchor": "top-left",
            "text-offset": [8, 6]
          }
        },
        {
          "value": "tex('Q', Q)",
          "display": {
            "text-size": 22,
            "text-color": "#1f1c2c",
            "text-halo-width": 3,
            "text-halo-color": "#efc14f",
            "text-anchor": "right",
            "text-offset": [-12, 0],
            "text-opacity": "intro"
          }
        },
        {
          "value": "tex('P + Q', total)",
          "display": {
            "text-size": 22,
            "text-color": "#1f1c2c",
            "text-halo-width": 3,
            "text-halo-color": "#2f6f9a",
            "text-anchor": "left",
            "text-offset": [12, 0],
            "text-opacity": "intro"
          }
        },
        { "text": "`nudge` moves the label of each multiple off its point, to where the curve leaves room." },
        { "value": "nudge := [(0, 0), (0.07, 0.24), (-0.5, 0.21), (-0.5, -0.21), (-0.33, -0.48), (0.12, 0.12)]" },
        { "value": "label(k) := M[k] + nudge[min(k, 5)]" },
        {
          "value": "{ tex('${k + 1}P', label(k)) : k in 1..n - 1, seen(k) > 0 }",
          "display": {
            "text-size": 22,
            "text-color": "#1f1c2c",
            "text-halo-width": 3,
            "text-halo-color": "#efc14f",
            "text-anchor": "left",
            "text-opacity": "fade"
          }
        },
        {
          "value": "tex('\\phantom{${j + 1}P} = ${j}P + 1P', label(j))",
          "display": {
            "text-size": 22,
            "text-color": "#1f1c2c",
            "text-halo-width": 3,
            "text-halo-color": "#efc14f",
            "text-anchor": "left",
            "text-opacity": "live * seen(j) * if(j == n - 1, 1, 1 - clamp((s - j - 0.1) / 0.15, 0, 1))"
          }
        },
        {
          "value": "tex('\\phantom{${n}P = ${n - 1}P + 1P} = ${n - 2}P + 2P', label(n - 1))",
          "display": {
            "text-size": 22,
            "text-color": "#d8402c",
            "text-halo-width": 3,
            "text-halo-color": "#efc14f",
            "text-anchor": "left",
            "text-opacity": "check * if(step == n - 1, clamp((u - 0.75) / 0.1, 0, 1), 1)"
          }
        }
      ]
    },
    {
      "value": "D",
      "display": {
        "point-size": 10,
        "point-color": "#fbeedc",
        "point-line-width": 2,
        "point-line-color": "#1f1c2c",
        "point-halo-width": 0,
        "point-draggable": false,
        "point-opacity": "check * if(step == n - 1, met, 1)"
      }
    },
    {
      "value": "C",
      "display": {
        "point-size": 10,
        "point-color": "#fbeedc",
        "point-line-width": 2,
        "point-line-color": "#1f1c2c",
        "point-halo-width": 0,
        "point-draggable": false,
        "point-opacity": "ink * if(step < n - 1, met, 1)"
      }
    },
    { "value": "P", "display": { "point-color": "#d8402c" } },
    { "value": "Q", "display": { "point-color": "#3f8f4a" } },
    {
      "value": "total",
      "display": {
        "point-size": 15,
        "point-color": "#6b4fa3",
        "point-line-width": 2,
        "point-line-color": "#1f1c2c",
        "point-halo-width": 0,
        "point-draggable": false,
        "point-opacity": "intro"
      }
    },
    {
      "value": "R",
      "display": {
        "point-size": 9,
        "point-color": "#fbeedc",
        "point-line-width": 2,
        "point-line-color": "#1f1c2c",
        "point-halo-width": 0,
        "point-draggable": false,
        "point-opacity": "intro"
      }
    },
    {
      "value": "{ M[k] : k in 1..n - 1 }",
      "display": {
        "point-size": 12,
        "point-color": "#fbeedc",
        "point-line-width": 2,
        "point-line-color": "#1f1c2c",
        "point-halo-width": 0,
        "point-draggable": false,
        "point-opacity": "seen(k)"
      }
    },
    { "text": "Any two points with different $x$ lie on exactly one curve of the family, since each gives a linear equation in $a$ and $b$. When $4a^3 + 27b^2$ is negative, the cubic has three real roots and the curve has two pieces. When it is positive, the curve has one piece. At 0 the curve crosses itself or has a cusp, and the addition fails there." },
    { "value": "(xP, yP) := P" },
    { "value": "(xQ, yQ) := Q" },
    { "value": "a := ((yP^2 - xP^3) - (yQ^2 - xQ^3)) / (xP - xQ)" },
    { "value": "b := yP^2 - xP^3 - a * xP" },
    { "text": "The line through $A$ and $B$ has slope $m = (y_B - y_A)/(x_B - x_A)$. Putting it into the cubic gives an equation in $x$ whose three roots add up to $m^2$, so the third point is\n\n$$x_3 = m^2 - x_A - x_B, \\qquad y_3 = y_A + m(x_3 - x_A).$$\n\nThe sum is $(x_3, -y_3)$. To double a point, use the tangent, whose slope is $m = (3x_A^2 + a)/(2y_A)$. A vertical line meets the curve a third time only at infinity. That point, $O$, is the zero of [the group law](https://en.wikipedia.org/wiki/Elliptic_curve#The_group_law)." },
    { "value": "third((xA, yA), (xB, yB), m) := (m^2 - xA - xB, yA + m * (m^2 - xA - xB - xA))" },
    { "value": "mirror((x, y)) := (x, -y)" },
    { "value": "slope(A, B) := if(abs(A - B) > 1e-9, (B[1] - A[1]) / (B[0] - A[0]), (3 * A[0]^2 + a) / (2 * A[1]))" },
    { "value": "plus(A, B) := mirror(third(A, B, slope(A, B)))" },
    { "value": "R := third(P, Q, slope(P, Q))" },
    { "value": "total := mirror(R)" },
    { "text": "The animation builds the multiples of `P` one at a time. A dashed chord through $kP$ and $P$ grows to the third point, and a vertical line takes it to $(k+1)P$. At the end, a red chord through $(n-2)P$ and $2P$ reaches the same third point, so $(n-1)P + P = (n-2)P + 2P$.\n\n`A` is the multiple the chord starts from and `C` its third point. `U` is $(n-2)P$, `W` is $2P$ and `D` is the third point of the red chord. `toward(A, B, g)` is the point a fraction `g` of the way from `A` to `B`, so a segment from `A` to it grows as `g` goes from 0 to 1." },
    { "value": "toward(A, B, g) := A + g * (B - A)" },
    { "value": "A := M[min(step, n - 2)]" },
    { "value": "C := third(A, P, slope(A, P))" },
    { "value": "U := M[max(n - 3, 0)]" },
    { "value": "W := M[1]" },
    { "value": "D := third(U, W, slope(U, W))" },
    {
      "value": "{ segment(U, toward(U, D, redChord)), segment(W, toward(W, D, redChord)) }",
      "display": {
        "line-color": "#d8402c",
        "line-width": 3.5,
        "line-dash": "dashed",
        "line-halo-width": 2,
        "line-halo-color": "#fbeedc",
        "line-opacity": "check"
      }
    },
    {
      "value": "segment(D, toward(D, mirror(D), redDrop))",
      "display": {
        "line-color": "#d8402c",
        "line-width": 3.5,
        "line-dash": "dashed",
        "line-halo-width": 2,
        "line-halo-color": "#fbeedc",
        "line-opacity": "check * if(redDrop > 0, 1, 0)"
      }
    },
    {
      "value": "{ segment(A, toward(A, C, chord)), segment(P, toward(P, C, chord)) }",
      "display": { "line-color": "#1f1c2c", "line-width": 2.5, "line-dash": "dashed", "line-opacity": "ink" }
    },
    {
      "value": "segment(C, toward(C, mirror(C), drop))",
      "display": {
        "line-color": "#1f1c2c",
        "line-width": 2.5,
        "line-dash": "dashed",
        "line-opacity": "ink * if(drop > 0, 1, 0)"
      }
    },
    {
      "folder": "Animation clock",
      "collapsed": true,
      "cells": [
        { "text": "A lap spends one unit of `t` on $P + Q$ and then one on each step of the chain, five seconds each. `s` counts the steps, `step` is the one under way, and `u` runs from 0 to 1 within it. The chord grows first, and then the vertical line drops. The other cells are opacities, from 0 to 1." },
        { "value": "t := mod(@time / 5 + 0.5, n + 1.5)" },
        { "value": "s := max(t - 1, 0)" },
        { "value": "step := floor(s)" },
        { "value": "u := s - step" },
        { "value": "ease(v) := v * v * (3 - 2 * v)" },
        { "value": "grown := ease(clamp((u - 0.06) / 0.34, 0, 1))" },
        { "value": "dropped := ease(clamp((u - 0.5) / 0.25, 0, 1))" },
        { "value": "met := clamp((u - 0.36) / 0.06, 0, 1)" },
        { "value": "chord := if(step < n - 1, grown, 1)" },
        { "value": "drop := if(step < n - 1, dropped, 1)" },
        { "value": "redChord := if(step == n - 1, grown, 1)" },
        { "value": "redDrop := if(step == n - 1, dropped, 1)" },
        { "value": "live := if(still, 0, 1)" },
        { "value": "intro := live * if(t < 1, clamp(t / 0.1, 0, 1) * clamp((1 - t) / 0.25, 0, 1), 0)" },
        { "value": "fade := if(step == n && !still, clamp((0.4 - u) / 0.2, 0, 1), 1)" },
        { "value": "ink := live * if(t >= 1 && abs(C[0]) < 50, 1, 0) * if(step < n - 2, clamp((1 - u) / 0.06, 0, 1), 1) * fade" },
        { "value": "check := live * if(n >= 5 && step >= n - 1, 1, 0) * fade" },
        { "value": "seen(k) := if(still, 1, clamp((s - k + 0.25) / 0.1, 0, 1) * fade)" },
        { "text": "The label with the sum of the step under way belongs to the multiple `j + 1`." },
        { "value": "j := clamp(floor(s + 0.25), 1, n - 1)" }
      ]
    },
    {
      "value": "segment(R, total)",
      "display": { "line-color": "#1f1c2c", "line-width": 2, "line-dash": "dashed", "line-opacity": "intro" }
    },
    {
      "value": "(y - yP) * (xQ - xP) = (yQ - yP) * (x - xP)",
      "display": { "line-color": "#1f1c2c", "line-width": 2, "line-opacity": "intro" }
    },
    { "text": "At the start the curve is about $y^2 = x^3 - 2.20x + 1.43$, in one piece. The chord from $6P$ through $P$ is steep, so $7P$ is far off the plot. Drag `P` and the multiples scatter differently. For almost every position they never repeat." },
    { "value": "next(A) := if(abs(A[0]) < 1000000, plus(A, P), P)" },
    { "value": "M := join([P], orbit(next, plus(P, P), 10))" },
    { "value": "y^2 = x^3 + a * x + b", "display": { "line-color": "#1f1c2c", "line-width": 4 } },
    { "text": "The red chord shows one case of associativity, $(P + Q) + T = P + (Q + T)$. The general proof uses the Cayley–Bacharach theorem on cubics. Over a finite field, the same formulas secure Bitcoin's signatures and most HTTPS key exchanges. [Poncelet's porism](/examples/poncelet-porism) can also be proved with these curves." },
    { "value": "P := (0.689, -0.492)", "editable": true },
    { "value": "Q := (-1.726, 0.277)", "editable": true },
    { "value": "ground := color(['#efc14f', '#2f6f9a'])" },
    {
      "value": "if(y^2 < x^3 + a * x + b, 1, 0)",
      "display": { "scalar-field-color": "ground[@value]", "scalar-field-contour-opacity": 0 }
    }
  ]
}
```
