"""Time the batch tracer on the CPU and the GPU at every precision, and check each run against the CPU dd reference.

    cargo build --release -p pt-cli
    python3 tools/bench_batch.py            # 256 × 256 pupil grid per field (about 150k rays)
    python3 tools/bench_batch.py 1024       # about 2.4M rays

Set WGPU_ADAPTER_NAME to part of an adapter's name to pick one GPU among several.
"""
import json
import subprocess
import sys
from pathlib import Path

PT = Path(__file__).resolve().parent.parent / "target" / "release" / ("pt.exe" if sys.platform == "win32" else "pt")


def call(reqs):
    out = subprocess.run([str(PT), "api"], input="\n".join(json.dumps(r) for r in reqs) + "\n",
                         capture_output=True, text=True, check=True)
    return [json.loads(line) for line in out.stdout.splitlines()]


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 256
    d = call([{"cmd": "design_start", "kind": "triplet", "efl": 50, "fno": 4, "field_deg": 20}])[0]
    base = {"cmd": "trace_batch", "prescription": d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"],
            "source": dict(d["source"], n=n, pattern="grid"), "check": True, "output": "summary"}
    info = call([{"cmd": "gpu_info"}])[0]
    print("GPU:", f'{info["name"]} ({info["backend"]}, exact float ops: {info["exact"]})' if info.get("available") else info.get("reason"))
    runs = [("cpu", p) for p in ("f32", "df64", "f64", "qf128", "dd")]
    if info.get("available"):
        runs += [("gpu", p) for p in info["precisions"]]
    print(f'{"backend":8}{"precision":10}{"rays":>10}{"ms":>10}{"rays/s":>12}{"max |Δr| mm":>14}{"max |Δopl| mm":>15}{"fates≠":>8}')
    for backend, precision in runs:
        # the first GPU call of a process opens the device and compiles the kernel outside the timing; run twice anyway
        reqs = [dict(base, backend=backend, precision=precision)] * (2 if backend == "gpu" else 1)
        r = call(reqs)[-1]
        if "error" in r:
            print(f"{backend:8}{precision:10} error: {r['error']}")
            continue
        c = r["check"]
        print(f'{backend:8}{precision:10}{r["n"]:>10}{r["ms"]:>10.1f}{r["rays_per_s"]:>12.3e}{c["max_dr_mm"]:>14.2e}{c["max_dopl_mm"]:>15.2e}{c["fates_differ"]:>8}')


if __name__ == "__main__":
    main()
