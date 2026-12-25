---
tags: [scalar-field, complex, parametric, points, sliders, 2d]
order: 132
section: waves
see: [color-fields]
---

```json
{
  "view": { "x-range": [-10, 10], "y-range": [-6, 9], "aspect": 1 },
  "cells": [
    { "text": "# The swallowtail\n\nLight through a rippled window or a drop of water gathers along bright curves, which take only a few basic shapes. After the fold and the cusp of [the Pearcey integral](/examples/pearcey-integral) comes the swallowtail, two cusps joined by a curve that crosses itself. The picture is the brightness of the light around it. Drag either handle at a cusp, or the slider `g`, and the tail closes up and disappears." },
    { "value": "g := -4", "slider": { "min": -4.4, "max": 3 } },
    { "text": "A swallowtail lives in three dimensions, and `g` picks the slice you see. The wave at each point adds up every path `t`, with a phase that is a quintic:\n\n$$\\Psi(x, y) = \\int_{-\\infty}^{\\infty} e^{\\,i\\,(t^5 + g\\,t^3 + x\\,t^2 + y\\,t)}\\, dt.$$\n\nThe rays of geometric optics are the `t` where the derivative of the phase $f$ is zero. This is a quartic, with four real roots, two or none. The dashed curve is where two rays merge, $f' = f'' = 0$. Above it no ray arrives, and the light dies away. Below it there are two rays. Inside the tail there are four, and their interference makes the intricate pattern. For $g \\ge 0$ there is no tail, only a smooth edge." },
    { "value": "c := sqrt(max(-g, 0) / 10)" },
    { "text": "The integral is computed by a method of Dan Piponi's, from [dpiponi/caustics](https://github.com/dpiponi/caustics). Each `t` moves off the real line in the direction that makes the integrand smaller, to\n\n$$z = t + i\\tanh\\big(r\\,f'(t)\\big).$$\n\nOn this path the integrand dies away quickly, and a sum of 64 terms is enough." },
    { "value": "r := 0.005" },
    { "value": "N := 64" },
    { "value": "L := 2.8" },
    { "value": "T(k) := L * (2 * k + 1 - N) / N" },
    { "value": "D(t, a, b) := 5 * t^4 + 3 * g * t^2 + 2 * b * t + a" },
    { "value": "Z(t, a, b) := t + i * tanh(r * D(t, a, b))" },
    { "value": "F(w, a, b) := w^5 + g * w^3 + b * w^2 + a * w" },
    { "value": "G(t, a, b) := exp(i * F(Z(t, a, b), a, b)) * (1 + i * r * (20 * t^3 + 6 * g * t + 2 * b) / cosh(r * D(t, a, b))^2)" },
    { "value": "([1, -1] * 20 * c^3, -15 * c^4)", "display": { "point-color": "#333333" } },
    {
      "value": "{ (-10 * t^3 - 3 * g * t, 15 * t^4 + 3 * g * t^2) : -1.6 <= t <= 1.6 }",
      "display": {
        "line-color": "#ffffff",
        "line-dash": "dashed",
        "line-halo-width": 1,
        "line-halo-color": "#00000073"
      }
    },
    {
      "value": "abs(sum(G(T(k), y, x), k in 0..N-1)) * 2 * L / N",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, 0, 2.7), 'magma')",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    }
  ]
}
```
