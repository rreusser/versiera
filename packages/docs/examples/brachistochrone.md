---
tags: [parametric, special-functions, points, sets, tex, sliders, animation, 2d]
order: 151.5
section: physics
see: [points]
draft: true
---

```json
{
  "view": { "x-range": [-0.4, 4.8], "y-range": [-2.9, 1.05], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# The brachistochrone\n\nThree beads are let go together and slide without friction to the point `B`. One goes down a straight ramp (orange), one along an arc of a circle (green) and one along a cycloid (blue). The straight line is the shortest path, but the cycloid is the fastest. Drag `B` anywhere below the start. The cycloid always wins, even when it has to dip below `B` and climb back up."
    },
    {
      "text": "Johann Bernoulli posed the problem of the fastest curve, the *brachistochrone*, in 1696. A bead that has fallen a height $h$ from rest moves at $v = \\sqrt{2gh}$, so the time along a curve is\n\n$$T = \\int \\frac{ds}{\\sqrt{2g\\,h}},$$\n\nhere with $g = 1$. The fastest curve is steep at the start, to gain speed early. It is the cycloid traced by the rim of a wheel of radius `r` that rolls along the underside of the line the beads start from. The wheel's angle grows at a constant rate, $\\theta = t/\\sqrt{r}$, so the time to `B` is $T = \\theta_B\\sqrt{r}$."
    },
    { "value": "C(th) := (r * (th - sin(th)), -r * (1 - cos(th)))" },
    {
      "text": "The wheel's angle at `B` depends only on the ratio `q` of the distance across to the drop. It solves $(\\theta - \\sin\\theta)/(1 - \\cos\\theta) = q$, which has no closed form, so `newton` is a step of Newton's method for it."
    },
    { "value": "B := (xB, yB)" },
    { "value": "q := xB / (-yB)" },
    { "value": "D(th) := (1 - cos(th)) / (th - sin(th)) - sin(th) / (1 - cos(th))" },
    { "value": "newton(th) := th - log((th - sin(th)) / (1 - cos(th)) / q) / D(th)" },
    { "value": "thB := iterate(newton, 6 * pi * q / (2 * pi + 3 * q), 4)" },
    { "value": "r := -yB / (1 - cos(thB))" },
    { "value": "Tc := thB * sqrt(r)" },
    {
      "text": "On the straight ramp the acceleration is constant, and at time `t` the bead has covered the fraction `S(t)`. The circle is centered at the height of the start and begins straight down, as the cycloid does. A bead on it moves like a pendulum let go from the horizontal. With $\\varphi$ measured from straight down, its motion is\n\n$$\\sin\\frac{\\varphi}{2} = \\frac{1}{\\sqrt2}\\operatorname{sn}\\!\\left(K - \\frac{t}{\\sqrt R},\\ \\tfrac12\\right),$$\n\nwhere $\\operatorname{sn}$ is the Jacobi elliptic function that also describes [the pendulum](/examples/exact-pendulum)."
    },
    { "value": "L := abs(B)" },
    { "value": "Tl := L * sqrt(2 / -yB)" },
    { "value": "S(t) := min(t, Tl)^2 * (-yB) / (2 * L^2)" },
    { "value": "R := L^2 / (2 * xB)" },
    { "value": "K := ellipk(0.5)" },
    { "value": "phiB := atan2(R - xB, -yB)" },
    { "value": "psi := asin(sqrt(2) * sin(phiB / 2))" },
    { "value": "F(u) := u + (psi - am(u, 0.5)) / dn(u, 0.5)" },
    { "value": "Ta := (K - iterate(F, 2 * K * psi / pi, 3)) * sqrt(R)" },
    { "value": "ang(t) := 2 * asin(sn(K - min(t, Ta) / sqrt(R), 0.5) / sqrt(2))" },
    { "value": "A(t) := (R - R * sin(ang(t)), -R * cos(ang(t)))" },
    {
      "text": "The small dots show the three beads at six moments, a sixth of the cycloid's time apart. The last blue dot is at `B`, while the other beads are still on their way."
    },
    { "value": "bead(k, t) := if(k == 0, C(min(t, Tc) / sqrt(r)), k == 1, A(t), B * S(t))" },
    {
      "value": "hue(k) := gradient('oklab', k / 2, color('#2e86c1'), color('#2a9d8f'), color('#e67e22'))"
    },
    { "value": "times := [Tc, Ta, Tl]" },
    { "value": "t := mod(@time, 1.15 * max(Tl, Ta) + 1)" },
    { "value": "B", "display": { "point-color": "#8a8a8a" } },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('B', B)",
          "display": { "text-anchor": "left", "text-offset": [12, 0], "text-size": 16 }
        },
        {
          "value": "tex('t = ${t}', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [12, 12],
            "text-size": 20,
            "text-digits": 3
          }
        },
        {
          "value": "tex('\\text{cycloid } T = ${Tc}', view(0.54, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [0, 12],
            "text-size": 20,
            "text-digits": 3,
            "text-color": "#2e86c1"
          }
        },
        {
          "value": "tex('\\text{circle } T = ${Ta}', view(0.54, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [0, 43],
            "text-size": 20,
            "text-digits": 3,
            "text-color": "#2a9d8f"
          }
        },
        {
          "value": "tex('\\text{line } T = ${Tl}', view(0.54, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [0, 74],
            "text-size": 20,
            "text-digits": 3,
            "text-color": "#e67e22"
          }
        }
      ]
    },
    {
      "value": "{ bead(k, t) : k in 0..2 }",
      "display": { "point-size": 14, "point-color": "hue(k)", "point-draggable": false }
    },
    {
      "value": "{ bead(k, j * Tc / 6) : k in 0..2, j in 1..6 }",
      "display": {
        "point-size": 7,
        "point-color": "hue(k)",
        "point-opacity": 0.75,
        "point-draggable": false
      }
    },
    {
      "value": "(0, 0)",
      "display": { "point-size": 7, "point-color": "#8a8a8a", "point-draggable": false }
    },
    {
      "value": "{ bead(k, s * times[k]) : k in 0..2, 0 <= s <= 1 }",
      "display": { "line-color": "hue(k)", "line-width": "if(k == 0, 2.5, 2)" }
    },
    {
      "value": "y = 0",
      "display": { "line-color": "#8a8a8a", "line-width": 1, "line-opacity": 0.5 }
    },
    {
      "text": "The cycloid is also the [tautochrone](/examples/tautochrone), the curve on which a bead takes the same time to reach the lowest point from any height."
    },
    {
      "folder": "Position of B",
      "collapsed": true,
      "cells": [
        { "value": "xB := 3.2", "slider": { "min": 0.5, "max": 4.3 } },
        { "value": "yB := -1.3", "slider": { "min": -2.2, "max": -0.3 } }
      ]
    }
  ]
}
```
