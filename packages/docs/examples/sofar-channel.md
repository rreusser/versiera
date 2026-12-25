---
tags: [flow, drawings, sets, points, polygon, tex, sliders, 2d]
order: 135
section: waves
see: [trajectories, points, color]
---

```json
{
  "view": { "x-range": [-10, 258], "y-range": [-5.6, 0.9] },
  "style": {
    "grid-major-visible": false,
    "axis-visible": false,
    "axis-label-x": "distance from the source (km)",
    "axis-label-y": "height above the surface (km)"
  },
  "cells": [
    { "text": "# The deep sound channel\n\nThis is a slice of the ocean, 200 km across and 5 km deep, with the depth stretched many times over. Sound from the red handle spreads as rays, which bend toward water where sound is slower. The gold ones are trapped. They weave around the depth of slowest sound, never touch the surface or the seabed, and so can cross whole oceans. Drag the source up and down, and drag `N` for more rays." },
    { "value": "depth := 1.3", "slider": { "min": 0.02, "max": 4.9 } },
    { "value": "N := 80", "slider": { "min": 2, "max": 1000, "step": 1 } },
    { "value": "(0, -depth)", "display": { "point-color": "#e63946", "point-drags": ["depth"] } },
    {
      "value": "tex('\\text{trapped: rays within } ${acos(min(1, c(depth) / c(0))) * 180 / pi}^\\circ \\text{ of level}', view(0.5, 1))",
      "display": {
        "text-anchor": "top",
        "text-offset": [0, 12],
        "text-size": 20,
        "text-digits": 3,
        "text-color": "oklch(0.87 0.14 90)",
        "text-halo-width": 0
      }
    },
    { "text": "The white curve at the right is the speed of sound against depth $z$. It falls as the water cools, then rises again as the pressure grows. The dashed line marks the minimum, 1.3 km down, which is the axis of the channel. This is [Munk's standard profile](https://doi.org/10.1121/1.1914492), typical of mid-latitudes, with $z$ in km and $\\eta = (z - 1.3)/0.65$:\n\n$$c(z) = 1500\\,\\big(1 + 0.00737\\,(\\eta - 1 + e^{-\\eta})\\big)\\ \\text{m/s}$$" },
    { "value": "S(v) := 208 + 0.82 * (v - 1500)" },
    { "value": "eta(z) := (z - 1.3) / 0.65" },
    { "value": "c(z) := 1500 * (1 + 0.00737 * (eta(z) - 1 + exp(-eta(z))))" },
    {
      "value": "(S(c(depth)), -depth)",
      "display": { "point-size": 8, "point-color": "#ffffff", "point-draggable": false }
    },
    { "value": "{ (S(c(z)), -z) : 0 <= z <= 5 }", "display": { "line-color": "#ffffff", "line-width": 2.5 } },
    {
      "value": "tex('\\text{sound speed, m/s}', (S(1526), 0.62))",
      "display": { "text-size": 13, "text-color": "#ffffff", "text-halo-width": 0 }
    },
    {
      "value": "{ tex('${v}', (S(v), 0.25)) : v in [1500, 1550] }",
      "display": { "text-size": 13, "text-color": "#d8e6f0", "text-halo-width": 0, "text-digits": 4 }
    },
    {
      "value": "{ segment((S(v), 0), (S(v), -5)) : v in [1500, 1550] }",
      "display": { "line-color": "#ffffff", "line-width": 1, "line-opacity": 0.25 }
    },
    {
      "value": "tex('\\text{channel axis: sound is slowest}', (198, -1.3))",
      "display": {
        "text-size": 16,
        "text-color": "#ffffff",
        "text-halo-width": 5,
        "text-halo-color": "#0b3556",
        "text-anchor": "bottom-right",
        "text-offset": [0, -3]
      }
    },
    {
      "value": "segment((-300, -1.3), (200, -1.3))",
      "display": { "line-color": "#ffffff", "line-width": 1.25, "line-dash": "dashed", "line-opacity": 0.7 }
    },
    { "text": "Along a ray, $\\cos\\theta / c$ stays the same (Snell's law), where $\\theta$ is its angle from level. So a ray launched at angle `a` turns back where the speed has risen to `turn(a)`. If that is less than the speed at the surface, the ray never gets there and is trapped. The others reach the surface (blue) or the seabed (red) and are cut off there. In the sea they bounce, and lose energy at each bounce." },
    { "value": "turn(a) := c(depth) / cos(a * pi / 180)" },
    { "value": "trapped(a) := turn(a) < c(0)" },
    { "value": "toBed(a) := a > 0 && turn(a) > c(5)" },
    { "text": "`ray` gives the slope and the bending of a ray over the distance $r$, $dz/dr = \\tan\\theta$ and $d\\theta/dr = -c'(z)/c(z)$. Outside the water both are 0, so a ray that leaves it stops there." },
    { "value": "wet(z) := if(z > 0 && z < 5, 1, 0)" },
    { "value": "bend(z) := -1500 * 0.00737 * (1 - exp(-eta(z))) / (0.65 * c(z))" },
    { "value": "ray(z, th) := (wet(z) * tan(th), wet(z) * bend(z))" },
    {
      "value": "tex('\\text{reaches the surface}', (198, -0.05))",
      "display": {
        "text-size": 16,
        "text-color": "oklch(0.8 0.14 235)",
        "text-halo-width": 5,
        "text-halo-color": "#0b3556",
        "text-anchor": "top-right"
      }
    },
    {
      "value": "tex('\\text{hits the seabed}', (198, -4.95))",
      "display": {
        "text-size": 16,
        "text-color": "oklch(0.8 0.14 30)",
        "text-halo-width": 5,
        "text-halo-color": "#0b3556",
        "text-anchor": "bottom-right"
      }
    },
    {
      "value": "{ (r, if(wet(z) > 0, -z)) : a in -20.25..20.25..40.5 / (N - 1), 0 <= r <= 200, (z, th) := flow(ray, (depth, a * pi / 180), r) }",
      "display": {
        "line-color": "oklch(if(trapped(a), 0.87, 0.8), 0.14, if(trapped(a), 90, if(toBed(a), 30, 235)))",
        "line-width": 1.5,
        "line-opacity": "min(1, 40 / N)"
      }
    },
    { "value": "band(top, bottom) := polygon((-300, top), (500, top), (500, bottom), (-300, bottom))" },
    {
      "value": "band(9, 0)",
      "display": { "polygon-fill-color": "#16232f", "polygon-line-width": 0 }
    },
    {
      "value": "band(-5, -14)",
      "display": { "polygon-fill-color": "#5b4636", "polygon-line-width": 0 }
    },
    {
      "value": "band(0, -5)",
      "display": { "polygon-fill-color": "#0b3556", "polygon-line-width": 0 }
    },
    { "text": "Put the source on the axis, and every ray within 14.4° of level is trapped. Put it just under the surface, and a thin bundle returns every 60 km or so. Ewing and Worzel [found the channel](https://dosits.org/science/movement/sofar-channel/history-of-the-sofar-channel/) in 1944, hearing four-pound charges from 900 miles." }
  ]
}
```
