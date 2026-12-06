"""Tutorial 4: taking over an existing Zemax design.

Import a .zmx file, resolve its glasses (one of them is unknown and comes in as a model glass), replace the
model with the real glass from the database, reproduce the performance, try a stock lens for the custom
element, and keep a record of every change. The .zmx text is written by the script so it runs anywhere;
point ZMX_FILE at your own file instead.  Run:  python t04_zemax.py
"""
import copy
import json
import os
import polartrace as pt

ZMX_FILE = "doublet.zmx"
ZMX = """VERS 140101
MODE SEQ
NAME Colleague's achromat f100 f5
UNIT MM X W X CM MR CPMM
ENPD 20
FTYP 0 0 3 3 0 0 0
XFLN 0 0 0
YFLN 0 0.7 1
WAVM 1 0.4861327 1
WAVM 2 0.5875618 1
WAVM 3 0.6562725 1
PWAV 2
SURF 0
  TYPE STANDARD
  CURV 0.0
  DISZ INFINITY
SURF 1
  STOP
  TYPE STANDARD
  CURV 0.016331863
  DISZ 3.8
  GLAS N-BK7 0 0 1.5168 64.17
  DIAM 10.7
SURF 2
  TYPE STANDARD
  CURV -0.022168034
  DISZ 1.0
  GLAS SF5-MELT7 0 0 1.6727 32.25
  DIAM 10.7
SURF 3
  TYPE STANDARD
  CURV -0.0075306875
  DISZ 97.54
  DIAM 10.7
SURF 4
  TYPE STANDARD
  CURV 0.0
  DISZ 0.0
"""
if not os.path.exists(ZMX_FILE):
    open(ZMX_FILE, "w").write(ZMX)


def summary(eng, p, base):
    fo = eng.first_order(prescription=p, wl=base["wl"])
    s = eng.spots(prescription=p, **base)
    fc = eng.seidel(prescription=p, **base)
    return {"efl": round(fo["efl"], 3), "rms_um": [round(f["rms"] * 1000, 2) for f in s["fields"]], "distortion_percent": round(fc["distortion_percent"], 4)}


with pt.Engine() as eng:
    # Step 1: import
    res = eng.import_zmx(text=open(ZMX_FILE).read())
    p, src, wls = res["prescription"], res["source"], res["wavelengths"]
    # the importer sets up a ray fan aimed at the stop; spot sizes want a pupil grid, and since the stop is the
    # first surface (which a stock lens replaces), launch at the first surface instead
    src = {k: v for k, v in dict(src, pattern="grid", n=7).items() if k != "aim"}
    base = dict(wl=wls[len(wls) // 2], wavelengths=wls, source=src)
    print("Step 1  %d rows, %d wavelengths, fields %s, aimed at the %s" % (len(p["rows"]), len(wls), src.get("fields"), res["source"].get("aim")))
    for w in res["warnings"]:
        print("Step 1  warning: %s" % w)

    # Step 2: resolve the glasses; the unknown melt is a Cauchy model fitted to its nd and Vd
    for i, r in enumerate(p["rows"]):
        kind = next(iter(r["material"]))
        if r["material"] != {"Constant": {"k": 0.0, "n": 1.0}}:
            print("Step 2  row %d: %s %s" % (i + 1, kind, json.dumps(r["material"])[:70]))
    hits = eng.rii_catalog(query="N-SF5", shelf="specs", limit=5)["pages"]
    page = next(h["page"] for h in hits if h["page"].endswith("SCHOTT-optical/N-SF5"))
    n = eng.material(material={"RiiDb": {"page": page}}, wavelengths=[0.4861327, 0.5875618, 0.6562725])["n"]
    print("Step 2  database %s: nd %.4f, Vd %.2f (the file says 1.6727, 32.25)" % (page, n[1], (n[1] - 1) / (n[0] - n[2])))
    as_imported = copy.deepcopy(p)
    p["rows"][1]["material"] = {"RiiDb": {"page": page}}

    # Step 3: reproduce the performance, before and after the real glass
    print("Step 3  as imported:   %s" % summary(eng, as_imported, base))
    print("Step 3  real N-SF5:    %s" % summary(eng, p, base))

    # Step 4: try a stock lens for the custom element (rows 1-3)
    s = eng.stock_match(prescription=p, first=0, last=2, max_candidates=6, **base)
    print("Step 4  design RMS %.2f µm, element f %.1f mm, clear aperture %.1f mm" % (s["design_rms_spot_um"], s["element_f"], s["element_diameter"]))
    for c in s["results"][:3]:
        print("Step 4    %-30s RMS %.1f µm" % (c["name"], c["rms_spot_um"]))

    # Step 5: keep a history: the request file the app exports, plus a list of what changed
    json.dump({"format": "polartrace-request", "design": p["name"], "prescription": p, **base}, open("doublet.request.json", "w"), indent=1)
    changed = [(i + 1, k) for i, (a, b) in enumerate(zip(as_imported["rows"], p["rows"])) for k in a if a[k] != b.get(k)]
    print("Step 5  wrote doublet.request.json; changed since import: %s" % changed)
    print("Step 5  read back: %d rows" % len(pt.load_request("doublet.request.json")["prescription"]["rows"]))
