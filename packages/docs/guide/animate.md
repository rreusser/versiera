---
title: Animate a plot with time
kind: how-to
topic: motion
label: Animation
summary: Make a point, a curve or a color move on its own, loop it, pause it from your page, or step through it with a slider
order: 10
---

Use `@time` to make a plot move by itself. It is the number of seconds since the plot
started. The red dot below swings along the sine curve.

```json id=animate-point
{
  "view": { "x-range": [-3.5, 3.5], "y-range": [-1.5, 1.5] },
  "cells": [
    { "value": "u := 3 * sin(@time)" },
    {
      "value": "(u, sin(u))",
      "display": { "point-size": 10, "point-color": "#c0392b" }
    },
    { "value": "y = sin(x)" }
  ]
}
```

A plot that uses `@time` redraws on every frame. Any other plot draws only when something
changes.

Give an animated plot its `x-range` and `y-range`, as here. A range you leave out is fitted
to the drawings when the plot is set and when a slider moves, not on every frame: the view
stays where it is while the clock runs, and a drawing can move out of it.

## Move a point along a curve

Compute the point's position from `@time`. Above, `u` swings between $-3$ and $3$, and the
point is `(u, sin(u))`.

```versiera
u := 3 * sin(@time)
(u, sin(u))
```

## Make a curve move

Use `@time` in the curve's equation. The blue wave below travels to the right, because
subtracting `@time` from `x` shifts it by one unit every second. The red wave stays in
place while its height rises and falls.

```json id=animate-wave
{
  "view": { "x-range": [-6, 6], "y-range": [-1.5, 1.5] },
  "cells": [
    { "value": "y = sin(2 * (x - @time))" },
    { "value": "y = 0.5 * sin(3 * x) * cos(3 * @time)" }
  ]
}
```

To travel at speed `c`, write `x - c * @time`. Write `x + @time` to travel left. A field
moves the same way, as in `sin(3 * x - 2 * @time) * cos(3 * y)`.

## Repeat a motion

`sin(@time)` swings back and forth. For a motion that runs one way and starts again, use
`mod(@time, T)`, which counts from 0 up to `T` and jumps back to 0. The dot below crosses
the parabola every 4 seconds.

```json id=animate-loop
{
  "view": { "x-range": [-2.5, 2.5], "y-range": [-0.5, 4.5], "aspect": 1 },
  "cells": [
    { "value": "s := mod(@time, 4) - 2" },
    {
      "value": "(s, s ** 2)",
      "display": { "point-size": 10, "point-color": "#c0392b" }
    },
    { "value": "y = x ** 2" }
  ]
}
```

The period is the second argument of `mod`. To wait at the end, count for
longer and stop early: `s := min(mod(@time, 5), 4) - 2` waits for one second.

## Pause it or change its speed from your page

The plot has a clock that you control like a video's. This code uses a button, and a range
input named `speed`.

```javascript
button.onclick = () => {
  if (plot.paused) plot.play();
  else plot.pause();
  button.textContent = plot.paused ? 'Play' : 'Pause';
};
speed.oninput = () => {
  plot.playbackRate = Number(speed.value);
};
```

Changing `playbackRate` changes the speed from that moment on, without a jump. Set
`plot.currentTime = 0` to start over.

A plot can read whether its clock is running as `@playing`, which is false while it is
paused. For example, `"point-draggable": "!@playing"` lets a point be dragged only once the
animation has stopped, and `"visible": "!@playing"` shows a drawing only then.

Multiplying `@time` by a slider is not the same. It rescales all the time that has passed,
so the drawing jumps when you move the slider.

## Stop, scrub and loop it in the editor

On an [example page](/examples) and in [the full editor](/editor), a plot that uses
`@time` has a bar under it that runs its time. Click :icon-play: to play or pause, :icon-rewind: to go back to the start, and drag the mark to any moment.

The number at the right of the track is where the track ends, in seconds. When the time gets
there, the track doubles in length. Click :icon-loop: to go back to 0 there instead. The length
you type and the loop are saved with the plot, as `time-range` and `time-loop` in its
[`view`](/definition?s=view-time-range). For a loop
without a jump, make the motion repeat in that time. This one repeats every 4 seconds, so type
`4`:

```versiera
u := 3 * sin(2 * pi * @time / 4)
```

Click :icon-record: to save a video. With the loop on, it offers to record one loop. The tab on
the bar's edge hides the bar.

## Step through it with a slider

Give the time a name of your own, such as `T := 2`, click the settings button
:icon-style: at the right of its row, and set **Type** to **Slider**. Drag `T` below to
draw the curve by hand.

```json id=animate-scrub
{
  "view": { "x-range": [-1.4, 1.4], "y-range": [-1.3, 1.3], "aspect": 1 },
  "cells": [
    { "value": "T := 2", "slider": { "min": 0, "max": 6.28 } },
    { "value": "{ (sin(3 * t), sin(2 * t)) : 0 <= t <= T }" },
    {
      "value": "(sin(3 * T), sin(2 * T))",
      "display": { "point-size": 10, "point-color": "#c0392b" }
    }
  ]
}
```

Write `T := @time` in its place and the plot draws the curve by itself.

## Move several drawings together

Name the moving point, and write everything else in terms of it. Here `P` goes around a
circle, and the arrows and labels are computed from `P`, so only one cell reads `@time`.

```json id=circular-motion
{
  "view": { "x-range": [-3.2, 3.2], "y-range": [-2.6, 2.6], "aspect": 1 },
  "cells": [
    { "value": "w := 1", "slider": { "min": 0.2, "max": 1.6 } },
    { "value": "r := 1.5" },
    { "value": "P := r * exp(i * w * @time + 0.6i)" },
    {
      "value": "tex('v = \\omega r', P + i * w * P / 4 + 0.5 * P / r)",
      "display": { "text-size": 16, "text-color": "#2a9d8f" }
    },
    {
      "value": "tex('a = \\omega^2 r', P - w^2 * P / 4 - (0.2 + 0.45i) * P / r)",
      "display": { "text-size": 16, "text-color": "#e76f51" }
    },
    { "value": "(re(P), im(P))", "display": { "point-size": 12, "point-draggable": false } },
    { "value": "(0, 0)", "display": { "point-color": "#8a8a8a", "point-draggable": false } },
    {
      "value": "segment(P, P + i * w * P / 2)",
      "display": {
        "line-head": "end",
        "line-color": "#2a9d8f",
        "line-width": 3,
        "line-head-size": 12
      }
    },
    {
      "value": "segment(P, P - w^2 * P / 2)",
      "display": {
        "line-head": "end",
        "line-color": "#e76f51",
        "line-width": 3,
        "line-head-size": 12
      }
    },
    {
      "value": "segment(0, P)",
      "display": { "line-color": "#8a8a8a", "line-width": 1, "line-dash": "dashed" }
    },
    {
      "value": "circle((0, 0), r)",
      "display": { "circle-line-color": "#8a8a8a", "circle-line-width": 1.5 }
    }
  ]
}
```

The green arrow is the velocity and the orange one the acceleration, which points at the
center. Drag `w`, the angular speed. The velocity grows in proportion to it, and the
acceleration as its square.

## Follow the pointer

`@pointer` is the point under the mouse, and `@pointerOver` is true while the mouse is over
the plot. Below, one dot circles until you move the mouse over the plot. Then another dot
follows the mouse and shows its coordinates.

```json id=animate-pointer
{
  "view": { "x-range": [-2, 2], "y-range": [-1.5, 1.5], "aspect": 1 },
  "cells": [
    {
      "value": "(cos(@time), sin(@time))",
      "display": { "omit": "@pointerOver", "point-size": 10 }
    },
    {
      "value": "@pointer",
      "display": { "omit": "!@pointerOver", "point-size": 10, "point-color": "#c0392b" }
    },
    {
      "value": "text('${@pointer}', @pointer + (0, 0.15))",
      "display": { "omit": "!@pointerOver", "text-digits": 2 }
    }
  ]
}
```

`@pressed` is true while the mouse button, or a finger, is down.

Reference: [System values](/language/host) for `@time` and the others,
[`mod`](/functions?s=fn-mod), [`pause`](/api?s=pause),
[`currentTime`](/api?s=currenttime) and [`playbackRate`](/api?s=playbackrate). Next:
[Write a shader cell and animate it](/guide/shaders).
