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


#: Names of a traced ray's fate, by the status code stored in a ``.ptrays`` file.
RAY_STATUS = ("ok", "missed", "vignetted", "absorbed", "evanescent")


def read_rays(path):
    """The rays of a ``.ptrays`` file (``trace_batch`` with ``output="file"``) as a NumPy structured
    array, memory-mapped: the file is not loaded, so it may be larger than the memory.

    Fields: ``x, y, z`` (mm), ``kx, ky, kz``, ``opl`` (mm), ``wl`` (µm), ``status`` (an index into
    :data:`RAY_STATUS`), ``at`` (the row where the ray stopped), ``field_index``, ``wl_index``; with
    the polarization ``transmission, diattenuation, retardance_deg`` (NaN for a ray without them);
    in qf128 and dd also ``x_lo … opl_lo``, what to add for the full value.

        rays = arrays.read_rays(result["file"]["path"])
        through = rays[rays["status"] == 0]
        print(through["x"].mean(), through["y"].std())
    """
    np = _np()
    import struct
    with open(path, "rb") as f:
        head = f.read(64)
    if len(head) < 64 or head[:8] != b"PTRAYS1\0":
        raise ValueError("%s is not a .ptrays file" % path)
    header, record, count, flags = struct.unpack_from("<IIQI", head, 8)
    names = ["x", "y", "z", "kx", "ky", "kz", "opl", "wl"]
    fields = [(n, "<f8") for n in names] + [(n, "<u4") for n in ("status", "at", "field_index", "wl_index")]
    if flags & 1:
        fields += [(n, "<f8") for n in ("transmission", "diattenuation", "retardance_deg")]
    if flags & 2:
        fields += [(n + "_lo", "<f8") for n in names[:7]]
    dtype = np.dtype({"names": [n for n, _ in fields], "formats": [t for _, t in fields], "itemsize": record})
    return np.memmap(path, dtype=dtype, mode="r", offset=header, shape=(count,))
