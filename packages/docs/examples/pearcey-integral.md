---
tags: [scalar-field, complex, implicit, drawings, sliders, 2d]
order: 131
section: waves
see: [color-fields]
---

```json
{
  "view": { "x-range": [-10, 10], "y-range": [-12.5, 2.5], "aspect": 1 },
  "cells": [
    { "text": "# The Pearcey integral\n\nLight focused by a curved surface, like the bright line inside a coffee cup, gathers along a curve with a sharp tip, called a cusp. This plot shows the brightness of the light wave around the tip. There is a bright head just inside the cusp, and a lattice of spots behind it, where three waves cross. The dashed curve is where the rays of geometric optics pile up. Raise `rays` to see them." },
    { "value": "rays := 0", "slider": { "min": 0, "max": 0.6 } },
    { "text": "Each thin line is a ray. The one labeled by `t` is $4t^3 + 2yt + x = 0$, and all of them touch the cusp, $8y^3 + 27x^2 = 0$. Three rays pass through a point inside the cusp, and one through a point outside. The wave at $(x, y)$ adds up every path, each with its phase:\n\n$$P(x, y) = \\int_{-\\infty}^{\\infty} e^{\\,i\\,(t^4 + y\\,t^2 + x\\,t)}\\, dt.$$\n\nThis is Pearcey's integral, from his 1946 study of radar focused by a cusp. The rays are where the phase $f(t) = t^4 + yt^2 + xt$ stops changing. Paths near them add up, and the rest cancel." },
    { "value": "r := 0.01", "slider": { "min": 0, "max": 0.012 } },
    { "text": "The integral is hard to compute, because along the real line the integrand never gets smaller and only spins faster. The cell below uses a remedy described by Dan Piponi in [dpiponi/caustics](https://github.com/dpiponi/caustics). The integrand is analytic, so the path of integration can be moved off the real line without changing the answer. Each `t` moves to\n\n$$z = t + i\\,r\\,f'(t),$$\n\na small step in the direction in which $|e^{if}|$ falls fastest. On that path the integrand dies away everywhere but near the rays, and a sum of 64 terms is enough. Drag `r` to 0 to put the path back on the real line, and the same sum gives noise." },
    { "value": "N := 64" },
    { "value": "L := 3.6" },
    { "text": "`D` is $f'$, `Z` the moved path, `F` the phase, and `G` the integrand on the path times $dz/dt$." },
    { "value": "T(k) := L * (2 * k + 1 - N) / N" },
    { "value": "D(t, a, b) := 4 * t^3 + 2 * a * t + b" },
    { "value": "Z(t, a, b) := t + i * r * D(t, a, b)" },
    { "value": "F(w, a, b) := w^4 + a * w^2 + b * w" },
    { "value": "G(t, a, b) := exp(i * F(Z(t, a, b), a, b)) * (1 + i * r * (12 * t^2 + 2 * a))" },
    {
      "value": "8 * y^3 + 27 * x^2 = 0",
      "display": { "line-color": "#ffffff", "line-width": 1.5, "line-dash": "dashed", "line-opacity": 0.8 }
    },
    {
      "value": "{ segment((-4 * t^3 + 30 * t, -15), (-4 * t^3 - 10 * t, 5)) : t in -3..3..0.125 }",
      "display": { "line-color": "#ffffff", "line-width": 1, "line-opacity": "rays" }
    },
    {
      "value": "abs(sum(G(T(k), y, x), k in 0..N-1)) * 2 * L / N",
      "display": { "scalar-field-color": "colormap(normalize(@value, 0, 2.7), 'magma')", "scalar-field-contour-step": 0, "scalar-field-legend": false }
    }
  ]
}
```
