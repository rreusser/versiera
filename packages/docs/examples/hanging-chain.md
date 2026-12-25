---
tags: [parametric, iterate, drawings, points, sets, sliders, checkbox, 2d]
order: 156.045
section: physics
see: [points, iterate]
---

```json
{
  "view": { "x-range": [-3.6, 3.6], "y-range": [-3.4, 3.4], "aspect": 1 },
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  },
  "cells": [
    { "text": "# A hanging chain, and the arch inside it\n\nDrag either end of the chain, or change its length. It always hangs in the same kind of curve, a *catenary*. Then turn on `arch`. The curve turns over and becomes the center line of a stone arch that stands by itself." },
    { "value": "L := 6.4", "slider": { "min": 1, "max": 9 } },
    { "value": "arch := false", "checkbox": true },
    { "value": "{ A, B }", "display": { "point-color": "#e76f51" } },
    { "value": "A := (-2.4, -0.5)", "editable": true },
    { "value": "B := (2.3, 0.3)", "editable": true },
    { "text": "Each link is pulled along the chain by its two neighbors, and down by its weight. The sideways pull is the same everywhere, and the upward pull equals the weight of chain below. So the slope grows with the length $s$ from the lowest point, $y' = s/a$, and the curve is\n\n$$y = a\\cosh\\frac{x - x_0}{a} + c.$$" },
    { "text": "The size $a$ must fit the length. With the ends $d$ apart sideways and $v$ apart in height, $\\sqrt{L^2 - v^2} = 2a\\sinh(d/2a)$. No formula gives $a$, so `newton` finds $u = d/2a$ in a few steps. A chain too short for its ends is drawn just long enough." },
    { "value": "P := if(A[0] < B[0], A, B)" },
    { "value": "Q := if(A[0] < B[0], B, A)" },
    { "value": "d := max(Q[0] - P[0], 0.02)" },
    { "value": "v := Q[1] - P[1]" },
    { "value": "len := max(L, 1.002 * sqrt(d^2 + v^2))" },
    { "value": "ratio := sqrt(len^2 - v^2) / d" },
    { "value": "newton(u) := u - (sinh(u) - ratio * u) / (cosh(u) - ratio)" },
    { "value": "a := d / (2 * iterate(newton, if(ratio < 3, sqrt(6 * (ratio - 1)), log(2 * ratio) + log(log(2 * ratio))), 12))" },
    { "value": "x0 := P[0] + d / 2 - a * atanh(v / len)" },
    { "value": "s0 := a * sinh((P[0] - x0) / a)" },
    { "value": "hang(s) := (x0 + a * asinh((s0 + s) / a), P[1] + sqrt(a^2 + (s0 + s)^2) - sqrt(a^2 + s0^2))" },
    { "text": "`hang(s)` is the point at the length `s` along the chain, so links of one size are evenly spaced." },
    { "value": "links := 2 * round(1.8 * len) + 1" },
    { "value": "at(k) := hang(len * k / links)" },
    {
      "value": "{ segment(at(2 * k + 0.05), at(2 * k + 0.95)) : k in 0..(links - 1) / 2 }",
      "display": { "line-color": "#8d99a6", "line-width": 12, "line-opacity": "if(arch, 0.25, 1)" }
    },
    {
      "value": "{ segment(at(2 * k + 1 - 0.3), at(2 * k + 2 + 0.3)) : k in 0..(links - 3) / 2 }",
      "display": { "line-color": "#5c6670", "line-width": 4, "line-opacity": "if(arch, 0.25, 1)" }
    },
    { "text": "Turned over, every pull becomes a push of the same size along the same line. The blocks of the arch press squarely on each other, and nothing makes them slide or tip." },
    { "value": "rise(s) := P + Q - hang(s)" },
    { "value": "normal(s) := (s0 + s, -a) / sqrt(a^2 + (s0 + s)^2)" },
    { "value": "stones := round(3 * len)" },
    {
      "value": "{ polygon(rise(len * k / stones) + 0.17 * normal(len * k / stones), rise(len * (k + 1) / stones) + 0.17 * normal(len * (k + 1) / stones), rise(len * (k + 1) / stones) - 0.17 * normal(len * (k + 1) / stones), rise(len * k / stones) - 0.17 * normal(len * k / stones)) : k in 0..stones - 1 }",
      "display": {
        "polygon-fill-color": "interpolateSRGB(color('#d9b98c'), color('#c49a63'), fract(k * 0.618))",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#7f5539",
        "polygon-line-width": 1.5,
        "visible": "arch"
      }
    },
    { "text": "Robert Hooke published this in 1675 as an anagram: as hangs the flexible line, so but inverted will stand the rigid arch. Antoni Gaudí designed vaults from hanging models of string and small weights. The square wheel's [road](/examples/square-wheel) is made of the same curve." }
  ]
}
```
