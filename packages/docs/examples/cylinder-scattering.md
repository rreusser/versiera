---
tags: [2d, scalar-field, heatmap, special-functions, sliders, animation]
order: 122
section: waves
see: [color-fields]
draft: true
---

```json
{
  "view": { "x-range": [-6, 10], "y-range": [-7.4, 7.4], "aspect": 1 },
  "cells": [
    {
      "text": "# A wave scattered by a cylinder\n\nA sound wave comes in from the left and meets a long cylinder, seen end on. The color is the pressure, warm above the ambient level and blue below. In front of the cylinder the incident and reflected waves cross into a standing pattern. Behind it is a shadow, partly filled by waves that bend round. Drag `ka`, the cylinder's circumference in wavelengths, and tick `hard` to make the surface rigid.\n\n- At large `ka` the shadow is clear. Waves creep round the back from both edges and meet on the axis, where they make a bright line down the middle of the shadow. It is the two-dimensional form of the Arago spot.\n- At small `ka` the two surfaces differ. A rigid cylinder much thinner than the wavelength barely disturbs the wave. A soft one, which holds the pressure at zero, still scatters strongly."
    },
    { "value": "ka := 3", "slider": { "min": 0.5, "max": 5 } },
    { "value": "hard := false", "checkbox": true },
    {
      "text": "A wave of one frequency, $\\operatorname{Re}\\,u\\,e^{-i\\omega t}$, obeys Helmholtz's equation $\\nabla^2 u + k^2 u = 0$. Lengths are in units of the radius, so $k = ka$. In polar coordinates the incoming plane wave is a sum of Bessel functions (the Jacobi–Anger expansion):\n\n$$e^{ikx} = \\sum_{n=0}^{\\infty} \\varepsilon_n\\, i^n J_n(kr) \\cos n\\theta, \\qquad \\varepsilon_0 = 1,\\ \\varepsilon_n = 2.$$\n\nThe scattered wave carries energy away, so it is built from the Hankel function $H^{(1)}_n = J_n + iY_n$, which far out is an outgoing cylindrical wave. On the surface the pressure is zero if it is soft, and the slope $\\partial u / \\partial r$ is zero if it is rigid. Each term meets that condition on its own:\n\n$$u_s = -\\sum_{n=0}^{\\infty} \\varepsilon_n\\, i^n\\, c_n\\, H^{(1)}_n(kr) \\cos n\\theta, \\qquad c_n = \\frac{J_n(ka)}{H^{(1)}_n(ka)} \\ \\text{(soft)}, \\quad c_n = \\frac{J_n'(ka)}{H^{(1)\\prime}_n(ka)} \\ \\text{(rigid)}.$$"
    },
    {
      "text": "Both coefficients are $c_n = \\operatorname{Re} E_n / E_n$, with $E_n = H^{(1)}_n(ka)$ for the soft surface and $E_n = ka\\,H^{(1)\\prime}_n(ka)$ for the rigid one."
    },
    { "value": "edge(below, at, n) := if(hard, ka * below - n * at, at)" },
    { "value": "E(n) := edge(hankel1(n - 1, ka), hankel1(n, ka), n)" },
    {
      "text": "A few terms are enough. Term $n$ is a ray that passes the center at a distance $n/k$, and once that is more than the radius the ray misses the cylinder."
    },
    { "value": "N := ceil(ka) + 3" },
    {
      "value": "scattered(r, t) := -sum((1 + sign(n)) * i^n * re(E(n)) / E(n) * hankel1(n, ka * r) * cos(n * t), n in 0..N)"
    },
    { "value": "total(z) := exp(i * ka * re(z)) + scattered(max(abs(z), 1), arg(z))" },
    {
      "value": "circle((0, 0), 1)",
      "display": {
        "circle-line-color": "withAlpha(@foreground, 0.5)",
        "circle-fill-color": "#ffffff1a",
        "circle-fill-opacity": 1
      }
    },
    {
      "value": "if(abs(z) < 1, 0, re(total(z) * exp(-2 * i * @time)))",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -2, 2), @diverging)",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    {
      "text": "For a thin cylinder the rigid coefficients shrink like $(ka)^2$, while the soft $c_0$ falls off only like $1/\\ln ka$. A thin wire held at zero pressure pins the whole wave to zero along it.\n\nIn front of the cylinder, the path difference $r - x$ between the two waves is constant along parabolas with the cylinder at the focus. The swing of the pressure rises and falls from one parabola to the next."
    }
  ]
}
```
