---
tags: [implicit, drawings, points, sets, tex, sliders, editable, 2d]
order: 155.75
section: physics
see: [points, drawings]
---

```json
{
  "view": { "x-range": [-1.7, 1.57], "y-range": [-1.37, 1.57], "aspect": 1 },
  "style": { "background": "#05060f", "grid-major-visible": false, "axis-visible": false, "frame-visible": false, "tick-visible": false, "label-visible": false },
  "cells": [
    { "text": "# The Lagrange points\n\nA sun and a planet circle their common center of mass, and a third body, too light to pull on either, moves among them. In a frame that turns with the pair, the sun (yellow) and the planet (blue) stand still. The light body can stand still too, at the five red Lagrange points. The colors show gravity combined with the centrifugal push. Drag `mu`, the planet's share of the mass, or any of the red points.\n\nTake the distance between the two, their total mass and the turning rate all as 1. The sun is at $(-\\mu, 0)$ and the planet at $(1 - \\mu, 0)$, and the effective potential is\n\n$$\\Phi(x, y) = -\\frac{1 - \\mu}{r_1} - \\frac{\\mu}{r_2} - \\frac{x^2 + y^2}{2},$$\n\nwith $r_1$ and $r_2$ the distances to the sun and the planet. For the sun and Jupiter $\\mu = 0.000954$. The planet here starts far heavier, so that you can see the structure around it." },
    { "value": "mu := 0.0626", "slider": { "min": 0.0001, "max": 0.5, "transform": "log" } },
    { "value": "sun := (-mu, 0)" },
    { "value": "planet := (1 - mu, 0)" },
    { "value": "sun", "display": { "point-size": 26, "point-color": "#fff1c9", "point-line-width": 0, "point-draggable": false } },
    { "value": "planet", "display": { "point-size": 11, "point-color": "#8fd0ff", "point-line-width": 0, "point-draggable": false } },
    { "value": "Phi(P) := -(1 - mu) / abs(P - sun) - mu / abs(P - planet) - abs(P)^2 / 2" },
    { "text": "The Lagrange points are where $\\Phi$ is flat. $L_4$ and $L_5$ are at $(\\tfrac12 - \\mu, \\pm\\tfrac{\\sqrt3}{2})$, where $\\Phi$ is highest, and each makes an equilateral triangle with the sun and the planet. The other three lie on the line through the two masses. They solve a quintic equation, $\\partial\\Phi/\\partial x = 0$ on $y = 0$, which has no closed form. `N` is a step of Newton's method for it." },
    { "value": "g(u) := u - (1 - mu) * (u + mu) / abs(u + mu)^3 - mu * (u - 1 + mu) / abs(u - 1 + mu)^3" },
    { "value": "dg := diff(g)" },
    { "value": "N(u) := u - g(u) / dg(u)" },
    { "value": "h := (mu / 3)^(1 / 3)" },
    { "value": "L1 := iterate(N, 1 - mu - h, 5)" },
    { "value": "L2 := iterate(N, 1 - mu + h, 5)" },
    { "value": "L3 := iterate(N, -1 - 5 * mu / 12, 5)" },
    { "value": "L := [(L1, 0), (L2, 0), (L3, 0), (1 / 2 - mu, sqrt(3) / 2), (1 / 2 - mu, -sqrt(3) / 2)]" },
    { "value": "L", "display": { "point-color": "#ff5d5d" } },
    {
      "value": "{ tex('L_${k + 1}', L[k]) : k in 0..4 }",
      "display": { "text-anchor": "bottom-left", "text-offset": [6, -6], "text-size": 17, "text-color": "#ffffff", "text-halo-color": "#05060f", "text-halo-width": 2 }
    },
    { "text": "$L_1$, $L_2$ and $L_3$ are saddles of $\\Phi$. The level curve through $L_1$ encloses the region where the planet's gravity wins. The dashed circle is the planet's orbit, seen from a frame that does not turn." },
    {
      "value": "circle((0, 0), 1 - mu)",
      "display": {
        "circle-line-color": "#cdd6ff",
        "circle-line-width": 1.25,
        "circle-line-dash": "dashed",
        "circle-opacity": 0.45
      }
    },
    { "text": "In the turning frame a light body feels $-\\nabla\\Phi$ and the Coriolis force,\n\n$$\\ddot x = 2\\dot y - \\frac{\\partial\\Phi}{\\partial x}, \\qquad \\ddot y = -2\\dot x - \\frac{\\partial\\Phi}{\\partial y}.$$\n\nYou would expect a body to slide off the top of a hill in $\\Phi$. At $L_4$ and $L_5$ the Coriolis force turns it sideways and around the hill instead. They are stable as long as $27\\mu(1 - \\mu) < 1$, or $\\mu < 0.0385$ (Routh's criterion). Jupiter keeps thousands of Trojan asteroids around its $L_4$ and $L_5$ this way. On larger paths a body travels a horseshoe. Saturn's moons Janus and Epimetheus do this, and trade places every four years.\n\n[The periodic three-body orbits](/examples/three-body-choreographies) show what happens when the third body is as heavy as the others." },
    { "text": "The rest is the sky behind them. The color is black where $\\Phi$ is low and turns blue on the high ground around $L_4$ and $L_5$. `glow` adds the light of the sun and the planet, which fades with the distance `r`. The stars are decoration, scattered by the digits of a sine." },
    { "value": "night(v) := gradient('oklab', normalize(v, -2.15, -1.45), '#05060f', '#080c20', '#111942', '#262a63')" },
    { "value": "glow(r, size) := exp(-r / size)" },
    { "value": "noise(s) := fract(sin(s) * 43758.5453)" },
    { "value": "star(k) := (9 * noise(12.9898 * k) - 4.5, 7 * noise(78.233 * k) - 3.5)" },
    { "value": "shine(k) := noise(3.7 * k)^6" },
    {
      "value": "[ star(k) : k in 1..900 ]",
      "display": {
        "point-size": "1.2 + 2 * shine(k)",
        "point-opacity": "(0.35 + 0.6 * shine(k)) * (1 - glow(abs(star(k) - sun), 0.25))",
        "point-color": "interpolateOklab(color('#ffe3c2'), color('#cfe0ff'), noise(9.1 * k + 3))",
        "point-line-width": 0,
        "point-draggable": false
      }
    },
    {
      "value": "Phi((x, y))",
      "display": {
        "scalar-field-color": "interpolateOklab(interpolateOklab(interpolateOklab(night(@value), color('#5fb4ff'), 0.7 * glow(abs((x, y) - planet), 0.06)), color('#ff7a1f'), 0.55 * glow(abs((x, y) - sun), 0.2)), color('#ffe2a3'), glow(abs((x, y) - sun), 0.06))",
        "scalar-field-legend": false,
        "scalar-field-contour-color": "#aab4ff",
        "scalar-field-contour-width": 1,
        "scalar-field-contour-opacity": "0.25 * clamp((@value + 2.7) / 0.9, 0, 1)",
        "scalar-field-adaptive": false,
        "scalar-field-contour-step": 0.05
      }
    }
  ]
}
```
