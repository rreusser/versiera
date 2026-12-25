---
tags: [scalar-field, complex, special-functions, points, sliders, editable, 2d]
order: 117
section: waves
see: [color-fields]
---

```json
{
  "view": { "x-range": [-10, 10], "y-range": [-10, 10], "aspect": 1 },
  "cells": [
    { "text": "# A quantum corral\n\nA quantum corral is a ring of iron atoms, placed one by one on a copper surface with the tip of a scanning tunnelling microscope. Here an electron wave spreads from the source, the colored handle, and each of the 48 atoms scatters part of it. The color is how strongly the waves add up. Drag the source and watch a second focus form on the far side of the center. Drag the gray handle to resize the ring, or set `tip` to 1 to see the picture the microscope takes." },
    { "value": "tip := 0", "slider": { "min": 0, "max": 1, "step": 1 } },
    { "text": "Lengths are in nanometres. A wave of wavenumber `k` spreading from a point on a surface is a Hankel function, $H_0^{(1)}(k\\,|\\mathbf r - \\mathbf r_0|)$. Each atom at $\\mathbf r_j$ sends out a wave of its own, in proportion to the wave that reaches it and to a number $a$ that says how strongly it scatters. Adding up all of them once,\n\n$$\\psi(\\mathbf r) = H_0^{(1)}(k\\,|\\mathbf r - \\mathbf r_0|) + a\\sum_{j=0}^{N-1} H_0^{(1)}(k\\,|\\mathbf r_j - \\mathbf r_0|)\\,H_0^{(1)}(k\\,|\\mathbf r - \\mathbf r_j|),$$\n\nand the picture is $|\\psi|^2$. For a phase shift $\\delta$, $a = (e^{2i\\delta} - 1)/2$. Heller, Crommie, Lutz and Eigler found in 1994 that the iron atoms act nearly as \"black dots\" that absorb what they do not scatter, $\\delta \\to i\\infty$, so $a = -\\tfrac12$." },
    { "value": "a := -1 / 2" },
    { "value": "atom(j) := rho * exp(2 * pi * i * j / N)" },
    { "value": "wave(r) := hankel1(0, k * r)" },
    { "value": "psi(p) := wave(abs(p - source)) + a * sum(wave(abs(atom(j) - source)) * wave(abs(p - atom(j))), j in 0..N - 1)" },
    { "text": "The microscope's tip is both the source and the detector. It measures the local density of states, which is how easily an electron can be put in or taken out right under it. That depends on the wave that leaves the tip, scatters and comes back to it. Relative to the bare surface's $D_0$ it is\n\n$$\\frac{D(\\mathbf r)}{D_0} = 1 + \\operatorname{Re}\\Big(a\\sum_{j} H_0^{(1)}(k\\,|\\mathbf r - \\mathbf r_j|)^2\\Big),$$\n\nwhich gives the rings of the famous picture. The center is brightest when $J_0(k\\rho) = 0$, when the ring of radius $\\rho$ sits on a node of the disc's own mode, as on [a drum](/examples/bessel-drum). The corral of 1993 had radius 7.13 nm, and electrons at the Fermi level of copper's surface have $k = 2.1$ per nm. So $k\\rho = 15.0$, next to the fifth zero of $J_0$, 14.93." },
    { "value": "ldos(p) := 1 + re(a * sum(wave(abs(p - atom(j)))^2, j in 0..N - 1))" },
    { "value": "{ atom(j) : j in 0..N - 1 }", "display": { "point-color": "#9a9a9a", "point-draggable": false } },
    { "value": "(rho, 0)", "display": { "point-color": "#9a9a9a" } },
    { "value": "source" },
    {
      "value": "if(tip > 0.5, ldos(z) - 0.4, abs(psi(z))^2 / 0.4)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, 0, 1), 'inferno')",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    { "text": "The atoms stand closer together than half a wavelength, so the ring is nearly a wall, and less than half of the source's intensity gets through. Lower `N` and the wall leaks. The second focus inside is a cousin of the quantum mirage, where an atom at one focus of an elliptical corral appears at the other.\n\nThe plot counts each atom's scattering once. In the full answer the waves also bounce from atom to atom, but the first bounce already gives the pattern." },
    { "value": "k := 2.1", "slider": { "min": 0.5, "max": 3 } },
    { "value": "N := 48", "slider": { "min": 3, "max": 60, "step": 1 } },
    { "value": "rho := 7.13", "slider": { "min": 2, "max": 9.5 } },
    { "value": "source := 2 + i", "editable": true }
  ]
}
```
