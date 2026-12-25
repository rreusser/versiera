"""Reference values for complex digamma, trigamma, beta and Dirichlet eta
(ticket 1099), computed with mpmath at 40 digits and written to
src/numerics/gamma-family.reference.json. Run once, from the package
root, with mpmath installed:

    python3 scripts/gamma-family-reference.py

The tests read the JSON and never run Python. Each entry is
[re(arg), im(arg), (re(arg2), im(arg2),) re(f), im(f)], every number
the f64 nearest to the exact value (arguments are exact f64 already).
"""

import json
import os
import mpmath as mp

mp.mp.dps = 40


def grid(xs, ys):
    return [complex(x, y) for x in xs for y in ys]


def frange(a, b, step):
    out = []
    k = 0
    while a + k * step <= b + 1e-12:
        out.append(round(a + k * step, 10))
        k += 1
    return out


# Points beside the poles at 0, -1, ..., -10 and on the axes.
def near_poles():
    pts = []
    for k in range(0, 11):
        for e in (1e-6, 1e-3, 0.1):
            pts += [complex(-k - e, 0), complex(-k + e, 0), complex(-k, e), complex(-k + e, e)]
    return pts


def f64(v):
    return float(mp.re(v)), float(mp.im(v))


def table(fn, pts):
    rows = []
    for z in pts:
        v = fn(mp.mpc(z.real, z.imag))
        re, im = f64(v)
        rows.append([z.real, z.imag, re, im])
    return rows


psi_pts = grid(frange(-9.75, 10, 0.79), frange(-30, 30, 2.6)) + near_poles()
psi_pts += [complex(1.4616321449683622, 0), complex(1.4616321449683622, 1e-3)]
# Far out, where the asymptotic series alone answers.
psi_pts += [complex(x, y) for x in (-200.5, 0.5, 150) for y in (-400, 0.25, 90)]

eta_pts = grid(frange(-9.8, 10, 0.9), frange(-40, 40, 3.3))
eta_pts += [complex(1, 0), complex(1 + 1e-8, 0), complex(1, 1e-6), complex(1 - 1e-3, 1e-3)]
eta_pts += [complex(0.5, t) for t in (14.134725141734693, 21.022039638771556, 25.01085758014569)]
# The zeros of 1 - 2^(1-s) off the real axis, where zeta is finite.
eta_pts += [complex(1, 2 * mp.pi * k / mp.log(2)) for k in (1, 2, 3)]
eta_pts += [complex(-k, 0) for k in range(0, 11)]

beta_pairs = []
for a in [complex(x, y) for x in (-4.5, -1.3, 0.25, 1, 2.5, 7, 15) for y in (-9, -0.5, 0, 2, 12)]:
    for b in (complex(0.5, 0), complex(3, -1), complex(-2.7, 4), complex(10, 6), complex(1.5, -20)):
        beta_pairs.append((a, b))
beta_pairs += [(complex(30, 5), complex(25, -8)), (complex(-3, 1e-3), complex(2, 0)), (complex(1e-4, 0), complex(1, 0))]


def beta_rows():
    rows = []
    for a, b in beta_pairs:
        v = mp.beta(mp.mpc(a.real, a.imag), mp.mpc(b.real, b.imag))
        re, im = f64(v)
        rows.append([a.real, a.imag, b.real, b.imag, re, im])
    return rows


def eta(s):
    if s == 1:
        return mp.log(2)
    return mp.altzeta(s)


out = {
    'mpmath': mp.__version__,
    'digamma': table(mp.digamma, psi_pts),
    'trigamma': table(lambda z: mp.psi(1, z), psi_pts),
    'beta': beta_rows(),
    'dirichletEta': table(eta, eta_pts),
}

here = os.path.dirname(os.path.abspath(__file__))
path = os.path.join(here, '..', 'src', 'numerics', 'gamma-family.reference.json')
with open(path, 'w') as f:
    f.write('{\n')
    keys = list(out.keys())
    for i, k in enumerate(keys):
        v = out[k]
        sep = ',' if i < len(keys) - 1 else ''
        if isinstance(v, str):
            f.write(f'  "{k}": "{v}"{sep}\n')
        else:
            f.write(f'  "{k}": [\n')
            f.write(',\n'.join('    ' + json.dumps([float(x) for x in r]) for r in v))
            f.write(f'\n  ]{sep}\n')
    f.write('}\n')
print({k: len(v) for k, v in out.items() if not isinstance(v, str)})
