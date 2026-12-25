---
tags: [complex, 2d, definitions, drawings, sliders]
order: 155.1
section: physics
see: [drawings]
---

```json
{
  "view": { "x-range": [-3.6, 3.6], "y-range": [-3.41, 4.61], "aspect": 1 },
  "cells": [
    { "text": "# Flow past a Joukowski airfoil\n\nAir flows past a wing from the left. The fine lines are the paths it follows. The shading is blue where the air is faster than the oncoming stream and red where it is slower. Drag the handle on the trailing edge to pitch the wing, the one on its centerline to bend it, and the one on its upper surface to thicken it. The air speeds up over the top and slows beneath. By Bernoulli's principle the pressure does the opposite, and the difference lifts the wing." },
    { "value": "alpha := 0.1", "slider": { "min": -0.3, "max": 0.4 } },
    { "text": "The wing is a circle of radius $R$ under the Joukowski map $w = \\zeta + 1/\\zeta$. The circle passes through $\\zeta = 1$, which the map folds into the sharp trailing edge at $w = 2$. Sliding the circle's center left thickens the wing, and raising it bends the wing. The inset at the top right is the circle before the map, with the unit circle in gray and $\\zeta = 1$ in red. Drag its center to set both at once." },
    { "value": "thickness := 0.1", "slider": { "min": 0, "max": 0.5 } },
    { "value": "camber := 0.1", "slider": { "min": -0.5, "max": 0.5 } },
    { "value": "c := -thickness + i * camber" },
    { "value": "R := abs(1 - c)" },
    { "value": "J(s) := s + 1 / s" },
    { "text": "Any circulation $\\Gamma$ gives a valid flow, but only one leaves the trailing edge smoothly instead of whipping round the sharp tip at infinite speed. The Kutta condition puts a stagnation point at $\\zeta = 1$, which fixes\n\n$$\\Gamma = 4\\pi R \\sin\\bigl(\\alpha - \\arg(1 - c)\\bigr),$$\n\nwhere $c$ is the circle's center. The Kutta–Joukowski theorem gives the lift, $\\rho U\\Gamma$ per unit span. The inset at the top left plots the lift coefficient $C_L = 2\\pi R \\sin(\\alpha - \\arg(1 - c))$ against `alpha`, beside the flat plate's $2\\pi \\sin\\alpha$, dashed. A bent wing lifts even at zero angle of attack.\n\nUntick `kutta` to drop the condition and set $\\Gamma = 0$. The air whips round the trailing edge and the lift is zero, which is d'Alembert's paradox." },
    { "value": "kutta := true", "checkbox": true },
    { "value": "G := if(kutta, 4 * pi * R * sin(alpha - arg(1 - c)), 0)" },
    { "value": "CL(a) := if(kutta, 2 * pi * R * sin(a - arg(1 - c)), 0)" },
    { "text": "Flow past a circle is known exactly. It is a uniform stream, its reflection in the circle, and a vortex of circulation $\\Gamma$:\n\n$$W(\\zeta) = (\\zeta - c)\\,e^{-i\\alpha} + \\frac{R^2 e^{i\\alpha}}{\\zeta - c} + \\frac{i\\Gamma}{2\\pi}\\log(\\zeta - c).$$\n\nThe map is conformal, so the flow past the wing is the same potential read through the inverse map, a root of $\\zeta^2 - w\\zeta + 1 = 0$. The streamlines are the level lines of $\\operatorname{Im} W$, and the speed is $|dW/d\\zeta| / |1 - 1/\\zeta^2|$." },
    { "value": "Zw(w) := (w + sqrt(w - 2) * sqrt(w + 2)) / 2" },
    { "value": "Zp(u) := Zw(u * exp(i * alpha))" },
    { "value": "Z(w) := Zp(w) + (1 / Zp(w) - Zp(w)) * (1 - sign(abs(Zp(w) - c) - R)) / 2" },
    { "value": "W(w) := (Z(w) - c) * exp(-i * alpha) + R^2 * exp(i * alpha) / (Z(w) - c) + i * G / (2 * pi) * log((c - Z(w)) / (1 - c))" },
    { "value": "dW(s) := exp(-i * alpha) - R^2 * exp(i * alpha) / (s - c)^2 + i * G / (2 * pi * (s - c))" },
    { "value": "h := (view(1, 0)[0] - view(0, 0)[0]) / 100" },
    { "value": "A := view(0, 1)[0] + i * view(0, 1)[1]" },
    { "value": "B := view(1, 1)[0] + i * view(1, 1)[1]" },
    { "value": "pL(a, C) := A + h * (3.5 + 27 * (a + 0.3) / 0.7) + i * h * (-22.5 + 15 * (C + 2.5) / 7)" },
    { "value": "q(s) := B - h * (14 + 14i) + 7 * h * s" },
    {
      "value": "tex('C_L = ${CL(alpha)}', A + h * (3.5 - 2.8i))",
      "display": { "text-anchor": "top-left", "text-size": 20, "text-color": "#f2f2f2", "text-digits": 3 }
    },
    {
      "value": "tex('\\alpha', pL(0.4, 0))",
      "display": { "text-anchor": "bottom-right", "text-size": 16, "text-color": "#f2f2f2" }
    },
    {
      "value": "tex('\\zeta', B - h * (3.5 + 2.8i))",
      "display": { "text-anchor": "top-right", "text-size": 16, "text-color": "#f2f2f2" }
    },
    { "value": "pL(alpha, CL(alpha))", "display": { "point-drags": ["alpha"] } },
    { "value": "{ pL(t, CL(t)) : -0.3 <= t <= 0.4 }", "display": { "line-color": "#f2f2f2" } },
    {
      "value": "{ pL(t, 2 * pi * sin(t)) : -0.3 <= t <= 0.4 }",
      "display": { "line-color": "#888888", "line-width": 1, "line-dash": [4, 3] }
    },
    {
      "value": "{ segment(pL(-0.3, 0), pL(0.4, 0)), segment(pL(0, -2.5), pL(0, 4.5)) }",
      "display": { "line-color": "#888888", "line-width": 1 }
    },
    { "value": "q(c)" },
    { "value": "2 * exp(-i * alpha)" },
    { "value": "exp(-i * alpha) * (J(c + i * R) + J(c - i * R)) / 2", "display": { "point-drags": ["camber"] } },
    { "value": "exp(-i * alpha) * J(c + R * exp(2 * pi * i / 3))", "display": { "point-drags": ["thickness"] } },
    { "value": "q(1)", "display": { "point-color": "#c0392b", "point-draggable": false } },
    { "value": "circle(q(0), 7 * h)", "display": { "circle-line-color": "#aaaaaa", "circle-line-width": 1 } },
    {
      "value": "{ segment(q(-1.6), q(1.6)), segment(q(-1.6i), q(1.6i)) }",
      "display": { "line-color": "#aaaaaa", "line-width": 1 }
    },
    {
      "value": "circle(q(c), 7 * h * R)",
      "display": {
        "circle-line-color": "#f2f2f2",
        "circle-fill-color": "#4a4a4a",
        "circle-fill-opacity": 1,
        "circle-opacity": 0.9
      }
    },
    {
      "value": "{ polygon(A + h * (2 - 2i), A + h * (32 - 2i), A + h * (32 - 24i), A + h * (2 - 24i)), polygon(B - h * (2 + 2i), B - h * (26 + 2i), B - h * (26 + 26i), B - h * (2 + 26i)) }",
      "display": {
        "polygon-line-color": "#8a8a8a",
        "polygon-fill-color": "#111111",
        "polygon-opacity": 0.85,
        "polygon-line-width": 1
      }
    },
    {
      "value": "{ exp(-i * alpha) * J(c + R * exp(i * t)) : 0 <= t <= 2 * pi }",
      "display": { "line-color": "@foreground" }
    },
    {
      "value": "polygon([ exp(-i * alpha) * J(c + R * exp(2 * pi * i * k / 240)) : k in 0..239 ])",
      "display": { "polygon-fill-color": "#4a4a4a", "polygon-line-width": 0 }
    },
    {
      "value": "W(z)",
      "display": {
        "complex-field-coordinates": "cartesian",
        "complex-field-color": "none",
        "complex-field-re-contour-opacity": 0,
        "complex-field-im-contour-color": "@foreground",
        "omit": "abs(Z(z) - c) < R",
        "complex-field-im-contour-opacity": 0.4,
        "complex-field-octave-steps": 5,
        "complex-field-im-contour-spacing": 3.2,
        "complex-field-octave-count": 3
      }
    },
    {
      "value": "abs(dW(Z(x + i * y))) / abs(1 - 1 / Z(x + i * y)^2)",
      "display": {
        "scalar-field-color": "colormap(1 - normalize(@value, 0, 2), @diverging)",
        "scalar-field-legend": false,
        "scalar-field-contour-step": 0,
        "omit": "abs(Z(x + i * y) - c) < R"
      }
    }
  ]
}
```
