---
tags: [flow, drawings, points, sets, animation, sliders, 2d]
order: 154.35
section: physics
see: [trajectories, animate]
draft: true
---

```json
{
  "view": {
    "x-range": [-2.3, 2.3],
    "y-range": [-2.3, 2.3],
    "aspect": 1,
    "time-range": [0, 20],
    "time-loop": true
  },
  "style": {
    "tick-visible": false,
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "label-visible": false,
    "background": "#10141f"
  },
  "cells": [
    {
      "text": "# Thirty double pendulums, almost the same\n\nThirty pendulums hang on the same pivot, each with a second pendulum on its end. They are let go together, a hair's breadth apart, and for a while they swing as one. Then they fan out, and soon no two agree. Drag the blue handles to choose where they start, and `gap` to bring them closer together. It buys only a little more time."
    },
    { "value": "gap := 0.001", "slider": { "min": 1e-5, "max": 0.01, "transform": "log" } },
    { "value": "first := 2.1", "slider": { "min": -3.1416, "max": 3.1416 } },
    { "value": "second := 2.6", "slider": { "min": -3.1416, "max": 3.1416 } },
    { "value": "elbow(a) := (sin(a), -cos(a))" },
    { "value": "elbow(first)", "display": { "point-color": "#3a86ff", "point-drags": ["first"] } },
    {
      "value": "elbow(first) + elbow(second)",
      "display": { "point-color": "#3a86ff", "point-drags": ["second"] }
    },
    {
      "value": "line((0, 0), elbow(first), elbow(first) + elbow(second))",
      "display": {
        "line-color": "#ffffff",
        "line-width": 1.5,
        "line-dash": "dashed",
        "line-opacity": 0.4
      }
    },
    {
      "text": "The state is the two angles, `a` and `b` from straight down, and their rates `p` and `q`. With equal rods and weights, Newton's laws give the rates of change below. `flow` follows them from each start."
    },
    {
      "value": "up(a, b, p, q) := -3 * sin(a) - sin(a - 2 * b) - 2 * sin(a - b) * (q^2 + p^2 * cos(a - b))"
    },
    { "value": "low(a, b, p, q) := 2 * sin(a - b) * (2 * p^2 + 2 * cos(a) + q^2 * cos(a - b))" },
    {
      "value": "F(a, b, p, q) := (p, q, up(a, b, p, q) / (3 - cos(2 * a - 2 * b)), low(a, b, p, q) / (3 - cos(2 * a - 2 * b)))"
    },
    { "value": "T := 2 * @time" },
    { "value": "S := [ flow(F, (first, second + gap * k / 29, 0, 0), T) : k in 0..29 ]" },
    {
      "value": "shade(k) := interpolateSRGB(interpolateSRGB(color('#ff4d6d'), color('#ffd166'), clamp(k / 14.5, 0, 1)), color('#4cc9f0'), clamp(k / 14.5 - 1, 0, 1))"
    },
    {
      "value": "{ elbow(S[k][0]) + elbow(S[k][1]) : k in 0..29 }",
      "display": { "point-size": 9, "point-color": "shade(k)", "point-draggable": false }
    },
    {
      "value": "(0, 0)",
      "display": { "point-size": 9, "point-color": "#8a8a8a", "point-draggable": false }
    },
    {
      "value": "{ line((0, 0), elbow(S[k][0]), elbow(S[k][0]) + elbow(S[k][1])) : k in 0..29 }",
      "display": { "line-color": "shade(k)", "line-width": 2, "line-opacity": 0.75 }
    },
    {
      "value": "{ elbow(s[0]) + elbow(s[1]) : max(0, T - 4) <= t <= T, s := flow(F, (first, second, 0, 0), t) }",
      "display": { "line-color": "#ff4d6d", "line-width": 1.5, "line-opacity": 0.5 }
    },
    {
      "text": "The faint threads are the paths of all thirty ends over the first ten seconds. They lie on top of each other at first, and then the thread frays."
    },
    {
      "value": "{ elbow(s[0]) + elbow(s[1]) : k in 0..29, 0 <= t <= 21, s := flow(F, (first, second + gap * k / 29, 0, 0), t) }",
      "display": { "line-color": "shade(k)", "line-width": 1, "line-opacity": 0.3 }
    },
    {
      "text": "The distance between neighbors grows by about the same factor in every second, as money does at compound interest. So a `gap` ten times smaller gains a fixed extra time, here three or four seconds, and not ten times as much. This is *chaos*: the laws are exact, and the motion still cannot be foretold for long. Started low, with small swings, the thirty stay together. [The Lorenz attractor](/examples/lorenz-attractor) shows the same in a model of weather."
    }
  ]
}
```
