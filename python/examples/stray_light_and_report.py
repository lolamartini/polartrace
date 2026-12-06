"""Non-sequential stray light, a custom merit operand, a laser mirror's E-field and a design report (0.25)."""
import polartrace as pt

AR = pt.coating("MgF2", [pt.layer(pt.constant(1.38), qwot_um=0.55)])
lens = pt.prescription([
    pt.row(61.47, 6.0, pt.catalog("N-BK7"), 12.7, coating=AR),
    pt.row(-44.64, 2.5, pt.catalog("N-SF11"), 12.7),
    pt.row(-129.94, 95.0, pt.AIR, 12.7, coating=AR),
    pt.row(None, 0.0, pt.AIR, 10.0)], name="achromat", stop=0)
source = pt.collimated(10, fields=[(0, 0), (0, 2)], n=7)

with pt.Engine() as eng:
    # 1. Ghosts on the image plane of the uncoated lens: 200 000 Monte Carlo rays from a collimated source.
    bare = {**lens, "rows": [{k: v for k, v in r.items() if k != "coating"} for r in lens["rows"]]}
    nsc = eng.nsc_trace(prescription=bare, wl=0.55, seed=1,
                        sources=[{"kind": "collimated", "position": [0, 0, -5], "direction": [0, 0, 1], "radius": 10, "rays": 200000, "power": 1.0}],
                        detectors=[{"row": 3, "nx": 64, "ny": 64, "half_x": 10, "half_y": 10}])
    d = nsc["detectors"][0]
    print(f"on the detector (uncoated): {d['power']:.4f} W, of which ghosts {d['ghost']:.2e} W")

    # 2. Refocus with a custom operand: the paraxial focus on the image surface.
    opt = eng.optimize(prescription=lens, wl=0.5876, source=source, variables=[{"row": 2, "param": "thickness"}],
                       operands={"spot_weight": 0, "custom": [{"cmd": {"cmd": "first_order"}, "path": "bfl", "value": 0.0}]}, max_iter=20)
    lens["rows"][2]["thickness"] = opt["variables"][0]["value"]
    print(f"image distance {lens['rows'][2]['thickness']:.4f} mm, paraxial focus offset {opt['now']['custom'][0]:.2e} mm")

    # 3. A 1064 nm quarter-wave mirror: field at the surface and the damage threshold (10 ns pulses, thresholds at 1 ns).
    hr = pt.coating("HR 1064", [pt.repeat(10, [pt.layer(pt.constant(2.1), qwot_um=1.064), pt.layer(pt.constant(1.46), qwot_um=1.064)]),
                                pt.layer(pt.constant(2.1), qwot_um=1.064)])
    f = eng.coating_field(coating=hr, n_in=pt.AIR, n_out=pt.catalog("N-BK7"), wl=1.064, pol="u",
                          lidt={"high": 8.0, "low": 25.0, "substrate": 30.0, "pulse_ns": 10, "ref_pulse_ns": 1})
    print(f"R = {f['R']:.5f}; |E|² at the surface {f['front']:.2e}, peak {f['peak']:.3f}; damage ≈ {f['lidt']['threshold']:.1f} J/cm²")

    # 4. Shift of the stop band at 40 °C and 90 % humidity for porous films.
    env = {"temperature_c": 40, "humidity": 90, "high": {"packing": 0.9, "dndt": 2e-5, "cte": 5e-6}, "low": {"packing": 0.95, "dndt": 1e-5, "cte": 1e-6}}
    dry = eng.coating_scan({"from": 0.9, "to": 1.25}, coating=hr, n_in=pt.AIR, n_out=pt.catalog("N-BK7"), steps=350)
    wet = eng.coating_scan({"from": 0.9, "to": 1.25}, coating=hr, n_in=pt.AIR, n_out=pt.catalog("N-BK7"), steps=350, environment=env)
    edge = lambda r: next(x for x, v in zip(r["x"], r["rs"]) if v > 0.5)
    print(f"short-wave band edge {edge(dry) * 1e3:.1f} nm → {edge(wet) * 1e3:.1f} nm")

    # 5. The design report.
    pt.report(eng, {"prescription": lens, "wl": 0.5876, "wavelengths": [0.4861, 0.5876, 0.6563], "source": source},
              "achromat_report.html", title="Achromat, f = 118.7 mm", author="Polartrace example")
    print("wrote achromat_report.html")
