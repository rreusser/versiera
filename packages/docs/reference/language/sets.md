# Points and sets

Points, curves over an interval, and the clauses of a comprehension.

## Point {#point}

- **Form:** `(a, b)`
- **In short:** a 2-tuple of numbers

A 2-tuple of numbers is a point, and a point whose coordinates follow sliders moves with them.

```samples
source: (a, sin(a))
with: a := 1
reads as: (a, sin(a))
status: draws
note: A point that follows the slider `a`.

source: (x, sin(x))
reads as: (x, sin(x))
status: error
error: a point, a set or a drawing whose position reads the axes is not supported yet (this point reads x)
note: For a curve, write a set over an interval or `y = sin(x)`.
```

Limits:

- A point that reads both axes, `(y, -x)`, as a vector field: draw a grid of segments, `{ segment((x, y), (x, y) + 0.1*(y, -x)) : x in -5..5, y in -5..5 }`. ([Limits today](/language/limits?s=limit-vector-field))

See also: [Plot points and make them draggable](/guide/points)

## A number as a point {#complex-point}

- **Form:** `a + b*i`
- **In short:** the point (a, b)

A number is a point of the complex plane: `a + b*i` is `(a, b)`, a real `5` is `(5, 0)`, and a function of a complex argument takes `(a, b)` as `a + b i`.

A set with one complex member is a set of complex numbers, and so is a set of numbers and points: `[1, (1, 2)]` is `[1, 1 + 2i]`. `w[0]` and `w[1]` of a complex `w` are its real and imaginary parts. No operator mixes a tuple and a complex number.

```samples
source: a + b*i
with: a := 1
with: b := 2
reads as: a + b * i
status: draws
note: The point (1, 2), dragged like `(a, b)` when `a` and `b` are sliders.

source: { 1, i }
reads as: { 1, i }
status: draws
note: Two points, at 1 and at i.

source: 5
reads as: 5
status: draws
note: The point (5, 0). A definition, `a := 5`, draws nothing, and neither does a number in a view with `"complex": null`.

source: { 1, (1, 2) }
reads as: { 1, (1, 2) }
status: draws
note: Two points, at (1, 0) and (1, 2).
```

```samples hidden
source: y = inpolygon(x + 0.5i, (0, 0), (1, 0), (0, 1))
reads as: y = inpolygon(x + 0.5i, (0, 0), (1, 0), (0, 1))
status: draws

source: { a + b*i }
with: a := 1
with: b := 2
reads as: { a + b * i }
status: draws
```

See also: [Plot points and make them draggable](/guide/points)

## Curve over an interval {#interval}

- **Form:** `{ e : a <= t <= b }`
- **In short:** a parametric curve

`{ e : a <= t <= b }` is `e` as `t` runs continuously over the interval: a curve; `<` leaves the end out, so `e` is never computed there. Over two intervals it is every point `e` reaches: a filled region, the image of the rectangle of its parameters.

`b >= t >= a` is the same interval, and so is `a <= t, t <= b` where nothing else defines `t`.

```samples
source: { (cos(t), sin(t)) : 0 <= t <= 2*pi }
reads as: { (cos(t), sin(t)) : 0 <= t <= 2 * pi }
status: draws
note: The unit circle.

source: { (t, t^2) : 0 <= t, t <= 1 }
reads as: { (t, t ** 2) : 0 <= t, t <= 1 }
status: draws
note: The two ends apart: `0 <= t <= 1`.

source: { (t, 1/t) : 0 < t <= 5 }
reads as: { (t, 1 / t) : 0 < t <= 5 }
status: draws
note: Never computed at 0.

source: { (u*cos(v), u*sin(v)) : 0 <= u <= 1, 0 <= v <= 2*pi }
reads as: { (u * cos(v), u * sin(v)) : 0 <= u <= 1, 0 <= v <= 2 * pi }
status: draws
note: Two intervals: the unit disc, filled, with its circle as its boundary.

source: { (x, y) : 0 <= x <= 2*pi, 0 <= y <= sin(x) }
reads as: { (x, y) : 0 <= x <= 2 * pi, 0 <= y <= sin(x) }
status: draws
note: An end may read an earlier parameter. The first lobe of sin only: an interval whose upper end is below its lower end has no members.
```

```samples hidden
source: { exp(u + v*i) : u in -1..1..0.2, -pi <= v <= pi }
reads as: { exp(u + v * i) : u in -1..1..0.2, -pi <= v <= pi }
status: draws

source: { (t, s) : 0 <= t <= 1, 0 <= s <= t }
reads as: { (t, s) : 0 <= t <= 1, 0 <= s <= t }
status: draws

source: { exp(u + v*i) : -1 <= u <= 1, -pi <= v <= pi }
reads as: { exp(u + v * i) : -1 <= u <= 1, -pi <= v <= pi }
status: draws

source: { (t, k) : k in 1..3, 0 <= t <= k }
reads as: { (t, k) : k in 1..3, 0 <= t <= k }
status: draws
```

Limits:

- A list or a set whose element or condition reads the axes, `{ (x^2, y) : y < x }`: give each axis a range, as in `{ (x^2, y) : 0 <= x <= 1, 0 <= y <= x }`. ([Limits today](/language/limits?s=limit-set-over-axes))
- Two intervals and a third parameter: write one cell per value of the third. ([Limits today](/language/limits?s=limit-three-parameter-patch))

## Clauses {#clauses}

- **Form:** `{ e : k in L, c }`
- **In short:** membership, interval, definition, condition

Clauses are separated by `,` or `&&` and ordered by what they read, and every name a clause binds is seen by the element and the other clauses.

| Clause     | Example                              | Meaning                                                                                                                                                                                |
| ---------- | ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| membership | `k in 1..10`, `p ∈ S`, `(u, v) in P` | `k` takes each member of a finite collection; a [pattern](/language/tuples?s=destructure) names the components of each; the collection may read another clause's name, `v in [j, 2*j]` |
| interval   | `0 <= t <= 2*pi`, `1 >= t >= 0`      | `t` runs over the real interval; its two ends may be two clauses, `0 <= t, t <= 1`, where nothing else defines `t`                                                                     |
| definition | `a := k / 5`, `(u, v) := p`          | a local name                                                                                                                                                                           |
| condition  | `k % 3 != 0`                         | keeps the members where it is true; on a curve, cuts where it changes                                                                                                                  |

A name a clause binds may be an axis; inside the comprehension it is the comprehension's own.

```
brace    := '{' '}'                                              empty set
          | '{' expr ':' clause { ',' clause } '}'               set-builder
          | '{' expr { ',' expr } [ ',' ] '}'                    finite set
bracket  := '[' ']'                                              empty list
          | '[' expr ':' clause { ',' clause } ']'               comprehension
          | '[' expr { ',' expr } [ ',' ] ']'                    list
clause   := ( name | pattern ) ( 'in' | '∈' ) expr               membership
          | expr ( '<' | '<=' ) name ( '<' | '<=' ) expr          interval
          | expr ( '>' | '>=' ) name ( '>' | '>=' ) expr          interval, from its upper end
          | ( name | pattern ) ':=' expr                         definition
          | expr                                                 condition
entry    := name | pattern
pattern  := '(' entry { ',' entry } [ ',' ] ')'
```

```samples
source: { (m, n) : m ∈ 1..10..1, n ∈ 1..10..1 }
reads as: { (m, n) : m in 1..10..1, n in 1..10..1 }
status: draws
note: A 10 × 10 grid of points. `∈` reads as `in`.

source: { circle((u, v), r) : (u, v, r) in [(0, 0, 1), (3, 1, 2)] }
reads as: { circle((u, v), r) : (u, v, r) in [(0, 0, 1), (3, 1, 2)] }
status: draws
note: Two circles: a pattern names the three components of each member.

source: { text(s, (k, 0)) : s in ['a', 'b'], k in 1..3 }
reads as: { text(s, (k, 0)) : s in ["a", "b"], k in 1..3 }
status: draws
note: Six labels: the list may hold strings, complex numbers or drawings too.

source: { (k, k^2 / 20) : k in 1..20, k % 3 != 0 }
reads as: { (k, k ** 2 / 20) : k in 1..20, mod(k, 3) != 0 }
status: draws
note: A condition keeps 14 of the 20 points.

source: { (x, x**2) : -1 <= x <= 1 }
reads as: { (x, x ** 2) : -1 <= x <= 1 }
status: draws
note: The parameter `x` is the set’s own: the cell reads no axis.
```

```samples hidden
source: { (1, 2) : t in 5 }
reads as: { (1, 2) : t in 5 }
status: error
error: is a number

source: { (j, k) : j in 1..5, k in j..5 }
reads as: { (j, k) : j in 1..5, k in j..5 }
status: draws

source: { (t, k) : 0 <= t <= 1, k in 0..3, k <= 3*t }
reads as: { (t, k) : 0 <= t <= 1, k in 0..3, k <= 3 * t }
status: draws

source: { (j, v) : j in 1..3, v in [j, 2*j] }
reads as: { (j, v) : j in 1..3, v in [j, 2 * j] }
status: draws

source: { circle(p, 0.2) : p in [(0, 0), (1, 1), (2, 0)] }
reads as: { circle(p, 0.2) : p in [(0, 0), (1, 1), (2, 0)] }
status: draws

source: { (u, v) : (u, v) in 1..3 }
reads as: { (u, v) : (u, v) in 1..3 }
status: error
error: names 2 components, and the members of `1..3` are numbers

source: [ (u, v) : 0 <= t <= pi, (u, v) := (cos(t), sin(t)) ]
reads as: [ (u, v) : 0 <= t <= pi, (u, v) := (cos(t), sin(t)) ]
status: draws

source: { (t, sin(t)) : 0 <= t <= 10, sin(t) > 0 }
reads as: { (t, sin(t)) : 0 <= t <= 10, sin(t) > 0 }
status: draws

source: { k : k in 1..k }
reads as: { k : k in 1..k }
status: error
error: reads `k` itself

source: { (k, 0) : k in 1..3, a := b, b := a }
reads as: { (k, 0) : k in 1..3, a := b, b := a }
status: error
error: a clause can't read the name it defines

source: { (t, 0) : 0 <= t <= 40, sin(t) == 0 }
reads as: { (t, 0) : 0 <= t <= 40, sin(t) == 0 }
status: error
error: is not supported yet
```

Limits:

- A condition that keeps where an equality holds: draw both sides as curves and read where they cross. ([Limits today](/language/limits?s=limit-equality-condition))
- A stepped range whose length varies along an interval (`0 <= t <= 1, k in 0..floor(3*t)`): step it over fixed ends and keep members with a condition, `k in 0..3, k <= 3*t`. ([Limits today](/language/limits?s=limit-range-reads-interval))

## A curve is a value {#curve-value}

- **Form:** `C := { e : a <= t <= b }`
- **In short:** named, returned, collected

A comprehension over an interval is a curve (as a list, a path): it can be named, returned and listed, and a set of them over a stepped range is a family; it has no count.

`first(P)` and `last(P)` are the ends of a path. An index, `length`, `sum`, `join`, `polygon` and `k in C` need a finite collection.

```samples
source: C := { (cos(t), sin(t)) : 0 <= t <= 2*pi }
reads as: C := { (cos(t), sin(t)) : 0 <= t <= 2 * pi }
status: defines
note: Naming a curve draws nothing; a cell `C` draws it.

source: { arc(k / 3) : k in 1..3 }
with: arc(r) := { (r*cos(t), r*sin(t)) : 0 <= t <= pi }
reads as: { arc(k / 3) : k in 1..3 }
status: draws
note: A function that returns a curve, over a stepped range: three arcs.

source: [C, { (t, 0) : -1 <= t <= 1 }]
with: C := { (cos(t), sin(t)) : 0 <= t <= pi }
reads as: [C, { (t, 0) : -1 <= t <= 1 }]
status: draws
note: Curves written out one by one: an arc and its diameter.
```

```samples hidden
source: last(P)
with: P := [ (t, t^2) : 0 <= t <= 2 ]
reads as: last(P)
status: draws

source: n := length(C)
with: C := { (cos(t), sin(t)) : 0 <= t <= 2*pi }
reads as: n := length(C)
status: error
error: `length` needs a finite collection
```

Limits:

- A set over an interval of curves, `{ { (s, t) : 0 <= s <= 1 } : 0 <= t <= 1 }`: write one set with both intervals. ([Limits today](/language/limits?s=limit-continuous-value))
- A style that reads a member that is itself a list or a set of curves, in a set of drawings: give each drawing its own cell. ([Limits today](/language/limits?s=limit-style-over-list))
- `@index` in a style of a list or a set of drawings of several kinds: draw each kind in a cell of its own. ([Limits today](/language/limits?s=limit-index-over-kinds))
- A list with several regions, or of curves and regions, or of curves one of which is itself a set of curves: give each member a cell of its own. ([Limits today](/language/limits?s=limit-family-over-list))
