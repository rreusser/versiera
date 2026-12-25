---
tags: [complex, points, sets, drawings, text, sliders, 2d]
order: 218
section: complex
see: [points]
draft: true
---

```json
{
  "view": { "x-range": [-1.75, 1.75], "y-range": [-1.27, 1], "aspect": 1, "complex": "k" },
  "style": {
    "background": "#11161a",
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "tick-visible": false,
    "label-visible": false,
    "frame-visible": false
  },
  "cells": [
    {
      "text": "# Guided waves in a beam\n\nBending waves run along a rail that rests on its bed. At each frequency the rail carries waves $e^{i(kx - \\Omega t)}$ with four wavenumbers $k$, drawn below in the complex plane. A wave with a real $k$ travels, and one with an imaginary $k$ decays along the rail. Drag the frequency `W`. Below the bed's cutoff all four are complex and nothing travels. At the cutoff they meet at the origin, and one pair starts to travel. At a second cutoff the other pair does too.\n\nAbove is the same set of roots for every frequency, with real wavenumbers to the right, imaginary ones to the left, and complex ones in gray on both sides."
    },
    { "value": "W := 0.42", "slider": { "min": 0, "max": 0.8 } },
    { "value": "bed := 0.04", "slider": { "min": 0, "max": 0.12 } },
    {
      "text": "The rail is a Timoshenko beam, which bends and also shears. On a bed of stiffness $\\beta$ (`bed`), the deflection $w$ and the rotation $\\psi$ of the cross-sections obey\n\n$$\\begin{aligned} s\\,(w'' - \\psi') - \\beta w + \\Omega^2 w &= 0, \\\\ \\psi'' + s\\,(w' - \\psi) + \\Omega^2 \\psi &= 0, \\end{aligned}$$\n\nwith lengths in radii of gyration and the shear stiffness $s = \\kappa G/E = 0.32$, for steel. With $w, \\psi \\propto e^{ikx}$ the determinant of the coefficients must vanish:\n\n$$D(k) = \\left(\\Omega^2 - \\beta - s k^2\\right)\\left(\\Omega^2 - s - k^2\\right) - s^2 k^2 = 0.$$\n\n$k = 0$ is a root at the two cutoffs. At $\\Omega = \\sqrt\\beta$ the whole rail bounces on its bed, and at $\\Omega = \\sqrt s$ its sections rock in shear."
    },
    { "value": "s := 0.32" },
    { "value": "D(k, W) := (W^2 - bed - s*k^2) * (W^2 - s - k^2) - s^2 * k^2" },
    { "value": "K := roots(D(k, W))" },
    { "value": "tol := 0.000001" },
    { "value": "c := -0.8i" },
    {
      "value": "{ p + c : p in K }",
      "display": {
        "point-size": 12,
        "point-color": "#ffffff",
        "point-line-color": "#11161a",
        "point-line-width": 2,
        "point-draggable": false
      }
    },
    {
      "value": "{ p + c : u in 0..0.8..0.002, p in roots(D(k, u)), u <= W }",
      "display": { "point-size": 2.5, "point-color": "#79d1b4", "point-draggable": false }
    },
    {
      "value": "{ p + c : u in 0..0.8..0.002, p in roots(D(k, u)), u > W }",
      "display": { "point-size": 2, "point-color": "#3f5a54", "point-draggable": false }
    },
    {
      "folder": "Lower panel labels",
      "collapsed": true,
      "cells": [
        {
          "value": "text('wavenumbers k at frequency W', -1.7 - 0.37i)",
          "display": {
            "text-anchor": "left",
            "text-size": 13,
            "text-color": "#8a9a98",
            "text-halo-width": 0
          }
        },
        {
          "value": "text('travels', 1.68 - 0.84i)",
          "display": {
            "text-anchor": "right",
            "text-size": 12,
            "text-color": "#5f706e",
            "text-halo-width": 0
          }
        },
        {
          "value": "text('decays', 0.04 - 1.2i)",
          "display": {
            "text-anchor": "left",
            "text-size": 12,
            "text-color": "#5f706e",
            "text-halo-width": 0
          }
        },
        {
          "value": "{ segment((-1.7, -0.8), (1.7, -0.8)), segment((0, -1.23), (0, -0.37)) }",
          "display": { "line-color": "#2a3634", "line-width": 1 }
        }
      ]
    },
    {
      "text": "The real roots trace two traveling branches. The bending wave starts at the bed's cutoff, and the shear wave at $\\sqrt s$. The imaginary roots trace the decaying branches, which die out within a few radii of a load. Below $\\sqrt\\beta$, a load makes only a dent that oscillates as it fades. Drag `bed` to change that cutoff."
    },
    { "value": "travels(p) := abs(im(p)) < tol && re(p) > tol" },
    { "value": "decays(p) := abs(re(p)) < tol && im(p) > tol" },
    { "value": "both(p) := re(p) > tol && im(p) > tol" },
    {
      "value": "{ (re(p), u) : u in 0..0.8..0.002, p in roots(D(k, u)), travels(p) }",
      "display": { "point-size": 2.5, "point-color": "#79d1b4", "point-draggable": false }
    },
    {
      "value": "{ (-im(p), u) : u in 0..0.8..0.002, p in roots(D(k, u)), decays(p) }",
      "display": { "point-size": 2.5, "point-color": "#e0a458", "point-draggable": false }
    },
    {
      "value": "{ (x0, u) : u in 0..0.8..0.002, p in roots(D(k, u)), both(p), x0 in [re(p), -im(p)] }",
      "display": { "point-size": 2, "point-color": "#7a8584", "point-draggable": false }
    },
    {
      "value": "{ (re(p), W) : p in K, travels(p) }",
      "display": {
        "point-size": 10,
        "point-color": "#79d1b4",
        "point-line-color": "#11161a",
        "point-line-width": 2,
        "point-draggable": false
      }
    },
    {
      "value": "{ (-im(p), W) : p in K, decays(p) }",
      "display": {
        "point-size": 10,
        "point-color": "#e0a458",
        "point-line-color": "#11161a",
        "point-line-width": 2,
        "point-draggable": false
      }
    },
    {
      "value": "segment((-1.7, W), (1.7, W))",
      "display": { "line-color": "#ffffff", "line-width": 1, "line-opacity": 0.5 }
    },
    {
      "folder": "Upper panel labels",
      "collapsed": true,
      "cells": [
        {
          "value": "{ segment((-1.7, sqrt(bed)), (1.7, sqrt(bed))), segment((-1.7, sqrt(s)), (1.7, sqrt(s))) }",
          "display": { "line-color": "#3a4a48", "line-width": 1 }
        },
        {
          "value": "{ text('bed cutoff', (-1.68, sqrt(bed) + 0.015)), text('shear cutoff', (-1.68, sqrt(s) + 0.015)) }",
          "display": {
            "text-anchor": "bottom-left",
            "text-size": 11,
            "text-color": "#6f807d",
            "text-halo-width": 0
          }
        },
        {
          "value": "{ text('travelling: k', (1.68, 0.92)), text('decaying: |k|', (-0.04, 0.92)) }",
          "display": {
            "text-anchor": "right",
            "text-size": 12,
            "text-color": "#8a9a98",
            "text-halo-width": 0
          }
        },
        {
          "value": "{ segment((-1.7, 0), (1.7, 0)), segment((0, 0), (0, 0.95)) }",
          "display": { "line-color": "#2a3634", "line-width": 1 }
        }
      ]
    },
    {
      "text": "A plate guides waves in the same way. Its exact modes, Lamb waves, are the roots of an equation with infinitely many branches, and Mindlin's plate theory replaces it with a polynomial that follows the lowest two antisymmetric ones. In [wing flutter](/examples/wing-flutter) the roots cross into instability."
    }
  ]
}
```
