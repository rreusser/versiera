"""Reference values for the spherical Bessel family (ticket 1105).

Run once with mpmath (1.4.1 was used):

    python3 packages/mathlib-extended/test/numerics/spherical-bessel-reference.py

It writes spherical-bessel-reference.json beside it, which
spherical-bessel.test.ts reads; the tests never run Python. Each row is
[function, n, re z, im z, re f, im f, size]: f computed at 60 digits and
rounded to f64, and the size the error is measured against (see the test).

j_n and i_n come from mpmath's besselj and besseli at order n + 1/2
(sqrt(pi/2z) J_{n+1/2}(z) is single-valued: the two principal branches
cancel); h_n, y_n and k_n from their closed forms (DLMF 10.49.6, 10.49.12),
k_n with SciPy's normalization k_0(z) = (pi/2) e^-z / z.
"""

import json
import os
import mpmath as mp

mp.mp.dps = 60


def a(n, k):
    # a_k(n + 1/2) = (n + k)! / (2^k k! (n - k)!), DLMF 10.49.1
    return mp.factorial(n + k) / (2**k * mp.factorial(k) * mp.factorial(n - k))


def sj(n, z):
    # j_n(-z) = (-1)^n j_n(z): keeps mpmath's two branch cuts off the left axis
    if z.real < 0:
        return (-1) ** n * sj(n, -z)
    return mp.sqrt(mp.pi / (2 * z)) * mp.besselj(n + mp.mpf(1) / 2, z)


def si(n, z):
    if z.real < 0:
        return (-1) ** n * si(n, -z)
    return mp.sqrt(mp.pi / (2 * z)) * mp.besseli(n + mp.mpf(1) / 2, z)


def h1(n, z):
    return mp.exp(1j * z) * mp.fsum(mp.mpc(0, 1) ** (k - n - 1) * a(n, k) / z ** (k + 1) for k in range(n + 1))


def h2(n, z):
    return mp.exp(-1j * z) * mp.fsum(mp.mpc(0, -1) ** (k - n - 1) * a(n, k) / z ** (k + 1) for k in range(n + 1))


def sy(n, z):
    return (h1(n, z) - h2(n, z)) / mp.mpc(0, 2)


def sk(n, z):
    return mp.pi / 2 * mp.exp(-z) * mp.fsum(a(n, k) / z ** (k + 1) for k in range(n + 1))


FUNCS = {
    "sphericalbesselj": sj,
    "sphericalbessely": sy,
    "sphericalhankel1": h1,
    "sphericalhankel2": h2,
    "sphericalbesseli": si,
    "sphericalbesselk": sk,
}

ORDERS = [0, 1, 2, 3, 5, 10, 20, 30]
AXIS = [-30, -12, -5, -2, -0.7, -0.1, 0, 0.1, 0.7, 2, 5, 12, 30]


def size(name, n, z):
    if name in ("sphericalbesseli",):
        w = mp.mpc(-z.imag, z.real)  # i_n(z) = i^-n j_n(iz)
        return max(abs(h1(n, w)), abs(h2(n, w)))
    if name == "sphericalbesselk":
        r = abs(z)
        return mp.exp(r - z.real) * sk(n, r)
    return max(abs(h1(n, z)), abs(h2(n, z)))


def points():
    pts = set()
    for x in AXIS:
        for y in AXIS:
            pts.add((float(x), float(y)))
    for r in [0.01, 0.5, 0.999, 1.001, 3, 8, 20, 40]:
        for k in range(16):
            t = mp.pi * (2 * k + 1) / 16
            pts.add((float(r * mp.cos(t)), float(r * mp.sin(t))))
    for i in range(-80, 81, 2):
        pts.add((i / 2 + 0.013, 0.0))
    for y in [-25, -6, -1.3, 1.3, 6, 25]:
        pts.add((0.0, float(y)))
    # beside the first zeros of j_0, j_1, y_0
    for x in [3.141592653589793, 4.493409457909064, 1.5707963267948966]:
        pts.add((x, 0.0))
        pts.add((x + 1e-6, 0.0))
    for r in [1e-6, 1e-3]:
        pts.add((r, 0.0))
        pts.add((-r, 0.0))
        pts.add((0.0, r))
        pts.add((-r, r))
    pts.discard((0.0, 0.0))
    return sorted(pts)


def main():
    rows = []
    pts = points()
    for name, f in FUNCS.items():
        for n in ORDERS:
            for (x, y) in pts:
                z = mp.mpc(x, y)
                v = mp.mpc(f(n, z))
                s = size(name, n, z)
                re, im, sz = float(v.real), float(v.imag), float(s)
                if not (abs(re) < 1e300 and abs(im) < 1e300 and 1e-300 < sz < 1e300):
                    continue
                rows.append([name, n, x, y, re, im, sz])
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "spherical-bessel-reference.json")
    with open(out, "w") as fh:
        fh.write("[\n")
        fh.write(",\n".join(json.dumps(r) for r in rows))
        fh.write("\n]\n")
    print(len(rows), "rows")


main()
