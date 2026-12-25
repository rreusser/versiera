# Operators

Arithmetic, absolute value, comparisons, conditions, and text that ends early.

## Arithmetic {#arithmetic}

- **Form:** `a + b, a * b, a ** b`
- **In short:** add, multiply, power

Operators bind as in JavaScript, except that `=` is an equation and a leading minus binds looser than a power; the table runs from loosest to tightest.

Prefix `-`, `+` and `!` bind tighter than every binary operator but `**`. Multiplication and calls are always written: `2x`, `sin x` and `(x + 1)(x - 1)` are errors. An expression is simplified at the generic point, so `x / x` is `1` everywhere.

```samples
source: y = x^2^3
reads as: y = x ** 2 ** 3
status: draws
note: A power is right-associative: this is `x ** (2 ** 3)`.

source: y = -x^2
reads as: y = -(x ** 2)
status: draws
note: Minus applies to the power.

source: y = x % 1
reads as: y = mod(x, 1)
status: draws
note: `%` is the `mod` function.

source: y = 2x
status: error
error: there is no operator between `2` and `x`
note: Write `2 * x`.
```

```samples hidden
source: y = (x^2)^3
reads as: y = (x ** 2) ** 3
status: draws

source: y = 2^-x
reads as: y = 2 ** (-x)
status: draws

source: y = x / 2 - 1
reads as: y = x / 2 - 1
status: draws

source: y = x / x
reads as: y = x / x
status: draws

source: y = sin x
status: error
error: its argument goes in parentheses

source: y = (x + 1)(x - 1)
status: error
error: two values stand side by side
```

## Absolute value {#abs}

- **Form:** `|e|`
- **In short:** abs(e)

`|e|` is `abs(e)`: a bar where an operand is expected opens, and a bar after an operand closes the innermost open one.

```samples
source: y = |x - 1|
reads as: y = abs(x - 1)
status: draws

source: y = |x - |x - 1||
reads as: y = abs(x - abs(x - 1))
status: draws
note: Bars nest; `||` here is two closing bars, not the logical or.

source: y = 2|x|
status: error
error: two values stand side by side
note: Write `2 * |x|`, and `|x| * |y|` for a product of bars.
```

## Comparison {#comparison}

- **Form:** `a < b, a <= b < c`
- **In short:** a condition; chains point one way

A comparison is a condition; comparisons that point the same way chain, so `0 <= x < 1` is `0 <= x && x < 1`.

A chain that turns around is an error; `=` (an equation) and `!=` do not chain. As the whole value of a curve, a condition is 1 where it holds and 0 where it does not.

`==` compares two numbers exactly, as the computer holds them: `0.1 + 0.2 == 0.3` is false, since none of the three is held exactly. To compare up to rounding, write `abs(a - b) < 1e-9`.

`==` and `!=` are tests, for an `if` or a set's condition, and draw nothing: write `x = 1` for the curve, and a region with `<` and `>`.

Simplifying can change the answer: as a curve, `if(sqrt(x)^2 == x, 1, 0)` is 1 for every x at or above 0, where rounding would make it 0 at some of them.

```samples
source: y = (0 <= x < 1)
reads as: y = 0 <= x < 1
status: draws
note: 1 on [0, 1), with `x` computed once.

source: y = (x < 1 > 0)
status: error
error: write the two comparisons apart
```

```samples hidden
source: y = x > 0
reads as: y = x > 0
status: draws

source: x^2 + y^2 < 1
reads as: x ** 2 + y ** 2 < 1
status: draws

source: b := x > 0
with: y = if(b, x, 0)
reads as: b := x > 0
status: defines
```

Limits:

- A region whose condition calls a function with no GPU form of both axes: draw its boundary as an equation. ([Limits today](/language/limits?s=limit-region-function))

## And, or, not {#logic}

- **Form:** `a && b, a || b, !a`
- **In short:** combine conditions

`&&`, `||` and `!` combine conditions; `=` binds tighter than `&&`, so a condition on the right of `=` goes in parentheses.

```samples
source: y = (x > 0 && x < 1)
reads as: y = (x > 0 && x < 1)
status: draws
note: 1 on (0, 1) and 0 elsewhere.

source: y = x > 0 && x < 1
reads as: y = x > 0 && x < 1
status: error
error: `x > 0` is true or false, and `y` is a number, so they do not compare
note: This reads as `(y = x > 0) && (x < 1)`.
```

```samples hidden
source: y = !(x > 0)
reads as: y = !(x > 0)
status: draws
```

## Text that ends early {#incomplete}

- **Form:** `y = sin(x) +`
- **In short:** read completed, with a warning

A cell that ends early is read completed, with a warning: a missing last operand is its operator’s identity, and open brackets and bars close.

A `.` after a number at the very end is dropped, and an unclosed string is closed. An equation with nothing after `=` draws nothing, with a warning.

```samples
source: y = sin(x) +
reads as: y = sin(x) + 0
status: draws
note: `0` after `+` and `-`, `1` after `*`, `/` and `^`.

source: y = 2 * (x + |x
reads as: y = 2 * (x + abs(x))
status: draws

source: y = sin(
status: error
error: the expression ends after `(`
note: Nothing is completed after a comparison, `,` or `%`, in an empty call, or before the end.
```

```samples hidden
source: y = 1.
reads as: y = 1
status: draws

source: y =
status: not-drawn
```
