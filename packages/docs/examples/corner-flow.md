---
tags: [complex, 2d, domain-coloring, heatmap, sliders]
order: 106.55
section: physics
see: [complex-fields, drawings]
---

```json
{
  "view": { "x-range": [-1.5, 3.3], "y-range": [-0.2, 2.6], "aspect": 1 },
  "cells": [
    { "text": "# Flow into a corner\n\nAn ideal fluid flows into a corner between two walls. It comes in along one wall, turns, and leaves along the other. The dark lines are streamlines, the paths the fluid follows, and the arrows show its direction. The shading is the speed, from white where the fluid is still to deep blue where it is fast. Drag `n`, or the orange dot on the upper wall, to open or close the corner." },
    { "value": "n := 2", "slider": { "min": 1, "max": 4 } },
    { "text": "A two-dimensional flow that is incompressible and has no vorticity is described by one analytic function, its complex potential $w(z) = \\phi + i\\psi$. The gradient of $\\phi$ is the velocity, and $\\psi$ is constant along each streamline. So the streamlines are the lines of constant $\\operatorname{Im} w$.\n\nFor a corner of angle $\\pi/n$ the potential is $w = z^n$. In polar coordinates $\\psi = r^n \\sin n\\theta$, which is zero on both walls, $\\theta = 0$ and $\\theta = \\pi/n$. The walls are therefore streamlines, and no fluid crosses them. The speed is $|w'(z)| = n r^{n-1}$.\n\n- At $n = 1$ the two walls are one straight line, and the flow has the same speed everywhere.\n- At $n = 2$ they meet at a right angle, and the streamlines are the hyperbolas $2xy = c$. This is also half of a jet that strikes a wall head-on.\n- For every $n > 1$ the speed falls to zero at the tip. The narrower the corner, the larger the region of nearly still fluid around it." },
    { "text": "The arrows sit at 48 places spread evenly over the corner. They all have the same length and show only the direction, which is that of the conjugate of $w'$." },
    { "value": "g := 1.32471795724474602596" },
    { "value": "rad(k) := 4.6 * sqrt((0.5 + k / g) % 1)" },
    { "value": "ang(k) := (0.5 + k / g^2) % 1 * pi / n" },
    { "value": "at(k) := (rad(k) * cos(ang(k)), rad(k) * sin(ang(k)))" },
    { "value": "dir(k) := 0.13 * (cos((n - 1) * ang(k)), -sin((n - 1) * ang(k)))" },
    { "value": "(1.3 * cos(pi / n), 1.3 * sin(pi / n))", "display": { "point-color": "#e4572e" } },
    {
      "value": "{ segment(at(k) - dir(k), at(k) + dir(k)) : k in 1..48 }",
      "display": { "line-head": "end", "line-color": "#e4572e", "line-width": 2.5, "line-head-size": 9 }
    },
    {
      "value": "{ (s * cos(phi), s * sin(phi)) : phi in [0, pi / n], 0 <= s <= 6 }",
      "display": { "line-color": "#777777", "line-width": 4 }
    },
    {
      "value": "z^n",
      "display": {
        "complex-field-coordinates": "cartesian",
        "complex-field-color": "none",
        "complex-field-octave-steps": 2,
        "complex-field-octave-count": 4,
        "complex-field-re-contour-opacity": 0,
        "complex-field-im-contour-color": "#14202c",
        "complex-field-im-contour-opacity": 1,
        "complex-field-im-contour-width": 2,
        "complex-field-im-contour-spacing": 10,
        "omit": "y < 0 || arg(z) > pi / n"
      }
    },
    {
      "value": "n * abs(z)^(n - 1)",
      "display": {
        "scalar-field-color": "colormap(0.5 + 0.3 * (1 - exp(-@value / 4)), 'rdbu')",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false,
        "omit": "y < 0 || arg(z) > pi / n"
      }
    }
  ]
}
```
