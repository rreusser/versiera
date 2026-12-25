---
tags: [flow, drawings, points, polygon, tex, sliders, checkbox, 2d]
order: 156.1
section: physics
see: [trajectories, points]
draft: true
---

```json
{
  "view": { "x-range": [-6.3, 4.8], "y-range": [-3.1, 3.1], "aspect": 1 },
  "style": { "grid-major-visible": false, "background": "black" },
  "cells": [
    {
      "text": "# Why the Earth has radiation belts\n\nA proton caught in the Earth's magnetic field circles around a field line, bounces between two mirror points, and drifts around the planet. The left side shows its path from above the north pole. The right side shows its height and its distance from the Earth's axis, which hides the drift and leaves the bounce.\n\nDrag the red point to start the proton nearer or farther out, and the tip of the gold arrow to aim it. The angle $\\alpha$ decides how far toward the poles it gets. Aim inside the red wedge, the loss cone, and the path ends in the atmosphere. A particle that turns back above the atmosphere can stay for years, and those particles make up the belts."
    },
    { "value": "eps := 0.05", "slider": { "min": 0.03, "max": 0.2 } },
    { "value": "electron := false", "checkbox": true },
    { "value": "tip := (L + 0.9 * sin(a), 0.9 * cos(a))" },
    { "value": "(L, 0)", "display": { "point-color": "#e76f51", "point-drags": ["L"] } },
    { "value": "tip", "display": { "point-color": "#e9c46a", "point-drags": ["alpha"] } },
    {
      "value": "segment((L, 0), tip)",
      "display": {
        "line-head": "end",
        "line-color": "#e9c46a",
        "line-width": 2.5,
        "line-head-size": 11
      }
    },
    {
      "folder": "Readouts",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('\\alpha = ${alpha}^\\circ', tip)",
          "display": {
            "text-size": 16,
            "text-halo-width": 4,
            "text-halo-color": "#000000",
            "text-anchor": "left",
            "text-offset": [13, -2],
            "text-digits": 3,
            "text-color": "#e9c46a"
          }
        },
        {
          "value": "tex('\\text{trapped}', view(0, 1))",
          "display": {
            "text-halo-color": "#000000",
            "text-anchor": "top-left",
            "text-offset": [12, 12],
            "text-size": 20,
            "text-color": "#f4a261",
            "visible": "!hit"
          }
        },
        {
          "value": "tex('\\text{lost to the atmosphere}', view(0, 1))",
          "display": {
            "text-halo-color": "#000000",
            "text-anchor": "top-left",
            "text-offset": [12, 12],
            "text-size": 20,
            "text-color": "#e63946",
            "visible": "hit"
          }
        },
        {
          "value": "tex('\\text{a proton of } ${KE}\\text{ MeV}', view(0, 1))",
          "display": {
            "text-halo-color": "#000000",
            "text-anchor": "top-left",
            "text-offset": [12, 42],
            "text-size": 20,
            "text-digits": 2,
            "text-color": "#b0b0b0",
            "visible": "!electron"
          }
        },
        {
          "value": "tex('\\text{an electron of } ${KE}\\text{ MeV}', view(0, 1))",
          "display": {
            "text-halo-color": "#000000",
            "text-anchor": "top-left",
            "text-offset": [12, 42],
            "text-size": 20,
            "text-digits": 2,
            "text-color": "#b0b0b0",
            "visible": "electron"
          }
        },
        {
          "value": "[text('from above the north pole', (-3.6, -2.75)), text('meridional projection', (2.4, -2.75))]",
          "display": {
            "text-halo-color": "#000000",
            "text-anchor": "top",
            "text-size": 16,
            "text-color": "#9a9a9a"
          }
        }
      ]
    },
    {
      "text": "`eps` sets the size of the circling, and `electron` flips the charge.\n\nThe only force is the magnetic one, in the field of a dipole at the Earth's center with $z$ along the axis:\n\n$$\\mathbf B = \\frac{B_E}{r^5}\\,\\big({-3xz},\\; {-3yz},\\; r^2 - 3z^2\\big).$$\n\nWith lengths in Earth radii and time in units of $m/qB_E$, the equation is $\\dot{\\mathbf v} = \\pm\\,\\mathbf v \\times \\mathbf B$, with the sign of the charge. `F` writes it out for the six numbers of a position and a velocity."
    },
    { "value": "q := if(electron, -1, 1)" },
    { "value": "a := alpha * pi / 180" },
    { "value": "k(X, Y, Z) := (X^2 + Y^2 + Z^2)^(-2.5)" },
    { "value": "Bx(X, Y, Z) := -3 * X * Z * k(X, Y, Z)" },
    { "value": "By(X, Y, Z) := -3 * Y * Z * k(X, Y, Z)" },
    { "value": "Bz(X, Y, Z) := (X^2 + Y^2 - 2 * Z^2) * k(X, Y, Z)" },
    {
      "value": "H(X, Y, Z, U, V, W, g) := (g * U, g * V, g * W, g * q * (V * Bz(X, Y, Z) - W * By(X, Y, Z)), g * q * (W * Bx(X, Y, Z) - U * Bz(X, Y, Z)), g * q * (U * By(X, Y, Z) - V * Bx(X, Y, Z)))"
    },
    { "value": "F(X, Y, Z, U, V, W) := H(X, Y, Z, U, V, W, if(X^2 + Y^2 + Z^2 > 1, 1, 0))" },
    {
      "text": "The force never changes the speed, so one number sets the scale of the path. `eps` is the radius of the starting circle as a fraction of the start's distance $L$. At $L = 3$, $\\epsilon = 0.05$ is a proton of 56 MeV, as the readout says."
    },
    { "value": "v := eps / L^2" },
    { "value": "vd := 3 * eps * v * (cos(a)^2 + sin(a)^2 / 2)" },
    { "value": "P0 := (L, 0, 0, v * sin(a), -q * vd, v * cos(a))" },
    { "value": "T := 2 * pi * L^3 * min(170 * max(sin(a), 0.06)^1.1, 1.2 / eps^2)" },
    { "value": "Tb := min(T, 4 * L^3 / eps * (1.3 - 0.56 * sin(a)))" },
    { "value": "E := flow(F, P0, T)" },
    { "value": "hit := E[0]^2 + E[1]^2 + E[2]^2 < 1.02" },
    { "value": "mc2 := if(electron, 0.511, 938.3)" },
    { "value": "KE := sqrt((59200 * eps / L^2)^2 + mc2^2) - mc2" },
    {
      "text": "The proton turns back because its magnetic moment $m v_\\perp^2 / 2B$ stays almost constant. Toward a pole the field is stronger, so more of its fixed speed goes into circling and less into moving along the line, until it stops and comes back. That happens at the latitude $\\lambda_m$ where\n\n$$\\sin^2\\alpha = \\frac{\\cos^6\\lambda_m}{\\sqrt{1 + 3\\sin^2\\lambda_m}}.$$\n\nThe teal points mark this latitude. They are not used in computing the path, and the path turns there anyway. A particle whose mirror point would lie below the ground is lost. This gives the edge of the loss cone,\n\n$$\\sin^2\\alpha_L = \\frac{1}{L^3\\sqrt{4 - 3/L}}.$$"
    },
    { "value": "fieldline(m, s) := m * cos(s)^2 * (cos(s), sin(s))" },
    { "value": "f(s) := cos(s)^6 / sqrt(1 + 3 * sin(s)^2)" },
    {
      "value": "half((lo, hi)) := if(f((lo + hi) / 2) > sin(a)^2, ((lo + hi) / 2, hi), (lo, (lo + hi) / 2))"
    },
    { "value": "lm := iterate(half, (0, pi / 2), 30)[0]" },
    { "value": "aL := asin(sqrt(1 / (L^3 * sqrt(4 - 3 / L))))" },
    {
      "value": "{ fieldline(L, s * lm) : s in [-1, 1] }",
      "display": {
        "point-size": 9,
        "point-color": "#2a9d8f",
        "point-draggable": false,
        "visible": "a > aL"
      }
    },
    {
      "value": "tex('\\lambda_m = ${lm * 180 / pi}^\\circ', fieldline(L, lm))",
      "display": {
        "text-size": 16,
        "text-halo-width": 4,
        "text-halo-color": "#000000",
        "text-anchor": "bottom-left",
        "text-offset": [9, -7],
        "text-digits": 3,
        "text-color": "#2a9d8f",
        "visible": "a > aL"
      }
    },
    {
      "value": "tex('\\alpha_L = ${aL * 180 / pi}^\\circ', (L, -1.1 * cos(aL)))",
      "display": {
        "text-size": 16,
        "text-halo-width": 4,
        "text-halo-color": "#000000",
        "text-anchor": "top",
        "text-offset": [0, 7],
        "text-digits": 3,
        "text-color": "#e63946"
      }
    },
    {
      "text": "Both panels draw the same `flow`. The path is orange while the particle is trapped and red once it is lost."
    },
    { "value": "side((X, Y, Z, U, V, W)) := (abs((X, Y)), Z)" },
    { "value": "top(X, Y) := (-3.6, 0) + 0.6 * (X, Y)" },
    { "value": "path := oklch(if(hit, 0.62, 0.78), if(hit, 0.22, 0.13), if(hit, 25, 60))" },
    {
      "value": "{ side(s) : 0 <= t <= Tb, s := flow(F, P0, t) }",
      "display": { "line-color": "path", "line-width": 1.5 }
    },
    {
      "value": "circle((0, 0), 1)",
      "display": {
        "circle-fill-color": "#1d4e89",
        "circle-fill-opacity": 1,
        "circle-line-color": "#5fa8d3",
        "circle-line-width": 1.5
      }
    },
    {
      "value": "{ side(s) : 0 <= t <= T, s := flow(F, P0, t) }",
      "display": { "line-color": "path", "line-width": 1, "line-opacity": 0.45 }
    },
    {
      "value": "{ fieldline(L, s) : -pi / 2 <= s <= pi / 2 }",
      "display": { "line-color": "#2a9d8f", "line-width": 1.5 }
    },
    {
      "value": "{ polygon((L, 0), (L + 1.1 * sin(aL), 1.1 * s * cos(aL)), (L - 1.1 * sin(aL), 1.1 * s * cos(aL))) : s in [-1, 1] }",
      "display": {
        "polygon-fill-color": "#e63946",
        "polygon-fill-opacity": 0.4,
        "polygon-line-width": 0
      }
    },
    {
      "value": "{ fieldline(m, s) : m in 1.5..6..0.5, -pi / 2 <= s <= pi / 2 }",
      "display": { "line-color": "#6a6a6a", "line-width": 1 }
    },
    {
      "value": "circle((-3.6, 0), 0.6)",
      "display": {
        "circle-fill-color": "#1d4e89",
        "circle-fill-opacity": 1,
        "circle-line-color": "#5fa8d3",
        "circle-line-width": 1.5
      }
    },
    {
      "value": "{ top(s[0], s[1]) : 0 <= t <= T, s := flow(F, P0, t) }",
      "display": { "line-color": "path", "line-width": 1.2, "line-head": "end" }
    },
    {
      "value": "{ top(L * cos(s), L * sin(s)) : 0 <= s <= 2 * pi }",
      "display": { "line-color": "#2a9d8f", "line-width": 1, "line-dash": "dashed" }
    },
    {
      "text": "The loops in the left panel march clockwise, to the west. Tick `electron` and they drift east. Drag the start inward and the wedge opens. Raise `eps` past about 0.08 and the field changes too much across one loop for the moment to stay constant, so the mirror points wander. At $\\epsilon = 0.12$, a proton of 290 MeV, it is lost after about one trip around the Earth. This is why the most energetic protons are found closest in.\n\nThe model leaves out the tilt of the real field, the solar wind, and the waves and collisions that fill and empty the belts. [Explorer 1](https://en.wikipedia.org/wiki/Explorer_1) found the belts in 1958."
    },
    { "value": "L := 3", "slider": { "min": 1.2, "max": 4 } },
    { "value": "alpha := 40", "slider": { "min": 0, "max": 90 } }
  ]
}
```
