---
tags: [flow, sets, points, implicit, sliders, 2d]
order: 154.48
section: physics
see: [trajectories, points]
draft: true
---

```json
{
  "view": { "x-range": [-1.8, 1.8], "y-range": [-1.35, 1.35] },
  "style": { "axis-label-x": "$x$", "axis-label-y": "$\\dot x$", "grid-major-visible": false },
  "cells": [
    {
      "text": "# Chaos in the Duffing oscillator\n\nA buckled beam has two rest positions, at $x = \\pm1$, and a periodic force of strength `g` shakes it between them. Each blue dot is the beam's position and velocity, recorded once per period of the force. A motion that repeats with the force gives one dot, and one that repeats every second period gives two. At the starting strength the motion never repeats, and the dots fill a folded curve, a strange attractor. Drag `g` down to 0.2 and back up, and drag `ph` to record at another moment of the cycle."
    },
    { "value": "g := 0.5", "slider": { "min": 0, "max": 0.65 } },
    { "value": "ph := 0", "slider": { "min": 0, "max": 6.2832 } },
    { "value": "d := 0.3" },
    { "value": "w := 1.2" },
    { "value": "Tp := 2 * pi / w" },
    { "value": "Fd(p, q, s) := (q, -d * q + p - p^3 + g * cos(w * s))" },
    {
      "text": "The equation, studied by P. Holmes in 1979 for a beam between two magnets ([the Duffing equation](https://en.wikipedia.org/wiki/Duffing_equation)), is\n\n$$\\ddot x + \\delta\\,\\dot x - x + x^3 = \\gamma\\cos\\omega t,$$\n\nhere with $\\delta = 0.3$ and $\\omega = 1.2$. The strength $\\gamma$ is `g`. The dashed figure eight is the energy of the top of the hump between the two rest positions.\n\nWith a weak force the beam rocks on one side in step with it, and the start decides which side. Near $\\gamma = 0.27$ the motion begins to repeat only every second period, and by 0.29 every fourth. This is a period-doubling cascade, as in [the logistic map](/examples/logistic-cobweb). By 0.31 the beam jumps between the sides at random-looking moments. There are windows of order inside the chaos, with five dots at 0.35, and at 0.65 the motion is periodic again.\n\nThe orange curve is three periods of the motion that starts at the orange handle, after it has settled, and the orange dots are its own section. At $\\gamma = 0.2$ there is a dot on each side, and dragging the handle picks one."
    },
    { "value": "(a, b)", "display": { "point-color": "#e76f51" } },
    {
      "value": "{ flow(Fd(x, y, t), (a, b), t) : t in ph / w + 30 * Tp..200 * Tp..Tp }",
      "display": { "point-size": 4, "point-color": "#e76f51", "point-draggable": false }
    },
    {
      "value": "{ flow(Fd(x, y, t), (a, b), t) : ph / w + 30 * Tp <= t <= ph / w + 33 * Tp }",
      "display": { "line-color": "#e76f51", "line-width": 1.25, "line-opacity": 0.7 }
    },
    {
      "text": "The blue dots come from twenty motions, each recorded once a period from period 30 to 200. In chaos a tiny error grows quickly, as in [the Lorenz attractor](/examples/lorenz-attractor), so after a few dozen periods a dot belongs to a nearby motion rather than the exact one. Every motion lands on the same attractor, so the picture is right even where single dots are not."
    },
    {
      "value": "section(v) := { flow(Fd(x, y, t), (0.4 * m - 0.8, v), t) : m in 0..4, t in ph / w + 30 * Tp..200 * Tp..Tp }"
    },
    {
      "value": "section(-0.6)",
      "display": { "point-size": 2.5, "point-color": "#4c78a8", "point-draggable": false }
    },
    {
      "value": "section(-0.2)",
      "display": { "point-size": 2.5, "point-color": "#4c78a8", "point-draggable": false }
    },
    {
      "value": "section(0.2)",
      "display": { "point-size": 2.5, "point-color": "#4c78a8", "point-draggable": false }
    },
    {
      "value": "section(0.6)",
      "display": { "point-size": 2.5, "point-color": "#4c78a8", "point-draggable": false }
    },
    {
      "value": "y^2 / 2 - x^2 / 2 + x^4 / 4 = 0",
      "display": { "line-color": "#8a8a8a", "line-width": 1.25, "line-dash": "dashed" }
    },
    {
      "text": "The state of a forced oscillator is three numbers, $x$, $\\dot x$ and the phase $\\varphi$ of the force, so a trajectory drawn in the $(x, \\dot x)$ plane crosses itself endlessly. Recording at one phase keeps a single slice of the three-dimensional attractor. Every period the force stretches a small blob of states and folds it back over itself. Drag `ph` to watch the fold travel around.\n\nNearby motions separate by a factor $e$ in about ten time units, since the largest Lyapunov exponent is $\\lambda_1 \\approx 0.106$. Friction shrinks areas at the rate $\\delta$, so $\\lambda_2 = -\\delta - \\lambda_1$, and the fractal dimension of the slice is about $1 + \\lambda_1/|\\lambda_2| \\approx 1.26$."
    },
    { "value": "(a, b) := (0.5, 0)", "editable": true }
  ]
}
```
