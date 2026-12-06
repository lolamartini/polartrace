import json, subprocess, numpy as np
from scipy.optimize import minimize
import os
PT = os.path.join(os.path.dirname(__file__), '..', 'target', 'release', 'pt')
proc = subprocess.Popen([PT, 'api'], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, bufsize=1)
def call(req):
    proc.stdin.write(json.dumps(req) + '\n'); proc.stdin.flush()
    return json.loads(proc.stdout.readline())
cat = lambda n: {"Catalog": {"name": n}}
none = {"name": "", "items": []}
def row(R, t, m, sd, stop=False):
    return {"name": "", "radius": R, "conic": 0, "asphere": [], "thickness": t, "material": m, "semi_diameter": sd, "coating": none, "mirror": False}
T = [3.25896, 6.00755, 0.99997, 4.75041, 2.0, 2.95208]
def presc(x):
    R1, R2, R3, R4, R5, R6, img = x
    rows = [row(R1, T[0], cat('N-SK16'), 11), row(R2, T[1], cat('AIR'), 11), row(R3, T[2], cat('N-F2'), 7), row(R4, T[3], cat('AIR'), 7),
            row(None, T[4], cat('AIR'), 4.8), row(R5, T[5], cat('N-SK16'), 9), row(R6, img, cat('AIR'), 9), row(None, 0, cat('AIR'), 25)]
    return {"name": "cooke", "ambient": cat('AIR'), "stop": 4, "rows": rows}
W = [0.5876, 0.4861, 0.6563]
def merit(x, verbose=False):
    p = presc(x)
    fo = call({"cmd": "first_order", "prescription": {**p, "rows": p["rows"][:-1]}, "wl": 0.5876})
    if not fo or 'efl' not in fo: return 1e3
    sp = call({"cmd": "spots", "prescription": p, "wl": 0.5876, "wavelengths": W, "source": {"kind": "collimated", "fields": [[0, 0], [0, 14], [0, 20]], "n": 7, "aim": "stop"}})
    if 'error' in sp: return 1e3
    rms = []
    for f in sp['fields']:
        if 'rms' not in f or f['through'] < 0.6 * f['launched']: return 1e3
        rms.append(f['rms'])
    m = sum(r * r for r in rms) / 3 * 1e6 + 20.0 * (fo["efl"] - 50.0) ** 2
    if verbose: print('EFL %.4f  RMS um %s  shift %.4f' % (fo['efl'], [round(r * 1000, 2) for r in rms], sp['focus_shift']))
    return m
x0 = np.array([26.83921, -181.16419, -26.75442, 25.36158, 225.38807, -21.81302, 54.42289]) * np.array([50/61.94]*6 + [50/61.94])
merit(x0, True)
best = minimize(merit, x0, method='Nelder-Mead', options={'maxiter': 6000, 'maxfev': 8000, 'xatol': 1e-6, 'fatol': 1e-9, 'adaptive': True})
x = best.x
for it in range(3):
    best = minimize(merit, x, method='Powell', options={'maxiter': 4000, 'xtol': 1e-7, 'ftol': 1e-10}); x = best.x
merit(x, True)
print(json.dumps([round(v, 5) for v in x]))
