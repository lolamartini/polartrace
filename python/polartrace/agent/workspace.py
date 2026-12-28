"""A workspace of named lens designs, for AI agents (and scripts).

An agent should not have to resend a whole prescription with every request,
remember to copy optimizer results back, or read 150 kB of ray data. The
workspace holds designs by name and does those chores:

* every design is a request (``prescription``, ``wl``, ``wavelengths``,
  ``source``, ``polarization``) plus the ``requirements`` it is judged by;
* edits are small operations, checked by the engine before they are kept,
  with undo;
* ``optimize`` writes the optimizer's values back into the design (and the
  winning glass, for a glass search) and reports before → after;
* every answer is compacted (see :mod:`polartrace.agent.compact`); the full
  answer can be written to a file instead.

>>> from polartrace.agent import Workspace
>>> ws = Workspace()
>>> ws.new("doublet", kind="achromat", efl=100, fno=5, field_deg=1)
>>> ws.edit("doublet", [{"op": "set", "row": 1, "field": "material", "value": "N-SF11"}])
>>> ws.evaluate("doublet")["metrics"]["rms_spot_um"]

Rows are numbered from 0, as in the engine. Lengths mm, wavelengths µm,
angles degrees.
"""
from __future__ import annotations

import copy
import json
import math
from pathlib import Path
from typing import Any, Dict, List, Optional

from ..build import load_request
from ..engine import Engine, PolartraceError
from .compact import compact

#: The fields of a design that every optical command takes.
DESIGN_FIELDS = ("prescription", "wl", "wavelengths", "source", "polarization")

#: Metrics shown after every change (the full set comes from ``evaluate``).
HEADLINE = ("efl_mm", "f_number", "total_track_mm", "rms_spot_um", "max_rms_spot_um", "spot_to_airy", "transmission")

DESIGN_KINDS = ("singlet", "achromat", "triplet", "paraboloid")

_SETTINGS = ("wl", "wavelengths", "source", "polarization", "requirements", "stop", "name", "ambient")


class WorkspaceError(ValueError):
    """A request the workspace cannot carry out (unknown design, bad edit, path outside the root…)."""


def material(value: Any) -> Dict[str, Any]:
    """A material from shorthand: ``"N-BK7"`` (built-in catalog), ``"main/SiO2/Malitson"``
    (refractiveindex.info page), ``1.5`` (constant index) or an engine material object."""
    if isinstance(value, dict):
        return value
    if isinstance(value, bool):
        raise WorkspaceError("a material cannot be true/false")
    if isinstance(value, (int, float)):
        return {"Constant": {"n": float(value), "k": 0.0}}
    if isinstance(value, str):
        if "/" in value:
            return {"RiiDb": {"page": value}}
        return {"Catalog": {"name": value.upper() if value.lower() == "air" else value}}
    raise WorkspaceError("a material is a catalog name, a refractiveindex.info page, a number or a material object")


def material_label(m: Any) -> str:
    """A short name for a material object."""
    if not isinstance(m, dict) or len(m) != 1:
        return json.dumps(m)
    (kind, body), = m.items()
    if kind == "Catalog":
        return body.get("name", "?")
    if kind == "RiiDb":
        return body.get("page", "?")
    if kind == "Constant":
        k = body.get("k", 0) or 0
        return "n=%g" % body.get("n", 0) + (" k=%g" % k if k else "")
    if kind in ("Offset", "Thermal"):
        return "%s(%s)" % (kind, material_label(body.get("base")))
    if kind == "Zemax":
        return body.get("name", "Zemax glass")
    return kind


def _num(x: Optional[float], digits: int = 6) -> Optional[float]:
    if not isinstance(x, float):
        return x
    return float("%.*g" % (digits, x)) if math.isfinite(x) and x != 0 else x


# the optimizer's parameters, written back exactly as crates/pt-api/src/optimize.rs `set_var` does
_ASPHERE = {"a%d" % (4 + 2 * i): i for i in range(9)}  # a4 … a20


def apply_variable(p: Dict[str, Any], v: Dict[str, Any], value: float) -> None:
    """Write one optimizer variable's value into prescription ``p`` (in place)."""
    r = p["rows"][v["row"]]
    param = v["param"]
    term = v.get("term") or 0
    if param == "curvature":
        r["radius"] = None if abs(value) < 1e-15 else 1.0 / value
    elif param == "curvature_x":
        r["radius_x"] = None if abs(value) < 1e-15 else 1.0 / value
    elif param in ("thickness", "conic", "conic_x"):
        r[param] = value
    elif param in _ASPHERE:
        a = r.setdefault("asphere", [])
        i = _ASPHERE[param]
        a.extend([0.0] * (i + 1 - len(a)))
        a[i] = value
    elif param in ("zernike", "qcon"):
        c = r.setdefault(param, [])
        c.extend([0.0] * (term + 1 - len(c)))
        c[term] = value
    elif param == "poly":
        r["poly"][term][2] = value
    elif param == "tilt":
        r.setdefault("tilt", [0.0, 0.0, 0.0])[term] = value
    elif param == "decenter":
        r.setdefault("decenter", [0.0, 0.0])[term] = value
    elif param == "crystal_euler":
        r["crystal"]["euler"][term] = value
    elif param == "layer_nm":
        targets = [(v["row"], v["layer"])] + [tuple(t) for t in v.get("tied") or []]
        for row, k in targets:
            item = p["rows"][row]["coating"]["items"][k]
            if "Layer" in item:
                item["Layer"]["thickness"] = {"Nm": value}
    else:
        raise WorkspaceError("unknown variable parameter %r" % param)


class Workspace:
    """Named designs and the engine that analyses them.

    ``root``: the directory that ``load``, ``save``, ``report`` and
    ``save_to`` may read and write (default: the current directory); paths
    outside it are refused. ``autosave``: write ``<root>/<name>.request.json``
    after every change.
    """

    def __init__(self, engine: Optional[Engine] = None, root: Optional[str] = None, autosave: bool = False):
        self.engine = engine or Engine()
        self.root = Path(root or ".").resolve()
        self.autosave = autosave
        self.designs: Dict[str, Dict[str, Any]] = {}
        self.history: Dict[str, List[Dict[str, Any]]] = {}

    # ── files ──
    def path(self, path: str) -> Path:
        """``path`` resolved against the root; refused if it leaves the root."""
        p = (self.root / path).resolve()
        if p != self.root and self.root not in p.parents:
            raise WorkspaceError("%s is outside the workspace directory %s" % (path, self.root))
        return p

    def load(self, name: str, path: str) -> Dict[str, Any]:
        """Read a design file (request ``.json``, workbench ``.ptdesign.json``, ``.jsonl`` or ``.zmx``)."""
        f = self.path(path)
        if f.suffix.lower() == ".zmx":
            raw = f.read_bytes()
            text = raw.decode("utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("utf-8", errors="replace")
            z = self.engine.import_zmx(text=text)
            d = {k: z[k] for k in DESIGN_FIELDS if k in z}
            d.setdefault("wl", (z.get("wavelengths") or [0.5876])[0])
            out = self._put(name, d, record=False)
            if z.get("warnings"):
                out["import_warnings"] = z["warnings"]
            for k in ("wavelength_weights", "field_weights"):
                if len(set(z.get(k) or [])) > 1:  # for optimize's operands; a design itself has no weights
                    out[k] = z[k]
            return out
        d = load_request(str(f))
        return self._put(name, d, record=False)

    def save(self, name: str, path: Optional[str] = None) -> Dict[str, Any]:
        """Write the design as ``<name>.request.json``: one request object that the workbench,
        ``pt report`` and :func:`polartrace.load_request` all open."""
        f = self.path(path or "%s.request.json" % name)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(json.dumps(self.request(name, cmd="metrics", format=True), indent=2) + "\n", encoding="utf-8")
        return {"saved": str(f)}

    # ── designs ──
    def list(self) -> Dict[str, Any]:
        return {"designs": [{"name": n, "rows": len(d["prescription"]["rows"]), "title": d["prescription"].get("name", "")}
                            for n, d in self.designs.items()]}

    def get(self, name: str) -> Dict[str, Any]:
        if name not in self.designs:
            known = ", ".join(self.designs) or "none yet"
            raise WorkspaceError("no design named %r (designs: %s)" % (name, known))
        return self.designs[name]

    def request(self, name: str, cmd: Optional[str] = None, format: bool = False, **fields: Any) -> Dict[str, Any]:
        """The design as an engine request (``cmd`` and extra fields added)."""
        d = self.get(name)
        req: Dict[str, Any] = {}
        if format:
            req["format"] = "polartrace-request"
        if cmd:
            req["cmd"] = cmd
        for k in DESIGN_FIELDS + ("requirements",):
            if d.get(k) is not None:
                req[k] = copy.deepcopy(d[k])
        req.update(fields)
        return req

    def create(self, name: str, prescription: Dict[str, Any], wl: float = 0.5876, wavelengths: Optional[List[float]] = None,
               source: Optional[Dict[str, Any]] = None, polarization: Optional[Dict[str, Any]] = None,
               requirements: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        """A design from a prescription you give (materials may use shorthand, see :func:`material`)."""
        p = copy.deepcopy(prescription)
        p["ambient"] = material(p.get("ambient", "AIR"))
        for r in p.get("rows", []):
            if "material" in r:
                r["material"] = material(r["material"])
        if source is None:
            r0 = (p.get("rows") or [{}])[0]
            radius = r0.get("semi_diameter") or 1.0
            source = {"kind": "collimated", "radius": radius, "fields": [[0.0, 0.0]], "pattern": "grid", "n": 7}
        d = {"prescription": p, "wl": wl, "wavelengths": wavelengths or [wl], "source": source,
             "polarization": polarization, "requirements": requirements}
        return self._put(name, d, record=False)

    def new(self, name: str, kind: str = "achromat", efl: float = 100.0, fno: float = 5.0, field_deg: float = 1.0,
            requirements: Optional[List[Dict[str, Any]]] = None, **options: Any) -> Dict[str, Any]:
        """A starting design from the engine's ``design_start`` (kinds: singlet, achromat, triplet,
        paraboloid; ``crown``/``flint`` pick glasses), already optimized for RMS spot at fixed f."""
        if kind not in DESIGN_KINDS:
            raise WorkspaceError("kind must be one of %s" % ", ".join(DESIGN_KINDS))
        s = self.engine.design_start(kind=kind, efl=efl, fno=fno, field_deg=field_deg, **options)
        d = {k: s[k] for k in ("prescription", "wl", "wavelengths", "source")}
        d["requirements"] = requirements
        out = self._put(name, d, record=False)
        out["notes"] = s.get("notes", [])
        return out

    def copy(self, name: str, new_name: str) -> Dict[str, Any]:
        """Duplicate a design (to try a variant and ``compare`` them)."""
        return self._put(new_name, copy.deepcopy(self.get(name)), record=False)

    def delete(self, name: str) -> Dict[str, Any]:
        self.get(name)
        del self.designs[name]
        self.history.pop(name, None)
        return {"deleted": name}

    def show(self, name: str) -> Dict[str, Any]:
        """The design in brief: one line per row, plus its beam, wavelengths and requirements."""
        d = self.get(name)
        p = d["prescription"]
        rows = []
        for i, r in enumerate(p["rows"]):
            line: Dict[str, Any] = {"row": i}
            if r.get("name"):
                line["name"] = r["name"]
            line["radius"] = _num(r.get("radius"))
            line["thickness"] = _num(r.get("thickness"))
            line["material"] = material_label(r.get("material"))
            if r.get("semi_diameter") is not None:
                line["semi_diameter"] = _num(r["semi_diameter"])
            if r.get("conic"):
                line["conic"] = _num(r["conic"])
            if any(r.get("asphere") or []):
                line["asphere"] = [_num(a) for a in r["asphere"]]
            if r.get("mirror"):
                line["mirror"] = True
            items = (r.get("coating") or {}).get("items") or []
            if items:
                line["coating"] = (r["coating"].get("name") or "") + " (%d items)" % len(items)
            extras = [k for k in ("kind", "aperture", "decenter", "tilt", "follow", "global", "grating", "crystal", "stress",
                                  "scatter", "depolarizer", "deformation", "surface_mode", "array", "thermal_gradient")
                      if r.get(k) not in (None, "", [], {}, "standard", "None", [0.0, 0.0], [0.0, 0.0, 0.0], [0, 0], [0, 0, 0])]
            if extras:
                line["also"] = extras
            rows.append(line)
        src = d.get("source") or {}
        brief_src = {k: src[k] for k in ("kind", "radius", "fields", "aim", "n", "pattern") if k in src}
        return {"name": name, "title": p.get("name", ""), "stop": p.get("stop"), "ambient": material_label(p.get("ambient")),
                "rows": rows, "wl": d.get("wl"), "wavelengths": d.get("wavelengths"), "source": compact(brief_src),
                "polarization": d.get("polarization"), "requirements": d.get("requirements")}

    def edit(self, name: str, ops: List[Dict[str, Any]]) -> Dict[str, Any]:
        """Apply edit operations in order, all or nothing. Each is one of

        * ``{"op": "set", "row": i, "field": f, "value": v}`` (any row field; ``"curvature"``
          sets the radius to 1/v; ``"material"`` takes shorthand; value ``null`` removes the field);
        * ``{"op": "insert", "at": i, "row": {...}}`` (the new row becomes row i);
        * ``{"op": "delete", "row": i}``;
        * ``{"op": "setting", "field": f, "value": v}`` for f in wl, wavelengths, source,
          polarization, requirements, stop, name, ambient.

        The engine checks the result; if it refuses, nothing changes. Inserting or deleting
        rows renumbers the rows after it and the stop (requirements and variables you keep
        elsewhere are not renumbered).
        """
        d = copy.deepcopy(self.get(name))
        p = d["prescription"]
        rows = p["rows"]
        if not isinstance(ops, list) or not ops:
            raise WorkspaceError("ops must be a non-empty list of edit operations")
        for n, op in enumerate(ops):
            kind = op.get("op")
            try:
                if kind == "set":
                    r = rows[self._row(rows, op)]
                    field, value = op["field"], op.get("value")
                    if field == "curvature":
                        field, value = "radius", (None if not value else 1.0 / float(value))
                    elif field == "material" and value is not None:
                        value = material(value)
                    if value is None and field != "radius" and field != "semi_diameter":
                        r.pop(field, None)
                    else:
                        r[field] = value
                elif kind == "insert":
                    at = int(op["at"])
                    if not 0 <= at <= len(rows):
                        raise WorkspaceError("insert position %d is outside 0..%d" % (at, len(rows)))
                    new = dict(op["row"])
                    new.setdefault("radius", None)
                    new.setdefault("thickness", 0.0)
                    new["material"] = material(new.get("material", "AIR"))
                    rows.insert(at, new)
                    if p.get("stop") is not None and p["stop"] >= at:
                        p["stop"] += 1
                elif kind == "delete":
                    i = self._row(rows, op)
                    if i == len(rows) - 1:
                        raise WorkspaceError("the last row is the image plane and cannot be deleted")
                    rows.pop(i)
                    if p.get("stop") is not None:
                        if p["stop"] == i:
                            p["stop"] = None
                        elif p["stop"] > i:
                            p["stop"] -= 1
                elif kind == "setting":
                    field, value = op["field"], op.get("value")
                    if field not in _SETTINGS:
                        raise WorkspaceError("setting must be one of %s" % ", ".join(_SETTINGS))
                    if field in ("stop", "name"):
                        p[field] = value
                    elif field == "ambient":
                        p["ambient"] = material(value)
                    else:
                        d[field] = value
                else:
                    raise WorkspaceError("op must be set, insert, delete or setting")
            except (KeyError, TypeError, ValueError) as e:
                if isinstance(e, WorkspaceError):
                    raise WorkspaceError("edit %d: %s" % (n + 1, e)) from None
                raise WorkspaceError("edit %d (%s) is malformed: %s" % (n + 1, json.dumps(op), e)) from None
        return self._put(name, d, record=True)

    @staticmethod
    def _row(rows: List[Dict[str, Any]], op: Dict[str, Any]) -> int:
        i = int(op["row"])
        if not 0 <= i < len(rows):
            raise WorkspaceError("row %d does not exist (rows 0..%d)" % (i, len(rows) - 1))
        return i

    def undo(self, name: str) -> Dict[str, Any]:
        """Go back to the design before the last edit or optimization."""
        self.get(name)
        h = self.history.get(name) or []
        if not h:
            raise WorkspaceError("nothing to undo for %r" % name)
        self.designs[name] = h.pop()
        self._autosave(name)
        return {"undone": name, "now": self.headline(name), "undo_left": len(h)}

    def _put(self, name: str, d: Dict[str, Any], record: bool) -> Dict[str, Any]:
        """Check a design with the engine, then keep it (the previous one goes to history)."""
        if not isinstance(name, str) or not name or "/" in name or "\\" in name:
            raise WorkspaceError("a design name is a non-empty string without slashes")
        if not isinstance(d.get("prescription"), dict) or not d["prescription"].get("rows"):
            raise WorkspaceError("a design needs a prescription with rows")
        d.setdefault("wl", 0.5876)
        if not d.get("wavelengths"):
            d["wavelengths"] = [d["wl"]]
        req = {k: d[k] for k in DESIGN_FIELDS if d.get(k) is not None}
        try:
            self.engine.call(dict(req, cmd="first_order"))
        except PolartraceError as e:
            raise WorkspaceError("the engine refused the design, nothing changed: %s" % e) from None
        if record and name in self.designs:
            self.history.setdefault(name, []).append(self.designs[name])
            del self.history[name][:-50]
        self.designs[name] = d
        self._autosave(name)
        return {"design": name, "now": self.headline(name)}

    def _autosave(self, name: str) -> None:
        if self.autosave:
            self.save(name)

    # ── analysis ──
    def headline(self, name: str) -> Dict[str, Any]:
        """The few numbers that say how a design is doing, and its requirements' pass/fail count."""
        d = self.get(name)
        try:
            m = self.engine.call(self.request(name, cmd="metrics"))
        except PolartraceError as e:
            return {"error": str(e)}
        out = {k: _num(m["metrics"].get(k), 5) for k in HEADLINE if k in m["metrics"]}
        if d.get("requirements"):
            out["requirements_passed"] = "%d/%d" % (m.get("passed", 0), m.get("passed", 0) + m.get("failed", 0))
            failing = [r.get("label") or r.get("metric") for r in m.get("requirements", []) if not r.get("pass")]
            if failing:
                out["failing"] = failing
        return out

    def evaluate(self, name: str, requirements: Optional[List[Dict[str, Any]]] = None, polarization: Any = None,
                 wavefront: bool = False, review: bool = False) -> Dict[str, Any]:
        """Every metric, each requirement checked (the design's own unless ``requirements`` is given),
        and with ``review`` the engine's design review (findings ranked by severity)."""
        extra: Dict[str, Any] = {}
        if requirements is not None:
            extra["requirements"] = requirements
        if polarization is not None:
            extra["polarization"] = polarization
        if wavefront:
            extra["wavefront"] = True
        m = self.engine.call(self.request(name, cmd="metrics", **extra))
        out: Dict[str, Any] = {"design": name, "metrics": {k: _num(v, 5) for k, v in m["metrics"].items()}}
        if m.get("requirements"):
            out["requirements"] = [{k: _num(r[k], 5) if isinstance(r.get(k), float) else r[k]
                                    for k in ("label", "metric", "target", "value", "margin", "pass") if k in r}
                                   for r in m["requirements"]]
            out["passed"], out["failed"] = m.get("passed"), m.get("failed")
        if review:
            r = self.engine.call(self.request(name, cmd="design_review"))
            out["review"] = [{k: f[k] for k in ("severity", "title", "detail") if k in f} for f in r.get("findings", [])]
        return out

    def compare(self, a: str, b: str, requirements: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        """Metric by metric, design ``b`` against design ``a`` (same beam: ``a``'s)."""
        req = self.request(a, cmd="compare", a=self.get(a)["prescription"], b=self.get(b)["prescription"])
        req.pop("prescription", None)
        if requirements is not None:
            req["requirements"] = requirements
        return compact(self.engine.call(req), max_items=40)

    def run(self, cmd: str, name: Optional[str] = None, fields: Optional[Dict[str, Any]] = None, detail: str = "brief",
            save_to: Optional[str] = None) -> Any:
        """Any engine command. With ``name``, the design's fields are filled in (fields you give win).
        ``detail``: ``"brief"`` (compacted) or ``"full"``. ``save_to``: write the full answer to that
        JSON file and return the brief one; for an export (``cad_export``, ``export_zmx``) a name ending
        in anything but ``.json`` (``lens.step``, ``parts.3mf``, ``lens.zmx``) gets the file itself."""
        if not isinstance(cmd, str) or not cmd:
            raise WorkspaceError("cmd is the engine command's name, e.g. 'spots' (see help)")
        req = self.request(name) if name else {}
        if cmd not in ("metrics", "compare", "report"):
            req.pop("requirements", None)
        req.update(fields or {})
        req["cmd"] = cmd
        out = self.engine.call(req)
        result: Any = out
        if save_to:
            f = self.path(save_to)
            f.parent.mkdir(parents=True, exist_ok=True)
            # an export (cad_export, export_zmx) saved under a file name other than .json: write the file itself
            if f.suffix.lower() != ".json" and isinstance(out, dict) and "error" not in out and (isinstance(out.get("text"), str) or isinstance(out.get("data"), str)):
                from ..report import write_file
                write_file(out, str(f))
            else:
                f.write_text(json.dumps(out), encoding="utf-8")
        if detail != "full":
            result = compact(out)
        if save_to:
            result = {"saved": str(self.path(save_to)), "result": result}
        return result

    # ── design steps ──
    def optimize(self, name: str, variables: List[Dict[str, Any]], operands: Optional[Dict[str, Any]] = None,
                 max_iter: int = 30, method: str = "local", apply: bool = True, algorithm: Optional[str] = None,
                 **options: Any) -> Dict[str, Any]:
        """Run the optimizer (``method="global"``: several starts or, with ``strategy`` ``"differential_evolution"``,
        ``"gorilla"``, ``"cma_es"``, ``"particle_swarm"``, ``"simulated_annealing"`` or ``"basin_hopping"``, a population
        search; an optional ``glass`` search) and, with ``apply``, write the result into the
        design (undo restores it).

        ``algorithm``: ``"dls"`` (damped least squares, the default), ``"trust_region"`` (dogleg; often
        fewer evaluations, better at bounds) or ``"nelder_mead"`` (no derivatives; for noisy or kinked merits).
        With ``method="global"`` it is the local polish of every start.

        ``variables``: ``[{row, param, min?, max?, term?, layer?}]``, param one of curvature, thickness,
        conic, a4 … a20, curvature_x and conic_x (biconic), tilt, decenter, zernike, qcon, poly, layer_nm, crystal_euler.
        ``operands``: e.g. ``{"spot_weight": 1, "efl": {"value": 100, "weight": 5000}}``; least thicknesses
        ``min_center_glass``, ``min_edge_glass``, ``min_center_air``, ``min_edge_air`` ({value (mm), weight}); ``field_weights`` and
        ``wavelength_weights`` (see help("optimization")).
        ``backend="gpu"`` / ``precision="qf128"`` (in ``options``): trace the merit with the batch tracer, on the GPU
        or the CPU, at f32, df64, f64, qf128 or dd (plane, conic and even-asphere rows; polarization operands through isotropic coatings).
        Without either, the CPU batch tracer in f64 is used when it gives the full tracer's answer at the start (else the full
        tracer); ``backend="full"`` forces the full tracer.
        """
        if method not in ("local", "global"):
            raise WorkspaceError("method is 'local' or 'global'")
        if not variables:
            raise WorkspaceError("give at least one variable, e.g. {\"row\": 0, \"param\": \"curvature\"}")
        cmd = "optimize" if method == "local" else "global_optimize"
        before = self.headline(name)
        operands = copy.deepcopy(operands or {"spot_weight": 1})
        self._fill_custom(name, operands)
        if algorithm is not None:
            options["algorithm"] = algorithm
        req = self.request(name, cmd=cmd, variables=variables, operands=operands, max_iter=max_iter, **options)
        req.pop("requirements", None)
        o = self.engine.call(req)
        warnings = ["custom operand %d (%s, path %r) gave no value: its command failed or the path matched nothing, so it only adds a "
                    "constant penalty. Try run_command with the same request and check the path." % (k + 1, c["cmd"].get("cmd"), c.get("path"))
                    for k, (c, v) in enumerate(zip(operands.get("custom") or [], (o.get("start") or {}).get("custom") or [])) if v is None]
        warnings += [w for w in o.get("warnings") or [] if not w.startswith("custom operand")]
        out: Dict[str, Any] = {"design": name, "method": method, "merit_start": _num(o.get("merit_start")), "merit": _num(o.get("merit")),
                               "converged": o.get("converged"), "iterations": o.get("iterations"),
                               "algorithm": o.get("algorithm"), "evaluations": o.get("evaluations"),
                               **{k: o[k] for k in ("backend", "precision") if o.get(k)},
                               "variables": [{k: _num(v[k]) if isinstance(v[k], float) else v[k] for k in v} for v in o.get("variables", [])]}
        for k in ("start", "now"):
            if isinstance(o.get(k), dict):
                out["operands_" + k] = {key: _num(val, 5) for key, val in o[k].items() if val not in (None, [])}
        if o.get("glass"):
            out["glass"] = compact(o["glass"])
        if warnings:
            out["warnings"] = warnings
        if not apply:
            out["applied"] = False
            out["note"] = "apply=false: the design is unchanged"
            return out
        if any(v.get("config") is not None for v in variables) or options.get("configs"):
            out["applied"] = False
            out["note"] = "multi-configuration results are not applied: copy the values you want with edit"
            return out
        d = copy.deepcopy(self.get(name))
        got = o.get("variables", [])
        if len(got) != len(variables) or any((g.get("row"), g.get("param")) != (v.get("row"), v.get("param")) for g, v in zip(got, variables)):
            raise WorkspaceError("the optimizer's variables do not match the request; nothing applied")
        for v, g in zip(variables, got):
            apply_variable(d["prescription"], v, g["value"])
        glass_note = []
        for gl in o.get("glass") or []:
            if gl.get("kept") and gl.get("ranked"):
                best = gl.get("name") or gl["ranked"][0]["name"]
                mat = gl.get("material")
                if mat is None:
                    cand = next((c for c in options.get("glass", {}).get("candidates", []) if c.get("name") == best), None)
                    mat = cand and cand.get("material")
                if mat is not None:
                    d["prescription"]["rows"][gl["row"]]["material"] = material(mat)
                    glass_note.append("row %d → %s" % (gl["row"], best))
        r = self._put(name, d, record=True)
        out["applied"] = True
        if glass_note:
            out["glass_applied"] = glass_note
        out["before"], out["after"] = before, r["now"]
        return out

    def _fill_custom(self, name: str, operands: Dict[str, Any]) -> None:
        """Give a custom operand's command the design's beam, wavelengths and polarization (fields the operand
        sets itself win). The engine also passes the request's own, which are the same here."""
        d = self.get(name)
        for c in operands.get("custom") or []:
            if isinstance(c, dict) and isinstance(c.get("cmd"), dict):
                for k in ("source", "wavelengths", "polarization"):
                    if d.get(k) is not None and k not in c["cmd"]:
                        c["cmd"][k] = copy.deepcopy(d[k])

    def tolerance(self, name: str, tolerances: Optional[Dict[str, Any]] = None, monte_carlo: Optional[Dict[str, Any]] = None,
                  top: int = 8, **options: Any) -> Dict[str, Any]:
        """Sensitivity and Monte Carlo tolerancing, summarized: the criterion's nominal value, the RSS
        estimate, the ``top`` worst single tolerances and the Monte Carlo percentiles."""
        req = self.request(name, cmd="tolerance", **options)
        req.pop("requirements", None)
        if tolerances is not None:
            req["tolerances"] = tolerances
        if monte_carlo is not None:
            req["monte_carlo"] = monte_carlo
        t = self.engine.call(req)
        worst = [{"row": p.get("row"), "surface": p.get("name"), "kind": p.get("kind"), "tolerance": _num(p.get("tolerance")),
                  "worst_rise": _num(p.get("worst"), 4), **({"rows": p["rows"]} if p.get("rows") else {})} for p in t.get("perturbations", [])[:top]]
        out = {"design": name, "criterion": t.get("criterion"), "compensator": t.get("compensator"),
               "nominal": _num(t.get("nominal"), 5), "rss_rise": _num(t.get("rss"), 5), "estimated": _num(t.get("estimated"), 5),
               "tolerances": t.get("tolerances"), "worst": worst, "perturbations_in_all": len(t.get("perturbations", []))}
        if t.get("warnings"):
            out["warnings"] = t["warnings"]
        mc = t.get("monte_carlo")
        if isinstance(mc, dict):
            out["monte_carlo"] = {k: _num(mc[k], 5) for k in ("trials", "mean", "std", "p50", "p90", "p98", "max", "lost") if k in mc}
            if t.get("criterion") in ("mtf", "transmission_mean"):  # a fall is worse: 90 % of builds are above p10
                out["monte_carlo"]["p10"] = _num((mc.get("metrics") or {}).get(t["criterion"], {}).get("p10"), 5)
        return out

    def report(self, name: str, path: Optional[str] = None, title: Optional[str] = None, sections: Optional[List[str]] = None) -> Dict[str, Any]:
        """A printable HTML report of the design (layout, prescription, spots, MTF, …)."""
        req = self.request(name, cmd="report", title=title or self.get(name)["prescription"].get("name") or name)
        if sections:
            req["sections"] = sections
        html = self.engine.call(req)["html"]
        f = self.path(path or "%s.html" % name)
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_text(html, encoding="utf-8")
        return {"saved": str(f), "bytes": len(html.encode("utf-8"))}
