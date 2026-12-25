"""Reference values for the Legendre polynomials (ticket 1111).

Run once with mpmath (1.4.1 was used):

    python3 packages/mathlib-extended/test/numerics/legendre-reference.py

It writes legendre-reference.json beside it, rows [l, x, P_l(x)] at 40
digits rounded to f64; legendre.test.ts reads it and never runs Python.
"""

import json
import os
import mpmath as mp

mp.mp.dps = 40

DEGREES = [0, 1, 2, 3, 5, 8, 13, 20, 30, 40, 60]
XS = [-3, -1.5, -1, -0.999, -0.7, -0.31, 0, 0.013, 0.25, 0.5, 0.866, 0.99, 1, 1.01, 2, 3]


def main():
    rows = []
    for l in DEGREES:
        for x in XS:
            rows.append([l, float(x), float(mp.legendre(l, mp.mpf(x)))])
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "legendre-reference.json")
    with open(out, "w") as fh:
        fh.write("[\n")
        fh.write(",\n".join(json.dumps(r) for r in rows))
        fh.write("\n]\n")
    print(len(rows), "rows")


main()
