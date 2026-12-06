"""NumPy views of engine results (optional: needs numpy)."""
from __future__ import annotations

from typing import Any, Dict


def _np():
    try:
        import numpy as np
    except ImportError as e:  # pragma: no cover
        raise ImportError("polartrace.arrays needs numpy: pip install numpy") from e
    return np


def square(values, size: int = None):
    """A flat row-major list of size × size values as a 2-D array (row 0 = most negative y)."""
    np = _np()
    a = np.asarray(values, dtype=float)
    n = size or int(round(a.size ** 0.5))
    return a.reshape(n, n)


def image(result: Dict[str, Any], key: str = "image"):
    """An image of an ``image_sim`` result (``image``, ``reference``, ``scene``) as a 2-D array,
    with the physical extent (x0, x1, y0, y1) in µm for plotting with ``origin="lower"``."""
    np = _np()
    n = result["size"]
    a = square(result[key], n)
    hx, hy = (n // 2) * result["dx_um"], (n // 2) * result["dy_um"]
    return a, (-hx - result["dx_um"] / 2, hx + result["dx_um"] / 2, -hy - result["dy_um"] / 2, hy + result["dy_um"] / 2)


def stokes_images(result: Dict[str, Any]):
    """The four output Stokes images of an ``image_sim`` result, shape (4, n, n)."""
    np = _np()
    n = result["size"]
    return np.stack([square(s, n) for s in result["stokes"]])


def mueller_psf(result: Dict[str, Any]):
    """The Mueller PSF of a ``psf_matrix`` result, shape (4, 4, n, n)."""
    np = _np()
    n = result["psf_size"]
    return np.stack([square(e, n) for e in result["mpsf"]]).reshape(4, 4, n, n)


def jones(z):
    """An engine complex matrix ([[re, im], …] nested) as a complex array."""
    np = _np()
    a = np.asarray(z, dtype=float)
    return a[..., 0] + 1j * a[..., 1]
