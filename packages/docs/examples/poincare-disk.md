---
tags: [complex, sets, drawings, points, text, sliders, 2d]
order: 155.15
section: covers
see: [drawings, points]
---

```json
{
  "view": { "x-range": [-1.58, 1.58], "y-range": [-1.33, 1.33], "aspect": 1 },
  "style": {
    "background": "#f2993a",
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
    { "text": "# Geodesics in the Poincaré disk\n\nThe disk is a whole plane of hyperbolic geometry, and its rim is infinitely far away. Its straight lines, the geodesics, are arcs of circles that meet the rim at right angles. Drag the corners `A`, `B` and `C`. The red arc is the geodesic through `A` and `B`, and the yellow triangle has geodesic sides, so its angles add up to less than $\\pi$.\n\nThe bands are rings around `A`, each 0.5 wide in hyperbolic distance. They get narrower toward the rim, where the same step on the page covers more and more distance." },
    { "value": "a := a_r * exp(i * a_t)" },
    { "value": "b := b_r * exp(i * b_t)" },
    { "value": "c := c_r * exp(i * c_t)" },
    {
      "value": "tex('\\textsf{The Poincaré Disk}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 14],
        "text-size": 23,
        "text-color": "#1f1c2c",
        "text-halo-width": 0,
        "text-halo-color": "#16181d00"
      }
    },
    { "text": "The map\n\n$$T_p(w) = \\frac{w + p}{1 + \\bar p\\, w}$$\n\ncarries the disk onto itself and its center to $p$, and it keeps every hyperbolic distance. At the center the geodesics are diameters. So to draw the geodesic from $p$ to $q$, pull $q$ back to $u = T_p^{-1}(q)$, draw the segment from $0$ to $u$, and push it forward with $T_p$.\n\nThe distance is $d(p, q) = 2 \\operatorname{artanh} |u|$. Because $T_p$ is conformal, the angle at $p$ between two geodesics is the angle between the radii to their pulled-back points." },
    { "value": "T(p, w) := (w + p) / (1 + conj(p) * w)" },
    { "value": "U(p, q) := (q - p) / (1 - conj(p) * q)" },
    { "value": "u := U(a, b) / abs(U(a, b))" },
    { "value": "distance(p, q) := 2 * atanh(abs(U(p, q)))" },
    { "value": "angle(p, q, r) := abs(arg(U(p, q) / U(p, r)))" },
    { "value": "angles := [angle(a, b, c), angle(b, c, a), angle(c, a, b)]" },
    { "value": "total := sum(angles)" },
    { "value": "deg := 180 / pi" },
    { "value": "a", "display": { "point-color": "#1f1c2c", "point-drags": ["a_r", "a_t"] } },
    { "value": "b", "display": { "point-color": "#1f1c2c", "point-drags": ["b_r", "b_t"] } },
    { "value": "c", "display": { "point-color": "#1f1c2c", "point-drags": ["c_r", "c_t"] } },
    {
      "value": "tex('A', a)",
      "display": {
        "text-anchor": "bottom-right",
        "text-offset": [-8, -6],
        "text-size": 18,
        "text-color": "#1f1c2c",
        "text-halo-width": 3,
        "text-halo-color": "#fbe7c6b3"
      }
    },
    {
      "value": "tex('B', b)",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [6, -4],
        "text-size": 18,
        "text-color": "#1f1c2c",
        "text-halo-width": 3,
        "text-halo-color": "#fbe7c6b3"
      }
    },
    {
      "value": "tex('C', c)",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [6, 4],
        "text-size": 18,
        "text-color": "#1f1c2c",
        "text-halo-width": 3,
        "text-halo-color": "#fbe7c6b3"
      }
    },
    { "text": "In the hyperbolic plane a triangle's angles fall short of $\\pi$ by exactly its area, $\\pi - (\\alpha + \\beta + \\gamma)$, so no triangle has an area above $\\pi$. Drag the three corners out toward the rim, and the angles close toward zero while the sides grow without limit." },
    {
      "value": "tex('d(A, B) = ${distance(a, b)}', view(0, 0))",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [12, -68],
        "text-size": 20,
        "text-halo-width": 0,
        "text-digits": 3,
        "text-color": "#1f1c2c"
      }
    },
    {
      "value": "tex('\\mathrm{angles}\\;  ${angles[0] * deg}^\\circ + ${angles[1] * deg}^\\circ + ${angles[2] * deg}^\\circ = ${total * deg}^\\circ = ${total}', view(0, 0))",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [12, -40],
        "text-size": 20,
        "text-halo-width": 0,
        "text-digits": 3,
        "text-color": "#1f1c2c"
      }
    },
    {
      "value": "tex('\\mathrm{area}:  \\pi - ${total} = ${pi - total}', view(0, 0))",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [12, -15],
        "text-size": 20,
        "text-halo-width": 0,
        "text-digits": 3,
        "text-color": "#1f1c2c"
      }
    },
    {
      "value": "{ T(a, u), T(a, -u) }",
      "display": { "point-size": 10, "point-color": "#d7362b", "point-draggable": false }
    },
    { "value": "1 / conj(a)", "display": { "point-color": "#8a8a8a", "point-drags": ["a_r", "a_t"] } },
    {
      "value": "{ T(p, s * U(p, q)) : (p, q) in [(a, b), (b, c), (c, a)], 0 <= s <= 1 }",
      "display": { "line-color": "#1f1c2c", "line-width": 3 }
    },
    { "value": "{ T(a, s * u) : -1 <= s <= 1 }", "display": { "line-color": "#d7362b", "line-width": 3 } },
    { "text": "The dashed circle finds the red geodesic in a second way. Inversion in the unit circle, $z \\mapsto 1/\\bar z$, carries any circle that meets the rim at right angles onto itself. So the circle of the geodesic through $A$ also passes through $A^* = 1/\\bar A$, the gray point, and the circle through $A$, $B$ and $A^*$ is the one. Its center $m$ solves\n\n$$2\\,\\operatorname{Re}(m \\bar A) = 1 + |A|^2, \\qquad 2\\,\\operatorname{Re}(m \\bar B) = 1 + |B|^2,$$\n\nand its radius is $\\sqrt{|m|^2 - 1}$. Drag `B` onto the line through `A` and the center, and the dashed circle's center runs off to infinity as the arc straightens into a diameter." },
    { "value": "m := i * ((1 + abs(b)^2) * a - (1 + abs(a)^2) * b) / (2 * im(conj(a) * b))" },
    {
      "value": "circle(m, sqrt(abs(m)^2 - 1))",
      "display": { "circle-line-color": "#1f1c2c", "circle-line-width": 2, "circle-line-dash": "dashed" }
    },
    { "value": "circle((0, 0), 1)", "display": { "circle-line-color": "#1f1c2c", "circle-line-width": 3 } },
    { "text": "The same Möbius maps draw [the Steiner chain](/examples/steiner-chain) and [the Smith chart](/examples/smith-chart), and [the Möbius transformation](/examples/mobius-transformation) shows one acting on the whole plane." },
    { "text": "The colors behind are a number for each region, which picks a color from `paint`. `ring` is 0 and 1 by turns as the distance from `A` grows. `side` is positive on one side of the geodesic from $p$ to $q$ and negative on the other, and a point is `within` the triangle when it is on the same side of each edge as the corner across from it." },
    { "value": "ring(w) := mod(floor(2 * distance(a, w)), 2)" },
    { "value": "side(p, q, w) := im(U(p, w) / U(p, q))" },
    { "value": "within(w) := side(a, b, w) * side(a, b, c) > 0 && side(b, c, w) * side(b, c, a) > 0 && side(c, a, w) * side(c, a, b) > 0" },
    { "value": "paint := color(['#7cc6e6', '#b4def0', '#f7d44a', '#f2b630', '#e98a2e', '#0000'])" },
    {
      "value": "if(abs(z) < 1, ring(z) + 2 * if(within(z), 1, 0), if(side(a, b, z) > 0, 4, 5))",
      "display": { "scalar-field-color": "paint[@value]", "scalar-field-contour-opacity": 0 }
    },
    {
      "folder": "Handles of the corners",
      "collapsed": true,
      "cells": [
        { "value": "a_r := 0.574", "slider": { "min": 0, "max": 0.97 } },
        { "value": "a_t := 0.815", "editable": true },
        { "value": "b_r := 0.647", "slider": { "min": 0, "max": 0.97 } },
        { "value": "b_t := 2.589", "editable": true },
        { "value": "c_r := 0.666", "slider": { "min": 0, "max": 0.97 } },
        { "value": "c_t := -1.148", "editable": true }
      ]
    }
  ]
}
```
