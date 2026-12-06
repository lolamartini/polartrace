"""Polarization synthesis with pol_synth: waveplate settings, Euler decompositions,
an achromatic half-wave plate and the geometric phase of a loop.

Run:  python examples/polarization_synthesis.py
"""
import polartrace as pt

with pt.Engine() as eng:
    # 1. Which quarter- and half-wave plate settings turn H into 30° azimuth, 10° ellipticity?
    # ("from" is a Python keyword, so pass the request as a dict)
    r = eng.pol_synth({"mode": "connect", "from": "H", "to": {"azimuth_deg": 30, "ellipticity_deg": 10},
                       "templates": [["QWP", "HWP"]], "band": [0.5, 0.6], "wl": 0.55})
    t = r["templates"][0]
    print(f"QWP → HWP: {t['found']} settings (family dimension {t['family_dim']})")
    for s in t["solutions"][:3]:
        q, h = s["elements"]
        print(f"  QWP @ {q['axis_deg']:7.3f}°  HWP @ {h['axis_deg']:7.3f}°  "
              f"band error {s['chromatic']['max_deg']:.2f}°  geometric phase {s['geometric_phase_deg']:.2f}°")

    # 2. Write an elliptical retarder as Euler sequences
    r = eng.pol_synth(mode="decompose", retarder={"retardance_deg": 120, "azimuth_deg": 10, "ellipticity_deg": 15},
                      max_solutions=1)
    print(f"\ntarget: {r['target']['retardance_deg']:.1f}° retarder = linear {r['target']['linear_retardance_deg']:.3f}° "
          f"@ {r['target']['linear_axis_deg']:.3f}° + rotation {r['target']['rotation_deg']:.3f}°")
    for t in r["templates"]:
        if t["reachable"]:
            s = t["solutions"][0]
            parts = [f"{e['label']} {e.get('retardance_deg', e.get('rotation_deg')):.2f}°@{e.get('axis_deg', 0):.2f}°" for e in s["elements"]]
            print(f"  {t['template']:28s} {' → '.join(parts)}")
        else:
            print(f"  {t['template']:28s} not reachable (closest error {t['closest']['error_deg']:.1f}°)")

    # 3. A three-plate achromatic half-wave plate (Pancharatnam) for 450–650 nm
    r = eng.pol_synth(mode="achromat", target={"retarder": {"retardance_deg": 180, "azimuth_deg": 0}},
                      band=[0.45, 0.65], wl=0.55, plates=3, retardance_deg=180, max_solutions=1)
    s = r["solutions"][0]
    az = ", ".join("%.2f°" % e["axis_deg"] for e in s["elements"])
    print(f"\nachromatic HWP: azimuths {az}; "
          f"worst error {s['band']['max_deg']:.2f}° vs {r['single_plate']['max_deg']:.2f}° for one plate")

    # 4. Geometric phase of the octant loop H → D → R
    r = eng.pol_synth(mode="geometric_phase", states=["H", "D", "R"])
    print(f"\nPancharatnam phase of H → D → R: {r['geometric_phase_deg']:.3f}°")
