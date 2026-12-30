# AGENTS.md

Guide for AI coding agents working **on** this repository. To **use** the
engine for optical design, read [docs/agents/README.md](docs/agents/README.md)
instead. The MCP server there needs no knowledge of this code.

## What this is

Polartrace is a polarization ray tracer and lens-design tool. One engine
(Rust, `crates/pt-core`) sits behind one JSON API (`crates/pt-api`, the
`call(request) -> response` function). Everything else is a client of that
API:

| Client | Path |
|---|---|
| command line `pt` (incl. `pt api`, one JSON request per line) | `crates/pt-cli` |
| Python package (native via pyo3, or the `pt api` process) | `crates/pt-py`, `python/polartrace` |
| agent layer: workspace + MCP server | `python/polartrace/agent` |
| browser workbench, using a **JavaScript port** of the engine | `web/engine.js`, `web/ui/*.js`, `web/app.html` |
| browser GPU experiment (WebGPU, f32, Script panel's `pt.gpu` only) | `web/gpu.js` (driver for pt-gpu's WGSL; `node web/gpu_browser.mjs` runs it in Chromium) |
| website (polartrace.studio) | `site/` (page parts in `site/src/`) |

## Where things are

* Physics: `crates/pt-core/src/` (`prt.rs` polarization ray tracing matrices,
  `thinfilm/` coatings, `system.rs` the sequential tracer, `nonseq.rs`,
  `material.rs`, `surface.rs`, `analysis.rs`, `validation.rs`).
* API commands: `crates/pt-api/src/lib.rs` (`match cmd.as_str()` dispatches
  ~80 commands to the modules beside it: `optimize.rs`, `tolerance.rs`,
  `metrics.rs`, `psf.rs`, `polsynth.rs`, …).
* Docs:
  * `docs/agent-spec.md`: compact API reference, every command.
  * `docs/technical-reference.md`: algorithms, formulas, validation.
  * `docs/tutorials/`: workflows.
* Examples: `examples/*.json`, `python/examples/`.

## Build and test

```bash
cargo build --release --workspace
cargo test --release --workspace
./target/release/pt validate                       # physics validation suite
node web/conformance.mjs                           # JS port must match Rust (needs target/release/pt)
node web/gpu_check.mjs                             # browser WebGPU driver packs as pt-gpu (needs target/release/pt)
cp target/release/lib_native.so python/polartrace/_native.abi3.so && (cd python && python -m pytest -q)
python3 web/build.py                               # workbench → web/dist/index.html
python3 site/build.py                              # website → site/dist
node site/check.mjs                                # browser checks of site/dist (needs Playwright)
python3 tools/bench.py --quick                     # rehearse the speed test (the real one, without --quick, needs a quiet machine and a GPU; --all runs the test suites first)
```

CI (`.github/workflows/ci.yml`) runs all of these, plus clippy with `-D warnings` and the
WebAssembly build (`tools/wasm_check.mjs`). The website workflow (`site.yml`) runs the browser checks before
every deploy, and on pull requests that touch `site/` or `web/`.

## Rules that keep the project consistent

* **Two engines, one answer.** Any change to engine behavior goes into the
  Rust code *and* `web/engine.js`. Add cases to `web/conformance.mjs` (the worst
  deviation today is ~1e-8 relative); `--write` refreshes
  `web/conformance_cases.json`, which the app replays on the device.
* **A new or changed command** must be documented in `docs/agent-spec.md` (one
  dense line, same style), and the copies refreshed with
  `python3 tools/sync_agent_docs.py` (a test checks they match). New optimizer
  parameters also go into `apply_variable` in `python/polartrace/agent/workspace.py`.
* **Conventions** (never change them silently):
  * time dependence `exp[i(k·r − ωt)]`, `N = n + iκ`;
  * Jones vectors `(E_s, E_p)`, `ŝ = k̂×η/|k̂×η|`;
  * units: mm, µm (wavelength), nm (film thickness), degrees.
* **Physics changes need validation.** Add a literature case to `crates/pt-core/src/validation.rs` or
  `crates/pt-api/src/validation.rs`, with its reference. For behavior over a range, sweep the input and
  compare every sample (`crates/pt-api/src/physics.rs`). [docs/validation.md](docs/validation.md) is the public account of what is checked.
* Generated, don't edit: `web/dist/`, `site/dist/`, `target/`, `python/polartrace/agent/docs/`.
* Public docs do not mention internal version history.
* Spelling is American everywhere people read it (color, center, optimize, catalog, fiber, aluminum). The API keeps its
  existing names (`coating_colour`, `centring_arcmin`, `centre_deg`, the `colour` command): never rename those.
* The version is written once, in `Cargo.toml` (`workspace.package`); everything that shows it (engines, badge, saved
  files, Python package) reads it from there. Never type it anywhere else. `?preview` in the address shows "Preview" instead, for
  screenshots and demos (see `site/README.md`).
* License: MIT OR Apache-2.0.

## Context-saving tips for agents

* Do not read `web/engine.js` (about 11k lines) whole; search it for the command or
  function name. The UI is one script kept in parts, `web/ui/NN-topic.js` (joined in
  name order by `web/ui_source.py`; `00-core.js` opens the shared function scope and the
  last part closes it), so find the part by its topic, then search inside it. The
  website's page is kept the same way in `site/src/`.
* `docs/agent-spec.md` (~150 lines) describes every command's fields; read it
  before opening `crates/pt-api` sources.
* To try a request, run `echo '{"cmd":"version"}' | ./target/release/pt api`, or use Python:
  `polartrace.Engine().call({...})`.
