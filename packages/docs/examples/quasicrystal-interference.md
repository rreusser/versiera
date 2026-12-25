---
tags: [scalar-field, sums, tex, points, sliders, 2d]
order: 128
section: waves
see: [color-fields, drawings]
---

```json
{
  "view": { "x-range": [-15, 24], "y-range": [-15, 15], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    { "text": "# Quasicrystals from interfering plane waves\n\nThis is the sum of `n` plane waves of one wavelength, with directions spaced evenly around the circle. With three, four or six waves the pattern repeats when shifted, like a crystal. With any other number it never repeats, yet the same motifs recur everywhere. Such a pattern is called a quasicrystal. Change `n`, and zoom out to see how far the order reaches." },
    { "value": "n := 5", "slider": { "min": 3, "max": 12, "step": 1 } },
    { "text": "The green arrows are the wave vectors $\\mathbf k_j = k\\,(\\cos\\tfrac{2\\pi j}{n}, \\sin\\tfrac{2\\pi j}{n})$, and the field is\n\n$$Q(\\mathbf r) = \\sum_{j=0}^{n-1} \\cos(\\mathbf k_j\\cdot\\mathbf r + \\alpha_j).$$\n\nWith all phases 0 every wave has a crest at the origin, so the sum reaches its largest value $n$ there. The picture has $n$-fold symmetry about that point for even $n$, and $2n$-fold for odd $n$, because a cosine looks the same from both ends. Five waves make a ten-fold pattern." },
    { "value": "k := 2" },
    { "value": "a(j) := 2 * pi * j / n" },
    { "value": "dir(j) := (cos(a(j)), sin(a(j)))" },
    { "value": "C := (19.5, 7)" },
    { "value": "U := (19.5, -7)" },
    { "value": "U + 3 * (ph1, ph2) / pi", "display": { "point-color": "#e76f51" } },
    {
      "value": "[tex('\\mathbf k_j', C + (0, 3.3)), tex('\\text{phason}', U + (0, 3.3))]",
      "display": { "text-anchor": "bottom", "text-size": 16 }
    },
    {
      "value": "{ segment(C, C + 3 * dir(j)) : j in 0..n-1 }",
      "display": { "line-head": "end", "line-color": "#2a9d8f", "line-width": 1.5, "line-head-size": 8 }
    },
    {
      "value": "{ C - 3 * dir(j) : j in 0..n-1 }",
      "display": { "point-size": 6, "point-color": "#2a9d8f", "point-draggable": false }
    },
    { "text": "A pattern repeats only when all its wave vectors are whole-number combinations of two of them. Read as complex numbers, the $\\mathbf k_j$ are $k$ times the powers of $\\zeta = e^{2\\pi i/n}$. The whole-number combinations of those powers span a space of dimension $\\varphi(n)$, Euler's totient, which is 2 only for $n = 3, 4, 6$. This is the crystallographic restriction.\n\nFor $n = 5$ or $8$ the dimension is 4, and for $n = 7$ or $9$ it is 6. The pattern is then a slice through a crystal in that many dimensions." },
    { "text": "Drag the orange handle to shift the slice across the extra dimensions. This is called a phason. It shifts the phases by\n\n$$\\alpha_j = u_1\\cos(m\\,\\tfrac{2\\pi j}{n}) + u_2\\sin(m\\,\\tfrac{2\\pi j}{n}),$$\n\nwhere $m$ is the smallest whole number above 1 with no factor in common with $n$. Replacing $\\zeta$ by $\\zeta^m$ keeps every whole-number relation between the $\\mathbf k_j$, so the result is another slice of the same crystal. Motifs flip and rearrange, but every patch of the new pattern appears somewhere in the old one. For $n = 3, 4, 6$, $\\zeta^m = \\bar\\zeta$, and the handle only slides the pattern along." },
    { "value": "m := if(n % 2 == 1, 2, if(n % 3 == 0, 5, 3))" },
    { "value": "Q(p, q) := sum(cos(k * (cos(a(j)) * p + sin(a(j)) * q) + ph1 * cos(m * a(j)) + ph2 * sin(m * a(j))), j in 0..n-1)" },
    {
      "value": "polygon(U + 3 * [(-1, -1), (1, -1), (1, 1), (-1, 1)])",
      "display": { "polygon-fill-opacity": 0, "polygon-line-color": "#8a8a8a", "polygon-line-width": 1.5 }
    },
    {
      "value": "Q(x, y)",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -0.4 * n, n), 'magma')",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false,
        "omit": "x > 15"
      }
    },
    { "text": "At `n = 5` look for the bright ten-fold rosette at the origin, and for smaller rosettes, rings and stars that come back again and again but never on a grid. The pattern is roughly similar to itself when scaled by the golden ratio, as a Penrose tiling is.\n\nA crystal's diffraction pattern shows its plane waves as sharp spots ([X-ray diffraction](/examples/crystal-diffraction)). In 1982 Dan Shechtman saw sharp spots in a ten-fold pattern from a rapidly cooled alloy ([Shechtman et al., 1984](https://doi.org/10.1103/PhysRevLett.53.1951)). No crystal can have that symmetry." },
    { "value": "ph1 := 0", "slider": { "min": -3.1416, "max": 3.1416 } },
    { "value": "ph2 := 0", "slider": { "min": -3.1416, "max": 3.1416 } }
  ]
}
```
