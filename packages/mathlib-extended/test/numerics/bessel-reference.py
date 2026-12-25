"""Reference values for the integer-order Bessel family (ticket 1101).

Run once with mpmath (1.4.1 was used):

    python3 packages/mathlib-extended/test/numerics/bessel-reference.py

It writes bessel-reference.json and bessel-zeros.json beside it, which
bessel.test.ts reads; the tests never run Python. Each row is
[function, n, re z, im z, re f, im f], f computed at 40 digits and
rounded to f64. Y and K take mpmath's principal branch; on the cut
(Im z = 0, Re z < 0) the upper side, arg z = pi.
"""

import json
import os
import mpmath as mp

mp.mp.dps = 40

FUNCS = {
    "besselj": lambda n, z: mp.besselj(n, z),
    "bessely": lambda n, z: mp.bessely(n, z),
    "hankel1": lambda n, z: mp.hankel1(n, z),
    "hankel2": lambda n, z: mp.hankel2(n, z),
    "besseli": lambda n, z: mp.besseli(n, z),
    "besselk": lambda n, z: mp.besselk(n, z),
}

ORDERS = [0, 1, 2, 5, 10, 20, -3]
AXIS = [-30, -12, -5, -2, -0.7, -0.1, 0, 0.1, 0.7, 2, 5, 12, 30]


def points():
    pts = set()
    for x in AXIS:
        for y in AXIS:
            pts.add((float(x), float(y)))
    # a ring of radii through the switch points (1, 2) and the far range
    for r in [0.5, 0.999, 1.001, 1.999, 2.001, 3, 8, 20, 40]:
        for k in range(16):
            t = mp.pi * (2 * k + 1) / 16
            pts.add((float(r * mp.cos(t)), float(r * mp.sin(t))))
    # the real axis, both sides of the cut, and the imaginary axis
    for i in range(-80, 81):
        x = i / 2 + 0.013
        if i % 2:
            continue
        pts.add((x, 0.0))
    for x in [-3.7, -12.4, -0.3]:
        pts.add((x, 1e-9))
        pts.add((x, -1e-9))
    for y in [-25, -6, -1.3, 1.3, 6, 25]:
        pts.add((0.0, float(y)))
    # beside the first zeros of J0, J1, Y0
    for z in [2.404825557695773, 5.520078110286311, 3.831705970207512, 0.8935769662791675, 3.957678419314858]:
        pts.add((z, 0.0))
        pts.add((z + 1e-6, 0.0))
    # small |z|
    for r in [1e-6, 1e-3]:
        pts.add((r, 0.0))
        pts.add((0.0, r))
        pts.add((-r, r))
    return sorted(pts)


def main():
    rows = []
    for name, f in FUNCS.items():
        for n in ORDERS:
            for (x, y) in points():
                v = mp.mpc(f(n, mp.mpc(x, y)))
                re, im = float(v.real), float(v.imag)
                if not (abs(re) < 1e300 and abs(im) < 1e300):
                    continue
                rows.append([name, n, x, y, re, im])
    out = os.path.join(os.path.dirname(__file__), "bessel-reference.json")
    with open(out, "w") as fh:
        fh.write("[\n")
        fh.write(",\n".join(json.dumps(r) for r in rows))
        fh.write("\n]\n")
    print(len(rows), "rows")
    # j_{n,k}, the zeros of J_n: [n, k, j]
    zrows = []
    for n in [0, 1, 2, 3, 5, 10, 20, 50]:
        for k in [1, 2, 3, 4, 7, 15, 40]:
            zrows.append([n, k, float(mp.besseljzero(n, k))])
    zout = os.path.join(os.path.dirname(__file__), "bessel-zeros.json")
    with open(zout, "w") as fh:
        fh.write("[\n")
        fh.write(",\n".join(json.dumps(r) for r in zrows))
        fh.write("\n]\n")


main()
