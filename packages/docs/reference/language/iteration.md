# Iteration

`iterate`, `orbit` and `fold`: a step applied over and over.

## Repeat a step {#iterate}

- **Form:** `iterate(f, x, n)`
- **In short:** f applied n times to x

`iterate(f, x, n)` is `f` applied `n` times to `x`, and `x` when `n` is 0; with a condition as a fourth argument, it stops at the first state where the condition holds.

The step `f` is a function of one argument, written by its name, or an expression in `x` and `y`, which is a function of the point. It returns a new state of the same type as `x`: a number, a complex number, a point or a list.

`n` is a whole number, 0 or more. A constant that is not is an error, and a slider that is not gives no value, so give the slider `"step": 1`, or write `floor(n)`. When `n` is a constant of at most 64, the state may be any value, and a list may change length from step to step.

The condition is a function of the state that gives true or false. A plot runs the steps as a loop, on the GPU in a field.

```samples
source: y = iterate(cos, x, 20)
reads as: y = iterate(cos, x, 20)
status: draws
note: Near 0.739, the fixed point of cos, from almost every x.

source: iterate(F, (0, 0), 40, escaped)[1]
with: F((w, n)) := (w^2 + z, n + 1)
with: escaped((w, n)) := abs(w) > 2
reads as: iterate(F, (0, 0), 40, escaped)[1]
status: draws
note: An escape-time count: the counter is part of the state.

source: iterate((y, -x), (1, 0), 3)
reads as: iterate((y, -x), (1, 0), 3)
status: draws
note: A step written in x and y: three quarter turns.

source: iterate(f, [(0, 0), (1, 2), (3, 0)], 1)
with: f(L) := [ (L[k] + L[k + 1]) / 2 : k in 0..length(L) - 2 ]
reads as: iterate(f, [(0, 0), (1, 2), (3, 0)], 1)
status: draws
note: The state is a list, one member shorter after each step.

source: y = iterate(g, x, 3)
with: g(u) := (u, u)
reads as: y = iterate(g, x, 3)
status: error
error: a step returns the same kind of value it is given
```

```samples hidden
source: y = iterate(3, x, 2)
reads as: y = iterate(3, x, 2)
status: error
error: the step of `iterate` is a function, written by its name

source: y = iterate(cos, x, 2.5)
reads as: y = iterate(cos, x, 2.5)
status: error
error: the number of steps of `iterate` is a whole number, 0 or more, not 2.5
```

Limits:

- A list that changes length or whose length follows a slider, or a string, a drawing, a color, true or false, as the state of a number of steps that is above 64 or follows a slider: write a constant number of steps, or carry numbers in a point. ([Limits today](/language/limits?s=limit-iterate-state))
- More than 65536 steps that read `x`, `y` or a curve’s parameter, or more than 1048576 in any: take fewer, larger steps. ([Limits today](/language/limits?s=limit-long-iterate))
- A function that calls itself: write the step and repeat it with `iterate`. ([Limits today](/language/limits?s=limit-recursion))

See also: [Functions and constants](/functions)

## List the states {#orbit}

- **Form:** `orbit(f, x, n)`
- **In short:** x, f(x), … f applied n times

`orbit(f, x, n)` is the list of the `n + 1` states `x`, `f(x)`, `f(f(x))`, … up to `f` applied `n` times: member `k` is `iterate(f, x, k)`.

It takes the same arguments as `iterate`, the condition included; after the first state where the condition holds, the states repeat it. A list of points draws them.

```samples
source: orbit(f, (1, 0), 12)
with: f(p) := (0.9 * p[0] - 0.3 * p[1], 0.3 * p[0] + 0.9 * p[1])
reads as: orbit(f, (1, 0), 12)
status: draws
note: Thirteen points on a spiral.
```

## Run a step along a list {#fold}

- **Form:** `fold(f, x, L)`
- **In short:** a state carried along a list

`fold(f, x, L)` applies `f(state, member)` along the list `L` from the state `x`: `f(…f(f(x, L[0]), L[1])…)`.

The step takes two arguments, the state and a member. `L` is a list, often a range `1..n`; a set has no order, so folding along one is an error. A condition as the fourth argument stops it early, as for `iterate`.

```samples
source: y = fold(g, 0, [1, 0, -3, 1])
with: g(acc, c) := acc * x + c
reads as: y = fold(g, 0, [1, 0, -3, 1])
status: draws
note: Horner's rule: x³ − 3x + 1.

source: y = fold(g, 0, {1, 2})
with: g(acc, c) := acc + c
reads as: y = fold(g, 0, { 1, 2 })
status: error
error: is a set, which has no order
```
