# Large traces: plaid mode, chunks, and ray files

This page is for anyone who wants to send more rays through a system than a spot diagram
needs: ten million for a smooth irradiance map, a billion to see what a rare ray does to the
statistics. It explains what `trace_batch` does with such a request, which mode to pick, what
the limits are, and what the engine does so that a large request ends with an answer or a
clear message, never with the machine out of memory. The algorithms are in the
[technical reference](technical-reference.md), section 15.4; the request fields are in the
[agent spec](agent-spec.md).

## Which mode

`trace_batch` traces rays through the sequential system with the batch tracer, on the CPU or
on a GPU. What differs between its modes is what comes back, and that decides the speed.

| You want | Ask for | What comes back |
|---|---|---|
| Every ray: where it ended, its direction, optical path, fate | `output: "rays"` (the default up to 100 000 rays) | a list in the response |
| Every ray of a trace too large to list | `output: "file"` | a binary file on disk, and the summary |
| Polarization figures (transmission, diattenuation, retardance) or a check against the reference precision | `polarization: true`, `check: true`, `output: "summary"` | the summary, the polarization means, the check's worst deviations |
| Only the statistics: how many rays got through, each field's centroid and RMS spot, an image of where they landed; with `polarization: true`, how much light got through and what the coatings did to it | **`mode: "plaid"`** | the summary, an optional image grid, the speed of each phase |

Plaid mode traces each ray (position, direction, optical path, fate, and with `polarization`
its polarization matrix) and sums the
rays as they are traced. Nothing is stored per ray, so it is the fastest path and the only one
whose memory use does not grow with the number of rays. Use it when the answer is a number or
an image. Use the standard mode when you need the rays themselves.

```python
import polartrace as pt

with pt.Engine() as eng:
    d = eng.design_start(kind="triplet", efl=50, fno=4, field_deg=20)
    r = eng.trace_batch(
        prescription=d["prescription"], wl=d["wl"], wavelengths=d["wavelengths"],
        source=dict(d["source"], pattern="grid", n=3760, aim="first", radius=5.0),  # 10⁸ rays
        mode="plaid", backend="gpu", precision="f32",
        image={"nx": 512},                    # optional: a 512 × 512 grid of ray counts
    )
    print(r["n"], r["counts"])                # rays traced, and their fates
    print(r["spots"][0])                      # field 0, first wavelength: rays, centroid, rms (mm)
    print(r["phases"])                        # milliseconds and rays per second of each phase
```

The same request as one line of JSON goes to `pt api`, and to the browser engine (see
[In the browser](#in-the-browser)).

### What each mode computes

The surfaces are intersected and the rays bent by the same code in every mode of `trace_batch`; the modes differ in what a ray carries and what is kept of it.

| Mode | A ray carries | What is kept | Runs on |
|---|---|---|---|
| Plaid | position, direction, optical path | sums over blocks of rays, made where the rays are traced | CPU, GPU, browser GPU (f32) |
| Standard | the same | a record of every ray, read back and then summed | CPU, GPU, browser GPU (f32) |
| Plaid with `polarization` | also a 3 × 3 complex polarization matrix, through every coating | totals: also mean transmission and diattenuation, RMS retardance, a map of the transmitted light | CPU, GPU, browser GPU (f32) |
| Standard with `polarization` | also a 3 × 3 complex polarization matrix, through every coating | a record of every ray | CPU, GPU, browser GPU (f32) |
| Full tracer (every other command, unless `backend` or `precision` is given) | everything: also crystals, anisotropic coatings, stress, coupled-wave gratings | each ray's whole path | CPU, f64 |

* **Surfaces.** Planes and conics are solved in closed form. Aspheres and freeforms are solved by Newton iteration, to 256 roundoffs of the precision; meshes by Möller–Trumbore over a bounding-volume hierarchy.
* **Coatings** (with `polarization`): the characteristic-matrix method, in the working precision.
* **Sums** (plaid): on the GPU, 48-bit sums over blocks of 256 rays about a point inside the spot, added up on the host in double-double.

| Precision | Made of | Digits | Worst landing error, Cooke triplet | Runs on |
|---|---|---|---|---|
| `f32` | one 32-bit float | 7 | 2·10⁻⁵ mm | CPU, GPU, browser GPU |
| `df64` | two 32-bit floats | 14 | 9·10⁻¹³ mm | CPU, GPU |
| `f64` | one 64-bit float | 16 | 3·10⁻¹⁴ mm | CPU |
| `qf128` | four 32-bit floats | 29 | 2·10⁻²⁷ mm | CPU, GPU |
| `dd` | two 64-bit floats | 32 | the reference | CPU |

`df64` and `qf128` are not the IEEE 64-bit and 128-bit formats: they keep the exponent range of f32. They need
every operation rounded as written. Vulkan can promise that; in a browser WebGPU cannot, so the browser's GPU path is f32 only.
The speeds quoted on this page for a graphics card are plaid mode in f32, without polarization, unless a row says otherwise.

### What a plaid answer holds

* `n`, `counts`: rays traced, and how many ended `ok`, `missed`, `vignetted`, `absorbed`, `evanescent`.
* `spots`: for each field and wavelength, the rays that reached the image, their centroid and
  their RMS distance from it (mm), exactly as the standard summary gives them.
* `image` (if asked for): `counts[row][column]`, the rays that landed in each cell, rows from
  the lowest y; `x` and `y` are the grid's edges in mm, `cell_mm` the cell size, `outside` the
  rays that got through but missed the grid. Give `center` and `half_width` to place the grid;
  without them a few hundred pilot rays are traced first and the grid is a square 10 % larger
  than the box they land in.
* `phases`: for each phase its milliseconds and the rays per second it alone would allow:
  `generate` (making the rays), `aim` (aiming them at the stop, when the source asks for it),
  on the CPU `trace` (tracing and summing), on the GPU `pack`, `upload`, `kernel`, `download`
  and `reduce`; `total` is the whole run. On the GPU the device traces a chunk while the host
  adds up the sums of the chunk before, so `kernel` is the time the host spent waiting for
  the device, and the phases together can come to less than the device's own working time.
* `stream`: how the trace was cut: `chunks`, `chunk_rays`, and the memory figures behind that choice.
* `generated`: `"host"` or `"device"`, who made the rays (next section); `"mixed"` when the
  device made some groups' rays and the host the others'.
* `aim`: `{on: "device", steps}` when the GPU aimed the rays at the stop itself.

### Rays made on the GPU

On the GPU a plaid trace of a pupil grid that is not aimed at the stop (`pattern: "grid"`,
`aim: "first"`) needs nothing per ray from the host: a first compute pass writes each chunk's
rays into the kernel's ray buffer on the device, from one table value per grid column and one
per row. The host then neither lists, packs nor uploads rays, and the run is as fast as the
kernel. For a collimated beam the device's rays are the host's to the last bit, in every
precision. For a point source the direction is normalized on the device in the kernel's own
arithmetic, so a ray can differ from the host's by one unit of that precision (in f32 a few
10⁻⁸ in direction; in df64 and qf128 far below anything measurable).

A grid aimed at the stop (`aim: "stop"`) is made on the device too, and aimed there. Aiming is
a search: for each stop target, the launch point whose ray lands on it. The host does that
search once for about 450 seed rays per field and wavelength (a few milliseconds), and fits a
polynomial map from stop target to launch point to them. The device starts every ray at the
map's point and corrects it: it traces the ray to the stop (through the surfaces up to the
stop, without apertures), measures the miss, and moves the launch point by the map's
derivative times the miss. Two such steps reach what an f32 trace resolves; in df64 and qf128
three or more reach the 10⁻¹² mm the host's own aim works to. The answer says so in `aim`
(`{on: "device", steps}`). The device's rays are then the host's to the aim's tolerance, not to
the last bit: in f32 a ray aimed at the very rim of the stop can pass in one and be vignetted
in the other. A field whose seed rays cannot all be aimed, or whose map does not fit them
(the host checks it on 64 targets the fit did not see), is aimed by the host as before, and
`generated` then reads `"mixed"`.

This happens by itself (`generate: "auto"`). `generate: "host"` makes the rays on the host as
everywhere else, for a comparison; `generate: "device"` is an error where the device cannot
make them (the CPU, another mode, fans, a ray list, a grid it cannot aim).

### In the browser

The workbench has a **Fast trace** tab (under Analyze): choose the number of rays, press
Trace, and it shows the fate counts, each field's spot, a map of the image surface, and where
the time went. With WebGPU (a recent Chrome, Edge, or Safari) the trace runs on the graphics
card with the same kernels as the native engine: the rays of the design's beam are made,
aimed, traced, and summed there, in f32 only, so ten billion rays need no more memory than a
thousand. Without WebGPU, or on request, it runs on the browser's processor in f64, up to
two million rays. **Speed test**, next to Trace, measures the device: it traces more and more
rays until one trace takes about a second, and gives the rays per second after a few seconds. From the Script panel the same trace is
`await pt.gpu.traceBatch({mode: "plaid", …})`; `node web/gpu_browser.mjs` runs it in Chromium
against the processor's answer.

### How the sums stay accurate

A billion landing points a few micrometers apart, at a field height of tens of millimeters,
cannot be summed naively: Σx² and (Σx)²/n agree in their first ten digits and the spot size is
in the difference. The engine keeps Σx, Σy, Σx², Σy² as double-doubles (two f64 words, about
32 digits), so the RMS spot has f64 accuracy at any ray count. On the GPU each block of 256
rays is summed on the device about a point inside the spot, in double-float arithmetic, and
the host adds the blocks in double-double, across its threads, in an order that does not
depend on how many threads there are. A test compares the plaid summary with the per-ray
summary on the same rays in every precision.

## Limits

| | |
|---|---|
| Rays per request | 10¹¹. The bound is not memory; it stops a mistyped count from starting a trace of days. `time_limit_s` ends a run early with what it has (`complete: false`). |
| What plaid mode keeps | totals. `check`, and per-ray output are refused with a message that says which mode has them. |
| Surfaces | those of the batch tracer (the agent spec lists them); anything else is refused before tracing. |
| Precision | CPU: f32, df64, f64, qf128, dd. GPU: f32, df64, qf128. |
| Image grid | 2048 × 2048 cells; a cell counts rays (no weighting by transmission). On the GPU the cell of a ray is found in f32, so a ray within rounding of a cell edge may be counted next door. |
| Aiming at the stop | When the trace is cut into chunks, each chunk is aimed on its own. Every ray is still within the aim's 10⁻¹⁰ mm at the stop, but not bit for bit where aiming all at once puts it. Aiming runs on the CPU at about half a million rays per second, far slower than plaid tracing, so launch large traces from the first surface (`aim: "first"`) unless the stop sampling matters. |
| Browser engine | plaid mode for up to 20 million rays, made in one piece, on the CPU; no files. |

## What keeps a large trace safe

**Rays are made as they are needed.** The source is never expanded into a list. The number of
rays is counted from the pupil pattern, and the rays of one chunk are generated, traced and
summed before the next chunk exists. A plaid trace of 10⁸ rays on the CPU peaks at about 70 MB.

**Chunks are sized from the memory that is free.** When a request starts, the engine measures
free RAM (within the container's limit, if there is one) and allows itself half of it. A chunk
is as many rays as that budget holds, up to a million on the CPU and up to what one launch
takes on the GPU (four million, or less if the device's largest buffer is smaller). `stream`
in the answer reports the budget and the chunk size. Two fields override the choice:
`memory_limit_mb` sets the budget, `chunk_rays` the chunk size. The budget covers the
request's working arrays; the process itself and the GPU driver add some tens of megabytes.

**A ray list that does not fit goes to disk.** `output: "rays"` puts every ray in the response,
which takes about 1 to 2.5 kB a ray in memory. If that exceeds the budget, the rays are written
to a `.ptrays` file instead and the answer says so:

```json
{"output": "file",
 "file": {"path": "/tmp/polartrace/trace_batch-7803-1798031283004-0.ptrays", "format": "ptrays",
          "rays": 9975825, "bytes": 798066064, "record_bytes": 80,
          "reason": "9975825 rays as a list need about 11416.4 MB, and memory_limit_mb allows 2000 MB"}}
```

The summary is in the same answer. `output: "file"` asks for the file outright; `path` names
it, or a directory to put it in (default: `polartrace` in the system's temporary directory).
The engine does not delete these files. If the disk fills, the partial file is removed and the
error names it.

**Too little memory is an error, not a crash.** If the budget cannot hold even 256 rays, the
request is refused: `not enough memory to trace 256 rays at a time (about 72 bytes a ray):
memory_limit_mb allows 0.000999 MB. Free some memory, or raise memory_limit_mb`. If the GPU
runs out of its own memory, the launch fails with a message; lower `chunk_rays` or use the CPU.
The engine cannot ask a GPU how much memory is free, only how large a buffer may be.

Not covered: a source of kind `list` is in the request itself, so it is in memory before the
engine sees it. The other commands that use the batch tracer (`optimize`, `tolerance`, `mtf`, …)
trace modest ray counts and are unchanged.

## The ray file

A `.ptrays` file is little-endian: a 64-byte header, then one fixed-length record per ray, in
trace order (field, then wavelength, then pupil sample).

| Header bytes | |
|---|---|
| 0–7 | the text `PTRAYS1` and a zero byte |
| 8–11 | u32: header length (64) |
| 12–15 | u32: record length (80; plus 24 with polarization figures; plus 56 with low words) |
| 16–23 | u64: number of rays |
| 24–27 | u32: flags. 1 = polarization figures, 2 = low words |
| 28–31 | u32: precision. 0 f32, 1 df64, 2 f64, 3 qf128, 4 dd |
| 32–63 | zero |

| Record | |
|---|---|
| 8 × f64 | x, y, z (mm), direction kx, ky, kz, optical path (mm), wavelength (µm) |
| 4 × u32 | status (0 ok, 1 missed, 2 vignetted, 3 absorbed, 4 evanescent), row where the ray stopped, field index, wavelength index |
| 3 × f64, with flag 1 | transmission, diattenuation, retardance (deg); NaN for a ray that has none |
| 7 × f64, with flag 2 | what to add to x, y, z, kx, ky, kz, and the optical path for the full qf128 or dd value |

Three ways to read it:

* **NumPy**, without loading the file: `rays = polartrace.arrays.read_rays(path)` gives a
  memory-mapped structured array with fields `x`, `y`, `z`, `kx`, `ky`, `kz`, `opl`, `wl`,
  `status`, `at`, `field_index`, `wl_index` (and the optional ones).
* **The engine**: `parse_rays` with `path`, `offset`, and `limit` returns that part of the file
  as `[x, y, z, l, m, n, power, wavelength]` rows, the rays that got through only, in the form
  a ray-file source takes. It refuses a `limit` that would not fit in memory.
* **Anything else**: the tables above are the whole format.

## How fast

Rays per second depend on the machine. `python3 tools/bench.py` measures yours: it waits for a
quiet machine, times the native engine and your browser, repeats and checks every row, and writes
a report (`--quick` rehearses it, `--all` runs the test suites first). `tools/bench_batch.py --plaid` prints only this table: a Cooke triplet, three fields and three wavelengths, f32, each row timed after a warm-up.
On a 4-core cloud machine without a GPU (the "GPU" rows run Mesa's software Vulkan driver on
the same four cores, so they show that the path works, not what a graphics card does):

| Rays | Backend | Mode | Seconds | Rays/s, whole request | Rays/s, tracing alone |
|---|---|---|---|---|---|
| 993 564 | CPU | polarization on | 1.03 | 0.96 M | 1.31 M |
| 993 564 | CPU | polarization off | 0.61 | 1.63 M | 3.35 M |
| 993 564 | CPU | plaid | 0.20 | 4.99 M | 5.55 M |
| 993 564 | software Vulkan | polarization on | 1.05 | 0.95 M | 1.29 M |
| 993 564 | software Vulkan | polarization off | 0.47 | 2.12 M | 5.39 M |
| 993 564 | software Vulkan | plaid | 0.09 | 11.64 M | 11.77 M |
| 9 975 825 | CPU | polarization on | 8.96 | 1.11 M | 1.47 M |
| 9 975 825 | CPU | polarization off | 5.31 | 1.88 M | 3.23 M |
| 9 975 825 | CPU | plaid | 1.74 | 5.74 M | 6.50 M |
| 9 975 825 | software Vulkan | polarization on | 10.53 | 0.95 M | 1.21 M |
| 9 975 825 | software Vulkan | polarization off | 3.87 | 2.58 M | 5.84 M |
| 9 975 825 | software Vulkan | plaid | 0.71 | 14.02 M | 14.05 M |
| 99 931 869 | CPU | polarization on | 95.31 | 1.05 M | 1.36 M |
| 99 931 869 | CPU | polarization off | 52.89 | 1.89 M | 3.23 M |
| 99 931 869 | CPU | plaid | 17.20 | 5.81 M | 6.57 M |
| 99 931 869 | software Vulkan | polarization on | 104.97 | 0.95 M | 1.23 M |
| 99 931 869 | software Vulkan | polarization off | 48.81 | 2.05 M | 3.78 M |
| 99 931 869 | software Vulkan | plaid | 9.93 | 10.06 M | 10.07 M |

Read it as: what you ask for costs more than how you trace it. With the polarization, every
ray carries a 3 × 3 complex matrix through every coating. Without it, the standard summary
still builds a record per ray on the host. Plaid mode does neither. In the GPU plaid rows the
rays are made on the device too (see above), so the whole request runs at the speed of the
kernel; on a real GPU the kernel is many times faster than here. When the host makes the rays
(`generate: "host"`, a fan, a ray list), the phases show what then limits the run: generating
the rays on the CPU and packing them for the device.

On a graphics card the plaid rows look like this. Measured on a laptop with an Intel Core
i7-13620H, 16 GB of memory, and an NVIDIA GeForce RTX 5070 Laptop GPU (8 GB, Vulkan), same
design, f32, rays made on the device:

| Rays | Seconds | Rays/s, whole request |
|---|---|---|
| 99 931 869 | 0.10 | 1.02 billion |
| 999 803 556 | 0.93 | 1.08 billion |
| 9 999 656 757 | 9.10 | 1.10 billion |

Ten billion rays in under ten seconds; a second run took 9.16 s. About three quarters of that
is the device tracing, and most of the rest the host adding the block sums.
These are geometric rays in f32 through six surfaces: df64 costs several times more per ray,
and so does a longer or more aspheric system.

These rows fill the first surface without aiming. With the rays aimed at the stop
(`tools/bench_batch.py --plaid --aim`) the device traces each ray two or three more times as
far as the stop, and the host still makes no rays. On the software driver above that came to
a third of the rate (4.0 against 12.0 million rays a second at 10⁷ rays).
