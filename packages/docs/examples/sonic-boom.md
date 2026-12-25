---
tags: [sets, drawings, polygons, points, text, sliders, 2d]
order: 101
section: waves
see: [points, drawings]
draft: true
---

```json
{
  "view": { "x-range": [-5.4, 5.4], "y-range": [-1.5, 8.3], "aspect": 1 },
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  },
  "cells": [
    {
      "text": "# The sonic boom\n\nDrag the plane across the sky. It sends out sound all the time, and each ring is a sound it made earlier, spreading at the speed of sound. The plane outruns its own sound, and the rings pile up into the two red lines. The person on the ground hears nothing until the line sweeps over them, after the plane has passed. Drag `mach` below 1, and the sound runs ahead of the plane."
    },
    { "value": "mach := 1.4", "slider": { "min": 0.3, "max": 2 } },
    { "value": "X := 1.9", "slider": { "min": -5, "max": 5.2 } },
    { "value": "H := 4" },
    {
      "folder": "Plane and person",
      "collapsed": true,
      "cells": [
        {
          "value": "plane := [(0.55, 0), (0.3, 0.09), (-0.35, 0.1), (-0.6, 0.36), (-0.72, 0.36), (-0.62, -0.02), (0.3, -0.05)]"
        },
        { "value": "ink := if(@colorScheme == 'dark', color('#e9ecef'), color('#264653'))" },
        {
          "value": "{ polygon([ (X - 0.55, H) + plane[k] : k in 0..6 ]), polygon((X - 0.45, H), (X - 0.95, H - 0.22), (X - 1.05, H - 0.22), (X - 0.85, H)) }",
          "display": {
            "polygon-fill-color": "ink",
            "polygon-fill-opacity": 1,
            "polygon-line-width": 0
          }
        },
        {
          "value": "circle((me, 0.62), 0.13)",
          "display": {
            "circle-fill-color": "ink",
            "circle-fill-opacity": 1,
            "circle-line-width": 0
          }
        },
        {
          "value": "{ segment((me, 0.5), (me, 0.24)), line((me - 0.12, 0), (me, 0.24), (me + 0.12, 0)), line((me - 0.16, 0.3), (me, 0.45), (me + 0.16, 0.3)) }",
          "display": { "line-color": "ink", "line-width": 3 }
        }
      ]
    },
    { "value": "(X, H)", "display": { "point-color": "#e76f51", "point-drags": ["X"] } },
    { "value": "me := -2" },
    {
      "text": "The person hears the sound of the moment when the line reaches them. That is when the plane is `late` past them."
    },
    { "value": "late := H * sqrt(max(0, mach^2 - 1))" },
    { "value": "past := X - me - late" },
    {
      "value": "text('BOOM', (me, 1.15))",
      "display": {
        "text-size": 30,
        "text-color": "#e63946",
        "text-halo-width": 5,
        "visible": "mach > 1 && abs(past) < 0.35"
      }
    },
    {
      "value": "text('silence', (me, 1.05))",
      "display": { "text-size": 18, "text-halo-width": 5, "visible": "mach > 1 && past <= -0.35" }
    },
    {
      "value": "text('engine noise', (me, 1.05))",
      "display": { "text-size": 18, "text-halo-width": 5, "visible": "mach <= 1 || past >= 0.35" }
    },
    {
      "value": "y < 0",
      "display": {
        "region-fill-color": "#7a9a5b",
        "region-fill-opacity": 1,
        "region-line-color": "#4f6b38",
        "region-line-width": 2
      }
    },
    {
      "text": "A ring made a time $\\tau$ ago has the radius $c\\tau$, and the plane has moved on by $Mc\\tau$, with $M$ the Mach number. The line touches all the rings, so its angle to the path is given by\n\n$$\\sin\\mu = \\frac{c\\tau}{Mc\\tau} = \\frac1M.$$"
    },
    { "value": "mu := asin(min(1, 1 / mach))" },
    {
      "value": "{ segment((X, H), (X, H) - 20 * (cos(mu), g * sin(mu))) : g in [-1, 1] }",
      "display": { "line-color": "#e63946", "line-width": 3, "visible": "mach > 1" }
    },
    { "value": "age(k) := mod((X + 100) / mach, 0.4) + 0.4 * k" },
    {
      "value": "{ circle((X - mach * age(k), H), age(k)) : k in 0..45 }",
      "display": {
        "circle-line-color": "#3a86c8",
        "circle-line-width": 1.5,
        "circle-line-opacity": "exp(-k / 14)",
        "circle-fill-opacity": 0
      }
    },
    {
      "text": "In the air the lines are a cone with the plane at its tip. The boom is not made once, when the plane passes the speed of sound. The cone follows the plane for as long as it flies faster, and everyone it sweeps over hears one boom. At `mach` near 1 the rings all touch at the nose, and the front is flat."
    }
  ]
}
```
