# Derivatives

`diff` and `grad`: the derivative of a function, as a function.

## Derivative of a function {#diff}

- **Form:** `g := diff(f)`
- **In short:** the derivative of f, a function

`diff(f)` is the derivative of `f`, a function of one variable, and `grad(f)` returns the partial derivatives of a function of several, as a tuple.

Both take a function, written by its name, and return one. Give what they return a name to call it, or pass it on as it is, as in `flow(grad(V), p, t)` and `diff(diff(f))`.

The derivative is exact. A function that returns a point has a derivative that does too. At a jump or a corner it is the slope of one side.

```samples
source: y = g(x)
with: f(t) := sin(t^2)
with: g := diff(f)
reads as: y = g(x)
status: draws
note: The slope of `f`, 2x cos(x²).

source: { flow(grad(V), (m, n), t) : m in -3..3, n in -3..3, 0 <= t <= 2 }
with: V(p, q) := sin(p) * cos(q)
reads as: { flow(grad(V), (m, n), t) : m in -3..3, n in -3..3, 0 <= t <= 2 }
status: draws
note: Paths of steepest ascent.

source: y = diff(f)
with: f(t) := sin(t^2)
reads as: y = diff(f)
status: error
error: `diff(f)` is a function; name it

source: g(z)
with: g := diff(abs)
reads as: g(z)
status: error
error: abs has no derivative at a complex number
```

Limits:

- A function with no derivative rule, such as `factorial`, or `besselj(n, x)` in its order: write the slope as a difference, `(f(x + 0.001) - f(x - 0.001)) / 0.002`. ([Limits today](/language/limits?s=limit-derivative-rule))
- A derivative through `flow`, `iterate` or `fold`, or through a product over a range: write it as a difference too. ([Limits today](/language/limits?s=limit-derivative-loop))
- A function that returns a list, a string or a drawing, or that takes a point: give it one number per argument. ([Limits today](/language/limits?s=limit-derivative-value))
- An expression in the axes, `grad(x * y)`: name a function, `V(u, v) := u * v`, and write `grad(V)`. ([Limits today](/language/limits?s=limit-derivative-field))

See also: [Functions and constants](/functions)
