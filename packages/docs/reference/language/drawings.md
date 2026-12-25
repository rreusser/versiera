# Drawings

Lines, circles, polygons, labels and formulas: values that draw.

## Drawing {#drawing}

- **Form:** `c := circle(p, r)`
- **In short:** a value that draws

A drawing is a value like any other: named, returned by a function, collected; a cell whose value is a drawing, or a list or set of them, draws it.

In a list or set with a drawing in it, a point, a curve or a region is its drawing too: `[p, text('a', p)]` is a labeled point. There is no `point` function, as `(1, 2)` is the point. Kinds are drawn one after another, in the order each first appears.

A drawing has no arithmetic, nor has a list with one in it. A position is a point or one complex number. Geometry is in data units; how a drawing looks (color, size, anchor, fill) is a display property, in pixels.

```samples
source: label := text('hi', (0, 1))
reads as: label := text("hi", (0, 1))
status: defines
note: A named drawing; a cell `label` draws it.

source: { segment((m, n), (m - n/4, n + m/4)) : m in -2..2..1, n in -2..2..1 }
reads as: { segment((m, n), (m - n / 4, n + m / 4)) : m in -2..2..1, n in -2..2..1 }
status: draws
note: A set of 25 segments: a sampled vector field. With `"line-head": "end"` each is an arrow.

source: [(1, 2), text('peak', (1, 2))]
reads as: [(1, 2), text("peak", (1, 2))]
status: draws
note: A labeled point: a list of a point and a label.

source: circle((x, 0), 1)
reads as: circle((x, 0), 1)
status: error
error: a point, a set or a drawing whose position reads the axes is not supported yet (a drawing's geometry reads x)
note: For one circle per value, use a set over a stepped parameter.
```

```samples hidden
source: { circle((t, 0), 0.1) : 0 <= t <= 1 }
reads as: { circle((t, 0), 0.1) : 0 <= t <= 1 }
status: error
error: a set of drawings over a continuous parameter is not supported yet

source: [(0, 0), circle((0, 0), 1), { (t, t) : 0 <= t <= 1 }]
reads as: [(0, 0), circle((0, 0), 1), { (t, t) : 0 <= t <= 1 }]
status: draws

source: [z^2, circle(0, 1)]
reads as: [z ** 2, circle(0, 1)]
status: error
error: beside a drawing in one list is not supported yet

source: text('a') + 1
reads as: text("a") + 1
status: error
error: a drawing has no arithmetic
```

Limits:

- A graph, a field, a condition or a trajectory in a list with drawings in it, such as `[z^2, circle(0, 1)]`: give each a cell of its own. ([Limits today](/language/limits?s=limit-field-beside-drawing))
- A polygon whose vertices are written as a set, in a list of drawings of more than one kind: give that polygon a cell of its own. ([Limits today](/language/limits?s=limit-drawing-kinds-mixed))
- A set of drawings over an interval: step the parameter, `k in a..b..h`. ([Limits today](/language/limits?s=limit-drawings-continuous))

See also: [Draw points, lines, shapes, labels and fields](/guide/drawings)

## Label {#text}

- **Form:** `text(s, p)`
- **In short:** the string s at p

`text(s, p)` draws the string `s` at the position `p`; its position follows the data, and its size and offset are in pixels.

Its font has Latin-1, Greek, the superscript and subscript digits (`R₂`, `10⁻⁵`) and the common math symbols; a character it has no glyph for draws as `�`.

```samples
source: text('peak', (2, sin(2)))
reads as: text("peak", (2, sin(2)))
status: draws
note: It moves with the data and keeps its size under zoom.
```

See also: [Label a point, a value or the plot](/guide/labels)

## Formula {#tex}

- **Form:** `tex(s, p)`
- **In short:** TeX typeset at p

`tex(s, p)` typesets the TeX `s` at `p`, like a label; it needs a typesetter, `Plot.create(el, { tex: createTexTypesetter() })` from `versiera/tex`.

Without a typesetter the cell is an error that names the package, and TeX that does not parse is an error with TeX’s message. Placeholders work as in `text`.

```samples
source: tex('x^2 + y^2 = r^2', (0, 1))
reads as: tex("x^2 + y^2 = r^2", (0, 1))
status: draws
```

## Line and segment {#line}

- **Form:** `line(p, q, …), segment(p, q)`
- **In short:** points joined in order; a start to an end

`line(p, q, …)` joins two points or more in order, and `line(L, M, …)` is a line through each list; `segment(p, q)` is the straight line from `p` to `q`.

`line` groups points by line, and `segment` by end. `segment` lifts over lists as arithmetic does, so `segment(L, M)` goes from each point of `L` to the matching point of `M`. One argument that is a list of lists, `line([L, M])`, is the lines written out.

Points beside lists are an error, and so is a set, which has no order to join its points in.

The lines of one `line` call are one drawing with one style. Where a point is undefined, the line has a gap.

An arrow is either with a head at its end, `"line-head": "end"`, sized in pixels.

```samples
source: line((0, 0), (1, 1), (2, 0))
reads as: line((0, 0), (1, 1), (2, 0))
status: draws
note: One bent line.

source: line([(0, 0), (0, 1)], [(3, 0), (3, 1)])
reads as: line([(0, 0), (0, 1)], [(3, 0), (3, 1)])
status: draws
note: Two vertical lines.

source: segment([(0, 0), (0, 1)], [(3, 0), (3, 1)])
reads as: segment([(0, 0), (0, 1)], [(3, 0), (3, 1)])
status: draws
note: The same lists, and two horizontal ones.
```

See also: [Draw points, lines, shapes, labels and fields](/guide/drawings)

## Circle {#circle}

- **Form:** `circle(c, r)`
- **In short:** center c, radius r

`circle(c, r)` is the circle of center `c` and radius `r`, in data units.

```samples
source: circle((0, 0), a)
with: a := 1
reads as: circle((0, 0), a)
status: draws
note: Its radius follows the slider `a`.
```

## Polygon {#polygon}

- **Form:** `polygon(p, q, …)`
- **In short:** closed, through its vertices

`polygon(p, q, …)` is the closed shape through three vertices or more in order, and `polygon(L, M, …)` is one shape with a ring through each list, filled by the even-odd rule.

By that rule a ring inside another is a hole, a ring inside the hole is filled, and rings that overlap leave the overlap empty, whichever way each one winds. Separate shapes are members of a list, `[polygon(L), polygon(M)]`.

Points and lists are given as to `line`. A ring closes itself, and a last vertex equal to the first is ignored.

A polygon with a written vertex that is undefined, or any that is infinite, is not drawn, with a warning that names the vertex. In a list built over a range, an undefined vertex is left out.

`join` puts lists end to end, so a list built over a range can be one run of vertices and a few single points can close it. The region between two curves needs no polygon: it is `{ (x, y) : a <= x <= b, f(x) <= y <= g(x) }` ([Region](/guide/drawings?s=region)).

```samples
source: polygon((0, 0), (4, 0), (0, 4))
reads as: polygon((0, 0), (4, 0), (0, 4))
status: draws
note: A triangle.

source: polygon([(0, 0), (4, 0), (4, 4), (0, 4)], [(1, 1), (3, 1), (3, 3), (1, 3)])
reads as: polygon([(0, 0), (4, 0), (4, 4), (0, 4)], [(1, 1), (3, 1), (3, 3), (1, 3)])
status: draws
note: A square with a square hole.

source: polygon(join([ (k, 1 + cos(pi*k)/2) : k in 0..6 ], [(6, 0), (0, 0)]))
reads as: polygon(join([ (k, 1 + cos(pi * k) / 2) : k in 0..6 ], [(6, 0), (0, 0)]))
status: draws
note: A zigzag top over the integers, closed by two points on the axis.

source: { polygon([ (3*n + cos(2*pi*k/n), sin(2*pi*k/n)) : k in 1..n ]) : n in 3..6 }
reads as: { polygon([ (3 * n + cos(2 * pi * k / n), sin(2 * pi * k / n)) : k in 1..n ]) : n in 3..6 }
status: draws
note: A triangle, a square, a pentagon and a hexagon: each has its own number of vertices.

source: { (x, y) : 0 <= x <= 3, min(sin(x), x/3) <= y <= max(sin(x), x/3) }
reads as: { (x, y) : 0 <= x <= 3, min(sin(x), x / 3) <= y <= max(sin(x), x / 3) }
status: draws
note: The region between two curves, which cross: a set over two intervals, not a polygon.
```

```samples hidden
source: { (x, y) : -1 <= x <= 1, 0 <= y <= exp(-x^2) }
reads as: { (x, y) : -1 <= x <= 1, 0 <= y <= exp(-(x ** 2)) }
status: draws
```

See also: [Draw points, lines, shapes, labels and fields](/guide/drawings)
