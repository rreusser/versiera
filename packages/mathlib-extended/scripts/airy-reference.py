"""Reference data for the Airy functions (ticket 1103).

Run once with mpmath (1.4.1 was used); the outputs are committed and the
tests never run Python.

    python3 packages/mathlib-extended/scripts/airy-reference.py nodes
        Prints the generalized Gauss-Laguerre nodes and weights (alpha =
        -1/6 and +1/6, 24 and 16 nodes) that src/airy.ts uses, the weights
        divided by Gamma(alpha + 1).

    python3 packages/mathlib-extended/scripts/airy-reference.py table
        Writes test/numerics/airy-reference.json: Ai, Ai', Bi, Bi' at
        - "real": x on [-50, 10] by 0.25 and [10, 40] by 2.5;
        - "complex": z = r e^(i theta), 20 radii from 0.3 to 50 by 36
          angles, plus the origin.
        Each value is [re, im] to 17 significant digits.
"""

import json
import os
import sys

import mpmath as mp

mp.mp.dps = 40


def gauss_laguerre(n, alpha):
    """Golub-Welsch for the weight t^alpha e^-t, weights / Gamma(alpha+1)."""
    J = mp.matrix(n, n)
    for i in range(n):
        J[i, i] = 2 * i + 1 + alpha
        if i + 1 < n:
            b = mp.sqrt((i + 1) * (i + 1 + alpha))
            J[i, i + 1] = b
            J[i + 1, i] = b
    E, Q = mp.eigsy(J)
    order = sorted(range(n), key=lambda i: E[i])
    return [E[i] for i in order], [Q[0, i] ** 2 for i in order]


def nodes():
    for n in (24, 16):
        for name, alpha in (("AI", mp.mpf(-1) / 6), ("AIP", mp.mpf(1) / 6)):
            x, w = gauss_laguerre(n, alpha)
            print(f"const {name}_NODES_{n} = [{', '.join(repr(float(v)) for v in x)}];")
            print(f"const {name}_WEIGHTS_{n} = [{', '.join(repr(float(v)) for v in w)}];")


def num(v):
    return float(mp.nstr(v, 17, min_fixed=-mp.inf, max_fixed=mp.inf)) if v != 0 else 0.0


def values(z):
    out = []
    for f in (
        lambda z: mp.airyai(z),
        lambda z: mp.airyai(z, 1),
        lambda z: mp.airybi(z),
        lambda z: mp.airybi(z, 1),
    ):
        v = mp.mpc(f(z))
        out.append([num(v.real), num(v.imag)])
    return out


def table():
    real = [mp.mpf(k) / 4 for k in range(-200, 41)] + [mp.mpf(10) + mp.mpf(5) * k / 2 for k in range(1, 13)]
    radii = [0.3, 0.7, 1, 1.4, 1.8, 2.2, 2.6, 3, 3.5, 4, 5, 6, 7, 8, 9, 10, 13, 18, 27, 50]
    angles = [mp.pi * (k - 18) / 18 for k in range(36)]
    cplx = [mp.mpc(0)] + [mp.mpf(r) * mp.expj(t) for r in radii for t in angles]
    data = {
        "source": "mpmath " + mp.__version__ + ", scripts/airy-reference.py",
        "functions": ["airyai", "airyaiprime", "airybi", "airybiprime"],
        "real": [[float(x), values(x)] for x in real],
        "complex": [[[num(z.real), num(z.imag)], values(mp.mpc(num(z.real), num(z.imag)))] for z in cplx],
    }
    path = os.path.join(os.path.dirname(__file__), "..", "test", "numerics", "airy-reference.json")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as fh:
        json.dump(data, fh, separators=(",", ":"))
        fh.write("\n")
    print(f"wrote {path}: {len(data['real'])} real, {len(data['complex'])} complex points")


if __name__ == "__main__":
    {"nodes": nodes, "table": table}[sys.argv[1] if len(sys.argv) > 1 else "table"]()
