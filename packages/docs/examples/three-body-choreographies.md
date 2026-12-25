---
tags: [parametric, drawings, points, lists, tex, sliders, animation, 2d]
order: 155.8
section: physics
see: [drawings, display]
draft: true
---

```json
{
  "view": { "x-range": [-1.4, 2.6], "y-range": [-1.3, 1.3], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# Periodic three-body orbits\n\nThree equal masses pull on each other by Newton's law of gravity. From a few special starts they return to where they began and repeat the same motion for ever. The colored curves are their paths over one period. In the figure-eight, all three follow one another around a single curve. Drag the gray point beside the names to pick another orbit. Drag the yellow point in the small square to start the bodies a little differently, and the orbit comes apart."
    },
    {
      "folder": "Controls",
      "collapsed": true,
      "cells": [
        {
          "value": "names := ['figure-eight', 'butterfly I', 'butterfly II', 'goggles', 'yin-yang Ib', 'butterfly III', 'moth I', 'yin-yang Ia', 'moth II']"
        },
        { "value": "(1.45, 1.15 - 0.17 * n)", "display": { "point-color": "#8a8a8a" } },
        {
          "value": "{ text(names[k], (1.58, 1.15 - 0.17 * k)) : k in 0..8 }",
          "display": { "text-anchor": "left", "text-size": 15 }
        },
        {
          "value": "polygon((1.33, 1.07 - 0.17 * n), (2.55, 1.07 - 0.17 * n), (2.55, 1.23 - 0.17 * n), (1.33, 1.23 - 0.17 * n))",
          "display": {
            "polygon-fill-color": "#8a8a8a",
            "polygon-fill-opacity": 0.2,
            "polygon-line-width": 0
          }
        },
        {
          "text": "The small square changes the starting velocity of the outer bodies by up to 0.025 either way, magnified twelve times. With the yellow point at its center the orbit is exact. The gray arrows are the starting velocities."
        },
        { "value": "(2 + 12 * dp1, -0.85 + 12 * dp2)", "display": { "point-color": "#d4a017" } },
        {
          "value": "(2, -0.85)",
          "display": { "point-size": 5, "point-color": "#8a8a8a", "point-draggable": false }
        },
        {
          "value": "polygon((1.7, -1.15), (2.3, -1.15), (2.3, -0.55), (1.7, -0.55))",
          "display": {
            "polygon-line-color": "#8a8a8a",
            "polygon-fill-color": "#8a8a8a14",
            "polygon-line-width": 1.5
          }
        },
        {
          "value": "tex('\\delta v', (2, -0.85 + 0.3))",
          "display": { "text-anchor": "bottom", "text-offset": [0, -4], "text-size": 16 }
        }
      ]
    },
    {
      "text": "The bodies start in a line at $(-1, 0)$, $(1, 0)$ and $(0, 0)$. The outer two have velocity $(p_1, p_2)$ and the middle one $-2(p_1, p_2)$, so the total momentum and angular momentum are zero. Each entry of `orbits` is $(p_1, p_2, T)$, with $T$ the period.\n\nMoore found the figure-eight by computer in 1993. Šuvakov and Dmitrašinović found the others in 2013 (*Phys. Rev. Lett.* 110, 114301) by searching starts of this kind."
    },
    {
      "value": "orbits := [(0.3471168881, 0.5327249454, 6.3259139829), (0.3068934206, 0.125506567, 6.2346748397), (0.3929554933, 0.0975789687, 7.0037095968), (0.0833000718, 0.1278892555, 10.4648495263), (0.2827020904, 0.3272089715, 10.9633030885), (0.4059155671, 0.230163126, 13.8671234365), (0.4644451728, 0.3960600147, 14.8943051752), (0.5139385375, 0.3047359193, 17.3288340195), (0.4391659179, 0.4529676432, 28.6692709152)]"
    },
    { "value": "(o1, o2, T) := orbits[n]" },
    { "value": "p1 := o1 + dp1" },
    { "value": "p2 := o2 + dp2" },
    { "value": "P0 := (-1, 0, 1, 0, 0, 0, p1, p2, p1, p2, -2 * p1, -2 * p2)" },
    {
      "value": "{ segment((-1, 0), (-1 + 0.6 * p1, 0.6 * p2)), segment((1, 0), (1 + 0.6 * p1, 0.6 * p2)), segment((0, 0), (-1.2 * p1, -1.2 * p2)) }",
      "display": {
        "line-head": "end",
        "line-color": "#8a8a8a",
        "line-width": 2,
        "line-head-size": 9
      }
    },
    {
      "text": "With $G = 1$ and unit masses, body $a$ accelerates towards body $b$ as $(\\mathbf r_b - \\mathbf r_a)/|\\mathbf r_b - \\mathbf r_a|^3$. The state is twelve numbers, three positions and then three velocities, and `flow` follows it through time."
    },
    { "value": "K(dx, dy) := abs((dx, dy))^(-3)" },
    { "value": "pull(xa, ya, xb, yb, c) := c * K(xb - xa, yb - ya)" },
    {
      "value": "G(x1, y1, x2, y2, x3, y3, u1, v1, u2, v2, u3, v3) := (u1, v1, u2, v2, u3, v3, pull(x1, y1, x2, y2, x2 - x1) + pull(x1, y1, x3, y3, x3 - x1), pull(x1, y1, x2, y2, y2 - y1) + pull(x1, y1, x3, y3, y3 - y1), pull(x2, y2, x1, y1, x1 - x2) + pull(x2, y2, x3, y3, x3 - x2), pull(x2, y2, x1, y1, y1 - y2) + pull(x2, y2, x3, y3, y3 - y2), pull(x3, y3, x1, y1, x1 - x3) + pull(x3, y3, x2, y2, x2 - x3), pull(x3, y3, x1, y1, y1 - y3) + pull(x3, y3, x2, y2, y2 - y3))"
    },
    { "value": "S := flow(G, P0, mod(@time, laps * T))" },
    {
      "value": "body(k) := gradient('oklab', k / 2, color('#e76f51'), color('#2a9d8f'), color('#3a86ff'))"
    },
    {
      "value": "{ (S[2 * k], S[2 * k + 1]) : k in 0..2 }",
      "display": { "point-size": 13, "point-color": "body(k)", "point-draggable": false }
    },
    {
      "value": "{ (s[2 * k], s[2 * k + 1]) : k in 0..2, 0 <= t <= laps * T, s := flow(G, P0, t) }",
      "display": { "line-color": "body(k)", "line-width": 2 }
    },
    {
      "text": "Raise `laps` to follow an orbit for two or three periods. Nearly all periodic three-body orbits are unstable, and any small error grows. The figure-eight is the exception. It is stable against small enough changes, but not against the larger ones this square allows. With only two bodies, the orbit is [Kepler's ellipse](/examples/kepler-orbit), which is periodic from every bound start."
    },
    { "value": "n := 0", "slider": { "min": 0, "max": 8, "step": 1 } },
    { "value": "laps := 1", "slider": { "min": 1, "max": 3, "step": 1 } },
    { "value": "dp1 := 0", "slider": { "min": -0.025, "max": 0.025 } },
    { "value": "dp2 := 0", "slider": { "min": -0.025, "max": 0.025 } }
  ]
}
```
