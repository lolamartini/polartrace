"""Time the batch tracer on the CPU and the GPU at every precision, and check each run against the CPU dd reference.

    cargo build --release -p pt-cli
    python3 tools/bench_batch.py            # 256 × 256 pupil grid per field (about 150k rays)
    python3 tools/bench_batch.py 1024       # about 2.4M rays
    python3 tools/bench_batch.py --optimize 48   # the optimiser (8 variables, 15 iterations), 48 × 48 rays per field
    python3 tools/bench_batch.py --pol 256       # with the polarization, through an AR coating on every surface
    python3 tools/bench_batch.py --optimize --pol 32   # the optimiser with retardance, diattenuation and transmission

Set WGPU_ADAPTER_NAME to part of an adapter's name to pick one GPU among several.
"""
import json
import subprocess
import sys
import time
from pathlib import Path

PT = Path(__file__).resolve().parent.parent / "target" / "release" / ("pt.exe" if sys.platform == "win32" else "pt")


def call(reqs):
    out = subprocess.run([str(PT), "api"], input="\n".join(json.dumps(r) for r in reqs) + "\n",
                         capture_output=True, text=True, check=True)
    return [json.loads(line) for line in out.stdout.splitlines()]


def coat(prescription):
    """The prescription with a quarter-wave MgF2 layer on every surface but the image."""
    ar = {"name": "ar", "items": [{"Layer": {"medium": {"Iso": {"Constant": {"n": 1.38, "k": 0}}}, "thickness": {"Qwot": {"at_um": 0.55}}, "label": ""}}]}
    rows = [dict(r, coating=ar) for r in prescription["rows"][:-1]] + prescription["rows"][-1:]
    return dict(prescription, rows=rows)


def optimize(d, n, info, pol):
    """Time one optimisation with the full tracer and with the batch tracer on each backend and precision."""
    variables = [{"row": i, "param": "curvature"} for i in range(6)] + [{"row": 1, "param": "thickness", "min": 0.5}, {"row": 3, "param": "thickness", "min": 0.5}]
    operands = {"efl": {"value": 50, "weight": 100}}
    if pol:
        operands.update({"retardance": {"value": 0, "weight": 10}, "diattenuation": {"value": 0, "weight": 100}, "transmission_min": {"value": 0.99, "weight": 10}})
    base = {"cmd": "optimize", "prescription": coat(d["prescription"]) if pol else d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"],
            "source": dict(d["source"], n=n, pattern="grid"), "variables": variables,
            "operands": operands, "max_iter": 15}
    runs = [("full tracer", {}), ("cpu f64", {"backend": "cpu"}), ("cpu dd", {"backend": "cpu", "precision": "dd"}),
            ("cpu qf128", {"backend": "cpu", "precision": "qf128"})]
    if info.get("available"):
        runs += [("gpu " + p, {"backend": "gpu", "precision": p}) for p in info["precisions"]]
    print(f'{"merit traced by":16}{"merit":>18}{"iterations":>11}{"evaluations":>12}{"s":>9}')
    for label, extra in runs:
        # time a warm-up (process start, GPU device, kernel compile, one merit) and subtract it
        warm = dict(base, max_iter=0, **extra)
        t0 = time.time()
        call([warm])
        t1 = time.time()
        r = call([warm, dict(base, **extra)])[-1]
        dt = (time.time() - t1) - (t1 - t0)
        if "error" in r:
            print(f"{label:16} error: {r['error']}")
            continue
        print(f'{label:16}{r["merit"]:>18.10g}{r["iterations"]:>11}{r["evaluations"]:>12}{dt:>9.2f}')


def main():
    args = [a for a in sys.argv[1:] if a not in ("--optimize", "--pol")]
    pol = "--pol" in sys.argv
    n = int(args[0]) if args else (48 if "--optimize" in sys.argv else 256)
    d = call([{"cmd": "design_start", "kind": "triplet", "efl": 50, "fno": 4, "field_deg": 20}])[0]
    base = {"cmd": "trace_batch", "prescription": coat(d["prescription"]) if pol else d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"],
            "source": dict(d["source"], n=n, pattern="grid"), "check": True, "output": "summary", "polarization": pol}
    info = call([{"cmd": "gpu_info"}])[0]
    print("GPU:", f'{info["name"]} ({info["backend"]}, exact float ops: {info["exact"]})' if info.get("available") else info.get("reason"))
    if "--optimize" in sys.argv:
        optimize(d, n, info, pol)
        return
    runs = [("cpu", p) for p in ("f32", "df64", "f64", "qf128", "dd")]
    if info.get("available"):
        runs += [("gpu", p) for p in info["precisions"]]
    print(f'{"backend":8}{"precision":10}{"rays":>10}{"ms":>10}{"rays/s":>12}{"max |Δr| mm":>14}{"max |Δopl| mm":>15}{"fates≠":>8}' + (f'{"max |ΔPRT|":>12}' if pol else ""))
    for backend, precision in runs:
        # the first GPU call of a process opens the device and compiles the kernel outside the timing; run twice anyway
        reqs = [dict(base, backend=backend, precision=precision)] * (2 if backend == "gpu" else 1)
        r = call(reqs)[-1]
        if "error" in r:
            print(f"{backend:8}{precision:10} error: {r['error']}")
            continue
        c = r["check"]
        print(f'{backend:8}{precision:10}{r["n"]:>10}{r["ms"]:>10.1f}{r["rays_per_s"]:>12.3e}{c["max_dr_mm"]:>14.2e}{c["max_dopl_mm"]:>15.2e}{c["fates_differ"]:>8}'
              + (f'{c["max_dprt"]:>12.2e}' if pol else ""))


if __name__ == "__main__":
    main()
