---
tags: [parametric, special-functions, points, sliders, 2d]
order: 156.4
section: geometry
see: [points]
draft: true
---

```json
{
  "view": { "x-range": [-0.95, 0.95], "y-range": [-0.8, 0.8], "aspect": 1 },
  "cells": [
    {
      "text": "# The Cornu spiral\n\nThe curvature of this spiral grows in proportion to the distance along it, so it winds tighter and tighter around two limit points. Drag `L`, or the blue point, to draw the curve from arc length `−L` to `L`. It is the curve `(C(t), S(t))` of the Fresnel integrals\n\n$$C(t) = \\int_0^t \\cos\\frac{\\pi s^2}{2}\\,ds, \\qquad S(t) = \\int_0^t \\sin\\frac{\\pi s^2}{2}\\,ds.$$"
    },
    { "value": "L := 3", "slider": { "min": 0.5, "max": 8 } },
    { "value": "spiral(t) := (fresnelc(t), fresnels(t))" },
    {
      "text": "Its velocity $(\\cos \\tfrac{\\pi t^2}{2}, \\sin \\tfrac{\\pi t^2}{2})$ has length 1, so `t` is the distance along the curve. The direction turns through the angle $\\pi t^2/2$, so the curvature is `πt`. Railway and road engineers use the spiral to lead into a bend, because the sideways force then grows steadily instead of all at once. As `t → ±∞` both integrals tend to `±½`."
    },
    {
      "value": "tex('\\left(\\tfrac12, \\tfrac12\\right)', (0.5, 0.5))",
      "display": { "text-anchor": "right", "text-offset": [-78, 0], "text-size": 16 }
    },
    {
      "value": "tex('\\left(-\\tfrac12, -\\tfrac12\\right)', (-0.5, -0.5))",
      "display": { "text-anchor": "left", "text-offset": [78, 0], "text-size": 16 }
    },
    { "value": "spiral(L)", "display": { "point-color": "#1f77b4" } },
    {
      "value": "{ (0.5, 0.5), (-0.5, -0.5) }",
      "display": { "point-color": "#8a8a8a", "point-draggable": false }
    },
    {
      "text": "The color is `t`, blue for negative arc length and red for positive, so the rings near each limit point show how much of the length is wound up there."
    },
    {
      "value": "{ spiral(t) : -L <= t <= L }",
      "display": { "line-width": 2.5, "line-color": "colormap(centered(t), 'coolwarm')" }
    },
    {
      "text": "The spiral also describes diffraction at a straight edge. The light reaching a point is the chord from the limit point `(−½, −½)` to a point on the spiral. As that point moves along the spiral the chord's length wavers, and these are the bright and dark fringes beside the edge's shadow."
    }
  ]
}
```
