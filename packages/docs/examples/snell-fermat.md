---
tags: [scalar-field, drawings, points, sets, tex, sliders, 2d]
order: 133
section: waves
see: [drawings, points]
draft: true
---

```json
{
  "view": { "x-range": [-3.2, 3.2], "y-range": [-2.4, 2.4], "aspect": 1 },
  "style": { "grid-major-visible": false },
  "cells": [
    {
      "text": "# Snell's law by least time\n\nLight goes from the yellow handle `A` to the red handle `B`, at speed `v1` above the line and `v2` below it. The solid path takes the least time. The contour lines are wavefronts, a fixed time apart, and every ray crosses them at a right angle. Drag `A`, `B` and the gray handle `C`, and change the two speeds. Wherever you put `C`, the dashed path through it takes longer.\n\nThis is Fermat's principle of least time (1662), and the bend it gives is Snell's law,\n\n$$\\frac{\\sin\\theta_1}{v_1} = \\frac{\\sin\\theta_2}{v_2},$$\n\nwith $\\theta_1$ and $\\theta_2$ measured from the vertical."
    },
    { "value": "v1 := 1", "slider": { "min": 0.4, "max": 2 } },
    { "value": "v2 := 0.6", "slider": { "min": 0.4, "max": 2 } },
    {
      "text": "A path that crosses the line at $(u, 0)$ takes the time\n\n$$\\tau(u) = \\frac{\\sqrt{(u - x_A)^2 + y_A^2}}{v_1} + \\frac{\\sqrt{(x_B - u)^2 + y_B^2}}{v_2}.$$\n\nIts slope $\\tau'(u)$ is $\\sin\\theta_1/v_1 - \\sin\\theta_2/v_2$, so the time is least where Snell's law holds."
    },
    { "value": "A := (xA, yA)" },
    { "value": "B := (xB, yB)" },
    { "value": "tau(u, P) := abs((u, 0) - A) / v1 + abs((u, 0) - P) / v2" },
    {
      "text": "There is no simple formula for that $u$, so `cross((p, q))` finds it for the end $(p, q)$ with six steps of Newton's method."
    },
    {
      "value": "slope(u, p, q) := (u - xA) / (v1 * abs((u, 0) - A)) - (p - u) / (v2 * abs((u, 0) - (p, q)))"
    },
    {
      "value": "bend(u, p, q) := yA^2 / (v1 * abs((u, 0) - A)^3) + q^2 / (v2 * abs((u, 0) - (p, q))^3)"
    },
    {
      "value": "step((u, p, q)) := (clamp(u - slope(u, p, q) / bend(u, p, q), min(xA, p), max(xA, p)), p, q)"
    },
    { "value": "cross((p, q)) := iterate(step, (xA + (p - xA) * yA / (yA - q), p, q), 6)[0]" },
    { "value": "best := cross(B)" },
    { "value": "sin1 := (best - xA) / abs((best, 0) - A)" },
    { "value": "sin2 := (xB - best) / abs((best, 0) - B)" },
    {
      "value": "tex('\\frac{\\sin\\theta_1}{v_1} = ${sin1 / v1},\\quad \\frac{\\sin\\theta_2}{v_2} = ${sin2 / v2}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 12],
        "text-size": 20,
        "text-digits": 4,
        "text-color": "@foreground",
        "text-halo-color": "@background"
      }
    },
    {
      "value": "tex('\\tau_{\\min} = ${tau(best, B)},\\quad \\tau(C) = ${tau(c, B)}', view(0, 1))",
      "display": {
        "text-anchor": "top-left",
        "text-offset": [12, 76],
        "text-size": 20,
        "text-digits": 4,
        "text-color": "@foreground",
        "text-halo-color": "@background"
      }
    },
    {
      "value": "tex('\\text{critical angle } \\theta_c = ${asin(min(v1 / v2, 1)) * 180 / pi}^\\circ', view(0, 0))",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [12, -12],
        "text-size": 20,
        "text-digits": 3,
        "text-color": "@foreground",
        "text-halo-color": "@background",
        "visible": "v2 > v1"
      }
    },
    { "value": "A", "display": { "point-color": "#ffd166" } },
    { "value": "B", "display": { "point-color": "#e63946" } },
    { "value": "(c, 0)", "display": { "point-color": "#8a8a8a" } },
    {
      "value": "[tex('A', A), tex('B', B), tex('C', (c, 0))]",
      "display": {
        "text-anchor": "bottom-left",
        "text-offset": [6, -6],
        "text-size": 16,
        "text-color": "@foreground",
        "text-halo-color": "@background"
      }
    },
    {
      "value": "(best, 0)",
      "display": { "point-size": 7, "point-color": "@foreground", "point-draggable": false }
    },
    {
      "value": "{ segment(A, (best, 0)), segment((best, 0), B) }",
      "display": {
        "line-color": "@foreground",
        "line-width": 3,
        "line-halo-width": 1.5,
        "line-halo-color": "@background"
      }
    },
    {
      "value": "{ segment(A, (c, 0)), segment((c, 0), B) }",
      "display": {
        "line-color": "@foreground",
        "line-width": 1.5,
        "line-dash": "dashed",
        "line-opacity": 0.8
      }
    },
    {
      "text": "The faint rays leave `A` in a fan. When the light is faster below the line, they bend away from the vertical, and past the critical angle $\\theta_c = \\arcsin(v_1/v_2)$ they cannot cross. The light is then totally reflected. The dashed orange rays are the two critical ones."
    },
    { "value": "angle(k) := 0.14 * k" },
    { "value": "land(k) := xA + yA * tan(angle(k))" },
    { "value": "bent(k) := asin(v2 / v1 * sin(angle(k)))" },
    { "value": "critical := yA * v1 / sqrt(max(v2^2 - v1^2, 0))" },
    {
      "value": "{ segment(A, (xA + s * if(v2 > v1, critical), 0)) : s in [1, -1] }",
      "display": { "line-color": "#ff9f1c", "line-width": 2, "line-dash": "dashed" }
    },
    {
      "value": "{ segment((land(k), 0), (land(k) + 5 * sin(bent(k)), -5 * cos(bent(k)))) : k in -9..9 }",
      "display": { "line-color": "@foreground", "line-width": 1, "line-opacity": 0.4 }
    },
    {
      "value": "{ segment((land(k), 0), (land(k) + 5 * sin(angle(k)), if(v2 * abs(sin(angle(k))) > v1, 5 * cos(angle(k))))) : k in -9..9 }",
      "display": { "line-color": "@foreground", "line-width": 1, "line-opacity": 0.4 }
    },
    {
      "value": "{ segment(A, (land(k), 0)) : k in -9..9 }",
      "display": { "line-color": "@foreground", "line-width": 1, "line-opacity": 0.4 }
    },
    {
      "value": "y = 0",
      "display": { "line-color": "@foreground", "line-width": 1.5, "line-opacity": 0.7 }
    },
    {
      "text": "The colors show when the light first arrives at each point. Set `v2` above `v1` and look above the line, far out to either side. There a *head wave* arrives before the direct one. It goes down at the critical angle, runs along the line at the faster speed $v_2$, and leaks back up, so its wavefronts are straight. Seismologists find the depth of underground layers by timing it. [The shadow of the Earth's core](/examples/seismic-shadow-zone) is the same law on a sphere."
    },
    { "value": "direct(x, y) := abs((x, y) - A) / v1" },
    { "value": "head(x, y) := abs(x - xA) / v2 + (y + yA) * sqrt(max(1 - (v1 / v2)^2, 0)) / v1" },
    {
      "value": "if(y < 0, tau(cross((x, y)), (x, y)), (x - xA)^2 * (v2^2 - v1^2) > (y + yA)^2 * v1^2, min(head(x, y), direct(x, y)), direct(x, y))",
      "display": {
        "scalar-field-adaptive": false,
        "scalar-field-contour-step": 0.5,
        "scalar-field-legend": false,
        "scalar-field-contour-width": 1.25
      }
    },
    {
      "folder": "Positions",
      "collapsed": true,
      "cells": [
        { "value": "xA := -1.6", "slider": { "min": -3, "max": 3 } },
        { "value": "yA := 1.4", "slider": { "min": 0.2, "max": 2.3 } },
        { "value": "xB := 1.4", "slider": { "min": -3, "max": 3 } },
        { "value": "yB := -1.5", "slider": { "min": -2.3, "max": -0.2 } },
        { "value": "c := -0.7", "slider": { "min": -3, "max": 3 } }
      ]
    }
  ]
}
```
