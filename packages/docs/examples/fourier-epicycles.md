---
tags: [complex, drawings, sets, points, sliders, editable, animation, 2d]
order: 155.27
section: covers
see: [drawings, points]
---

```json
{
  "view": { "x-range": [-3.6, 3.6], "y-range": [-2.9, 4.1], "aspect": 1 },
  "style": {
    "background": "#4a8fcf",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "frame-visible": true,
    "frame-color": "#1f1c2c",
    "frame-width": 3,
    "axis-color": "#1f1c2c",
    "axis-width": 3,
    "tick-color": "#1f1c2c",
    "label-color": "#1f1c2c",
    "label-visible": true
  },
  "cells": [
    { "text": "# Epicycles\n\nEach circle in this chain rides on the rim of the one before and turns a whole number of times per lap. The pen at the end draws a closed curve. Drag a point on the left to reshape the loop, and every circle changes with it. Drag `N` to add circles. With a few the loop is only roughly right, and with more it passes through all six points.\n\nEvery closed curve is such a chain, because it has a Fourier series,\n\n$$z(t) = \\sum_n c_n\\, e^{i n t}.$$\n\nThe term $c_n e^{int}$ is a circle of radius $|c_n|$ that turns $n$ times while the pen goes around once." },
    { "value": "N := 8", "slider": { "min": 1, "max": 60, "step": 1 } },
    {
      "value": "tex('\\\\textsf{Epicycles}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 14],
        "text-size": 23,
        "text-color": "#1f1c2c",
        "text-halo-width": 4,
        "text-halo-color": "#4a8fcf"
      }
    },
    {
      "value": "tex('z(t) = \\sum_n c_n\\, e^{int}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [16, 52],
        "text-size": 27,
        "text-color": "#1f1c2c",
        "text-halo-width": 4,
        "text-halo-color": "#4a8fcf"
      }
    },
    { "text": "You can drag the three points on the left. The other three are their mirror images. `V` lists all six in the order the loop visits them, and `knot(k)` counts around them again after the last." },
    { "value": "corners", "display": { "point-color": "#1f1c2c" } },
    { "value": "mirror(p) := -conj(p)" },
    { "value": "V := [corners[0], mirror(corners[0]), corners[1], mirror(corners[2]), corners[2], mirror(corners[1])]" },
    { "text": "The loop is a Catmull–Rom spline. Between two points it is a cubic that passes through both, and at each it heads the way the points on either side of it point. `S` samples the loop at 120 equal steps of time, and `fft(S)` gives the coefficients. $c_n$ is member $n$ of the transform divided by 120, counting a negative $n$ from the end." },
    { "value": "knot(k) := V[mod(k, 6)]" },
    { "value": "spline(k, u) := (2 * knot(k) + (knot(k + 1) - knot(k - 1)) * u + (2 * knot(k - 1) - 5 * knot(k) + 4 * knot(k + 1) - knot(k + 2)) * u^2 + (3 * knot(k) - knot(k - 1) - 3 * knot(k + 1) + knot(k + 2)) * u^3) / 2" },
    { "value": "S := [ spline(floor(s), s - floor(s)) : s in 0..119/20..1/20 ]" },
    { "value": "F := fft(S)" },
    { "value": "c0 := F[0] / 120" },
    { "text": "The circles are taken in the order $n = 1, -1, 2, -2, \\dots$, after the fixed center $c_0$. The radii fall off with $n$, so this is roughly the order of size. The tip of arm $j$ is the sum of the first $j$ terms at the present time, and the heavy curve is the sum of all `N` over a whole lap." },
    { "value": "freq(j) := if(mod(j, 2) == 1, (j + 1) / 2, -j / 2)" },
    { "value": "tau := 0.5 * @time" },
    { "value": "C := [ F[mod(freq(j), 120)] / 120 : j in 1..60 ]" },
    { "value": "tip(j) := c0 + sum(C[q - 1] * exp(i * freq(q) * tau), q in 1..N, q <= j)" },
    { "value": "Z(t) := c0 + sum(C[q - 1] * exp(i * freq(q) * t), q in 1..N)" },
    { "text": "The shading counts how many shapes cover each point, the curve and the circles together. It is the deeper purple where the count is odd, the paler one where it is even, and blank where nothing covers the point." },
    { "value": "arm(j) := C[j - 1] * exp(i * freq(j) * tau)" },
    { "value": "spin(j, m) := if(m <= 48, tip(j - 1) + arm(j) * exp(2 * pi * i * m / 48), tip(j - 1))" },
    { "value": "ring := join([ Z(tau + 2 * pi * k / 160) : k in 0..160 ], [ spin(N - a, m) : a in 0..N - 1, m in 0..49 ], [ tip(j) : j in 1..N ])" },
    {
      "value": "tip(N)",
      "display": {
        "point-size": 12,
        "point-color": "#f6ecd6",
        "point-draggable": false,
        "point-halo-width": 2,
        "point-halo-color": "#1f1c2c"
      }
    },
    { "value": "{ segment(tip(j - 1), tip(j)) : j in 1..N }", "display": { "line-color": "#1f1c2c", "line-width": 2 } },
    {
      "value": "{ circle(tip(j - 1), abs(C[j - 1])) : j in 1..N }",
      "display": { "circle-line-color": "#1f1c2c", "circle-line-width": 1.2, "circle-opacity": 1 }
    },
    { "value": "{ Z(t) : 0 <= t <= 2 * pi }", "display": { "line-width": 3, "line-color": "#1f1c2c" } },
    { "text": "The loop has no corners, but its curvature jumps at each point, where one cubic meets the next. The coefficients therefore fall like $1/n^3$, and a dozen circles already pass close to the points. A polygon's fall only like $1/n^2$, and a curve with a jump overshoots, which is [the Gibbs phenomenon](/examples/fourier-gibbs). Two circles with a fixed ratio of speeds draw [the spirograph](/examples/spirograph)." },
    { "value": "corners := [-2.2 - 1.9i, -2 + 0.45i, -2.2 + 1.9i]", "editable": true },
    {
      "value": "polygon(ring)",
      "display": { "polygon-fill-color": "#a68ad8", "polygon-line-width": 0 }
    },
    {
      "value": "polygon([ Z(2 * pi * k / 240) : k in 0..239 ])",
      "display": { "polygon-fill-color": "#d3c2ee", "polygon-line-width": 0 }
    },
    {
      "value": "{ circle(tip(j - 1), abs(C[j - 1])) : j in 1..N }",
      "display": { "circle-fill-color": "#d3c2ee", "circle-fill-opacity": 1, "circle-line-width": 0 }
    }
  ]
}
```
