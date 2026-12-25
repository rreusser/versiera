---
tags: [complex, drawings, sets, points, sliders, animation, 2d]
order: 155.1
section: covers
see: [animate, drawings]
---

```json
{
  "view": { "x-range": [-1.2, 1.2], "y-range": [-1.06, 1.06], "aspect": 1 },
  "style": {
    "background": "#8b4b2b",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "frame-visible": true,
    "frame-color": "#fbeedc",
    "frame-width": 3,
    "axis-color": "#fbeedc",
    "axis-width": 3,
    "tick-color": "#fbeedc",
    "label-color": "#fbeedc"
  },
  "cells": [
    { "text": "# The Steiner chain\n\nEach circle in this ring touches the circle outside it, the circle inside it, and its two neighbors. Steiner's porism says that if such a ring closes up for one starting circle, it closes for every one, so the ring can roll around the gap forever without opening. Drag the handle to move the inner circle, and drag `n` to change the number of circles in the ring.\n\nBetween two circles with a common center such a ring is easy to build. A Möbius map then carries that picture to two nested circles without a common center, and every tangency survives." },
    { "value": "n := 7", "slider": { "min": 3, "max": 14, "step": 1 } },
    {
      "value": "tex('\\textsf{The Steiner Chain}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 14],
        "text-size": 23,
        "text-color": "#fbeedc",
        "text-halo-width": 4,
        "text-halo-color": "#8b4b2b"
      }
    },
    {
      "value": "tex('T(z) = \\frac{z + w}{1 + \\bar w z}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 52],
        "text-size": 27,
        "text-color": "#fbeedc",
        "text-halo-width": 4,
        "text-halo-color": "#8b4b2b"
      }
    },
    { "text": "Between the unit circle and a concentric circle of radius $\\rho$, a ring of $n$ equal circles fits when\n\n$$\\rho = \\frac{1 - \\sin(\\pi/n)}{1 + \\sin(\\pi/n)}.$$\n\nThe circles have radius $(1 - \\rho)/2$ and centers at the distance $(1 + \\rho)/2$ from the origin, at the angles $\\phi + 2\\pi k/n$. Any $\\phi$ works, so the ring turns freely. `turn` sets where it starts." },
    { "value": "s := sin(pi / n)" },
    { "value": "rho := (1 - s) / (1 + s)" },
    { "value": "angle(k) := turn + 0.2 * @time + 2 * pi * k / n" },
    { "text": "The map\n\n$$T(z) = \\frac{z + w}{1 + \\bar w z}, \\qquad |w| < 1,$$\n\ncarries the unit circle onto itself and its center to $w$, the handle. It sends circles to circles and keeps them tangent, so it sends the concentric ring to a ring between the unit circle and the image of the inner circle.\n\nThe center of an image circle is not the image of the center. A circle of center $c_0$ and radius $s$ goes to the circle of center and radius\n\n$$\\frac{(c_0 + w)\\,\\overline{(1 + \\bar w c_0)} - w s^2}{D}, \\qquad \\frac{s\\,(1 - |w|^2)}{|D|}, \\qquad D = |1 + \\bar w c_0|^2 - |w|^2 s^2,$$\n\nwhich are `center` and `radius` below." },
    { "value": "w := w_r * exp(i * w_t)" },
    { "value": "D(c0, s0) := abs(conj(w) * c0 + 1)^2 - abs(w)^2 * s0^2" },
    { "value": "center(c0, s0) := ((c0 + w) * conj(conj(w) * c0 + 1) - w * s0^2) / D(c0, s0)" },
    { "value": "radius(c0, s0) := s0 * (1 - abs(w)^2) / abs(D(c0, s0))" },
    { "value": "image(c0, s0) := circle(center(c0, s0), radius(c0, s0))" },
    { "value": "w", "display": { "point-drags": ["w_r", "w_t"], "point-color": "#1a1210" } },
    { "text": "The five colors take turns around the ring. When the last circle would match the first, it takes another." },
    { "value": "hue(k) := if(k == n - 1 && mod(k, 5) == 0, 2, mod(k, 5))" },
    { "value": "paint := color(['#4f9e3f', '#f6d33c', '#3aa6e0', '#6b4fa3', '#d8402c'])" },
    {
      "value": "{ image((1 + rho) / 2 * exp(i * angle(k)), (1 - rho) / 2) : k in 0..n - 1 }",
      "display": {
        "circle-line-color": "#1a1210",
        "circle-line-width": 3,
        "circle-fill-color": "paint[hue(k)]",
        "circle-fill-opacity": 1
      }
    },
    {
      "value": "image(0, rho)",
      "display": {
        "circle-line-color": "#1a1210",
        "circle-line-width": 3,
        "circle-fill-color": "#ee7a2f",
        "circle-fill-opacity": 1
      }
    },
    {
      "value": "circle((0, 0), 1)",
      "display": {
        "circle-line-color": "#1a1210",
        "circle-line-width": 3,
        "circle-fill-color": "#e46aa8",
        "circle-fill-opacity": 1
      }
    },
    { "text": "Any two nested circles that do not touch are the image of two concentric ones under some Möbius map. So whether the ring closes depends on the two circles alone, and the starting circle is free. [Poncelet's porism](/examples/poncelet-porism) is a similar theorem, with chords in place of circles." },
    { "value": "turn := 0", "slider": { "min": 0, "max": 6.2832 } },
    { "value": "w_r := 0.342", "slider": { "min": 0, "max": 0.85 } },
    { "value": "w_t := 0.359", "editable": true }
  ]
}
```
