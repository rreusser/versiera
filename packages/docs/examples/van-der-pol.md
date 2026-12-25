---
tags: [explicit, drawings, sets, points, sliders, editable, 2d]
order: 154.45
section: physics
see: [trajectories, points]
---

```json
{
  "view": { "x-range": [-3.6, 13.6], "y-range": [-4.3, 4.3], "aspect": 1 },
  "style": { "grid-major-visible": false, "label-visible": false },
  "cells": [
    { "text": "# The Van der Pol oscillator\n\nThis oscillator gains energy when its swing is small and loses it when the swing is large, so it settles on one swing, whatever it starts with. The three colored curves are solutions from the three points. One spirals out from near the rest point, and two spiral in from far away. All of them end on the closed orbit under the gray band, the limit cycle. Drag the points, or slide `mu` to change the shape of the cycle.\n\nVan der Pol wrote it down in 1926 for a triode circuit, whose valve amplifies small currents and saturates on large ones:\n\n$$\\ddot x - \\mu\\,(1 - x^2)\\,\\dot x + x = 0.$$\n\nFor $|x| < 1$ the middle term is negative friction, pushing the motion outwards. For $|x| > 1$ it is ordinary friction." },
    { "value": "mu := 1.5", "slider": { "min": 0, "max": 5 } },
    { "text": "The plane is Liénard's $(x, y)$, with $y = \\dot x + \\mu F(x)$ and $F(x) = x^3/3 - x$:\n\n$$\\dot x = y - \\mu F(x), \\qquad \\dot y = -x.$$\n\nThe motion is horizontal on the vertical axis and vertical on the cubic $y = \\mu F(x)$ (both dashed). The arrows are purple where it is slow and yellow where it is fast." },
    { "value": "Fc(u) := u^3 / 3 - u" },
    { "value": "F(u, w) := (w - mu * Fc(u), -u)" },
    { "value": "speed(u, w) := abs(F(u, w))" },
    { "value": "shade(k) := gradient('oklab', k / 2, color('#e63946'), color('#f77f00'), color('#b5298a'))" },
    { "value": "{ P[k] : k in 0..2 }", "display": { "point-color": "shade(k)", "point-size": 10 } },
    { "value": "P" },
    {
      "value": "(0, 0)",
      "display": {
        "point-size": 9,
        "point-line-color": "#8a8a8a",
        "point-color": "#ffffff",
        "point-line-width": 2.5,
        "point-draggable": false
      }
    },
    {
      "value": "{ flow(F, P[k], t) : k in 0..2, 0 <= t <= 40 }",
      "display": { "line-color": "shade(k)", "line-width": 1.75 }
    },
    {
      "value": "{ flow(F, (2, 0), t) : 40 <= t <= 52 }",
      "display": { "line-color": "#8a8a8a", "line-width": 7, "line-opacity": 0.45 }
    },
    { "value": "y = mu * Fc(x)", "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" } },
    {
      "value": "segment((0, -4.2), (0, 4.2))",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" }
    },
    { "text": "On the right is $x$ against time for the red solution. With $\\mu$ near 0 the cycle is the circle of radius 2 and the swing is a sine wave. Raise $\\mu$ and it becomes a relaxation oscillation. The state creeps down one branch of the cubic until it reaches a knee at $x = \\pm 1$, then jumps across to the other branch at $x = \\mp 2$. The swing becomes a wave of slow ramps and sudden flips, like a heartbeat or a dripping tap." },
    { "value": "graph(t, p) := (4.3 + 0.3 * t, p)" },
    {
      "value": "{ graph(t, p) : 0 <= t <= 30, (p, q) := flow(F, P[0], t) }",
      "display": { "line-color": "#e63946", "line-width": 2 }
    },
    {
      "folder": "Axes of the graph",
      "collapsed": true,
      "cells": [
        {
          "value": "{ segment(graph(0, 0), graph(31.3, 0)), segment(graph(0, -2.6), graph(0, 2.8)) }",
          "display": { "line-head": "end", "line-color": "#8a8a8a", "line-width": 1, "line-head-size": 8 }
        },
        {
          "value": "{ segment(graph(-0.3, 2 * j), graph(0.3, 2 * j)) : j in -1..1..2 }",
          "display": { "line-color": "#8a8a8a", "line-width": 1 }
        },
        {
          "value": "{ segment(graph(10 * j, -0.1), graph(10 * j, 0.1)) : j in 1..3 }",
          "display": { "line-color": "#8a8a8a", "line-width": 1 }
        },
        {
          "value": "{ text('${2 * j}', graph(-0.7, 2 * j)) : j in -1..1..2 }",
          "display": { "text-anchor": "right", "text-size": 15 }
        },
        {
          "value": "{ text('${10 * j}', graph(10 * j, -0.2)) : j in 1..2 }",
          "display": { "text-anchor": "top", "text-size": 15 }
        },
        { "value": "text('t', graph(30, -0.2))", "display": { "text-anchor": "top", "text-size": 15 } },
        { "value": "text('x', graph(0.7, 2.9))", "display": { "text-anchor": "left", "text-size": 15 } }
      ]
    },
    {
      "value": "{ segment((m, n), (m, n) + 0.26 * F(m, n) / speed(m, n)) : m in -3.2..3.2..0.4, n in -4..4..0.4 }",
      "display": {
        "line-head": "end",
        "line-color": "colormap(0.15 + 0.75 * normalize(sqrt(speed(m, n))))",
        "line-width": 1.25,
        "line-head-size": 6
      }
    },
    { "text": "Liénard's theorem proves that there is one cycle and that it attracts every other solution. It needs $F$ to be odd, negative just right of 0, and growing without bound past its one zero, here at $\\sqrt 3$. For large $\\mu$ the slow ramps fix the period, which grows like $(3 - 2\\ln 2)\\,\\mu \\approx 1.614\\,\\mu$. [The damped pendulum](/examples/damped-pendulum), by contrast, only loses energy and spirals into rest." },
    { "value": "P := [(0.15, 0.1), (3, 3.6), (-3.2, -1.5)]", "editable": true }
  ]
}
```
