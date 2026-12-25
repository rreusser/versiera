---
tags: [explicit, special-functions, physics]
order: 60
section: physics
see: [points, drawings]
draft: true
---

```json
{
  "view": { "x-range": [-1.5, 10.5], "y-range": [-0.35, 1.35] },
  "cells": [
    {
      "text": "# The settling time of a door closer\n\nA door closer is tuned so that the door shuts as fast as it can without swinging past the frame. The blue curve is how far open the door is after it is let go. It never quite reaches 0, so “closed” has to mean closer than some small amount `eps`, the dashed line. The red point marks the time when that happens. Drag `eps` down and watch how slowly the time grows."
    },
    { "value": "eps := 0.1", "slider": { "min": 0.005, "max": 0.95 } },
    {
      "text": "The door moves as $u(t) = (1 + t)e^{-t}$, and the settling time solves $u(t) = \\varepsilon$. With $w = -(1 + t)$ the equation becomes\n\n$$w e^w = -\\varepsilon / e,$$\n\nwhich is what Lambert's $W$ function inverts. The product $w e^w$ falls to $-1/e$ at $w = -1$ and rises after it, so between $-1/e$ and 0 there are two real solutions. `lambertWm1` gives the branch $W_{-1} \\le -1$, which is the red point. `lambertW` gives $W_0 \\ge -1$, the orange point, where the same curve continued to $t < 0$ crosses the level on its way up."
    },
    { "value": "y = (1 + x) * exp(-x)", "display": { "line-color": "#1f77b4", "line-width": 2.5 } },
    {
      "value": "y = eps",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" }
    },
    { "value": "(-1 - lambertWm1(-eps / e), eps)", "display": { "point-color": "#d62728" } },
    {
      "value": "tex('t = -1 - W_{-1}(-\\varepsilon/e)', (-1 - lambertWm1(-eps / e), eps))",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [6, -6],
        "text-size": 17,
        "text-color": "#d62728"
      }
    },
    { "value": "(-1 - lambertW(-eps / e), eps)", "display": { "point-color": "#ff7f0e" } },
    {
      "value": "tex('-1 - W_0(-\\varepsilon/e)', (-1 - lambertW(-eps / e), eps))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [8, 6],
        "text-size": 17,
        "text-color": "#ff7f0e"
      }
    },
    {
      "text": "For small $\\varepsilon$ the time grows like $\\ln(1/\\varepsilon) + \\ln\\ln(1/\\varepsilon)$, the first terms of the expansion of $W_{-1}$ near 0. Halving $\\varepsilon$ adds about 0.8, a little more than the $\\ln 2 \\approx 0.69$ that a pure exponential decay would take. The same equation turns up wherever an exponential meets a linear term, such as the current through a diode in series with a resistor."
    }
  ]
}
```
