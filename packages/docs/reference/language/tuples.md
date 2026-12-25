# Tuples

Ordered numbers as one value: arithmetic, components, names.

## Tuple {#tuple}

- **Form:** `(a, b, …)`
- **In short:** numbers as one value

`(a, b, …)` is a tuple of numbers or of tuples, a value like any other; a 2-tuple of numbers draws as a point, and any other tuple draws nothing.

`(e)` with no comma is parentheses, and `(e,)` a 1-tuple.

```
tuple       := '(' expr ',' [ expr { ',' expr } [ ',' ] ] ')'
index       := primary '[' expr ']'
destructure := pattern ':=' expr
pattern     := name | '(' pattern { ',' pattern } [ ',' ] ')'
definition  := name '(' [ pattern { ',' pattern } ] ')' ':=' expr
```

```samples
source: p := (1, 2)
reads as: p := (1, 2)
status: defines

source: mid(a, b) := (a + b) / 2
reads as: mid(a, b) := (a + b) / 2
status: defines
note: A function of tuples that returns a tuple.

source: (1, 2, 3)
reads as: (1, 2, 3)
status: not-drawn
note: Only a 2-tuple of numbers draws, as a point.

source: { circle(p, r) : (p, r) in L }
with: L := [((1, 2), 3), ((4, 5), 6)]
reads as: { circle(p, r) : (p, r) in L }
status: draws
note: Each member of `L` is a point with a number: two circles, each with its own radius.
```

See also: [Plot points and make them draggable](/guide/points)

## Tuple arithmetic {#tuple-arithmetic}

- **Form:** `p + q, 2 * p, p == q`
- **In short:** componentwise, as vectors

Tuples of one shape add, subtract and scale by a number componentwise, at every depth, and `==` and `!=` compare every component; they have no product and no order.

```samples
source: (p + q) / 2
with: p := (1, 2)
with: q := (3, 0)
reads as: (p + q) / 2
status: draws
note: The midpoint, (2, 1).

source: (1, 2) + (1, 2, 3)
reads as: (1, 2) + (1, 2, 3)
status: error
error: adds a 2-tuple and a 3-tuple

source: (1, 2) + 3
reads as: (1, 2) + 3
status: error
error: adds a 2-tuple and a number
```

```samples hidden
source: p + (1, 0)
with: p := (1, 2)
reads as: p + (1, 0)
status: draws

source: (1, 2) * (3, 4)
reads as: (1, 2) * (3, 4)
status: error
error: tuples have no product
```

## Component {#component}

- **Form:** `p[k]`
- **In short:** component k, from 0

`p[k]` is component `k` of a tuple, counted from 0; a computed index past the end is `NaN`.

```samples
source: y = p[1] * x + p[0]
with: p := (1, 2)
reads as: y = p[1] * x + p[0]
status: draws
note: The line `y = 2x + 1`.

source: p[2]
with: p := (1, 2)
reads as: p[2]
status: error
error: so its indexes are 0 to 1
```

## Destructuring {#destructure}

- **Form:** `(u, v) := p`
- **In short:** a name per component

`(u, v) := p` defines one name for each component of `p`; a function's parameter names components the same way, `F((u, v)) := …`, and so does a clause that runs over a collection of tuples, `(u, v) in P`. A pattern nests as its tuple does: `((a, b), n)`.

```samples
source: (u, v) := p
with: p := (1, 2)
reads as: (u, v) := p
status: defines
note: `u` is 1 and `v` is 2.

source: { circle((a, b), n) : ((a, b), n) in L }
with: L := [((1, 2), 3), ((4, 5), 6)]
reads as: { circle((a, b), n) : ((a, b), n) in L }
status: draws
note: A name takes whatever is at its place, a number or a tuple: `(p, n) in L` names the center `p`.

source: (a, b, c) := p
with: p := (1, 2)
reads as: (a, b, c) := p
status: error
error: names 3 components of a 2-tuple
```
