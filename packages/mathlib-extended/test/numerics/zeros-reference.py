"""
Reference zeros for `zeros.test.ts` (ticket 1217), written to
`zeros-reference.json` beside this file:

    python3 zeros-reference.py

Python's standard library only. The functions are summed from their power
series (DLMF 9.4, 10.2, 10.8) in `decimal` at 340 digits, so nothing here
is shared with the kernels under test. Zeros of J_n, Y_n and their
derivatives are counted from x = n by sign changes at steps of 1/2, less
than half the least spacing; Airy zeros from 0 by steps of 0.05.
"""

import json
import math
import os
from decimal import Decimal as D, getcontext

getcontext().prec = 340
EPS = D(10) ** -335


def agm(a, b):
    while abs(a - b) > EPS * a:
        a, b = (a + b) / 2, (a * b).sqrt()
    return a


def pi():
    # Gauss–Legendre.
    a, b, t, p = D(1), 1 / D(2).sqrt(), D(1) / 4, D(1)
    while abs(a - b) > EPS:
        m = (a + b) / 2
        b = (a * b).sqrt()
        t -= p * (a - m) ** 2
        a, p = m, 2 * p
    return (a + b) ** 2 / (4 * t)


def euler():
    # Brent–McMillan: gamma = sum (n^k/k!)^2 (H_k - ln n) / sum (n^k/k!)^2, error e^(-4n).
    n = D(200)
    term, h, u, v, k = D(1), D(0), D(0), D(0), 0
    while k < 1200:
        u += term * h
        v += term
        k += 1
        term *= (n / k) ** 2
        h += D(1) / k
    return u / v - n.ln()


PI = pi()
GAMMA = euler()


def root(x, n):
    return (x.ln() / n).exp()


# Gamma(1/3) from the AGM, and the Airy functions' values at 0.
G13 = (
    root(D(2) ** 7, 9)
    * root(PI**2, 3)
    / (root(D(3), 12) * root(agm(D(2), (2 + D(3).sqrt()).sqrt()), 3))
)
G23 = 2 * PI / (D(3).sqrt() * G13)
C1 = 1 / (root(D(9), 3) * G23)
C2 = 1 / (root(D(3), 3) * G13)


def airy(x):
    """Ai, Ai', Bi, Bi' from the two power series of y'' = x y."""
    x3 = x * x * x
    f, df, g, dg = D(1), D(0), x, D(1)
    a, b, k = D(1), x, 0
    while True:
        a = a * x3 / ((3 * k + 2) * (3 * k + 3))
        b = b * x3 / ((3 * k + 3) * (3 * k + 4))
        k += 1
        f += a
        g += b
        df += a * 3 * k / x
        dg += b * (3 * k + 1) / x
        if abs(a) + abs(b) < EPS:
            break
    r3 = D(3).sqrt()
    return (C1 * f - C2 * g, C1 * df - C2 * dg, r3 * (C1 * f + C2 * g), r3 * (C1 * df + C2 * dg))


def bessel_j(n, x):
    if n < 0:
        return (-1) ** -n * bessel_j(-n, x)
    q = -x * x / 4
    term = D(1)
    for i in range(1, n + 1):
        term *= x / 2 / i
    total, k = D(0), 0
    while True:
        total += term
        k += 1
        term = term * q / (k * (k + n))
        if k > x and abs(term) < EPS:
            return total


def bessel_y(n, x):
    if n < 0:
        return (-1) ** -n * bessel_y(-n, x)
    q = -x * x / 4
    log = (x / 2).ln()
    # Y_0 and Y_1, then the recurrence upward, stable for Y.
    s0, s1, t0, t1, h, k = D(0), D(0), D(1), x / 2, D(0), 0
    while True:
        h1 = h + D(1) / (k + 1)
        s0 += t0 * h
        s1 += t1 * (h + h1 - 2 * GAMMA)
        k += 1
        t0 = t0 * q / (k * k)
        t1 = t1 * q / (k * (k + 1))
        h = h1
        if k > x and (abs(t0) + abs(t1)) * 10 < EPS:
            break
    y0 = 2 / PI * ((log + GAMMA) * bessel_j(0, x) - s0)
    y1 = -2 / (PI * x) + 2 / PI * log * bessel_j(1, x) - s1 / PI
    if n == 0:
        return y0
    for m in range(1, n):
        y0, y1 = y1, 2 * m / x * y1 - y0
    return y1


def derivative(f):
    return lambda n, x: (f(n - 1, x) - f(n + 1, x)) / 2


def refine(f, a, b, fa, fb):
    """Illinois' regula falsi, to 30 digits."""
    side = 0
    for _ in range(200):
        c = (a * fb - b * fa) / (fb - fa)
        fc = f(c)
        if abs(fc) < D(10) ** -60:
            return c
        if (fc > 0) == (fb > 0):
            b, fb = c, fc
            if side == -1:
                fa /= 2
            side = -1
        else:
            a, fa = c, fc
            if side == 1:
                fb /= 2
            side = 1
    raise ValueError("no convergence")


def zeros(f, start, step, wanted):
    out, found = {}, 0
    a = D(start)
    fa = f(a)
    while found < max(wanted):
        b = a + step
        fb = f(b)
        if (fa > 0) != (fb > 0):
            found += 1
            if found in wanted:
                out[found] = float(refine(f, a, b, fa, fb))
        a, fa = b, fb
    return [[k, out[k]] for k in wanted]


ORDERS = [0, 1, 2, 3, 5, 10, 25, 60]
INDICES = [1, 2, 3, 4, 10, 30, 100]


def main():
    assert abs(float(G13) - math.gamma(1 / 3)) < 1e-14
    assert abs(float(GAMMA) - 0.5772156649015329) < 1e-16
    table = {}
    for i, name in enumerate(["airyaizero", "airyaiprimezero", "airybizero", "airybiprimezero"]):
        rows = zeros(lambda x: airy(-x)[i], "0.01", D("0.05"), list(range(1, 101)))
        table[name] = [-z for _, z in rows]
    families = {
        "besseljzero": bessel_j,
        "besselyzero": bessel_y,
        "besseljprimezero": derivative(bessel_j),
        "besselyprimezero": derivative(bessel_y),
    }
    for name, f in families.items():
        rows = []
        for n in ORDERS:
            # J_0' = -J_1 is 0 at 0, its first zero (DLMF 10.21(i)).
            skip = 1 if name == "besseljprimezero" and n == 0 else 0
            wanted = [k for k in INDICES if k > skip]
            found = zeros(lambda x: f(n, x), n if n > 0 else D("0.1"), D("0.5"), [k - skip for k in wanted])
            rows += [[n, k + skip, z] for k, z in found]
        table[name] = rows
    # J_n and Y_n at large x, for bessel.test.ts. The terms reach e^x, about
    # 10^434 at x = 1000, and cancel, so these need more digits than that.
    getcontext().prec = 500
    far = []
    for n in [0, 1, 2, 40, 300, 700]:
        for x in ["700", "999.5", "1000.5"]:
            far.append([n, float(x), float(bessel_j(n, D(x))), float(bessel_y(n, D(x)))])
    table["far"] = far
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "zeros-reference.json")
    with open(path, "w") as out:
        json.dump(table, out)
        out.write("\n")


main()
