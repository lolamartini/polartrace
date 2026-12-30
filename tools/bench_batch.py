"""Time the batch tracer on the CPU and the GPU at every precision, and check each run against the CPU dd reference.

One thing at a time, for work on the engine. For figures to quote, run tools/bench.py: everything, repeated, on a quiet machine.

    cargo build --release -p pt-cli
    python3 tools/bench_batch.py            # 256 × 256 pupil grid per field (about 150k rays)
    python3 tools/bench_batch.py 1024       # about 2.4M rays
    python3 tools/bench_batch.py --optimize 48   # the optimizer (8 variables, 15 iterations), 48 × 48 rays per field
    python3 tools/bench_batch.py --pol 256       # with the polarization, through an AR coating on every surface
    python3 tools/bench_batch.py --optimize --pol 32   # the optimizer with retardance, diattenuation and transmission
    python3 tools/bench_batch.py --tolerance 500       # tolerancing: the sensitivity table and 500 Monte Carlo trials
    python3 tools/bench_batch.py --tolerance --pol 500 # the same, with the polarization figures through AR coatings
    python3 tools/bench_batch.py --spots 256           # the spots command, 256 × 256 rays per field
    python3 tools/bench_batch.py --global 16           # differential evolution (population 60, 30 generations), 16 × 16 rays per field
    python3 tools/bench_batch.py --mtf 255             # the MTF (three wavelengths, through focus) from a 255 × 255 pupil
    python3 tools/bench_batch.py --mesh 200            # a lens whose front is a mesh of 2 × 200 × 200 triangles, 256 × 256 rays
    python3 tools/bench_batch.py --plaid               # polarization on, off and plaid mode at 1e6, 1e7 and 1e8 rays, CPU and GPU
    python3 tools/bench_batch.py --plaid 1e6 1e9       # the same at the ray counts given
    python3 tools/bench_batch.py --plaid --precision df64 1e7   # in another precision (default f32)
    python3 tools/bench_batch.py --plaid --only plaid 1e9 1e10  # only some rows: any of pol, geo, plaid, cpu, gpu
    python3 tools/bench_batch.py --plaid --aim --only plaid 1e8 # the rays aimed at the stop (plaid on the GPU aims them there)

To run all of these one after another, unattended: python3 tools/bench_all.py (see that file).

Set WGPU_ADAPTER_NAME to part of an adapter's name to pick one GPU among several.

Everything printed is also saved, line by line as it is printed, to bench-results/ (one file per run,
named by date, time and arguments, never overwritten), so the results survive a closed window or an
interrupted run; --out FILE saves to FILE instead. Each file starts with the commit, the machine and the GPU.
Every trace row (the default run and --plaid) is also appended to bench-results/history.csv (date, commit,
machine, GPU, options, mode, backend, precision, rays, ms, rays/s, deviations or phases), so runs can be
compared as the code changes.
"""
import csv
import json
import os
import platform
import subprocess
import sys
import time
from pathlib import Path

PT = Path(__file__).resolve().parent.parent / "target" / "release" / ("pt.exe" if sys.platform == "win32" else "pt")


def call(reqs):
    out = subprocess.run([str(PT), "api"], input="\n".join(json.dumps(r) for r in reqs) + "\n",
                         capture_output=True, text=True, check=True)
    return [json.loads(line) for line in out.stdout.splitlines()]


def timed(warm, req):
    """Run `warm` (process start, GPU device, kernel compile), then time `req` alone in the same process: (response, seconds)."""
    proc = subprocess.Popen([str(PT), "api"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        def ask(r):
            proc.stdin.write(json.dumps(r) + "\n")
            proc.stdin.flush()
            return json.loads(proc.stdout.readline())
        ask(warm)
        t0 = time.perf_counter()
        r = ask(req)
        return r, time.perf_counter() - t0
    finally:
        proc.stdin.close()
        proc.wait()


def coat(prescription):
    """The prescription with a quarter-wave MgF2 layer on every surface but the image."""
    ar = {"name": "ar", "items": [{"Layer": {"medium": {"Iso": {"Constant": {"n": 1.38, "k": 0}}}, "thickness": {"Qwot": {"at_um": 0.55}}, "label": ""}}]}
    rows = [dict(r, coating=ar) for r in prescription["rows"][:-1]] + prescription["rows"][-1:]
    return dict(prescription, rows=rows)


def optimize(d, n, info, pol):
    """Time one optimization with the full tracer and with the batch tracer on each backend and precision."""
    variables = [{"row": i, "param": "curvature"} for i in range(6)] + [{"row": 1, "param": "thickness", "min": 0.5}, {"row": 3, "param": "thickness", "min": 0.5}]
    operands = {"efl": {"value": 50, "weight": 100}}
    if pol:
        operands.update({"retardance": {"value": 0, "weight": 10}, "diattenuation": {"value": 0, "weight": 100}, "transmission_min": {"value": 0.99, "weight": 10}})
    base = {"cmd": "optimize", "prescription": coat(d["prescription"]) if pol else d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"],
            "source": dict(d["source"], n=n, pattern="grid"), "variables": variables,
            "operands": operands, "max_iter": 15}
    runs = [("default", {}), ("full tracer", {"backend": "full"}), ("cpu f64", {"backend": "cpu"}), ("cpu dd", {"backend": "cpu", "precision": "dd"}),
            ("cpu qf128", {"backend": "cpu", "precision": "qf128"})]
    if info.get("available"):
        runs += [("gpu " + p, {"backend": "gpu", "precision": p}) for p in info["precisions"]]
        # the same with the rays aimed at the stop on the GPU too
        runs += [("gpu " + p + " gpu aim", {"backend": "gpu", "precision": p, "gpu_aim": True}) for p in ("df64", "qf128")]
    print(f'{"merit traced by":22}{"merit":>18}{"iterations":>11}{"evaluations":>12}{"s":>9}')
    for label, extra in runs:
        # a warm-up (GPU device, kernel compiles, one merit at a smaller grid so no aim is reused) first, untimed
        warm = dict(base, max_iter=0, source=dict(base["source"], n=max(2, n // 2)), **extra)
        r, dt = timed(warm, dict(base, **extra))
        if "error" in r:
            print(f"{label:16} error: {r['error']}")
            continue
        print(f'{label:22}{r["merit"]:>18.10g}{r["iterations"]:>11}{r["evaluations"]:>12}{dt:>9.2f}')


def tolerance(d, trials, info, pol):
    """Time one tolerance run (sensitivity table and Monte Carlo) with the full tracer and with the batch tracer."""
    base = {"cmd": "tolerance", "prescription": coat(d["prescription"]) if pol else d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"],
            "source": d["source"], "n": 15, "criterion": "retardance_rms_deg" if pol else "rms_spot_um",
            "tolerances": {"radius_frac": 0.002, "thickness_mm": 0.02, "decenter_mm": 0.01, "tilt_deg": 0.01, "index": 0.0005},
            "monte_carlo": {"trials": trials, "seed": 1}}
    runs = [("full tracer", {}), ("cpu f64", {"backend": "cpu"}), ("cpu qf128", {"backend": "cpu", "precision": "qf128"})]
    if info.get("available"):
        runs += [("gpu " + p, {"backend": "gpu", "precision": p}) for p in info["precisions"]]
    print(f'{"traced by":14}{"nominal":>16}{"MC p90":>16}{"lost":>6}{"s":>9}')
    for label, extra in runs:
        warm = dict(base, monte_carlo={"trials": 2, "seed": 9}, **extra)
        r, dt = timed(warm, dict(base, **extra))
        if "error" in r:
            print(f"{label:14} error: {r['error']}")
            continue
        print(f'{label:14}{r["nominal"]:>16.10g}{r["monte_carlo"]["p90"]:>16.10g}{r["monte_carlo"]["lost"]:>6}{dt:>9.2f}')


def spots(d, n, info):
    """Time the spots command with the full tracer and with the batch tracer."""
    base = {"cmd": "spots", "prescription": d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"], "source": dict(d["source"], n=n, pattern="grid")}
    runs = [("full tracer", {}), ("cpu f64", {"backend": "cpu"}), ("cpu qf128", {"backend": "cpu", "precision": "qf128"})]
    if info.get("available"):
        runs += [("gpu " + p, {"backend": "gpu", "precision": p}) for p in info["precisions"]]
    print(f'{"traced by":14}{"rms_at_best mm":>22}{"s":>9}')
    for label, extra in runs:
        r, dt = timed(dict(base, source=dict(base["source"], n=8), **extra), dict(base, **extra))
        if "error" in r:
            print(f"{label:14} error: {r['error']}")
            continue
        print(f'{label:14}{r["rms_at_best"]:>22.15g}{dt:>9.2f}')


def global_search(d, n, info):
    """Time differential evolution (each generation's merits in one call) with the full tracer and the batch tracer."""
    base = {"cmd": "global_optimize", "prescription": d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"],
            "source": dict(d["source"], n=n, pattern="grid"), "variables": [{"row": i, "param": "curvature"} for i in range(6)],
            "operands": {"efl": {"value": 50, "weight": 100}}, "max_iter": 10, "strategy": "differential_evolution", "population": 60, "generations": 30, "seed": 1}
    runs = [("default", {}), ("full tracer", {"backend": "full"}), ("cpu f64", {"backend": "cpu"})]
    if info.get("available"):
        runs += [("gpu " + p, {"backend": "gpu", "precision": p}) for p in info["precisions"]]
    print(f'{"traced by":14}{"merit":>18}{"s":>9}')
    for label, extra in runs:
        r, dt = timed(dict(base, generations=1, population=4, max_iter=0, **extra), dict(base, **extra))
        if "error" in r:
            print(f"{label:14} error: {r['error']}")
            continue
        print(f'{label:14}{r["merit"]:>18.10g}{dt:>9.2f}')


def mtf(d, n, info):
    """Time the MTF (three wavelengths and a through-focus scan) from an n × n pupil, with the full tracer and the batch tracer."""
    m = 1
    while m < 2 * n:
        m *= 2
    base = {"cmd": "mtf", "prescription": d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"], "source": d["source"],
            "field_index": 1, "n": n, "m": m, "nu_steps": 50, "through_focus": {"steps": 11}}
    runs = [("full tracer", {}), ("cpu f64", {"backend": "cpu"}), ("cpu qf128", {"backend": "cpu", "precision": "qf128"})]
    if info.get("available"):
        runs += [("gpu " + p, {"backend": "gpu", "precision": p}) for p in info["precisions"]]
    print(f'{"traced by":14}{"MTF at cutoff/4 (T)":>22}{"rms waves":>22}{"s":>9}')
    for label, extra in runs:
        r, dt = timed(dict(base, n=9, m=32, **extra), dict(base, **extra))
        if "error" in r:
            print(f"{label:14} error: {r['error']}")
            continue
        print(f'{label:14}{r["tangential"][12]:>22.15g}{r["wavelengths"][0]["rms_waves"]:>22.15g}{dt:>9.2f}')


def mesh(n, info):
    """Time trace_batch through a lens whose front is a faceted sphere of 2n² triangles (256 × 256 rays)."""
    import math
    r, h = 30.0, 12.0
    pt = lambda i, j: (lambda x, y: [x, y, r - math.sqrt(r * r - x * x - y * y)])(-h + 2 * h * i / n, -h + 2 * h * j / n)
    tris = []
    for i in range(n):
        for j in range(n):
            a, b, c, e = pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)
            tris += [a + b + c, a + c + e]
    glass = {"Constant": {"n": 1.5, "k": 0}}
    air = {"Constant": {"n": 1.0, "k": 0}}
    row = lambda **e: dict({"name": "", "radius": None, "conic": 0, "asphere": [], "thickness": 5.0, "material": glass, "semi_diameter": None, "mirror": False}, **e)
    sys_ = {"name": "faceted lens", "ambient": air, "rows": [row(kind="mesh", mesh=tris), row(radius=-40.0, thickness=30.0, material=air, semi_diameter=12.0), row(thickness=0.0, material=air)]}
    base = {"cmd": "trace_batch", "prescription": sys_, "wl": 0.55, "source": {"kind": "collimated", "fields": [[0, 0], [1, 2]], "radius": 11, "pattern": "grid", "n": 256},
            "check": True, "output": "summary"}
    runs = [("cpu", p) for p in ("f32", "df64", "f64", "qf128", "dd")]
    if info.get("available"):
        runs += [("gpu", p) for p in info["precisions"]]
    print(f"{2 * n * n} triangles")
    print(f'{"backend":8}{"precision":10}{"rays":>10}{"ms":>10}{"rays/s":>12}{"max |dr| mm":>14}{"fates!=":>8}   GPU ms: pack upload kernel download unpack visit')
    for backend, precision in runs:
        req = dict(base, backend=backend, precision=precision)
        res, _ = timed(dict(req, source=dict(base["source"], n=8)), req)
        if "error" in res:
            print(f"{backend:8}{precision:10} error: {res['error']}")
            continue
        c, g = res["check"], res.get("gpu_timing")
        phases = "   " + " ".join(f'{g[k]:.1f}' for k in ("pack", "upload", "kernel", "download", "unpack", "visit")) if g else ""
        print(f'{backend:8}{precision:10}{res["n"]:>10}{res["ms"]:>10.1f}{res["rays_per_s"]:>12.3e}{c["max_dr_mm"]:>14.2e}{c["fates_differ"]:>8}' + phases)


def plaid(d, sizes, info, precision, only, aimed=False):
    """Rays per second with the polarization, without it, and in plaid mode, on each backend, at each ray count."""
    backends = ["cpu"] + (["gpu"] if info.get("available") else [])
    modes = [("pol", "polarization on", {"polarization": True, "output": "summary"}),
             ("geo", "polarization off", {"output": "summary"}),
             ("plaid", "plaid", {"mode": "plaid"})]
    # a collimated beam on the first surface: nine groups (three fields, three wavelengths) of an n × n grid each
    # --aim: the design's own beam instead, every ray aimed at the stop (on the GPU in plaid mode, where it can)
    src = dict(d["source"], pattern="grid") if aimed else dict(d["source"], pattern="grid", aim="first", radius=5.0)
    groups = len(src.get("fields") or [0]) * len(d["wavelengths"])
    print(f"design: Cooke triplet 50 mm f/4, {groups} groups (fields × wavelengths), precision {precision}{', rays aimed at the stop' if aimed else ''}; a quarter-wave MgF2 coating on every surface for the polarization rows")
    print("end to end: the whole request (rays generated, traced, summed); trace: the tracing alone; GPU phases in ms")
    print(f'{"rays":>12} {"backend":8}{"mode":18}{"s":>8}{"end to end rays/s":>19}{"trace rays/s":>14}   phases (ms)')
    for size in sizes:
        n = max(2, round((size / groups * 4 / 3.141592653589793) ** 0.5))
        for backend in backends:
            for key, label, extra in modes:
                if only and not ({key, backend} >= only if len(only & {"cpu", "gpu"}) and len(only - {"cpu", "gpu"}) else (key in only or backend in only)):
                    continue
                base = {"cmd": "trace_batch", "prescription": coat(d["prescription"]) if key == "pol" else d["prescription"], "wl": d["wl"],
                        "wavelengths": d["wavelengths"], "source": dict(src, n=n), "backend": backend, "precision": precision}
                warm = dict(base, source=dict(src, n=64), **extra)
                r, dt = timed(warm, dict(base, **extra))
                if "error" in r:
                    print(f'{size:>12.0e} {backend:8}{label:18} error: {r["error"]}')
                    continue
                if key == "plaid":
                    ph = r["phases"]
                    phases = " ".join(f'{k} {ph[k]["ms"]:.0f}' for k in ("generate", "aim", "pack", "upload", "kernel", "download", "reduce", "trace") if k in ph)
                    phases += f'; {r["stream"]["chunks"]} chunks of {r["stream"]["chunk_rays"]}'
                    if r.get("aim"):
                        phases += f'; aimed on the {r["aim"]["on"]} in {r["aim"]["steps"]} steps'
                else:
                    g = r.get("gpu_timing")
                    phases = f'generate {r["ms_rays"]:.0f}' + ("".join(f' {k} {g[k]:.0f}' for k in ("pack", "upload", "kernel", "download", "unpack", "visit")) if g else f' trace {r["ms"]:.0f}')
                history({"options": " ".join(sys.argv[1:]), "polarization": key == "pol", "backend": backend, "precision": precision, "rays": r["n"],
                         "ms": round(r["ms"], 2), "rays_per_s": round(r["rays_per_s"]), "mode": label + (", aimed" if aimed else ""),
                         "end_to_end_rays_per_s": round(r["n"] / dt), "phases": phases})
                print(f'{r["n"]:>12} {backend:8}{label:18}{dt:>8.2f}{r["n"] / dt:>19.3e}{r["rays_per_s"]:>14.3e}   {phases}', flush=True)


def main():
    flags = ("--optimize", "--pol", "--tolerance", "--spots", "--global", "--mtf", "--mesh", "--plaid", "--aim")
    opts = {}
    argv = sys.argv[1:]
    for name in ("--precision", "--only"):
        if name in argv:
            i = argv.index(name)
            opts[name] = argv[i + 1]
            del argv[i:i + 2]
    args = [a for a in argv if a not in flags]
    if "--plaid" in sys.argv:
        d = call([{"cmd": "design_start", "kind": "triplet", "efl": 50, "fno": 4, "field_deg": 20}])[0]
        info = call([{"cmd": "gpu_info"}])[0]
        print("GPU:", f'{info["name"]} ({info["backend"]}, exact float ops: {info["exact"]})' if info.get("available") else info.get("reason"))
        RUN["gpu"] = info["name"] if info.get("available") else "none"
        plaid(d, [float(a) for a in args] or [1e6, 1e7, 1e8], info, opts.get("--precision", "f32"), set(opts.get("--only", "").split(",")) - {""}, "--aim" in sys.argv)
        return
    pol = "--pol" in sys.argv
    n = int(args[0]) if args else (48 if "--optimize" in sys.argv else 256)
    d = call([{"cmd": "design_start", "kind": "triplet", "efl": 50, "fno": 4, "field_deg": 20}])[0]
    base = {"cmd": "trace_batch", "prescription": coat(d["prescription"]) if pol else d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"],
            "source": dict(d["source"], n=n, pattern="grid"), "check": True, "output": "summary", "polarization": pol}
    info = call([{"cmd": "gpu_info"}])[0]
    print("GPU:", f'{info["name"]} ({info["backend"]}, exact float ops: {info["exact"]})' if info.get("available") else info.get("reason"))
    RUN["gpu"] = info["name"] if info.get("available") else "none"
    if "--optimize" in sys.argv:
        optimize(d, n, info, pol)
        return
    if "--global" in sys.argv:
        global_search(d, int(args[0]) if args else 16, info)
        return
    if "--spots" in sys.argv:
        spots(d, n, info)
        return
    if "--mesh" in sys.argv:
        mesh(int(args[0]) if args else 200, info)
        return
    if "--mtf" in sys.argv:
        mtf(d, int(args[0]) if args else 255, info)
        return
    if "--tolerance" in sys.argv:
        tolerance(d, int(args[0]) if args else 500, info, pol)
        return
    print("aim ms: generating the rays and aiming them at the stop (gpu: on the GPU in df64; * on the CPU)")
    runs = [("cpu", p, True) for p in ("f32", "df64", "f64", "qf128", "dd")]
    if info.get("available"):
        runs += [("gpu", p, True) for p in info["precisions"]]
        # the rays aimed at the stop on the CPU instead
        runs += [("gpu", "df64", False)]
    print(f'{"backend":8}{"precision":10}{"rays":>10}{"ms":>10}{"rays/s":>12}{"aim ms":>9}{"max |dr| mm":>14}{"max |dopl| mm":>15}{"fates!=":>8}' + (f'{"max |dPRT|":>12}' if pol else "")
          + "   GPU ms: pack upload kernel download unpack visit")
    for backend, precision, gpu_aim in runs:
        # a warm-up first (device, kernel compiles; on the GPU at full size, so its buffers are
        # allocated too), at slightly other wavelengths, so the timed request aims afresh
        req = dict(base, backend=backend, precision=precision, gpu_aim=gpu_aim)
        if backend == "gpu":
            warm = dict(req, wl=base["wl"] * 1.001, wavelengths=[w * 1.001 for w in base["wavelengths"]])
        else:
            warm = dict(req, source=dict(base["source"], n=8))
        r, _ = timed(warm, req)
        label = precision if gpu_aim or backend == "cpu" else precision + "*"
        if "error" in r:
            print(f"{backend:8}{label:10} error: {r['error']}")
            continue
        c = r["check"]
        g = r.get("gpu_timing")
        phases = "   " + " ".join(f'{g[k]:.1f}' for k in ("pack", "upload", "kernel", "download", "unpack", "visit")) if g else ""
        history({"options": " ".join(sys.argv[1:]), "polarization": pol, "backend": backend, "precision": label, "rays": r["n"], "ms": round(r["ms"], 2),
                 "rays_per_s": round(r["rays_per_s"]), "aim_ms": round(r["ms_rays"]), "max_dr_mm": c["max_dr_mm"], "max_dopl_mm": c["max_dopl_mm"],
                 "max_dprt": c.get("max_dprt", ""), "fates_differ": c["fates_differ"], "mode": "polarization on" if pol else "polarization off"})
        print(f'{backend:8}{label:10}{r["n"]:>10}{r["ms"]:>10.1f}{r["rays_per_s"]:>12.3e}{r["ms_rays"]:>9.0f}{c["max_dr_mm"]:>14.2e}{c["max_dopl_mm"]:>15.2e}{c["fates_differ"]:>8}'
              + (f'{c["max_dprt"]:>12.2e}' if pol else "") + phases)


RESULTS = Path(__file__).resolve().parent.parent / "bench-results"
# what every saved row carries: when, which code, which machine (set by save_output and main)
RUN = {}
HISTORY = ["date", "commit", "branch", "machine", "gpu", "options", "polarization", "backend", "precision", "rays", "ms", "rays_per_s", "aim_ms",
           "max_dr_mm", "max_dopl_mm", "max_dprt", "fates_differ", "mode", "end_to_end_rays_per_s", "phases"]
# ms and rays_per_s are trace_batch's own (the tracing); end_to_end_rays_per_s (--plaid rows) counts the whole request


def history(row):
    """Append one result to bench-results/history.csv (header written once)."""
    path = RESULTS / "history.csv"
    new = not path.exists()
    RESULTS.mkdir(parents=True, exist_ok=True)
    if not new:
        # a file from an older version of this script: rewrite it once with today's columns, keeping its rows
        with open(path, newline="", encoding="utf-8") as f:
            old = list(csv.DictReader(f))
            header = list(old[0].keys()) if old else []
        if header and header != HISTORY:
            with open(path, "w", newline="", encoding="utf-8") as f:
                w = csv.DictWriter(f, fieldnames=HISTORY, extrasaction="ignore")
                w.writeheader()
                w.writerows(old)
    with open(path, "a", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=HISTORY)
        if new:
            w.writeheader()
        w.writerow({**{k: RUN.get(k, "") for k in ("date", "commit", "branch", "machine", "gpu")}, **row})


def git(*args):
    try:
        return subprocess.run(["git", *args], cwd=RESULTS.parent, capture_output=True, text=True, timeout=10).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


class Tee:
    """Print to the terminal and to a file, flushing the file after every write."""

    def __init__(self, path):
        self.term, self.file = sys.stdout, open(path, "a", encoding="utf-8")

    def write(self, text):
        self.term.write(text)
        self.file.write(text)
        self.file.flush()

    def flush(self):
        self.term.flush()
        self.file.flush()


def save_output():
    """Send everything printed to a results file too; return its path."""
    if "--out" in sys.argv:
        i = sys.argv.index("--out")
        path = Path(sys.argv[i + 1])
        del sys.argv[i:i + 2]
    else:
        tag = "-".join(a.lstrip("-") for a in sys.argv[1:]) or "default"
        path = RESULTS / (time.strftime("%Y-%m-%d_%H-%M-%S") + "_" + tag + ".txt")
    path.parent.mkdir(parents=True, exist_ok=True)
    sys.stdout = Tee(path)
    commit = git("rev-parse", "--short", "HEAD")
    RUN.update(date=time.strftime("%Y-%m-%d %H:%M:%S"), commit=commit + ("+changes" if git("status", "--porcelain", "--untracked-files=no") else ""),
               branch=git("rev-parse", "--abbrev-ref", "HEAD"), machine=f"{platform.system()} {platform.release()}, {platform.machine()}, {os.cpu_count()} threads, {platform.processor()}".rstrip(", "))
    print("bench_batch.py " + " ".join(sys.argv[1:]) + "   (" + RUN["date"] + ")")
    print("code:", RUN["commit"] or "?", "on", RUN["branch"] or "?", "  machine:", RUN["machine"])
    print("results are saved to", path, "(trace rows also to", RESULTS / "history.csv)")
    return path


if __name__ == "__main__":
    out = save_output()
    main()
    print("saved to", out)
