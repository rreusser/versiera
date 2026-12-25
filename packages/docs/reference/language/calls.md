# Function calls

Calling a library function or your own.

## Call {#call}

- **Form:** `f(a, b)`
- **In short:** call a function

A call is a name directly followed by its arguments in parentheses; a wrong number of arguments is an error.

A comma goes between arguments, between parameters and between members, and one after the last is ignored. `sin(2x)` has nothing between `2` and `x`, so it is an error that offers `sin(2 * x)`.

```samples
source: y = atan2(1, x)
reads as: y = atan2(1, x)
status: draws

source: y = sin(x, x)
reads as: y = sin(x, x)
status: error
error: `sin(x)` takes 1 argument, not 2

source: y = sin(2x)
status: error
error: write `2 * x` to multiply them, or `2, x` for two values
```

```samples hidden
source: f(s t) := s * t
status: error
error: a comma goes between two names
```

See also: [Functions and constants](/functions)

## A function of no arguments {#no-arguments}

- **Form:** `f()`
- **In short:** called with empty parentheses

A definition is used as it is written: `f() := 3` is called as `f()`, and `a := 3` is used as `a`.

```samples
source: y = f() * x
with: f() := 3
reads as: y = f() * x
status: draws

source: y = f * x
with: f() := 3
reads as: y = f * x
status: error
error: `f` is a function of no arguments; write `f()`
```

## A function as an argument {#function-argument}

- **Form:** `F(f, a)`
- **In short:** pass a function by its name

A function is passed by its name, `twice(sin, x)`, and the parameter it is bound to is called like any function: `twice(g, t) := g(g(t))`.

What can be passed is a function you define, a function of the function list, a derivative `diff(f)` or `grad(f)`, and a parameter that is itself a function. In the body the parameter is called, or passed on: to another function, or to `iterate`, `orbit`, `fold`, `flow`, `diff` and `grad`.

To call the derivative of a parameter, pass it on: with `at(h, t) := h(t)`, the slope of `g` at `t` is `at(diff(g), t)`. An expression in the axes is the function of the point it is: with `at(g, p) := g(p)`, `at(x * y, (2, 3))` is 6.

A parameter is a function or a value by how the body uses it, and each call is checked with what it passes.

```samples
source: y = twice(sin, x)
with: twice(g, t) := g(g(t))
reads as: y = twice(sin, x)
status: draws
note: sin(sin(x)).

source: y = slope(f, x)
with: f(t) := t^3 - t
with: slope(g, t) := (g(t + 0.01) - g(t - 0.01)) / 0.02
reads as: y = slope(f, x)
status: draws
note: One difference quotient, for any function of one number.

source: y = newton(f, x)
with: f(t) := t^3 - 2 * t + 2
with: at(h, t) := h(t)
with: newton(g, t) := t - g(t) / at(diff(g), t)
reads as: y = newton(f, x)
status: draws
note: One step of Newton's method, with the exact derivative of whatever is passed.

source: y = twice(2, x)
with: twice(g, t) := g(g(t))
reads as: y = twice(2, x)
status: error
error: `g` is called as a function, and it is a number here

source: y = scale(sin, x)
with: scale(a, t) := a * t
reads as: y = scale(sin, x)
status: error
error: `a` is read as a value, and it is the function `sin` here
```

Limits:

- A function that is part of the language, such as `circle`, `rgb` or `if`: define a function that calls it, `dot(p) := circle(p, 0.1)`, and pass `dot`. ([Limits today](/language/limits?s=limit-language-function-argument))

See also: [Functions and constants](/functions)
