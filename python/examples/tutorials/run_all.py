"""Run every tutorial script in a scratch folder and compare its output with expected/<name>.txt.

    python run_all.py            # check all ten
    python run_all.py t03 t08    # check some of them
    python run_all.py --write    # store the current output as the expected output

Exits with status 1 if any script fails or prints something different.
"""
import os
import subprocess
import sys
import tempfile
import time

HERE = os.path.dirname(os.path.abspath(__file__))
write = "--write" in sys.argv
picks = [a for a in sys.argv[1:] if not a.startswith("--")]
scripts = sorted(f for f in os.listdir(HERE) if f[:1] == "t" and f[1:3].isdigit() and f.endswith(".py")
                 and (not picks or any(f.startswith(p) for p in picks)))
env = dict(os.environ, PYTHONPATH=os.pathsep.join(filter(None, [os.path.dirname(os.path.dirname(HERE)), os.environ.get("PYTHONPATH")])))
bad = 0
with tempfile.TemporaryDirectory() as tmp:
    for s in scripts:
        name, t0 = s[:-3], time.time()
        r = subprocess.run([sys.executable, os.path.join(HERE, s)], cwd=tmp, env=env, capture_output=True, text=True)
        ref = os.path.join(HERE, "expected", name + ".txt")
        if r.returncode != 0:
            status, bad = "FAILED\n" + r.stderr.strip()[-2000:], bad + 1
        elif write:
            open(ref, "w").write(r.stdout)
            status = "stored"
        elif os.path.exists(ref) and open(ref).read() == r.stdout:
            status = "ok"
        else:
            old = open(ref).read().splitlines() if os.path.exists(ref) else []
            diff = [(i + 1, a, b) for i, (a, b) in enumerate(zip(old + [""] * 999, r.stdout.splitlines() + [""] * 999)) if a != b][:5]
            status, bad = "DIFFERS\n" + "\n".join("  line %d\n    was: %s\n    now: %s" % d for d in diff), bad + 1
        print("%-28s %5.1f s  %s" % (name, time.time() - t0, status))
sys.exit(1 if bad else 0)
