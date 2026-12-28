"""Run every benchmark in tools/bench_batch.py, one after another, unattended.

    cargo build --release -p pt-cli
    python3 tools/bench_all.py            # everything (an hour or more on a laptop)
    python3 tools/bench_all.py --quick    # small sizes only, to check it all runs (a few minutes)
    python3 tools/bench_all.py --list     # print the runs without running them

Each run saves its own file in bench-results/ and adds its trace rows to bench-results/history.csv
(see bench_batch.py). A run that fails or crashes is noted and the next one starts. At the end a
summary file, bench-results/<date>_all.txt, lists every run with its time, result and file.
On Windows the computer is kept awake while this runs (the screen may still turn off).
"""
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RESULTS = ROOT / "bench-results"

# (what it measures, arguments to bench_batch.py); quick sizes after the "|"
RUNS = [
    ("trace, polarization off, every precision", "256 | 64"),
    ("trace, polarization on, every precision", "--pol 256 | --pol 64"),
    ("polarization on / off / plaid, f32, 1e6 1e7 1e8 rays", "--plaid | --plaid 1e5 1e6"),
    ("polarization on / off / plaid, df64", "--plaid --precision df64 1e6 1e7 | --plaid --precision df64 1e5"),
    ("plaid only, a billion and ten billion rays", "--plaid --only plaid 1e9 1e10 | --plaid --only plaid 1e7"),
    ("plaid, rays aimed at the stop", "--plaid --aim --only plaid 1e7 1e8 | --plaid --aim --only plaid 1e6"),
    ("spots command", "--spots 256 | --spots 64"),
    ("MTF through focus", "--mtf 255 | --mtf 63"),
    ("mesh surface", "--mesh 200 | --mesh 50"),
    ("optimizer", "--optimize 48 | --optimize 16"),
    ("optimizer with polarization", "--optimize --pol 32 | --optimize --pol 12"),
    ("tolerancing", "--tolerance 500 | --tolerance 50"),
    ("tolerancing with polarization", "--tolerance --pol 500 | --tolerance --pol 50"),
    ("global search (differential evolution)", "--global 16 | --global 8"),
]


def keep_awake(on):
    """Windows: stop the computer from sleeping while the benchmarks run (ES_CONTINUOUS | ES_SYSTEM_REQUIRED)."""
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000000 | (0x00000001 if on else 0))


def main():
    quick = "--quick" in sys.argv
    runs = [(what, args.split("|")[1 if quick else 0].split()) for what, args in RUNS]
    if "--list" in sys.argv:
        for what, args in runs:
            print(f"{what:55} bench_batch.py {' '.join(args)}")
        return
    RESULTS.mkdir(exist_ok=True)
    summary = RESULTS / (time.strftime("%Y-%m-%d_%H-%M-%S") + ("_all-quick" if quick else "_all") + ".txt")
    log = open(summary, "w", encoding="utf-8")

    def say(text):
        print(text, flush=True)
        log.write(text + "\n")
        log.flush()

    say(f"bench_all.py{' --quick' if quick else ''}: {len(runs)} runs, started {time.strftime('%Y-%m-%d %H:%M:%S')}")
    say(f"each run's own output is in {RESULTS}; this summary is {summary}")
    keep_awake(True)
    t_all, failed = time.time(), []
    try:
        for i, (what, args) in enumerate(runs, 1):
            say(f"\n=== {i}/{len(runs)}  {what}   (bench_batch.py {' '.join(args)})   {time.strftime('%H:%M:%S')}")
            before = set(RESULTS.glob("*.txt"))
            t = time.time()
            try:
                code = subprocess.run([sys.executable, str(ROOT / "tools" / "bench_batch.py"), *args], cwd=ROOT).returncode
            except KeyboardInterrupt:
                say("stopped by Ctrl+C")
                raise
            new = sorted(set(RESULTS.glob("*.txt")) - before - {summary})
            status = "ok" if code == 0 else f"FAILED (exit code {code})"
            if code != 0:
                failed.append(what)
            say(f"--- {status} in {(time.time() - t) / 60:.1f} min; output: {', '.join(p.name for p in new) or '(none)'}")
    except KeyboardInterrupt:
        pass
    finally:
        keep_awake(False)
        say(f"\nall done in {(time.time() - t_all) / 60:.1f} min, {time.strftime('%Y-%m-%d %H:%M:%S')}; "
            + (f"{len(failed)} failed: {'; '.join(failed)}" if failed else "every run finished"))
        say(f"trace rows of every run: {RESULTS / 'history.csv'}")


if __name__ == "__main__":
    main()
