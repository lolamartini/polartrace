"""Tests of the Python client against the Rust engine (native module and/or target/release/pt)."""
import json
import math

import pytest

import polartrace as pt


BACKENDS = (["native"] if pt.native_module() is not None else []) + ["process"]


@pytest.fixture(scope="module", params=BACKENDS)
def eng(request):
    with pt.Engine(backend=request.param) as e:
        yield e


def test_backends_agree():
    if pt.native_module() is None:
        pytest.skip("native module not built")
    req = {"cmd": "trace", "prescription": achromat(), "wl": 0.5876, "source": pt.collimated(radius=8.0, fields=[[0, 0], [0, 2]], n=5)}
    with pt.Engine(backend="native") as a, pt.Engine(backend="process") as b:
        assert a.backend == "native" and b.backend == "process"
        assert json.dumps(a.call(req), sort_keys=True) == json.dumps(b.call(req), sort_keys=True)


def test_gaussian_beam_and_fibre(eng):
    beam = {"waist": 0.5, "waist_z": -100.0, "start_z": -1.0}
    g = eng.gaussian_beam(prescription=achromat(), wl=1.064, beam=beam)
    im = g["image"]
    f = eng.fiber_coupling(prescription=achromat(), wl=1.064, beam=beam, fiber={"mode_radius": im["waist"][0], "defocus": im["waist_distance"][0]}, n=32)
    assert 0.5 < f["efficiency"] <= f["transmitted"] + 1e-9


def achromat():
    return pt.prescription([
        pt.row(61.47, 6.0, pt.catalog("N-BK7"), 12.7),
        pt.row(-44.64, 2.5, pt.catalog("N-SF11"), 12.7),
        pt.row(-129.94, 95.0, pt.AIR, 12.7),
        pt.row(None, 0.0, pt.AIR)], name="achromat", stop=0)


def test_version(eng):
    assert eng.version().count(".") == 2
    # Cargo.toml is the only place the version is written; the package reads it from there
    assert pt.__version__ == eng.version()


def test_first_order(eng):
    fo = eng.first_order(prescription=achromat(), wl=0.5876)
    assert abs(fo["efl"] - 118.745) < 0.01


def test_error_is_raised(eng):
    with pytest.raises(pt.PolartraceError):
        eng.call({"cmd": "no_such_command"})
    # the process survives an error
    assert eng.version()


def test_pipelined_calls_keep_order(eng):
    lens = achromat()
    reqs = [{"cmd": "first_order", "prescription": lens, "wl": w} for w in (0.4861, 0.5876, 0.6563)]
    efl = [r["efl"] for r in eng.call_many(reqs)]
    one = [eng.first_order(prescription=lens, wl=w)["efl"] for w in (0.4861, 0.5876, 0.6563)]
    assert efl == one


def test_plate_retardance_from_stress(eng):
    # uniform stress 10 nm/cm in a 6 mm window: retardance 360·b·L/λ
    p = pt.prescription([pt.row(None, 6.0, pt.constant(1.52), stress={"kind": "uniform", "nm_per_cm": 10.0, "angle_deg": 30.0}),
                         pt.row(None, 10.0, pt.AIR), pt.row(None, 0.0, pt.AIR)])
    d = eng.pupil_decompose(prescription=p, wl=0.55, source=pt.collimated(2.0, n=3), n=3)
    c = [q for q in d["points"] if q["px"] == 0 and q["py"] == 0][0]
    assert abs(c["linear_retardance_deg"] - 360 * 10 * 0.6 / 550) < 1e-9


def test_image_sim_arrays(eng):
    np = pytest.importorskip("numpy")
    from polartrace import arrays
    para = pt.prescription([pt.row(-200.0, -100.0, pt.constant(1.5), 30.0, conic=-1.0, mirror=True), pt.row(None, 0.0, pt.AIR)])
    r = eng.image_sim(prescription=para, wl=0.55, source=pt.collimated(10.0), n=15, m=64, crop=20,
                      scene={"pattern": "bars", "period_airy": 6}, polarization=pt.linear(0))
    img, ext = arrays.image(r)
    assert img.shape == (41, 41) and ext[1] > 0
    assert arrays.stokes_images(r).shape == (4, 41, 41)
    assert 0 < r["contrast"] <= 1


def test_plaid_and_ray_file(tmp_path, eng):
    np = pytest.importorskip("numpy")
    from polartrace import arrays
    req = dict(prescription=achromat(), wl=0.5876, source=pt.collimated(8.0, n=41, pattern="grid"))
    listed = eng.trace_batch(output="rays", **req)
    # plaid mode: the same summary with no ray kept, in chunks of 300 rays
    plaid = eng.trace_batch(mode="plaid", chunk_rays=300, **req)
    assert plaid["mode"] == "plaid" and plaid["stream"]["chunks"] > 1
    assert plaid["counts"] == listed["counts"]
    assert abs(plaid["spots"][0]["rms"] - listed["spots"][0]["rms"]) < 1e-12
    # the rays to a file, read back as an array
    filed = eng.trace_batch(output="file", path=str(tmp_path), **req)
    rays = arrays.read_rays(filed["file"]["path"])
    assert len(rays) == listed["n"] == filed["file"]["rays"]
    k = len(rays) // 2
    assert [rays["x"][k], rays["y"][k], rays["z"][k]] == listed["rays"][k]["r"]
    assert arrays.RAY_STATUS[rays["status"][k]] == listed["rays"][k]["status"]
    assert int((rays["status"] == 0).sum()) == listed["counts"]["ok"]


def test_load_request(tmp_path, eng):
    req = {"format": "polartrace-request", "version": "0.23", "design": "x", "prescription": achromat(), "wl": 0.5876,
           "wavelengths": [0.5876], "source": pt.collimated(5.0, n=5)}
    f = tmp_path / "x.request.json"
    f.write_text(json.dumps(req))
    r = pt.load_request(str(f))
    sp = eng.spots(**r)
    assert sp


def test_report(tmp_path, eng):
    req = {"design": "achromat", "prescription": achromat(), "wl": 0.5876, "wavelengths": [0.4861, 0.5876, 0.6563],
           "source": pt.collimated(8.0, fields=[[0, 0], [0, 2]], n=5)}
    out = tmp_path / "r.html"
    html = pt.report(eng, req, str(out), sections=["summary", "prescription", "spots", "aberrations"], author="pytest")
    assert html.startswith("<!DOCTYPE html>") and "Spot diagrams" in html and "pytest" in html and "<title>achromat</title>" in html
    assert out.read_text(encoding="utf-8") == html
    with pytest.raises(pt.PolartraceError):
        pt.report(eng, req, sections=["nonsense"])


def test_custom_operand_and_coating_field(eng):
    src = pt.collimated(5.0, n=5)
    base = {"prescription": achromat(), "wl": 0.5876, "source": src, "variables": [{"row": 2, "param": "thickness"}], "max_iter": 20}
    a = eng.optimize(**base, operands={"spot_weight": 0, "custom": [{"cmd": {"cmd": "first_order"}, "path": "bfl", "value": 0.0}]})
    assert abs(a["now"]["custom"][0]) < 1e-6
    hr = pt.coating("HR", [pt.repeat(8, [pt.layer(pt.constant(2.35), qwot_um=1.064), pt.layer(pt.constant(1.46), qwot_um=1.064)]), pt.layer(pt.constant(2.35), qwot_um=1.064)])
    f = eng.coating_field(coating=hr, n_in=pt.AIR, n_out=pt.constant(1.52), wl=1.064, lidt={"high": 5.0, "low": 20.0})
    y = (2.35 / 1.46) ** 16 * 2.35 ** 2 / 1.52
    assert abs(f["front"] - (2 / (1 + y)) ** 2) < 1e-9 and f["lidt"]["threshold"] > 0


def test_unsendable_request_does_not_desync_process():
    """A request that cannot be encoded fails before anything is written, so the next call still gets its own answer."""
    with pt.Engine(backend="process") as eng:
        good = {"cmd": "material", "material": pt.catalog("N-BK7"), "wavelengths": [0.5876]}
        with pytest.raises(ValueError):
            eng.call_many([good, {"cmd": "material", "material": pt.constant(float("nan"))}])
        n = eng.call(good)["n"][0]
        assert abs(n - 1.5168) < 1e-4


@pytest.mark.parametrize("backend", ["native", "process"])
def test_malformed_prescription_is_a_clear_error(backend):
    if backend == "native" and pt.native_module() is None:
        pytest.skip("native module not built")
    p = pt.prescription([pt.row(None, 1.0, pt.AIR, "x")])
    with pt.Engine(backend=backend) as eng:
        with pytest.raises(pt.PolartraceError, match="prescription"):
            eng.first_order(prescription=p, wl=0.55)
        assert eng.first_order(prescription=pt.prescription([pt.row(50.0, 5.0, pt.catalog("N-BK7")), pt.row(None, 0.0, pt.AIR)]), wl=0.55)["efl"] > 0


def test_load_design_formats(tmp_path, eng):
    req = {"prescription": achromat(), "wl": 0.5876, "wavelengths": [0.5876], "source": pt.collimated(5.0, n=5)}
    # workbench save (with the request riding along), JSON lines, bare prescription
    (tmp_path / "d.ptdesign.json").write_text(json.dumps({"format": "polartrace-design", "design": {"rows": []}, "request": req}))
    (tmp_path / "b.jsonl").write_text(json.dumps({"cmd": "version"}) + "\n" + json.dumps(dict(req, cmd="spots")) + "\n")
    (tmp_path / "p.json").write_text(json.dumps(achromat()))
    (tmp_path / "old.ptdesign.json").write_text(json.dumps({"format": "polartrace-design", "design": {"rows": []}}))
    for name in ("d.ptdesign.json", "b.jsonl"):
        r = pt.load_design(str(tmp_path / name))
        assert r["prescription"] == req["prescription"] and "cmd" not in r and eng.spots(**r)
    with pytest.warns(UserWarning):
        r = pt.load_request(str(tmp_path / "p.json"))
    assert r["source"]["kind"] == "collimated" and eng.first_order(**r)["efl"] > 0
    with pytest.raises(ValueError, match="older workbench"):
        pt.load_request(str(tmp_path / "old.ptdesign.json"))


def test_field_selection_and_air_focal_length(eng):
    src = pt.collimated(5.0, fields=[[0, 0], [0, 3]], n=5)
    base = {"prescription": achromat(), "wl": 0.5876, "source": src}
    on, off = eng.jones_pupil(**base, n=7), eng.jones_pupil(**base, n=7, field_index=1)
    assert off["rms_waves"] != on["rms_waves"]
    assert json.dumps(eng.jones_pupil(**base, n=7, field=[0, 3])) == json.dumps(off)
    with pytest.raises(pt.PolartraceError, match="field_index"):
        eng.jones_pupil(**base, n=7, field_index=5)
    fo = eng.first_order(**base)
    assert fo["n_image"] == 1.0 and fo["efl_air"] == fo["efl"]


def test_cad_and_zemax_files(tmp_path, eng):
    import zipfile
    stl = eng.cad_export(prescription=achromat(), wl=0.5876, format="stl_binary", segments=24, rings=4)
    out = pt.write_file(stl, tmp_path / "lens.stl")
    data = out.read_bytes()
    assert len(data) == 84 + 50 * int.from_bytes(data[80:84], "little")
    mf = eng.cad_export(prescription=achromat(), wl=0.5876, format="3mf", quality="draft")
    with zipfile.ZipFile(pt.write_file(mf, tmp_path / "lens.3mf")) as z:
        assert z.testzip() is None and "3D/3dmodel.model" in z.namelist()
    z = eng.export_zmx(prescription=achromat(), wl=0.5876)
    text = pt.write_file(z, tmp_path / "lens.zmx").read_text()
    assert text.startswith("VERS") and "SURF 1" in text
    back = eng.import_zmx(text=text)
    assert len(back["prescription"]["rows"]) == len(achromat()["rows"])
    with pytest.raises(Exception):
        pt.write_file({"error": "x"}, tmp_path / "bad.stl")


def test_zemax_coating_file(tmp_path, eng):
    p = achromat()
    p["rows"][0]["coating"] = {"name": "AR", "items": [{"Layer": {"medium": {"Iso": {"Constant": {"n": 1.38, "k": 0.0}}}, "thickness": {"Nm": 99.6}, "label": ""}}]}
    z = eng.export_zmx(prescription=p, wl=0.5876)
    pt.write_file(z, tmp_path / "lens.zmx")
    cf = (tmp_path / z["coating_file_name"]).read_text()
    assert 'COFN QF "' + z["coating_file_name"] + '"' in (tmp_path / "lens.zmx").read_text()
    assert "COAT AR" in cf and "MATE PT_N1_3800" in cf
    back = eng.import_zmx(text=(tmp_path / "lens.zmx").read_text(), coating_file=cf)
    lay = back["prescription"]["rows"][0]["coating"]["items"][0]["Layer"]
    assert abs(lay["thickness"]["Nm"] - 99.6) < 1e-6
