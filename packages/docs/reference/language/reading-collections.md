# Reading a collection

A collection read where one value goes: once per member.

## Once per member {#lift}

- **Form:** `(a, b) with a := {…}`
- **In short:** sets multiply; lists pair

Where a list or a set is read in place of one value, the expression is computed once per member: sets multiply, lists pair by position, and one set makes the result a set.

A collection is one factor however it is reached, through a definition or a function. Lists of different lengths are an error. For every pair of two lists, write a comprehension, or `set(L)`. Inside a comprehension, a list that reads its names, as in `[ (k, [k, 2*k]) : k in 1..3 ]`, is read once per member there.

```samples
source: (a, b)
with: a := {1, 2, 3}
with: b := {4, 5}
reads as: (a, b)
status: draws
note: Six points: sets multiply.

source: (m, c)
with: m := [1, 2, 3]
with: c := [4, 5, 6]
reads as: (m, c)
status: draws
note: Three points: lists pair by position.

source: (a, d)
with: a := {1, 2, 3}
with: d := 2 * a
reads as: (a, d)
status: draws
note: Three points: `d` is `2 * a` for the same member.

source: { (p, q) : p in a, q in a }
with: a := {1, 2, 3}
reads as: { (p, q) : p in a, q in a }
status: draws
note: Nine points: each `in` clause is its own factor.
```

```samples hidden
source: [ (k, [k, 2*k]) : k in 1..3 ]
reads as: [ (k, [k, 2 * k]) : k in 1..3 ]
status: draws

source: [ [(k, j) : j in 1..k] : k in 1..n ] + (0, 1)
with: n := 3
reads as: [ [ (k, j) : j in 1..k ] : k in 1..n ] + (0, 1)
status: draws

source: circle((a, 0), 0.2)
with: a := {1, 2, 3}
reads as: circle((a, 0), 0.2)
status: draws

source: y = a * x
with: a := {1, 2, 3}
reads as: y = a * x
status: draws

source: [1, 2, 3] + [1, 2]
reads as: [1, 2, 3] + [1, 2]
status: error
error: pairs lists of different lengths
```

Limits:

- Collections whose product has more than 65536 members: draw fewer. ([Limits today](/language/limits?s=limit-lift-size))

## Read whole {#read-whole}

- **Form:** `sum(a) * a`
- **In short:** where a collection is required

Where a collection is required (`sum`, `length`, `L[k]`, `join`, `polygon`, after `in`) it is read whole, and a tuple is one value, so it never lifts.

A member that is itself a collection is read once per member again: `[[1, 2], [3, 4]] + 1` is `[[2, 3], [4, 5]]`.

```samples
source: (sum(a) * a, 0)
with: a := {1, 2, 3}
reads as: (sum(a) * a, 0)
status: draws
note: `sum` reads the set; the product lifts: (6, 0), (12, 0), (18, 0).

source: [[(0, 0), (1, 0)], [(0, 1)]] + (2, 3)
reads as: [[(0, 0), (1, 0)], [(0, 1)]] + (2, 3)
status: draws
note: Three points, each moved by (2, 3).
```

## A family of curves {#family}

- **Form:** `y = a*x + c`
- **In short:** one curve per member

A member that reads the axes is drawn as it would be alone: `y = a*x + c` is `{ y = p*x + q : p in a, q in c }`. The members of `a` may be numbers, points, strings or lists, and equations may be written out, `[x = 1, y = x^2]`.

A family is one cell, so it takes one color; a display expression that reads the member varies it, as `"line-width": "c - 3"` gives each line its own width.

```samples
source: y = a*x + c
with: a := {1, 2, 3}
with: c := {4, 5}
reads as: y = a * x + c
status: draws
note: Six lines: sets multiply.

source: x^2 + y^2 = a^2
with: a := {1, 2, 3}
reads as: x ** 2 + y ** 2 = a ** 2
status: draws
note: Three circles.

source: abs((x, y) - P) = 1
with: P := {(0, 0), (3, 1)}
reads as: abs((x, y) - P) = 1
status: draws
note: A unit circle around each point.

source: [x = 1, y = x^2]
reads as: [x = 1, y = x ** 2]
status: draws
note: A line and a parabola, in one cell.

source: a*x + y
with: a := {1, 2, 3}
reads as: a * x + y
status: error
error: is not supported yet
```

```samples hidden
source: y = m*x + b
with: m := [1, 2, 3]
with: b := [4, 5, 6]
reads as: y = m * x + b
status: draws

source: { (r*cos(t), r*sin(t)) : 0 <= t <= 2*pi }
with: r := {1, 2, 3}
reads as: { (r * cos(t), r * sin(t)) : 0 <= t <= 2 * pi }
status: draws
```

Limits:

- A collection of fields or regions: draw one member as its own cell, or their curves, `a * x + y = 0`. ([Limits today](/language/limits?s=limit-family-of-fields))
- A display expression that reads a collection its cell's value does not, or the member of a list of lists: read it in the value too, or draw each list in its own cell. ([Limits today](/language/limits?s=limit-lifted-display))
