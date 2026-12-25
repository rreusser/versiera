---
tags: [flow, drawings, sets, points, tex, sliders, 2d]
order: 156.33
section: physics
see: [trajectories, drawings]
---

```json
{
  "view": { "x-range": [-15, 15], "y-range": [-13.5, 13.5], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    { "text": "# Light near a spinning black hole\n\nParallel rays of light come in from the left and pass a black hole that spins counterclockwise. The gray rays escape and the purple ones fall in. The dashed gold lines mark the edges of the captured band. With spin the band is off center, because a ray that passes below the hole travels with the spin and can come much closer than one that passes above. Drag the spin `a` from 0 to 1, the fastest a black hole can spin, and drag the orange point to aim one ray.\n\nThe view is from above the equator. Lengths are in units of the hole's mass $M$, with $G = c = 1$, which is 1.48 km for the mass of the sun." },
    { "value": "a := 0.9", "slider": { "min": 0, "max": 1 } },
    { "value": "b := -3.2", "slider": { "min": -20, "max": 20 } },
    { "text": "In Kerr's spacetime a ray in the equatorial plane keeps its energy and its angular momentum about the spin axis. Their ratio is $L = -b$ for a ray from the left at height $b$. With a dot for the derivative along the ray,\n\n$$\\ddot r = \\frac{L^2 - a^2}{r^3} - \\frac{3M(L - a)^2}{r^4}.$$\n\nWith $a = 0$ the first term gives a straight line, and the second is the attraction that general relativity adds. Spin puts $L - a$ in the attraction, so a ray turning with the hole is pulled less. The angle $\\tilde\\varphi$ (in ingoing Kerr coordinates, which stay finite at the horizon) grows at the rate `pdot`. Its last term is the dragging of frames, which carries even a ray with $L = 0$ around the hole." },
    { "value": "P(r, L) := r^2 + a^2 - a * L" },
    { "value": "pdot(r, w, L) := ((L - a) + a * (L - a)^2 / (P(r, L) - r^2 * w)) / r^2" },
    { "value": "wdot(r, L) := (L^2 - a^2) / r^3 - 3 * (L - a)^2 / r^4" },
    { "text": "Each ray is a `flow` of the state $(x, y, \\dot r, \\tilde\\varphi, L)$, started 200 M to the left. It is drawn at $x + iy = (r + ia)\\,e^{i\\tilde\\varphi}$, so that a ray far from the hole is a straight line." },
    { "value": "H(r, X, Y, w, L) := (w * (r * X + a * Y) / (r^2 + a^2) - pdot(r, w, L) * Y, w * (r * Y - a * X) / (r^2 + a^2) + pdot(r, w, L) * X, wdot(r, L), pdot(r, w, L), 0)" },
    { "value": "F(X, Y, w, p, L) := H(sqrt(X^2 + Y^2 - a^2), X, Y, w, L)" },
    { "value": "W(r, L) := 1 + (a^2 - L^2) / r^2 + 2 * (L - a)^2 / r^3" },
    { "value": "r0(c) := sqrt(200^2 + c^2 - a^2)" },
    { "value": "start(c) := (-200, c, -sqrt(W(r0(c), -c)), atan2(c, -200) - atan2(a, r0(c)), -c)" },
    { "value": "(-13.5, b)", "display": { "point-color": "#e76f51" } },
    { "text": "The deflection $\\delta$ in the readout is the angle the orange ray has turned through, whole turns counted. Far from the hole it is Einstein's $4M/|b|$, as in [gravitational lensing](/examples/gravitational-lensing), and spin adds a first correction:\n\n$$\\delta \\approx \\frac{4M}{|b|} \\mp \\frac{4aM}{b^2}.$$\n\nNear a gold line it grows without bound. At $a = 0.9$ and $b = -3.2$ the ray comes down to $r = 2.1\\,M$ and still escapes, turned through 246°. Without spin the readout adds [Bozza's strong-field limit](https://arxiv.org/abs/gr-qc/0208075), $\\delta \\approx -\\log(|b|/b_c - 1) + \\log\\big(216\\,(7 - 4\\sqrt3)\\big) - \\pi$, which takes over as $b$ nears $b_c = 3\\sqrt3\\,M$." },
    { "value": "end := flow(F, start(b), 600)" },
    { "value": "far := sqrt(end[0]^2 + end[1]^2 - a^2)" },
    { "value": "turned := abs(end[3] + atan2(a, far) + atan2(pdot(far, end[2], end[4]) - a * end[2] / (far^2 + a^2), far * end[2] / (far^2 + a^2))) * 180 / pi" },
    { "value": "strong := (log(216 * (7 - 4 * sqrt(3))) - pi - log(abs(b) / br - 1)) * 180 / pi" },
    {
      "folder": "Readouts",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('\\delta = ${turned}^\\circ', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [8, 10],
            "text-size": 20,
            "text-halo-width": 6,
            "text-digits": 3,
            "text-color": "#e76f51",
            "visible": "b < -bp || b > br"
          }
        },
        {
          "value": "tex('\\text{captured}', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [8, 10],
            "text-size": 20,
            "text-halo-width": 6,
            "text-color": "#e76f51",
            "visible": "b >= -bp && b <= br"
          }
        },
        {
          "value": "tex('\\text{weak field } ${(4 / abs(b) + sign(b) * 4 * a / b^2) * 180 / pi}^\\circ', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [8, 37],
            "text-size": 20,
            "text-halo-width": 6,
            "text-digits": 3
          }
        },
        {
          "value": "tex('\\text{with the spin}', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [8, 64],
            "text-size": 20,
            "text-halo-width": 6,
            "visible": "a > 0 && b < 0"
          }
        },
        {
          "value": "tex('\\text{against the spin}', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [8, 64],
            "text-size": 20,
            "text-halo-width": 6,
            "visible": "a > 0 && b >= 0"
          }
        },
        {
          "value": "tex('\\text{strong field } ${strong}^\\circ', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [8, 64],
            "text-size": 20,
            "text-halo-width": 6,
            "text-digits": 3,
            "visible": "a == 0 && abs(b) > br"
          }
        },
        {
          "value": "tex('\\text{Schwarzschild}', view(1, 1))",
          "display": {
            "text-anchor": "top-right",
            "text-offset": [-8, 10],
            "text-size": 20,
            "text-halo-width": 6,
            "visible": "a == 0"
          }
        },
        {
          "value": "tex('\\text{Kerr}', view(1, 1))",
          "display": {
            "text-anchor": "top-right",
            "text-offset": [-8, 10],
            "text-size": 20,
            "text-halo-width": 6,
            "visible": "a > 0"
          }
        }
      ]
    },
    { "text": "The black disk is the event horizon, $r_+ = M + \\sqrt{M^2 - a^2}$, and the thin ring inside it, of radius $a$, is the singularity. Inside the dotted circle, the static limit $r = 2M$, nothing can stand still against the rotation. The dashed teal circles are the two circular photon orbits,\n\n$$r_\\pm = 2M\\left(1 + \\cos\\left(\\tfrac{2}{3}\\arccos\\left(\\mp\\frac{a}{M}\\right)\\right)\\right).$$\n\nThe inner one is for light turning with the hole and the outer one for light turning against it. Both are unstable, and a ray just outside a gold line winds around the orbit on its side before it leaves. The gold lines are at the heights $b_c = 3\\sqrt{M r_\\pm} \\mp a$." },
    { "value": "rh := 1 + sqrt(1 - a^2)" },
    { "value": "rp := 2 * (1 + cos(2 / 3 * acos(-a)))" },
    { "value": "rr := 2 * (1 + cos(2 / 3 * acos(a)))" },
    { "value": "bp := 3 * sqrt(rp) - a" },
    { "value": "br := 3 * sqrt(rr) + a" },
    { "value": "gold := [br, -bp]" },
    { "value": "ring(r) := sqrt(r^2 + a^2)" },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('b_c = ${br}\\,M', (14.6, br + 0.25))",
          "display": {
            "text-anchor": "bottom-right",
            "text-size": 16,
            "text-halo-width": 4,
            "text-digits": 3,
            "text-color": "#d4a017",
            "visible": "a > 0"
          }
        },
        {
          "value": "tex('b_c = ${bp}\\,M', (14.6, -bp - 0.25))",
          "display": {
            "text-anchor": "top-right",
            "text-size": 16,
            "text-halo-width": 4,
            "text-digits": 3,
            "text-color": "#d4a017",
            "visible": "a > 0"
          }
        },
        {
          "value": "tex('b_c = 3\\sqrt{3}\\,M', (14.6, br + 0.25))",
          "display": {
            "text-anchor": "bottom-right",
            "text-size": 16,
            "text-halo-width": 4,
            "text-color": "#d4a017",
            "visible": "a == 0"
          }
        },
        {
          "value": "tex('r = 3M', (-2.3, -2.3))",
          "display": {
            "text-anchor": "top-right",
            "text-size": 16,
            "text-halo-width": 4,
            "text-color": "#2a9d8f",
            "visible": "a == 0"
          }
        }
      ]
    },
    { "value": "circle((0, 0), a)", "display": { "circle-line-color": "#b0b0b0", "circle-line-width": 1 } },
    {
      "value": "circle((0, 0), ring(rh))",
      "display": {
        "circle-line-color": "#5a5a5a",
        "circle-fill-color": "#000000",
        "circle-fill-opacity": 1,
        "circle-line-width": 1
      }
    },
    {
      "value": "{ (s[0], s[1]) : 0 <= t <= 600, s := flow(F, start(b), t) }",
      "display": { "line-color": "#e76f51", "line-width": 4 }
    },
    {
      "value": "circle((0, 0), [ring(rp), ring(rr)])",
      "display": { "circle-line-color": "#2a9d8f", "circle-line-dash": "dashed", "circle-line-width": 2 }
    },
    {
      "value": "circle((0, 0), ring(2))",
      "display": { "circle-line-color": "#8a8a8a", "circle-line-dash": "dotted", "circle-line-width": 1.5 }
    },
    { "value": "y = gold", "display": { "line-color": "#d4a017", "line-width": 2, "line-dash": "dashed" } },
    { "text": "Seen from far away, the captured rays make the hole's shadow, edged by light that skims the photon orbits. The Event Horizon Telescope imaged that edge around M87* in 2019 and Sgr A* in 2022, at the size these orbits predict. The equations are in [Bardeen, Press and Teukolsky (1972)](https://ui.adsabs.harvard.edu/abs/1972ApJ...178..347B)." },
    {
      "value": "{ (s[0], s[1]) : c in -9.9..9.9..0.6, 0 <= t <= 420, s := flow(F, start(c), t) }",
      "display": {
        "line-color": "oklch(0.62, if(c > -bp && c < br, 0.11, 0), 310)",
        "line-opacity": 0.5,
        "line-width": 1
      }
    }
  ]
}
```
