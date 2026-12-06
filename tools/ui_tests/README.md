# UI tests

Browser scripts that drive the built app (`web/dist/index.html`) with Playwright and report page errors, error
toasts and suspicious text (`undefined`, `NaN`, `bad … request`). Build first (`cd web && python3 build.py`), then:

| Script | What it does |
|---|---|
| `smoke.py examples\|tabs\|pol\|ana` | loads every example, tab, polarization view or analysis view |
| `monkey.py "<example>" lens,spots,…` | clicks every visible button and checkbox and tries every option of every select |
| `fields.py "<example>" lens,opt,…` | types 0, −1, 1e6, empty, text and 0.0001 into every field |
| `canv.py "<example>" <tabs or view=…/ana=…>` | hovers, clicks, drags, scrolls and double-clicks every chart |
| `flows.py` | editing, invalid input, undo/redo, share links, save/open, units, phone layout, palette, focus |
| `flows2.py` | script examples, notebook, shortcut editor, compare, board, downloads, report, Zemax import |
| `edge.py` | degenerate designs built in the UI (one surface, image first, zero thicknesses) on every tab |
| `allex.py tol\|opt` | runs the tolerance analysis or the optimiser on every example |

`CHROME=/path/to/chrome` selects the browser (default `/usr/bin/google-chrome`); `pip install playwright`.
