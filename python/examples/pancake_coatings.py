"""Design the coatings of a pancake lens with population searches, then fold them into the lens.

A pancake lens folds its light path three times between a half mirror and a reflective polarizer,
with quarter-wave films between them, so one circular polarization comes out (ideally 25 % of the
light: half lost at each pass through the half mirror). Two of its coatings are designed here:

1. the half mirror: five layers (high index, low index, silver, low, high) that should reflect and
   transmit half of both s and p light over 430–680 nm at 0° and 20°, without retardance. Its merit
   has many local minima, so a population search pays off: a local optimization, then differential
   evolution, the gorilla troops optimizer and CMA-ES, each from several seeds. Needle optimization
   goes further by adding layers where they help;
2. a 48-layer reflective polarizer (birefringent n = 1.80/1.57 against isotropic 1.57): reflect p
   (the block axis), pass s. With this few layers it cannot block everything; the search shows how
   far each method gets, and needle optimization grows it to 60 layers.

Then both go into a flat folded pancake, and the folded-path throughput is traced for both circular
inputs.

    python python/examples/pancake_coatings.py
"""
import json
import pathlib
import statistics
import time

import polartrace as pt

HOST = {"Constant": {"n": 1.57, "k": 0}}
iso = lambda n, k=0.0: {"Iso": {"Constant": {"n": n, "k": k}}}
layer = lambda medium, nm: {"Layer": {"medium": medium, "thickness": {"Nm": nm}, "label": ""}}
BIRE = {"Biaxial": {"n": [{"Constant": {"n": 1.80, "k": 0}}, HOST, HOST], "phi_deg": 0, "theta_deg": 0, "psi_deg": 0}}
BAND = [0.43, 0.68]


def half_mirror_request():
    coat = {"name": "half mirror", "items": [layer(iso(2.30), 60), layer(iso(1.46), 60), layer(iso(0.13, 3.3), 10),
                                             layer(iso(1.46), 60), layer(iso(2.30), 60)]}
    targets = []
    for aoi in (0, 20):
        targets += [{"quantity": q, "wl": BAND, "aoi_deg": aoi, "points": 11, "value": 0.5} for q in ("Rs", "Rp", "Ts", "Tp")]
        targets += [{"quantity": q, "wl": BAND, "aoi_deg": aoi, "points": 11, "value": 0} for q in ("retardance_r", "retardance_t")]
    return dict(coating=coat, n_in=HOST, n_out=HOST, targets=targets, max_iter=60,
                variables=[{"layer": i, "min": 0, "max": 40 if i == 2 else 250} for i in range(5)])


def polarizer_request(pairs=24):
    items = []
    for k in range(pairs):  # a chirped quarter-wave stack across the band
        c = BAND[0] + (BAND[1] - BAND[0]) * k / (pairs - 1)
        items += [layer(BIRE, 1000 * c / (4 * 1.685)), layer(iso(1.57), 1000 * c / (4 * 1.57))]
    targets = []
    for aoi in (0, 15):
        targets += [{"quantity": "Rp", "wl": BAND, "aoi_deg": aoi, "points": 26, "value": 1, "kind": "min"},
                    {"quantity": "Ts", "wl": BAND, "aoi_deg": aoi, "points": 26, "value": 1, "kind": "min"}]
    return dict(coating={"name": "reflective polarizer", "items": items}, n_in=HOST, n_out=HOST, targets=targets,
                max_iter=30, variables=[{"layer": i, "min": 20, "max": 160} for i in range(2 * pairs)])


def mean_of(result, quantity):
    vals = [v for t in result["targets"] if t["quantity"] == quantity for v in t["now"]]
    return sum(vals) / len(vals)


def pancake(half_mirror, polarizer):
    """A flat folded pancake in n = 1.57, as in crates/pt-core/examples/pancake.rs."""
    qwp = {"name": "QWP", "items": [layer({"Biaxial": {"n": [{"Constant": {"n": 1.67, "k": 0}}, HOST, HOST], "phi_deg": 45, "theta_deg": 0, "psi_deg": 0}}, 1375)]}
    row = lambda t, coat, mirror=False: dict(pt.row(None, t, HOST, 20), coating=coat, mirror=mirror)
    rows = [row(5, half_mirror), row(1, qwp), row(-1, polarizer, True), row(-5, qwp), row(5, half_mirror, True),
            row(1, qwp), row(10, polarizer), pt.row(None, 0, HOST, None)]
    return {"name": "pancake", "ambient": HOST, "rows": rows}


with pt.Engine() as eng:
    print("1. Half mirror (5 layers, merit: R = T = 0.5 for s and p, no retardance; 0° and 20°, 430–680 nm)")
    hm = half_mirror_request()
    t = time.time()
    local = eng.coating_optimize(**hm)
    print(f"   local optimization from the start:     merit {local['merit']:.5f}  ({time.time() - t:.1f} s)")
    best = local
    for strategy, generations in (("differential_evolution", 100), ("gorilla", 50), ("cma_es", 100)):
        t = time.time()
        runs = [eng.coating_optimize(**hm, strategy=strategy, population=30, generations=generations, seed=s) for s in range(1, 9)]
        m = [r["merit"] for r in runs]
        print(f"   {strategy:23} 8 seeds: best {min(m):.5f}  median {statistics.median(m):.5f}  "
              f"({runs[0]['search']['evaluations']} evaluations a run, {time.time() - t:.1f} s)")
        best = min(runs + [best], key=lambda r: r["merit"])
    t = time.time()
    grown = eng.coating_optimize(**hm, strategy="needle")
    print(f"   needle optimization (adds layers):     merit {grown['merit']:.5f}  now {grown['layers']} layers, "
          f"{grown['thickness_nm']:.0f} nm  ({time.time() - t:.1f} s)")
    best = min([grown, best], key=lambda r: r["merit"])
    hm_coat = best["coating"]
    print(f"   best ({len(hm_coat['items'])} layers):", ", ".join(f"{x['Layer']['thickness']['Nm']:.1f}" for x in hm_coat["items"]), "nm;",
          f"Rs {mean_of(best, 'Rs'):.3f}  Rp {mean_of(best, 'Rp'):.3f}  Ts {mean_of(best, 'Ts'):.3f}  Tp {mean_of(best, 'Tp'):.3f}")

    print("\n2. Reflective polarizer (48 layers; block p, pass s; 0° and 15°)")
    rp = polarizer_request()
    start = eng.coating_optimize(**dict(rp, max_iter=0))
    print(f"   chirped start:            mean Rp {mean_of(start, 'Rp'):.3f}  mean Ts {mean_of(start, 'Ts'):.4f}")
    rp_best = None
    for label, extra in (("local", {}), ("gorilla + polish", dict(strategy="gorilla", population=40, generations=30, seed=1)),
                         ("needle (up to 60 layers)", dict(strategy="needle", needles=30, max_layers=60, max_iter=20))):
        t = time.time()
        r = eng.coating_optimize(**dict(rp, **extra))
        print(f"   {label:24}  mean Rp {mean_of(r, 'Rp'):.3f}  mean Ts {mean_of(r, 'Ts'):.4f}  merit {r['merit']:.4f}  "
              f"{r['layers']} layers  ({time.time() - t:.1f} s)")
        rp_best = r if rp_best is None or r["merit"] < rp_best["merit"] else rp_best

    print("\n3. Folded-path throughput (ideal lossless pancake: 0.25 for one circular input, 0 for the other)")
    demo_polarizer = json.loads((pathlib.Path(__file__).resolve().parents[2] / "examples" / "reflective_polarizer.json").read_text())
    designs = (("demo coatings (24 nm silver, 400-layer polarizer)", {"name": "hm", "items": [layer(iso(0.13, 3.3), 24)]}, demo_polarizer),
               ("designed half mirror, demo polarizer", hm_coat, demo_polarizer),
               (f"designed here ({len(hm_coat['items'])}-layer half mirror, {rp_best['layers']}-layer polarizer)", hm_coat, rp_best["coating"]))
    for name, h, p in designs:
        lens = pancake(h, p)
        print("  ", name)
        for aoi in (0, 10, 20):
            out = []
            for hand, jones in (("(1, +i)", [[0.70710678, 0], [0, 0.70710678]]), ("(1, −i)", [[0.70710678, 0], [0, -0.70710678]])):
                tr = eng.trace(prescription=lens, wl=0.55, polarization={"jones": jones},
                               source={"kind": "collimated", "fields": [[0, aoi]], "radius": 0.001, "n": 1})
                out.append(f"{hand} {tr['rays'][0]['transmission']:.4f}")
            print(f"     AOI {aoi:2}°: " + "   ".join(out))
