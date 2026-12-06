"""Couple a collimated 1550 nm beam into SMF-28 with an asphere, then write the
lens drawing (SVG) and CAD files (STEP, STL).

    python python/examples/fibre_and_cad.py
"""
import polartrace as pt

asphere = {"radius": 5.2568465, "thickness": 3.0, "material": pt.catalog("N-BK7"), "semi_diameter": 3.0,
           "conic": -0.66139197, "asphere": [8.9888599e-5, 6.5182399e-7]}
lens = pt.prescription([asphere, pt.row(None, 8.5008755, pt.AIR, 3.0), pt.row(None, 0.0, pt.AIR, 0.5)], name="SMF coupler")
beam = {"waist": 1.0, "start_z": -1.0}            # 1/e² radius 1 mm, waist at the start plane

with pt.Engine() as eng:
    print("engine:", eng.backend)
    g = eng.gaussian_beam(prescription=lens, wl=1.55, beam=beam)
    w0, dz = g["image"]["waist"][0], g["image"]["waist_distance"][0]
    print("focused waist %.3f µm, %.4f mm beyond the image surface" % (1000 * w0, dz))
    for mfd in (9.2, 10.4, 11.5):
        f = eng.fiber_coupling(prescription=lens, wl=1.55, beam=beam, fiber={"mfd_um": mfd, "defocus": dz}, n=64)
        print("MFD %.1f µm: coupling %.2f %% (%.3f dB), Fresnel transmission %.2f %%"
              % (mfd, 100 * f["efficiency"], f["efficiency_db"], 100 * f["transmitted"]))
    pm = eng.fiber_coupling(prescription=lens, wl=1.55, beam=beam, polarization=pt.linear(5.0),
                            fiber={"mfd_um": 10.4, "defocus": dz, "kind": "pm", "slow_axis_deg": 0.0}, n=64)
    print("PM fibre, input 5° off the slow axis: PER %.1f dB" % pm["per_db"])
    d = eng.drawing(prescription=lens, wl=1.55, edge_margin=0.5, tolerances={"thickness_mm": 0.02})
    open("smf_coupler_lens.svg", "w").write(d["svg"])
    for fmt in ("stl", "step"):
        try:
            c = eng.cad_export(prescription=lens, wl=1.55, format=fmt, edge_margin=0.5)
        except pt.PolartraceError as e:   # STEP holds spheres and flats only; this lens is an asphere
            print("no", fmt.upper(), "-", e)
            continue
        open(c["file_name"], "w").write(c["text"])
        print("wrote", c["file_name"], "- volume %.1f mm³" % c["elements"][0]["volume_mm3"])
