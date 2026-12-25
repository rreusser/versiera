---
tags: [ray-tracing, polygon, color, tuples, points, sliders, 3d]
order: 20
section: mad-science
see: [color, points]
---

```json
{
  "view": { "x-range": [-1.7, 1.7], "y-range": [-1.2, 1.2], "aspect": 1 },
  "style": {
    "grid-major-visible": false,
    "grid-minor-visible": false,
    "axis-visible": false,
    "tick-visible": false,
    "label-visible": false,
    "frame-visible": false
  },
  "cells": [
    { "text": "# A ray-traced sphere\n\nThis picture is one polygon the size of the view. Its fill color follows a ray from a camera through each pixel into a scene: a mirrored sphere on a polished checkered floor, under a sun. Drag the picture to move the camera around the sphere, and drag the sun. Drag `gloss` down to turn the mirror into red plastic. Zoom in on a reflection: every pixel is traced again, so the picture stays sharp." },
    { "value": "gloss := 1", "slider": { "min": 0, "max": 1 } },
    { "text": "The scene has $y$ up, the sphere at the origin with radius 1, and the floor at $y = -1$. The camera is `D` away from the sphere and looks at it. Its two angles follow `mid`, the middle of the view, so panning the plot turns the camera: `spin` is how far the view has moved across, and `tilt` how far up, squeezed between the floor and straight overhead, so the camera slows toward either and never passes it. A pixel at $(x, y)$ sends its ray through the point $(x, y)$ − `mid` of a screen placed `F` in front of the camera. Taking `mid` away again keeps the picture in place while the view moves, and zooming in is a longer lens." },
    { "value": "mid := view(0.5, 0.5)" },
    { "value": "spin := mid[0] - 0.4" },
    { "value": "tilt := 0.03 + 1.27 / (1 + exp(2.36 - 3 * mid[1]))" },
    { "value": "D := 5.5" },
    { "value": "F := 2.4" },
    { "value": "eye := D * (cos(tilt) * sin(spin), sin(tilt), cos(tilt) * cos(spin))" },
    { "value": "ahead := -eye / D" },
    { "value": "right := (cos(spin), 0, -sin(spin))" },
    { "value": "above := (-sin(tilt) * sin(spin), cos(tilt), -sin(tilt) * cos(spin))" },
    { "value": "ray(u, v) := unit(F * ahead + u * right + v * above)" },
    {
      "folder": "Vectors and blends",
      "collapsed": true,
      "cells": [
        { "value": "dot(a, b) := a[0] * b[0] + a[1] * b[1] + a[2] * b[2]" },
        { "value": "unit(a) := a / sqrt(dot(a, a))" },
        { "value": "blend(a, b, t) := a + (b - a) * t" },
        { "value": "tint(a, b) := (a[0] * b[0], a[1] * b[1], a[2] * b[2])" },
        { "value": "ease(t) := clamp(t, 0, 1)^2 * (3 - 2 * clamp(t, 0, 1))" },
        { "value": "px := (view(1, 0)[0] - view(0, 0)[0]) / @width" }
      ]
    },
    { "text": "The sun is a direction in the scene, set by its bearing `az` and its height `el`, so it stays where it is while the camera turns. It has two handles, and dragging either changes `az` and `el`. One is the sun itself: its direction projected onto the screen, hidden while the sun is behind the camera. The other is on the dial in the corner, a map of the sky from above with the sphere in the middle and straight ahead at the top. Its direction from the middle is the sun's bearing, and it is at the rim when the sun is on the horizon. A low sun is redder, and so is the sky near the horizon. The sky's color depends only on the direction of a ray, with a bright core and two wider glows around the sun." },
    { "value": "az := -0.18", "slider": { "min": -3.14, "max": 3.14 } },
    { "value": "el := 0.09", "slider": { "min": 0.01, "max": 1.5 } },
    { "value": "sun := (-cos(el) * sin(az), sin(el), -cos(el) * cos(az))" },
    {
      "value": "mid + F * (dot(sun, right), dot(sun, above)) / dot(sun, ahead)",
      "display": { "point-color": "#ffb703", "point-drags": ["az", "el"], "visible": "dot(sun, ahead) > 0.05" }
    },
    { "value": "dial := view(0.89, 0.15)" },
    { "value": "R := 42 * px" },
    {
      "value": "circle(dial, R)",
      "display": { "circle-line-color": "#ffffff", "circle-line-opacity": 0.7, "circle-line-width": 1.5, "circle-fill-color": "#000000", "circle-fill-opacity": 0.25 }
    },
    { "value": "circle(dial, 0.14 * R)", "display": { "circle-line-width": 0, "circle-fill-color": "#b3120d", "circle-fill-opacity": 1 } },
    {
      "value": "dial + R * (1 - el / 1.5) * (-sin(az - spin), cos(az - spin))",
      "display": { "point-color": "#ffb703", "point-drags": ["az", "el"] }
    },
    { "value": "low := exp(-3 * sun[1])" },
    { "value": "sunlight := blend((1, 0.95, 0.85), (1, 0.5, 0.2), low)" },
    { "value": "glow(e) := 50 / (1 + 6000 * e)^2 + 0.8 / (1 + 120 * e)^2 + 0.14 / (1 + 10 * e)^2" },
    { "value": "sky(d) := blend(blend((0.36, 0.56, 0.9), (0.95, 0.36, 0.1), low), blend((0.02, 0.1, 0.42), (0.01, 0.02, 0.13), low), sqrt(clamp(1.6 * d[1], 0, 1))) + glow(1 - clamp(dot(d, sun), -1, 1)) * sunlight" },
    { "text": "A ray from $o$ in the direction $d$ meets the floor after the distance `reach`. The checkerboard there is averaged over the patch of floor one pixel covers, which grows toward the horizon. Without that the far squares would shimmer. The floor is lit by the sun, except in the sphere's shadow, and by the sky, less so under the sphere. The shadow is soft: a point is darker the closer its line to the sun passes to the sphere, relative to how far along that line the sphere is." },
    { "value": "reach(o, d) := max(1 + o[1], 0) / max(-d[1], 1e-4)" },
    { "value": "stripe(u, w) := 2 * (abs(fract((u - 0.5 * w) / 2) - 0.5) - abs(fract((u + 0.5 * w) / 2) - 0.5)) / w" },
    { "value": "checker(p, w) := 0.5 - 0.5 * stripe(p[0], w) * stripe(p[2], w)" },
    { "value": "lit(c, m) := if(-c - sqrt(max(m, 0)) < 0, 1, ease(6 * (sqrt(max(1 - m, 0)) - 1) / (-c - sqrt(max(m, 0)))))" },
    { "value": "shadow(p) := lit(dot(p, sun), dot(p, sun)^2 - dot(p, p) + 1)" },
    { "value": "tiles(p, w) := tint(blend((0.05, 0.07, 0.12), (0.85, 0.83, 0.8), checker(p, max(w, 1e-4))), 2.4 * sqrt(max(sun[1], 0)) * shadow(p) * sunlight + (1 - 1 / (dot(p, p) * sqrt(dot(p, p)))) * 0.5 * sky((0, 1, 0)))" },
    { "text": "A ray that misses the sphere sees the sky if it points up and the floor if it points down, and the floor fades into the horizon's color with distance." },
    { "value": "haze(o, d) := 1 - exp(-0.025 * reach(o, d))" },
    { "value": "down(d) := clamp(0.5 - d[1] * F / px, 0, 1)" },
    { "value": "beyond(o, d, k) := blend(sky(d), blend(tiles(o + reach(o, d) * d, k * reach(o, d) * px / (F * max(-d[1], 1e-4))), sky((d[0], 0, d[2])), haze(o, d)), down(d))" },
    { "text": "The ray $o + t\\,d$ meets the sphere where $|o + t\\,d|^2 = 1$, a quadratic in $t$ whose smaller root is `hit`. The sphere has radius 1, so the point it meets is also the surface's normal $n$ there. The mirror follows the reflected ray $d - 2 (d \\cdot n)\\, n$ and shows what lies `beyond` it. A surface reflects more at a glancing angle, which is the fifth power in `shine`. With `gloss` at 0 only the rim reflects, and the rest is red paint lit by the sun and the sky. `cover` is the share of a pixel the sphere fills, which smooths its outline." },
    { "value": "hit(o, d) := -dot(o, d) - sqrt(max(dot(o, d)^2 - dot(o, o) + 1, 0))" },
    { "value": "cover(o, d, k) := if(dot(o, d) < 0, clamp(0.5 + (1 - sqrt(max(dot(o, o) - dot(o, d)^2, 0))) * F / (-dot(o, d) * k * px), 0, 1), 0)" },
    { "value": "shine(c) := blend(0.04, 1, gloss) + (1 - blend(0.04, 1, gloss)) * (1 - clamp(c, 0, 1))^5" },
    { "value": "paint(n) := tint((0.7, 0.07, 0.05), 2.4 * max(dot(n, sun), 0) * sunlight + (0.5 + 0.5 * n[1]) * 0.5 * sky((0, 1, 0)) + (0.5 - 0.5 * n[1]) * (0.12, 0.12, 0.12))" },
    { "value": "surface(d, n) := blend(paint(n), tint(beyond(n, d - 2 * dot(d, n) * n, 6), blend((1, 1, 1), (1, 0.84, 0.66), gloss)), shine(-dot(d, n)))" },
    { "value": "ball(o, d) := surface(d, o + hit(o, d) * d)" },
    { "text": "The ray of this pixel is `dir`. The floor is polished, so where the ray lands on it at `spot`, a second ray leaves in the mirrored direction and may find the sphere or the sky. That is the sphere's reflection under it, and the bright patch below the sun. The result is light, in three numbers that can be far above 1 near the sun. `film` squeezes them into the range a screen can show." },
    { "value": "dir := ray(x - mid[0], y - mid[1])" },
    { "value": "spot := eye + reach(eye, dir) * dir" },
    { "value": "bounce := (dir[0], -dir[1], dir[2])" },
    { "value": "polish := 0.9 * (0.05 + 0.95 * (1 - clamp(-dir[1], 0, 1))^5)" },
    { "value": "ground := blend(tiles(spot, reach(eye, dir) * px / (F * max(-dir[1], 1e-4))), blend(sky(bounce), ball(spot, bounce), cover(spot, bounce, 3)), polish)" },
    { "value": "behind := blend(sky(dir), blend(ground, sky((dir[0], 0, dir[2])), haze(eye, dir)), down(dir))" },
    { "value": "light := 0.75 * blend(behind, ball(eye, dir), cover(eye, dir, 1))" },
    { "value": "film(c) := sqrt(max(c, 0) * (2.51 * max(c, 0) + 0.03) / (max(c, 0) * (2.43 * max(c, 0) + 0.59) + 0.14))" },
    {
      "value": "polygon(view(0, 0), view(1, 0), view(1, 1), view(0, 1))",
      "display": {
        "polygon-fill-color": "rgb(film(light[0]), film(light[1]), film(light[2]))",
        "polygon-line-width": 0
      }
    }
  ]
}
```
