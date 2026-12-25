---
title: Where a drawing is computed
kind: reference
topic: reference
label: CPU and GPU
summary: What each kind of drawing computes on the CPU and on the GPU, to how many digits, and where its picture can be wrong
order: 80
---

Versiera computes each drawing in one of two places, and the place decides how far you can
trust the picture. This page says which place each kind of cell uses, at which points it
computes, when it computes again, and what it cannot show.

**On the CPU** a number has 64 bits: about 16 significant digits, and a size up to 1e308.
The CPU computes a drawing at a list of sample points. The GPU then only draws the lines,
points and fills that came out. A CPU drawing is exact at its samples, and it is wrong
where the samples are too few.

**On the GPU** a number has 32 bits: about 7 significant digits, and a size up to 3.4e38.
The GPU computes the cell's expression at the center of every pixel, each time the plot is
drawn. A GPU drawing misses no pixel, and each of its values has 7 digits at best.

What a cell draws decides the place. An [implicit curve](/guide/cpu-and-gpu?s=an-implicit-curve)
is the one drawing that uses both.

| Cell                                         | Draws                                                                                           | Computed on | At                                          |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------- |
| `a := 2 * pi`                                | [a named value or a slider](/guide/cpu-and-gpu?s=a-named-value-or-a-slider)                     | CPU         | once for each change                        |
| `y = sin(x)`                                 | [a curve](/guide/cpu-and-gpu?s=a-curve-y-f-x)                                                   | CPU         | 1600 samples across the view, more at bends |
| `{ (cos(t), sin(t)) : 0 <= t <= 6 }`         | [a parametric curve](/guide/cpu-and-gpu?s=a-parametric-curve-or-a-family)                       | CPU         | 256 samples of `t`, more at bends           |
| `{ y = sin(k * x) : k in 1..5 }`             | [a family of curves](/guide/cpu-and-gpu?s=a-parametric-curve-or-a-family)                       | CPU         | each member as a curve                      |
| `x^2 + y^2 = 1`                              | [an implicit curve](/guide/cpu-and-gpu?s=an-implicit-curve)                                     | CPU or GPU  | a grid of 4-pixel cells, or every pixel     |
| `{ flow((y, -x), (1, 0), t) : 0 <= t <= 6 }` | [a trajectory](/guide/cpu-and-gpu?s=a-trajectory)                                               | CPU         | the steps its integrator chooses            |
| `[(k, k^2) : k in 1..5]`                     | [points](/guide/cpu-and-gpu?s=points)                                                           | CPU         | each point                                  |
| `circle((0, 0), 1)`                          | [a shape or a label](/guide/cpu-and-gpu?s=a-shape-or-a-label)                                   | CPU         | its arguments                               |
| `x^2 + y^2 < 1`                              | [a region given by an inequality](/guide/cpu-and-gpu?s=a-region-given-by-an-inequality)         | GPU         | every pixel, every frame                    |
| `{ (x, y) : 0 <= x <= 3, 0 <= y <= x }`      | [a region over two intervals](/guide/cpu-and-gpu?s=a-region-over-two-intervals)                 | CPU         | a lattice of 97 by 97 points                |
| `sin(x) * cos(y)`                            | [a heatmap](/guide/cpu-and-gpu?s=a-heatmap-or-a-complex-field)                                  | GPU         | every pixel, every frame                    |
| `z^2 + 1`                                    | [a complex field](/guide/cpu-and-gpu?s=a-heatmap-or-a-complex-field)                            | GPU         | every pixel, every frame                    |
| `si(x) * cos(y)`                             | [a field with a CPU-only function](/guide/cpu-and-gpu?s=a-field-that-calls-a-cpu-only-function) | CPU and GPU | a table along one axis, then every pixel    |
| a color or a width that varies               | [a display value](/guide/cpu-and-gpu?s=a-display-value-that-varies)                             | as its cell | each sample, or each pixel                  |
| a shader cell                                | [your own shader](/guide/cpu-and-gpu?s=a-shader-cell)                                           | GPU         | every pixel, every frame                    |
| the axes, the grid, the labels               | [the frame of the plot](/guide/cpu-and-gpu?s=the-axes-the-grid-and-their-labels)                | CPU         | each tick                                   |

No message tells you when a picture has passed one of the limits below. Each entry says
what to look for.

## A named value or a slider

`a := 2 * pi`, `s := sum([1 / k^2 : k in 1..100])`, `r := roots(z^3 - 1)`

- **Computed** on the CPU, in 64-bit numbers. A value that reads no slider is computed
  once, when the plot is set. A value that reads a slider or `@time` is computed again each
  time that changes.
- **Passed on** unchanged to a drawing computed on the CPU. A field receives it rounded to
  32 bits.
- **Be suspicious** of a field that needs more than 7 digits of a value. A field that reads
  `a := 1 + 1e-9` reads 1.

## A curve `y = f(x)`

`y = sin(x)`, `x = cos(y)`, `y = f(x)` for a function `f` of your own

- **Computed** on the CPU, in 64-bit numbers. Every function in the
  [function reference](/functions) can be called.
- **Sampled** at 4800 evenly spaced points across three widths of the view, which is 1600
  across the view itself. Up to 8192 more points are added where the curve bends by more
  than half a pixel between samples, and at each jump, pole and edge of the domain, which
  bisection places.
- **Computed again** when a slider it reads moves, when the view leaves the three widths,
  when a zoom in halves the view, and once more when the view comes to rest. A view at
  rest shows the same curve however you reached it. A curve that reads `@time` is
  computed again every frame.
- **Be suspicious** when the function changes faster than the samples. A spike narrower
  than 1/1600 of the view can be missed. A wave with more than about 800 periods across
  the view is drawn as a smooth wave of a longer period: `y = sin(1000 * x)` over −10 to 10
  shows 16 periods where there are 3183. Zoom in until the shape stops changing.
- **Positions** keep their 64-bit accuracy on the way to the screen. See
  [From the CPU to the screen](/guide/cpu-and-gpu?s=from-the-cpu-to-the-screen).

## A parametric curve or a family

`{ (cos(t), sin(t)) : 0 <= t <= 2 * pi }`, `{ y = sin(k * x) : k in 1..5 }`

- **Computed** on the CPU, in 64-bit numbers.
- **Sampled** over the whole interval of the parameter, not over the view: 256 points, then
  more where the curve bends, up to 16384 for one curve and 262144 for one cell. When the
  view comes to rest, the pieces that cross it are sampled again at its scale.
- **A family** draws at most 1024 members. Each member of `{ y = … : k in … }` is sampled
  as [a curve](/guide/cpu-and-gpu?s=a-curve-y-f-x). The members of a family of parametric
  curves share the cell's 262144 points, so many members means fewer points for each.
- **Computed again** when a slider it reads moves, and every frame if it reads `@time`. A
  pan or a zoom only adds samples.
- **Be suspicious** of a curve that turns more often than its samples can follow. A circle
  traced 16000 times over its interval is drawn as chords across a disc.

## An implicit curve

`x^2 + y^2 = 1`, `sin(x) = cos(y)`

An implicit curve is drawn as lines computed on the CPU, unless it is dense.

- **Computed** on the CPU, in 64-bit numbers. The difference of the two sides is computed
  at the corners of a grid whose cells are 4 pixels wide, at most 1024 cells a side, over
  twice the view. The curve crosses a cell's edge where the sign changes. Bisection places
  the crossing to 1/4096 of the edge. A change of sign where the value grows instead of
  shrinking is a pole, and no line is drawn there. A cell that may hide two branches is
  divided into 1-pixel cells.
- **On the GPU instead** when the curve is dense: when the grid finds a crossing on about
  one cell edge in twenty or more. Lines would then cost more than the picture is worth,
  so each pixel looks for the curve itself, in 32-bit numbers: 9 values of the expression
  around its center where the curve is far, and 17 or more where it is near. On a plot 1000 pixels wide, `sin(x * y) = 0` is
  lines in a view 10 wide and is computed per pixel in a view 60 wide.
- **Always on the CPU** when the cell is a family of curves, when its line has a dash or a
  halo, when the curve is selected, when its color or width varies along it, when it has
  an `omit`, and when it calls a function that has no GPU form.
- **Computed again** when a slider it reads moves, when the view leaves the part that was
  computed, and when a zoom doubles the scale.
- **Be suspicious**, on the CPU, of detail smaller than a pixel. Two branches closer than
  about a pixel can be drawn dashed or joined. A point that is the whole curve, as in
  `x^2 + y^2 = 0`, draws nothing. A loop smaller than a grid cell can be missed. On the
  GPU, every caution for [a field](/guide/cpu-and-gpu?s=a-heatmap-or-a-complex-field)
  applies.

## A trajectory

`{ flow((y, -x), (1, 0), t) : 0 <= t <= 6 }`, `flow(F, (1, 0), 2)`

- **Computed** on the CPU, in 64-bit numbers, by the Dormand–Prince method of order 5,
  which chooses its own steps. Each step keeps its error under one millionth of the size
  of the drawing so far. The integration starts at `t = 0` and runs to both ends of the
  interval. It does not stop at the edge of the view.
- **Sampled** from the integrator's own curve between its steps, closely enough that the
  drawn line is within a quarter of a pixel of it. A zoom adds points from the same
  solution and does not integrate again.
- **Computed again** when a slider it reads moves. A pan or a zoom integrates nothing.
- **Limits.** A trajectory takes at most 8192 steps, and a cell about a million values of
  the field. A trajectory that stops early, at a point where the field is undefined, where
  the solution blows up or at one of these limits, says so under its cell.
- **Be suspicious** of a long time. The error of each step adds to the last, so an orbit
  followed for many turns drifts. The tolerance is set for the whole drawing, not for the
  part you are looking at, so a zoom shows the drift more closely and not a better
  solution.

## Points

`(1, 2)`, `[(k, k^2) : k in 1..5]`, `{ (m, n) : m in -3..3, n in -2..2 }`

- **Computed** on the CPU, in 64-bit numbers, one point at a time. Nothing is sampled, so
  each point is where the arithmetic puts it.
- **Computed again** when a slider it reads moves. A pan or a zoom computes nothing.
- **Limits.** A cell draws its first 1048576 points and says so when it has more.

## A shape or a label

`circle((0, 0), 1)`, `segment((0, 0), (1, a))`, `polygon((0, 0), (1, 0), (0, 1))`,
`text('peak', (2, sin(2)))`

- **Computed** on the CPU, in 64-bit numbers: the centers, radii, corners and positions,
  and the numbers a label shows. The GPU draws the shape from them.
- **Computed again** when a slider it reads moves.
- **On the GPU** only where a polygon's fill color or opacity reads `x` and `y`. That is
  computed at each pixel inside the polygon, as [a field](/guide/cpu-and-gpu?s=a-heatmap-or-a-complex-field)
  is.

## A region given by an inequality

`x^2 + y^2 < 1 && y > 0`

- **Computed** on the GPU, in 32-bit numbers, at the center of every pixel, every time the
  plot draws. The edge is placed within the pixel from how fast each side changes there.
- **Computed again** with every pan, zoom and slider move, which only send new numbers to
  the GPU.
- **On the CPU** only for a dashed boundary, since a dash is measured along the line. It is
  traced as [an implicit curve](/guide/cpu-and-gpu?s=an-implicit-curve) is.
- **Be suspicious** of a part smaller than a pixel, and of an edge after zooming in very far,
  where 32-bit numbers run out.

## A region over two intervals

`{ (x, y) : 0 <= x <= 3, 0 <= y <= sin(x) }`

- **Computed** on the CPU, in 64-bit numbers, on a lattice of 97 by 97 points of its two
  intervals. Where a bound or a condition cuts the region, bisection places the edge.
- **Computed again** when a slider it reads moves. A pan or a zoom computes nothing.
- **Be suspicious** of an edge that turns more than once between two lattice points, which
  are 1/96 of the interval apart. It is drawn straight between them, at every zoom.

## A heatmap or a complex field

`sin(x) * cos(y)`, `z^2 + 1`, a field that calls `iterate` or `sum`

- **Computed** on the GPU, in 32-bit numbers, at the center of every pixel, every time the
  plot is drawn. Nothing is sampled ahead and nothing is kept. An `iterate` or a `sum`
  inside the expression runs as a loop on the GPU, at every pixel.
- **The pixel's own coordinates** are 32-bit numbers too.
- **Sliders and named values** are computed on the CPU and arrive rounded to 32 bits.
  Moving a slider changes a number the GPU reads. It compiles nothing.
- **Level lines** are drawn by the GPU from the value at a pixel and at its neighbors.
- **A fitted color range**, and the legend's numbers, come from the GPU. It samples the
  view at 65536 points and then searches for the least and the greatest value.
- **The value under the pointer**, which [`plot.pick`](/guide/embed?s=find-what-is-under-the-pointer)
  returns, is computed on the CPU, in 64-bit numbers, from the cell's expression. It can
  be right where the picture is wrong.

Be suspicious of a field in five cases. None of them produces a message.

1. **A narrow view far from 0.** Near 1000 a 32-bit number moves in steps of 0.00006. A
   pixel narrower than that shares its coordinates with its neighbors, and the field is
   drawn in blocks. It happens when the view is narrower than about a ten-thousandth of
   its distance from 0, and sooner on a wider plot.
2. **Subtraction of nearly equal numbers.** Seven digits are soon used up.
3. **A step that leaves the range.** A value past 3.4e38 on the way to an ordinary result
   is not drawn or is drawn wrong: `exp(z) / (1 + exp(z))` is close to 1 for a large real
   part, and it draws nothing to the right of 88.7.
4. **Detail finer than two pixels.** One value a pixel cannot show it. It shows a coarser
   pattern that is not there: `sin(10000 * x) * cos(10000 * y)` over −1 to 1.
5. **The GPU's own functions.** Its `sin`, `exp` and `log` are less exact than the CPU's,
   and they differ a little from one GPU to another. Two machines can draw a picture that
   depends on the seventh digit differently.

The first case is easy to see. In this figure the black curve is computed on the CPU, and
the colors are computed on the GPU from the same sine.

```json id=field-far-from-zero
{
  "view": { "x-range": [1000, 1000.001], "y-range": [-0.0003, 0.0003] },
  "cells": [
    {
      "value": "y = 0.0002 * sin(12000 * (x - 1000))",
      "display": { "line-color": "black", "line-width": 2 }
    },
    { "value": "sin(12000 * (x - 1000)) * cos(12000 * y)" }
  ]
}
```

The curve is smooth, and the colors change in vertical bands. Each band is one 32-bit
value of `x`. The vertical direction is smooth because `y` is near 0, where 32-bit numbers
are close together. The same two cells in a view from 0 to 0.001 have no bands.

The second case needs no unusual view. Both halves of the next figure are the same
function, `(z - 1)^5`. The left half is written multiplied out, and the right half is
written as the power.

```json id=field-cancellation size=large
{
  "view": { "x-range": [0.9, 1.1], "y-range": [-0.06, 0.06] },
  "cells": [
    {
      "value": "if(re(z) < 1, z^5 - 5 * z^4 + 10 * z^3 - 10 * z^2 + 5 * z - 1, (z - 1)^5)"
    }
  ]
}
```

The right half shows a zero of order five. The left half is noise near the zero, because
its six terms are each about 1 to 10 in size and their sum is under 0.00001. Drawn as
curves, `y = x^5 - 5 * x^4 + 10 * x^3 - 10 * x^2 + 5 * x - 1` and `y = (x - 1)^5` agree to
the width of the line in this view, since a curve has 16 digits.

To check a field you doubt, draw a slice of it as a curve, read its value with
`plot.pick`, or write it so that it subtracts less.

## A field that calls a CPU-only function

`si(x) * cos(y)`

The [function reference](/functions) marks each function that has no GPU form as CPU only.

- **Of one axis alone**, the call is computed on the CPU, in 64-bit numbers, into a table
  along that axis: two samples for each pixel, across three widths of the view, from 64 to
  8192 samples. The table is stored in 32-bit numbers. The GPU reads it at each pixel and
  draws a straight line between two samples. The rest of the expression is computed on
  the GPU.
- **Computed again** when a slider inside the call moves, when a pan leaves the three
  widths, and when a zoom doubles the scale.
- **Of both axes**, as in `si(x * y)`, the field is not drawn, and the cell says which
  function stops it.
- **In a curve, a point or a named value** the function is called on the CPU as any other.

[Load the extended math library](/guide/embed?s=load-the-extended-math-library) has a figure.

## A display value that varies

`"line-color": "hsl(40 * x, 1, 0.5)"`, `"omit": "x^2 + y^2 > 4"`

A display value that is an expression is computed where its cell is computed.

- **On a curve**, a color, a width or an opacity is computed on the CPU at each sample of
  the curve. The GPU blends from one sample to the next.
- **On a field**, it is computed on the GPU at each pixel, in 32-bit numbers.
- **On a polygon**, a fill that reads `x` and `y` is computed on the GPU at each pixel.
- **`omit`** on a curve is computed on the CPU, and bisection places the end of the curve.
  On a field it is computed on the GPU at each pixel.

## A shader cell

- **Computed** on the GPU, in 32-bit numbers, at every pixel, every frame. The code is
  yours.
- **Its inputs** `u.<name>` are computed on the CPU and arrive rounded to 32 bits.
- **Be suspicious** as of [a field](/guide/cpu-and-gpu?s=a-heatmap-or-a-complex-field).

[Write a shader cell and animate it](/guide/shaders) has the rest.

## The axes, the grid and their labels

- **Computed** on the CPU, in 64-bit numbers: where each tick and grid line falls, and
  what each label says.
- **Computed again** when the view changes.

## From the CPU to the screen

The GPU draws what the CPU computed, and the GPU holds positions as 32-bit numbers. Versiera
keeps the accuracy in two steps.

- **Positions are stored relative to a point near the drawing.** The CPU subtracts that
  point in 64-bit numbers before it rounds. A curve near 1000000 in a view 0.001 wide is
  as smooth as one near 0.
- **Very large and very small views are scaled first**, so a view 1e-40 or 1e40 wide
  draws.

The zoom stops where 64-bit numbers end: at a view narrower than 1e-12 of its distance
from 0, and at a view wider than 1e300. The plot says so when it stops.

None of this helps a field, whose coordinates the GPU computes itself.

The CPU's work for an implicit curve may run in a worker, off the page's main thread, once
it takes more than a few milliseconds: a slider or a pan then stays smooth, and the screen
shows the last curve computed until the next one arrives. The picture is the same either
way.
