---
tags: [complex, parametric, points, text, sliders, 2d]
order: 215
section: complex
see: [points]
draft: true
---

```json
{
  "view": { "x-range": [-1.8, 1.8], "y-range": [-1.2, 1.2], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# The Smith chart\n\nA transmission line ends in a load, which reflects part of each wave back. The Smith chart shows every passive load as a point in the unit disc, its reflection coefficient. The gray circles are the lines of constant resistance and constant reactance. Drag the blue point to change the load, and `l` to change the length of line in front of it, in wavelengths. The orange point is the impedance seen at the line's input, and it moves around the dashed circle as the line gets longer."
    },
    { "value": "l := 0.05", "slider": { "min": 0, "max": 0.5 } },
    {
      "text": "Impedances are in units of the line's own impedance, so a load $z = r + ix$ with $z = 1$ absorbs everything. The reflected wave is $\\Gamma$ times the incident one, with\n\n$$\\Gamma = \\frac{z - 1}{z + 1}.$$\n\nThis is [a Möbius transformation](/examples/mobius-transformation). It sends the loads that absorb power, $r \\ge 0$, onto the disc $|\\Gamma| \\le 1$. The matched load $z = 1$ goes to the center, a short circuit to $-1$ and an open circuit to $+1$."
    },
    { "value": "G(z) := (z - 1) / (z + 1)" },
    { "value": "zL := rL + xL * i" },
    { "value": "GL := G(zL)" },
    { "value": "GL", "display": { "point-color": "#3a86ff" } },
    {
      "text": "The wave runs along the line to the load and back, so at distance $l$ in front of the load the reflection is\n\n$$\\Gamma_{\\text{in}} = \\Gamma_L\\, e^{-4\\pi i l}.$$\n\nIt has the same size and is turned clockwise. The input impedance moves on the dashed circle $|\\Gamma| = \\rho$ and comes back after half a wavelength. A quarter wavelength turns it halfway around, $\\Gamma \\to -\\Gamma$, which changes $z$ to $1/z$. This is the quarter-wave transformer."
    },
    { "value": "rho := abs(GL)" },
    { "value": "Gin := GL * exp(-4 * pi * l * i)" },
    { "value": "zin := (1 + Gin) / (1 - Gin)" },
    {
      "value": "Gin",
      "display": { "point-size": 11, "point-color": "#e76f51", "point-draggable": false }
    },
    {
      "value": "circle((0, 0), rho)",
      "display": {
        "circle-line-color": "#e76f51",
        "circle-line-width": 1.5,
        "circle-line-dash": "dashed"
      }
    },
    {
      "value": "{ GL * exp(-4 * pi * s * i) : 0 <= s <= l }",
      "display": { "line-color": "#e76f51", "line-width": 3.5 }
    },
    {
      "text": "The chart is used to match a load to its line. The dashed circle meets the teal circle $r = 1$ at the two teal points, $\\Gamma = \\rho^2 \\pm i\\rho\\sqrt{1 - \\rho^2}$. Cut the line where it first reaches one, at the length the bottom readout gives, and the load looks like $1 + ix$. A short piece of shorted or open line in series, called a stub, adds $-ix$ and cancels the rest. The line is then matched."
    },
    { "value": "Gm := rho^2 + rho * sqrt(1 - rho^2) * i" },
    {
      "value": "[Gm, conj(Gm)]",
      "display": { "point-size": 9, "point-color": "#2a9d8f", "point-draggable": false }
    },
    {
      "value": "lm := min(mod((arg(GL) - arg(Gm)) / (4 * pi), 0.5), mod((arg(GL) - arg(conj(Gm))) / (4 * pi), 0.5))"
    },
    { "value": "zm := (1 + GL * exp(-4 * pi * lm * i)) / (1 - GL * exp(-4 * pi * lm * i))" },
    {
      "value": "text('load  z = ${zL}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 16,
        "text-digits": 3,
        "text-color": "#3a86ff"
      }
    },
    {
      "value": "text('input  z = ${zin}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 38],
        "text-size": 16,
        "text-digits": 3,
        "text-color": "#e76f51"
      }
    },
    {
      "value": "text('match at l = ${lm}:  z = ${zm}', view(0, 0))",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [12, -24],
        "text-size": 16,
        "text-digits": 3,
        "text-color": "#2a9d8f"
      }
    },
    {
      "text": "The line $r = a$ becomes the circle with center $a/(1 + a)$ and radius $1/(1 + a)$. The line $x = b$ becomes an arc with center $1 + i/b$ and radius $1/|b|$. All of them pass through $\\Gamma = 1$, the image of $\\infty$, and they cross at right angles because the map is conformal."
    },
    { "value": "Rs := [0.2, 0.5, 2, 5]" },
    { "value": "Xs := [0, 0.2, 0.5, 1, 2, 5]" },
    {
      "value": "{ G(r + i * tan(s)) : r in Rs, -1.5707 <= s <= 1.5707 }",
      "display": { "line-color": "#8a8a8a", "line-width": 1, "line-opacity": 0.55 }
    },
    {
      "value": "{ G(tan(s) + sign * i * x) : x in Xs, sign in [-1, 1], 0 <= s <= 1.5707 }",
      "display": { "line-color": "#8a8a8a", "line-width": 1, "line-opacity": 0.55 }
    },
    {
      "value": "circle((0, 0), 1)",
      "display": { "circle-line-color": "#8a8a8a", "circle-line-width": 2 }
    },
    {
      "value": "{ G(1 + i * tan(s)) : -1.5707 <= s <= 1.5707 }",
      "display": { "line-color": "#2a9d8f", "line-width": 2 }
    },
    {
      "text": "Phillip Smith drew the chart in 1939 as a slide rule for transmission lines, and network analyzers still display it. Drag the load onto the rim, where $\\rho = 1$. Nothing is absorbed, and no length of line can bring it to $r = 1$."
    },
    { "value": "rL := 0.4", "slider": { "min": 0, "max": 5 } },
    { "value": "xL := 0.7", "slider": { "min": -5, "max": 5 } }
  ]
}
```
