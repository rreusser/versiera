---
tags: [explicit, drawings, tex, points, special-functions, sliders, 2d]
order: 110.5
section: physics
see: [drawings, omit]
---

```json
{
  "view": { "x-range": [-0.8, 13], "y-range": [-0.6, 12.6] },
  "style": { "grid-major-visible": false },
  "cells": [
    { "text": "# A quantum ball bouncing on a mirror\n\nThe blue curve is a quantum particle bouncing on a mirror under gravity. It is the `n`th stationary state, drawn on its own energy level. The height above the mirror runs across, and the gray diagonal is the potential energy $mgz$. The faint lines are the first eight levels, each ending at the height a classical ball of that energy would just reach. Slide `n`, or drag the blue turning point along the diagonal, to climb the ladder." },
    { "value": "n := 3", "slider": { "min": 1, "max": 8, "step": 1 } },
    { "text": "Measured in the length $\\ell = (\\hbar^2 / 2m^2 g)^{1/3}$ and the energy $mg\\ell$, Schrödinger's equation above the mirror is $\\psi''(x) = (x - E)\\,\\psi(x)$, which is Airy's equation shifted by $E$. Only $\\operatorname{Ai}(x - E)$ dies away high above the mirror. The wave must vanish at the mirror, so $\\operatorname{Ai}(-E) = 0$. The levels are therefore the zeros of $\\operatorname{Ai}$ turned positive, $E_n = 2.338, 4.088, 5.521, \\ldots$, and they crowd together as they rise. `airyaizero(k)` is the `k`th zero." },
    { "value": "E(k) := -airyaizero(k)" },
    { "text": "Below the turning point, where $E > x$, the wave oscillates with $n - 1$ nodes, and its wavelength stretches as the kinetic energy $E - x$ falls. A classical ball would turn back at that point. The wave continues past it and decays, which is tunneling." },
    {
      "value": "tex('\\psi_{${n}}(x) = \\operatorname{Ai}(x - E_{${n}})', view(1, 0))",
      "display": { "text-anchor": "bottom-right", "text-offset": [-18, -37], "text-size": 20 }
    },
    { "value": "(E(n), E(n))", "display": { "point-color": "#1f77b4" } },
    {
      "value": "y = E(n) + 1.3 * airyai(x - E(n))",
      "display": { "line-color": "#1f77b4", "line-width": 3, "omit": "x < 0" }
    },
    {
      "value": "{ segment((0, E(k)), (E(k), E(k))) : k in 1..8 }",
      "display": { "line-color": "#8a8a8a", "line-width": 1, "line-opacity": 0.6 }
    },
    { "value": "y = x", "display": { "line-color": "#8a8a8a", "line-width": 2.5, "omit": "x < 0" } },
    {
      "value": "polygon((-2, -2), (0, -2), (0, 14), (-2, 14))",
      "display": {
        "polygon-line-width": 0,
        "polygon-fill-color": "#8a8a8a",
        "polygon-opacity": 0.35
      }
    },
    { "text": "For a neutron $\\ell \\approx 5.9\\,\\mu\\mathrm{m}$, so the ground state reaches about $14\\,\\mu\\mathrm{m}$ high. Nesvizhevsky and colleagues saw these levels in 2002 at the Institut Laue–Langevin. Slow neutrons passing between a mirror and an absorber almost never got through until the gap was wider than the first state." }
  ]
}
```
