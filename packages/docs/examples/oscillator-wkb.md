---
tags: [explicit, special-functions, points, tex, sliders, 2d]
order: 110.55
section: physics
see: [piecewise, drawings]
---

```json
{
  "view": { "x-range": [-6.5, 6.5], "y-range": [-1, 15] },
  "cells": [
    { "text": "# The quantum oscillator and its turning points\n\nThe blue curve is the wave of a quantum particle on a spring. The gray parabola is the spring's energy and the horizontal line is the particle's own, level `n`. A classical particle with that energy would swing between the two ringed points and never pass them. The quantum wave ripples between the points and dies away beyond them. Drag a ringed point up the parabola to climb the levels." },
    { "value": "n := 8", "slider": { "min": 0, "max": 12, "step": 1 } },
    { "text": "In units where the level spacing is 1, the energy is $E = n + \\tfrac12$ and the turning points are at $\\pm a$, with $a = \\sqrt{2n + 1}$. The exact wave is a Hermite polynomial times a Gaussian:\n\n$$\\psi_n(x) = \\frac{H_n(x)\\,e^{-x^2/2}}{\\sqrt{2^n\\,n!\\,\\sqrt\\pi}}.$$" },
    { "value": "a := sqrt(2 * n + 1)" },
    { "value": "En := n + 1 / 2" },
    { "value": "h := 2" },
    { "value": "psi(t) := pi^(-1 / 4) * exp(-t^2 / 2) * sqrt(gamma(n + 1) / 2^n) * sum((-1)^m * (2 * t)^(n - 2 * m) / (gamma(m + 1) * gamma(n - 2 * m + 1)), m in 0..floor(n / 2))" },
    { "text": "The dashed gray curve is the WKB approximation. Where the particle has momentum $p = \\sqrt{a^2 - x^2}$, the wave should look like a sine whose wavelength follows $p$ and whose height goes as $1/\\sqrt p$, because the particle is less likely to be found where it moves fast:\n\n$$\\psi \\approx \\sqrt{\\frac{2}{\\pi p}}\\,\\cos\\!\\Big(S(x) - \\frac\\pi4\\Big), \\qquad S(x) = \\int_x^a p\\,dx'.$$\n\nIt is very good in the middle and useless at the turning points, where $p = 0$ and it is infinite." },
    { "value": "S(u) := a^2 / 2 * acos(u / a) - u / 2 * sqrt(a^2 - u^2)" },
    { "value": "T(u) := u / 2 * sqrt(u^2 - a^2) - a^2 / 2 * log(u / a + sqrt(u^2 / a^2 - 1))" },
    { "value": "side(t) := if(t < 0, (-1)^n, 1)" },
    { "value": "wkb(t) := side(t) * sqrt(2 / (pi * sqrt(a^2 - t^2))) * cos(S(abs(t)) - pi / 4)" },
    { "text": "The orange curve repairs it, in the same way as [the Kelvin wake](/examples/kelvin-wake) is repaired at its edges. Near a turning point every such wave looks like the Airy function, so stretch the Airy function to fit. Choose $\\zeta$ with $\\tfrac23\\zeta^{3/2} = S(x)$, and\n\n$$\\psi \\approx \\sqrt2\\,\\Big(\\frac{\\zeta}{a^2 - x^2}\\Big)^{1/4} \\operatorname{Ai}(-\\zeta).$$\n\nBeyond the turning point $\\zeta$ is negative and $\\operatorname{Ai}$ decays, as the wave does. This formula knows about one turning point only, so it is used on the right half and mirrored to the left. The two halves do not quite meet in the middle. That step is the error of the formula, about 3% of the wave's height at $n = 0$ and smaller at every level above." },
    { "value": "zeta(u) := if(u < a, (1.5 * S(u))^(2 / 3), -(1.5 * T(u))^(2 / 3))" },
    { "value": "half(u) := sqrt(2) * (zeta(u) / (a^2 - u^2))^(1 / 4) * airyai(-zeta(u))" },
    { "value": "airy(t) := side(t) * half(abs(t) + 0.000000001)" },
    {
      "value": "tex('n = ${n}', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-size": 20 }
    },
    { "value": "{ (a, En), (-a, En) }", "display": { "point-color": "#555555" } },
    { "value": "y = En + h * airy(x)", "display": { "line-color": "#ff7f0e", "line-width": 1.8 } },
    { "value": "y = En + h * psi(x)", "display": { "line-color": "#3a86ff", "line-width": 4.5 } },
    {
      "value": "y = En + h * clamp(wkb(x), -20, 20)",
      "display": { "line-color": "#8a8a8a", "line-width": 1.5, "line-dash": "dashed" }
    },
    { "value": "segment((-a, En), (a, En))", "display": { "line-color": "#8a8a8a", "line-width": 1 } },
    { "value": "y = x^2 / 2", "display": { "line-color": "#8a8a8a" } }
  ]
}
```
