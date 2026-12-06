"""Tutorial 7: the polarization toolbox (pol_synth), start to finish.

Connect two states, choose between solutions, bounded LCVRs, Euler decompositions, achromatic retarders,
a compensator for a real design with a silver fold, and the geometric phase of a loop.
Run:  python t07_polarization_toolbox.py
"""
import polartrace as pt


def setting(e):
    """One element's settings, as the solver's table shows them."""
    if e["type"] == "rotator":
        return "rotator %.2f°" % e["rotation_deg"]
    free_ret, free_axis = e.get("free", [False, True])
    if free_ret and not free_axis:
        return "%s %.2f°" % (e["label"], e["retardance_deg"])
    if free_ret and free_axis:
        return "%.2f° at %.2f°" % (e["retardance_deg"], e["axis_deg"])
    return "%s @ %.2f°" % (e["label"], e["axis_deg"])


with pt.Engine() as eng:
    # Step 2: connect H to an ellipse at 30° azimuth, 10° ellipticity, over 500-600 nm ("from" is a keyword: pass a dict)
    r = eng.pol_synth({"mode": "connect", "from": "H", "to": {"azimuth_deg": 30, "ellipticity_deg": 10},
                       "templates": [["QWP", "HWP"]], "band": [0.5, 0.6], "wl": 0.55})
    t = r["templates"][0]
    print("Step 2  QWP → HWP: %d settings" % t["found"])
    for s in t["solutions"]:
        q, h = s["elements"]
        print("Step 2    QWP @ %6.2f°, HWP @ %6.2f°: band error %.1f°" % (q["axis_deg"], h["axis_deg"], s["chromatic"]["max_deg"]))

    # Step 3: choose between solutions: H to right circular with the default sequences
    r = eng.pol_synth({"mode": "connect", "from": "H", "to": "R", "band": [0.5, 0.6], "wl": 0.55})
    shown = ["QWP", "LCVR@45°", "QWP → HWP", "HWP → QWP", "HWP", "rotator", "LCVR@0°"]
    for t in sorted((t for t in r["templates"] if t["template"] in shown), key=lambda t: shown.index(t["template"])):
        if t["reachable"]:
            s = min(t["solutions"], key=lambda s: s["chromatic"]["max_deg"])  # the most achromatic of its settings
            print("Step 3  %-10s axis sensitivity %.2f°/°, band error %.1f°, geometric phase %.1f°%s" % (
                t["template"], s["axis_sensitivity_deg_per_deg"], s["chromatic"]["max_deg"], s["geometric_phase_deg"],
                " (%d-parameter family)" % t["family_dim"] if t["family_dim"] else ""))
        else:
            print("Step 3  %-10s not reachable (closest error %.0f°)" % (t["template"], t["closest"]["error_deg"]))

    # Step 5: bounded variable retarders (LCVRs limited to 0-300°)
    L = lambda a: {"type": "linear", "retardance_deg": "free", "axis_deg": a, "min_deg": 0, "max_deg": 300}
    r = eng.pol_synth({"mode": "connect", "from": "H", "to": {"azimuth_deg": 30, "ellipticity_deg": 10},
                       "templates": [[L(0), L(45)], [L(45), L(0)], [L(22.5), L(67.5)]], "band": [0.5, 0.6], "wl": 0.55})
    for t in r["templates"]:
        for s in (t["solutions"] if t["reachable"] else []):
            print("Step 5  %-24s %s: band error %.1f°, retardance sensitivity %.2f°/%%" % (
                t["template"], ", ".join("%.2f°" % e["retardance_deg"] for e in s["elements"]), s["chromatic"]["max_deg"], s["retardance_sensitivity_deg_per_pct"]))
        if not t["reachable"]:
            print("Step 5  %-24s not reachable" % t["template"])

    # Step 6: write a retarder (120°, fast axis 10°, ellipticity 15°) as Euler sequences
    r = eng.pol_synth(mode="decompose", retarder={"retardance_deg": 120, "azimuth_deg": 10, "ellipticity_deg": 15}, max_solutions=1)
    tg = r["target"]
    print("Step 6  target = linear %.2f° at %.2f° plus a rotation of %.2f°" % (tg["linear_retardance_deg"], tg["linear_axis_deg"], tg["rotation_deg"]))
    for t in r["templates"]:
        print("Step 6    %-30s %s" % (t["template"], " → ".join(setting(e) for e in t["solutions"][0]["elements"]) if t["reachable"]
                                     else "not reachable (closest error %.1f°)" % t["closest"]["error_deg"]))

    # Step 7: achromatic half-wave plates over 450-650 nm, and an achromatic quarter-wave plate
    for n in (1, 3, 5, 7):
        r = eng.pol_synth(mode="achromat", target={"retarder": {"retardance_deg": 180, "azimuth_deg": 0}},
                          band=[0.45, 0.65], wl=0.55, plates=n, retardance_deg=180, max_solutions=1)
        s = r["solutions"][0]
        print("Step 7  %d half-wave plate%s at %s: worst error %.2f°" % (n, "s" if n > 1 else "", ", ".join("%.2f°" % e["axis_deg"] for e in s["elements"]), s["band"]["max_deg"]))
    r = eng.pol_synth(mode="achromat", target={"retarder": {"retardance_deg": 90, "azimuth_deg": 0}},
                      band=[0.45, 0.65], wl=0.55, plates=3, retardance_deg=[90, 180, 90], max_solutions=1)
    s = r["solutions"][0]
    print("Step 7  QWP from 90/180/90 plates at %s: worst error %.1f° (one plate %.1f°)" % (
        ", ".join("%.2f°" % e["axis_deg"] for e in s["elements"]), s["band"]["max_deg"], r["single_plate"]["max_deg"]))

    # Step 8: compensate a real design: a lens at about f/3 and a bare 45° silver fold, at 633 nm
    fold = pt.prescription([
        pt.row(51.68, 6.0, pt.catalog("N-BK7"), 20),
        pt.row(None, 30.0, pt.AIR, 20),
        pt.row(None, -60.0, pt.constant(0.13, 3.3), 30, mirror=True, tilt=[45, 0, 0], follow="Fold"),
        pt.row(None, 0.0, pt.AIR)], name="Lens and silver fold")
    r = eng.pol_synth(mode="compensate", prescription=fold, wl=0.633, source=pt.collimated(16.0), n=11,
                      templates=[["QWP", "HWP", "QWP"]], max_solutions=1)
    t = r["templates"][0]
    s = t["solutions"][0]
    print("Step 8  chief-ray retardance %.2f°; Q-H-Q at %s cancels it; over the f/3 pupil RMS %.1f°, max %.1f° remain" % (
        r["system"]["retardance_deg"], ", ".join("%.2f°" % e["axis_deg"] for e in s["elements"]), s["pupil_after"]["retardance_rms_deg"], s["pupil_after"]["retardance_max_deg"]))

    # Step 9: the geometric phase of the octant loop H → D → R
    print("Step 9  Pancharatnam phase of H → D → R: %.2f°" % eng.pol_synth(mode="geometric_phase", states=["H", "D", "R"])["geometric_phase_deg"])
