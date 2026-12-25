"""Polartrace from Python: a thin client for the Rust engine's JSON API.

    import polartrace as pt
    lens = pt.prescription([
        pt.row(61.47, 6.0, pt.catalog("N-BK7"), 12.7),
        pt.row(-44.64, 2.5, pt.catalog("N-SF11"), 12.7),
        pt.row(-129.94, 95.0, pt.AIR, 12.7),
        pt.row(None, 0.0, pt.AIR)], name="achromat")
    with pt.Engine() as eng:
        print(eng.first_order(prescription=lens, wl=0.5876)["efl"])
        pt.report(eng, {"prescription": lens, "wl": 0.5876}, "achromat.html")

Every engine command is a method of :class:`Engine` taking the request's fields
as keyword arguments; see the repository README for the commands and fields.
"""
from .engine import Engine, PolartraceError, find_binary, native_module
from .build import (AIR, NO_COATING, catalog, cauchy, circular, coating, collimated, constant, layer, linear,
                    load_design, load_request, point_source, prescription, repeat, row, sellmeier)
from .report import report, write_file


def _version() -> str:
    """The engine's version. Its one home is the workspace's Cargo.toml: read there in a checkout, and from the
    installed package's metadata (which maturin fills from it) otherwise."""
    import pathlib
    import re
    root = pathlib.Path(__file__).resolve().parents[2]
    if (root / "crates" / "pt-py").is_dir():
        m = re.search(r'^version = "([^"]+)"', (root / "Cargo.toml").read_text(encoding="utf-8"), re.M)
        if m:
            return m.group(1)
    try:
        from importlib.metadata import version
        return version("polartrace-studio")
    except Exception:  # not installed as a package (a copied folder)
        return "unknown"


__version__ = _version()

__all__ = ["Engine", "PolartraceError", "find_binary", "native_module", "AIR", "NO_COATING", "catalog", "cauchy", "circular", "coating",
           "collimated", "constant", "layer", "linear", "load_design", "load_request", "point_source", "prescription", "repeat", "row",
           "sellmeier", "report", "write_file", "__version__"]
