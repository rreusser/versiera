# Trajectories

`flow`: the state of a system at a time, and the curve it traces.

## State at a time {#flow}

- **Form:** `flow(F, p, t)`
- **In short:** where p is after time t

`flow(F, p, t)` is the state at time `t` of a system that moves at rate `F(state)` and is `p` at time 0: a tuple as long as `p`, or a number.

The field `F` is a function of n numbers that returns n, written by its name, or an expression in the axes, `(y, -sin(x))`. It may read sliders. The start is numbers, sliders, another flow or a list of starts.

With a complex plane the field may be one complex expression in `z`, `ż = f(z)`, as in `flow(i * z, 1, t)`. The start is a complex number or a point, and the state is the point (re z, im z).

The running time has no name in a field. A field in the axes, inside a set over the time `t`, reads that `t`. Elsewhere, carry the time in the state, a component that grows at rate 1: `F(u, v, s) := (v, -u + cos(s), 1)` from `(0, 0, 0)`.

```samples
source: flow((y, -sin(x)), (1, 0), T)
with: T := 2
reads as: flow((y, -sin(x)), (1, 0), T)
status: draws
note: One point: the pendulum at the slider time `T`.

source: flow(F, (1, 0), T)
with: F(u, v) := (v, -sin(u))
with: T := 2
reads as: flow(F, (1, 0), T)
status: draws
note: The same point, with the field a named function of the state.

source: { (p[0], p[1]) : 0 <= t <= 60, p := flow(F, (0, 0, 0), t) }
with: F(u, v, s) := (v, -u - 0.1*v + cos(s), 1)
reads as: { (p[0], p[1]) : 0 <= t <= 60, p := flow(F, (0, 0, 0), t) }
status: draws
note: A forced oscillator: its time is the third component of the state.

source: flow((y, -x + cos(t)), (0, 0), 5)
reads as: flow((y, -x + cos(t)), (0, 0), 5)
status: error
error: `t` is not defined

source: flow(F, (1, 0, 0), T)
with: F(u, v) := (v, -sin(u))
with: T := 2
reads as: flow(F, (1, 0, 0), T)
status: error
error: the start of `flow` has 3 components, and F takes 2 arguments
```

```samples hidden
source: text('ω = ${flow(F, (1, 0), T)[1]}', flow(F, (1, 0), T) + (0, 0.2))
with: F(u, v) := (v, -sin(u))
with: T := 2
reads as: text("ω = ${flow(F, (1, 0), T)[1]}", flow(F, (1, 0), T) + (0, 0.2))
status: draws

source: flow(sin, (1, 0), T)
with: T := 2
reads as: flow(sin, (1, 0), T)
status: error
error: F must return a tuple as long as its arguments (or a field of the plane)

source: flow((y, -sin(x)), (x, 0), 1)
reads as: flow((y, -sin(x)), (x, 0), 1)
status: error
error: a `flow` that starts at, or runs for, a value that reads the axes is not supported yet (it reads x)
```

Limits:

- A start or a time that reads the axes, a flow per pixel: start from a point or a set of points. ([Limits today](/language/limits?s=limit-flow-reads-axes))

See also: [Functions and constants](/functions)

## Trajectory {#trajectory}

- **Form:** `{ flow(F, p, t) : a <= t <= b }`
- **In short:** the curve a start traces

Over an interval of times the states are a curve, the trajectory; `p` is the state at time 0, so an interval below 0 runs backward.

A stepped parameter of the start or the field gives one trajectory per member, and a stepped time gives points along one. A comprehension may draw any expression of the state. Starts along an interval at one time draw the curve they are carried to.

A trajectory stops early at rest, where the field is undefined, or where it blows up.

```samples
source: { flow((y, -sin(x)), (1, 0), t) : 0 <= t <= 20 }
reads as: { flow((y, -sin(x)), (1, 0), t) : 0 <= t <= 20 }
status: draws
note: The pendulum from rest at θ = 1: a closed loop.

source: { flow((y, -sin(x) - k*y), (2, 0), t) : k in 0..1..0.25, 0 <= t <= 30 }
reads as: { flow((y, -sin(x) - k * y), (2, 0), t) : k in 0..1..0.25, 0 <= t <= 30 }
status: draws
note: Five trajectories, one per damping `k`.

source: { flow(1 / conj(z), exp(k * i), t) : k in 0..6..0.5, 0 <= t <= 3 }
reads as: { flow(1 / conj(z), exp(k * i), t) : k in 0..6..0.5, 0 <= t <= 3 }
status: draws
note: A complex field: the streamlines of a point source, one from each `exp(k i)`.

source: { (t, th) : 0 <= t <= 10, (th, om) := flow(F, (1, 0), t) }
with: F(u, v) := (v, -sin(u))
reads as: { (t, th) : 0 <= t <= 10, (th, om) := flow(F, (1, 0), t) }
status: draws
note: The angle against time: an expression of the state.

source: { flow((y, -x), (1, 0), 2*t) : 0 <= t <= 1 }
reads as: { flow((y, -x), (1, 0), 2 * t) : 0 <= t <= 1 }
status: draws
note: A time written in the parameter: the same arc as times from 0 to 2.
```

```samples hidden
source: { flow((y, -sin(x) - c*y), (a, b), t) : -2 <= t <= 60 }
with: c := 0.25
with: a := -6.5
with: b := 2.8
reads as: { flow((y, -sin(x) - c * y), (a, b), t) : -2 <= t <= 60 }
status: draws

source: { flow((y, -x - 0.1*y + cos(t)), (0, 0), t) : 0 <= t <= 60 }
reads as: { flow((y, -x - 0.1 * y + cos(t)), (0, 0), t) : 0 <= t <= 60 }
status: draws

source: { flow((y, -sin(x)), (1, 0), t) : t in 0..6..0.5 }
reads as: { flow((y, -sin(x)), (1, 0), t) : t in 0..6..0.5 }
status: draws

source: { (s[0], s[1]) : 0 <= t <= 50, s := flow(G, (0, 0.1, 0.5, 0), t) }
with: G(q1, q2, p1, p2) := (p1, p2, -q1 - 2*q1*q2, -q2 - q1^2 + q2^2)
reads as: { (s[0], s[1]) : 0 <= t <= 50, s := flow(G, (0, 0.1, 0.5, 0), t) }
status: draws

source: { flow((y, -x), (s, 0), t) : 0 <= t <= 1, 0 <= s <= 1 }
reads as: { flow((y, -x), (s, 0), t) : 0 <= t <= 1, 0 <= s <= 1 }
status: draws

source: { flow((y, -sin(x)), (s, 0), 5) : 0 <= s <= 3 }
reads as: { flow((y, -sin(x)), (s, 0), 5) : 0 <= s <= 3 }
status: draws
```
