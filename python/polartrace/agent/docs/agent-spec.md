# Polartrace agent spec

Polarization ray tracer + lens design. One JSON-in/JSON-out API, identical in Rust and JS engines.
Units: lengths mm, wavelengths µm, angles deg, coating thickness nm. z = optical axis, light +z.

## Call
- Agent tools (no code needed): MCP server `python -m polartrace.mcp --root <dir>` (named designs, checked edits with undo, optimiser results applied, compact answers; set-up in docs/agents/README.md). Same from Python: `from polartrace.agent import Workspace`.
- Python: `import polartrace as pt`; `with pt.Engine() as eng:` (`backend="auto"|"native"|"process"`).
  `eng.call(req)`, `eng.call_many([req,…])`, `eng.<cmd>(**fields)`; when a field is named `from`, pass a dict: `eng.pol_synth({...})`.
  Error → `pt.PolartraceError`. Helpers below. Setup: `cargo build --release; pip install ./python`.
- CLI: `pt api` — one request per stdin line → one response line. `pt report req.json --out r.html`. `pt validate`.
- JS: `require('web/engine.js').call(req)`.
- Request = `{"cmd": "<name>", ...fields}`. Response = object, or `{"error": str}` (`"internal": true` = engine bug).
- Any request: `parallel: "auto"|"on"|"off"`, `threads`.

## Files (what to hand a human)
- Workbench (app) opens: `.ptdesign.json` (its own save; it also carries the engine request under `request`), a request `.json` (one JSON object with `prescription`; File → Export writes `{"format":"polartrace-request",…}`), `.jsonl` (uses the first line with a `prescription`), `.zmx`. A bare P loads with a default on-axis beam at 587.6 nm, so never deliver P alone: wrap it in a request with `source` and `wavelengths`. It never runs analysis lines; it only loads the design.
- Deliver a design as `<name>.request.json`: ONE object `{"format":"polartrace-request","cmd":"metrics","prescription":P,"wl","wavelengths","source","polarization"}`, pretty-printed. Put command batches in a separate `<name>.requests.jsonl` (for `pt api < f`; one compact object per line, no blank lines, no trailing commas, no comments, no NaN/Infinity). Never name JSONL `.json`.
- Reading files back: `pt.load_request(path)` (= `pt.load_design`) takes a `.ptdesign.json`, a request `.json`, a `.jsonl` (first line with a prescription) or a bare P (default beam, with a warning) → request dict. `pt report` takes a request or a `.ptdesign.json`.
- Results for humans: `pt report <name>.request.json --out <name>.html` (or `pt.report`). Optimizer/tolerance outputs don't change P: write the updated P into a new request file.
- The app keeps coatings, apertures, polarization (linear/circular), ambient. It drops gratings, crystals, stress, scatter, depolarizers, deformations, meshes, `global` placement and `kind:"list"` sources (it tells the user); keep those in Python/CLI.

## Common fields (optical commands)
`prescription` (P), `wl` (primary µm), `wavelengths` [µm] (default [wl]), `source` (S), `polarization` (J, optional).

### P: prescription
`{"name":str, "ambient":M, "rows":[R...], "stop":int|null}`. Rows in order; last row = image plane (radius null, thickness 0).
`stop` = 0-based row index of aperture stop (needed for `source.aim:"stop"`, Seidel, pupils).

### R: row (surface + the gap after it)
Required: `thickness` (mm to next vertex; negative after a mirror), `material` (M filling the gap after this surface; for `mirror:true` it is the mirror substrate whose n,k (+coating) give the reflectance, e.g. Al/Ag via RiiDb or Constant(0.13,3.3); the light stays in the incident medium).
Optional:
- `name`, `radius` (null=flat; + = center at +z), `conic`, `asphere` [a4,a6,a8,…] (Σ aᵢ r^(2i+4)), `semi_diameter` (null=unlimited)
- `coating` C (default none), `mirror` bool, `aperture` {"Circular":{radius}}|{"Annular":{inner,outer}}|{"Rectangular":{half_x,half_y}}|{"Elliptical":{half_x,half_y}}
- `decenter` [x,y], `tilt` [x,y,z] deg, `follow` "None"(default, only this surface)|"Tilt"(coordinate break)|"Fold"(fold mirror: tilt applied twice; next thickness negative); `global` {origin:[x,y,z], tilt:[3]}
- `kind` "standard"|"biconic"(`radius_x`,`conic_x`)|"polynomial"(`poly` [[i,j,a]] Σ a xⁱyʲ)|"zernike"(`zernike` [mm], `zernike_set` "standard"|Fringe default, `norm_radius`)|"qcon"(`qcon`,`norm_radius`)|"mesh"(`mesh` [[9 vertex coords]] triangles)
- `deformation` {zernike:[mm], norm_radius, set} added to any surface
- `grating` {period_um, order, model:"rcwa"(default)|"ideal", depth_um, fill(0.5), angle_deg, ridge:M, groove:M, harmonics(10), profile:"lamellar"|"blazed"|"sinusoidal"|"slanted"|"polarization", slices(16; staircase of blazed/sinusoidal/slanted), slant_deg(slanted), t_pass,t_block(ideal)} — period_um>0
- `crystal` {kind:"uniaxial"([no,ne])|"biaxial"([nx,ny,nz]), indices:[M], axis:[3], euler:[3], mode:"o"|"e"|"slow"|"fast", frame:"local"|"global", rotation_deg_per_mm} — bulk after this surface
- `stress` {kind:"uniform"|"radial", nm_per_cm, angle_deg, radius, power}; `thermal_gradient` {delta_k, radius, youngs_gpa, stress_optic, cte}
- `coating_taper` {power, a2, a4}: the coating's layers scale by |cos θ|^power·(1 + a2 sin²θ + a4 sin⁴θ), θ = angle between the local surface normal and the row's z axis (film thinning on steep surfaces)
- `grin` {nr2, nr4, nr6, nz1, nz2, nz3, step_mm(0.05)}: gradient index of the medium after the row, n = n₀(material) + nr2·r² + nr4·r⁴ + nr6·r⁶ + nz1·z + nz2·z² + nz3·z³ in the row's local frame; traced by Runge–Kutta; Seidel refuses it
- `scatter` {model:"lambertian"|"gaussian"|"harvey", tis, side:"reflect"|"transmit"|"both", sigma_deg, slope, rolloff, depolarization, rings, azimuths}
- `depolarizer` {mueller:4×4, combine:"after"|"replace", frame:"sp"|"global"}
- `surface_mode` "auto"|"refract"|"reflect"|"split"|"absorb"|"pass"; `nonsequential` bool (non-sequential `pass` rows are screens for pass-through detectors; `absorb` + `scatter` = matte black: `tis` scatters back, the rest is absorbed and booked to that row)
- `array` {nx, ny, pitch:[px,py], rows:k(1)}: this row and the next k−1 are repeated on an nx×ny grid centred on their position (offset along global x,y: added to `global.origin`, else to `decenter`). Expanded before anything else: copies follow x fastest, names get " [i,j]", `front_medium_of`/`back_medium_of`/`stop` are renumbered (inside a group to the same copy), and all row indices in the request (detectors, variables…) refer to the EXPANDED rows. `expand_arrays` → `prescription`, `rows`, `first_row` (new index of each original row).

### M: material (one-key object)
`{"Catalog":{"name":"N-BK7"}}` built-ins: AIR N-BK7 N-SF11 N-SK16 N-F2 SIO2 MGF2 AL2O3 CALCITE-O/E QUARTZ-O/E ·
`{"RiiDb":{"page":"specs/SCHOTT-optical/N-SF5"}}` (refractiveindex.info, offline; find pages with `rii_catalog`) ·
`{"Constant":{"n":1.5,"k":0}}` (k optional, default 0) · `{"Sellmeier":{"b":[…],"c":[…]}}` (c in µm²) · `{"Cauchy":{"a","b","c"}}` ·
`{"Offset":{"base":M,"dn":x}}` · `{"Zemax":{"name","formula","coeffs"}}` · `{"Thermal":{"base":M,"dt":0,"data":{"dn_dt":1/K,"cte":1/K,"t_ref":20,"d0","d1","d2","e0","e1","ltk"}}}` (all data optional; Δn = dn_dt·ΔT + Schott terms).
Temperature: `thermal_sweep`/temperature changes use each glass's thermal data. Catalog N-BK7 and AGF glasses have it; for anything else (polymers, Sellmeier, Constant) wrap it in `Thermal` with `dn_dt` and `cte`, or only the mount/spacings change (the response lists `warnings`).

### C: coating
`{"name":str, "items":[Item...]}` first item faces incoming light. Item = `{"Layer":{"medium":{"Iso":M}, "thickness":{"Nm":x}|{"Qwot":{"at_um":λ}}|{"Waves":{"waves","at_um"}}, "label":""}}`
or `{"Repeat":{"times":n,"items":[...]}}`. Medium also `{"Biaxial":{"n":[M,M,M],"phi_deg","theta_deg","psi_deg"}}`, `{"Tensor":{"eps":3×3×[re,im]}}`. Max 100000 expanded layers.

### S: source
`{"kind":"collimated", "radius":mm, "fields":[[x°,y°],…], "pattern":"grid"|"fan_y"|"fan_x"|"cross", "n":k, "aim":"first"|"stop"}`
(pupil disc of `radius` on z=0; `aim:"stop"` fills the stop instead). `{"kind":"point","points":[[x,y,z<0],…],"radius","pattern","n"}`.
`{"kind":"list","rays":[{"r":[3],"k":[3],"wl":µm?,"jones":J?}]}`.

### J: polarization
`{"jones":[[Re,Im],[Re,Im]]}` (Ex,Ey) or `{"stokes":[S0,S1,S2,S3]}`. Absent = unpolarized/not tracked. Linear θ: `[[cosθ,0],[sinθ,0]]`.

## Python helpers
`pt.prescription(rows, name="", ambient=None, stop=None)`, `pt.row(radius, thickness, material, semi_diameter=None, **extra)`,
`pt.catalog(name)`, `pt.constant(n,k=0)`, `pt.sellmeier(b,c)`, `pt.cauchy(a,b,c)`, `pt.AIR`, `pt.coating(name, items)`, `pt.layer(M, nm=|qwot_um=)`,
`pt.repeat(n, items)`, `pt.NO_COATING`, `pt.collimated(radius, fields=[(0,0)], pattern="grid", n=7, aim=None)`, `pt.point_source(pos, radius,…)`,
`pt.linear(deg)`, `pt.circular(right=True)`, `pt.load_request(path)`/`pt.load_design(path)` (see Files), `pt.report(eng, req, "out.html")`.

## Workflow (minimal, verified)
```python
import polartrace as pt
d = eng.design_start(kind="achromat", efl=100, fno=5, field_deg=1)      # kinds: singlet achromat triplet paraboloid
p, base = d["prescription"], {k: d[k] for k in ("wl", "wavelengths", "source")}
V = [{"row":0,"param":"curvature"},{"row":1,"param":"curvature"},{"row":2,"param":"curvature"},{"row":2,"param":"thickness","min":80}]
o = eng.optimize(prescription=p, variables=V, operands={"spot_weight":1,"efl":{"value":100,"weight":10}}, max_iter=30, **base)
for v in o["variables"]:                                     # results are NOT applied: copy them back
    r = p["rows"][v["row"]]
    if v["param"] == "curvature": r["radius"] = 1/v["value"] if v["value"] else None
    else: r[v["param"]] = v["value"]
t = eng.tolerance(prescription=p, tolerances={"radius_frac":0.005,"thickness_mm":0.1,"decenter_mm":0.05,"tilt_deg":0.05,"index":0.001},
                  monte_carlo={"trials":500,"seed":7}, n=9, **base)  # t["nominal"], t["rss"], t["perturbations"], t["monte_carlo"]["p90"]
m = eng.metrics(prescription=p, requirements=[{"metric":"efl_mm","min":99,"max":101},{"metric":"rms_spot_um","op":"<","value":5}], **base)
```

## Optimization
`optimize`: `variables` [V], `operands` O, `max_iter`(10), `ignore_apertures`(true), `configs` [{prescription, operands?, weight?}] (multi-config; V.config picks one; a shared variable starts from `prescription`'s value), `active`, `algorithm` `dls`(default; damped least squares)|`trust_region`(dogleg, `radius`(1) in scaled units)|`nelder_mead`(derivative-free simplex, `simplex`(1); budget max_iter·(n+1) evaluations), `jacobian` `forward`(default)|`central`. Unknown fields anywhere in V or O are errors.
- V: `{row, param, min?, max?, layer?, term?, tied?:[[row,layer]], config?}`; param: `curvature` `thickness` `conic` `a4` `a6` `a8` `tilt`(term 0/1/2) `decenter`(term 0/1) `zernike`|`qcon`|`poly`(term) `layer_nm`(layer) `crystal_euler`(term).
- O: `spot_weight`(1; RMS spot over fields/wavelengths), `efl`, `track_max`, `retardance`(RMS°), `diattenuation`, `leak`, `transmission_min` — each `{value, weight}`;
  `state_error` {target:[s1,s2,s3], value(°), weight} (needs polarization); `custom` [{cmd:{…any request}, path:"fields[*].rms", agg:"mean|max|min|sum|rms|maxabs", op:"target|min|max", value, weight}] (path reads the command's own output: spots `rms` is mm; the command gets the trial prescription, `wl`, and the request's `source`/`wavelengths`/`polarization` unless `cmd` sets its own; a command that fails or a path that matches nothing adds a constant 1000·weight, shows as null in `start.custom` and is explained in `warnings`).
- Merit = Σ residual², residual = (value − target)·weight in each operand's own unit: spot terms in µm, efl/track in mm, angles in °. Weights are not normalised; balance them as weight ≈ (spot µm you accept)/(error you accept in that unit). E.g. efl to ±1 µm against a 5 µm spot: weight 5/0.001 = 5000. `efl` targets the image-space f′ = n′/Φ (see Metrics).
- Out: `variables` [{row,param,value,…}], `merit_start`, `merit`, `start`/`now` {rms_um, efl, track, …}, `converged`, `history`, `algorithm`, `iterations`, `evaluations`, `lambda`(dls)|`radius`(trust_region), `warnings`? (operands that gave no value).
- `backend` "cpu"|"gpu", `precision` (as trace_batch; either one switches it on): the merit traced by the batch tracer, every point of a Jacobian in one call (one GPU launch). Same surfaces as trace_batch; polarization operands too (isotropic coatings only: anisotropic coatings and stress = error). Finite-difference step max(1e-6, √u). `gpu_aim`(false): true = on the gpu, every candidate's rays are aimed at the stop there too (df64, one launch per Newton round for the whole Jacobian; rounds under 4096 rays on the cpu). Also taken by global_optimize and by tolerance compensators. Out adds `backend`, `precision`, gpu_timing?{pack,upload,kernel,download,unpack,visit,launches,run (ms)}. JS: cpu only.
- Choosing: `dls` is robust and the default; `trust_region` usually needs fewer evaluations and handles active bounds well; `nelder_mead` for few variables and noisy/kinked merits (slow above ~10 variables); `central` when forward differences stall near the optimum (2× cost per Jacobian).
`global_optimize`: optimize fields (`algorithm` is the local polish) + `strategy` `multistart`(default: `starts`, `seed`, `spread`)|`differential_evolution`(`population`(max(10,5n), 4–60), `generations`(30), `mutation`(0.7), `crossover`(0.9), `seed`, `spread`; box = variable bounds or start ± spread; best member polished; each generation's merits in one call, one GPU launch with `backend` "gpu"; out `evolution` {population, generations, evaluations, best_merit[], best_member_merit, polished_merit}), `glass` {rows:[i], candidates:[{name, material:M}], passes} → also `glass` [{row, pass, ranked:[{name,merit}], kept}] (apply ranked[0] where kept), `merit_initial`.
`coating_optimize`: `coating`, `n_in` M, `n_out` M, `variables` [{layer, min?, max?}], `targets` [{quantity:"R"|"T"|"retardance_r"|…, wl:[a,b]|x, aoi_deg, value, kind:"target"|"min"|"max", points, weight}], `max_iter`, `remove_below_nm` → `coating`, `merit`.
`stock_match`: `first`, `last` (row range of an element), `max_candidates` → `results` [{name, rms_spot_um}].

## Tolerancing
`tolerance`: `tolerances` {radius_frac, thickness_mm, decenter_mm, tilt_deg, index, coating_frac, stress_nm_per_cm} (applied to every row);
`per_row` [{row, kind:"radius|thickness|decenter_x|decenter_y|tilt_x|tilt_y|index|coating|stress", tol}]; `criterion` "rms_spot_um"(default)|"retardance_rms_deg"|"diattenuation_mean"|"leak_mean"|"transmission_mean";
`compensator` "focus"(default)|"none"; `compensators` [V + step?]; `monte_carlo` {trials, seed, distribution:"uniform"|"normal"}; `n` rays/field. `backend`/`precision` (as trace_batch): every build (nominal, ± each perturbation, each trial) traced by the batch tracer in one call (one GPU launch), compensators too; polarization figures where it can trace them (else null; a polarization criterion = error).
→ `nominal`, `rss`, `perturbations` [{row, kind, tol, worst, …}] sorted, `monte_carlo` {mean, p50, p90, p98, max, values}.
`tolerance_cost`: tolerance fields + `budget` (allowed criterion rise) + `cost` {kind:{c0,t0,min,max}} → `allocation`, `cost_nominal`, `cost`, `yield` = fraction of Monte Carlo builds (with the allocated tolerances) whose criterion ≤ nominal + budget, `yield_builds` [good, trials], `yield_note`. The allocation is linear (RSS of the single-tolerance changes = budget), so the yield is often well below 1: it is the check on that assumption.

## Metrics & requirements
`metrics` (+`requirements`, `wavefront`:bool, `pupil_n`, `polarization`: true or J) → `metrics` {name:value}, `requirements` [{metric,target,value,margin,pass}], `passed`, `failed`, `catalog`.
Names: efl_mm efl_air_mm bfl_mm f_number total_track_mm rms_spot_um max_rms_spot_um rms_spot_refocused_um best_focus_shift_mm airy_radius_um spot_to_airy transmission distortion_pct wavefront_rms_waves strehl retardance_max_deg diattenuation_max.
- `efl_mm` = image-space focal length f′ = n′/Φ; `efl_air_mm` = 1/Φ (equal when the image is in air). With the image in a medium n′ (encapsulant, immersion) target `efl_air_mm` for "focal length". `f_number` = efl_air/(2·beam radius); `distortion_pct` = worst field, chief ray vs efl_air·tanθ at `wl` (field_curves gives the same per field at its own wavelength). `first_order` also returns `n_image`, `efl_air`.
- Spot/wavefront/strehl use the first field; with `polarization` set, `retardance_max_deg`/`diattenuation_max` are peaks over every field's pupil.
Requirement: `{metric, op:"<"|"<="|">"|">=", value}` | `{metric, op:"=", value, tol}` | `{metric, min, max}`; optional `label`. `compare`: `a`, `b` (two P) + requirements → per-metric changes.

## Commands (fields beyond the common ones → main outputs)
Geometry/first order
- first_order: object_z? → efl, bfl (from last row). layout → surfaces. stop_info → stop, epd, ep_z. seidel → surfaces, total, distortion_percent.
- trace → rays[{points:[[x,y,z]…], status, transmission, k, jones, field_index, wl}]. inspect (one ray{r,k}|pupil[px,py] → hits[] full per-surface record), ray_table (surface, max_rows), pupil.
- trace_batch: fast trace (plane, conic, even-asphere, biconic, polynomial (powers ≤ 20), zernike (orders ≤ 20; expanded into x,y monomials) and qcon (≤ 30 terms) rows, ruled gratings (the row's order, by the vector grating equation; the polarization with model "ideal"; phase surfaces, a grating next to an absorbing medium, polarization through an RCWA grating = error), gradient-index media (grin: the full tracer's Runge–Kutta steps in the working precision, polarization by parallel transport), deformations (folded into the polynomial form on plane, conic, even-asphere (powers ≤ 20), polynomial and zernike rows; on biconic, qcon or mesh = error), meshes (≤4M triangles; Möller–Trumbore over the BVH in the working precision, ties on shared edges to the first triangle); crystal = error), `backend` "cpu"(default)|"gpu", `precision` "f32"|"df64"(2×f32, ~48 bits)|"f64"|"qf128"(4×f32, ~96 bits, f32 exponent range)|"dd"(2×f64, ~106 bits) (default f64 on cpu, df64 on gpu; the gpu runs f32, df64, qf128), `check` (compare with cpu dd), `polarization` (true or J: also the polarization through isotropic coatings, tapered ones included; anisotropic coatings, stress = error), `output` "rays"|"summary" (default summary above 100k rays; ≤20M rays), `gpu_aim`(false; true with gpu: aim at the stop on the gpu in df64) → n, counts{ok,missed,vignetted,absorbed,evanescent}, spots[{field_index,wl,rays,centroid,rms (mm)}], ms (trace, with the per-ray figures and check comparisons made as the rays come back), ms_rays (generating and aiming the rays), rays_per_s, unit_roundoff, device?, rays?[{status, at (row index where stopped), r, k, opl (mm), field_index, wl, r_lo/k_lo/opl_lo for qf128/dd, transmission/diattenuation/retardance_deg/jones_cum (first hit's s,p → last hit's) with polarization}], polarization?{rays,transmission_mean,diattenuation_mean,retardance_rms_deg}, check?{max_dr_mm,max_dk,max_dopl_mm,fates_differ,rays_compared,max_dprt?,max_dflux?}, gpu_timing?{pack,upload,kernel,download,unpack,visit (the per-ray work on the records as they come back) (ms),launches}. Aperture edges: 1e-9 relative tolerance, f32 1.5e-5 (256 roundoffs). gpu_info → available, name, backend, device_type, exact (float ops kept unfused and unreordered: Vulkan only), precisions | reason. JS: cpu only.
- spots: surface? → fields[{rms (mm),airy (mm),…}], focus_shift, rms_at_best. `backend`/`precision` (as trace_batch): the rays traced by the batch tracer (image only; chief ray by the full tracer). Units: `spots`/`trace` lengths are mm; `metrics` and optimizer operands name their unit (`_um`, `_mm`). fans: n. field_curves: steps, max_field.
Image quality
- Single-field commands (jones_pupil, mtf, psf_matrix, pupil_fit, pupil_decompose, …): `field_index` (0-based into source.fields; past the end = error) or `field:[x°,y°]` (replaces the source's fields).
- mtf: field_index|field, n (pupil grid, rounded up to odd, 33), m (FFT, rounded up to a power of two ≥ 2n, 128), nu_steps (100, ≤2000), nu_max (default cutoff; set it to the band you care about, e.g. 100 cyc/mm), weights, through_focus{range_mm,steps,nu}, ee_radius_mm, `backend`/`precision` (as trace_batch: the pupil rays through the batch tracer, aimed on the gpu with it; depolarizers, and what trace_batch refuses for polarization, = error) → nu, tangential, sagittal, encircled, n, m.
- psf_matrix: n, m, crop, decompose → mpsf, strehl. jones_pupil: n, field_index|field → points[{retardance_deg, diattenuation,…}], rms_waves, strehl, chief. pupil_fit: basis, terms. These three, and image_sim, pupil_decompose, field_map, nodal_aberrations, pulse and partial_coherence, take `backend`/`precision` as mtf does (the OPD from the optical paths' high and low parts). pupil_decompose. field_map: grid{nx,ny,x_max}. null_test: row (a concave conic/even-asphere surface; R > 0 is mirrored to be met from its concave side), wl (test, µm; 0.6328), semi_diameter?, focus_z? (default the centre of the vertex–edge sphere), cgh_position (0–1 from focus to vertex; 0.5), terms (8), n (check pupil) → best_fit_sphere{radius,focus_z}, departure{pv_waves (double pass), max_slope_waves_per_mm, pv_um_surface, profile[[r,waves]]}, cgh{z, distance_to_vertex, distance_to_focus, semi_diameter, coeffs (radial phase, rad, ρ = h/norm_radius), max_line_density_per_mm, min_period_um, fit_error_waves}, residual{rms_waves,pv_waves} (the double-pass test traced: focus → CGH → surface → CGH → focus, +1 order), test_prescription, source. nodal_aberrations (collimated): grid{nx,ny,x_max,y_max} (default 5×5 over the source fields), n (pupil, odd) → fields[{field, zernike_waves Z1–Z9 Fringe, astigmatism_waves/angle_deg, coma_waves/angle_deg}], astigmatism{c0,c1,c2,nodes_deg}, coma{d0,d1,node_deg}, focus{e0,tilt,curvature,centre_deg} (fit A = c₀+c₁H+c₂H², C = d₀+d₁H; place the image at best focus).
- image_sim: scene{pattern,period_um}, n, m, mode, analyzer → image, contrast. partial_coherence: object, illumination{kind,sigma_in,sigma_out}. sensor: input, sensor.
Polarization
- birefringence, split (threshold, max_scatter → paths), depolarize, coherence, poincare (states), mueller_decompose (mueller 4×4 → retardance_deg, diattenuation, depolarization_index, physical).
- pol_synth (dict call): mode "connect"(from,to: "H|V|D|A|R|L" or {azimuth_deg,ellipticity_deg}, templates:[["QWP","HWP"],…], band:[µm,µm]) | "decompose"(retarder|jones) | "achromat"(target, plates, retardance_deg, band) | "compensate"(P,source) | "tolerance"(sequence, from, to, axis_tol_deg, retardance_tol_pct, trials, spec_deg, adjust) | "geometric_phase"(states).
  Element: "QWP" "HWP" "LCVR@45" "rotator" or {type:"linear", retardance_deg:x|"free", axis_deg:x|"free", min_deg, max_deg}.
- mueller_data: mode "parse"(text: CSV/AxoScan M11…M44) | "fit"(text, model{type:"film"|"sequence",…, free}, elements) | "simulate"(model, parameters, points, noise, format:"csv") | "map" | "fit_design"(P, variables[{path}]) | "simulate_design".
- polarimeter: mode design|simulate|measure|calibrate. lc_cell: preset, voltages, cell, view. form_birefringence: ridge, groove, fill, period_um, depth_um, model. thermal_sweep: from_c, to_c, steps, mount_cte, mount_stress[{row,nm_per_cm_per_k}] → rows, summary{focus_um_per_k, athermal}, warnings (glasses without thermal data: see M `Thermal`).
Stray light / illumination / beams
- ghosts: beam_radius, n, threshold → paths[{description, sig, power, nominal}], ghost_power. `description` is plain language ("reflects at row 3 (L1 back), then row 1 (L1 front)", rows 1-based); `sig` is compact: per surface hit "<scene surface><T|R>" (T transmit, R reflect; scene surfaces are 0-based and skip dummy rows, see `surfaces[].rows`). ghost_focus: beam{radius_mm,m2}, laser{energy_j,lidt} → ghosts[{damage_margin,focus}].
- nsc_trace: sources[{kind:"point"|"collimated"|"lambertian"|…,position,direction,cone_deg,radius,rays,power}], detectors[{row,nx,ny,pass}], far_field{nx,ny,max_deg,angular,axis}, housing[{name,profile [[r,z]…],origin,axis_z,axis_x, reflectance (0.05, Lambertian, rest absorbed; 0 = black) | scatter{…}}] (revolved bodies traced as absorbing walls, 64 sides; listed in absorbed_by as "Housing: name"), paths (≤50000 drawn), seed → detectors[{direct,ghost,scattered,pass}], totals{detected,absorbed,escaped,lost,surface_loss}, absorbed_by, far_field.
  `pass:true`: the detector records rays and lets them continue (stack screens; put them on non-sequential `pass` rows); totals.detected counts only stopping detectors. far_field counts light travelling along `axis` (default +z, Cartesian or `angular`). Row `scatter` adds scatter; `absorb`+`scatter` = matte black wall. Use row `array` for lenslet arrays; scenes over 24 surfaces get a bounding-volume hierarchy automatically (≈10⁴–10⁵ rays/s for thousands of surfaces).
- illum_design: kind:"lens", material, max_angle_deg, target{distance_mm,radius_mm,profile} → prescription, verify. parse_ies/parse_ldt/parse_rays: text.
- gaussian_beam: beam{waist,waist_z,m2}. pop: beam, n. fiber_coupling: beam, fiber{mfd_um} → efficiency. pulse: pulse{fwhm_fs}. eyebox/eye_rows.
Coatings / gratings / materials
- coating_scan: coating, n_in, n_out, scan:"wavelength"|"angle", from, to, steps, aoi_deg → x, rs, rp, ts, tp, phase_rs/rp. coating_field, coating_colour, colour.
- grating_efficiency: grating, incident, substrate, theta_deg → orders. material: material, from,to,steps|wavelengths → n, k.
- catalog → built-in names. rii_catalog: query, shelf("specs"|"main"), limit → pages[{page,name,has_n}]. rii_page. parse_agf/parse_rii: text|yaml.
Design aids / IO
- design_start: kind, efl, fno, field_deg, crown, flint → prescription, source, wl, wavelengths. design_review → findings[{severity,title}].
- import_zmx: text, glasses?, coatings?[{name, coating}], coating_file? (COATING.DAT text: MATE λ n k tables, COAT layers MAT thickness abs; relative thickness = waves at the primary λ; IDEAL/TABLE/ENCO blocks skipped with a warning) → prescription, source, wavelengths, warnings (COAT matched by name against coatings, then coating_file, else "AR" = λ/4 MgF₂; MNUM > 1 → base configuration + warning; V_d 0 → constant index; BINARY_2 → ideal grating with a radial phase, DGRATING → ideal grating, SQAP/ELAP → apertures, MIRROR + `[TIR]` → air-backed fold, object GLAS → ambient). export_zmx: prescription, wl, wavelengths, source, material_names → text (.zmx: STANDARD, EVENASPH, FZERNSAG/SZERNSAG, XPOLYNOM, BINARY_2 for radial phases, DGRATING, COORDBRK for tilts, folds and global placements, GLAS name n_d V_d or ___BLANK (object-surface GLAS = ambient medium), MIRROR (a total-internal-reflection fold: MIRROR with COMM `[TIR]`), COAT by name, DIAM, SQAP/ELAP for rectangular/elliptical apertures, STOP, GCAT with the glasses' catalogues, COFN naming the coating file; Q-con and higher-order aspheres are fitted to EVENASPH r⁴…r¹⁶, cylinders, biconics and freeforms to XPOLYNOM up to degree 14, each with its largest deviation in the warnings), file_name, surfaces, coating_file + coating_file_name (`<file>_coatings.dat`: every coating used, as MATE n,k tables over 0.35–1.8 µm and COAT layers in µm; load as Zemax's coating file or append to COATING.DAT), warnings (what was not written). report: title, sections, requirements → html.
- drawing: element, edge_margin, tolerances → elements[{diameter,center_thickness,edge_thickness,volume_mm3}], svg. cad_export: format "step"|"stl"|"stl_binary"|"obj"|"3mf", edge_margin, mirror_thickness, elements?[i], rows?[front row] (keep only these), skip_rows, quality "draft"|"normal"|"fine" or segments/rings/chord_tolerance, units "mm"|"in", frame "global"|"local", parts "bodies"|"separate" (zip of one file per body), stop_plate (+stop_outer), detector (+detector_thickness), bodies[{name, profile [[r,z]…], origin, axis_z, axis_x}] (revolved extras, e.g. housing), rays [[[x,y,z]…]] (+ray_diameter 0.2) → text or data (base64, encoding), file_name, mime, elements, bodies[{name,kind,triangles,volume_mm3}], units, warnings; STEP adds spline_fit[{row, max_error_nm, grid}] (each element with B-spline faces: their largest height departure from the true surface, the grid refined 32→128 / 24→96 rings until within 10 nm, a warning past that). chamfers[{row (element's front row), size mm}]: a bevel on every edge of a flat-faced prism (warning for other parts). elements[].volume_mm3 is integrated from the profile for coaxial round elements, else from a fine mesh; a flat-faced prism has kind "prism" and rows. Every element is its own closed body (one `solid` per body in STL, an object in 3MF/OBJ); prisms and cubes are built from their surfaces, square where the aperture is rectangular; non-sequential rows are not exported. Elements need `semi_diameter`/aperture on their surfaces, except a medium running up to the image row (it takes the front aperture). STEP writes every element as a valid solid: coaxial round lenses as revolved faces (spheres/planes exact, conics, aspheres, Q-con as B-spline profiles, < 0.1 nm); flat-faced prisms (faces joined by total internal reflection, a pair of flat faces meeting inside the outline, or a rectangular plate or wedge) as convex polyhedra of exact planes (sides from the hull of the end faces, or the axis face's outline); tilted, decentred, cylindrical and freeform elements as exact planes or bicubic B-spline faces interpolated through a rectangular or polar net, with planar or cylindrical walls; error when the two faces cross inside the outline or meet before the edge (meshes: a warning). The file is an assembly: one named part per element, with its glass as MATERIAL_DESIGNATION. step_fragment: true → entities [STEP DATA lines], solids [entity ids], elements, for merging into another file.
- stop_analysis, fit_deformation(nodes,norm_radius,terms), stock_catalog, version, validate.

## Gotchas
- Every material field is an M object, never a bare number: `n_in`, `n_out`, `ambient`, layer media, `ridge`/`groove`, crystal `indices`. Index 1.4941 → `{"Constant":{"n":1.4941}}`. Bare numbers → `{"error":"…invalid type: floating point…"}`.
- Check every response for `error` before using it; one bad line in a JSONL batch doesn't stop the others.
- Optimizer/global outputs never modify P; copy `variables` back (curvature c → radius 1/c).
- Image in a medium (n′ ≠ 1): `efl` is n′/Φ; use `efl_air_mm` for the usual focal length (see Metrics).
- Image row: keep last; its thickness 0. Image distance = thickness of the row before it (a common variable).
- Fold mirror: `{radius:null, thickness:-d, material:<metal>, mirror:true, tilt:[45,0,0], follow:"Fold"}`; a mirror whose material is AIR reflects nothing (transmission 0).
- `source.radius` is the beam radius on z=0; set it ≤ first `semi_diameter`. `aim:"stop"` requires `stop`.
- Malformed P → error naming the field. Numeric options given null fall back to defaults.
- Same request gives identical results in Rust and JS (conformance-tested); Monte Carlo seeds are reproducible across thread counts.
