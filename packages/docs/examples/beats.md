---
tags: [explicit, tex, sliders, 2d]
order: 25
section: waves
see: [display, drawings]
---

```json
{
  "view": { "x-range": [-20, 20], "y-range": [-2.6, 3.4] },
  "cells": [
    { "text": "# Beats\n\nThe blue curve is the sum of two waves of nearly the same frequency, `sin(3x) + sin((3 + Δk)x)`. Where they are in step they add to twice the height of either. A little further on, one has slipped half a cycle behind the other and they cancel. The sum swells and fades in *beats*, inside the dashed envelope `±2cos(Δk x / 2)`. Drag `Δk`, or the blue dot where the envelope first pinches to zero." },
    { "value": "dk := 0.3", "slider": { "min": 0, "max": 1 } },
    {
      "value": "tex('\\sin 3x + \\sin\\,(3 + ${dk})x', view(0.5, 1))",
      "display": { "text-anchor": "top", "text-offset": [0, 12], "text-size": 20 }
    },
    { "value": "(pi / dk, 0)", "display": { "point-color": "#1f77b4" } },
    { "text": "The beats follow from the sum-to-product identity:\n\n$$\\sin a + \\sin b = 2\\cos\\frac{a - b}{2}\\,\\sin\\frac{a + b}{2}.$$\n\nThe sum is a fast wave at the mean wavenumber `3 + Δk/2`, multiplied by a slow one at half the difference. Its loudness `|2cos(Δk x / 2)|` peaks twice per period of the cosine, so the beats come every `2π/Δk`, and the first pinch is at `x = π/Δk`. The closer the two waves, the further apart the beats." },
    { "value": "y = sin(3 * x) + sin((3 + dk) * x)", "display": { "line-color": "#1f77b4" } },
    { "value": "y = [1, -1] * 2 * cos(dk * x / 2)", "display": { "line-color": "#e76f51", "line-dash": "dashed" } },
    { "text": "Drag `Δk` toward 0 and the beats stretch until, in unison, the envelope is flat at ±2. Musicians tune by this: two strings a fraction of a hertz apart throb slowly, and the throbbing stops when they agree. Drag it up and the beats crowd together until the envelope wavers as fast as the wave inside it." }
  ]
}
```
