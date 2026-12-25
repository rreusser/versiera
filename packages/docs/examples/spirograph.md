---
tags: [parametric, drawings, points, sliders, animation, 2d]
order: 155.2
section: geometry
see: [animate, drawings, points]
---

```json
{
  "view": {
    "x-range": [-1.613650438262195, 1.6150080983231707],
    "y-range": [-1.4993747618140243, 1.5006252381859757],
    "aspect": 1
  },
  "cells": [
    { "text": "# Spirograph\n\nA small wheel of radius `r` rolls without slipping around the inside of a fixed ring of radius `R`. A pen fixed in the wheel, at a distance `d` from its center, traces the curve. Drag `r` and `d` to change the pattern." },
    { "value": "R := 1" },
    { "value": "r := 0.7", "slider": { "min": 0.25, "max": 1.5, "step": 0.05 } },
    { "value": "d := 0.5", "slider": { "min": 0, "max": 1.5 } },
    { "text": "The curve is a hypotrochoid. While the wheel's center goes around the ring by the angle `s`, rolling turns the wheel the other way by `(R − r)/r · s`. In the complex plane the pen is at\n\n$$\\mathrm{pen}(s) = (R - r)\\,e^{is} + d\\,e^{-i\\frac{R-r}{r}s}.$$\n\nThe curve closes once both angles have turned a whole number of times. With `R = 3` and `r` a multiple of a quarter, that takes at most ten turns of the wheel's center." },
    { "value": "pen(s) := (R - r) * exp(i * s) + d * exp(-i * (R - r) / r * s)" },
    { "value": "phaseAnim := @time" },
    { "value": "phaseOffset := 0", "editable": true },
    { "value": "theta := phaseAnim + phaseOffset" },
    { "value": "center := (R - r) * exp(i * theta)" },
    {
      "value": "pen(theta)",
      "display": {
        "point-size": 11,
        "point-color": "themeColor(0)",
        "point-draggable": "!@playing",
        "point-drags": ["phaseOffset"]
      }
    },
    {
      "value": "center",
      "display": { "point-color": "#2a9d8f", "point-drags": ["phaseOffset"], "point-draggable": "!@playing" }
    },
    { "value": "center + d", "display": { "visible": "!@playing", "point-drags": ["d"] } },
    { "value": "segment(center, pen(theta))", "display": { "line-color": "#2a9d8f" } },
    { "value": "circle(center, d)", "display": { "circle-line-color": "withAlpha(@foreground, 0.3)" } },
    { "value": "circle(center, r)", "display": { "circle-line-color": "withAlpha(@foreground, 0.3)" } },
    { "value": "{ pen(s) : 0 <= s <= 20 * pi }", "display": { "line-color": "themeColor(0)" } },
    { "value": "circle((0, 0), R)", "display": { "circle-line-color": "withAlpha(@foreground, 0.3)" } },
    { "text": "Some settings to try:\n\n- When `r` divides `R` the pattern has `R/r` lobes, so `r = 1` draws three.\n- With `d = R − r` the pen passes through the center of the ring on every loop, and the curve is a rose.\n- With `d = r` the pen sits on the wheel's rim, and the loops pinch to cusps. `r = 0.75, d = 0.75` is the four-cusped astroid of [the sliding ladder](/examples/sliding-ladder).\n- With `d > r` the pen reaches outside the wheel and draws loops." }
  ],
  "style": { "grid-major-visible": false }
}
```
