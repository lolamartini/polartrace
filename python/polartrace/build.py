"""Helpers that build engine requests as plain dicts (the engine's JSON).

Lengths in mm, wavelengths in µm, angles in degrees, as in the engine.
"""
from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence

# ── materials ──

def constant(n: float, k: float = 0.0) -> Dict[str, Any]:
    """A wavelength-independent index n + iκ."""
    return {"Constant": {"n": float(n), "k": float(k)}}


def catalog(name: str) -> Dict[str, Any]:
    """A built-in material by name: AIR, N-BK7, N-SF11, N-SK16, N-F2, SIO2, MGF2, AL2O3,
    CALCITE-O/-E, QUARTZ-O/-E."""
    return {"Catalog": {"name": name}}


def sellmeier(b: Sequence[float], c: Sequence[float]) -> Dict[str, Any]:
    """n² − 1 = Σ Bᵢλ²/(λ² − Cᵢ), C in µm²."""
    return {"Sellmeier": {"b": [float(x) for x in b], "c": [float(x) for x in c]}}


def cauchy(a: float, b: float = 0.0, c: float = 0.0) -> Dict[str, Any]:
    """n = A + B/λ² + C/λ⁴ (λ in µm)."""
    return {"Cauchy": {"a": float(a), "b": float(b), "c": float(c)}}


AIR = constant(1.0)

# ── coatings ──

def layer(material: Dict[str, Any], nm: Optional[float] = None, qwot_um: Optional[float] = None, label: str = "") -> Dict[str, Any]:
    """An isotropic layer, given in nanometres or as a quarter wave at ``qwot_um``."""
    if (nm is None) == (qwot_um is None):
        raise ValueError("give exactly one of nm or qwot_um")
    th = {"Nm": float(nm)} if nm is not None else {"Qwot": {"at_um": float(qwot_um)}}
    return {"Layer": {"medium": {"Iso": material}, "thickness": th, "label": label}}


def repeat(times: int, items: List[Dict[str, Any]]) -> Dict[str, Any]:
    return {"Repeat": {"times": int(times), "items": items}}


def coating(name: str = "", items: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
    return {"name": name, "items": list(items or [])}


NO_COATING = coating()

# ── prescription rows ──

def row(radius: Optional[float], thickness: float, material: Dict[str, Any], semi_diameter: Optional[float] = None, **extra: Any) -> Dict[str, Any]:
    """One prescription row: the surface (radius in mm, ``None`` = flat) and the
    gap after it filled with ``material``. Extra fields go straight to the
    engine: ``conic``, ``asphere``, ``coating``, ``mirror``, ``decenter``,
    ``tilt``, ``crystal``, ``grating``, ``stress``, ``name``, …"""
    r = {"name": "", "radius": radius, "conic": 0.0, "asphere": [], "thickness": float(thickness), "material": material,
         "semi_diameter": semi_diameter, "coating": copy.deepcopy(NO_COATING), "mirror": False}
    r.update(extra)
    return r


def prescription(rows: List[Dict[str, Any]], name: str = "", ambient: Optional[Dict[str, Any]] = None, stop: Optional[int] = None) -> Dict[str, Any]:
    """A prescription: rows in order, the last one the image surface."""
    p = {"name": name, "ambient": ambient or AIR, "rows": rows}
    if stop is not None:
        p["stop"] = int(stop)
    return p

# ── sources and polarization ──

def collimated(radius: float, fields: Sequence[Sequence[float]] = ((0.0, 0.0),), pattern: str = "grid", n: int = 7, aim: Optional[str] = None) -> Dict[str, Any]:
    """A collimated beam of ``radius`` mm at field angles (x, y) in degrees."""
    s = {"kind": "collimated", "radius": float(radius), "fields": [list(map(float, f)) for f in fields], "pattern": pattern, "n": int(n)}
    if aim:
        s["aim"] = aim
    return s


def point_source(position: Sequence[float], radius: float, pattern: str = "grid", n: int = 7) -> Dict[str, Any]:
    """A point source at ``position`` (mm) filling ``radius`` mm on the first surface."""
    return {"kind": "point", "position": list(map(float, position)), "radius": float(radius), "pattern": pattern, "n": int(n)}


def linear(angle_deg: float) -> Dict[str, Any]:
    """Linear polarization at ``angle_deg`` from x, as a request's ``polarization``."""
    import math
    a = math.radians(angle_deg)
    return {"jones": [[math.cos(a), 0.0], [math.sin(a), 0.0]]}


def circular(right: bool = True) -> Dict[str, Any]:
    """Circular polarization (right: S₃ > 0 in the engine's convention)."""
    s = 1 / 2 ** 0.5
    return {"jones": [[s, 0.0], [0.0, s if right else -s]]}

# ── files from the workbench ──

def load_request(path: str) -> Dict[str, Any]:
    """Read a design file into a request dict with ``prescription``, ``wl``,
    ``wavelengths``, ``source`` and ``polarization``, ready to pass to any
    engine command. Accepts the workbench's saved design (``.ptdesign.json``),
    an exported request (File → Export for Python/CLI), a JSON-lines batch
    (the first line with a prescription) and a bare prescription (given a
    default on-axis beam at 587.6 nm, with a warning)."""
    text = Path(path).read_text(encoding="utf-8")
    try:
        objs = [json.loads(text)]
    except json.JSONDecodeError:
        objs = [json.loads(l) for l in text.splitlines() if l.strip()]
    d = next((o for o in objs if isinstance(o, dict) and ("prescription" in o or o.get("format") == "polartrace-design" or "rows" in o)), None)
    if d is None:
        raise ValueError("%s has no prescription" % path)
    if d.get("format") == "polartrace-design":
        req = d.get("request")
        if not isinstance(req, dict):
            raise ValueError("%s was saved by an older workbench: open it there and save it again, or use File → Export" % path)
        d = dict(req)
    elif d.get("format") not in (None, "polartrace-request"):
        raise ValueError("%s is not a Polartrace design or request (format %r)" % (path, d.get("format")))
    elif "prescription" not in d:
        import warnings
        p = d
        r0 = (p.get("rows") or [{}])[0]
        ap = (r0.get("aperture") or {}).get("Circular", {})
        radius = ap.get("radius") or r0.get("semi_diameter") or 1.0
        warnings.warn("%s is a bare prescription: using an on-axis collimated beam of radius %g mm at 0.5876 µm" % (path, radius))
        d = {"prescription": p, "wl": 0.5876, "wavelengths": [0.5876],
             "source": {"kind": "collimated", "radius": radius, "fields": [[0, 0]], "aim": "stop" if p.get("stop") is not None else "first"}}
    else:
        d = dict(d)
    for k in ("format", "version", "design", "cmd", "saved"):
        d.pop(k, None)
    return d


load_design = load_request
