# Lists and sets

Collections: written out, built by a comprehension, indexed, reduced.

## List {#list}

- **Form:** `[a, b, c]`
- **In short:** an ordered collection

`[a, b, c]` is a list: ordered, its members any values of one type; a list of points draws each point, and a list of numbers draws each on the real axis.

```samples
source: L := [1, 4, 9]
reads as: L := [1, 4, 9]
status: defines

source: P
with: P := [ (k, k^2 / 5) : k in 1..5 ]
reads as: P
status: draws
note: Five points.

source: [1, 2, 3]
reads as: [1, 2, 3]
status: draws
note: Three points on the real axis.
```

## Set {#set}

- **Form:** `{a, b, c}`
- **In short:** no order; repeats kept

`{a, b, c}` is a set: it has no order and keeps its repeats, so `{1, 2, 2}` has three members; `{}` is empty.

Braces always make a set: `{ e }` has one member, a trailing comma means nothing, and a definition inside braces is an error, since a definition is a cell of its own.

```samples
source: { (0, 1), (1, 3), (2, 2) }
reads as: { (0, 1), (1, 3), (2, 2) }
status: draws
note: Three points.

source: {}
reads as: {}
status: not-drawn
note: Nothing to draw, and no error.

source: y = { s := 2; s * x }
status: error
error: braces make a set, which cannot hold a definition
note: Write `s := 2` in one cell and `y = s * x` in another.
```

```samples hidden
source: { (0, 1) }
reads as: { (0, 1) }
status: draws

source: S[0]
with: S := {1, 2, 3}
reads as: S[0]
status: error
error: a set has no order
```

## Comprehension {#comprehension}

- **Form:** `[ e : k in L ]`
- **In short:** build a collection from others

A comprehension builds a list or a set of `e` as its clauses run, each `in` clause a factor of its own and the last varying fastest, in brackets as in braces; a list is built from lists only, a set from either.

A length and a condition may follow a slider: the members are found when the plot runs, and anything that reads them follows. The clauses are in [Points and sets](/language/sets?s=clauses).

```samples
source: y = max([ k^2 : k in 1..n ]) / 10
with: n := 3
reads as: y = max([ k ** 2 : k in 1..n ]) / 10
status: draws
note: A length that follows a slider `n`.

source: y = length([ k : k in 1..20, k < a ]) / 4
with: a := 10
reads as: y = length([ k : k in 1..20, k < a ]) / 4
status: draws
note: A condition that follows a slider `a`: 9 members here.

source: [ (u, v) : u in [1, 2, 3], v in [4, 5, 6] ]
reads as: [ (u, v) : u in [1, 2, 3], v in [4, 5, 6] ]
status: draws
note: Nine points: clauses nest in a list too. To pair two lists by position, lift them: `([1, 2, 3], [4, 5, 6])` is three.
```

```samples hidden
source: [ v : v in {1, 2} ]
reads as: [ v : v in { 1, 2 } ]
status: error
error: a list is built from lists only
```

## Index {#index}

- **Form:** `L[k]`
- **In short:** member k, from 0

`L[k]` is member `k` of a list, from 0, and may follow a slider; a set has no index, and an index past the end is `NaN`, an error when written in place.

```samples
source: y = L[k] * x
with: L := [1, 4, 9]
with: k := 1
reads as: y = L[k] * x
status: draws
note: The line `4x`; with a slider `k` it follows the slider.

source: text(names[k], (0, 0))
with: names := ['one', 'two']
with: k := 1
reads as: text(names[k], (0, 0))
status: draws
note: The label `two`: a member may be a string, a color, a list, a curve or a drawing.
```

Limits:

- A computed index into a list of curves over several names, with a condition, or open at different ends: write the index as a number, `L[2]`. ([Limits today](/language/limits?s=limit-pick-member))

## Functions of a collection {#reduce}

- **Form:** `length(C), sum(C)`
- **In short:** count, add, join, convert

`length`, `sum`, `prod`, `min` and `max` take a list or a set, `first`, `last`, `join`, `argmin` and `argmax` take lists, and `set(L)` forgets the order.

`sum` adds points componentwise. An empty sum is 0 and an empty product 1. A tuple is accepted where a list of numbers is needed: `sum((3, 4))` is 7.

```samples
source: sum(P) / length(P)
with: P := [ (k, k^2 / 5) : k in 1..5 ]
reads as: sum(P) / length(P)
status: draws
note: The centroid of five points.

source: y = sum(v^2, v in L) / 100 * x
with: L := [1, 4, 9]
reads as: y = sum(v ** 2, v in L) / 100 * x
status: draws
note: `sum(body, k in C)` sums over any collection: here 98.

source: join([(0, 0)], [ (j, j^2 / 5) : j in 1..n ])
with: n := 4
reads as: join([(0, 0)], [ (j, j ** 2 / 5) : j in 1..n ])
status: draws
note: The points of both lists, in order; `n` may be a slider.
```

See also: [Functions and constants](/functions)
