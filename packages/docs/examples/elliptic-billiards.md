---
tags: [iterate, implicit, drawings, points, sliders, 2d]
order: 155.02
section: geometry
see: [iterate, points]
draft: true
---

```json
{
  "view": { "x-range": [-3.4, 3.4], "y-range": [-2.5, 2.5], "aspect": 1 },
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false
  },
  "cells": [
    {
      "text": "# Pool on an elliptical table\n\nDrag the white ball, and drag the target to aim it. The ball bounces around a table shaped like an ellipse for as long as you like. It never fills the table. Every stretch of its path just touches one hidden curve (red), and there is a part of the table it never enters."
    },
    { "value": "ball", "display": { "point-color": "#ffffff", "point-size": 16 } },
    { "value": "aim", "display": { "point-color": "#e76f51" } },
    { "value": "ball := (-0.9, 1.1)", "editable": true },
    { "value": "aim := (0.6, 1.5)", "editable": true },
    { "value": "bounces := 60", "slider": { "min": 1, "max": 200, "step": 1 } },
    {
      "value": "{ (-c, 0), (c, 0) }",
      "display": { "point-color": "#f4b942", "point-size": 9, "point-draggable": false }
    },
    {
      "text": "The two yellow dots are the *foci*. Aim between them, and the hidden curve turns from an ellipse into a hyperbola: the ball crosses the middle every time and stays away from the two ends. Now put the ball on one focus. The next bounce sends it through the other, and the one after that back again."
    },
    {
      "value": "line(path)",
      "display": { "line-color": "#ffffff", "line-width": 1.5, "line-opacity": 0.75 }
    },
    {
      "value": "segment(ball, aim)",
      "display": { "line-color": "#e76f51", "line-width": 3, "line-head": "end" }
    },
    {
      "text": "At each wall the ball leaves at the angle it came in. For an ellipse that rule keeps one number fixed, $\\lambda$, which fixes one member of the family\n\n$$\\frac{x^2}{a^2-\\lambda} + \\frac{y^2}{b^2-\\lambda} = 1.$$\n\nThey all share the table's foci. It is an ellipse when $\\lambda < b^2$ and a hyperbola when $\\lambda > b^2$."
    },
    {
      "value": "x^2 * (b^2 - lambda) + y^2 * (a^2 - lambda) = (a^2 - lambda) * (b^2 - lambda)",
      "display": { "line-color": "#e63946", "line-width": 3 }
    },
    {
      "folder": "Table",
      "collapsed": true,
      "cells": [
        { "value": "a := 3" },
        { "value": "b := 2.1" },
        { "value": "c := sqrt(a^2 - b^2)" },
        { "value": "d := aim - ball" },
        {
          "value": "lambda := (a^2 * d[1]^2 + b^2 * d[0]^2 - (ball[0] * d[1] - ball[1] * d[0])^2) / (d[0]^2 + d[1]^2)"
        }
      ]
    },
    {
      "text": "`far` is how long the ball flies before it meets the wall again, and `turn` reflects its direction there."
    },
    {
      "folder": "Bounces",
      "collapsed": true,
      "cells": [
        { "value": "dot(p, q, u, v) := p * u / a^2 + q * v / b^2" },
        {
          "value": "far(p, q, u, v) := (sqrt(max(0, dot(p, q, u, v)^2 - dot(u, v, u, v) * (dot(p, q, p, q) - 1))) - dot(p, q, u, v)) / dot(u, v, u, v)"
        },
        {
          "value": "turn(p, q, u, v) := (p, q, u - 2 * p / a^2 * dot(p, q, u, v) / (p^2 / a^4 + q^2 / b^4), v - 2 * q / b^2 * dot(p, q, u, v) / (p^2 / a^4 + q^2 / b^4))"
        },
        { "value": "fly((p, q, u, v), t) := turn(p + t * u, q + t * v, u, v)" },
        { "value": "bounce((p, q, u, v)) := fly((p, q, u, v), far(p, q, u, v))" },
        {
          "value": "path := [ (z[0], z[1]) : z in orbit(bounce, (ball[0], ball[1], d[0], d[1]), bounces) ]"
        }
      ]
    },
    {
      "value": "x^2 / a^2 + y^2 / b^2 < 1",
      "display": {
        "region-fill-color": "#2a7f62",
        "region-fill-opacity": 1,
        "region-line-opacity": 0
      }
    },
    {
      "value": "x^2 / a^2 + y^2 / b^2 = 1",
      "display": { "line-color": "#7f4f24", "line-width": 10 }
    }
  ]
}
```
