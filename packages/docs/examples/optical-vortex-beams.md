---
tags: [complex, domain-coloring, points, sliders, 2d]
order: 127
section: waves
see: [complex-fields, view, points]
draft: true
---

```json
{
  "view": { "x-range": [-4, 4], "y-range": [-3, 3], "aspect": 1, "complex": "xi" },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# Optical vortices in a Laguerre–Gauss beam\n\nThis is a slice across a laser beam, seen looking straight down it. Brightness is the strength of the light, and hue is its phase. Where all the hues meet, the phase has no value and the light is zero. Such a dark point is an optical vortex, and its charge is the number of times the hues go around it. Drag the red handle outward to spread the vortices. Drag it up or down to move the slice along the beam, and the polygon of vortices turns.\n\nIn this beam the phase winds around the center, so the wavefronts form a corkscrew instead of flat sheets. The pure beam, the doughnut mode $\\mathrm{LG}_{0,\\ell}$, has one vortex of charge $\\ell$ in the middle. Mix in a little of a plain beam and it splits into $\\ell$ vortices of charge 1, at the corners of a regular polygon. Step `l` to change the twist. The dotted circle is the width of the beam, and `z` is measured from the focus in Rayleigh ranges, the distance over which the beam stays narrow. The hues turn as the light oscillates, and unticking `animate` holds them still."
    },
    { "value": "l := 3", "slider": { "min": 1, "max": 6, "step": 1 } },
    { "value": "z := 0", "slider": { "min": -3, "max": 3 } },
    { "value": "animate := true", "checkbox": true },
    { "value": "wt := if(animate, mod(2 * @time, 2 * pi), 0)" },
    {
      "text": "Lengths are in units of the waist $w_0$, the position is the complex number $\\xi = x + iy$, and $q = 1 + i z/z_R$. The Laguerre–Gauss modes keep their shape as they travel and only grow with the beam radius $w = w_0\\sqrt{1 + z^2/z_R^2}$. With no radial nodes, a mode is\n\n$$\\mathrm{LG}_{0,\\ell} = \\frac{1}{q}\\,e^{-|\\xi|^2/q}\\,\\frac{1}{\\sqrt{\\ell!}}\\Big(\\frac{\\sqrt2\\,\\xi}{q}\\Big)^{\\ell}$$\n\nup to a constant. The plot draws $\\mathrm{LG}_{0,\\ell} - a\\,\\mathrm{LG}_{0,0}$, with $a = (\\sqrt2\\, r_0)^\\ell / \\sqrt{\\ell!}$ set by `r0`. That is proportional to $\\xi^\\ell - (q r_0)^\\ell$, so the vortices are at\n\n$$\\xi_k = q\\, r_0\\, e^{2\\pi i k/\\ell}, \\qquad k = 0, \\dots, \\ell - 1.$$\n\nMultiplying by $q$ scales by $w$ and turns by the Gouy phase $\\psi = \\arctan(z/z_R)$. As $z$ grows each vortex moves along a straight line, drawn dashed. In three dimensions the dark threads are straight lines that rule a hyperboloid."
    },
    { "value": "q := 1 + z * i" },
    { "value": "w := sqrt(1 + z^2)" },
    {
      "value": "tex('z / z_R = ${z}, \\quad \\psi = ${atan(z) * 180 / pi}^\\circ', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-digits": 3,
        "text-color": "@foreground",
        "text-halo-color": "@background"
      }
    },
    { "value": "(r0, r0 * z)", "display": { "point-color": "#e63946" } },
    {
      "value": "{ r0 * q * exp(2 * pi * i * k / l) : k in 1..5, k < l }",
      "display": { "point-size": 8, "point-color": "@foreground", "point-draggable": false }
    },
    {
      "value": "{ r0 * (1 + s * i) * exp(2 * pi * i * k / l) : k in 0..5, k < l, -3 <= s <= 3 }",
      "display": {
        "line-color": "@foreground",
        "line-width": 1.2,
        "line-dash": "dashed",
        "line-opacity": 0.6
      }
    },
    {
      "value": "circle((0, 0), w)",
      "display": {
        "circle-line-color": "@foreground",
        "circle-line-width": 1,
        "circle-line-dash": "dotted",
        "circle-opacity": 0.5
      }
    },
    {
      "value": "exp(-i * wt) * exp(-abs(xi)^2 / q) / q * ((sqrt(2) * xi / q)^l - (sqrt(2) * r0)^l) / sqrt(factorial(l))",
      "display": {
        "complex-field-color": "interpolateOklab(@background, colormap(fract(arg(@value) / (2 * pi)), @cyclic), normalize(abs(@value)))",
        "complex-field-shading-strength": 0,
        "complex-field-zero-fade-strength": 0,
        "complex-field-pole-fade-strength": 0,
        "complex-field-mag-contour-opacity": 0,
        "complex-field-phase-contour-opacity": 0
      }
    },
    {
      "text": "Set `r0` to 0 for the pure doughnut. The hues go around the dark center $\\ell$ times, and the beam carries an orbital angular momentum of $\\ell\\hbar$ per photon ([Allen et al., 1992](https://doi.org/10.1103/PhysRevA.45.8185)). Any amount of the plain beam breaks that vortex into $\\ell$ of charge 1. The total charge is conserved, and a loop around the whole beam still sees the hues go around $\\ell$ times.\n\nSweep `z` from $-3$ to $3$ and the polygon turns by $2\\arctan 3 \\approx 143^\\circ$. [A Gaussian beam through its focus](/examples/gaussian-beam) shows a beam from the side."
    },
    { "value": "r0 := 0.5", "slider": { "min": 0, "max": 1.5 } }
  ]
}
```
