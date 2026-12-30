"""The full speed test: one command, every figure, on a quiet machine.

    python3 tools/bench.py --quick     # a rehearsal of every part in a couple of minutes (its figures are not for quoting)
    python3 tools/bench.py             # the real run: leave the machine alone until it says it is done
    python3 tools/bench.py --all       # the engine's own tests on this machine and its card first, then the real run
                                       # (the browser's check comes last, after the timing; the browser timing is the last group)

It builds the engine and the workbench, waits until the machine is quiet, times the native engine and then the same
tracer in your own browser (a page opens by itself), and writes bench-results/<date>-<time>/:

    checks/        with --all: what each test suite printed
    report.md      every table, the figures for the website, and what to distrust
    results.json   every sample, with the machine, its power, temperature and load

    --only a,b     some groups only (--list names them)        --skip a,b     all but these
    --cap 60       seconds one sample may take (default 30, quick 3)
    --rounds 9     more samples a row (default 5, quick 2)     --wait 30      minutes to wait for quiet (default 10)
    --no-browser   without the browser part                    --no-build     use the binaries as they are
    --force        run on battery all the same                 --report DIR   write DIR's report.md again

How it times:
  * "seconds" is what a caller waits: from sending a request to the running engine to having its whole answer.
  * Every row is run and discarded first (device, kernels, buffers), then timed once a round, all rows of a group in
    turn and in alternating order, so that drift and heat fall on all of them alike. The report gives the median.
  * No two requests are the same: each has its wavelengths moved by some parts in 10^9, so no cache can answer one.
  * Answers are checked as well as timed. A row whose rays are lost or whose spots are wrong is not a result.
  * Sizes adapt: a row that would take too long here is made smaller or left out, and the report says so.

tools/bench_batch.py times one thing at a time, for work on the engine. WGPU_ADAPTER_NAME picks one GPU among several.
"""
import argparse
import csv
import http.server
import json
import math
import os
import platform
import queue
import re
import shutil
import statistics
import subprocess
import sys
import threading
import time
import webbrowser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from bench_batch import PT, coat  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
WSL = "microsoft" in platform.release().lower()
GROUPS = {
    "headline": "plaid mode on the GPU, a million to ten billion rays",
    "beams": "what the beam costs: every ray through, aimed at the stop, an image map, rays made by the host",
    "lenses": "one to twelve surfaces, and aspheres",
    "precision": "f32 to qf128 on the GPU, f32 to dd on the CPU",
    "accuracy": "each precision's spots against the CPU's dd",
    "cpu": "plaid mode on the processor, and how it scales with threads",
    "modes": "with polarization, geometry only, and plaid with and without polarization, on both",
    "polarized": "plaid mode with polarization on the GPU, ten million to a billion rays",
    "tasks": "optimizer, tolerancing, MTF, spots and global search: full tracer, CPU batch, GPU",
    "cold": "from starting the program to a million rays traced",
    "sustained": "a hundred billion rays in one request: heat, clocks, power",
    "browser": "the same tracer on WebGPU, and the Fast trace tab as a visitor finds it",
}
OPS = "refractions"


# ───────── the machine ─────────
def run_text(cmd, timeout=10):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, errors="replace").stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


NVSMI = shutil.which("nvidia-smi") or next((p for p in ("/usr/lib/wsl/lib/nvidia-smi", r"C:\Windows\System32\nvidia-smi.exe") if os.path.exists(p)), None)
NV_FIELDS = ["name", "utilization.gpu", "temperature.gpu", "power.draw", "clocks.sm", "pstate", "driver_version", "power.limit"]


def nvidia(gpu_name=""):
    """The NVIDIA card's state now (the one the engine names, if there are several), or None."""
    if not NVSMI:
        return None
    rows = list(csv.reader(run_text([NVSMI, "--query-gpu=" + ",".join(NV_FIELDS), "--format=csv,noheader,nounits"]).splitlines(), skipinitialspace=True))
    rows = [r for r in rows if len(r) == len(NV_FIELDS)]
    if not rows:
        return None
    # (the engine may be on another maker's card: this one's readings are not its)
    row = next((r for r in rows if r[0] and r[0] in gpu_name), None) if gpu_name else rows[0]
    if row is None:
        return None
    r = dict(zip(NV_FIELDS, row))

    def num(k):
        try:
            return float(r[k])
        except ValueError:
            return None
    return {"name": r["name"], "driver": r["driver_version"], "pstate": r["pstate"], "util": num("utilization.gpu"), "temp_c": num("temperature.gpu"),
            "power_w": num("power.draw"), "clock_mhz": num("clocks.sm"), "power_limit_w": num("power.limit")}


class Cpu:
    """Processor time used by the whole machine and by one process, in seconds, so the difference is everyone else."""

    @staticmethod
    def machine():
        """(busy, total) processor-seconds since boot, or None where this system does not say."""
        if sys.platform.startswith("linux"):
            v = [int(x) for x in open("/proc/stat").readline().split()[1:9]]
            tick = os.sysconf("SC_CLK_TCK")
            return (sum(v) - v[3] - v[4]) / tick, sum(v) / tick
        if sys.platform == "win32":
            import ctypes
            t = [ctypes.c_ulonglong() for _ in range(3)]
            if ctypes.windll.kernel32.GetSystemTimes(*(ctypes.byref(x) for x in t)):
                idle, kernel, user = (x.value / 1e7 for x in t)  # (the kernel time includes the idle time)
                return kernel + user - idle, kernel + user
        return None

    @staticmethod
    def process(proc):
        try:
            if sys.platform.startswith("linux"):
                f = open("/proc/%d/stat" % proc.pid).read().rsplit(")", 1)[1].split()
                return (int(f[11]) + int(f[12])) / os.sysconf("SC_CLK_TCK")
            if sys.platform == "win32":
                import ctypes
                t = [ctypes.c_ulonglong() for _ in range(4)]
                if ctypes.windll.kernel32.GetProcessTimes(ctypes.c_void_p(int(proc._handle)), *(ctypes.byref(x) for x in t)):
                    return (t[2].value + t[3].value) / 1e7
        except (OSError, ValueError, IndexError):
            pass
        return None


def windows_load():
    """Under WSL the Linux side cannot see what Windows is doing: ask Windows (percent), or None."""
    out = run_text(["powershell.exe", "-NoProfile", "-Command", "(Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average"], 20) if WSL else ""
    try:
        return float(out.replace(",", "."))
    except ValueError:
        return None


def on_battery():
    """True on battery, False on the mains, None when the system does not say."""
    if sys.platform == "win32":
        import ctypes
        b = (ctypes.c_ubyte * 12)()
        return {0: True, 1: False}.get(b[0]) if ctypes.windll.kernel32.GetSystemPowerStatus(ctypes.byref(b)) else None
    if sys.platform == "darwin":
        out = run_text(["pmset", "-g", "batt"])
        return None if not out else "Battery Power" in out
    seen = []
    for p in Path("/sys/class/power_supply").glob("*/online") if os.path.isdir("/sys/class/power_supply") else []:
        try:
            seen.append(p.read_text().strip() == "1")
        except OSError:
            pass
    return not any(seen) if seen else None


def machine():
    """What the report says about the machine: hardware and versions, no names or addresses."""
    cpu, ram = platform.processor(), None
    if sys.platform.startswith("linux"):
        m = re.search(r"model name\s*:\s*(.+)", open("/proc/cpuinfo").read())
        cpu = m.group(1) if m else cpu
        ram = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2 ** 30
    elif sys.platform == "darwin":
        cpu = run_text(["sysctl", "-n", "machdep.cpu.brand_string"]) or cpu
        ram = int(run_text(["sysctl", "-n", "hw.memsize"]) or 0) / 2 ** 30
    elif sys.platform == "win32":
        import ctypes
        import winreg
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as k:
            cpu = winreg.QueryValueEx(k, "ProcessorNameString")[0].strip()
        kb = ctypes.c_ulonglong()
        ctypes.windll.kernel32.GetPhysicallyInstalledSystemMemory(ctypes.byref(kb))
        ram = kb.value / 2 ** 20
    git = lambda *a: run_text(["git", "-C", str(ROOT)] + list(a))  # noqa: E731
    return {"cpu": cpu, "threads": os.cpu_count(), "ram_gb": round(ram, 1) if ram else None, "os": platform.system() + " " + platform.release() + (" (WSL)" if WSL else ""),
            "commit": git("rev-parse", "--short", "HEAD"), "uncommitted_changes": bool(git("status", "--porcelain", "--untracked-files=no"))}


def wait_quiet(minutes, say):
    """Wait until the processor and the card have been idle for ten seconds. Returns what was seen, and whether it got quiet."""
    end, calm, last, told = time.time() + 60 * minutes, 0, Cpu.machine(), 0
    while True:
        time.sleep(2)
        now = Cpu.machine()
        cpu = 100 * (now[0] - last[0]) / max(now[1] - last[1], 1e-9) if now and last else None
        last = now
        if WSL:
            cpu = max(x for x in (cpu, windows_load(), 0) if x is not None)
        g = nvidia()
        gpu = g and g["util"]
        calm = calm + 1 if (cpu or 0) < 10 and (gpu or 0) < 15 else 0
        state = {"cpu_percent": cpu and round(cpu, 1), "gpu_percent": gpu, "quiet": calm >= 5}
        if calm >= 5 or time.time() > end:
            return state
        if calm == 0 and time.time() - told > 20:
            told = time.time()
            say("waiting for quiet: processor %s %%, graphics card %s %% busy" % ("?" if cpu is None else round(cpu), "?" if gpu is None else round(gpu)))


# ───────── the engine ─────────
class Engine:
    """One `pt api` process that answers requests in turn, started again if it hangs or dies."""

    def __init__(self, timeout):
        self.timeout, self.proc = timeout, None

    def start(self):
        self.proc = subprocess.Popen([str(PT), "api"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8")
        lines = self.lines = queue.Queue()

        def read(out):
            for line in out:
                lines.put((time.perf_counter(), line))
            lines.put((0, None))
        threading.Thread(target=read, args=(self.proc.stdout,), daemon=True).start()

    def ask(self, req):
        """(answer, seconds from the request sent to the whole answer received)"""
        if self.proc is None:
            self.start()
        text = json.dumps(req) + "\n"
        t0 = time.perf_counter()
        try:
            self.proc.stdin.write(text)
            self.proc.stdin.flush()
            t1, line = self.lines.get(timeout=self.timeout)
        except queue.Empty:
            self.stop()
            return {"error": "no answer in %g s" % self.timeout}, self.timeout
        except OSError:
            line = None
        if line is None:
            self.stop()
            return {"error": "the engine stopped"}, 0.0
        return json.loads(line), t1 - t0

    def stop(self):
        if self.proc:
            self.proc.kill()
            self.proc.wait()
            try:
                self.proc.stdin.close()
            except OSError:
                pass  # (a request it never read)
            self.proc = None


def stay_awake():
    """Keep Windows from sleeping, and its screen on, while this program runs (a hidden browser page is a slow one)."""
    if os.name == "nt":
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | 0x1 | 0x2)


def checks():
    """The test suites of --all: (name, what it checks, command, why it cannot run here or None)."""
    node = shutil.which("node")
    has = lambda *c: subprocess.run(c, cwd=str(ROOT / "web"), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0  # noqa: E731
    js = lambda f: [node, str(ROOT / "web" / f)]  # noqa: E731
    no_node = None if node else "Node.js is not installed"
    return [
        ("engine tests", "every Rust test; those of the GPU backend run on this machine's own card", ["cargo", "test", "--release", "--no-fail-fast", "-p", "pt-core", "-p", "pt-api", "-p", "pt-gpu", "-p", "pt-cli"], None),
        ("physics validation", "published results and closed forms", [str(PT), "validate"], None),
        ("two engines", "the JavaScript engine against the native one", js("conformance.mjs"), no_node),
        ("browser GPU code", "what the browser sends the card against what the native engine does", js("gpu_check.mjs"), no_node),
        ("browser GPU", "the browser's GPU tracer in Chromium", js("gpu_browser.mjs"), no_node or (None if has(node, "-e", "require('playwright')") else "Playwright is not installed")),
        ("Python package", "its own tests", [sys.executable, "-m", "pytest", "-q", str(ROOT / "python")], None if has(sys.executable, "-c", "import pytest, numpy") else "pytest or numpy is not installed"),
    ]


def run_checks(out, say, problem, names=None):
    """Run them (those named, else all), one after another; a failure is noted and the rest go on."""
    rows = []
    (out / "checks").mkdir(exist_ok=True)
    for name, what, cmd, why in checks():
        if names is not None and name not in names:
            continue
        o = {"name": name, "what": what}
        rows.append(o)
        if why:
            o["result"] = "left out: " + why
            say("  %-20s %s" % (name, o["result"]))
            continue
        say("  %-20s running…" % name)
        log, t0 = out / "checks" / (name.replace(" ", "-") + ".txt"), time.time()
        with log.open("w", encoding="utf-8") as f:
            try:
                code = subprocess.run(cmd, cwd=str(ROOT), stdin=subprocess.DEVNULL, stdout=f, stderr=subprocess.STDOUT, timeout=2400, env=dict(os.environ, PYTHONUTF8="1", NO_COLOR="1", PYTHONPATH=str(ROOT / "python"))).returncode
            except subprocess.TimeoutExpired:
                code = "stopped after 40 minutes"
            except OSError as e:
                code = str(e)
        o["s"] = round(time.time() - t0, 1)
        text = log.read_text(encoding="utf-8", errors="replace")
        o["result"] = "passed" if code == 0 else "FAILED"
        if name == "engine tests":
            o["passed"] = sum(int(x) for x in re.findall(r"^test result: .*? (\d+) passed", text, re.M))
            o["failed"] = re.findall(r"^test (\S+) \.\.\. FAILED", text, re.M)
        if code != 0:
            o["log"] = log.relative_to(out).as_posix()
            problem("check failed: %s (%s)%s" % (name, o["log"], ": " + ", ".join(o["failed"][:8]) if o.get("failed") else "" if isinstance(code, int) else ": " + code))
        say("  %-20s %s in %s" % ("", o["result"], secs(o["s"])))
    return rows


class Row:
    """One line of a table: a request to time. `target`: rays wanted (None: a task of its own size)."""

    def __init__(self, key, label, req, target=None, surfaces=None, shrink=True, **info):
        self.key, self.label, self.req, self.target, self.surfaces, self.shrink = key, label, req, target, surfaces, shrink
        self.info = info


def how(req):
    """What a request asks of each ray, in words: mode, polarization, backend, precision, aim."""
    gpu = req.get("backend") == "gpu"
    if req["cmd"] != "trace_batch":
        return "batch tracer, %s, %s" % ("GPU" if gpu else "CPU", req.get("precision", "f64")) if req.get("backend") else "full tracer, CPU, f64"
    return ", ".join(["plaid" if req.get("mode") == "plaid" else "record per ray", "polarization" if req.get("polarization") else "no polarization", "GPU" if gpu else "CPU", req["precision"],
                      "aimed at the stop" if req["source"].get("aim") == "stop" else "not aimed"] + ["image map"] * ("image" in req) + ["rays from the host"] * (req.get("generate") == "host"))


METHODS = [
    ("plaid", "A ray carries position, direction and optical path; only sums over blocks of rays are kept. The fastest mode, and the one the headline is."),
    ("record per ray", "The same tracing, and a record of every ray read back and summed on the host."),
    ("polarization", "Also a 3 × 3 complex polarization matrix a ray, through every coating (characteristic matrices). In plaid mode the ray's transmission, diattenuation and retardance are computed where it was traced, and summed."),
    ("full tracer", "The engine's reference tracer: each ray's whole path with polarization, any surface or medium it knows, CPU, f64."),
    ("f32, df64, qf128", "One, two and four 32-bit floats: about 7, 14 and 29 digits. All three run on the GPU natively, f32 alone in a browser."),
    ("f64, dd", "One and two 64-bit floats: about 16 and 32 digits. CPU only; dd is the reference for accuracy."),
    ("surfaces", "Planes and conics in closed form, aspheres by Newton iteration."),
    ("aimed at the stop", "On the GPU: a fitted map gives each ray's start, then traces to the stop correct it."),
    ("rays a second", "Rays started, those an aperture stops included, over the caller's whole wait."),
]


def sized(req, rays):
    """The request with a pupil grid of about `rays` rays: a circle keeps π/4 of an n × n grid, in every group (field × wavelength)."""
    s = req["source"]
    groups = max(1, len(s.get("points") or s.get("fields") or [0])) * len(req["wavelengths"])
    return dict(req, source=dict(s, pattern="grid", n=max(2, round(math.sqrt(rays / groups * 4 / math.pi)))))


class Bench:
    def __init__(self, a, out):
        self.a, self.out, self.k = a, out, 0
        self.rounds = a.rounds or (2 if a.quick else 5)
        self.cap = a.cap or (3 if a.quick else 30)  # seconds a single sample may take
        self.aim_for = min(self.cap, 1 if a.quick else 4)  # and one whose size is free: long enough to time well
        self.engine = Engine(60 if a.quick else 300)
        self.res = {"quick": a.quick, "started": time.strftime("%Y-%m-%d %H:%M"), "machine": machine(), "groups": {}, "problems": []}

    def say(self, *x):
        print(time.strftime("%H:%M:%S"), *x, flush=True)

    def problem(self, text):
        self.res["problems"].append(text)
        self.say("  ! " + text)

    def save(self):
        (self.out / "results.json").write_text(json.dumps(self.res, indent=1, ensure_ascii=False), encoding="utf-8")

    def ask(self, req):
        """The request with its wavelengths moved by k parts in 10^9 (never twice the same), and its answer."""
        self.k += 1
        f = 1 + self.k * 1e-9
        return self.engine.ask(dict(req, wl=req["wl"] * f, wavelengths=[w * f for w in req["wavelengths"]]))

    def fit(self, row):
        """The ray count this machine can trace within the cap: small traces first, ten times larger each time."""
        n = min(1e5, row.target)
        self.ask(sized(row.req, n))  # (opens the device and compiles: says nothing about the speed)
        while True:
            r, s = self.ask(sized(row.req, n))
            if "error" in r:
                return None, r["error"]
            if n >= row.target or s > 0.1 * self.aim_for:
                break
            n = min(10 * n, row.target)
        most = n * (min(self.cap, self.aim_for) if row.shrink else self.cap) / max(s, 1e-9)
        if row.target <= most:
            return row.target, None
        if not row.shrink:
            return None, "would take about %.0f s here" % (row.target / n * s)
        while n * 10 <= most:
            n *= 10
        while n > most and n > 1e4:
            n /= 10
        return n, None

    def group(self, name, title, rows, rounds=None):
        """Time the rows in turn, `rounds` times over, after one discarded run of each."""
        self.say(title)
        done, live = [], []
        for row in rows:
            o = {"key": row.key, "label": row.label, "surfaces": row.surfaces, "how": how(row.req), "samples": [], **row.info}
            done.append(o)
            req, why = row.req, None
            if row.target:
                n, why = self.fit(row)
                req = sized(row.req, n) if n else None
                o["wanted"] = row.target
            if req:
                # the discarded run: at most a tenth of a long trace, which allocates and compiles all the same
                r, s = self.ask(sized(row.req, min(n, 1e8)) if row.target else req)
                why = r.get("error")
            if why:
                o["skipped"] = why
                self.say("  %-44s left out: %s" % (row.label, why))
            else:
                live.append((row, req, o))
        c0, p0, t0 = Cpu.machine(), self.engine.proc and Cpu.process(self.engine.proc), time.time()
        for i in range(rounds or self.rounds):
            for row, req, o in live if i % 2 == 0 else live[::-1]:
                r, s = self.ask(req)
                if "error" in r:
                    o["skipped"] = r["error"]
                    self.problem("%s: %s" % (row.label, r["error"]))
                    continue
                o["samples"].append(self.sample(row, r, s))
        c1, p1 = Cpu.machine(), self.engine.proc and Cpu.process(self.engine.proc)
        others = None
        if None not in (c0, c1, p0, p1) and time.time() - t0 > 1 and p1 >= p0:
            others = 100 * max(0.0, (c1[0] - c0[0]) - (p1 - p0)) / max(c1[1] - c0[1], 1e-9)
            if others > 10:
                self.problem("%s: other programs used %.0f %% of the processor meanwhile" % (title, others))
        for row, _, o in live:
            self.finish(row, o)
        self.res["groups"].setdefault(name, []).append({"title": title, "others_cpu_percent": others and round(others, 1), "gpu_after": nvidia(self.gpu_name), "rows": done})
        self.save()
        return {o["key"]: o for o in done}

    @staticmethod
    def sample(row, r, s):
        """What is kept of an answer."""
        o = {"s": s}
        if row.target:
            o.update(n=r["n"], ok=r["counts"]["ok"], counted=sum(r["counts"].values()), complete=r.get("complete", True), trace_ms=r["ms"], rays_ms=r["ms_rays"],
                     rms=[p["rms"] for p in r["spots"]], centroid=[p["centroid"] for p in r["spots"]])
            if "phases" in r:
                o["phases_ms"] = {k: round(v["ms"], 3) for k, v in r["phases"].items()}
                o["generated"] = r["generated"]
        else:
            for k in ("merit", "evaluations", "iterations", "nominal", "rms_at_best"):
                if isinstance(r.get(k), (int, float)):
                    o[k] = r[k]
        return o

    def finish(self, row, o):
        """The row's figures from its samples, and whether they can be trusted."""
        ss = o["samples"]
        if not ss:
            return
        t = [x["s"] for x in ss]
        o["s"], o["s_min"], o["s_max"] = statistics.median(t), min(t), max(t)
        o["spread"] = (o["s_max"] - o["s_min"]) / o["s"]
        what = o["label"]
        if row.target:
            n = o["rays"] = ss[0]["n"]
            o["rays_per_s"] = n / o["s"]
            o["through"] = min(x["ok"] for x in ss) / n
            o["image_rays_per_s"] = o["rays_per_s"] * o["through"]
            if row.surfaces:
                # only the rays that crossed every surface: at least this many
                o[OPS + "_per_s"] = o["image_rays_per_s"] * row.surfaces
            if any(x["n"] != n or x["counted"] != n or not x["complete"] for x in ss):
                o["wrong"] = "rays lost"
            elif len({len(x["rms"]) for x in ss}) > 1 or any(abs(a - b) > 1e-4 * abs(b) + 1e-9 for x in ss for a, b in zip(x["rms"], ss[0]["rms"])):
                o["wrong"] = "spots differ from run to run"
            if o.get("wrong"):
                self.problem("%s: %s" % (what, o["wrong"]))
            line = "%9.3g rays  %8.3f s  %9.3g rays/s" % (n, o["s"], o["rays_per_s"])
        else:
            line = "%8.3f s" % o["s"]
        # a tenth of a second varies by more than this for reasons that do not matter
        if o["spread"] > 0.15 and o["s"] > 0.05 and len(t) > 2:
            self.problem("%s: samples vary by %.0f %% of the median" % (what, 100 * o["spread"]))
        self.say("  %-44s %s" % (o["label"], line))

    # ───────── what is traced ─────────
    def setup(self):
        info, _ = self.engine.ask({"cmd": "gpu_info"})
        self.res["gpu"], self.gpu = info, bool(info.get("available"))
        self.res["engine"] = self.engine.ask({"cmd": "version"})[0]
        self.gpu_name = info.get("name", "")
        self.res["nvidia"] = nvidia(self.gpu_name)
        d = self.engine.ask({"cmd": "design_start", "kind": "triplet", "efl": 50, "fno": 4, "field_deg": 20})[0]
        self.d = d
        self.open = dict(d["source"], pattern="grid", aim="first", radius=5.0)  # fills the first surface
        self.narrow = dict(self.open, radius=2.0)  # no ray meets an aperture edge
        self.aimed = dict(d["source"], pattern="grid", aim="stop")
        if not self.gpu:
            self.problem("no graphics card for the engine: " + str(info.get("reason")))
        elif info.get("device_type") == "Cpu":
            self.problem("the engine's graphics card is a software one (%s): its figures say nothing about a real card" % self.gpu_name)

    def plaid(self, source=None, gpu=True, precision=None, prescription=None, **extra):
        d = self.d
        return dict({"cmd": "trace_batch", "prescription": prescription or d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"], "source": source or self.open,
                     "backend": "gpu" if gpu else "cpu", "precision": precision or ("f32" if gpu else "f64"), "mode": "plaid"}, **extra)

    def lenses(self):
        """(label, surfaces crossed, prescription): on a beam narrow enough for every ray to cross them all."""
        start = lambda kind: self.engine.ask({"cmd": "design_start", "kind": kind, "efl": 50, "fno": 4, "field_deg": 2})[0]["prescription"]  # noqa: E731
        trip = self.d["prescription"]
        rows = trip["rows"]
        # three plane windows between the last lens and the image
        glass, air = rows[0]["material"], rows[1]["material"]
        plane = lambda name, t, m: dict(rows[-1], name=name, thickness=t, material=m)  # noqa: E731
        windows = [x for i in range(3) for x in (plane("window %d" % (i + 1), 1.0, glass), plane("window %d back" % (i + 1), 1.0, air))]
        long = dict(trip, rows=rows[:-2] + [dict(rows[-2], thickness=rows[-2]["thickness"] - 6.0)] + windows + rows[-1:])
        # the triplet with a small fourth- to tenth-order departure on every surface: the intersection is iterated
        asph = dict(trip, rows=[dict(r, asphere=[1e-8, 1e-11, 1e-14, 1e-17]) for r in rows[:-1]] + rows[-1:])
        out = [("%s" % label, start(kind)) for label, kind in (("parabolic mirror", "paraboloid"), ("singlet", "singlet"), ("achromatic doublet", "achromat"))]
        out += [("Cooke triplet", trip), ("Cooke triplet, every surface aspheric", asph), ("Cooke triplet and three windows", long)]
        return [(label, len(p["rows"]) - 1, p) for label, p in out]

    # ───────── the groups ─────────
    def g_headline(self):
        if self.gpu:
            rows = [Row("gpu_%.0e" % n, "GPU f32, %s rays" % words(n), self.plaid(), n, 6, shrink=False) for n in (1e6, 1e7, 1e8, 1e9)]
            self.group("headline", "Plaid mode on the GPU, triplet, beam on the first surface", rows, self.rounds + (0 if self.a.quick else 2))
            self.group("headline", "The same, ten billion rays", [Row("gpu_1e+10", "GPU f32, 10 billion rays", self.plaid(), 1e10, 6, shrink=False)], 3)

    def g_beams(self):
        if self.gpu:
            point = {"kind": "point", "pattern": "grid", "aim": "first", "radius": 2.0, "points": [[0, 0, -500], [0, -60, -500], [0, -100, -400]]}
            self.group("beams", "What the beam costs (GPU, f32, triplet)", [
                Row("open", "beam on the first surface (the headline's)", self.plaid(), 1e9, 6),
                Row("through", "narrower beam: every ray reaches the image", self.plaid(self.narrow), 1e9, 6),
                Row("aimed", "every ray aimed at the stop, on the card", self.plaid(self.aimed), 1e9, 6),
                Row("aimed_map", "aimed, with a 256 × 256 image map", self.plaid(self.aimed, image={"nx": 256}), 1e9, 6),
                Row("point", "point sources", self.plaid(point), 1e9, 6),
                Row("host", "rays made by the host and sent to the card", self.plaid(generate="host"), 1e8, 6)])

    def g_lenses(self):
        for gpu in [True] * self.gpu + [False]:
            on = "GPU f32" if gpu else "CPU f64"
            self.group("lenses", "Lenses, every ray through every surface (%s)" % on, [
                Row("%s %s" % (on, label), label, self.plaid(self.narrow, gpu, prescription=p), 1e9 if gpu else 1e7, s, backend=on) for label, s, p in self.lenses()])

    def g_precision(self):
        if self.gpu:
            self.group("precision", "Precision on the GPU", [Row("gpu " + p, "GPU " + p, self.plaid(self.narrow, precision=p), 1e9, 6) for p in self.res["gpu"]["precisions"]])
        self.group("precision", "Precision on the CPU", [Row("cpu " + p, "CPU " + p, self.plaid(self.narrow, False, p), 1e7, 6) for p in ("f32", "df64", "f64", "qf128", "dd")])

    def g_accuracy(self):
        """Not timed: every field's and wavelength's spot against the reference, on the same rays."""
        self.say("Accuracy against the CPU's dd")
        n = 1e5 if self.a.quick else 1e6
        ask = lambda gpu, p: self.engine.ask(sized(self.plaid(self.narrow, gpu, p), n))[0]  # noqa: E731
        ref, rows = ask(False, "dd"), []
        for gpu, p in [(True, p) for p in (self.res["gpu"].get("precisions") or [])] + [(False, "f32"), (False, "f64")]:
            r, label = ask(gpu, p), ("GPU " if gpu else "CPU ") + p
            if "error" in r or "error" in ref:
                rows.append({"label": label, "skipped": r.get("error") or ref["error"]})
                continue
            q = list(zip(r["spots"], ref["spots"]))
            o = {"label": label, "rays": r["n"], "fates_differ": max(abs(r["counts"][k] - ref["counts"][k]) for k in ref["counts"]),
                 "rms_relative": max(abs(a["rms"] - b["rms"]) / b["rms"] for a, b in q), "centroid_nm": max(1e6 * math.dist(a["centroid"], b["centroid"]) for a, b in q)}
            rows.append(o)
            self.say("  %-8s RMS spot radius within %.1e of its value, center within %.1e nm" % (label, o["rms_relative"], o["centroid_nm"]))
            if o["rms_relative"] > 1e-3 or len(r["spots"]) != len(ref["spots"]):
                self.problem(label + ": its spots do not match the reference")
        self.res["groups"]["accuracy"] = [{"title": "Spots against the CPU's dd, on the same rays", "rows": rows}]
        self.save()

    def g_cpu(self):
        self.group("cpu", "Plaid mode on the CPU (f64), triplet, beam on the first surface",
                   [Row("cpu_%.0e" % n, "CPU f64, %s rays" % words(n), self.plaid(gpu=False), n, 6, shrink=False) for n in (1e6, 1e7, 1e8)])
        n, counts = os.cpu_count() or 1, []
        t = 1
        while t < n:
            counts.append(t)
            t *= 2
        self.group("cpu", "Threads (CPU f64, every ray through)", [Row("threads %d" % t, "%d thread%s" % (t, "s"[: t > 1]), self.plaid(self.narrow, False, threads=t), 1e7, 6, threads=t) for t in counts + [n]])

    def g_modes(self):
        std = lambda gpu, pol: {k: v for k, v in dict(self.plaid(self.narrow, gpu, prescription=coat(self.d["prescription"]) if pol else None, output="summary", polarization=pol)).items() if k != "mode"}  # noqa: E731
        for gpu in [True] * self.gpu + [False]:
            on = "GPU f32" if gpu else "CPU f64"
            self.group("modes", "What is asked of each ray (%s)" % on, [
                Row(on + " pol", "polarization through a coating on every surface", std(gpu, True), 1e7, 6, backend=on),
                Row(on + " geo", "geometry, a record of every ray", std(gpu, False), 1e7, 6, backend=on),
                Row(on + " plaid pol", "plaid with that polarization: totals only", self.plaid(self.narrow, gpu, prescription=coat(self.d["prescription"]), polarization=True), 1e7, 6, backend=on),
                Row(on + " plaid", "plaid: totals only", self.plaid(self.narrow, gpu), 1e7, 6, backend=on)])

    def g_polarized(self):
        """Plaid mode with the polarization of every ray: how it grows, what precision and the image map cost."""
        if self.gpu:
            p = coat(self.d["prescription"])
            pol = lambda **k: self.plaid(self.narrow, prescription=p, polarization=True, **k)  # noqa: E731
            self.group("polarized", "Plaid mode with polarization on the GPU: triplet, a coating on every surface, every ray through", [
                Row("pol_1e+07", "GPU f32, 10 million rays", pol(), 1e7, 6), Row("pol_1e+08", "GPU f32, 100 million rays", pol(), 1e8, 6, shrink=False),
                Row("pol_1e+09", "GPU f32, 1 billion rays", pol(), 1e9, 6, shrink=False),
                Row("pol_map", "with a 256 × 256 map of the light", pol(image={"nx": 256}), 1e8, 6),
                Row("pol_df64", "GPU df64", pol(precision="df64"), 1e8, 6), Row("pol_qf128", "GPU qf128", pol(precision="qf128"), 1e7, 6)])

    def g_tasks(self):
        d = self.d
        base = {"prescription": d["prescription"], "wl": d["wl"], "wavelengths": d["wavelengths"], "source": d["source"]}
        curves = [{"row": i, "param": "curvature"} for i in range(6)]
        efl = {"efl": {"value": 50, "weight": 100}}
        grid = lambda n: dict(d["source"], n=n, pattern="grid")  # noqa: E731
        q = self.a.quick
        tasks = [
            ("spots", "Spot diagrams, %d × %d rays a field and color" % ((64,) * 2 if q else (256,) * 2), dict(base, cmd="spots", source=grid(64 if q else 256))),
            ("mtf", "MTF, three colors, 11 focus steps", dict(base, cmd="mtf", field_index=1, n=127 if q else 255, m=256 if q else 512, nu_steps=50, through_focus={"steps": 11})),
            ("optimize", "Optimizer, 8 variables, 48 × 48 rays a field and color", dict(
                base, cmd="optimize", source=grid(16 if q else 48), max_iter=15, operands=efl,
                variables=curves + [{"row": 1, "param": "thickness", "min": 0.5}, {"row": 3, "param": "thickness", "min": 0.5}])),
            ("tolerance", "Tolerancing, %d Monte Carlo lenses" % (100 if q else 1000), dict(
                base, cmd="tolerance", n=15, criterion="rms_spot_um", monte_carlo={"trials": 100 if q else 1000, "seed": 1},
                tolerances={"radius_frac": 0.002, "thickness_mm": 0.02, "decenter_mm": 0.01, "tilt_deg": 0.01, "index": 0.0005})),
            ("global", "Global search, population 60, %d generations" % (3 if q else 10), dict(
                base, cmd="global_optimize", source=grid(16), variables=curves, operands=efl, max_iter=10, strategy="differential_evolution", population=60, generations=3 if q else 10, seed=1)),
        ]
        ways = [("full", "full tracer", {}), ("cpu", "CPU batch, f64", {"backend": "cpu"})] + [("gpu", "GPU batch, df64", {"backend": "gpu", "precision": "df64"})] * self.gpu
        for key, title, req in tasks:
            if q and key == "optimize":
                title = title.replace("48 × 48", "16 × 16")
            got = self.group("tasks", title, [Row("%s %s" % (key, w), label, dict(req, **extra), task=key, way=w) for w, label, extra in ways], min(3, self.rounds))
            full = got[key + " full"].get("s")
            for o in got.values():
                if full and o.get("s"):
                    o["times_full"] = full / o["s"]

    def g_cold(self):
        self.say("From starting the program to its first answer")
        rows = []
        for gpu in [True] * self.gpu + [False]:
            o = {"label": "GPU f32" if gpu else "CPU f64", "samples": []}
            for _ in range(3):
                e, t0 = Engine(120), time.perf_counter()
                r, _s = e.ask(sized(self.plaid(gpu=gpu), 1e6))
                o["samples"].append({"s": time.perf_counter() - t0})
                e.stop()
                if "error" in r:
                    o["skipped"] = r["error"]
                    break
            else:
                o["s"], o["rays"] = statistics.median(x["s"] for x in o["samples"]), r["n"]
                self.say("  %-8s %.2f s to a million rays traced" % (o["label"], o["s"]))
            rows.append(o)
        self.res["groups"]["cold"] = [{"title": "Program start to a million rays traced (the driver may keep compiled kernels from earlier runs)", "rows": rows}]
        self.save()

    def g_sustained(self):
        """One long request, with the card's temperature, clock and power read twice a second."""
        if not self.gpu:
            return
        row = Row("sustained", "GPU f32, 100 billion rays in one request", self.plaid(), 9.9e10, 6)  # (a request takes 1e11 at most)
        self.say("Sustained: %s" % row.label)
        caps, self.cap, self.aim_for = (self.cap, self.aim_for), *((3, 1) if self.a.quick else (200, 4))
        n, why = self.fit(row)
        self.cap, self.aim_for = caps
        if why:
            self.say("  left out: " + why)
            return
        seen, stop = [], threading.Event()

        def watch():
            while not stop.wait(0.5):
                g = nvidia(self.gpu_name)
                if g:
                    seen.append(dict(g, t=round(time.perf_counter() - t0, 1)))
        t0 = time.perf_counter()
        w = threading.Thread(target=watch)
        w.start()
        r, s = self.ask(sized(row.req, n))
        stop.set()
        w.join()
        o = {"key": row.key, "label": "GPU f32, %s rays in one request" % words(n), "surfaces": 6, "how": how(row.req), "wanted": row.target, "samples": []}
        if "error" in r:
            o["skipped"] = r["error"]
            self.problem("sustained: " + r["error"])
        else:
            o["samples"].append(self.sample(row, r, s))
            self.finish(row, o)
            # (its first seconds are still climbing to speed)
            hot = [g for g in seen if g["t"] > min(3, s / 3)]
            mean = lambda k: statistics.fmean(v) if (v := [g[k] for g in hot if g[k] is not None]) else None  # noqa: E731
            o["power_w"], o["clock_mhz"] = mean("power_w"), mean("clock_mhz")
            o["temp_max_c"] = max((g["temp_c"] for g in hot if g["temp_c"] is not None), default=None)
            if o["power_w"]:
                o["rays_per_joule"] = o["rays_per_s"] / o["power_w"]
            o["watch"] = seen
        self.res["groups"]["sustained"] = [{"title": "Sustained", "rows": [o]}]
        self.save()

    def g_browser(self):
        """The page tools/bench_page.html in the user's own browser, served from here: it posts what it measured."""
        self.engine.stop()
        self.say("Browser: the same tracer on WebGPU")
        box, got = {}, threading.Event()
        state = {"seen": 0.0}
        bench = self

        class Page(http.server.BaseHTTPRequestHandler):
            def log_message(self, *x):
                pass

            def send(self, body, kind="text/html; charset=utf-8", code=200):
                self.send_response(code)
                self.send_header("Content-Type", kind)
                self.send_header("Content-Length", str(len(body)))
                # a precise clock in the page (the browser rounds it to 0.1 ms otherwise)
                for k, v in (("Cross-Origin-Opener-Policy", "same-origin"), ("Cross-Origin-Embedder-Policy", "require-corp"), ("Cache-Control", "no-store")):
                    self.send_header(k, v)
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                f = {"/": ROOT / "tools" / "bench_page.html", "/app.html": ROOT / "web" / "dist" / "index.html"}.get(self.path.split("?")[0].split("#")[0])
                if f:
                    state["seen"] = time.time()
                    self.send(f.read_bytes())
                elif self.path == "/settings":
                    self.send(json.dumps({"quick": bench.a.quick, "rounds": bench.rounds, "cap": bench.cap, "source": bench.open, "design": bench.d, "coated": coat(bench.d["prescription"])}).encode(), "application/json")
                else:
                    self.send(b"not found", code=404)

            def do_POST(self):
                m = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                state["seen"] = time.time()
                if "alive" in m:
                    pass
                elif "say" in m:
                    bench.say("  " + m["say"])
                else:
                    box.update(m)
                    got.set()
                self.send(b"{}", "application/json")

        srv = http.server.ThreadingHTTPServer(("127.0.0.1", self.a.port), Page)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        url = "http://localhost:%d/" % srv.server_port
        self.say("  opening %s (keep its window in front; or open the address yourself in Chrome or Edge)" % url)
        state["seen"], waited = time.time(), 60 if self.a.quick else 180
        if not self.a.no_open:
            if WSL:
                run_text(["cmd.exe", "/c", "start", url])
            else:
                webbrowser.open(url)
        try:
            while not got.wait(1):
                if time.time() - state["seen"] > waited:
                    self.problem("browser: nothing heard from the page for %d s" % waited)
                    return
        finally:
            srv.shutdown()
        self.res["browser"] = box
        for p in box.get("problems", []):
            self.problem("browser: " + p)
        ad = box.get("adapter") or {}
        if self.gpu and ad.get("vendor") and ad["vendor"].lower() not in self.gpu_name.lower() and not ad.get("fallback"):
            self.problem("browser: it traced on the '%s' card, the engine on '%s'. On Windows: Settings > System > Display > Graphics, set the browser to High performance, restart it, "
                         "and run again with --only headline,browser" % (ad["vendor"], self.gpu_name))
        self.save()


# ───────── the report ─────────
def words(n):
    """1e9 → "1 billion"."""
    for v, w in ((1e9, "billion"), (1e6, "million"), (1e3, "thousand")):
        if n >= 0.95 * v:
            return "%s %s" % (("%.2f" % (n / v)).rstrip("0").rstrip(".") if n / v < 99 or n / v % 1 else "%d" % (n / v), w)
    return "%d" % n


def rate(x):
    if not x:
        return "–"
    for v, w in ((1e9, "billion"), (1e6, "million"), (1e3, "thousand")):
        if x >= v:
            return "%.3g %s" % (x / v, w) if x / v < 100 else "%.0f %s" % (x / v, w)
    return "%.3g" % x


def secs(s):
    return "–" if s is None else "%.1f ms" % (1e3 * s) if s < 0.1 else "%.2f s" % s if s < 100 else "%.0f s" % s


def table(head, rows):
    return ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)] + ["| " + " | ".join(str(x) for x in r) + " |" for r in rows] + [""]


def site_figures(res):
    """The figures worth quoting, each with the conditions it holds under. Only from rows whose answers were right."""
    rows = {o.get("key"): o for g in res["groups"].values() for part in g for o in part["rows"] if o.get("s") and not o.get("wrong") and "skipped" not in o}
    out = []

    def add(key, what, value, text, basis):
        if value:
            out.append({"key": key, "what": what, "value": value, "text": text, "basis": basis})
    lens = "Cooke triplet, 3 fields × 3 wavelengths, plaid mode, no polarization, f32, not aimed at the stop"
    big = next((rows[k] for k in ("gpu_1e+10", "gpu_1e+09", "gpu_1e+08", "gpu_1e+07", "gpu_1e+06") if k in rows), None)
    if big:
        add("rays_per_s", "Rays a second, start to finish", big["rays_per_s"], rate(big["rays_per_s"]), "%s rays, %s; beam filling the first surface, %.0f %% of the rays reach the image" % (words(big["rays"]), lens, 100 * big["through"]))
        add("seconds", "Time for %s rays" % words(big["rays"]), big["s"], secs(big["s"]), "median of %d; %s to %s" % (len(big["samples"]), secs(big["s_min"]), secs(big["s_max"])))
    t = rows.get("through")
    if t:
        add("through_rays_per_s", "The same with every ray reaching the image", t["rays_per_s"], rate(t["rays_per_s"]), "narrower beam, %.4g %% through, %s rays" % (100 * t["through"], words(t["rays"])))
        add("refractions_per_s", "Refractions a second", t[OPS + "_per_s"], rate(t[OPS + "_per_s"]), "the row above × its 6 glass surfaces (the image plane is not counted)")
    long = rows.get("GPU f32 Cooke triplet and three windows")
    if long:
        add("refractions_long", "Refractions a second, 12 surfaces", long[OPS + "_per_s"], rate(long[OPS + "_per_s"]), "triplet and three plane windows, every ray through")
    a = rows.get("aimed")
    if a:
        add("aimed_rays_per_s", "With every ray aimed at the stop", a["rays_per_s"], rate(a["rays_per_s"]), "what the Fast trace tab does by default for this lens")
    p = next((rows[k] for k in ("pol_1e+09", "pol_1e+08", "pol_1e+07") if k in rows), None)
    if p:
        add("plaid_pol_rays_per_s", "With polarization, in plaid mode", p["rays_per_s"], rate(p["rays_per_s"]), "%s rays, each with its 3 × 3 complex matrix through a coating on every surface; f32; mean transmission, diattenuation, retardance" % words(p["rays"]))
    p = rows.get("GPU f32 pol")
    if p:
        add("pol_rays_per_s", "With polarization, a record of every ray", p["rays_per_s"], rate(p["rays_per_s"]), "a 3 × 3 complex matrix a ray through a coating on every surface")
    s = rows.get("sustained")
    if s:
        add("sustained", "Held for %s" % secs(s["s"]), s["rays_per_s"], rate(s["rays_per_s"]) + " rays/s", s["label"])
        add("rays_per_joule", "Rays a joule", s.get("rays_per_joule"), rate(s.get("rays_per_joule")), "the card's own power reading, %.0f W; not the whole laptop" % (s.get("power_w") or 0))
    c = max((rows[k] for k in ("cpu_1e+08", "cpu_1e+07", "cpu_1e+06") if k in rows), key=lambda o: o["rays"], default=None)
    if big and c:
        add("gpu_vs_cpu", "Graphics card against the processor", big["rays_per_s"] / c["rays_per_s"], "%.3g ×" % (big["rays_per_s"] / c["rays_per_s"]), "GPU in f32, all CPU threads in f64 (%s rays/s): not the same precision" % rate(c["rays_per_s"]))
    for part in res["groups"].get("tasks", []):
        key, what = part["rows"][0]["task"], part["title"]
        ways = [rows[k] for k in (key + " cpu", key + " gpu") if k in rows and rows[k].get("times_full")]
        if ways:
            best = min(ways, key=lambda o: o["s"])
            add("task_" + key, what, best["s"], secs(best["s"]), "%s; %.1f times as fast as the full tracer" % (best["label"], best["times_full"]))
    b = res.get("browser") or {}
    if not (b.get("adapter") or {}).get("fallback"):
        ok = [r for r in b.get("rows", []) if r.get("s") and not r.get("wrong")]
        g = max((r for r in ok if r["key"].startswith("gpu_")), key=lambda r: r["rays"], default=None)
        if g:
            add("browser_rays_per_s", "In the browser, rays a second", g["rays"] / g["s"], rate(g["rays"] / g["s"]), "%s rays on WebGPU in %s, same lens and beam" % (words(g["rays"]), secs(g["s"])))
        for r in ok:
            if r["key"] == "polarized":
                add("browser_pol_rays_per_s", "In the browser, with polarization", r["rays"] / r["s"], rate(r["rays"] / r["s"]), "%s rays on WebGPU, plaid mode, a coating on every surface" % words(r["rays"]))
            if r["key"].startswith("tab_"):
                add("browser_" + r["key"], r["label"], r["s"], secs(r["s"]), "as a visitor gets it: aimed at the stop, 256 × 256 map")
    return out


def quoted():
    """Where the repository quotes a speed today: (file, line number, text)."""
    pat = re.compile(r"billion</?|\d(\.\d+)? billion|billion rays|RTX 5070|9\.1\d? s", re.I)
    files = [ROOT / "README.md", ROOT / "python" / "README.md", ROOT / "docs" / "large-traces.md"] + sorted((ROOT / "site" / "src").glob("*.html"))
    out = []
    for f in files:
        for i, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
            m = re.search(r"1\.\d+ billion|<b>1\.\d billion|\d\.\d+ s\b|\d\.\d seconds|billion rays a second", line) if pat.search(line) else None
            if m:
                out.append((f.relative_to(ROOT).as_posix(), i, line[max(0, m.start() - 50):m.end() + 50].strip().replace("|", "\\|")))
    return out


def report(res):
    m, g, L = res["machine"], res.get("gpu") or {}, []
    L += ["# Polartrace speed test, " + res["started"], ""]
    if res["quick"]:
        L += ["**A rehearsal (`--quick`): small traces, few samples. Not for quoting.**", ""]
    nv, br = res.get("nvidia") or {}, res.get("browser") or {}
    L += ["%s, %s threads, %s GB; %s; %s. Engine %s, commit %s%s." % (m["cpu"], m["threads"], m["ram_gb"], ("%s (%s, %s)" % (g["name"], g["backend"], g["driver"])) if g.get("available") else "no GPU",
                                                                       m["os"], (res.get("engine") or {}).get("version"), m["commit"], " with uncommitted changes" if m["uncommitted_changes"] else ""), ""]
    if nv.get("power_limit_w"):
        L += ["The card's power limit: %.0f W." % nv["power_limit_w"], ""]
    q = res.get("quiet") or {}
    L += ["## What to distrust", ""]
    L += ["* " + p for p in res["problems"]] or ["Nothing: every answer was checked, the samples agree, and the machine was quiet (processor %s %% busy before the start)." % q.get("cpu_percent")]
    L += [""]
    if res.get("checks"):
        L += ["## Checks", ""] + table(["", "What", "Result", "Took"], [
            (c["name"], c["what"], c["result"] + (", %d tests" % c["passed"] if c.get("passed") else "") + (": " + c["log"] if c.get("log") else ""), secs(c["s"]) if c.get("s") else "") for c in res["checks"]])
    L += ["## Figures for the website", "", "Whole requests, medians. Quote a figure with its conditions.", ""]
    L += table(["", "", "Conditions"], [(f["what"], "**%s**" % f["text"], f["basis"]) for f in site_figures(res)])
    L += ["## What was traced, and how", ""] + table(["Term", "Meaning"], METHODS)
    names = [k for k in GROUPS if k in res["groups"]]
    for name in names:
        L += ["## " + name.capitalize() + ": " + GROUPS[name], ""]
        for part in res["groups"][name]:
            rows = part["rows"]
            L += ["**%s**" % part["title"], ""]
            if name == "accuracy":
                L += table(["", "Rays", "RMS spot radius, worst relative error", "Spot center, worst error"], [(o["label"], o.get("skipped") or words(o["rays"]), "%.1e" % o["rms_relative"] if "rays" in o else "", "%.1e nm" % o["centroid_nm"] if "rays" in o else "") for o in rows])
            elif name in ("cold", "tasks"):
                L += table(["", "Seconds", "Fastest to slowest", "Times as fast as the full tracer", "Merit evaluations a second"], [
                    (o["label"], secs(o.get("s")) if o.get("s") else o.get("skipped"), "%s to %s" % (secs(min(t)), secs(max(t))) if (t := [x["s"] for x in o["samples"]]) else "", "%.1f" % o["times_full"] if o.get("times_full") else "",
                     "%.0f" % (o["samples"][0]["evaluations"] / o["s"]) if o.get("s") and o["samples"][0].get("evaluations") else "") for o in rows])
            else:
                def line(o):
                    if not o.get("s"):
                        return (o["label"], o.get("how", ""), "left out: " + o.get("skipped", ""), "", "", "", "", "")
                    ph = o["samples"][0].get("phases_ms") or {}
                    top = ", ".join("%s %.0f %%" % (k, 100 * v / ph["total"]) for k, v in sorted(ph.items(), key=lambda x: -x[1]) if k != "total" and v > 0.05 * ph["total"]) if ph else ""
                    return (o["label"] + (" **" + o["wrong"] + "**" if o.get("wrong") else ""), o.get("how", ""), words(o["rays"]), secs(o["s"]), "%.0f %%" % (100 * o["spread"]), rate(o["rays_per_s"]), rate(o.get(OPS + "_per_s")), top)
                L += table(["", "Mode", "Rays", "Seconds", "Spread", "Rays/s", "Refractions/s, at least", "Where the host's time went"], map(line, rows))
                for o in rows:
                    if o.get("power_w"):
                        L += ["%.0f W, %.0f MHz on average, %.0f °C at most." % (o["power_w"], o["clock_mhz"] or 0, o["temp_max_c"] or 0), ""]
    if br:
        ad = br.get("adapter") or {}
        L += ["## Browser: " + GROUPS["browser"], "", "%s; %s%s." % (br.get("agent", ""), " ".join(x for x in (ad.get("vendor"), ad.get("architecture"), ad.get("description")) if x) or "no adapter", ", a software fallback" if ad.get("fallback") else ""), ""]
        L += table(["", "Rays", "Seconds", "Fastest to slowest", "Rays/s"], [
            (r["label"], words(r["rays"]), secs(r["s"]), "%s to %s" % (secs(min(r["samples"])), secs(max(r["samples"]))), rate(r["rays"] / r["s"])) if r.get("s") else (r["label"], "left out: " + str(r.get("skipped")), "", "", "") for r in br.get("rows", [])])
    L += ["## Speeds quoted today", "", "To bring up to date by hand:", ""] + table(["File", "Text"], [("%s:%d" % (f, i), t) for f, i, t in quoted()])
    L += ["Refractions count only the rays that crossed every surface. \"kernel\" is the time the host waited for the card, which also works while the host adds up the launch before: it is not the card's own working time.", ""]
    return "\n".join(L)


def main():
    p = argparse.ArgumentParser(description=__doc__.split("\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__.split("\n", 2)[2])
    p.add_argument("--quick", action="store_true")
    p.add_argument("--all", action="store_true", help="run the test suites first")
    p.add_argument("--only", default="")
    p.add_argument("--skip", default="")
    p.add_argument("--rounds", type=int, default=0)
    p.add_argument("--cap", type=float, default=0)
    p.add_argument("--wait", type=float, default=None)
    p.add_argument("--no-browser", action="store_true")
    p.add_argument("--no-open", action="store_true", help="print the page's address, do not open it")
    p.add_argument("--port", type=int, default=8765)
    p.add_argument("--no-build", action="store_true")
    p.add_argument("--force", action="store_true")
    p.add_argument("--list", action="store_true")
    p.add_argument("--report", type=Path)
    a = p.parse_args()
    for f in (sys.stdout, sys.stderr):  # a console that lacks a sign shows another, and the run goes on
        f.reconfigure(errors="replace")
    if a.list:
        for k, v in GROUPS.items():
            print("%-10s %s" % (k, v))
        return
    if a.report:
        (a.report / "report.md").write_text(report(json.loads((a.report / "results.json").read_text(encoding="utf-8"))), encoding="utf-8")
        print("wrote", a.report / "report.md")
        return
    only, skip = ({x for x in s.split(",") if x} for s in (a.only, a.skip))
    if (only | skip) - set(GROUPS):
        p.error("no such group: " + ", ".join((only | skip) - set(GROUPS)) + " (--list names them)")
    names = [k for k in GROUPS if (not only or k in only) and k not in skip and not (k == "browser" and a.no_browser)]
    if on_battery() and not (a.force or a.quick):
        sys.exit("On battery: a laptop runs its processor and graphics card far slower. Plug it in, or say --force.")
    if not a.no_build:
        subprocess.run(["cargo", "build", "--release", "-p", "pt-cli"], cwd=str(ROOT), check=True)
        if "browser" in names:
            subprocess.run([sys.executable, str(ROOT / "web" / "build.py")], check=True, env=dict(os.environ, PYTHONUTF8="1"))
    out = ROOT / "bench-results" / time.strftime("%Y%m%d-%H%M%S")
    out.mkdir(parents=True)
    b = Bench(a, out)
    if on_battery():
        b.problem("on battery")
    b.setup()
    soft = not b.gpu or b.res["gpu"].get("device_type") == "Cpu"
    if soft and not (a.quick or a.force):
        b.engine.stop()
        out.rmdir()
        sys.exit("No graphics card to time (above)%s. --force runs it all the same." % (": under WSL the engine may see only a software one, so run this from Windows itself" if WSL else ""))
    b.say("%s; %s" % (b.res["machine"]["cpu"], b.gpu_name or "no GPU"))
    stay_awake()
    if a.all:
        b.engine.stop()  # (a running program cannot be built anew on Windows)
        b.say("Ready: the engine is built and its card found. You can leave now; keep the machine plugged in and unlocked.")
        b.say("Checks first, then the timing; the browser's check after the timing, so no browser runs before it")
        b.res["checks"] = run_checks(out, b.say, b.problem, [c[0] for c in checks() if c[0] != "browser GPU"])
        b.save()
    b.res["quiet"] = wait_quiet((0 if a.quick else 10) if a.wait is None else a.wait, b.say)
    if not b.res["quiet"]["quiet"] and not a.quick:
        b.problem("the machine never got quiet: processor %s %%, graphics card %s %% busy at the start" % (b.res["quiet"]["cpu_percent"], b.res["quiet"]["gpu_percent"]))
    t0 = time.time()
    try:
        for name in names:
            try:
                getattr(b, "g_" + name)()
            except Exception as e:  # one broken group must not cost the rest of a morning's run
                b.problem("%s: %s: %s" % (name, type(e).__name__, e))
    except KeyboardInterrupt:
        b.problem("stopped by hand before the end")
    finally:
        b.engine.stop()
        b.res["minutes"] = round((time.time() - t0) / 60, 1)
        if a.all:  # the browser's own check, last of all (Chromium, after every figure is timed)
            b.res["checks"] += run_checks(out, b.say, b.problem, ["browser GPU"])
        b.res["site"] = site_figures(b.res)
        b.save()
        (out / "report.md").write_text(report(b.res), encoding="utf-8")
    b.say("done in %.1f minutes, %d thing%s to distrust" % (b.res["minutes"], len(b.res["problems"]), "" if len(b.res["problems"]) == 1 else "s"))
    print()
    for f in b.res["site"]:
        print("  %-46s %-16s %s" % (f["what"], f["text"], f["basis"]))
    print("\n" + str(out / "report.md"))


if __name__ == "__main__":
    main()
