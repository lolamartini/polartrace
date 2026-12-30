# Tutorial 6: automation — scripts, notebooks, batch studies, and parallel runs

## In the app: the Script tab

Scripts are JavaScript and run against the same engine as the tabs. The API is:

- `pt.design.prescription`: the current design;
- `pt.req(cmd, fields)`: a request filled with the design's wavelengths and source;
- `pt.call(request)`: runs a request and returns the JSON;
- `plot({x, xlabel, ylabel, series})`, `table(rows)` and `print(...)`: output;
- `pt.progress(f)`: the progress bar.

The Example menu of the tab has ready scripts. One of them bends the first lens and plots the RMS spot of every field:

```javascript
const base = pt.design.prescription, xs = [], rms = [];
for (let k = -10; k <= 10; k++) {
  const p = JSON.parse(JSON.stringify(base)), dc = k * 0.002;
  for (const i of [0, 1]) if (typeof p.rows[i].radius === 'number') p.rows[i].radius = 1 / (1 / p.rows[i].radius + dc);
  const s = pt.call(pt.req('spots', { prescription: p }));
  xs.push(dc); rms.push(s.fields.map((f) => f.rms * 1000));
  pt.progress((k + 10) / 20);
}
plot({ x: xs, xlabel: 'Added curvature (1/mm)', ylabel: 'RMS spot (µm)',
       series: rms[0].map((_, i) => ({ name: 'field ' + (i + 1), y: rms.map((v) => v[i]) })) });
```

Other examples plot chromatic focal shift against wavelength and run custom scans. Scripts are saved with the design but kept out of undo.

## In the app: the notebook

Switch the Script tab to **Notebook** to keep a study as text and code cells. Code cells run top to bottom in one worker, so later cells see earlier variables, and each cell's output sits under it. **Live** re-runs the whole notebook after every design edit, so the plots follow the design. **Export HTML** writes the code and its results as one page for a review. The notebook is saved with the design.

## In Python: batch studies

File → Export for Python/CLI writes the design as a request. `pt.load_request(path)` reads it back, and `eng.call_many([...])` sends a list of requests in one round trip.

This study scans the Tutorial 1 doublet's flint over every Schott flint in the database. It re-optimizes each candidate and tabulates the result:

```python
import polartrace as pt
req = pt.load_request("doublet.json")
with pt.Engine() as eng:
    flints = [x for x in eng.rii_catalog(shelf="specs", query="N-SF", limit=200)["pages"] if x["has_n"]]
    jobs = []
    for f in flints:
        q = dict(req, cmd="optimize", variables=V, operands=ops)
        q["prescription"] = dict(req["prescription"], rows=[dict(r) for r in req["prescription"]["rows"]])
        q["prescription"]["rows"][1]["material"] = {"RiiDb": {"page": f["page"]}}
        jobs.append(q)
    for f, r in zip(flints, eng.call_many(jobs)):
        print(f"{f['name']:10s} {r['now']['rms_um']:6.2f} µm  EFL {r['now']['efl']:.3f}")
```

`pt.report(eng, request, "out.html")` writes the same HTML design report as the app. `eng.metrics(prescription=p, requirements=[...], **base)` returns the Specs tab's metrics and pass/fail, for checks in a test suite. The examples in `python/examples` cover:

- overcoat sweeps;
- image contrast;
- stray light with a report;
- polarization Monte Carlo;
- fiber coupling and CAD export.

## Parallel runs

- **One request:** every request accepts `parallel: "auto" | "on" | "off"` and `threads`. Auto mode decides loop by loop from a timed first item ([technical reference §15.2](../technical-reference.md#152-the-parallel-module-and-the-auto-rule)). The response's `parallel` block records what it decided.
  - Example: the Tutorial 2 focus-only Monte Carlo ran 1 382 items in parallel and 97 353 serially, against a predicted 508 ms serial and 256 ms parallel on 2 threads.
- **Many requests:** use `call_many`, or Python's own process pool, with one `Engine` per process.
- **Reproducibility:** results do not depend on any of these choices. Per-item random streams make a parallel Monte Carlo bit-identical to a serial one (PAR-1/2).
- **In the web app:** Settings → Parallel runs chooses Auto, Always split, or Never split. The last run's prediction and actual time are shown, and the per-device cost rate is learned from your runs.

## Checking the engine on your machine

Two checks are available:

- **In the app:** the Verify tab replays 392 conformance cases on your device.
- **From the command line:**

```sh
pt validate              # 373 physics cases
node web/conformance.mjs # 542 requests, Rust vs JavaScript
```

Run both after installing on a new machine, and attach the output to a design review if your process requires tool qualification.

## Going further

- **Script the polarization solver.** The Script tab's examples *Q-H-Q settings for every polarization state* and *Achromatic half-wave plate: error against the number of plates* are short starting points that call `pol_synth` in a loop and plot the result. Tutorial 7 walks through the solver itself.
- **Batch from Python, in parallel.** For a study over many designs, give each worker process its own `pt.Engine()` and split the list between them. Results do not depend on how you split it.

## Run this tutorial from Python

The batch study above, complete: `python/examples/tutorials/t06_automation.py` (set up as in Tutorial 1). It writes the request file that File → Export for Python/CLI would write, sends one optimization per Schott N-SF flint in a single `call_many`, checks the winner against requirements the way a test suite would (the script stops with an error if one fails), and writes the design report. It runs in under a second.

```python
"""Tutorial 6: automation: a design file, a batch study in one round trip, checks for a test suite, a report.

The workbench's File → Export for Python/CLI writes a design as a JSON request; this script writes the same
file itself (the Tutorial 1 doublet) so it runs anywhere. It then tries every SCHOTT N-SF flint in the
doublet with a short optimization each, sent as one batch, checks the winner against requirements and
writes the HTML report.  Run:  python t06_automation.py
"""
import json
import polartrace as pt

SCHOTT = lambda name: {"RiiDb": {"page": "specs/SCHOTT-optical/" + name}}

# What File → Export for Python/CLI writes: the prescription with the source and wavelengths
design = {"format": "polartrace-request", "design": "Tutorial 1 doublet", "wl": 0.5875618, "wavelengths": [0.4861327, 0.5875618, 0.6562725],
          "source": pt.collimated(10.0, fields=[(0, 0), (0, 0.7), (0, 1.0)], n=7),
          "prescription": pt.prescription([pt.row(61.23, 3.80, SCHOTT("N-BK7"), 10.7), pt.row(-45.11, 1.00, SCHOTT("N-SF5"), 10.7),
                                           pt.row(-132.79, 97.54, pt.AIR, 10.7), pt.row(None, 0.0, pt.AIR)], name="Tutorial 1 doublet")}
json.dump(design, open("doublet.json", "w"), indent=1)

req = pt.load_request("doublet.json")  # the fields a request needs: prescription, wl, wavelengths, source
V = [{"row": 0, "param": "curvature"}, {"row": 1, "param": "curvature"}, {"row": 2, "param": "curvature"}, {"row": 2, "param": "thickness"}]
ops = {"spot_weight": 1, "efl": {"value": 100, "weight": 10}}

with pt.Engine() as eng:
    print("Engine  %s" % eng.call({"cmd": "version"})["engine"])

    # A batch study: one optimization per flint, all sent in one round trip
    flints = [x for x in eng.rii_catalog(shelf="specs", query="SCHOTT N-SF", limit=200)["pages"]
              if x["has_n"] and x["page"].startswith("specs/SCHOTT-optical/N-SF")]
    jobs = []
    for f in flints:
        q = dict(req, cmd="optimize", variables=V, operands=ops, max_iter=30)
        q["prescription"] = dict(req["prescription"], rows=[dict(r) for r in req["prescription"]["rows"]])
        q["prescription"]["rows"][1]["material"] = {"RiiDb": {"page": f["page"]}}
        jobs.append(q)
    results = sorted(zip(flints, eng.call_many(jobs)), key=lambda fr: fr[1]["now"]["rms_um"])
    print("Batch   %d flints optimized; best five:" % len(results))
    for f, r in results[:5]:
        print("          %-10s RMS %5.2f µm  EFL %.3f mm" % (f["name"], r["now"]["rms_um"], r["now"]["efl"]))

    # Checks for a test suite: the Specs tab's metrics and requirements
    best_f, best = results[0]
    p = dict(req["prescription"], rows=[dict(r) for r in req["prescription"]["rows"]])
    p["rows"][1]["material"] = {"RiiDb": {"page": best_f["page"]}}
    for v in best["variables"]:
        r = p["rows"][v["row"]]
        if v["param"] == "curvature":
            r["radius"] = 1 / v["value"]
        else:
            r[v["param"]] = v["value"]
    base = {k: req[k] for k in ("wl", "wavelengths", "source")}
    m = eng.metrics(prescription=p, requirements=[{"metric": "efl_mm", "min": 99.5, "max": 100.5},
                                                   {"metric": "rms_spot_um", "op": "<", "value": 3.0},
                                                   {"metric": "max_rms_spot_um", "op": "<", "value": 5.0},
                                                   {"metric": "f_number", "op": "<=", "value": 5.1}], **base)
    for c in m["requirements"]:
        print("Check   %-16s %-14s %9.4f  margin %+.4f  %s" % (c["metric"], c["target"], c["value"], c["margin"], "pass" if c["pass"] else "FAIL"))
    assert m["failed"] == 0, "a requirement failed"

    # The same HTML design report as the app's File → Design report
    pt.report(eng, dict(prescription=p, **base), "doublet_" + best_f["name"] + ".html")
    print("Report  wrote doublet_%s.html" % best_f["name"])
```

Expected output:

```text
Engine  rust
Batch   19 flints optimized; best five:
          N-SF5      RMS  2.45 µm  EFL 100.000 mm
          N-SF19     RMS  2.63 µm  EFL 100.000 mm
          N-SF2      RMS  2.70 µm  EFL 100.000 mm
          N-SF8      RMS  2.86 µm  EFL 100.001 mm
          N-SF64     RMS  3.84 µm  EFL 100.001 mm
Check   efl_mm           99.5 … 100.5    100.0003  margin +0.4997  pass
Check   rms_spot_um      < 3               2.4394  margin +0.5606  pass
Check   max_rms_spot_um  < 5               2.7284  margin +2.2716  pass
Check   f_number         <= 5.1            5.0000  margin +0.1000  pass
Report  wrote doublet_N-SF5.html
```

The optimizer's RMS (2.45 µm) and the metric `rms_spot_um` (2.44 µm) differ slightly because the metric traces its own pupil grid for every field and wavelength. `eng.metrics(...)["catalog"]` lists every metric a requirement can name.
