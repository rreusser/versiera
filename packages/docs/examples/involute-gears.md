---
tags: [complex, drawings, points, polygons, animation, sliders, 2d]
order: 156.18
section: geometry
see: [animate, drawings]
---

```json
{
  "view": { "x-range": [-6, 19.8], "y-range": [-8, 8], "aspect": 1 },
  "cells": [
    { "text": "# Why gear teeth have that shape\n\nThe blue gear drives the orange one. The teeth touch at the red points, which travel along one straight line however the gears are turned. Because of this the orange gear turns perfectly evenly, with no shake as one tooth hands over to the next. Drag the numbers of teeth, or the pressure angle `tilt`, which leans the line." },
    { "value": "Na := 18", "slider": { "min": 8, "max": 40, "step": 1 } },
    { "value": "Nb := 24", "slider": { "min": 8, "max": 40, "step": 1 } },
    { "value": "tilt := 20", "slider": { "min": 14, "max": 28 } },
    { "text": "The gears turn like two plain wheels that roll on each other at the pitch point, with radii `Ra` and `Rb` in the ratio of the teeth. The dashed circles are the *base circles*, smaller by $\\cos\\alpha$ with $\\alpha$ the pressure angle." },
    { "value": "alpha := tilt * pi / 180" },
    { "value": "Ra := 12 * Na / (Na + Nb)" },
    { "value": "Rb := 12 - Ra" },
    { "value": "m := 2 * Ra / Na" },
    { "text": "The side of a tooth is an *involute*: the path of the end of a string as it unwinds from the base circle. At the radius $r$ it has turned by $\\operatorname{inv}\\phi = \\tan\\phi - \\phi$, where $\\cos\\phi = r_b/r$. `half` is half the angle a tooth covers at the radius `r`." },
    { "value": "inv(p) := tan(p) - p" },
    { "value": "half(r, R, N) := pi / (2 * N) + inv(alpha) - inv(acos(min(1, R * cos(alpha) / r)))" },
    { "text": "Each tooth is 14 points, up one side and down the other. `gear` draws them all, turned by the angle `a`." },
    { "value": "rad(s, R) := R - 1.2 * m + 2.2 * m * min(s, 13 - s) / 6" },
    { "value": "edge(j, R, N, a) := rad(j % 14, R) * exp(i * (a + 2 * pi * floor(j / 14) / N + sign(j % 14 - 6.5) * half(rad(j % 14, R), R, N)))" },
    { "value": "gear(R, N, a) := [ edge(j, R, N, a) : j in 0..14 * N - 1 ]" },
    { "value": "phaseOffset := 0", "editable": true },
    { "value": "a := 0.35 * @time + phaseOffset" },
    { "value": "b := pi + pi / Nb - a * Na / Nb" },
    { "text": "As the blue gear turns, its base circle pays out string along the red line at a steady rate, and the orange one takes it in. The teeth touch where the string crosses them. The points of contact are one base pitch apart, $2\\pi r_b/N$, and exist only where both teeth reach." },
    { "value": "contact(k) := Ra + (Ra * cos(alpha) * (a + pi / (2 * Na)) % pitch + k * pitch) * exp(i * (pi / 2 - alpha))" },
    { "value": "pitch := 2 * pi * Ra * cos(alpha) / Na" },
    {
      "value": "{ if(abs(contact(k)) < Ra + m && abs(contact(k) - 12) < Rb + m, contact(k)) : k in -3..3 }",
      "display": { "point-size": 11, "point-color": "#e63946" }
    },
    {
      "value": "segment(Ra * cos(alpha) * exp(-i * alpha), 12 - Rb * cos(alpha) * exp(-i * alpha))",
      "display": { "line-color": "#e63946", "line-width": 2.5 }
    },
    { "value": "{ 0, 12 }", "display": { "point-size": 14, "point-color": "#264653", "point-draggable": false } },
    {
      "value": "{ circle((0, 0), Ra * cos(alpha)), circle((12, 0), Rb * cos(alpha)) }",
      "display": {
        "circle-line-color": "#ffffff",
        "circle-line-width": 1.5,
        "circle-line-dash": "dashed",
        "circle-fill-opacity": 0
      }
    },
    {
      "value": "{ 0.6 * Ra * exp(i * a), 12 + 0.6 * Rb * exp(i * b) }",
      "display": { "visible": "!@playing", "point-drags": ["phaseOffset"] }
    },
    {
      "value": "{ segment(0, 0.6 * Ra * exp(i * a)), segment(12, 12 + 0.6 * Rb * exp(i * b)) }",
      "display": { "line-color": "#264653", "line-width": 4 }
    },
    {
      "value": "polygon(gear(Ra, Na, a))",
      "display": {
        "polygon-fill-color": "#3a86c8",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#1d4e7a",
        "polygon-line-width": 1.5
      }
    },
    {
      "value": "polygon(12 + gear(Rb, Nb, b))",
      "display": {
        "polygon-fill-color": "#f0a04b",
        "polygon-fill-opacity": 1,
        "polygon-line-color": "#a4581a",
        "polygon-line-width": 1.5
      }
    },
    { "text": "The red line touches both base circles and crosses the line of centers at the pitch point, which never moves. That is the condition for a constant ratio of speeds. Drag one gear down to 8 teeth, and the tips of its partner dig into the roots of its teeth. Real gears that small are cut away there. Euler proposed the involute for gears in the 18th century, and most gears use it now." }
  ],
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  }
}
```
