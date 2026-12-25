---
tags: [parametric, special-functions, drawings, points, tex, sliders, animation, 2d]
order: 154.3
section: physics
see: [drawings, points]
---

```json
{
  "view": { "x-range": [-4.6, 13.6], "y-range": [-5.45, 2.2], "aspect": 1 },
  "style": { "grid-major-visible": false, "label-visible": false },
  "cells": [
    { "text": "# The pendulum, exactly\n\nThe blue pendulum swings exactly, and the gray one follows the small-angle formula $\\theta_0 \\cos t$. Drag the blue handle where they are released, or the one on the lower curve, to change the amplitude $\\theta_0$. In small swings the two stay together. In large ones the real pendulum lingers near the top, its period grows, and they drift apart within a swing or two. The graphs show the angle against time, and below it the period against the amplitude." },
    { "value": "theta0 := 2.6", "slider": { "min": 0.05, "max": 3.13 } },
    { "text": "With time in units of $\\sqrt{L/g}$, the pendulum obeys $\\ddot\\theta = -\\sin\\theta$. The small-angle formula replaces $\\sin\\theta$ by $\\theta$, and its period is $2\\pi$ at every amplitude.\n\nFor the exact motion, start from the energy, $\\tfrac12\\dot\\theta^2 = \\cos\\theta - \\cos\\theta_0$, and substitute $\\sin(\\theta/2) = k \\sin\\phi$ with $k = \\sin(\\theta_0/2)$. This gives the elliptic integral that Jacobi's functions invert:\n\n$$\\theta(t) = 2 \\arcsin\\big(k \\operatorname{sn}(K - t \\mid m)\\big), \\qquad m = k^2,\\quad K = K(m).$$\n\nThe pendulum reaches the bottom at $t = K$ and the other side at $2K$, so the period is $T = 4K(m)$." },
    { "value": "k := sin(theta0 / 2)" },
    { "value": "m := k^2" },
    { "value": "K := ellipk(m)" },
    { "value": "theta(u) := 2 * asin(k * sn(K - u, m))" },
    { "value": "small(u) := theta0 * cos(u)" },
    { "value": "t := mod(@time, 4 * pi)" },
    {
      "value": "tex('\\theta_0 = ${theta0}', view(0, 0))",
      "display": { "text-anchor": "bottom-left", "text-offset": [12, -46], "text-size": 20, "text-digits": 3 }
    },
    {
      "value": "tex('T = 4K = ${4 * K}', view(0, 0))",
      "display": { "text-anchor": "bottom-left", "text-offset": [12, -12], "text-size": 20, "text-digits": 3 }
    },
    { "value": "O := (-2.6, 0)" },
    { "value": "bob(a) := O + 1.8 * (sin(a), -cos(a))" },
    { "value": "bob(theta0)", "display": { "point-color": "#1f77b4" } },
    { "value": "bob(theta(t))", "display": { "point-size": 18, "point-color": "#1f77b4", "point-draggable": false } },
    { "value": "segment(O, bob(theta(t)))", "display": { "line-color": "#1f77b4", "line-width": 3 } },
    {
      "value": "bob(small(t))",
      "display": { "point-size": 16, "point-color": "#8a8a8a", "point-opacity": 0.6, "point-draggable": false }
    },
    {
      "value": "segment(O, bob(small(t)))",
      "display": { "line-color": "#8a8a8a", "line-width": 2, "line-opacity": 0.6 }
    },
    { "value": "O", "display": { "point-size": 6, "point-color": "#8a8a8a", "point-draggable": false } },
    {
      "value": "{ bob(s) : -theta0 <= s <= theta0 }",
      "display": { "line-color": "#8a8a8a", "line-width": 1, "line-dash": "dashed" }
    },
    { "text": "The upper graph shows the angle over two small-angle periods, $0 \\le t \\le 4\\pi$. The real swing is flatter than the cosine at its peaks, where the pendulum is slow, and steeper through the bottom." },
    { "value": "c := 0.55" },
    {
      "value": "(t, c * theta(t))",
      "display": { "point-size": 10, "point-color": "#1f77b4", "point-draggable": false }
    },
    {
      "value": "(t, c * small(t))",
      "display": { "point-size": 9, "point-color": "#8a8a8a", "point-draggable": false }
    },
    { "value": "{ (u, c * theta(u)) : 0 <= u <= 4 * pi }", "display": { "line-color": "#1f77b4", "line-width": 3 } },
    {
      "value": "{ (u, c * small(u)) : 0 <= u <= 4 * pi }",
      "display": { "line-color": "#8a8a8a", "line-width": 2, "line-dash": "dashed" }
    },
    { "text": "The lower graph shows the period divided by the small-angle period, $T / 2\\pi = 2K(m)/\\pi$, as $\\theta_0$ goes from $0$ to $\\pi$. It starts flat, with $T \\approx 2\\pi\\,(1 + \\theta_0^2/16)$, which is why a pendulum clock keeps good time. Near $\\pi$ the period is $T \\approx 4 \\ln\\big(8/(\\pi - \\theta_0)\\big)$. It grows without bound as the pendulum nears balancing upside down, but only logarithmically." },
    { "value": "lower(a, ratio) := (4 * a, -5 + 0.7 * (ratio - 1))" },
    { "value": "lower(theta0, 2 * K / pi)", "display": { "point-color": "#1f77b4" } },
    {
      "value": "{ lower(s, 2 * ellipk(sin(s / 2)^2) / pi) : 0 <= s <= 3.13 }",
      "display": { "line-color": "#1f77b4", "line-width": 3 }
    },
    {
      "folder": "Axes",
      "collapsed": true,
      "cells": [
        {
          "value": "{ segment((0, 0), (4 * pi + 0.4, 0)), segment((0, -c * pi), (0, c * pi + 0.25)), segment(lower(0, 1), lower(pi + 0.1, 1)), segment(lower(0, 1), lower(0, 4.9)) }",
          "display": { "line-head": "end", "line-color": "#8a8a8a", "line-width": 1, "line-head-size": 8 }
        },
        {
          "value": "segment(lower(pi, 1), lower(pi, 4.9))",
          "display": { "line-color": "#8a8a8a", "line-width": 1, "line-dash": "dashed" }
        },
        {
          "value": "{ segment((2 * pi * j, -0.1), (2 * pi * j, 0.1)) : j in 1..2 }",
          "display": { "line-color": "#8a8a8a", "line-width": 1 }
        },
        {
          "value": "{ segment(lower(0, j) - (0.1, 0), lower(0, j) + (0.1, 0)) : j in 2..4 }",
          "display": { "line-color": "#8a8a8a", "line-width": 1 }
        },
        {
          "value": "{ tex('${2 * j}\\pi', (2 * pi * j, -0.2)) : j in 1..2 }",
          "display": { "text-anchor": "top", "text-size": 16 }
        },
        {
          "value": "{ tex('\\pi/2', lower(pi / 2, 1) - (0, 0.2)), tex('\\pi', lower(pi, 1) - (0, 0.2)) }",
          "display": { "text-anchor": "top", "text-size": 16 }
        },
        {
          "value": "{ tex('${j}', lower(0, j) - (0.2, 0)) : j in 1..4 }",
          "display": { "text-anchor": "right", "text-size": 16 }
        },
        {
          "value": "{ tex('t', (4 * pi + 0.5, 0)), tex('\\theta(t)', (0.2, c * pi + 0.2)), tex('\\theta_0', lower(pi, 1) + (0.5, 0)), tex('T / 2\\pi', lower(0, 1) + (0.2, 2.85)) }",
          "display": { "text-anchor": "left", "text-size": 16 }
        }
      ]
    },
    { "text": "[The damped pendulum](/examples/damped-pendulum) shows the same motion with friction, as paths of angle and velocity." }
  ]
}
```
