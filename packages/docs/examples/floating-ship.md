---
tags: [complex, drawings, polygons, points, sliders, 2d]
order: 155.13
section: physics
see: [drawings, points]
draft: true
---

```json
{
  "view": { "x-range": [-3, 3], "y-range": [-2.3, 2.7], "aspect": 1 },
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  },
  "cells": [
    {
      "text": "# Will the ship tip over?\n\nPull the top of the mast to one side. The ship's weight pulls down at its center of gravity (dark dot), and the water pushes up at the center of the part that is under water (blue dot). When the ship leans, the blue dot moves to the low side, and the two arrows turn the ship back. Now raise the cargo with `load` and lean it again."
    },
    { "value": "tilt := 0.35", "slider": { "min": -0.75, "max": 0.75 } },
    { "value": "load := 0.35", "slider": { "min": 0.1, "max": 1.1 } },
    { "value": "at(3.1i)", "display": { "point-color": "#e76f51", "point-drags": ["tilt"] } },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "tex(if(abs(arm) < 0.004, '\\\\text{balanced}', if(arm * tilt < 0, '\\\\text{turns back upright}', '\\\\text{tips over!}')), view(0.5, 0.95))",
          "display": {
            "text-size": 24,
            "text-halo-width": 5,
            "text-color": "if(arm * tilt > 0.004 * abs(tilt), color('#e63946'), color('#2a9d8f'))"
          }
        }
      ]
    },
    {
      "value": "segment(G, G - 0.9i)",
      "display": { "line-color": "ink", "line-width": 5, "line-head": "end" }
    },
    {
      "value": "segment(F, F + 0.9i)",
      "display": { "line-color": "#1d6fb8", "line-width": 5, "line-head": "end" }
    },
    {
      "value": "G",
      "display": { "point-color": "ink", "point-size": 13, "point-draggable": false }
    },
    {
      "value": "F",
      "display": { "point-color": "#1d6fb8", "point-size": 13, "point-draggable": false }
    },
    {
      "value": "M",
      "display": { "point-color": "#f4b942", "point-size": 11, "point-draggable": false }
    },
    { "value": "tex('M', M + 0.22)", "display": { "text-size": 18, "text-halo-width": 4 } },
    {
      "value": "segment(F, M)",
      "display": { "line-color": "#f4b942", "line-width": 2, "line-dash": "dashed" }
    },
    {
      "text": "Follow the water's push up to the middle line of the ship, and it crosses at the yellow point `M`, the *metacenter*. All that matters is which is higher. With `M` above the weight, the ship rights itself. With the weight above `M`, a small lean grows. This is why ships carry heavy things low, and why nobody should stand up in a canoe."
    },
    { "value": "arm := re(G - F)" },
    { "value": "ink := if(@colorScheme == 'dark', color('#e9ecef'), color('#264653'))" },
    {
      "text": "The hull is a parabola $y = x^2$, a shape Archimedes solved in *On Floating Bodies*. The ship always pushes aside the same area of water, and for a parabola that has a neat meaning: the waterline always covers the same width, `2 * half`, across the deck. Its middle moves sideways to $\\tfrac12\\tan(\\text{tilt})$."
    },
    {
      "folder": "Ship",
      "collapsed": true,
      "cells": [
        { "value": "half := 0.72" },
        { "value": "mid := tan(tilt) / 2" },
        { "value": "level := mid + i * (mid^2 + half^2)" },
        { "value": "lean(z) := (z - level) * exp(-i * tilt)" },
        { "value": "at(z) := lean(z) - re(lean(i * load))" },
        { "value": "G := at(i * load)" },
        { "value": "F := at(mid + i * (mid^2 + 0.6 * half^2))" },
        { "value": "M := at(i * (mid^2 + 0.6 * half^2 + 0.5))" },
        {
          "value": "{ polygon([ at(x0 + p) : p in [-0.28 + (load - 0.18) * i, 0.28 + (load - 0.18) * i, 0.28 + (load + 0.18) * i, -0.28 + (load + 0.18) * i] ]) : x0 in [0] }",
          "display": {
            "polygon-fill-color": "#e9c46a",
            "polygon-fill-opacity": 1,
            "polygon-line-color": "#264653",
            "polygon-line-width": 2
          }
        },
        {
          "value": "segment(at(0.05i), at(3.1i))",
          "display": { "line-color": "#7f4f24", "line-width": 6 }
        },
        {
          "value": "polygon(at(0.08 + 2.9i), at(0.08 + 1.75i), at(1 + 1.75i))",
          "display": {
            "polygon-fill-color": "#f1faee",
            "polygon-fill-opacity": 1,
            "polygon-line-color": "#264653",
            "polygon-line-width": 2
          }
        },
        {
          "value": "polygon([ at(1.24 * k / 20 + i * (1.24 * k / 20)^2) : k in -20..20 ])",
          "display": {
            "polygon-fill-color": "#c8553d",
            "polygon-fill-opacity": 0.9,
            "polygon-line-color": "#264653",
            "polygon-line-width": 3
          }
        }
      ]
    },
    {
      "text": "When the weight is a little above `M`, the ship does not turn right over. `M` climbs as it leans, by $\\tfrac14\\tan^2(\\text{tilt})$, until it reaches the weight. The ship comes to rest there, leaning to one side. Sailors call this the *angle of loll*."
    },
    {
      "value": "y < 0",
      "display": {
        "region-fill-color": "#4aa8e0",
        "region-fill-opacity": 0.5,
        "region-line-opacity": 0
      }
    }
  ]
}
```
