# 10 · Designing the parts: the element designer

**Goal:** turn the Cooke triplet into three lenses a shop can make: the right diameters, chamfers, and a mounting step; a check of edge thickness and mass; and a drawing, an STL, and a DXF for the mechanical engineer. About 15 minutes.

**Example:** Examples → *Cooke triplet, three fields*. **Tab:** Build → **Elements**.

## Step 1: Look at the part

1. Open the example and click **Elements**. The first lens is selected, shown in **Glass** mode: solid and transparent, with ground (frosted) edges and the clear apertures drawn as blue circles.
2. Drag to orbit. Right-drag (or Shift-drag) pans, the wheel or a pinch zooms, and a double-click fits the part. **Front**, **Side**, **Top**, and **Iso** jump to the standard views, and **Orthographic** removes the perspective.
3. Switch to **Opaque** to judge the shape as a solid, and to **Wireframe** to see through it. Turn on **Section** to cut a quarter away; the cut faces are capped so you can read the thickness profile.

**What to look for:** the tiles above the form. L1 has a 4.09 mm center and a 1.10 mm edge, and **Checks** reads OK: the example keeps at least 1 mm of edge on every lens. To see what a problem looks like, set L1's thickness to 3.3 mm in the Lens tab and come back: Checks now flags a 0.31 mm edge. Undo (Ctrl+Z) before you go on.

## Step 2: Give it a mountable edge

1. Under **Size**, the **Diameter** defaults to twice the clear aperture plus a margin, rounded to 0.5 mm. For L1, try 22.5 mm: the drawing and the tiles update as you type. The edge stays at 1.10 mm, because with Faces outside the clear aperture set to Flat annulus (the default) the surfaces stop at the clear aperture and a flat land runs out to the rim. Choose Continue the surface instead and the edge of this biconvex lens gets thinner as the diameter grows.
2. Under **Protective chamfers**, set 0.3 mm at 45°. If a chamfer will not fit the edge, it is reduced and a note says so.
3. Select L2 (the negative lens, which is the stop). Its edge is thick, so add a **front mounting step**: Ø 16 mm, 0.4 mm deep. That gives a spacer a flat seat outside the clear aperture.
4. Every change is kept with the design: Ctrl+Z undoes it, and a share link or project file carries it. **Reset to defaults** clears the element's features.

## Step 3: Check it

The **Manufacturability** list flags:

- edges thinner than max(1 mm, 4 % of D);
- parts thin for their diameter (D/t > 12; for mirrors, > 10);
- less than 0.5 mm between the clear aperture and the edge;
- surfaces steeper than 55° at the clear aperture;
- surfaces that cross.

Crossing surfaces are an error, and no solid is built until you fix them. The **Mass** tile uses the glass's density (N-SK16: 3.58 g/cm³). Add the three masses for the cell's load.

## Step 4: See the assembly

1. Turn on **Assembly**. Every element sits in its place, with the traced rays. Click a part to select it, and it is outlined in the accent color.
2. Drag **Explode** to pull the parts apart along their axes; this helps when you are explaining spacers.
3. Tilted and decentered elements keep their placement, because the frames come from the layout. Try *Cassegrain telescope (aluminum mirrors)*: each mirror gets a substrate on the side away from the light. Set its **Thickness at the edge**, a flat or contoured back, and the material (Zerodur, fused silica, aluminum …).

## Step 5: Hand it over

- The **Drawing** panel shows a dimensioned full section, with Ø, CT, ET, the chamfer callout, clear-aperture ticks, and a data table. **Measure** snaps to corners when you click two points. **SVG** downloads the drawing.
- **DXF profile** writes the half-section as lines (X = axis, Y = radius), so you can revolve it in any CAD program.
- **STL** and **OBJ** write the part as a closed, consistently wound solid. **All elements, STL (in place)** writes the whole assembly in system coordinates, ready to drop into a housing model.

## Step 6: Put it in a barrel

1. With **Assembly** on, click **Housing**. A barrel, two spacers, a centering sleeve, and a retaining ring appear, with a quarter cut away. The triplet loads from the front: L2 (Ø 17) is narrower than L3 (Ø 20) behind it, so it gets a sleeve.
2. The **Housing** section at the top of the form lists every part with its OD, ID, length, and mass. Here the barrel is OD 27.05 with bores Ø 23.05 / 20.05, the spacers are 4.83 and 4.70 mm long, and the assembly weighs 28.7 g.
3. Try **Load the lenses from → The back**, a different **Material**, or a larger **Contact past the clear aperture**. The parts are rebuilt as you change them, and the notes under the table say what needs a decision (a spacer that is too short, lenses that touch, a cemented pair).
4. The **Drawing** panel now shows the assembly half-section, and **SVG** exports it. **Housing STL** writes the metal parts. **Lenses and housing, STEP** writes true solids: spheres, planes, cylinders, and cones exactly, and aspheres as surfaces of revolution. Every solid opens as valid in Open CASCADE-based CAD.

Tip: File → Units switches every length to inches if your shop works in them; designs stay in millimeters underneath.

## Step 7: Tolerances, callouts, and cost

1. Back on a single element, under **Tolerances and finish (ISO 10110)**, set the **Grade** to *Precision*. The drawing's table now carries the tolerances (CT ±0.05, Ø +0/−0.05) and the ISO 10110 codes: 0/10 · 1/2×0.16 · 2/2;2 for the material, and 3/3(0.5) · 4/1′ · 5/3×0.16 for each surface. You can override any of them, for example 4/ wedge after a tolerance run.
2. Under **Cost estimate**, choose the **Quantity**. The table splits the price into blank, surfacing, centering, coating, and set-up, and the **Cost each** tile follows along.
3. Compare options: switch the grade back to *Commercial*, try a different glass, or make one surface an asphere and watch the surfacing and tooling lines. The model is rough and says so; use it to choose between options, then ask a shop for a quote.
4. Tip: Materials → **Glass map** shows where your glasses sit among about 1,660 catalog glasses, and lists the nearest equivalents from other makers. That helps when a glass is hard to buy.

**Done when:** every element shows **Checks OK**, and the STL and drawing are with the mechanical engineer. Pin the 3D view to the **Board** if you want it next to the spot diagrams.

Reference: [section 14.8 of the technical reference](../technical-reference.md#148-element-designer-elements-tab).

## Run this tutorial from Python

The engine behind the element designer, from a script: `python/examples/tutorials/t10_elements.py` (set up as in Tutorial 1). `drawing` gives each element's geometry and the dimensioned SVG, `cad_export` writes STEP solids or an STL mesh, and the glass equivalents are ranked on nd, Vd, and PgF as the glass map ranks them. Chamfers, mounting steps, the housing, ISO 10110 grades, and the cost model are built in the app. The engine's `edge_margin` adds a flat land outside the clear aperture, and its edge thickness is measured at the clear aperture, so it stays the same when the diameter grows; in the designer the surfaces run on to the rim. It runs in under a second.

```python
"""Tutorial 10: the parts of the Cooke triplet: sizes, edge thickness, mass, checks, a drawing, and CAD files.

The element designer's chamfers, mounting steps, housing, ISO 10110 grades, and cost model are part of the
app; the engine behind it gives each element's geometry, the dimensioned drawing (SVG) and true solids
(STEP) or meshes (STL). This script sizes the three lenses, applies the designer's manufacturability
checks, writes the hand-over files, and finds equivalents of the design's glasses from other makers (the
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

    # Step 7 tip: nearest equivalents of the design's glasses (nd, Vd, and PgF, as the glass map ranks them)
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
    print("Glass map: %d catalog glasses" % len(cat))
    for g in ("N-SK16", "N-F2"):
        nd, vd, pgf = ndvd(eng.material(material=pt.catalog(g), wavelengths=WLS)["n"])
        near = sorted((((x[2] - nd) / 0.005) ** 2 + ((x[3] - vd) / 1.0) ** 2 + ((x[4] - pgf) / 0.004) ** 2, x) for x in cat
                      if x[0] != "SCHOTT" or x[1].upper() != g)
        print("  %-7s nd %.4f Vd %.2f: " % (g, nd, vd) + ", ".join("%s %s" % (x[0], x[1]) for _, x in near[:4]))
```

Expected output:

```text
Edge margin 0.00 mm
  L1   Ø 21.00 mm  CT 4.094  edge at the clear aperture 1.101  volume   910.8 mm³  mass 3.26 g  Checks OK
  L2   Ø 15.00 mm  CT 1.000  edge at the clear aperture 2.814  volume   359.2 mm³  mass 1.30 g  Checks OK
  L3   Ø 18.00 mm  CT 3.962  edge at the clear aperture 1.076  volume   648.6 mm³  mass 2.32 g  Checks OK
  three lenses 6.88 g
Edge margin 0.75 mm
  L1   Ø 22.50 mm  CT 4.094  edge at the clear aperture 1.101  volume   967.2 mm³  mass 3.46 g  Checks OK
  L2   Ø 16.50 mm  CT 1.000  edge at the clear aperture 2.814  volume   463.7 mm³  mass 1.67 g  Checks OK
  L3   Ø 19.50 mm  CT 3.962  edge at the clear aperture 1.076  volume   696.2 mm³  mass 2.49 g  Checks OK
  three lenses 7.63 g
Step 5  wrote Cooke_triplet.step (16 kB)
Step 5  wrote Cooke_triplet.stl (2346 kB)
Step 5  wrote cooke_L1.svg
Glass map: 1662 catalog glasses
  N-SK16  nd 1.6204 Vd 60.32: CDGM H-ZK9B, HIKARI SK16, HIKARI J-SK16, CDGM H-ZK9A
  N-F2    nd 1.6201 Vd 36.43: HIKARI J-F2, CDGM H-F4, OHARA S-TIM2, HIKARI E-F2
```
