---
tags: [2d, scalar-field, heatmap, special-functions, drawings, points, sliders]
order: 116
section: waves
see: [drawings, points]
---

```json
{
  "view": { "x-range": [-1.39, 1.39], "y-range": [-1.25, 1.25], "aspect": 1 },
  "style": {
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "frame-visible": false,
    "tick-visible": false,
    "label-visible": false
  },
  "cells": [
    { "text": "# The whispering gallery\n\nA whisper against the wall of the gallery around the dome of St Paul's is heard clearly on the far side, but not in the middle. The color shows one standing sound wave in a round room, which hugs the wall and leaves the middle still. The solid line is a ray of sound that bounces around the wall in chords. They all just touch the dashed circle, the caustic. Drag the handle to start the ray elsewhere, and change `n` and `q` for another wave." },
    { "value": "n := 9", "slider": { "min": 0, "max": 30, "step": 1 } },
    { "value": "q := 1", "slider": { "min": 1, "max": 4, "step": 1 } },
    { "text": "A mode of the disc has the form $u = J_n(kr)\\cos n\\theta$, as on [a drum](/examples/bessel-drum). It is zero at the wall, so $J_n(k) = 0$, and $k$ is the $q$-th zero of $J_n$, $j_{n,q}$. The mode has $q - 1$ nodal circles inside the wall. At $q = 1$ all of it lies in one ring next to the wall." },
    { "value": "k := besseljzero(n, q)" },
    { "value": "rho := n / k" },
    { "value": "b := acos(rho)" },
    { "text": "For the radial factor $R(r) = J_n(kr)$ the wave equation is\n\n$$R'' + \\frac{R'}{r} + \\Big(k^2 - \\frac{n^2}{r^2}\\Big)R = 0.$$\n\nThe wave oscillates in $r$ only where $k^2 > n^2/r^2$, outside the circle $r = n/k$. Inside that circle the bracket is negative, and the wave decays towards the center. This is why the middle is quiet." },
    { "text": "The rays give the same circle. A ray that misses the center by $\\rho = n/k$ reflects off the wall at the same angle and misses the center by $\\rho$ again. So every chord is tangent to the circle of radius $\\rho$, and each one turns the ray by $2\\arccos\\rho$ about the center. The chords crowd together along that circle, which is why it is called a caustic.\n\nFor $q = 1$ and large $n$, $j_{n,1} \\approx n + 1.856\\,n^{1/3}$, so $\\rho \\to 1$. The chords shorten, and the ray creeps around close to the wall. Rayleigh explained the gallery this way in 1878." },
    { "value": "wall(t) := (cos(t), sin(t))" },
    { "value": "wall(alpha)" },
    {
      "value": "{ segment(wall(alpha + 2 * j * b), wall(alpha + 2 * (j + 1) * b)) : j in 0..6 }",
      "display": { "line-color": "@foreground", "line-width": 2, "line-opacity": "1 - j / 8" }
    },
    {
      "value": "circle((0, 0), rho)",
      "display": {
        "circle-line-color": "@foreground",
        "circle-line-width": 2,
        "circle-opacity": 0.8,
        "circle-line-dash": [7, 5]
      }
    },
    { "value": "circle((0, 0), 1)", "display": { "circle-line-color": "#8a8a8a", "circle-line-width": 2 } },
    { "text": "Rays are a poor description near the caustic. There the wave turns from oscillating to decaying, as at the turning point of [the quantum oscillator](/examples/oscillator-wkb), and $J_n$ is close to an Airy function, $J_n(n + \\tau n^{1/3}) \\approx (2/n)^{1/3}\\operatorname{Ai}(-2^{1/3}\\tau)$. The first zero of $\\operatorname{Ai}$, at $-2.338$, gives the $1.856\\,n^{1/3}$ above." },
    {
      "value": "tex('n = ${n}, \\quad q = ${q}, \\quad k = j_{n,q} = ${k}', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-digits": 4, "text-size": 20 }
    },
    {
      "value": "besselj(n, k * abs((x, y))) * cos(n * atan2(y, x))",
      "display": {
        "scalar-field-color": "colormap(centered(@value), @diverging)",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false,
        "omit": "x^2 + y^2 > 1"
      }
    },
    { "value": "alpha := 0.4", "slider": { "min": -3.1416, "max": 3.1416 } }
  ]
}
```
