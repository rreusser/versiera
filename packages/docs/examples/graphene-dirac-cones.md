---
tags: [scalar-field, complex, tex, points, sliders, 2d]
order: 138
section: waves
see: [color-fields, drawings]
---

```json
{
  "view": { "x-range": [-4.3, 9.5], "y-range": [-4.2, 4.2], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    { "text": "# Graphene's Dirac cones, and strain that merges them\n\nGraphene is one sheet of carbon atoms in a honeycomb. Near zero energy its electrons move as if they had no mass, with an energy proportional to their momentum. The color is the energy of the upper band over the plane of momenta $(k_x, k_y)$, and the rings surround the tips of its cones, at the corners K and K′ of the hexagon. Drag the red handle along the edge, or `t3`, to strain the sheet. The two cones move toward each other and meet at M." },
    { "value": "t3 := 1.4", "slider": { "min": 0.2, "max": 3 } },
    { "value": "(2 * pi / 3, kD)", "display": { "point-color": "#e63946" } },
    {
      "value": "{ (2 * pi / 3, -kD), (-2 * pi / 3, kD), (-2 * pi / 3, -kD), (0, kE), (0, -kE) }",
      "display": { "point-size": 8, "point-color": "#e63946", "point-draggable": false, "omit": "t3 > 2" }
    },
    { "text": "Strain lets the electron hop across one of its three bonds more easily than the others, with amplitude `t3` instead of $t = 1$. Each atom has three neighbors, at $\\boldsymbol\\delta_1 = (\\tfrac12, \\tfrac{\\sqrt3}{2})$, $\\boldsymbol\\delta_2 = (\\tfrac12, -\\tfrac{\\sqrt3}{2})$ and $\\boldsymbol\\delta_3 = (-1, 0)$ in units of the carbon–carbon distance. They all belong to the other of the honeycomb's two triangular lattices, A and B. A Bloch wave of momentum $\\mathbf k$ mixes an A wave and a B wave through\n\n$$f(\\mathbf k) = \\sum_{j=1}^{3} t_j\\, e^{i\\mathbf k\\cdot\\boldsymbol\\delta_j} = 2t\\cos\\!\\Big(\\frac{\\sqrt3\\,k_y}{2}\\Big)e^{ik_x/2} + t_3\\, e^{-ik_x},$$\n\nso the two bands are $E = \\pm|f(\\mathbf k)|$. The hexagon is the first Brillouin zone, and the pattern repeats beyond it." },
    { "value": "f(p, q) := 2 * cos(sqrt(3) * q / 2) * exp(i * p / 2) + t3 * exp(-i * p)" },
    { "value": "R := 4 * pi / (3 * sqrt(3))" },
    {
      "value": "[tex('K', (2 * pi / 3, R / 2)), tex('K^{\\prime}', (2 * pi / 3, -R / 2)), tex('M', (2 * pi / 3, 0)), tex('\\Gamma', (0, 0))]",
      "display": {
        "text-anchor": "left",
        "text-offset": [10, 0],
        "text-size": 16,
        "text-color": "@foreground",
        "text-halo-width": 2,
        "text-halo-color": "@background"
      }
    },
    { "text": "The cones' tips, called Dirac points, are where $f = 0$. On the zone's right edge they are at\n\n$$k_y = \\pm\\frac{2}{\\sqrt3}\\arccos\\frac{t_3}{2t}.$$\n\nWith $t_3 = t$ those are the corners K and K′. Near one of them the energy is a cone with speeds $v_x = \\tfrac32 t_3$ across the edge and $v_y = \\tfrac{\\sqrt3}{2}\\sqrt{4t^2 - t_3^2}$ along it. Unstrained, both are $\\tfrac32 t$, about $10^6$ m/s in graphene whatever the energy. Under strain $v_y$ falls and the rings stretch into ellipses." },
    { "value": "kD := 2 / sqrt(3) * acos(min(t3 / 2, 1))" },
    { "value": "kE := 2 / sqrt(3) * acos(max(-t3 / 2, -1))" },
    { "text": "On the right is the band along the zone's edge, $E = \\pm\\,|2t\\cos(\\sqrt3 k_y/2) - t_3|$, with energy across and $k_y$ up. The two V's are the cones cut through their tips. Between them, at M, is a saddle at energy $|2t - t_3|$. Raising $t_3$ lowers it, and at $t_3 = 2t$ the two tips meet there in a semi-Dirac point, linear across the edge and quadratic along it ([Montambaux et al., 2009](https://doi.org/10.1103/PhysRevB.80.153412)). Beyond it a gap of $2(t_3 - 2t)$ opens, and the sheet is an insulator." },
    { "value": "X0 := 6.9" },
    { "value": "W := 0.5" },
    { "value": "band(u) := abs(2 * cos(sqrt(3) * u / 2) - t3)" },
    { "value": "bandcolor := if(@colorScheme == 'dark', color('#e9c46a'), color('#b07d00'))" },
    {
      "value": "{ (X0 + s * W * band(u), u) : s in -1..1..2, -4.2 <= u <= 4.2 }",
      "display": { "line-color": "bandcolor", "line-width": 2.5 }
    },
    {
      "value": "(X0, [1, -1] * kD)",
      "display": { "point-size": 7, "point-color": "#e63946", "point-draggable": false, "omit": "t3 > 2" }
    },
    {
      "value": "segment((2 * pi / 3, [1, -1] * kD), (X0, [1, -1] * kD))",
      "display": {
        "line-color": "#e63946",
        "line-width": 1,
        "line-dash": "dashed",
        "line-opacity": 0.6,
        "omit": "t3 > 2"
      }
    },
    {
      "folder": "Axes of the slice",
      "collapsed": true,
      "cells": [
        { "value": "segment((X0, -4.2), (X0, 4.2))", "display": { "line-color": "#8a8a8a", "line-width": 1 } },
        {
          "value": "segment((X0 - 2.6, -3.9), (X0 + 2.6, -3.9))",
          "display": { "line-head": "end", "line-color": "#8a8a8a", "line-width": 1 }
        },
        {
          "value": "tex('E', (X0 + 2.6, -3.9))",
          "display": { "text-anchor": "bottom-right", "text-offset": [0, -6], "text-size": 16 }
        },
        {
          "value": "tex('k_x = 2\\pi/3', (X0, 4.2))",
          "display": { "text-anchor": "top", "text-offset": [0, 4], "text-size": 16 }
        }
      ]
    },
    {
      "value": "polygon([ (R * cos(pi / 6 + k * pi / 3), R * sin(pi / 6 + k * pi / 3)) : k in 0..5 ])",
      "display": { "polygon-fill-opacity": 0, "polygon-line-color": "@foreground", "polygon-line-width": 1.5, "polygon-opacity": 0.8 }
    },
    {
      "value": "abs(f(x, y))",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, 0, 4.5))",
        "scalar-field-contour-step": 0,
        "scalar-field-contour-levels": [0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 3.5],
        "scalar-field-legend": false,
        "omit": "x > 4.1"
      }
    },
    { "text": "One cone cannot open a gap on its own. The phase of $f$ winds once round each Dirac point, in opposite senses at the two, and a small deformation cannot change a winding. So a Dirac point can only disappear by meeting one of the opposite winding. In graphene the merger would take a strain of about 20%, near the limit of what the sheet survives, but it was seen with cold atoms in a honeycomb lattice of light ([Tarruell et al., 2012](https://doi.org/10.1038/nature10871))." }
  ]
}
```
