---
tags: [scalar-field, complex, iterate, sliders, editable, 2d]
order: 155.2
section: covers
see: [iterate, color-fields]
---

```json
{
  "view": { "x-range": [-1.19, 1.19], "y-range": [-1.1, 1.1], "aspect": 1 },
  "style": {
    "background": "#78a86a",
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
    { "text": "# A tiling of the hyperbolic plane\n\nThis is the hyperbolic plane, drawn in Poincaré's disk and tiled by triangles with angles $\\pi/p$, $\\pi/q$ and $\\pi/2$. Every triangle is the same size. They only look smaller toward the edge, which is infinitely far away. Drag the dark point to slide the whole plane under the disk, and step `p` and `q` to change the triangle. Such a tiling exists whenever $1/p + 1/q < 1/2$. At $p = q = 4$ the triangle is flat, and the picture breaks." },
    {
      "value": "tex('\\textsf{The Hyperbolic Plane}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 14],
        "text-size": 23,
        "text-color": "#1f1c2c",
        "text-halo-width": 4,
        "text-halo-color": "#78a86a"
      }
    },
    {
      "value": "tex('\\tfrac{1}{p} + \\tfrac{1}{q} < \\tfrac{1}{2}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 52],
        "text-size": 27,
        "text-color": "#1f1c2c",
        "text-halo-width": 4,
        "text-halo-color": "#78a86a"
      }
    },
    { "value": "p := 7", "slider": { "min": 3, "max": 12, "step": 1 } },
    { "value": "q := 5", "slider": { "min": 3, "max": 12, "step": 1 } },
    { "text": "Sliding the plane is a Möbius map of the disk. It carries the point you drag to the middle and keeps every hyperbolic distance." },
    { "value": "r := 0.29", "slider": { "min": 0, "max": 0.95 } },
    { "value": "theta := 1.047", "editable": true },
    { "value": "center := r * exp(i * theta)" },
    { "value": "center", "display": { "point-color": "#1f1c2c", "point-drags": ["r", "theta"] } },
    { "value": "slide(w) := (w - center) / (1 - conj(center) * w)" },
    { "text": "The sides of one triangle are three mirrors: the real axis, the line at the angle $\\pi/p$, and a circle that meets the edge of the disk at right angles and cuts that line at $\\pi/q$." },
    { "value": "rho := 1 / sqrt(cos(pi / q)^2 / sin(pi / p)^2 - 1)" },
    { "value": "m := sqrt(1 + rho^2)" },
    { "text": "A point outside the triangle is on the wrong side of a mirror. `mirror` reflects it in that one, and `iterate` repeats this until the point is `home`, up to 45 times. The color says whether that took an even or an odd number of reflections." },
    { "value": "mirror(w) := if(im(w) < 0, conj(w), if(arg(w) > pi / p, exp(2 * i * pi / p) * conj(w), m + rho^2 / conj(w - m)))" },
    { "value": "stretch(w) := if(im(w) < 0 || arg(w) > pi / p, 1, rho^2 / abs(w - m)^2)" },
    { "value": "edge(w) := min([im(w), abs(w) * sin(pi / p - arg(w)), abs(w - m) - rho])" },
    { "value": "F((w, n, s)) := (mirror(w), n + 1, s * stretch(w))" },
    { "value": "home((w, n, s)) := edge(w) >= 0" },
    {
      "value": "circle((0, 0), 1)",
      "display": { "circle-line-color": "#1f1c2c", "circle-line-width": 3, "circle-fill-opacity": 0 }
    },
    { "value": "pixel := (view(1, 0)[0] - view(0, 0)[0]) / @width" },
    { "text": "The number of a tile is the count `n` of reflections, plus a fraction that grows with the distance from its sides, in pixels, so that the sides can be drawn equally wide everywhere. `edge` is the distance to the nearest side of the home triangle, and `s` is how much the reflections have stretched it." },
    { "value": "paint := color(['#4f9ccd', '#bfe3f3'])" },
    { "value": "tile((w, n, s)) := n + clamp(edge(w) / (re(s) * pixel) / 25, 0, 0.4)" },
    {
      "value": "if(abs(z) < 1, tile(iterate(F, (slide(z), 0, (1 - abs(center)^2) / abs(1 - conj(center) * z)^2), 45, home)))",
      "display": {
        "scalar-field-color": "interpolateOklab(paint[mod(floor(@value), 2)], color('#1f1c2c'), clamp(1.5 - 50 * (@value - floor(@value)), 0, 1))",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    { "text": "Escher learned of these tilings from a figure of Coxeter's in 1958 and drew his *Circle Limit* woodcuts on them ([Coxeter 1979](https://doi.org/10.2307/1574078)). [Geodesics in the Poincaré disk](/examples/poincare-disk) draws the straight lines of the same plane." }
  ]
}
```
