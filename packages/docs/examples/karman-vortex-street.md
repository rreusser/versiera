---
tags: [complex, scalar-field, fluids, points, text, sliders, 2d]
order: 155.15
section: physics
see: [color-fields, points]
---

```json
{
  "view": { "x-range": [-0.6, 4.4], "y-range": [-1, 1], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    { "text": "# The von Kármán vortex street\n\nBehind a cylinder in a steady stream, eddies leave its two sides in turn and drift away in two staggered rows. You can see this in a stirred cup and in [clouds downwind of islands](https://en.wikipedia.org/wiki/K%C3%A1rm%C3%A1n_vortex_street). Here the upper row turns clockwise (blue) and the lower one anticlockwise (red), and the lines are streamlines. Drag the handles. The blue one sets the height of its row, and the red one the height and the stagger of its own.\n\nThe readout gives the growth rate of the fastest small disturbance. It is zero, so that the street can last, for only one shape, with stagger one half and $b/a = 0.281$. Here $a$ is the distance between eddies in a row and $b$ the distance between the rows." },
    {
      "value": "tex('b/a = ${h1 - h2}, \\ \\text{stagger } ${s}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-digits": 3,
        "text-halo-width": 4
      }
    },
    {
      "value": "tex('\\text{street speed } ${abs(V)}, \\ \\text{fastest growth } ${G}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 46],
        "text-size": 20,
        "text-digits": 3,
        "text-halo-width": 4
      }
    },
    { "value": "(x0, h1)", "display": { "point-color": "#1f77b4" } },
    { "value": "(x0 + s, h2)", "display": { "point-color": "#d62728" } },
    {
      "value": "{ (x0 + k, h1) : k in 1..8 }",
      "display": { "point-size": 9, "point-color": "#1f77b4", "point-draggable": false }
    },
    {
      "value": "{ (x0 + k + s, h2) : k in 1..8 }",
      "display": { "point-size": 9, "point-color": "#d62728", "point-draggable": false }
    },
    {
      "value": "circle((0, 0), R)",
      "display": { "circle-fill-color": "#5a5f69", "circle-fill-opacity": 1, "circle-line-color": "#2b2e33" }
    },
    { "text": "The flow adds the stream past a cylinder of radius $R$, $U(z + R^2/z)$, and nine pairs of vortices of circulation $\\Gamma = \\mp 1$, each $\\frac{\\Gamma}{2\\pi i} \\log(z - z_0)$. The streamlines are the level lines of\n\n$$\\psi = U\\left(y - \\frac{R^2 y}{x^2 + y^2}\\right) + \\frac{1}{2\\pi} \\sum_k \\Big( \\log|z - z_1 - k| - \\log|z - z_2 - k| \\Big).$$\n\nIn an endless street, each vortex moves with the velocity the others give it. That velocity is the same for all of them, so the street travels as a whole, against the stream that made it, at\n\n$$u - iv = -\\frac{i\\Gamma}{2a} \\cot \\frac{\\pi (z_1 - z_2)}{a}.$$" },
    { "value": "Z1 := h1 * i" },
    { "value": "Z2 := s + h2 * i" },
    { "value": "V := -i / 2 * cos(pi * (Z1 - Z2)) / sin(pi * (Z1 - Z2))" },
    { "value": "x0 := 1" },
    { "value": "U := 0.45" },
    { "value": "R := 0.3" },
    { "value": "core(u, c, k) := exp(-abs(u - c)^2 / (0.012 + 0.006 * k))" },
    { "value": "om(u) := sum(core(u, x0 + k + Z2, k) - core(u, x0 + k + Z1, k), k in 0..8)" },
    {
      "value": "U * (y - R^2 * y / (x^2 + y^2)) + sum(log(abs(z - (x0 + k + Z1))) - log(abs(z - (x0 + k + Z2))), k in 0..8) / (2 * pi)",
      "display": {
        "scalar-field-color": "colormap(0.5 + 0.42 * om(x + i * y), @diverging)",
        "scalar-field-opacity": 0.7,
        "scalar-field-adaptive": false,
        "scalar-field-contour-step": 0.05,
        "scalar-field-contour-color": "withAlpha(@foreground, 0.5)",
        "scalar-field-legend": false
      }
    },
    { "text": "Von Kármán asked in 1911 which arrangements could last (H. Lamb, *Hydrodynamics*, §156). Displace the vortices slightly, with a phase difference $\\theta$ from one vortex to the next. Each $\\theta$ gives a 4 by 4 linear system, and the cells below compute its growth rates from two 2 by 2 blocks. A symmetric street, with stagger 0, is always unstable. A staggered one is unstable unless $\\cosh^2(\\pi b/a) = 2$, that is\n\n$$\\frac{b}{a} = \\frac{1}{\\pi} \\operatorname{arccosh} \\sqrt{2} \\approx 0.2806.$$" },
    { "value": "Eq(u) := exp(2 * pi * i * u)" },
    { "value": "Lat(u, t) := 2 * pi * exp(i * t * u) * (t * (Eq(u) - 1) - 2 * pi * Eq(u)) / (Eq(u) - 1)^2" },
    { "value": "dd := Z1 - Z2" },
    { "value": "db := conj(dd)" },
    { "value": "cc := i / (2 * pi)" },
    { "value": "F(t) := t * (2 * pi - t) / 2" },
    { "value": "M(u, t) := cc * (Lat(u, 0) - F(t), -Lat(u, t), Lat(u, 2 * pi - t), F(t) - Lat(u, 0))" },
    { "value": "tr((p11, p12, p21, p22), (q11, q12, q21, q22)) := p11 * q11 + p12 * q21 + p21 * q12 + p22 * q22" },
    { "value": "det((a11, a12, a21, a22)) := a11 * a22 - a12 * a21" },
    { "value": "rate(T, D) := max(abs(re(sqrt(T / 2 + sqrt(T^2 / 4 - D)))), abs(re(sqrt(T / 2 - sqrt(T^2 / 4 - D)))))" },
    { "value": "grow(t) := rate(tr(-M(db, t), M(dd, t)), det(M(db, t)) * det(M(dd, t)))" },
    { "value": "G := max([ grow(k * pi / 64) : k in 1..64 ])" },
    { "text": "The speed and the spacing are exact for two endless rows of point vortices in a fluid without friction. The rest is a sketch. The street starts abruptly behind the cylinder, and the cylinder's flow ignores the eddies. Real eddies have cores of some size, and the special spacing then depends on it (Saffman, *Vortex Dynamics*, ch. 7)." },
    { "value": "h1 := 0.2", "slider": { "min": 0.02, "max": 1 } },
    { "value": "h2 := -0.2", "slider": { "min": -1, "max": -0.02 } },
    { "value": "s := 0.5", "slider": { "min": 0, "max": 1 } }
  ]
}
```
