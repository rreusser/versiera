---
tags: [scalar-field, complex, special-functions, points, sliders, 2d]
order: 129
section: waves
see: [color-fields]
---

```json
{
  "view": { "x-range": [-48.6, 8.6], "y-range": [-24.1, 24.1], "aspect": 1 },
  "cells": [
    { "text": "# The Kelvin wake\n\nThis is the wake of a ship crossing deep water, seen from above and moving with the ship, which sits at the point on the right and travels to the right. The color is the height of the water. The waves stay inside a wedge whose half-angle is $\\arcsin\\tfrac13 \\approx 19.5°$, whatever the speed and size of the ship. Kelvin found it in 1887. Drag the handle on the small circle to change the size of the ship." },
    { "value": "a := 0.57", "slider": { "min": 0.3, "max": 2.5 } },
    { "text": "The ship pushes the water down over a patch of size `a`, the circle. Lengths are in units of $U^2/g$, for a ship of speed $U$, so a small `a` is a small or fast ship. It leaves short waves fanning out along the arms of the V. A large `a`, a big slow ship, leaves only the long waves that follow it straight across the wake.\n\nA plane wave stays in place beside the ship only if its crests move at the ship's speed along its path, and on deep water that fixes its wavelength by its direction. The wake is the sum of those waves, the integral of $A(u)\\,e^{i\\psi(u)}$ with phase $\\psi(u) = \\sqrt{1 + u^2}\\,(x + u y)$, where $u$ is the tangent of the wave's direction and $A$ its strength. Behind the ship most of them cancel. The ones that survive are near the two $u$ where the phase stands still, the roots of\n\n$$2y\\,u^2 + x\\,u + y = 0.$$\n\nSo the water at each point is the sum of two waves, a short diverging one and a long transverse one. The roots are real inside the wedge $x^2 > 8y^2$ and complex outside it." },
    { "value": "s(p, q) := sqrt(p^2 - 8 * q^2 + 0.0001i)" },
    { "value": "up(p, q) := (s(p, q) - p) / (4 * q)" },
    { "value": "um(p, q) := 1 / (2 * up(p, q))" },
    { "value": "R(u) := sqrt(1 + u^2)" },
    { "value": "psi(u, p, q) := R(u) * (p + u * q)" },
    { "value": "A(u) := (1 + u^2) * exp(-a^2 * (1 + u^2)^2 / 2)" },
    { "text": "Taken separately, each root gives a wave of height $A/\\sqrt{|\\psi''|}$. That is Kelvin's answer, and it is infinite on the wedge's two lines, where the roots meet. Chester, Friedman and Ursell found in 1957 how to treat the two roots together, and Ursell applied it to the wake in 1960. Near a pair of roots any phase looks like the cubic $\\tfrac13 t^3 - \\zeta t$, whose integral is the Airy function $\\operatorname{Ai}(-\\zeta)$. Here $\\zeta$ measures how far apart in phase the two waves are,\n\n$$\\tfrac43\\,\\zeta^{3/2} = \\psi(u_-) - \\psi(u_+).$$\n\nIt is positive inside the wedge, zero on it and negative outside, where $\\operatorname{Ai}$ dies away. Along the lines the two waves reinforce each other, which is why a wake is brightest at its edges." },
    { "value": "zeta(p, q) := sign(p^2 - 8 * q^2) * abs(0.75 * (psi(um(p, q), p, q) - psi(up(p, q), p, q)))^(2 / 3)" },
    { "value": "rz(p, q) := sqrt(zeta(p, q) + 0.000001i)" },
    { "text": "With $P$ and $Q$ for half the sum and the scaled difference of the two waves' heights, and $\\bar\\psi$ for their mean phase, the height of the water is\n\n$$2\\pi\\,\\big[\\,P\\,\\operatorname{Ai}(-\\zeta)\\,\\sin\\bar\\psi - Q\\,\\operatorname{Ai}'(-\\zeta)\\,\\cos\\bar\\psi\\,\\big].$$\n\nThis is the first term of an expansion in the distance from the ship, so it is least accurate close to it." },
    { "value": "G(u, p, q) := A(u) * sqrt(2 * rz(p, q) * R(u) / s(p, q))" },
    { "value": "P(p, q) := re(G(up(p, q), p, q) + G(um(p, q), p, q)) / 2" },
    { "value": "Q(p, q) := re((G(up(p, q), p, q) - G(um(p, q), p, q)) / (2 * rz(p, q)))" },
    { "value": "pbar(p, q) := re(psi(up(p, q), p, q) + psi(um(p, q), p, q)) / 2" },
    { "value": "wake(p, q) := 2 * pi * (P(p, q) * airyai(-zeta(p, q)) * sin(pbar(p, q)) - Q(p, q) * airyaiprime(-zeta(p, q)) * cos(pbar(p, q)))" },
    { "value": "m := 0.04 * sum(A(0.04 * k - 4), k in 0..200)" },
    { "value": "(a, 0)" },
    { "value": "circle((0, 0), a)", "display": { "circle-line-color": "@foreground", "circle-line-width": 1.5 } },
    {
      "value": "y = [1, -1] * x / sqrt(8)",
      "display": { "line-color": "@foreground", "line-opacity": 0.85, "omit": "x > 0" }
    },
    {
      "value": "if(x < 0, wake(x, max(abs(y), 0.002)), 0) / m",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -0.75, .75), @diverging)",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    }
  ]
}
```
