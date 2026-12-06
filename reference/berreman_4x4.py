#!/usr/bin/env python3
"""Independent reference: Berreman 4x4 transfer-matrix method (D. W. Berreman,
J. Opt. Soc. Am. 62, 502 (1972)) using a dense matrix exponential.

Shares nothing with the Rust 2x2 (Mansuripur) implementation except the
definition of the s/p basis vectors, so agreement is a genuine cross-check.
Convention: exp[i(k.r - wt)], N = n + i*kappa, light travels toward +z.

Prints JSON with the complex r and t Jones matrices for the test stack.
"""
import json
import numpy as np
from scipy.linalg import expm


def rot_z(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]])


def rot_y(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, 0, s], [0, 1.0, 0], [-s, 0, c]])


def tensor(n, euler_deg):
    phi, theta, psi = np.radians(euler_deg)
    R = rot_z(phi) @ rot_y(theta) @ rot_z(psi)
    return R @ np.diag(np.array(n, dtype=complex) ** 2) @ R.T


def delta(eps, a, b):
    """d/dz (Ex,Ey,Hx,Hy) = i k0 Delta (Ex,Ey,Hx,Hy), H normalised by Z0."""
    ezz = eps[2, 2]
    # Ez and Hz as row vectors acting on psi
    Ez = np.array([-eps[2, 0], -eps[2, 1], b, -a], dtype=complex) / ezz
    Hz = np.array([-b, a, 0, 0], dtype=complex)
    ex = np.array([1, 0, 0, 0], dtype=complex)
    ey = np.array([0, 1, 0, 0], dtype=complex)
    hx = np.array([0, 0, 1, 0], dtype=complex)
    hy = np.array([0, 0, 0, 1], dtype=complex)
    epsE = lambda i: eps[i, 0] * ex + eps[i, 1] * ey + eps[i, 2] * Ez
    return np.array([
        hy + a * Ez,           # q Ex
        b * Ez - hx,           # q Ey
        a * Hz - epsE(1),      # q Hx
        b * Hz + epsE(0),      # q Hy
    ])


def iso_modes(n, a, b, s):
    q = np.sqrt(complex(n * n - a * a - b * b))
    if q.imag < 0:
        q = -q
    out = {}
    for name, qq in (("f", q), ("b", -q)):
        k = np.array([a, b, qq], dtype=complex)
        p = np.cross(k, s) / n
        psi = lambda e: np.array([e[0], e[1], np.cross(k, e)[0], np.cross(k, e)[1]])
        out[name] = (psi(s), psi(p))
    return out, q


def solve(n_in, layers, n_out, wl_um, theta_deg, phi_deg):
    th, ph = np.radians(theta_deg), np.radians(phi_deg)
    a, b = n_in * np.sin(th) * np.cos(ph), n_in * np.sin(th) * np.sin(ph)
    rho = np.hypot(a, b)
    s = np.array([b / rho, -a / rho, 0], dtype=complex) if rho > 1e-12 else np.array([0, -1, 0], dtype=complex)
    k0 = 2 * np.pi / (wl_um * 1000.0)
    P = np.eye(4, dtype=complex)
    for eps, d in layers:
        P = expm(1j * k0 * d * delta(eps, a, b)) @ P
    inc, _ = iso_modes(n_in, a, b, s)
    sub, _ = iso_modes(n_out, a, b, s)
    r = np.zeros((2, 2), dtype=complex)
    t = np.zeros((2, 2), dtype=complex)
    for j in range(2):
        # P (inc_j + rs*ref_s + rp*ref_p) = ts*sub_s + tp*sub_p
        A = np.column_stack([P @ inc["b"][0], P @ inc["b"][1], -sub["f"][0], -sub["f"][1]])
        x = np.linalg.solve(A, -P @ inc["f"][j])
        r[:, j] = x[:2]
        t[:, j] = x[2:]
    return r, t


if __name__ == "__main__":
    layers = [
        (tensor([1.5, 1.6, 1.7], [30, 40, 50]), 350.0),
        (tensor([1.8 + 0.02j, 2.0 + 0.05j, 2.2 + 0.01j], [-20, 65, 10]), 120.0),
        (tensor([1.38, 1.38, 1.38], [0, 0, 0]), 90.0),
    ]
    r, t = solve(1.0, layers, 1.52, 0.6328, 40.0, 25.0)
    c = lambda m: [[[float(z.real), float(z.imag)] for z in row] for row in m]
    print(json.dumps({"r": c(r), "t": c(t)}, indent=1))
