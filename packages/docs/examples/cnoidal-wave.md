---
tags: [explicit, special-functions, sliders, 2d]
order: 110
section: waves
see: [display, drawings]
draft: true
---

```json
{
  "view": { "x-range": [-3.2, 3.2], "y-range": [-0.3, 1.35] },
  "cells": [
    {
      "text": "# Cnoidal waves, from a sinusoid to solitons\n\nThis is the shape of a steady train of waves on shallow water. Drag `p` to raise the elliptic parameter $m = 1 - 10^{-p}$ from 0 to almost 1. At $m = 0$ the wave is the gray sinusoid, the shape of a wave of small height. As $m \\to 1$ its crests narrow into solitary humps, the dashed $\\operatorname{sech}^2$ curve, and its troughs flatten between them."
    },
    { "value": "p := 2", "slider": { "min": 0, "max": 10, "step": 0.5 } },
    {
      "text": "Waves that are long compared with the depth obey the Korteweg–de Vries equation, $u_t + 6uu_x + u_{xxx} = 0$. The nonlinear term $6uu_x$ steepens the wave and the dispersion $u_{xxx}$ spreads it, and in a steady wave the two balance. Its periodic traveling waves are Jacobi elliptic functions:\n\n$$u = u_2 + H \\operatorname{cn}^2\\!\\big(\\kappa (x - ct) \\mid m\\big), \\qquad H = 2m\\kappa^2 .$$\n\nKorteweg and de Vries called them *cnoidal* waves, after $\\operatorname{cn}$."
    },
    { "value": "m := 1 - 10 ** (-p)" },
    { "value": "K := ellipk(m)" },
    {
      "text": "The plot shows $(u - u_2)/H$, with $\\kappa = K(m)$ so that the wavelength is always 2. For small $m$, $\\operatorname{cn}\\,u \\approx \\cos u$ and $K \\to \\pi/2$, and the wave is $\\cos^2(\\pi x / 2)$. As $m \\to 1$, $K(m) \\approx \\ln(4/\\sqrt{1-m})$ grows without bound and $\\operatorname{cn}$ tends to $\\operatorname{sech}$. Each crest becomes Russell's solitary wave, $\\operatorname{sech}^2(Kx)$, and the gap to the next crest is many crest-widths long."
    },
    {
      "value": "tex('m = 1 - 10^{-${p}}, \\quad K(m) = ${K}', view(0, 1))",
      "display": { "text-anchor": "top-left", "text-offset": [12, 12], "text-size": 20 }
    },
    {
      "value": "y = cos(pi * x / 2) ** 2",
      "display": { "line-color": "#8a8a8a", "line-opacity": 0.8 }
    },
    {
      "value": "y = sech(K * x) ** 2",
      "display": { "line-color": "#e76f51", "line-dash": "dashed" }
    },
    { "value": "y = cn(K * x, m) ** 2", "display": { "line-width": 3 } }
  ]
}
```
