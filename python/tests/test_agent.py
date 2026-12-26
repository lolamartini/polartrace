"""Tests of the agent layer: compaction, help, the workspace and the MCP server."""
import json
import subprocess
import sys
from pathlib import Path

import pytest

from polartrace.agent import Workspace, WorkspaceError, compact, help_text, material
from polartrace.agent.mcp_server import TOOLS, Server

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture(scope="module")
def ws(tmp_path_factory):
    w = Workspace(root=str(tmp_path_factory.mktemp("ws")))
    yield w
    w.engine.close()


def test_bundled_docs_match_the_originals():
    """python/polartrace/agent/docs holds copies; run tools/sync_agent_docs.py after editing docs/."""
    pairs = {"docs/agent-spec.md": "agent-spec.md", "docs/agents/lens-design-playbook.md": "lens-design-playbook.md"}
    for src, name in pairs.items():
        bundled = ROOT / "python/polartrace/agent/docs" / name
        assert bundled.read_text(encoding="utf-8") == (ROOT / src).read_text(encoding="utf-8"), \
            "%s is out of date: run python3 tools/sync_agent_docs.py" % bundled


def test_compact_keeps_scalars_and_summarises_arrays():
    big = {"rays": [{"points": [[0.1234567, 2.0, 3.0]] * 50, "status": "ok"}] * 20, "html": "<p>" * 500, "names": ["a"] * 30, "x": 1.23456789}
    c = compact(big)
    assert c["x"] == 1.2346
    assert c["names"] == ["a"] * 30
    assert c["rays"][-1].startswith("… 14 more (20 in all)")
    assert c["rays"][0]["points"] == {"array": [50, 3], "min": 0.12346, "max": 3.0, "mean": 1.7078}
    assert "left out" in c["html"]
    assert len(json.dumps(c)) < 1000


def test_material_shorthand():
    assert material("N-BK7") == {"Catalog": {"name": "N-BK7"}}
    assert material("air") == {"Catalog": {"name": "AIR"}}
    assert material("main/SiO2/Malitson") == {"RiiDb": {"page": "main/SiO2/Malitson"}}
    assert material(1.5) == {"Constant": {"n": 1.5, "k": 0.0}}
    with pytest.raises(WorkspaceError):
        material(True)


def test_help_index_sections_and_commands():
    assert "playbook/4-optimize" in help_text()
    assert help_text("optimization").startswith("## Optimization")
    assert "nu_max" in help_text("mtf")
    assert "Glass choice" in help_text("playbook/optimize")
    assert help_text("no-such-thing").startswith("No section")


def test_new_edit_undo(ws):
    out = ws.new("dbl", kind="achromat", efl=100, fno=5, field_deg=1,
                 requirements=[{"metric": "efl_air_mm", "min": 99, "max": 101}])
    assert abs(out["now"]["efl_mm"] - 100) < 0.5 and out["now"]["requirements_passed"] == "1/1"
    r0 = ws.get("dbl")["prescription"]["rows"][0]["radius"]
    out = ws.edit("dbl", [{"op": "set", "row": 0, "field": "curvature", "value": 0.02},
                          {"op": "setting", "field": "wavelengths", "value": [0.55]}])
    assert ws.get("dbl")["prescription"]["rows"][0]["radius"] == pytest.approx(50.0)
    assert ws.get("dbl")["wavelengths"] == [0.55]
    ws.undo("dbl")
    assert ws.get("dbl")["prescription"]["rows"][0]["radius"] == r0
    with pytest.raises(WorkspaceError, match="nothing to undo"):
        ws.undo("dbl")


def test_edits_are_all_or_nothing(ws):
    ws.new("e", kind="singlet", efl=100, fno=8, field_deg=1)
    before = json.dumps(ws.get("e"), sort_keys=True)
    with pytest.raises(WorkspaceError, match="row 9 does not exist"):
        ws.edit("e", [{"op": "set", "row": 0, "field": "thickness", "value": 9}, {"op": "set", "row": 9, "field": "radius", "value": 3}])
    with pytest.raises(WorkspaceError, match="engine refused"):
        ws.edit("e", [{"op": "set", "row": 0, "field": "material", "value": {"Nonsense": {}}}])
    with pytest.raises(WorkspaceError, match="image plane"):
        ws.edit("e", [{"op": "delete", "row": len(ws.get("e")["prescription"]["rows"]) - 1}])
    assert json.dumps(ws.get("e"), sort_keys=True) == before


def test_insert_and_delete_renumber_the_stop(ws):
    ws.new("s", kind="triplet", efl=50, fno=4, field_deg=10)
    stop = ws.get("s")["prescription"]["stop"]
    ws.edit("s", [{"op": "insert", "at": 0, "row": {"radius": None, "thickness": 5.0, "material": "AIR", "name": "dummy"}}])
    assert ws.get("s")["prescription"]["stop"] == stop + 1
    ws.edit("s", [{"op": "delete", "row": 0}])
    assert ws.get("s")["prescription"]["stop"] == stop


def test_optimize_algorithms_are_passed_through(ws):
    ws.new("a", kind="singlet", efl=100, fno=8)
    V = [{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"}]
    for alg in ("dls", "trust_region", "nelder_mead"):
        out = ws.optimize("a", V, {"spot_weight": 1, "efl": {"value": 100, "weight": 100}}, max_iter=5, algorithm=alg, apply=False)
        assert out["algorithm"] == alg and out["evaluations"] > 0
    out = ws.optimize("a", V, max_iter=3, method="global", apply=False, algorithm="trust_region",
                      strategy="differential_evolution", population=6, generations=2, seed=1)
    assert out["merit"] <= out["merit_start"]
    with pytest.raises(Exception):
        ws.optimize("a", V, algorithm="newton")
    # an operand that yields nothing is reported once, by the workspace
    out = ws.optimize("a", V, {"spot_weight": 1, "custom": [{"cmd": {"cmd": "first_order"}, "path": "nope", "value": 1}]}, max_iter=1, apply=False)
    assert len(out["warnings"]) == 1


def test_optimize_writes_the_result_back(ws):
    ws.new("o", kind="achromat", efl=100, fno=5, field_deg=1)
    ws.edit("o", [{"op": "set", "row": 2, "field": "thickness", "value": 90.0}])
    V = [{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"}, {"row": 2, "param": "curvature"},
         {"row": 2, "param": "thickness"}, {"row": 0, "param": "a4"}]
    out = ws.optimize("o", V, {"spot_weight": 1, "efl": {"value": 100, "weight": 5000}}, max_iter=20)
    assert out["applied"]
    rows = ws.get("o")["prescription"]["rows"]
    got = {(v["row"], v["param"]): v["value"] for v in out["variables"]}
    assert 1 / rows[1]["radius"] == pytest.approx(got[(1, "curvature")], rel=1e-5)
    assert rows[2]["thickness"] == pytest.approx(got[(2, "thickness")], rel=1e-5)
    assert rows[0]["asphere"][0] == pytest.approx(got[(0, "a4")], rel=1e-5)
    # the design as written back reproduces what the optimizer reported
    assert out["after"]["efl_mm"] == pytest.approx(out["operands_now"]["efl"], rel=1e-4)
    assert out["after"]["rms_spot_um"] < out["before"]["rms_spot_um"]
    ws.undo("o")
    assert ws.get("o")["prescription"]["rows"][2]["thickness"] == 90.0


def test_glass_search_applies_the_winner(ws):
    ws.new("g", kind="triplet", efl=75, fno=4, field_deg=12)
    V = [{"row": i, "param": "curvature"} for i in range(6)] + [{"row": 5, "param": "thickness", "min": 5}]
    cands = [{"name": n, "material": {"RiiDb": {"page": "specs/SCHOTT-optical/" + n}}} for n in ("N-LAK9", "N-LAK22", "N-SK16")]
    out = ws.optimize("g", V, {"spot_weight": 1, "efl": {"value": 75, "weight": 3000}}, method="global",
                      starts=2, seed=1, glass={"rows": [0], "candidates": cands, "passes": 1})
    kept = [g for g in out["glass"] if g.get("kept")]
    mat = ws.get("g")["prescription"]["rows"][0]["material"]
    if kept:
        assert out["glass_applied"] and mat == {"RiiDb": {"page": "specs/SCHOTT-optical/" + kept[0]["name"]}}
    else:
        assert mat == {"Catalog": {"name": "N-SK16"}}


def test_tolerance_summary(ws):
    ws.new("t", kind="achromat", efl=100, fno=5, field_deg=1)
    t = ws.tolerance("t", {"radius_frac": 0.005, "thickness_mm": 0.05}, {"trials": 20, "seed": 3}, top=3)
    assert t["criterion"] == "rms_spot_um" and len(t["worst"]) == 3
    assert t["monte_carlo"]["trials"] == 20 and t["monte_carlo"]["p90"] >= t["nominal"] * 0.5


def test_thickness_limits_and_higher_aspheres(ws):
    ws.new("thin", kind="achromat", efl=100, fno=5, field_deg=1)
    V = [{"row": 0, "param": "a10"}, {"row": 0, "param": "thickness"}]
    out = ws.optimize("thin", V, {"spot_weight": 0, "min_center_glass": {"value": 12, "weight": 100}}, max_iter=10)
    rows = ws.get("thin")["prescription"]["rows"]
    assert rows[0]["thickness"] == pytest.approx(12, abs=0.05) and len(rows[0]["asphere"]) == 4
    assert {(v["row"], v["param"]) for v in out["variables"]} == {(0, "a10"), (0, "thickness")}


def test_tolerance_of_elements_and_mtf(ws):
    ws.new("te", kind="achromat", efl=100, fno=5, field_deg=1)
    only = {"radius_frac": 0, "thickness_mm": 0, "decenter_mm": 0, "tilt_deg": 0, "index": 0, "coating_frac": 0, "element_tilt_deg": 0.2}
    t = ws.tolerance("te", only, {"trials": 10, "seed": 3}, criterion="mtf", mtf_nu=30)
    assert {w["kind"] for w in t["worst"]} == {"element_tilt_x", "element_tilt_y"}
    assert t["worst"][0]["rows"] == [0, 1, 2]  # the cemented doublet moves as one
    assert 0 < t["monte_carlo"]["p10"] <= t["monte_carlo"]["p50"]
    with pytest.raises(Exception, match="radius_fraction"):
        ws.tolerance("te", {"radius_fraction": 0.1})


def test_run_compacts_and_saves(ws):
    ws.new("r", kind="achromat", efl=100, fno=5, field_deg=1)
    brief = ws.run("trace", "r")
    assert len(json.dumps(brief)) < 5000
    out = ws.run("spots", "r", save_to="out/spots.json")
    full = json.loads(Path(out["saved"]).read_text())
    assert len(full["fields"]) == 3
    with pytest.raises(WorkspaceError, match="outside the workspace"):
        ws.run("spots", "r", save_to="../escape.json")


def test_save_load_round_trip_and_report(ws):
    ws.new("f", kind="achromat", efl=100, fno=5, field_deg=1, requirements=[{"metric": "f_number", "op": "<", "value": 6}])
    saved = ws.save("f")["saved"]
    d = json.loads(Path(saved).read_text())
    assert d["format"] == "polartrace-request" and d["requirements"]
    ws.load("f2", Path(saved).name)
    assert ws.get("f2")["prescription"] == ws.get("f")["prescription"]
    assert ws.get("f2")["requirements"] == ws.get("f")["requirements"]
    rep = ws.report("f")
    assert Path(rep["saved"]).read_text().lstrip().lower().startswith("<!doctype html")


def test_server_tools_are_described():
    names = [t["name"] for t in TOOLS]
    assert len(names) == len(set(names))
    for t in TOOLS:
        assert t["description"] and t["inputSchema"]["type"] == "object"
        assert set(t["inputSchema"]["required"]) <= set(t["inputSchema"]["properties"])
    assert len(json.dumps(TOOLS)) < 12000  # the tool list is read into every agent's context


def test_server_dispatch(ws):
    s = Server(ws)
    init = s.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26"}})
    assert init["result"]["protocolVersion"] == "2025-03-26" and "instructions" in init["result"]
    assert s.handle({"jsonrpc": "2.0", "method": "notifications/initialized"}) is None
    assert s.handle({"jsonrpc": "2.0", "id": 2, "method": "nope"})["error"]["code"] == -32601
    ok = s.handle({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                   "params": {"name": "new_design", "arguments": {"name": "m", "kind": "singlet", "efl": 100, "fno": 8, "field_deg": 1}}})
    assert not ok["result"]["isError"] and json.loads(ok["result"]["content"][0]["text"])["design"] == "m"
    bad = s.handle({"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "show_design", "arguments": {"name": "nope"}}})
    assert bad["result"]["isError"] and "no design named" in bad["result"]["content"][0]["text"]
    bad = s.handle({"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "undo", "arguments": {"name": "m", "x": 1}}})
    assert bad["result"]["isError"] and "unexpected keyword argument 'x'" in bad["result"]["content"][0]["text"]


def test_server_over_stdio(tmp_path):
    msgs = [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "help", "arguments": {"topic": "gotchas"}}}]
    proc = subprocess.run([sys.executable, "-m", "polartrace.mcp", "--root", str(tmp_path)], cwd=str(ROOT / "python"),
                          input="".join(json.dumps(m) + "\n" for m in msgs), capture_output=True, text=True, timeout=120)
    replies = [json.loads(l) for l in proc.stdout.splitlines()]
    assert [r["id"] for r in replies] == [1, 2, 3]
    assert replies[0]["result"]["serverInfo"]["name"] == "polartrace"
    assert len(replies[1]["result"]["tools"]) == len(TOOLS)
    assert "Gotchas" in replies[2]["result"]["content"][0]["text"]


def test_custom_operands_get_the_design_beam(ws):
    ws.new("c", kind="triplet", efl=50, fno=3.5, field_deg=14)
    V = [{"row": i, "param": "curvature"} for i in range(6)]
    dist = {"cmd": {"cmd": "metrics"}, "path": "metrics.distortion_pct", "agg": "maxabs", "op": "max", "value": 0.8, "weight": 30}
    out = ws.optimize("c", V, {"spot_weight": 1, "efl": {"value": 50, "weight": 2000}, "custom": [dist]}, max_iter=30, apply=False)
    assert "warnings" not in out and out["operands_start"]["custom"][0] > 1.0
    assert out["operands_now"]["custom"][0] < out["operands_start"]["custom"][0]
    bad = ws.optimize("c", V[:1], {"custom": [{"cmd": {"cmd": "metrics"}, "path": "no.such", "value": 0, "weight": 1}]}, max_iter=1, apply=False)
    assert "gave no value" in bad["warnings"][0]


def test_create_design_defaults(ws):
    out = ws.create("cd", {"rows": [{"radius": 51.5, "thickness": 5, "material": "N-BK7", "semi_diameter": 10},
                                   {"radius": None, "thickness": 95, "material": "air", "semi_diameter": 10},
                                   {"radius": None, "thickness": 0, "material": "AIR"}]})
    assert ws.get("cd")["prescription"]["ambient"] == {"Catalog": {"name": "AIR"}}
    assert 95 < out["now"]["efl_mm"] < 105
