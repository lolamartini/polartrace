"""Tutorial 10: the parts of the Cooke triplet: sizes, edge thickness, mass, checks, a drawing and CAD files.

The element designer's chamfers, mounting steps, housing, ISO 10110 grades and cost model are part of the
app; the engine behind it gives each element's geometry, the dimensioned drawing (SVG) and true solids
(STEP) or meshes (STL). This script sizes the three lenses, applies the designer's manufacturability
checks, writes the hand-over files and finds equivalents of the design's glasses from other makers (the
Materials -> Glass map list).  Run:  python t10_elements.py
"""
import polartrace as pt

AR = pt.coating("AR quarter-wave MgF2", [pt.layer(pt.catalog("MGF2"), qwot_um=0.55)])
rows = [(21.32991, 4.09412, "N-SK16", 10.5, "L1 front"), (-240.29373, 6.04769, None, 10.5, "L1 back"),
        (-20.10155, 0.99997, "N-F2", 7.5, "L2 front"), (20.08471, 4.61391, None, 3.8, "L2 back (stop)"),
        (90.76568, 3.96190, "N-SK16", 9.0, "L3 front"), (-17.82695, 40.65291, None, 9.0, "L3 back")]
triplet = pt.prescription([pt.row(r, t, pt.catalog(g) if g else pt.AIR, sd, name=n, coating=AR) for r, t, g, sd, n in rows]
                          + [pt.row(None, 0.0, pt.AIR, 25.0, name="Image")], name="Cooke triplet", stop=3)
GLASS = ["N-SK16", "N-F2", "N-SK16"]
DENSITY = {"N-SK16": 3.58, "N-F2": 3.61}  # g/cm³, from the Schott data sheets
WL = 0.5876


def checks(e):
    d, ct, et = e["diameter"], e["center_thickness"], e["edge_thickness"]
    notes = []
    if et < max(1.0, 0.04 * d):
        notes.append("thin edge (%.2f mm < %.2f mm)" % (et, max(1.0, 0.04 * d)))
    t = max(ct, et)  # the designer's rule: a negative lens is judged by its thicker edge
    if d / t > 12:
        notes.append("thin for its diameter (D/t %.1f > 12)" % (d / t))
    return notes or ["Checks OK"]


def show(label, e, glass):
    mass = e["volume_mm3"] * DENSITY[glass] / 1000
    print("%-6s Ø %5.2f mm  CT %.3f  edge at the clear aperture %.3f  volume %7.1f mm³  mass %.2f g  %s"
          % (label, e["diameter"], e["center_thickness"], e["edge_thickness"], e["volume_mm3"], mass, "; ".join(checks(e))))
    return mass


with pt.Engine() as eng:
    # Steps 1 and 3: each element at its clear aperture, then with a 0.75 mm land outside it (L1 at Ø 22.5 mm).
    # The engine's edge thickness is measured at the clear aperture; the designer's surfaces run on to the rim.
    for margin in (0.0, 0.75):
        els = eng.drawing(prescription=triplet, wl=WL, edge_margin=margin)["elements"]
        print("Edge margin %.2f mm" % margin)
        total = sum(show("  L%d" % (k + 1), e, GLASS[k]) for k, e in enumerate(els))
        print("  three lenses %.2f g" % total)

    # Step 5: the drawing of L1 with its tolerances and the ISO 10110 table, and the CAD files of all three
    d = eng.drawing(prescription=triplet, wl=WL, edge_margin=0.75, element=0, tolerances={"thickness_mm": 0.05, "diameter_mm": 0.05})
    open("cooke_L1.svg", "w").write(d["svg"])
    for fmt in ("step", "stl"):
        c = eng.cad_export(prescription=triplet, wl=WL, edge_margin=0.75, format=fmt)
        open(c["file_name"], "w").write(c["text"])
        print("Step 5  wrote %s (%d kB)" % (c["file_name"], len(c["text"]) // 1024))
    print("Step 5  wrote cooke_L1.svg")

    # Step 7 tip: nearest equivalents of the design's glasses (nd, Vd and PgF, as the glass map ranks them)
    WLS = [0.4358343, 0.4861327, 0.5875618, 0.6562725]  # g, F, d, C

    def ndvd(n):
        ng, nF, nd, nC = n
        return nd, (nd - 1) / (nF - nC), (ng - nF) / (nF - nC)

    pages = [p for p in eng.rii_catalog(query="", shelf="specs", limit=5000)["pages"]
             if p["has_n"] and p["page"].split("/")[1].endswith("-optical") and "CRYSTRAN" not in p["page"]]
    res = eng.call_many([{"cmd": "material", "material": {"RiiDb": {"page": p["page"]}}, "wavelengths": WLS} for p in pages])
    cat = []
    for p, r in zip(pages, res):
        if "n" in r and all(x == x for x in r["n"]):
            nd, vd, pgf = ndvd(r["n"])
            if 1.3 < nd < 2.3 and 10 < vd < 110:
                cat.append((p["page"].split("/")[1][:-8], p["name"], nd, vd, pgf))
    print("Glass map: %d catalogue glasses" % len(cat))
    for g in ("N-SK16", "N-F2"):
        nd, vd, pgf = ndvd(eng.material(material=pt.catalog(g), wavelengths=WLS)["n"])
        near = sorted((((x[2] - nd) / 0.005) ** 2 + ((x[3] - vd) / 1.0) ** 2 + ((x[4] - pgf) / 0.004) ** 2, x) for x in cat
                      if x[0] != "SCHOTT" or x[1].upper() != g)
        print("  %-7s nd %.4f Vd %.2f: " % (g, nd, vd) + ", ".join("%s %s" % (x[0], x[1]) for _, x in near[:4]))
