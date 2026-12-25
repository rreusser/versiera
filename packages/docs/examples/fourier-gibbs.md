---
tags: [explicit, drawings, tex, points, sliders, 2d]
order: 109
section: waves
see: [drawings, display]
---

```json
{
  "view": { "x-range": [-3.6, 3.6], "y-range": [-1.55, 2.05] },
  "cells": [
    { "text": "# Fourier series and the Gibbs phenomenon\n\nA square wave, `+1` on `(0, π)` and `−1` on `(−π, 0)` (gray), is a sum of odd sines. Drag `N` to add terms, or drag a blue dot on the first overshoot toward the jump. The partial sum (blue) closes in on the square wave everywhere except next to the jumps. There it overshoots, and the overshoot does not shrink.\n\n$$S_N(x) = \\frac{4}{\\pi} \\sum_{k=1}^{N} \\frac{\\sin\\,(2k-1)x}{2k-1}$$" },
    { "value": "N := 6", "slider": { "min": 1, "max": 100, "step": 1 } },
    { "value": "S(t) := 4 / pi * sum(sin((2 * k - 1) * t) / (2 * k - 1), k in 1..N)" },
    { "text": "The orange curve averages the partial sums instead (Fejér's mean, each term weighted by `1 − (2k−1)/(2N+1)`). It never overshoots, at the price of a softer jump." },
    { "value": "F(t) := 4 / pi * sum((1 - (2 * k - 1) / (2 * N + 1)) * sin((2 * k - 1) * t) / (2 * k - 1), k in 1..N)" },
    { "text": "The first peaks sit at `x = ±π/2N`, where `S'_N(x) = (2/π) sin 2Nx / sin x` first vanishes. They move toward the jump as `N` grows, but their height tends to\n\n$$G = \\frac{2}{\\pi}\\operatorname{Si}(\\pi) = \\frac{2}{\\pi}\\int_0^\\pi \\frac{\\sin t}{t}\\,dt \\approx 1.1790,$$\n\nabout 9% of the jump of 2 above the top (the dashed lines). This is the Gibbs phenomenon. A Fourier series converges at every point, but not uniformly near a jump, so no number of terms makes the error small everywhere at once." },
    { "value": "G := 2 / pi * 1.8519370519824662" },
    { "value": "peaks := [-1, 1] * pi / (2 * N)" },
    {
      "value": "tex('S_N(x) = \\frac{4}{\\pi} \\sum_{k=1}^{N} \\frac{\\sin\\,(2k-1)x}{2k-1}', view(0.5, 1))",
      "display": { "text-anchor": "top", "text-offset": [0, 12], "text-size": 20 }
    },
    {
      "value": "text('N = ${N}', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-size": 16 }
    },
    {
      "value": "tex('S_N\\!\\left(\\tfrac{\\pi}{2N}\\right) = ${S(pi / (2 * N))}', (pi / (2 * N), S(pi / (2 * N))))",
      "display": { "text-anchor": "bottom-left", "text-offset": [8, -8], "text-size": 16, "text-color": "#3a86ff" }
    },
    { "value": "(peaks, S(peaks))", "display": { "point-color": "#1f77b4" } },
    { "value": "y = S(x)", "display": { "line-color": "#1f77b4", "line-width": 3 } },
    { "value": "y = F(x)", "display": { "line-color": "#e76f51", "line-opacity": 0.9 } },
    {
      "value": "tex('\\pm\\tfrac{2}{\\pi}\\operatorname{Si}(\\pi) \\approx \\pm 1.179', (pi / 2, -G))",
      "display": { "text-anchor": "top", "text-offset": [0, 4], "text-size": 16 }
    },
    { "value": "y = [1, -1] * G", "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" } },
    {
      "value": "{ (k * pi + t, cos(k * pi)) : k in -2..1..1, 0 <= t <= pi }",
      "display": { "line-color": "#8a8a8a", "line-width": 4, "line-opacity": 0.6 }
    }
  ]
}
```
