---
tags: [complex, 2d, domain-coloring, special-functions, sliders]
order: 111
section: complex
see: [complex-fields, drawings]
draft: true
---

```json
{
  "view": { "x-range": [-9, 9], "y-range": [-5, 5], "aspect": 1 },
  "cells": [
    {
      "text": "# The lattice of Jacobi's sn\n\nThe function $\\operatorname{sn}(z \\mid m)$ repeats in two directions at once, and here its phase is drawn as hue. The dashed rectangle is one period cell. It holds two zeros, where the hues meet in order, and two poles, where they meet the other way, and the rest of the plane is copies of it. Drag `m`, or the blue corner of the cell, to deform the lattice.\n\nThe periods are $4K$ along the real axis and $2iK'$ along the imaginary one. At $m = 0$ the imaginary period is infinite and $\\operatorname{sn}\\,z = \\sin z$. At $m = 1$ the real one is, and $\\operatorname{sn}\\,z = \\tanh z$. At $m = \\tfrac12$, $K$ and $K'$ are equal."
    },
    { "value": "m := 0.5", "slider": { "min": 0, "max": 1, "step": 0.01 } },
    {
      "value": "tex('\\operatorname{sn}(z \\mid ${m})', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-halo-width": 3
      }
    },
    {
      "text": "The quarter periods are complete elliptic integrals, $K = K(m)$ and $K' = K(1 - m)$."
    },
    { "value": "K := ellipk(m)" },
    { "value": "Kp := ellipk(1 - m)" },
    { "value": "(3 * K, 3 * Kp / 2)", "display": { "point-color": "#1f77b4" } },
    {
      "value": "tex('4K', (K, -Kp / 2))",
      "display": {
        "text-anchor": "top",
        "text-offset": [0, 6],
        "text-size": 16,
        "text-halo-width": 3
      }
    },
    {
      "value": "tex('2K^{\\prime}', (3 * K, Kp / 2))",
      "display": {
        "text-anchor": "left",
        "text-offset": [8, 0],
        "text-size": 16,
        "text-halo-width": 3
      }
    },
    {
      "value": "polygon((-K, -Kp / 2), (3 * K, -Kp / 2), (3 * K, 3 * Kp / 2), (-K, 3 * Kp / 2))",
      "display": {
        "polygon-fill-opacity": 0,
        "polygon-line-color": "#ffffff",
        "polygon-line-dash": "dashed"
      }
    },
    {
      "text": "Jacobi's functions invert the elliptic integral. The amplitude $\\phi = \\operatorname{am}(u \\mid m)$ is defined by $u = \\int_0^{\\phi} d\\theta / \\sqrt{1 - m\\sin^2\\theta}$, and $\\operatorname{sn} u = \\sin\\phi$. On the real axis $\\operatorname{sn}$ is a stretched sine, the swing of a pendulum, and its period $4K$ lengthens as the swing grows. Along the imaginary axis $\\operatorname{sn}(iy \\mid m) = i\\,\\operatorname{sc}(y \\mid 1-m)$, which is periodic in $y$ too.\n\nBy Liouville's theorem a function that is analytic everywhere and has two periods is constant, so $\\operatorname{sn}$ must have poles. Every elliptic function has as many poles as zeros in a period cell, and at least two of each."
    },
    { "value": "sn(z, m)" }
  ]
}
```
