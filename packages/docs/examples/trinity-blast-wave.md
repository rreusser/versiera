---
tags: [points, drawings, lists, tex, sliders, 2d]
order: 156.36
section: physics
see: [points, drawings]
draft: true
---

```json
{
  "view": { "x-range": [-1.5, 2.6], "y-range": [2, 6.1], "aspect": 1 },
  "style": {
    "grid-major-visible": false,
    "axis-label-x": "$\\log_{10} t$ (ms)",
    "axis-label-y": "$\\tfrac52 \\log_{10} R$ (m)"
  },
  "cells": [
    {
      "text": "# The Trinity fireball and Taylor's blast wave\n\nThe blue crosses are the radius of the fireball of the first atomic explosion, Trinity, on 16 July 1945, as G. I. Taylor measured it on 25 timed photographs. On this plot a strong point explosion of energy `E` is a straight line of slope 1, and the energy only shifts it up or down. Drag the red point until the line lies on the crosses, and read the yield in kilotons of TNT. Drag the yellow point to choose a time, and the fireball at the lower right is drawn to scale."
    },
    { "value": "E := 60", "slider": { "min": 2, "max": 100 } },
    { "value": "t := 15", "slider": { "min": 0.1, "max": 62 } },
    {
      "text": "While the pressure behind the shock is thousands of atmospheres, the pressure of the air ahead does not matter. The radius $R$ can then depend only on $E$, the air's density $\\rho$, and $t$. One length can be built from them, $(E t^2/\\rho)^{1/5}$, so\n\n$$R = S \\left(\\frac{E\\,t^2}{\\rho}\\right)^{1/5}, \\qquad \\tfrac52 \\log_{10} R = \\log_{10} t + \\tfrac12 \\log_{10} \\frac{S^5 E}{\\rho}.$$\n\nThe number $S$ comes from the whole flow behind the shock, which Taylor, von Neumann and Sedov each worked out. For air it is 1.033."
    },
    { "value": "S := 1.033" },
    { "value": "rho := 1.25" },
    { "value": "J := E * 4.184e12" },
    { "value": "c := 0.5 * log10(S^5 * J / rho) - 3" },
    { "value": "R(u) := S * (J * (u / 1000)^2 / rho)^(1 / 5)" },
    {
      "value": "tex('E = ${E}\\text{ kt} = ${J / 1e13} \\times 10^{13}\\text{ J}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-digits": 3
      }
    },
    { "value": "(-1.3, -1.3 + c)", "display": { "point-color": "#e76f51" } },
    {
      "value": "(log10(t), log10(t) + c)",
      "display": { "point-color": "#ffb703", "point-drags": ["t"] }
    },
    {
      "value": "(log10(T[n]), 2.5 * log10(Rm[n]))",
      "display": {
        "point-size": 13,
        "point-color": "none",
        "point-line-color": "#4c8cd9",
        "point-line-width": 1.5,
        "point-draggable": false
      }
    },
    {
      "text": "These are the times and radii of Taylor's Table 1 ([part II](https://doi.org/10.1098/rspa.1950.0050) of his paper), in milliseconds and meters. The photograph nearest the chosen time is ringed."
    },
    {
      "value": "T := [0.10, 0.24, 0.38, 0.52, 0.66, 0.80, 0.94, 1.08, 1.22, 1.36, 1.50, 1.65, 1.79, 1.93, 3.26, 3.53, 3.80, 4.07, 4.34, 4.61, 15.0, 25.0, 34.0, 53.0, 62.0]"
    },
    {
      "value": "Rm := [11.1, 19.9, 25.4, 28.8, 31.9, 34.2, 36.3, 38.9, 41.0, 42.8, 44.4, 46.0, 46.9, 48.7, 59.0, 61.1, 62.9, 64.3, 65.6, 67.3, 106.5, 130.0, 145.0, 175.0, 185.0]"
    },
    { "value": "n := sum(if(t^2 > T[k] * T[k + 1], 1, 0), k in 0..23)" },
    {
      "value": "(log10(T), 2.5 * log10(Rm))",
      "display": {
        "point-size": 9,
        "point-shape": "cross",
        "point-color": "#4c8cd9",
        "point-draggable": false
      }
    },
    {
      "value": "{ (u, u + c) : -1.3 <= u <= 1.95 }",
      "display": { "line-color": "#e76f51", "line-width": 2 }
    },
    {
      "text": "The fit is best near 17 kilotons, $7 \\times 10^{13}$ J, and Taylor wrote 16,800 tons. Because of the fifth root, the radius is a poor measure of the energy. The starting 60 kt is three and a half times too much, and it puts the edge only 29% too far out. The slope is a good test of the law, and the crosses hold slope 1 over almost three decades of time. The first photograph, at 0.1 ms, lies well below the line, because too little air had been swept up for the bomb to count as a point.\n\nA [2021 reanalysis](https://arxiv.org/abs/2103.06258) gives 24.8 kt for the whole yield, of which the blast carried the part Taylor measured.\n\nIn the drawing to scale, the filled half disk has the radius the law gives, and the dashed ring is the radius measured on the nearest photograph. The paler core is only a reminder that the air inside is hotter and thinner."
    },
    {
      "folder": "The fireball to scale",
      "collapsed": true,
      "cells": [
        { "value": "O := (1.35, 2.8)" },
        { "value": "m := 1 / 250" },
        {
          "value": "tex('\\text{law, } ${t}\\text{ ms: } R = ${R(t)}\\text{ m}', O + (-0.55, -0.3))",
          "display": {
            "text-anchor": "left",
            "text-size": 15,
            "text-digits": 3,
            "text-color": "#e76f51"
          }
        },
        {
          "value": "tex('\\text{photograph, } ${T[n]}\\text{ ms: } R = ${Rm[n]}\\text{ m}', O + (-0.55, -0.55))",
          "display": {
            "text-anchor": "left",
            "text-size": 15,
            "text-digits": 4,
            "text-color": "#4c8cd9"
          }
        },
        {
          "value": "{ O + m * Rm[n] * (cos(a), sin(a)) : 0 <= a <= pi }",
          "display": { "line-color": "#4c8cd9", "line-width": 2, "line-dash": "dashed" }
        },
        {
          "value": "tex('100\\text{ m}', O + (-1, -0.16))",
          "display": { "text-anchor": "top", "text-size": 15 }
        },
        {
          "value": "segment(O + (-1.2, -0.12), O + (-0.8, -0.12))",
          "display": { "line-color": "#8a8a8a", "line-width": 2 }
        },
        {
          "value": "segment(O - (1.25, 0), O + (1.25, 0))",
          "display": { "line-color": "#c2a878", "line-width": 2 }
        },
        {
          "value": "ball(f) := polygon([ O + f * m * R(t) * (cos(a), sin(a)) : a in 0..pi..pi / 60 ])"
        },
        {
          "value": "ball(0.35)",
          "display": { "polygon-fill-color": "#fff8e1", "polygon-line-width": 0 }
        },
        {
          "value": "ball(0.7)",
          "display": { "polygon-fill-color": "#ffd166", "polygon-line-width": 0 }
        },
        {
          "value": "ball(1)",
          "display": {
            "polygon-fill-color": "#ffb703",
            "polygon-line-color": "#e76f51",
            "polygon-line-width": 2
          }
        }
      ]
    },
    {
      "text": "The same solution describes a supernova remnant once it has swept up more gas than the star threw out. Its radius grows like $t^{2/5}$ for thousands of years."
    }
  ]
}
```
