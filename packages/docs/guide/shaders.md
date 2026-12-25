---
title: Write a shader cell and animate it
kind: how-to
topic: color
label: Shaders
summary: Color every pixel of a plot with your own WGSL, read sliders in it, and animate it with the time
order: 40
---

Write a shader cell to color the plot with your own WGSL, or to bring in a shader you
already have. You need to know some WGSL. Repeated steps do not need a shader, because
`iterate` does them in an ordinary cell ([Repeat a step](/guide/iterate)).

## Write a shader cell

In the editor, click **+ Add shader** under the cells, or **+ shader** between two rows
(rest the pointer midway along the line between them): the
new cell holds a shader that draws, for you to change. A shader cell has `"shader"` in place
of `"value"`. Its text declares `mainImage`, which runs once for every pixel:

```text
fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f
```

`p` is the pixel's position in the plot's coordinates, so the picture pans and zooms with
the plot. Return a color with its red, green and blue already multiplied by its alpha. In
JSON, write line breaks as `\n`.

Below, two sources send out ripples, and the shader colors where they add up.

```json id=shader-cell
{
  "view": { "x-range": [-4, 4], "y-range": [-2.5, 2.5], "aspect": 1 },
  "cells": [
    { "value": "y = sin(x)" },
    {
      "shader": "fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f {\n  let a = length(p - vec2f(-1.0, 0.0));\n  let b = length(p - vec2f(1.0, 0.0));\n  let w = 0.5 + 0.25 * (cos(8.0 * a) + cos(8.0 * b));\n  let alpha = 0.55;\n  let c = mix(vec3f(0.95, 0.55, 0.2), vec3f(0.2, 0.45, 0.9), w);\n  return vec4f(c * alpha, alpha);\n}"
    }
  ]
}
```

The curve is the first cell, so it is drawn in front. Change a number in the shader to see
the plot update.

In the shader, `u.a` reads the slider or definition `a`. `view.min`, `view.max` and
`view.resolution` give the visible range and the size in pixels.

## Animate a shader

Read `u.time`, the number of seconds since the plot started. It is the same clock as
`@time` in other cells ([Animate a plot with time](/guide/animate)).

```json id=shader-animated
{
  "view": { "x-range": [-3, 3], "y-range": [-2, 2], "aspect": 1 },
  "cells": [
    {
      "shader": "fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f {\n  let d = vec2f(cos(u.time), sin(u.time));\n  let s = 0.5 + 0.5 * sin(6.0 * dot(p, d) - 2.0 * length(p));\n  let a = 0.6 * s;\n  return vec4f(vec3f(0.85, 0.3, 0.45) * a, a);\n}"
    }
  ]
}
```

## Port a Shadertoy shader

[Shadertoy](https://www.shadertoy.com) shaders are written in GLSL. To port one:

- Rewrite the GLSL as WGSL. `vec3` becomes `vec3f` and `float` becomes `f32`.
- Return the color instead of writing to `fragColor`.
- Read `view.resolution` for `iResolution.xy`, and `u.time` for `iTime`.

`fragCoord` means the same in both, the pixel's position from the bottom left corner. Here
is Shadertoy's starting shader:

```json id=shader-shadertoy
{
  "view": { "x-range": [-3, 3], "y-range": [-2, 2], "aspect": 1 },
  "cells": [
    {
      "shader": "fn mainImage(fragCoord: vec2f, p: vec2f) -> vec4f {\n  let uv = fragCoord / view.resolution;\n  let col = 0.5 + 0.5 * cos(u.time + uv.xyx + vec3f(0.0, 2.0, 4.0));\n  return vec4f(col, 1.0);\n}"
    }
  ]
}
```

It uses only `fragCoord`, so it stays still when you pan. Use `p` for anything that should
move with the plot.

> **Limit** Other cells cannot read what a shader computes. To draw with your own WebGPU
> pipeline, use [`attachLayer`](/api?s=attachlayer).

Reference: [`shader`](/definition?s=cells-shader) and [system values](/language/host).
