# Placing by the view

`view(u, v)`: the point a fraction across and up the visible plot.

## A point placed by the view {#view}

- **Form:** `view(u, v)`
- **In short:** the point a fraction u across and v up the plot

`view(u, v)` is the point a fraction `u` across and `v` up the visible plot: `(0, 0)` is its bottom-left corner and `(1, 1)` its top-right. It is a tuple, so it can be named, shifted, indexed and passed.

A drawing that reads it keeps its place on the screen as the view moves, and the window is not fitted to it. The fractions are real numbers and may be sliders; outside 0 to 1 they lie off the edges. For a margin in pixels, give the text a `text-anchor` and a `text-offset`.

With sliders for `u` and `v`, dragging the point sets them. A shader cell names the same point `mix(view.min, view.max, vec2f(u, v))`.

```samples
source: text('a label', view(0.05, 0.95))
reads as: text("a label", view(0.05, 0.95))
status: draws
note: Near the top-left corner, wherever the view moves.

source: view(a, b)
with: a := 0.9
with: b := 0.1
reads as: view(a, b)
status: draws
note: A point the reader can drag; dragging it sets `a` and `b`.

source: view(i, 0)
reads as: view(i, 0)
status: error
error: view's arguments are fractions of the view, real numbers, and `i` is complex
```

```samples hidden
source: circle((0, 0), 0.1 * (view(1, 0)[0] - view(0, 0)[0]))
reads as: circle((0, 0), 0.1 * (view(1, 0)[0] - view(0, 0)[0]))
status: draws

source: view(0.5)
reads as: view(0.5)
status: error
error: `view(u, v)` takes 2 arguments, how far across and how far up the view from 0 to 1, not 1

source: p := view
reads as: p := view
status: error
error: `view` is a function that returns a point; write `view(u, v)`
```

See also: [Label a point, a value or the plot](/guide/labels) · [Functions and constants](/functions)
