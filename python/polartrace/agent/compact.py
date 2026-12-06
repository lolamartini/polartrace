"""Shrink engine answers so they fit in an AI agent's context.

Engine answers can be large (a ``trace`` of a few hundred rays is ~150 kB of
JSON). :func:`compact` keeps the structure and every scalar, but rounds floats,
cuts long lists to their first few items and summarises numeric arrays, and
says so in place, so an agent can tell what it is not seeing and ask for the
full answer (``save_to`` a file) when it needs it.
"""
from __future__ import annotations

import math
from typing import Any

#: Keys whose values are bulky text (HTML reports, SVG drawings, CAD files).
BULKY_TEXT = {"html", "svg", "text", "step", "stl", "csv", "image_png"}


def _round(x: float, digits: int) -> float:
    if not math.isfinite(x) or x == 0.0:
        return x
    return float("%.*g" % (digits, x))


def _numbers(v: Any, out: list, limit: int = 200_000) -> bool:
    """Collect the numbers of a nested list; False if it holds anything else."""
    if isinstance(v, bool):
        return False
    if isinstance(v, (int, float)):
        out.append(float(v))
        return len(out) <= limit
    if isinstance(v, list):
        return all(_numbers(x, out, limit) for x in v)
    return False


def _shape(v: Any) -> list:
    s = []
    while isinstance(v, list):
        s.append(len(v))
        v = v[0] if v else None
    return s


def compact(obj: Any, *, max_items: int = 6, max_numbers: int = 24, max_text: int = 600, digits: int = 5) -> Any:
    """A smaller copy of an engine answer.

    * floats keep ``digits`` significant digits;
    * a numeric array with more than ``max_numbers`` values becomes
      ``{"array": shape, "min", "max", "mean"}``;
    * a list of more than ``max_items`` other things keeps its first
      ``max_items`` and ends with ``"… N more (M in all)"``;
    * long strings (and HTML/SVG/CAD text) are cut to ``max_text`` characters.
    """
    kw = dict(max_items=max_items, max_numbers=max_numbers, max_text=max_text, digits=digits)
    if isinstance(obj, bool) or obj is None or isinstance(obj, int):
        return obj
    if isinstance(obj, float):
        return _round(obj, digits)
    if isinstance(obj, str):
        if len(obj) > max_text:
            return obj[:max_text] + "… [%d characters in all]" % len(obj)
        return obj
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if k in BULKY_TEXT and isinstance(v, str) and len(v) > 200:
                out[k] = "[%d characters of %s, left out: use save_to to keep it]" % (len(v), k)
            else:
                out[k] = compact(v, **kw)
        return out
    if isinstance(obj, list):
        nums: list = []
        if obj and _numbers(obj, nums):
            if len(nums) <= max_numbers:
                return compact_numbers(obj, digits)
            finite = [x for x in nums if math.isfinite(x)]
            summary = {"array": _shape(obj)}
            if finite:
                summary.update(min=_round(min(finite), digits), max=_round(max(finite), digits),
                               mean=_round(sum(finite) / len(finite), digits))
            return summary
        limit = max_items
        if all(isinstance(v, (str, int, float, bool)) or v is None for v in obj) and all(len(v) <= 80 for v in obj if isinstance(v, str)):
            limit = max(max_items, 60)  # a list of names or flags is cheap: keep more of it
        if len(obj) > limit:
            return [compact(v, **kw) for v in obj[:limit]] + ["… %d more (%d in all)" % (len(obj) - limit, len(obj))]
        return [compact(v, **kw) for v in obj]
    return obj


def compact_numbers(v: Any, digits: int) -> Any:
    if isinstance(v, list):
        return [compact_numbers(x, digits) for x in v]
    if isinstance(v, float):
        return _round(v, digits)
    return v
