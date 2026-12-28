"""An MCP server for Polartrace: the engine as tools for AI agents.

Run it with ``python -m polartrace.mcp`` (or the ``polartrace-mcp`` script).
It speaks the Model Context Protocol over stdio (JSON-RPC 2.0, one message
per line) using only the standard library, so any MCP client (Claude Code,
Claude Desktop, IDE agents…) can drive the engine without reading the
repository. See docs/agents/README.md for the client set-up.

Options: ``--root DIR`` (the only directory the tools read and write; default
the current directory), ``--autosave`` (write ``<root>/<design>.request.json``
after every change), ``--backend auto|native|process``, ``--binary PATH``.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
import traceback
from typing import Any, Callable, Dict, List, Optional

from .. import __version__
from ..engine import Engine, PolartraceError
from .help import help_text
from .workspace import DESIGN_KINDS, Workspace, WorkspaceError

PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")

INSTRUCTIONS = """Polartrace: polarization ray tracing and lens design. Units: mm, µm (wavelength), degrees; rows are numbered from 0; the last row is the image plane.
Designs live in the server by name: create one (new_design from a spec, create_design from a prescription, load_design from a file), then show / edit / evaluate / optimize / tolerance it. Every change is checked by the engine and can be undone; optimize writes its result into the design.
Put the job's spec into the design as requirements (evaluate checks them every time). Answers are compacted: pass save_to to keep a full answer in a file.
Any of the engine's ~80 commands (spots, mtf, ghosts, jones_pupil, coating_scan, pol_synth, …) runs through run_command. Read help() first, then only the sections you need: help('playbook') is the lens-design procedure, help('<command>') documents one command."""

REQ_SCHEMA = {"type": "array", "description": "Requirements, e.g. [{\"metric\":\"efl_mm\",\"min\":99,\"max\":101}, {\"metric\":\"max_rms_spot_um\",\"op\":\"<\",\"value\":5}]. Metric names: help('metrics-requirements').",
              "items": {"type": "object"}}
NAME = {"type": "string", "description": "The design's name in this workspace."}


def _tool(name: str, description: str, properties: Dict[str, Any], required: List[str]) -> Dict[str, Any]:
    return {"name": name, "description": description,
            "inputSchema": {"type": "object", "properties": properties, "required": required, "additionalProperties": False}}


TOOLS = [
    _tool("help", "The Polartrace reference, a section at a time. No topic: the index. A topic: a section (e.g. 'optimization', 'p-prescription', 'gotchas'), "
          "'playbook' or 'playbook/<section>' (the lens-design procedure), or a command name (e.g. 'mtf') for its documentation.",
          {"topic": {"type": "string"}}, []),
    _tool("list_designs", "The designs in this workspace.", {}, []),
    _tool("new_design", "Start a design from a specification: the engine picks glasses and powers and optimizes for RMS spot at the given focal length. "
          "Kinds: " + ", ".join(DESIGN_KINDS) + ". Returns the headline metrics and the engine's notes.",
          {"name": NAME, "kind": {"type": "string", "enum": list(DESIGN_KINDS)}, "efl": {"type": "number", "description": "focal length, mm"},
           "fno": {"type": "number", "description": "f-number"}, "field_deg": {"type": "number", "description": "half field of view, degrees"},
           "crown": {"type": "string", "description": "optional crown glass name"}, "flint": {"type": "string", "description": "optional flint glass name"},
           "requirements": REQ_SCHEMA}, ["name", "kind", "efl", "fno", "field_deg"]),
    _tool("create_design", "A design from a prescription you write: {name?, rows:[{radius (null=flat), thickness, material, semi_diameter?, …}], stop?}. "
          "Materials may be a catalog name ('N-BK7'), a refractiveindex.info page ('main/SiO2/Malitson'), a number (constant index) or a material object. "
          "Last row = image plane (radius null, thickness 0). See help('p-prescription'), help('r-row'), help('s-source').",
          {"name": NAME, "prescription": {"type": "object"}, "wl": {"type": "number", "description": "primary wavelength, µm (default 0.5876)"},
           "wavelengths": {"type": "array", "items": {"type": "number"}}, "source": {"type": "object"}, "polarization": {"type": "object"},
           "requirements": REQ_SCHEMA}, ["name", "prescription"]),
    _tool("load_design", "Read a design file into the workspace: a request .json, a workbench .ptdesign.json, a .jsonl batch or a Zemax .zmx. Paths are relative to the workspace directory.",
          {"name": NAME, "path": {"type": "string"}}, ["name", "path"]),
    _tool("save_design", "Write a design as one request JSON file (default <name>.request.json) that the Polartrace workbench, `pt report` and the Python package open.",
          {"name": NAME, "path": {"type": "string"}}, ["name"]),
    _tool("show_design", "The design in brief: one line per row (radius, thickness, material, semi-diameter, anything unusual), the beam, wavelengths and requirements.",
          {"name": NAME}, ["name"]),
    _tool("edit_design", "Change a design with a list of operations, applied all-or-nothing and checked by the engine (undo reverts): "
          "{op:'set', row, field, value} (any row field; field 'curvature' sets radius=1/value; null removes the field), {op:'insert', at, row:{…}}, {op:'delete', row}, "
          "{op:'setting', field: wl|wavelengths|source|polarization|requirements|stop|name|ambient, value}. Returns the headline metrics after the change.",
          {"name": NAME, "ops": {"type": "array", "items": {"type": "object"}}}, ["name", "ops"]),
    _tool("undo", "Restore the design as it was before the last edit or optimization.", {"name": NAME}, ["name"]),
    _tool("copy_design", "Duplicate a design, to try a variant and compare the two.", {"name": NAME, "new_name": {"type": "string"}}, ["name", "new_name"]),
    _tool("evaluate", "Every metric of the design (focal lengths, f-number, track, RMS spots, distortion, transmission, …) and each requirement's pass/fail and margin. "
          "review=true adds the engine's design review (ranked findings with advice). polarization (true or a Jones/Stokes state) adds retardance and diattenuation.",
          {"name": NAME, "requirements": REQ_SCHEMA, "polarization": {}, "wavefront": {"type": "boolean"}, "review": {"type": "boolean"}}, ["name"]),
    _tool("compare_designs", "Metric by metric, design b against design a, with requirements checked for both.",
          {"a": {"type": "string"}, "b": {"type": "string"}, "requirements": REQ_SCHEMA}, ["a", "b"]),
    _tool("optimize", "Local optimization (method 'global': several starts, or options.strategy 'differential_evolution', 'gorilla', 'cma_es', 'particle_swarm', 'simulated_annealing' or 'basin_hopping'; optional glass search) and, unless apply=false, the result written into the design (undo reverts). "
          "algorithm: 'dls' (damped least squares, default), 'trust_region' (dogleg: fewer evaluations, good with bounds), 'nelder_mead' (no derivatives: noisy or kinked merits); with method 'global' it polishes each start. "
          "variables: [{row, param, min?, max?, term?, layer?}], param: curvature thickness conic a4…a20 curvature_x conic_x tilt decenter zernike qcon poly layer_nm crystal_euler. "
          "operands: e.g. {spot_weight:1, efl:{value:100, weight:5000}, track_max:{value:120, weight:10}, min_center_glass / min_edge_glass / min_center_air / min_edge_air:{value (mm), weight:100}, field_weights:[…], wavelength_weights:[…]}; residuals are in µm for spots, mm for lengths, so weight ≈ (µm of spot you accept)/(tolerated error). "
          "options: extra fields (jacobian:'central', starts, seed, strategy, population, generations, glass:{rows, candidates:[{name, material}], passes}, ignore_apertures, backend:'gpu'|'cpu' and precision:'f32'|'df64'|'f64'|'qf128'|'dd' to trace the merit with the batch tracer: plane/conic/asphere rows, isotropic coatings…). See help('optimization').",
          {"name": NAME, "variables": {"type": "array", "items": {"type": "object"}}, "operands": {"type": "object"},
           "max_iter": {"type": "integer"}, "method": {"type": "string", "enum": ["local", "global"]}, "apply": {"type": "boolean"},
           "algorithm": {"type": "string", "enum": ["dls", "trust_region", "nelder_mead"]},
           "options": {"type": "object"}}, ["name", "variables"]),
    _tool("tolerance", "Sensitivity and Monte Carlo tolerancing, summarized: nominal criterion, RSS rise, the worst single tolerances and Monte Carlo percentiles. "
          "tolerances: {radius_frac, thickness_mm, decenter_mm, tilt_deg, index, coating_frac, stress_nm_per_cm, element_decenter_mm, element_tilt_deg (whole elements)}; monte_carlo: {trials, seed}; options: criterion (rms_spot_um, rms_spot_worst_um, wavefront_rms_worst_waves, mtf with mtf_nu, retardance_rms_deg, …), compensator, per_row, n. See help('tolerancing').",
          {"name": NAME, "tolerances": {"type": "object"}, "monte_carlo": {"type": "object"}, "top": {"type": "integer"}, "options": {"type": "object"}}, ["name"]),
    _tool("run_command", "Any engine command (spots, mtf, seidel, ghosts, jones_pupil, psf_matrix, coating_scan, material, rii_catalog, pol_synth, nsc_trace, drawing, cad_export, …). "
          "With name, the design's prescription, wavelengths, beam and polarization are filled in; fields add to or override them. "
          "The answer is compacted (long arrays summarized) unless detail='full'; save_to writes the full answer to a JSON file. help('<command>') documents a command's fields.",
          {"cmd": {"type": "string"}, "name": NAME, "fields": {"type": "object"}, "detail": {"type": "string", "enum": ["brief", "full"]},
           "save_to": {"type": "string"}}, ["cmd"]),
    _tool("write_report", "A printable HTML design report (summary, layout, prescription, spots, MTF, aberrations, …) written to a file (default <name>.html).",
          {"name": NAME, "path": {"type": "string"}, "title": {"type": "string"}, "sections": {"type": "array", "items": {"type": "string"}}}, ["name"]),
]


def _handlers(ws: Workspace) -> Dict[str, Callable[..., Any]]:
    def new_design(name, kind, efl, fno, field_deg, requirements=None, crown=None, flint=None):
        opts = {k: v for k, v in (("crown", crown), ("flint", flint)) if v}
        return ws.new(name, kind=kind, efl=efl, fno=fno, field_deg=field_deg, requirements=requirements, **opts)

    return {
        "help": lambda topic="": help_text(topic),
        "list_designs": ws.list,
        "new_design": new_design,
        "create_design": lambda name, prescription, wl=0.5876, wavelengths=None, source=None, polarization=None, requirements=None:
            ws.create(name, prescription, wl=wl, wavelengths=wavelengths, source=source, polarization=polarization, requirements=requirements),
        "load_design": ws.load,
        "save_design": lambda name, path=None: ws.save(name, path),
        "show_design": ws.show,
        "edit_design": ws.edit,
        "undo": ws.undo,
        "copy_design": ws.copy,
        "evaluate": ws.evaluate,
        "compare_designs": ws.compare,
        "optimize": lambda name, variables, operands=None, max_iter=30, method="local", apply=True, algorithm=None, options=None:
            ws.optimize(name, variables, operands, max_iter=max_iter, method=method, apply=apply, algorithm=algorithm, **(options or {})),
        "tolerance": lambda name, tolerances=None, monte_carlo=None, top=8, options=None:
            ws.tolerance(name, tolerances, monte_carlo, top=top, **(options or {})),
        "run_command": ws.run,
        "write_report": ws.report,
    }


class Server:
    """The protocol: initialize, ping, tools/list, tools/call."""

    def __init__(self, workspace: Workspace):
        self.ws = workspace
        self.handlers = _handlers(workspace)

    def handle(self, msg: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        """The reply to one JSON-RPC message (None for a notification)."""
        method, mid = msg.get("method"), msg.get("id")
        if mid is None:  # notifications (initialized, cancelled, …) need no reply
            return None
        try:
            if method == "initialize":
                asked = (msg.get("params") or {}).get("protocolVersion")
                result: Any = {"protocolVersion": asked if asked in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0],
                               "capabilities": {"tools": {"listChanged": False}},
                               "serverInfo": {"name": "polartrace", "version": __version__},
                               "instructions": INSTRUCTIONS}
            elif method == "ping":
                result = {}
            elif method == "tools/list":
                result = {"tools": TOOLS}
            elif method == "tools/call":
                result = self.call_tool((msg.get("params") or {}).get("name"), (msg.get("params") or {}).get("arguments") or {})
            else:
                return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32601, "message": "method not found: %s" % method}}
        except Exception as e:  # a bug here must not take the server down
            return {"jsonrpc": "2.0", "id": mid, "error": {"code": -32603, "message": "%s: %s" % (type(e).__name__, e)}}
        return {"jsonrpc": "2.0", "id": mid, "result": result}

    def call_tool(self, name: Any, args: Dict[str, Any]) -> Dict[str, Any]:
        h = self.handlers.get(name)
        if h is None:
            return _text("unknown tool %r; tools: %s" % (name, ", ".join(self.handlers)), error=True)
        try:
            out = h(**args)
        except TypeError as e:
            return _text("bad arguments for %s: %s (the tool's input schema lists its arguments)" % (name, re.sub(r"^[\w.<>]+\(\) ", "", str(e))), error=True)
        except (WorkspaceError, PolartraceError, FileNotFoundError, ValueError, KeyError, IndexError) as e:
            return _text("%s: %s" % (type(e).__name__, e), error=True)
        except Exception as e:
            traceback.print_exc(file=sys.stderr)
            return _text("internal error in %s: %s: %s" % (name, type(e).__name__, e), error=True)
        return _text(out if isinstance(out, str) else json.dumps(out, ensure_ascii=False, separators=(",", ":")))


def _text(text: str, error: bool = False) -> Dict[str, Any]:
    return {"content": [{"type": "text", "text": text}], "isError": error}


def serve(server: Server, stdin=None, stdout=None) -> None:
    """Answer JSON-RPC messages, one per line, until stdin closes."""
    stdin = stdin or sys.stdin
    stdout = stdout or sys.stdout
    for line in stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except json.JSONDecodeError as e:
            reply: Any = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "parse error: %s" % e}}
        else:
            if isinstance(msg, list):  # a batch (older protocol versions)
                reply = [r for r in (server.handle(m) for m in msg if isinstance(m, dict)) if r is not None] or None
            elif isinstance(msg, dict):
                reply = server.handle(msg)
            else:
                reply = {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "invalid request"}}
        if reply is not None:
            stdout.write(json.dumps(reply, ensure_ascii=False) + "\n")
            stdout.flush()


def main(argv: Optional[List[str]] = None) -> None:
    ap = argparse.ArgumentParser(prog="polartrace-mcp", description="Polartrace MCP server (stdio).")
    ap.add_argument("--root", default=".", help="the directory the tools may read and write (default: current directory)")
    ap.add_argument("--autosave", action="store_true", help="write <root>/<design>.request.json after every change")
    ap.add_argument("--backend", default="auto", choices=["auto", "native", "process"])
    ap.add_argument("--binary", default=None, help="path of the pt executable (process back end)")
    a = ap.parse_args(argv)
    engine = Engine(binary=a.binary, backend=a.backend)
    print("polartrace MCP server %s (%s engine), workspace %s" % (__version__, engine.backend, a.root), file=sys.stderr)
    try:
        serve(Server(Workspace(engine, root=a.root, autosave=a.autosave)))
    finally:
        engine.close()


if __name__ == "__main__":
    main()
