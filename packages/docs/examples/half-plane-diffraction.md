---
tags: [scalar-field, complex, special-functions, animation, points, sliders, 2d]
order: 123
section: waves
see: [color-fields, drawings]
---

```json
{
  "view": { "x-range": [-7.7, 7.7], "y-range": [-6.5, 6.5], "aspect": 1 },
  "cells": [
    { "text": "# Sommerfeld's half-plane\n\nA plane wave meets a thin screen with one straight edge, the gray bar seen end on. The picture shows the incident wave, the wave the screen reflects, the shadow behind it, and a circular wave from the edge that reaches into the shadow. The dashed lines are where rays of light would stop sharply. Drag the handle around the circle to change where the wave comes from. Tick `hard` to change the screen from one that holds the wave at zero to a rigid one." },
    { "value": "hard := false", "checkbox": true },
    { "text": "The screen is the half-line $y = 0$, $x > 0$, and $(r, \\theta)$ are polar coordinates about its edge, with $\\theta$ running from the top of the screen around to its underside. The wave $e^{-ikr\\cos(\\theta - \\alpha)}$ arrives from the direction $\\alpha$, and its mirror image in the screen is $e^{-ikr\\cos(\\theta + \\alpha)}$. In 1896 Sommerfeld found that the exact solution is these two waves, each switched on and off by a Fresnel integral:\n\n$$u = F\\big(-\\sqrt{2kr}\\cos\\tfrac{\\theta - \\alpha}{2}\\big)\\,e^{-ikr\\cos(\\theta - \\alpha)} \\mp F\\big(-\\sqrt{2kr}\\cos\\tfrac{\\theta + \\alpha}{2}\\big)\\,e^{-ikr\\cos(\\theta + \\alpha)},$$\n\n$$F(a) = \\frac{e^{-i\\pi/4}}{\\sqrt\\pi}\\int_a^\\infty e^{i\\mu^2}\\,d\\mu = \\tfrac12\\operatorname{erfc}\\big(e^{-i\\pi/4}a\\big).$$\n\nThe minus sign makes $u = 0$ on the screen, and the plus sign makes $\\partial u / \\partial y = 0$. It was the first diffraction problem solved exactly. The unit of length is the wavelength, so $k = 2\\pi$." },
    { "value": "k := 2 * pi" },
    { "value": "F(a) := erfc(a * (1 - i) / sqrt(2)) / 2" },
    { "value": "theta(p, q) := pi + atan2(-q, -p)" },
    { "value": "part(p, q, b) := F(-sqrt(2 * k * abs((p, q))) * cos((theta(p, q) - b) / 2)) * exp(-i * k * abs((p, q)) * cos(theta(p, q) - b))" },
    { "value": "u(p, q) := part(p, q, alpha) - if(hard, -1, 1) * part(p, q, -alpha)" },
    { "text": "$F(a)$ falls from 1 to 0 as $a$ goes from $-\\infty$ to $+\\infty$. Its argument changes sign on the dashed lines, $\\theta = \\pi + \\alpha$ for the incident wave and $\\theta = \\pi - \\alpha$ for the reflected one. So each wave is present on one side of its line only, as rays would be. The switch takes a width of about $\\sqrt{\\lambda r}$ and makes the fringes of [the straight edge](/examples/knife-edge-diffraction).\n\nFar from both lines what is left is $e^{ikr}/\\sqrt{kr}$, a circular wave from the edge. This is the light in the deep shadow." },
    { "value": "dir(a) := (cos(a), sin(a))" },
    { "value": "R := 4.5" },
    { "value": "R * dir(alpha)" },
    {
      "value": "segment(R * dir(alpha), 1.4 * dir(alpha))",
      "display": { "line-head": "end", "line-color": "@foreground", "line-width": 3, "line-head-size": 15 }
    },
    { "value": "circle((0, 0), R)", "display": { "circle-line-color": "@foreground", "circle-line-opacity": 0.45 } },
    {
      "value": "{ segment((0, 0), -12 * dir(b)) : b in [alpha, -alpha] }",
      "display": { "line-color": "@foreground", "line-dash": "dashed", "line-opacity": 0.6 }
    },
    {
      "value": "segment((0, 0), (10, 0))",
      "display": { "line-width": 6, "line-cap": "butt", "line-color": "withAlpha(@foreground, 0.8)" }
    },
    {
      "value": "re(u(x, y) * exp(-2 * i * @time))",
      "display": {
        "scalar-field-color": "colormap(normalize(@value, -2, 2), @diverging)",
        "scalar-field-contour-step": 0,
        "scalar-field-legend": false
      }
    },
    { "text": "In front of the screen the incident and reflected waves cross and make a standing pattern, which ends along the reflection line. Now drag the handle to the far left, $\\alpha = \\pi$, so that the wave meets the screen edge on. A rigid screen leaves it exactly as it was. A screen that holds the wave at zero still trails a wake along both its faces." },
    { "value": "alpha := 2.405", "slider": { "min": 0.05, "max": 6.23 } }
  ]
}
```
