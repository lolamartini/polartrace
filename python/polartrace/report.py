"""Printable HTML design reports."""
from typing import Any, Dict, Optional, Sequence

from .engine import Engine


def report(engine: Engine, request: Dict[str, Any], path: Optional[str] = None, *, title: Optional[str] = None,
           sections: Optional[Sequence[str]] = None, **fields: Any) -> str:
    """Build a design report and return its HTML (also written to ``path`` if given).

    ``request`` holds the usual trace fields (``prescription``, ``wl``,
    ``wavelengths``, ``source``, ``polarization``), for instance a request
    exported from the workbench (File → Export for Python/CLI) and read with
    :func:`polartrace.load_request`. ``sections`` picks and orders the parts:
    summary, layout, prescription, spots, mtf, aberrations, field, polarization,
    tolerance, drawing. Other keyword arguments (``author``, ``date``,
    ``notes``, ``mtf``, ``tolerance``, ``drawing``, ``material_names``) are
    passed through. Sections that cannot be computed say why in the report.
    """
    req = {k: v for k, v in request.items() if k not in ("cmd", "format", "version", "design")}
    req["cmd"] = "report"
    if title is not None:
        req["title"] = title
    elif "title" not in req and request.get("design"):
        req["title"] = request["design"]
    if sections is not None:
        req["sections"] = list(sections)
    req.update(fields)
    out = engine.call(req)
    html = out["html"]
    if path is not None:
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(html)
    return html


def write_file(result: Dict[str, Any], path: str) -> str:
    """Write the file an export command returned (``cad_export``, ``export_zmx``):
    its ``text``, or its ``data`` decoded from base64 (binary STL, 3MF, zip).
    A Zemax export with coatings also writes its coating file beside it, under
    the name the .zmx refers to (``coating_file_name``).
    Returns the path written."""
    import base64
    if "error" in result:
        raise ValueError(result["error"])
    if isinstance(result.get("data"), str):
        with open(path, "wb") as f:
            f.write(base64.b64decode(result["data"]))
    elif isinstance(result.get("text"), str):
        with open(path, "w", encoding="utf-8", newline="") as f:
            f.write(result["text"])
    else:
        raise ValueError("the result holds no file (no 'text' or 'data')")
    # export_zmx: the coatings' definitions go beside the lens file, under the name its COFN line gives
    if isinstance(result.get("coating_file"), str):
        import os
        cname = result.get("coating_file_name") or (os.path.splitext(os.path.basename(str(path)))[0] + "_coatings.dat")
        with open(os.path.join(os.path.dirname(os.path.abspath(str(path))), cname), "w", encoding="utf-8", newline="") as f:
            f.write(result["coating_file"])
    return path
