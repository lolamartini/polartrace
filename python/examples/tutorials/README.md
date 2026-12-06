# Tutorial scripts

One script per tutorial in the workflow tutorials. Each makes the same requests as the app and prints the
numbers the tutorial quotes; `expected/` holds the output to expect.

| Script | Tutorial |
|---|---|
| `t01_achromat.py` | 1. An achromatic doublet, from specification to a toleranced design |
| `t02_triplet.py` | 2. A wide-field camera lens (Cooke triplet), compensators and cost |
| `t03_polarization_path.py` | 3. A polarization-critical fold mirror |
| `t04_zemax.py` | 4. Taking over a Zemax design |
| `t05_stray_light.py` | 5. Ghosts, scatter and an inverse-designed illumination lens |
| `t06_automation.py` | 6. Request files, batch studies, requirement checks, reports |
| `t07_polarization_toolbox.py` | 7. The polarization solver |
| `t08_bench.py` | 8. Tolerancing waveplates, measured Mueller data |
| `t09_specify.py` | 9. Requirements, thermal, laser ghosts, polarization tools |
| `t10_elements.py` | 10. Element geometry, drawings, CAD files, glass equivalents |

Setup, from the repository root:

```sh
cargo build --release          # the engine, once
pip install ./python           # or: export PYTHONPATH=$PWD/python
```

Run one from any folder (it writes its files there), or check them all:

```sh
python python/examples/tutorials/t01_achromat.py
python python/examples/tutorials/run_all.py            # compare with expected/
python python/examples/tutorials/run_all.py --write    # store new reference output
```
