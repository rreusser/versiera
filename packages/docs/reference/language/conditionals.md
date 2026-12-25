# Conditionals

`if`: a value chosen by a condition, in pieces or on a domain.

## Conditional {#if}

- **Form:** `if(c, a, b)`
- **In short:** a where c holds, else b

`if(c, a, b)` is `a` where the condition `c` holds and `b` where it does not; only the branch taken counts at each point.

The condition is a comparison, a chain, or conditions joined by `&&`, `||` and `!`. It is never a number, and a number is never a condition.

```samples
source: y = if(x < 0, -x, x^2)
reads as: y = if(x < 0, -x, x ** 2)
status: draws
note: Two pieces, joined at the origin.

source: y = if(x >= 0, sqrt(x), -sqrt(-x))
reads as: y = if(x >= 0, sqrt(x), -sqrt(-x))
status: draws
note: Each `sqrt` is real where it is chosen: drawn for every `x`.

source: y = x * (x > 0)
reads as: y = x * (x > 0)
status: error
error: `x > 0` is true or false, and `*` takes numbers; to choose a number write `if(x > 0, x, 0)`
```

```samples hidden
source: text(if(n > 1, '${n} points', 'one point'), (0, 0))
with: n := 1
reads as: text(if(n > 1, "${n} points", "one point"), (0, 0))
status: draws

source: if(@time > 1, circle((0, 0), 1), text('a', (0, 0)))
reads as: if(@time > 1, circle((0, 0), 1), text("a", (0, 0)))
status: draws

source: y = if(n > 0.5, sin(x), cos(x))
with: n := 1
reads as: y = if(n > 0.5, sin(x), cos(x))
status: draws

source: y = sum(if(k % 2 == 1, sin(k * x) / k, 0), k in 1..n)
with: n := 9
reads as: y = sum(if(mod(k, 2) == 1, sin(k * x) / k, 0), k in 1..n)
status: draws

source: y = if(x, 1, 2)
reads as: y = if(x, 1, 2)
status: error
error: the condition of `if` is true or false, and `x` is a number

source: y = if(x > 0)
reads as: y = if(x > 0)
status: error
error: `if` takes a condition and a value
```

Limits:

- Choosing, by a condition decided when the plot runs, between curves over several names, with a condition, or open at different ends: choose the numbers inside one curve. ([Limits today](/language/limits?s=limit-if-value))
- A choice between kinds of drawing as a member of a list or a set: give the choice a cell of its own. ([Limits today](/language/limits?s=limit-drawing-choice-in-list))

See also: [Draw a piecewise function](/guide/piecewise)

## Several pieces {#if-pieces}

- **Form:** `if(c1, a1, c2, a2, b)`
- **In short:** the first condition that holds

Condition–value pairs in order, then the last value: the first condition that holds wins.

```samples
source: f(x) := if(x < -1, -1, x < 1, x, 1)
reads as: f(x) := if(x < -1, -1, x < 1, x, 1)
status: defines
note: A clamp to [−1, 1]: the second condition is reached only where `x >= -1`.

source: y = if(x > 0, 1, x < -1)
reads as: y = if(x > 0, 1, x < -1)
status: error
error: `if` gives a number in one branch and true or false in another
note: Often a miscounted argument.
```

```samples hidden
source: y = f(x)^3
with: f(x) := if(x < -1, -1, x < 1, x, 1)
reads as: y = f(x) ** 3
status: draws
```

See also: [Draw a piecewise function](/guide/piecewise)

## No last value {#if-domain}

- **Form:** `if(c, a)`
- **In short:** no value where c fails

With the last value left out, the result has no value where no condition holds, and a drawing leaves those points out.

A circle, a polygon or a text with no value is not drawn. A color with none is undefined: a line takes the color it would have had, and a field draws nothing there.

Whatever is computed from no value has none, through definitions too. A comparison with it is false, and a branch not taken discards it. A tuple chooses each number. A list, a set, a string and a term of `sum` or `prod` need their last value.

```samples
source: y = if(abs(x) <= 1, sqrt(1 - x^2))
reads as: y = if(abs(x) <= 1, sqrt(1 - x ** 2))
status: draws
note: The upper unit semicircle, and nothing for |x| > 1.

source: { if(k > 2, circle((k, 0), 1)) : k in 1..4 }
reads as: { if(k > 2, circle((k, 0), 1)) : k in 1..4 }
status: draws
note: Two circles of the four.

source: y = 2 * g
with: g := if(x > 0, log(x))
reads as: y = 2 * g
status: draws
note: No value flows through the definition: drawn for `x > 0` only.

source: y = if(g < 1, 1, 2)
with: g := if(x > 0, x)
reads as: y = if(g < 1, 1, 2)
status: draws
note: A comparison with no value is false: this is 2 for `x <= 0`.

source: y = sum(if(k > 2, k), k in 1..5)
reads as: y = sum(if(k > 2, k), k in 1..5)
status: error
error: a term with no value would leave the whole sum without one
```

```samples hidden
source: y = if(0 <= x <= 2, x * (2 - x))
reads as: y = if(0 <= x <= 2, x * (2 - x))
status: draws

source: (a, if(a > 0, sqrt(a)))
with: a := 1
reads as: (a, if(a > 0, sqrt(a)))
status: draws

source: s := if(x > 0, 'up')
reads as: s := if(x > 0, "up")
status: error
error: a string cannot be missing
```

Limits:

- A missing last value when the value is a polygon of a list with bindings, `if(a > 0, polygon([ (t, t^2) : t in 0..3 ]))`: set its `visible` to the condition. ([Limits today](/language/limits?s=limit-if-missing-value))

See also: [Draw a piecewise function](/guide/piecewise)

## `if` or `display.omit` {#if-or-omit}

- **Form:** `display.omit`
- **In short:** a hole in the picture, not the value

Both leave parts of a drawing out: `if` for a piecewise value or a domain, `omit` for a hole in the picture.

|                                  | `display.omit`                                                                     | `if(c, a)` in the value        |
| -------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------ |
| What it changes                  | the drawing only                                                                   | the value, wherever it is used |
| What `x` and `y` mean            | where the drawing is drawn, so one condition cuts a curve, a field and a set alike | the cell's own variables       |
| A cell that reads the definition | sees the whole value                                                               | sees no value outside `c`      |

See also: [Leave part of a drawing out](/guide/piecewise?s=leave-part-of-a-drawing-out) · [Draw a piecewise function](/guide/piecewise)
