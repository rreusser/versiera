---
tags: [complex, domain-coloring, statistical-mechanics, sets, points, text, sliders, 2d]
order: 105.5
section: complex
see: [points, complex-fields]
draft: true
---

```json
{
  "view": { "x-range": [-2.1, 2.1], "y-range": [-1.45, 1.45], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# Lee–Yang zeros\n\nThe color is the partition function of a ring of `N` Ising spins, over the complex fugacity $z = e^{-2\\beta h}$ of the magnetic field. Its zeros, the white points, all lie on the unit circle. Raise `N` to crowd them together. Raise the coupling `K`, which lowers the temperature, or drag the red handles, and they close in on $z = 1$, which is zero field.\n\nA phase transition is a place where the free energy stops being analytic, but the partition function of a finite system is a sum of exponentials and is analytic everywhere. Lee and Yang showed where the singularity comes from. For a finite system the zeros never touch the real axis, and a transition happens where they close in on it as the system grows."
    },
    { "value": "N := 12", "slider": { "min": 2, "max": 40, "step": 1 } },
    { "value": "K := 0.6", "slider": { "min": 0.02, "max": 2 } },
    {
      "text": "Each spin $s_j = \\pm 1$ couples to its neighbors with strength $J$ and to the field $h$. With $K = \\beta J$ and $H = \\beta h$, the sum over the $2^N$ states of the ring is the trace of the $N$th power of the transfer matrix,\n\n$$Z = e^{N(K + H)} \\left(\\mu_+^N + \\mu_-^N\\right), \\qquad \\mu_\\pm = \\frac{1 + z \\pm \\sqrt{(1 - z)^2 + 4 e^{-4K} z}}{2}.$$\n\nThe plot draws $\\mu_+^N + \\mu_-^N$, which is a polynomial of degree $N$ in $z$."
    },
    { "value": "c := exp(-4 * K)" },
    { "value": "mu(w, s) := (1 + w + s * sqrt((1 - w)^2 + 4 * c * w)) / 2" },
    { "value": "Zr(w) := mu(w, 1)^N + mu(w, -1)^N" },
    {
      "text": "On the unit circle, $z = e^{i\\theta}$, $Z$ vanishes where the phases of the two eigenvalues differ by an odd multiple of $\\pi/N$. That puts all $N$ zeros on the circle and leaves a gap around $z = 1$ of half-angle $\\theta_0$, at the red handles:\n\n$$\\cos\\frac{\\theta_k}{2} = \\sqrt{1 - e^{-4K}}\\, \\cos\\frac{(2k + 1)\\pi}{2N}, \\qquad \\sin\\frac{\\theta_0}{2} = e^{-2K}.$$\n\nThis is the 1-D case of the Lee–Yang circle theorem (1952). For every ferromagnetic Ising model, on any lattice in any dimension, the zeros in $z$ lie on the unit circle."
    },
    { "value": "th(k) := 2 * acos(sqrt(1 - c) * cos((2 * k + 1) * pi / (2 * N)))" },
    { "value": "th0 := 2 * asin(exp(-2 * K))" },
    { "value": "[exp(i * th0), exp(-i * th0)]", "display": { "point-color": "#e63946" } },
    {
      "value": "{ exp(i * th(k)) : k in 0..N - 1 }",
      "display": { "point-size": 7, "point-color": "#ffffff", "point-draggable": false }
    },
    {
      "value": "text('gap edge  ${th0 * 180 / pi}°     nearest zero  ${th(0) * 180 / pi}°', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 16,
        "text-digits": 3,
        "text-halo-width": 3
      }
    },
    {
      "text": "As $N$ grows, the zeros nearest the real axis close in on the edge of the gap and never pass it. So the 1-D Ising model has no phase transition above zero temperature. In two dimensions the gap closes at Onsager's critical temperature.\n\nThe white curve outside the circle is the density of zeros as $N \\to \\infty$,\n\n$$\\rho(\\theta) = \\frac{1}{2\\pi} \\frac{\\sin(\\theta/2)}{\\sqrt{\\sin^2(\\theta/2) - \\sin^2(\\theta_0/2)}}.$$\n\nIt diverges at the edge as an inverse square root. This is the Yang–Lee edge singularity, here with exponent $\\sigma = -\\tfrac12$."
    },
    { "value": "rho(s) := sin(s / 2) / sqrt(max(sin(s / 2)^2 - sin(th0 / 2)^2, 0.0001))" },
    { "value": "s1 := 2 * asin(clamp(3 * sin(th0 / 2) / sqrt(8), 0, 1))" },
    {
      "value": "{ (1 + 0.2 * rho(s)) * exp(i * s) : s1 <= s <= 2 * pi - s1 }",
      "display": { "line-color": "#ffffff", "line-width": 1.5, "line-opacity": 0.85 }
    },
    {
      "value": "{ exp(i * s) : -th0 <= s <= th0 }",
      "display": { "line-color": "#e63946", "line-width": 4 }
    },
    {
      "value": "circle((0, 0), 1)",
      "display": {
        "circle-line-color": "#ffffff",
        "circle-line-width": 1.5,
        "circle-opacity": 0.75
      }
    },
    { "value": "Zr(z)" },
    {
      "text": "Fisher showed that the edge is a critical point of its own. The zeros have since been measured, from the coherence of a single probe spin coupled to a bath of spins.\n\nSources: T. D. Lee and C. N. Yang, [Phys. Rev. 87, 410](https://doi.org/10.1103/PhysRev.87.410) (1952); M. E. Fisher, [Phys. Rev. Lett. 40, 1610](https://doi.org/10.1103/PhysRevLett.40.1610) (1978); X. Peng et al., [Phys. Rev. Lett. 114, 010601](https://doi.org/10.1103/PhysRevLett.114.010601) (2015)."
    }
  ]
}
```
