# Tutorial 4: taking over an existing Zemax design

**Situation:** a colleague's design arrives as a `.zmx` file, possibly with glasses from another catalog. You need to:

1. reproduce its performance;
2. confirm the glass data;
3. see whether a stock lens can replace a custom element;
4. keep a record of every change.

## Step 1: import

**App:** File → Import Zemax (.zmx). **Python:** `eng.import_zmx(text=open("design.zmx").read())`.

The importer reads the following:

- lens units (MM, CM, IN, METER), scaled to mm;
- wavelengths (`WAVM`, or `WAVL` with `PWAV`) and fields (angle or object height);
- the entrance-pupil diameter (`ENPD`), with the source aimed at the stop;
- `STANDARD` and `EVENASPH` surfaces (r⁴… terms) and `COORDBRK` decenters and tilts;
- per surface: curvature, thickness, conic, semi-diameter, stop, name, and glass; `MIRROR` surfaces become aluminum mirrors.

Other surface types are imported as standard surfaces with a warning, so read the warnings and check the layout before trusting a number.

## Step 2: resolve the glasses

Each `GLAS` line names a glass and, usually, its n\_d and V\_d. The importer looks the name up in this order:

1. glasses passed with the request (`glasses`, for example a catalog read with `parse_agf` from Materials → Import glass catalog (.agf));
2. the built-in catalog;
3. the supplier glasses of the embedded refractiveindex.info database, taking the closest n\_d when several suppliers share a name.

If none matches, the glass becomes a two-term Cauchy model, n = A + B/λ², fitted to the n\_d and V\_d on the `GLAS` line. Check each row in the Materials tab:

- **Dispersion plot:** n(λ) over the band.
- **Valid range:** the formula's valid range, with a warning if your band leaves it.
- **Source:** which page or catalog the data came from.
- **Model glasses:** replace any model glass with the real one from the database. Search by name (`rii_catalog`, for example `S-LAH79` or `H-ZF7LA`), and check that n\_d and V\_d match the file's.

The example *Material database: achromat in OHARA S-BSL7 / S-TIM2* is a ready-made case.

## Step 3: reproduce the performance

Run the same analyses the original report shows: first-order data, spots and fans, MTF, distortion, field curves. Differences come from three places:

- glass data (model glass against the real melt);
- ray aiming (turn on aiming at the stop for wide-angle designs);
- the definition of RMS. Here it is about the centroid; Zemax can report it about the chief ray.

Save a version named "as imported" before changing anything. Specs → *Start from the current design* then turns its performance into requirements, so any later change that breaks them shows on the status bar.

## Step 4: try a stock lens for a custom element

**App:** Analysis → Stock lens, choose the element's first and last rows. **Python:**

```python
s = eng.stock_match(prescription=p, first=0, last=2, max_candidates=6, **base)
```

For the Tutorial 1 doublet (f = 100 mm, clear aperture 21.4 mm, design RMS 2.45 µm), the best candidates are:

| Candidate | RMS spot (µm) |
| --- | --- |
| ACH N-BK7/N-SF11 f100 D25.4 | 10.4 |
| PCX N-BK7 f100 D25.4 | 51.6 |
| BCX N-BK7 f100 D25.4 | 56.8 |

Each candidate's air spaces were re-optimized with the EFL held. So a stock achromat costs a factor of four in spot size here; whether that is acceptable is a system decision. The generic catalog is formula-built. Before ordering, load the vendor's own Zemax files as a user catalog (`catalog: [{name, rows}]`) and re-run, so the radii and glasses are the real part's.

## Step 5: keep a history

File → Version history keeps named snapshots, plus automatic ones before large operations; **Restore** returns to a version. Specs → *Compare designs* sets any version (or another design file) against the current design, metric by metric, and lists everything that differs, from radii to coatings, gratings, freeform terms, and the light. Undo and redo cover the session in between. File → Export for Python/CLI writes the design as the JSON request the Python package and `pt api` read. Put that file under version control alongside the .zmx.

## Going further

- **Give each candidate lens a version.** Save a version for the imported design, one for each stock candidate, and one for the re-optimized result. *Compare designs* then works as a change log you can paste into a design review.
- **Share exactly what you looked at.** File → *Share this design* puts the whole design in a link. Adding `&view=mtf` (or any view) to an app address with `#example=` opens a colleague straight on the plot you mean.
- **Leave notes for the next owner.** The comments button in the header attaches notes to a surface or a view; they travel with the design and print in the report.

## Run this tutorial from Python

The whole tutorial as one script, `python/examples/tutorials/t04_zemax.py` (set up as in Tutorial 1). It writes a small `.zmx` file of a colleague's doublet so it runs anywhere; set `ZMX_FILE` to your own file to take over a real design. It runs in about a second and writes `doublet.request.json`.

```python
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
```

Expected output:

```text
Step 1  4 rows, 3 wavelengths, fields [[0.0, 0.0], [0.0, 0.7], [0.0, 1.0]], aimed at the stop
Step 1  warning: glass SF5-MELT7: not in the built-in catalog, modeled from n_d = 1.6727 and V_d = 32.25
Step 2  row 1: Catalog {"Catalog": {"name": "N-BK7"}}
Step 2  row 2: Cauchy {"Cauchy": {"a": 1.6410599910977743, "b": 0.01092304448274605, "c": 0.
Step 2  database specs/SCHOTT-optical/N-SF5: nd 1.6727, Vd 32.25 (the file says 1.6727, 32.25)
Step 3  as imported:   {'efl': 99.992, 'rms_um': [1.3, 2.25, 3.68], 'distortion_percent': -0.0006}
Step 3  real N-SF5:    {'efl': 99.993, 'rms_um': [2.37, 2.11, 2.86], 'distortion_percent': -0.0006}
Step 4  design RMS 2.45 µm, element f 100.0 mm, clear aperture 21.4 mm
Step 4    ACH N-BK7/N-SF11 f100 D25.4    RMS 10.4 µm
Step 4    PCX N-BK7 f100 D25.4           RMS 51.5 µm
Step 4    BCX N-BK7 f100 D25.4           RMS 56.8 µm
Step 5  wrote doublet.request.json; changed since import: [(2, 'material')]
Step 5  read back: 4 rows
```
