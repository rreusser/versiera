---
tags: [explicit, parametric, scalar-field, animation, points, sliders, 2d]
order: 112
section: waves
see: [animate, drawings, display]
---

```json
{
  "view": { "x-range": [-22, 22], "y-range": [-5.4, 2.4] },
  "style": { "grid-major-visible": false, "grid-minor-visible": false },
  "cells": [
    { "text": "# Two solitons pass through each other\n\nA tall wave and a short wave travel on shallow water, seen from a frame that moves at their average speed. The tall one is faster. It catches the short one and runs through it, and both come out with the same heights and speeds as before. Only their positions have changed. The tall wave is ahead of where it would have been, shown by the dashed curve, and the short one is behind.\n\nThe band below shows the whole run, with time going up. Drag the two handles up or down to set the heights." },
    { "text": "The waves obey the Korteweg–de Vries equation, $u_t + 6uu_x + u_{xxx} = 0$, in which steepening is balanced by dispersion. One solitary wave, or soliton, is $u = \\tfrac12 k^2 \\operatorname{sech}^2\\!\\big(\\tfrac12 k (x - k^2 t)\\big)$. Its speed $k^2$ is twice its height, so taller waves are faster. [Zabusky and Kruskal](https://doi.org/10.1103/PhysRevLett.15.240) found this behavior in a computer experiment in 1965 and named the waves. [Hirota](https://doi.org/10.1103/PhysRevLett.27.1192) wrote the solution for two of them as $u = 2\\,\\partial_x^2 \\log \\tau$, with\n\n$$\\tau = 1 + e^{\\eta_1} + e^{\\eta_2} + A\\, e^{\\eta_1 + \\eta_2}, \\qquad \\eta_j = k_j x - k_j^3 t + c_j, \\qquad A = \\Big(\\frac{k_1 - k_2}{k_1 + k_2}\\Big)^2.$$\n\nThe factor $A$ causes the jump. It moves the tall soliton ahead by $\\delta_1 = \\log(1/A)/k_1$ and the short one back by $\\delta_2 = \\log(1/A)/k_2$, which the readout shows. Linear waves would add, with no shift at all." },
    {
      "value": "tex('\\delta_1 = \\tfrac{1}{k_1} \\log\\big(\\tfrac{k_1 + k_2}{k_1 - k_2}\\big)^2 = ${lA / k1}, \\quad \\delta_2 = ${lA / k2}', view(0.5, 1))",
      "display": { "text-anchor": "top", "text-offset": [0, 12], "text-size": 20, "text-digits": 3 }
    },
    {
      "value": "tex(['k_1', 'k_2'], [(-20.5, k1^2 / 2), (20.5, k2^2 / 2)])",
      "display": { "text-anchor": "bottom", "text-offset": [0, -12], "text-size": 16 }
    },
    { "value": "(-20.5, k1^2 / 2)", "display": { "point-color": "#1f77b4" } },
    { "value": "(20.5, k2^2 / 2)", "display": { "point-color": "#e76f51" } },
    { "value": "L := 28" },
    { "value": "lA := 2 * log((k1 + k2) / (k1 - k2))" },
    { "value": "tau := 2 * mod(@time / 12 + 0.5, 1) - 1" },
    { "text": "`E1` and `E2` are $\\eta_1$ and $\\eta_2$, measured from the midpoint of the two free solitons. `U` is $u = 2(\\tau\\tau'' - \\tau'^2)/\\tau^2$, with every exponential divided by the largest so that none overflows." },
    { "value": "E1(s, r) := k1 * (s - r * L / 2) + lA / 2" },
    { "value": "E2(s, r) := k2 * (s + r * L / 2) + lA / 2" },
    { "value": "Q(v0, v1, v2, v3) := 2 * (v0 * v1 * k1^2 + v0 * v2 * k2^2 + v0 * v3 * (k1 + k2)^2 + v1 * v2 * (k1 - k2)^2 + v1 * v3 * k2^2 + v2 * v3 * k1^2) / (v0 + v1 + v2 + v3)^2" },
    { "value": "H(a, b, m) := Q(exp(-m), exp(a - m), exp(b - m), exp(a + b - lA - m))" },
    { "value": "U(s, r) := H(E1(s, r), E2(s, r), max([0, E1(s, r), E2(s, r), E1(s, r) + E2(s, r) - lA]))" },
    { "value": "S(eta, k) := k^2 / 2 * sech(eta / 2)^2" },
    { "text": "The level line in the band marks the present. The dashed tracks are where each soliton would be without the other." },
    { "value": "{ (s, U(s, tau)) : -22 <= s <= 22 }", "display": { "line-color": "#1f77b4", "line-width": 3 } },
    {
      "value": "{ (s, S(E1(s, tau), k1) + S(E2(s, tau) - lA, k2)) : -22 <= s <= 22 }",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "value": "segment((-22, -2.8 + 2.4 * tau), (22, -2.8 + 2.4 * tau))",
      "display": { "line-color": "@foreground", "line-width": 1.5, "line-opacity": 0.8 }
    },
    {
      "value": "{ (r * L / 2 - lA / (2 * k1), -2.8 + 2.4 * r) : -1 <= r <= 1 }",
      "display": {
        "line-color": "@foreground",
        "line-halo-width": 1,
        "line-halo-color": "@background",
        "line-width": 1.25,
        "line-dash": "dashed",
        "line-opacity": 0.85
      }
    },
    {
      "value": "{ (-r * L / 2 + lA / (2 * k2), -2.8 + 2.4 * r) : -1 <= r <= 1 }",
      "display": {
        "line-color": "@foreground",
        "line-halo-width": 1,
        "line-halo-color": "@background",
        "line-width": 1.25,
        "line-dash": "dashed",
        "line-opacity": 0.85
      }
    },
    {
      "value": "U(x, (y + 2.8) / 2.4)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, 0, k1^2 / 2))",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false,
        "omit": "y > -0.4 || y < -5.2"
      }
    },
    { "text": "Each track is straight before and after the meeting, with a jump between. Make the heights close and the jumps grow. The waves then never merge. The front one grows and the back one shrinks until they have traded places.\n\n[Lax](https://doi.org/10.1002/cpa.3160210503) proved where the line falls. When the tall wave is more than 3 times as high as the short one, there is a single hump at the meeting. Below $(3 + \\sqrt5)/2 \\approx 2.62$ times, there are always two. The periodic waves of the same equation are the [cnoidal waves](/examples/cnoidal-wave)." },
    { "value": "k1 := 1.4", "slider": { "min": 1, "max": 1.8 } },
    { "value": "k2 := 0.7", "slider": { "min": 0.4, "max": 0.95 } }
  ]
}
```
