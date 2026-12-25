---
tags: [scalar-field, drawings, sets, points, sliders, editable, 2d]
order: 154.15
section: physics
see: [trajectories, points, color-fields]
draft: true
---

```json
{
  "view": { "x-range": [-1.7, 1.3], "y-range": [-0.6, 2.1], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# Paths of steepest descent\n\nA ball rolling slowly through honey always heads straight downhill. The blue curve is its path from the blue point, across a landscape with three wells (green) and two passes between them (red). The thin curves start from a ring of radius `rr` around the point. Drag the point and watch which well each start falls into.\n\nThe path solves\n\n$$\\dot{\\mathbf p} = -\\nabla V(\\mathbf p).$$"
    },
    { "value": "rr := 0.12", "slider": { "min": 0, "max": 0.5 } },
    {
      "text": "The landscape is the Müller–Brown surface (K. Müller and L. D. Brown, *Theoret. Chim. Acta* 53, 1979), which chemists use to test methods for finding reaction paths. It is a sum of four Gaussian terms $A\\,e^{Q}$ with $Q = a u^2 + b u v + c v^2$."
    },
    { "value": "E(A, a, b, c, u, v) := A * exp(a * u^2 + b * u * v + c * v^2)" },
    {
      "value": "V(p, q) := E(-200, -1, 0, -10, p - 1, q) + E(-100, -1, 0, -10, p, q - 0.5) + E(-170, -6.5, 11, -6.5, p + 0.5, q - 1.5) + E(15, 0.7, 0.6, 0.7, p + 1, q - 1)"
    },
    {
      "text": "`grad(V)` is the function $\\nabla V$. Only the direction of descent matters for the path, so the field is scaled to about unit speed where the slope is steep, $-\\nabla V / \\sqrt{|\\nabla V|^2 + 50^2}$."
    },
    { "value": "G := grad(V)" },
    { "value": "W(g) := -g / sqrt(abs(g)^2 + 2500)" },
    { "value": "F(p, q) := W(G(p, q))" },
    { "value": "start", "display": { "point-color": "#3a86ff" } },
    {
      "value": "{ (-0.55822, 1.44173), (0.62350, 0.02804), (-0.05001, 0.46669) }",
      "display": { "point-size": 11, "point-color": "#2a9d8f", "point-draggable": false }
    },
    {
      "value": "saddles",
      "display": {
        "point-size": 11,
        "point-line-color": "#e63946",
        "point-color": "#ffffff",
        "point-line-width": 3,
        "point-draggable": false
      }
    },
    {
      "value": "{ flow(F, start, t) : 0 <= t <= 8 }",
      "display": { "line-color": "#3a86ff", "line-width": 3 }
    },
    {
      "value": "{ flow(F, start + rr * (cos(pi * k / 8), sin(pi * k / 8)), t) : k in 0..15, 0 <= t <= 8 }",
      "display": { "line-color": "#3a86ff", "line-width": 1.5, "line-opacity": 0.85 }
    },
    {
      "text": "Every start ends in a well, except the few that run exactly into a pass. Those are the orange curves, the borders between the three basins. Drag the ring across one and watch it split.\n\nThe dashed curves leave each pass the other way, downhill into the two wells it joins. Together they are the minimum-energy path, the route a slow chemical reaction takes over the lowest pass."
    },
    { "value": "saddles := [(-0.82200, 0.62431), (0.21249, 0.29299)]" },
    { "value": "up := [(-0.6483, -0.7614), (-0.8658, -0.5003)]" },
    { "value": "perp(w) := (-w[1], w[0])" },
    {
      "value": "{ flow(F, saddles[j] + 0.001 * s * up[j], t) : j in 0..1, s in -1..1..2, -6 <= t <= 0 }",
      "display": { "line-color": "#f4a261", "line-width": 2.5 }
    },
    {
      "value": "{ flow(F, saddles[j] + 0.001 * s * perp(up[j]), t) : j in 0..1, s in -1..1..2, 0 <= t <= 8 }",
      "display": { "line-color": "#808080", "line-width": 2.5, "line-dash": "dashed" }
    },
    {
      "text": "The paths cross the contours of $V$ at right angles, because the gradient is perpendicular to the level curves. A field that is not a gradient can send its paths round and round instead, as in [predator and prey](/examples/lotka-volterra)."
    },
    {
      "value": "min(V(x, y), 105)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -150, 110), @diverging)",
        "scalar-field-adaptive": false,
        "scalar-field-contour-step": 10,
        "scalar-field-legend": false,
        "scalar-field-opacity": 0.45
      }
    },
    { "value": "start := (-0.3, 0.95)", "editable": true }
  ]
}
```
