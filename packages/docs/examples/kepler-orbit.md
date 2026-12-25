---
tags: [parametric, special-functions, drawings, points, sets, tex, sliders, animation, 2d]
order: 155.7
section: physics
see: [drawings]
---

```json
{
  "view": { "x-range": [-4.3, 2.6], "y-range": [-2.4, 2.4], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    { "text": "# Kepler's orbit\n\nA planet moves on an ellipse with the sun at one focus. The orbit is cut into twelve sectors that the planet covers in equal times. The sectors near the sun are short and wide, and the far ones long and thin, but all twelve have the same area. The orange sector is the one being swept now. The green arrow is the velocity, which is greatest at the closest point. Drag the ringed empty focus to change the eccentricity `ecc`." },
    { "value": "ecc := 0.6", "slider": { "min": 0, "max": 0.8 } },
    { "value": "a := 2" },
    { "value": "b := a * sqrt(1 - ecc^2)" },
    { "value": "nu := 0.6" },
    { "value": "D := pi / 6" },
    { "text": "Kepler's second law says that the line from the sun sweeps out equal areas in equal times. To use it, measure the planet's position by the eccentric anomaly $E$. This is the angle, at the center of the ellipse, of the point directly above the planet on the circle of radius $a$. The area swept since the closest point is a sector of that circle squashed by $b/a$, less a triangle with a corner at the sun:\n\n$$A = \\frac{ab}{2}\\,(E - e \\sin E).$$\n\nSo the mean anomaly $M = E - e\\sin E$ grows at a steady rate, $M = \\nu t$. This is Kepler's equation. To find the planet at a given time you need $E$ from $M$, and the equation has no closed-form solution." },
    { "text": "The classical answer is a series. $E - M$ is an odd, periodic function of $M$, and its Fourier coefficients are integrals that Bessel studied for this problem:\n\n$$E = M + \\sum_{n=1}^{\\infty} \\frac{2}{n} J_n(ne) \\sin nM.$$\n\nThese Bessel functions also shape the modes of [a drum](/examples/bessel-drum). The series converges more slowly as $e$ nears 1. The plot uses 40 terms, which are within $10^{-3}$ of the exact $E$ at $e = 0.8$, where the slider stops." },
    { "value": "Ek(M) := M + 2 * sum(besselj(j, j * ecc) * sin(j * M) / j, j in 1..40)" },
    { "value": "pos(E) := (a * (cos(E) - ecc), b * sin(E))" },
    { "value": "Mt := mod(nu * @time, 2 * pi)" },
    { "value": "Et := Ek(Mt)" },
    { "value": "M0 := D * floor(Mt / D)" },
    {
      "value": "{ r * pos(E) : 0 <= E <= 2 * pi, 0 <= r <= 1, mod(E - ecc * sin(E), 2 * D) < D }",
      "display": {
        "region-line-color": "#4c78a8",
        "region-fill-color": "#4c78a8",
        "region-fill-opacity": 0.25,
        "region-line-width": 1
      }
    },
    {
      "value": "{ r * pos(E) : Ek(M0) <= E <= Et, 0 <= r <= 1 }",
      "display": {
        "region-line-color": "#e76f51",
        "region-fill-color": "#e76f51",
        "region-fill-opacity": 0.4,
        "region-line-width": 1
      }
    },
    { "value": "{ pos(u) : 0 <= u <= 2 * pi }", "display": { "line-color": "#8a8a8a", "line-width": 2 } },
    {
      "value": "{ pos(Ek(k * D)) : k in 0..11 }",
      "display": { "point-size": 5, "point-color": "#8a8a8a", "point-draggable": false }
    },
    { "text": "Differentiating the position gives the velocity, with $\\dot E = \\nu / (1 - e\\cos E)$. Its length follows the vis-viva law $v^2 = \\nu^2 a^3\\,(2/r - 1/a)$. The ratio of the fastest to the slowest speed is $(1 + e)/(1 - e)$. At $e = 0$ the orbit is a circle and the speed is constant." },
    { "value": "V := (-a * sin(Et), b * cos(Et)) * nu / (1 - ecc * cos(Et))" },
    {
      "value": "segment(pos(Et), pos(Et) + 0.8 * V)",
      "display": { "line-head": "end", "line-color": "#2a9d8f", "line-width": 3, "line-head-size": 11 }
    },
    { "value": "pos(Et)", "display": { "point-size": 13, "point-color": "#4c78a8", "point-draggable": false } },
    { "value": "(0, 0)", "display": { "point-size": 15, "point-color": "#f4a261", "point-draggable": false } },
    { "value": "(-2 * a * ecc, 0)", "display": { "point-color": "#8a8a8a" } },
    {
      "value": "tex('e = ${ecc}', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-size": 20, "text-digits": 2 }
    }
  ]
}
```
