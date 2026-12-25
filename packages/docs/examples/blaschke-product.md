---
tags: [complex, domain-coloring, lists, sets, points, text, editable, 2d]
order: 100.5
section: complex
see: [complex-fields, points]
---

```json
{
  "view": { "x-range": [-1.6, 1.6], "y-range": [-1.2, 1.2], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    { "text": "# A Blaschke product\n\nA finite Blaschke product maps the unit disk onto itself, and its rim onto the unit circle. This one has three zeros, the dark handles. Drag them. Inside the disk the color shows the phase of $B(z)$, which winds once around each zero. The map wraps the rim around the circle three times, and the white points are where it comes back to $B = 1$." },
    { "value": "Z := [0.45 + 0.2i, -0.5 + 0.45i, -0.1 - 0.6i]", "editable": true },
    { "value": "Z", "display": { "point-color": "#1b1b1b" } },
    { "text": "Each factor\n\n$$\\varphi_w(z) = \\frac{z - w}{1 - \\bar w z}, \\qquad |w| < 1,$$\n\nis a Möbius map that carries the disk onto itself and sends $w$ to the center. On the rim, $z = e^{i\\theta}$, the denominator is $\\bar z$ times the conjugate of the numerator, so $|\\varphi_w| = 1$ there, and a product of them keeps the property:\n\n$$B(z) = \\prod_{w \\in Z} \\frac{z - w}{1 - \\bar w z}.$$" },
    { "value": "B(z) := prod((z - w) / (1 - conj(w) * z), w in Z)" },
    { "text": "Along the rim the phase only increases. Its rate is\n\n$$\\frac{d}{d\\theta} \\arg B(e^{i\\theta}) = \\sum_{w \\in Z} \\frac{1 - |w|^2}{|e^{i\\theta} - w|^2},$$\n\na sum of Poisson kernels, which is positive and larger near each zero. Its integral over the circle is $2\\pi$ for each zero, so $B = 1$ at exactly as many points as there are zeros. Drag a zero toward the rim and the white points crowd toward it." },
    { "value": "N := 720" },
    { "value": "rate(t) := sum((1 - abs(w)^2) / abs(exp(i * t) - w)^2, w in Z)" },
    { "value": "rimPhase(t) := arg(B(exp(i * t)))" },
    { "value": "sample(j) := B(exp(2 * pi * i * (j + 0.5) / N))" },
    { "value": "crosses(j) := re(sample(j)) > 0 && im(sample(j)) * im(sample(j + 1)) < 0" },
    { "value": "guess(j) := 2 * pi * (j + 0.5 + arg(sample(j)) / (arg(sample(j)) - arg(sample(j + 1)))) / N" },
    { "value": "refine(j) := guess(j) - rimPhase(guess(j)) / rate(guess(j))" },
    { "value": "Ones := { refine(j) : j in 0..N - 1, crosses(j) }" },
    {
      "value": "{ exp(i * t) : t in Ones }",
      "display": {
        "point-size": 9,
        "point-color": "#ffffff",
        "point-line-color": "#1b1b1b",
        "point-line-width": 1.5,
        "point-draggable": false
      }
    },
    {
      "value": "text('B = 1 at ${length(Ones)} points of the rim', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-size": 16, "text-halo-width": 3 }
    },
    { "value": "circle((0, 0), 1)", "display": { "circle-line-color": "#8a8a8a", "circle-line-width": 2 } },
    { "text": "Outside the disk the coloring is faint. There $B$ is the reflection of its inside, $B(1/\\bar z) = 1/\\overline{B(z)}$, so each zero $w$ has a pole at its mirror image $1/\\bar w$ in the rim. Drag a zero out across the rim and the two trade places. With a pole inside, $B$ no longer maps the disk into itself. The rim winds once less for the zero lost, and once less again for the pole gained." },
    { "value": "B(z)", "display": { "complex-field-opacity": "if(x^2 + y^2 < 1, 1, 0.25)" } },
    { "text": "Each single factor is a [Möbius transformation](/examples/mobius-transformation), and the same factors are the rigid motions of [the Poincaré disk](/examples/poincare-disk). [The argument principle](/examples/argument-principle) counts zeros by winding in the same way." }
  ]
}
```
