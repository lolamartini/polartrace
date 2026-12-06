"""Tutorial 5: stray light and illumination.

Part A lists the ghost paths of the coated Tutorial 1 doublet; Part B runs the Monte Carlo tracer on the same
doublet with a dusty, scattering back face and reads the power budget; Part C designs an LED spotlight lens
backwards from the light pattern it must make.  Run:  python t05_stray_light.py
"""
import polartrace as pt

SCHOTT = lambda name: {"RiiDb": {"page": "specs/SCHOTT-optical/" + name}}
AR = pt.coating("MgF2 AR", [pt.layer(pt.catalog("MGF2"), qwot_um=0.55)])


def doublet(coated=True, dusty=False):
    """The Tutorial 1 result: N-BK7 / N-SF5, f = 100 mm, f/5."""
    c = AR if coated else pt.NO_COATING
    back = dict(coating=c)
    if dusty:  # 0.5 % Lambertian scatter on transmission, half of it depolarized
        back["scatter"] = {"model": "lambertian", "tis": 0.005, "side": "transmit", "depolarization": 0.5, "rings": 4, "azimuths": 12}
    return pt.prescription([
        pt.row(61.23, 3.80, SCHOTT("N-BK7"), 10.7, coating=c),
        pt.row(-45.11, 1.00, SCHOTT("N-SF5"), 10.7),
        pt.row(-132.79, 97.54, pt.AIR, 10.7, **back),
        pt.row(None, 0.0, pt.AIR)], name="Tutorial 1 doublet")  # an unlimited detector counts every ghost


with pt.Engine() as eng:
    # Part A: ghosts, listed by signature (T transmit, R reflect), power on the detector and footprint
    for coated in (True, False):
        g = eng.ghosts(prescription=doublet(coated), wl=0.5876, beam_radius=10, n=5, threshold=1e-6)
        img = next(x for x in g["paths"] if x["nominal"])
        print("Part A  %s: image %.3f, all ghosts %.1e" % ("coated" if coated else "uncoated", img["power"], g["ghost_power"]))
        if coated:
            for x in sorted((x for x in g["paths"] if not x["nominal"]), key=lambda x: -x["power"])[:3]:
                print("Part A    %-24s %.1e   footprint RMS %.0f mm" % (x["sig"], x["power"], x["rms"]))

    # Part B: the full power budget from a point source, with the back face scattering
    r = eng.nsc_trace(prescription=doublet(dusty=True), wl=0.55, seed=7,
                      sources=[{"kind": "point", "position": [0, 0, -40], "direction": [0, 0, 1], "cone_deg": 8, "rays": 200000, "power": 1.0}],
                      detectors=[{"row": 3, "nx": 64}], far_field={"nx": 32, "max_deg": 30}, parallel="auto")
    d = r["detectors"][0]
    print("Part B  %d rays: on the detector %.4f (direct %.4f, ghost %.2e, scattered %.2e)" % (
        r["rays"], d["direct"] + d["ghost"] + d["scattered"], d["direct"], d["ghost"], d["scattered"]))
    print("Part B  veiling-glare ratio (ghost + scattered) / direct = %.2e" % ((d["ghost"] + d["scattered"]) / d["direct"]))

    # Part C: an LED spotlight by inverse design: ±35° into a uniform 80 mm disk at 300 mm, in N-BK7
    il = eng.illum_design(kind="lens", material=pt.catalog("N-BK7"), max_angle_deg=35, inner_radius_mm=4, vertex_mm=8,
                          target={"distance_mm": 300, "radius_mm": 80, "profile": "uniform"}, steps=400, terms=6, verify_rays=20000, seed=3)
    v = il["verify"]
    print("Part C  profile fit RMS %.1e mm; %.1f %% of the flux reaches the target plane, %.1f %% inside the disk; CV %.1f %%" % (
        il["fit_rms_mm"], 100 * v["detected"], 100 * v["inside_target"], 100 * v["uniformity_cv"]))
