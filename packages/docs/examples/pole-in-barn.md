---
tags: [drawings, tex, points, sets, sliders, 2d]
order: 154.65
section: physics
see: [view, drawings, points]
---

```json
{
  "view": { "axes": ["x", "t"], "x-range": [-5.6, 5.6], "y-range": [-3.6, 3.6], "aspect": 1 },
  "style": { "grid-major-visible": false, "axis-visible": true },
  "cells": [
    { "text": "# The pole in the barn\n\nA pole of length 3 runs through a barn of length 2, at a speed `v` where it contracts enough to fit. On this spacetime diagram the blue strip is the barn and the orange strip is the pole. The red dots are the two moments when a door shuts. In the barn's frame they are simultaneous, with the whole pole inside. Drag the ringed point on the lower gauge to change to the pole's frame, where the doors shut at different times. The upper gauge changes `v`." },
    { "text": "In the pole's frame the barn is even shorter, and the pole never fits. Still, nothing collides. The back door shuts and opens again before the front of the pole reaches it, and the front door shuts only after the end of the pole has gone in.\n\nThe speed is set by its rapidity `w`, with $v = \\tanh w$ and $\\gamma = \\cosh w$, as in [the Lorentz transformation](/examples/lorentz-transformation). Light covers one unit of `x` in one unit of `t`. `E(a, p, q)` is the event at position `p` and time `q` in a frame of rapidity `a`." },
    { "value": "v := tanh(w)" },
    { "value": "Lb := 2" },
    { "value": "Lp := 3" },
    { "value": "s := f * w" },
    { "value": "E(a, p, q) := (p * cosh(a - s) + q * sinh(a - s), p * sinh(a - s) + q * cosh(a - s))" },
    { "value": "worldline(a, p) := segment(E(a, p, -40), E(a, p, 40))" },
    { "value": "now(a, q) := segment(E(a, -40, q), E(a, 40, q))" },
    { "value": "strip(a, L) := polygon(E(a, -L / 2, -40), E(a, L / 2, -40), E(a, L / 2, 40), E(a, -L / 2, 40))" },
    { "text": "A dashed line joins the events that a frame calls simultaneous. The blue one is the barn's, and both red events lie on it. The orange ones are the pole's, one through each red event. In the pole's frame the events are apart in time by\n\n$$\\Delta t' = \\gamma v L_b = L_b \\sinh w,$$\n\nwith the back door first.\n\nThe length of an object in a frame is the width of its strip along that frame's dashed line. In the barn's frame the pole is $L_p/\\gamma$ long, and in the pole's frame the barn is $L_b/\\gamma$ long. The pole fits in the barn's frame once $\\gamma \\ge L_p/L_b = 1.5$, at $v \\ge 0.745$. Below that speed the red events are inside the orange strip, and the doors would hit the pole." },
    { "value": "pl := Lp / cosh(w - s)" },
    { "value": "bl := Lb / cosh(s)" },
    { "value": "dt := Lb * sinh(s)" },
    {
      "value": "tex('\\text{in this frame: pole } ${pl}, \\ \\text{barn } ${bl}', view(0, 0))",
      "display": { "text-anchor": "bottom-left", "text-offset": [12, -46], "text-size": 20, "text-digits": 3 }
    },
    {
      "value": "tex('\\text{back door shuts } ${dt} \\text{ before the front}', view(0, 0))",
      "display": { "text-anchor": "bottom-left", "text-offset": [12, -12], "text-size": 20, "text-digits": 3 }
    },
    {
      "folder": "Gauges",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('v = ${v}', (-1.6, 3.25))",
          "display": { "text-anchor": "left", "text-size": 16, "text-digits": 3, "text-color": "#e67e22" }
        },
        {
          "value": "tex('\\text{barn}', (-4.6, 2.75))",
          "display": { "text-anchor": "right", "text-offset": [-12, 0], "text-size": 16, "text-color": "#2e86c1" }
        },
        {
          "value": "tex('\\text{pole}', (-1.9, 2.75))",
          "display": { "text-anchor": "left", "text-offset": [12, 0], "text-size": 16, "text-color": "#e67e22" }
        },
        { "value": "(-4.6 + 2.7 * tanh(w), 3.25)", "display": { "point-color": "#e67e22" } },
        { "value": "(-4.6 + 2.7 * f, 2.75)", "display": { "point-color": "#8a8a8a" } },
        {
          "value": "{ segment((-4.6, 3.25), (-1.9, 3.25)), segment((-4.6, 2.75), (-1.9, 2.75)) }",
          "display": { "line-color": "#8a8a8a", "line-width": 1.5 }
        }
      ]
    },
    {
      "value": "tex('\\text{front door shuts}', E(0, -Lb / 2, 0))",
      "display": { "text-anchor": "right", "text-offset": [-10, -12], "text-size": 16, "text-color": "#d1495b" }
    },
    {
      "value": "tex('\\text{back door shuts}', E(0, Lb / 2, 0))",
      "display": { "text-anchor": "left", "text-offset": [10, 12], "text-size": 16, "text-color": "#d1495b" }
    },
    {
      "value": "{ E(0, -Lb / 2, 0), E(0, Lb / 2, 0) }",
      "display": { "point-size": 10, "point-color": "#d1495b", "point-draggable": false }
    },
    { "value": "now(0, 0)", "display": { "line-color": "#2e86c1", "line-width": 1.5, "line-dash": "dashed" } },
    {
      "value": "{ now(w, -d * Lb / 2 * sinh(w)) : d in [-1, 1] }",
      "display": { "line-color": "#e67e22", "line-width": 1.5, "line-dash": "dashed" }
    },
    { "value": "{ worldline(w, d * Lp / 2) : d in [-1, 1] }", "display": { "line-color": "#e67e22", "line-width": 2 } },
    { "value": "{ worldline(0, d * Lb / 2) : d in [-1, 1] }", "display": { "line-color": "#2e86c1", "line-width": 2 } },
    {
      "value": "strip(w, Lp)",
      "display": {
        "polygon-fill-color": "#e67e22",
        "polygon-opacity": 0.2,
        "polygon-line-width": 0
      }
    },
    {
      "value": "strip(0, Lb)",
      "display": {
        "polygon-fill-color": "#2e86c1",
        "polygon-opacity": 0.2,
        "polygon-line-width": 0
      }
    },
    {
      "value": "t = [1, -1] * x",
      "display": { "line-color": "#8a8a8a", "line-width": 1, "line-dash": "dashed", "line-opacity": 0.6 }
    },
    { "value": "w := 1.1", "slider": { "min": 0.3, "max": 1.6 } },
    { "value": "f := 0", "slider": { "min": 0, "max": 1 } }
  ]
}
```
