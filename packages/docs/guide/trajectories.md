---
title: Draw the trajectories of a vector field
kind: how-to
topic: motion
label: Trajectories
summary: Draw a whole phase portrait in one cell, a forced system, and beads or a point that move along a trajectory
order: 20
---

Use `flow` to draw the path a point follows in a vector field. The one cell below draws the
motion of a damped pendulum from 45 starting points.

```json id=phase-portrait size=large
{
  "view": { "x-range": [-7.6, 7.6], "y-range": [-3.8, 3.8] },
  "cells": [
    { "value": "c := 0.15", "slider": { "min": 0, "max": 1 } },
    {
      "value": "{ (m, n) : m in -7..7..1, n in -3.5..3.5..3.5 }",
      "display": { "point-size": 5, "point-color": "#3a86ff" }
    },
    {
      "value": "{ flow((y, -sin(x) - c * y), (m, n), t) : m in -7..7..1, n in -3.5..3.5..3.5, 0 <= t <= 40 }",
      "display": { "line-color": "#3a86ff", "line-width": "0.5 + 2.5 * exp(-t / 10)" }
    }
  ]
}
```

Each curve starts thick and gets thinner with time. Drag the friction `c` to 0, and the
pendulum swings in closed loops instead of coming to rest.

## Draw a phase portrait in one cell

`flow(F, p, t)` is where a point that starts at `p` is after time `t`, when it moves with
velocity `F`. Over an interval of times it draws a trajectory:

```versiera
{ flow((y, -sin(x)), (1, 0), t) : 0 <= t <= 20 }
```

Write the field as a pair in `x` and `y`, or name it as a function,
`F(u, v) := (v, -sin(u))`, and pass `F`.

For many trajectories, let the start run over a range. The plot above starts from
`(m, n) : m in -7..7..1, n in -3.5..3.5..3.5`, which is three rows of 15 points. The top
and bottom rows have enough speed to go over the top before friction catches them.

## Make the field read the time

The field can use the time `t`. Below is a damped spring pushed back and forth by a force
$A\cos(\omega t)$. It starts at rest and winds out to a steady motion, the dashed ellipse.

```json id=forced-oscillator
{
  "view": { "x-range": [-3.2, 3.2], "y-range": [-3.2, 3.2], "aspect": 1 },
  "cells": [
    { "value": "A := 0.2", "slider": { "min": 0, "max": 0.3 } },
    { "value": "w := 1", "slider": { "min": 0.3, "max": 2 } },
    { "value": "R := A / sqrt((1 - w^2)^2 + (0.1 * w)^2)" },
    {
      "value": "{ (R * cos(s), R * w * sin(s)) : 0 <= s <= 2 * pi }",
      "display": { "line-color": "#e76f51", "line-width": 2.5, "line-dash": "dashed" }
    },
    {
      "value": "{ flow((y, -x - 0.1 * y + A * cos(w * t)), (0, 0), t) : 0 <= t <= 120 }",
      "display": { "line-color": "#3a86ff", "line-width": 1.5 }
    }
  ]
}
```

At `w` = 1 the push matches the spring's own rhythm, and the trajectory spirals straight
out. Drag `w` away from 1. The two rhythms now interfere, and the trajectory loops in and
out before it settles.

A field written as a named function has no name for the time. Add the time as a third
component that grows at rate 1: `F(u, v, s) := (v, -u - 0.1 * v + A * cos(w * s), 1)`,
started from `(0, 0, 0)`.

## Mark beads, and the point at a time

Use a range of times for points along the trajectory, and a slider for the point at one
time.

```json id=trajectory-beads
{
  "view": { "x-range": [-4.6, 2.8], "y-range": [-1.8, 2.5] },
  "cells": [
    { "value": "T := 6.5", "slider": { "min": 0, "max": 40 } },
    { "value": "f(p, q) := -sin(p) - 0.25 * q" },
    {
      "value": "(-3.9, 2)",
      "display": {
        "point-size": 12,
        "point-color": "#ffffff",
        "point-line-color": "#222222",
        "point-line-width": 2
      }
    },
    {
      "value": "flow((y, f(x, y)), (-3.9, 2), T)",
      "display": { "point-color": "#f4a261", "point-size": 13 }
    },
    {
      "value": "{ flow((y, f(x, y)), (-3.9, 2), t) : t in 0..40..1 }",
      "display": { "point-color": "#3a86ff" }
    },
    {
      "value": "{ flow((y, f(x, y)), (-3.9, 2), t) : 0 <= t <= 40 }",
      "display": { "line-color": "#3a86ff", "line-width": 1.5, "line-opacity": 0.6 }
    }
  ]
}
```

Drag `T` to move the orange point. The blue beads are one time unit apart, so they spread
out where the pendulum is fast and crowd together where it is slow.

> **Note** A trajectory stops early where it settles at an equilibrium, where the field is
> not a real number, where it runs off to infinity, or after 8192 steps. In all but the
> first case the cell says so. A range that starts before 0 runs backward from the start as
> well.

## Draw one component against time

Name the components of the state with `:=` inside the set, and draw any of them. Here it is
the pendulum's angle against time.

```json id=pendulum-angle-against-time
{
  "view": { "x-range": [0, 20], "y-range": [-3.5, 3.5] },
  "cells": [
    { "value": "A := 2.5", "slider": { "min": 0.1, "max": 3.1 } },
    { "value": "F(u, v) := (v, -sin(u))" },
    { "value": "y = A * cos(x)", "display": { "line-color": "#888888", "line-dash": "dashed" } },
    {
      "value": "{ (t, th) : 0 <= t <= 20, (th, om) := flow(F, (A, 0), t) }",
      "display": { "line-color": "#3a86ff" }
    }
  ]
}
```

The dashed curve is the textbook approximation for small swings. At a small amplitude `A`
the two agree. Drag `A` up, and the real pendulum takes longer over each swing.

To name the state and draw around it, see [`trajectory`](/language/flow?s=trajectory).

## Show which way a trajectory runs

Set `"line-head": "end"` to put an arrowhead at the end of each trajectory. In the editor,
click the cell's style button :icon-style: and choose **Placement** under **Heads**.

```json id=trajectory-heads
{
  "view": { "x-range": [-3.2, 3.2], "y-range": [-2.4, 2.4], "aspect": 1 },
  "cells": [
    { "value": "c := 0.3", "slider": { "min": 0, "max": 1 } },
    {
      "value": "{ flow((y, -x - c * y), (m, 0), t) : m in -2.5..2.5..1, 0 <= t <= 3 }",
      "display": { "line-color": "#3a86ff", "line-width": 1.5, "line-head": "end" }
    }
  ]
}
```

Every curve turns clockwise and inward. Drag the friction `c`, and the heads move with the
ends.

Reference: [Trajectories](/language/flow), and
[`line-width` and `line-head`](/display?s=line-width). Next: [Animate a plot with
time](/guide/animate).
