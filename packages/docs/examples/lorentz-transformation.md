---
tags: [implicit, drawings, tex, points, sliders, editable, 2d]
order: 154.6
section: physics
see: [view, drawings, points]
---

```json
{
  "view": { "axes": ["x", "t"], "x-range": [-5, 5], "y-range": [-3.6, 3.6], "aspect": 1 },
  "style": { "grid-major-visible": false, "axis-visible": true },
  "cells": [
    { "text": "# The Lorentz transformation\n\nTwo observers map the same spacetime. The gray axes belong to one of them, with position `x` across and time `t` up, in units where light covers one unit of distance in one unit of time. The orange grid belongs to an observer moving past at speed `v`. Drag either orange mark along its hyperbola to change `v`, and drag the blue event to see where and when each observer says it happened." },
    { "value": "w := 0.5", "slider": { "min": -1.2, "max": 1.2 } },
    { "value": "v := tanh(w)" },
    { "text": "The slider `w` is the rapidity, with $v = \\tanh w$. A boost is a hyperbolic rotation by `w`:\n\n$$x' = x\\cosh w - t\\sinh w, \\qquad t' = t\\cosh w - x\\sinh w.$$\n\nWith $\\gamma = \\cosh w$ this is the familiar $x' = \\gamma\\,(x - vt)$, $t' = \\gamma\\,(t - vx)$. The moving observer's time axis is their own path, $x = vt$. Their space axis, $t = vx$, holds the events they call simultaneous with the origin. The two axes close like scissors on the dashed light rays $t = \\pm x$. Those lines are the same for both observers, so both measure the same speed of light.\n\n`boost(a, b)` goes the other way. It is the point of the plot that the moving observer calls $x' = a$, $t' = b$." },
    { "value": "boost(a, b) := (a * cosh(w) + b * sinh(w), a * sinh(w) + b * cosh(w))" },
    { "value": "(ex, et) := (2.5, 2)", "editable": true },
    { "value": "xp := ex * cosh(w) - et * sinh(w)" },
    { "value": "tp := et * cosh(w) - ex * sinh(w)" },
    { "text": "The marks at $x' = 1$ and $t' = 1$ ride the hyperbolas $x^2 - t^2 = 1$ and $t^2 - x^2 = 1$, because a boost keeps $t^2 - x^2$ unchanged. That is why the orange squares look stretched. A tick of the moving clock, from the origin to the mark at $t' = 1$, spans more than one unit of `t`.\n\nThe dashed blue lines run from the event parallel to the orange axes and meet them at its $x'$ and $t'$. Drag the event along a horizontal line. Its `t` stays the same while its $t'$ changes, so events that are simultaneous for one observer are not for the other. For an event outside the light cone, $t'$ can even change sign as `w` changes, and for one inside it cannot. The thin blue hyperbola through the event is where $t^2 - x^2$ has the event's value, which both observers agree on." },
    {
      "folder": "Labels",
      "collapsed": true,
      "cells": [
        {
          "value": "tex('x = ${ex},\\ t = ${et}', (ex, et))",
          "display": {
            "text-anchor": "bottom-left",
            "text-offset": [10, -22],
            "text-size": 16,
            "text-digits": 3,
            "text-color": "#2e86c1"
          }
        },
        {
          "value": "tex('x^{\\prime} = ${xp},\\ t^{\\prime} = ${tp}', (ex, et))",
          "display": {
            "text-anchor": "bottom-left",
            "text-offset": [10, -4],
            "text-size": 16,
            "text-digits": 3,
            "text-color": "#e67e22"
          }
        },
        {
          "value": "tex('v = ${v}', view(0, 1))",
          "display": {
            "text-anchor": "top-left",
            "text-offset": [12, 12],
            "text-size": 20,
            "text-digits": 3,
            "text-color": "#e67e22"
          }
        },
        {
          "value": "tex('x^{\\prime}', boost(3.6, 0))",
          "display": { "text-anchor": "top-left", "text-offset": [4, 4], "text-size": 16, "text-color": "#e67e22" }
        },
        {
          "value": "tex('t^{\\prime}', boost(0, 2.6))",
          "display": {
            "text-anchor": "bottom-right",
            "text-offset": [-6, -2],
            "text-size": 16,
            "text-color": "#e67e22"
          }
        }
      ]
    },
    { "value": "(ex, et)", "display": { "point-color": "#2e86c1" } },
    { "value": "{ boost(1, 0), boost(0, 1) }", "display": { "point-color": "#e67e22" } },
    {
      "value": "{ boost(xp, 0), boost(0, tp) }",
      "display": { "point-size": 7, "point-color": "#2e86c1", "point-draggable": false }
    },
    {
      "value": "{ segment((ex, et), boost(xp, 0)), segment((ex, et), boost(0, tp)) }",
      "display": { "line-color": "#2e86c1", "line-width": 1.5, "line-dash": "dashed" }
    },
    {
      "value": "{ segment(boost(-36, 0), boost(36, 0)), segment(boost(0, -36), boost(0, 36)) }",
      "display": { "line-color": "#e67e22", "line-width": 2.5 }
    },
    { "value": "t = [1, -1] * x", "display": { "line-color": "#c9a227", "line-width": 1.5, "line-dash": "dashed" } },
    { "value": "t^2 - x^2 = et^2 - ex^2", "display": { "line-color": "#2e86c1", "line-width": 1.25 } },
    { "value": "t^2 - x^2 = [1, -1]", "display": { "line-color": "#8a8a8a", "line-width": 1.5 } },
    {
      "value": "{ segment(boost(k, -36), boost(k, 36)) : k in -34..34 }",
      "display": { "line-color": "#e67e22", "line-width": 1, "line-opacity": 0.2 }
    },
    {
      "value": "{ segment(boost(-36, k), boost(36, k)) : k in -34..34 }",
      "display": { "line-color": "#e67e22", "line-width": 1, "line-opacity": 0.2 }
    }
  ]
}
```
