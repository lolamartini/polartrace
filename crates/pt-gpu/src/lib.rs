//! GPU backend for the batch tracer ([`pt_core::batch`]), on wgpu: Vulkan,
//! Metal or Direct3D 12, whichever the machine has.
//!
//! GPUs that are fast at `f32` are slow at `f64` (or lack it, like WebGPU), so
//! the kernels do their arithmetic in `f32` words: `f32` (24 bits), `df64` (two
//! words, ~48 bits) or `qf128` (four words, ~96 bits). The same arithmetic runs
//! on the CPU in [`pt_core::hprec`], which is what these results are checked
//! against.
//!
//! The multi-word algorithms need every operation rounded as written. On
//! Vulkan the kernels are compiled here to SPIR-V with every float operation
//! marked `NoContraction`, which forbids the driver from reassociating or
//! fusing them ([`Info::exact`]). Other backends get the WGSL as is, with weaker
//! guards in the source; check `qf128` there against the CPU before relying on
//! its last digits.
//!
//! Environment: `WGPU_BACKEND` (e.g. `vulkan`, `dx12`, `metal`) limits the
//! backends tried and `WGPU_ADAPTER_NAME` (part of a name) picks an adapter.
//! The default is a discrete GPU over an integrated one over a software one,
//! and Vulkan over the other backends.
use pt_core::batch::{edge_tolerance, BatchPol, BatchRay, BatchSystem, Kind, Stop, MAX_COEFFS};
use pt_core::hprec::{Df, Precision, Qf, Real};
use pt_core::ray::Ray;
use pt_core::surface::Aperture;
use rayon::prelude::*;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use wgpu::util::DeviceExt;

/// Scalars per surface in the kernel's table (see `trace.wgsl`).
const SS: usize = 48;
/// Values per ray of the polarization output.
const PW: usize = 41;
/// Words of surface metadata.
const MS: usize = 11;
const WORKGROUP: u32 = 64;

/// The adapter in use.
#[derive(Clone, Debug)]
pub struct Info {
    pub name: String,
    pub backend: String,
    pub device_type: String,
    pub driver: String,
    /// Largest storage buffer the device allows (bytes).
    pub max_buffer: u64,
    /// Kernels run as SPIR-V with every float operation `NoContraction`, so the
    /// multi-word arithmetic is rounded exactly as written (Vulkan).
    pub exact: bool,
}

struct Gpu {
    device: wgpu::Device,
    queue: wgpu::Queue,
    info: Info,
    max_wg: u32,
    pipelines: Mutex<HashMap<(&'static str, bool), wgpu::ComputePipeline>>,
}

/// Milliseconds spent in each phase of the GPU path, summed since [`reset_timing`].
#[derive(Clone, Copy, Debug, Default)]
pub struct Timing {
    /// Systems and rays to the kernel's words (CPU).
    pub pack: f64,
    /// Buffers created and filled.
    pub upload: f64,
    /// The kernel, from submit to done.
    pub kernel: f64,
    /// Results copied to mappable memory and mapped.
    pub download: f64,
    /// Words back to ray records (CPU).
    pub unpack: f64,
    /// The caller's work on each record as it is read back ([`trace_many_map`]'s `f`: what it
    /// keeps of each ray), the read-back loop's time shared with `unpack` by the work each did.
    pub visit: f64,
    /// Kernel launches.
    pub launches: u32,
}

static TIMING: Mutex<Timing> = Mutex::new(Timing { pack: 0.0, upload: 0.0, kernel: 0.0, download: 0.0, unpack: 0.0, visit: 0.0, launches: 0 });

/// Zero the phase timings.
pub fn reset_timing() {
    *TIMING.lock().unwrap() = Timing::default();
}

/// The phase timings summed since [`reset_timing`].
pub fn timing() -> Timing {
    *TIMING.lock().unwrap()
}

fn add_time(f: impl FnOnce(&mut Timing)) {
    f(&mut TIMING.lock().unwrap())
}

fn ms_since(t: std::time::Instant) -> f64 {
    t.elapsed().as_secs_f64() * 1e3
}

static GPU: OnceLock<Result<Gpu, String>> = OnceLock::new();

fn gpu() -> Result<&'static Gpu, String> {
    GPU.get_or_init(|| pollster::block_on(open())).as_ref().map_err(|e| e.clone())
}

/// Lower is preferred: device kind first, then Vulkan before the rest.
fn rank(a: &wgpu::AdapterInfo) -> (u8, u8) {
    let kind = match a.device_type {
        wgpu::DeviceType::DiscreteGpu => 0,
        wgpu::DeviceType::IntegratedGpu => 1,
        wgpu::DeviceType::VirtualGpu => 2,
        wgpu::DeviceType::Other => 3,
        wgpu::DeviceType::Cpu => 4,
    };
    (kind, (a.backend != wgpu::Backend::Vulkan) as u8)
}

async fn open() -> Result<Gpu, String> {
    let mut desc = wgpu::InstanceDescriptor::new_without_display_handle_from_env();
    // no OpenGL: not every GL has compute shaders
    desc.backends &= !wgpu::Backends::GL;
    let backends = desc.backends;
    let instance = wgpu::Instance::new(desc);
    let want = std::env::var("WGPU_ADAPTER_NAME").ok().map(|s| s.to_lowercase());
    let adapter = instance
        .enumerate_adapters(backends)
        .await
        .into_iter()
        .filter(|a| want.as_ref().is_none_or(|w| a.get_info().name.to_lowercase().contains(w.as_str())))
        .min_by_key(|a| rank(&a.get_info()))
        .ok_or_else(|| match &want {
            Some(w) => format!("no GPU adapter named like '{w}' (WGPU_ADAPTER_NAME)"),
            None => "no GPU adapter found; a Vulkan, Metal or Direct3D 12 driver is needed".to_string(),
        })?;
    let ai = adapter.get_info();
    let limits = adapter.limits();
    let exact = ai.backend == wgpu::Backend::Vulkan && adapter.features().contains(wgpu::Features::PASSTHROUGH_SHADERS);
    let (device, queue) = adapter
        .request_device(&wgpu::DeviceDescriptor {
            label: Some("polartrace"),
            required_features: if exact { wgpu::Features::PASSTHROUGH_SHADERS } else { wgpu::Features::empty() },
            required_limits: limits.clone(),
            ..Default::default()
        })
        .await
        .map_err(|e| format!("could not open the GPU '{}': {e}", ai.name))?;
    let max_buffer = (limits.max_storage_buffer_binding_size as u64).min(limits.max_buffer_size);
    Ok(Gpu {
        device,
        queue,
        info: Info {
            name: ai.name.clone(),
            backend: format!("{:?}", ai.backend),
            device_type: format!("{:?}", ai.device_type),
            driver: format!("{} {}", ai.driver, ai.driver_info).trim().to_string(),
            max_buffer,
            exact,
        },
        max_wg: limits.max_compute_workgroups_per_dimension,
        pipelines: Mutex::new(HashMap::new()),
    })
}

/// The GPU this process uses, opening it on first call.
pub fn info() -> Result<Info, String> {
    gpu().map(|g| g.info.clone())
}

/// Precisions the GPU kernels offer.
pub const PRECISIONS: [Precision; 3] = [Precision::F32, Precision::Df64, Precision::Qf128];

fn prelude(p: Precision) -> Result<&'static str, String> {
    Ok(match p {
        Precision::F32 => include_str!("wgsl/f32.wgsl"),
        Precision::Df64 => include_str!("wgsl/df64.wgsl"),
        Precision::Qf128 => include_str!("wgsl/qf128.wgsl"),
        other => return Err(format!("the GPU backend has no '{}' (it computes in f32 words: f32, df64, qf128); use backend \"cpu\"", other.name())),
    })
}

/// `src` without the lines between `// TAG{` and `// }TAG` for each tag in `drop`.
fn cut(src: &str, drop: &[&str]) -> String {
    let mut out = String::with_capacity(src.len());
    let mut end: Option<String> = None;
    for line in src.lines() {
        let t = line.trim();
        if let Some(e) = &end {
            if t == e {
                end = None;
            }
            continue;
        }
        if let Some(tag) = drop.iter().find(|d| t.strip_prefix("// ").and_then(|x| x.strip_suffix('{')) == Some(**d)) {
            end = Some(format!("// }}{tag}"));
            continue;
        }
        out.push_str(line);
        out.push('\n');
    }
    out
}

/// The kernel source for a precision (prelude + shared code), tracing the polarization with `pol`.
pub fn shader_source(p: Precision, pol: bool) -> Result<String, String> {
    let trace = include_str!("wgsl/trace.wgsl");
    if pol {
        return Ok(format!("{}\n{}\n{}\n{}", prelude(p)?, include_str!("wgsl/eft.wgsl"), include_str!("wgsl/pol.wgsl"), cut(trace, &["FIG"])));
    }
    Ok(format!("{}\n{}\n{}", prelude(p)?, include_str!("wgsl/eft.wgsl"), cut(trace, &["POL"])))
}

/// The kernel of a polarized plaid trace: as [`shader_source`] with `pol`, but each ray leaves
/// its polarization figures (FW values) instead of its matrices (PW values).
pub fn figure_source(p: Precision) -> Result<String, String> {
    Ok(format!("{}\n{}\n{}\n{}\n{}", prelude(p)?, include_str!("wgsl/eft.wgsl"), include_str!("wgsl/pol.wgsl"), include_str!("wgsl/fig.wgsl"), cut(include_str!("wgsl/trace.wgsl"), &["FULL"])))
}

/// WGSL → SPIR-V (naga, as wgpu itself would), then every float operation
/// marked `NoContraction`.
pub fn spirv_exact(src: &str) -> Result<Vec<u32>, String> {
    let module = naga::front::wgsl::parse_str(src).map_err(|e| e.emit_to_string(src))?;
    let info = naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
        .validate(&module)
        .map_err(|e| format!("{e:?}"))?;
    let mut opts = naga::back::spv::Options::default();
    opts.flags.remove(naga::back::spv::WriterFlags::DEBUG);
    let po = naga::back::spv::PipelineOptions { shader_stage: naga::ShaderStage::Compute, entry_point: "main".into() };
    let words = naga::back::spv::write_vec(&module, &info, &opts, Some(&po)).map_err(|e| e.to_string())?;
    Ok(no_contraction(&words))
}

/// Add `OpDecorate %id NoContraction` for the result of every float negate,
/// add, subtract, multiply, divide, remainder, vector×scalar and dot product.
fn no_contraction(w: &[u32]) -> Vec<u32> {
    // OpFNegate, OpFAdd, OpFSub, OpFMul, OpFDiv, OpFRem, OpFMod, OpVectorTimesScalar, OpDot
    const FLOAT_OPS: [u32; 9] = [127, 129, 131, 133, 136, 140, 141, 142, 148];
    // instructions that may precede the first type declaration: capabilities,
    // extensions, imports, memory model, entry points, execution modes, debug, annotations
    const PREAMBLE: [u32; 24] = [2, 3, 4, 5, 6, 7, 8, 10, 11, 14, 15, 16, 17, 71, 72, 73, 74, 75, 317, 330, 331, 332, 5632, 5633];
    let mut ids = vec![];
    let mut insert_at = None;
    let mut i = 5;
    while i < w.len() {
        let (op, wc) = (w[i] & 0xffff, (w[i] >> 16) as usize);
        if insert_at.is_none() && !PREAMBLE.contains(&op) {
            insert_at = Some(i);
        }
        if FLOAT_OPS.contains(&op) {
            ids.push(w[i + 2]);
        }
        i += wc.max(1);
    }
    let at = insert_at.unwrap_or(w.len());
    let mut out = Vec::with_capacity(w.len() + 3 * ids.len());
    out.extend_from_slice(&w[..at]);
    for id in ids {
        out.extend([(3 << 16) | 71, id, 42]); // OpDecorate %id NoContraction
    }
    out.extend_from_slice(&w[at..]);
    out
}

/// Binding kinds of a kernel's bind group 0, in binding order.
#[derive(Clone, Copy)]
enum Bind {
    Uniform,
    Read,
    Write,
}

/// A compute pipeline for `src` with entry `main` and the given bindings.
fn make_pipeline(g: &Gpu, label: &str, src: &str, binds: &[Bind]) -> Result<wgpu::ComputePipeline, String> {
    let dev = &g.device;
    let entries: Vec<wgpu::BindGroupLayoutEntry> = binds
        .iter()
        .enumerate()
        .map(|(i, b)| wgpu::BindGroupLayoutEntry {
            binding: i as u32,
            visibility: wgpu::ShaderStages::COMPUTE,
            ty: wgpu::BindingType::Buffer {
                ty: match b {
                    Bind::Uniform => wgpu::BufferBindingType::Uniform,
                    Bind::Read => wgpu::BufferBindingType::Storage { read_only: true },
                    Bind::Write => wgpu::BufferBindingType::Storage { read_only: false },
                },
                has_dynamic_offset: false,
                min_binding_size: None,
            },
            count: None,
        })
        .collect();
    let scope = dev.push_error_scope(wgpu::ErrorFilter::Validation);
    let bgl = dev.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: Some(label), entries: &entries });
    let layout = dev.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: Some(label), bind_group_layouts: &[Some(&bgl)], immediate_size: 0 });
    let module = if g.info.exact {
        let spv = spirv_exact(src).map_err(|e| format!("the {label} kernel did not compile: {e}"))?;
        // SAFETY: the SPIR-V comes from naga's own validated translation of our
        // WGSL; the only change is decorations, which do not alter the interface.
        unsafe {
            dev.create_shader_module_passthrough(wgpu::ShaderModuleDescriptorPassthrough {
                label: Some(label),
                entry_points: std::borrow::Cow::Owned(vec![wgpu::PassthroughShaderEntryPoint { name: "main".into(), workgroup_size: (WORKGROUP, 1, 1) }]),
                spirv: Some(spv.into()),
                ..Default::default()
            })
        }
    } else {
        dev.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some(label), source: wgpu::ShaderSource::Wgsl(src.into()) })
    };
    let pl = dev.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some(label),
        layout: Some(&layout),
        module: &module,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    });
    if let Some(e) = pollster::block_on(scope.pop()) {
        return Err(format!("the {label} kernel did not compile: {e}"));
    }
    Ok(pl)
}

fn pipeline(g: &Gpu, p: Precision, pol: bool) -> Result<wgpu::ComputePipeline, String> {
    if let Some(pl) = g.pipelines.lock().unwrap().get(&(p.name(), pol)) {
        return Ok(pl.clone());
    }
    use Bind::*;
    let label = if pol { format!("{} polarization", p.name()) } else { p.name().to_string() };
    let pl = make_pipeline(g, &label, &shader_source(p, pol)?, &[Uniform, Read, Read, Read, Write, Write, Write])?;
    g.pipelines.lock().unwrap().insert((p.name(), pol), pl.clone());
    Ok(pl)
}

/// The kernel of a polarized plaid trace.
fn figure_pipeline(g: &Gpu, p: Precision) -> Result<wgpu::ComputePipeline, String> {
    let key = (match width(p) { 1 => "figures 1", 2 => "figures 2", _ => "figures 4" }, true);
    if let Some(pl) = g.pipelines.lock().unwrap().get(&key) {
        return Ok(pl.clone());
    }
    use Bind::*;
    let pl = make_pipeline(g, key.0, &figure_source(p)?, &[Uniform, Read, Read, Read, Write, Write, Write])?;
    g.pipelines.lock().unwrap().insert(key, pl.clone());
    Ok(pl)
}

/// Open the device and compile the kernel for `precision` (done by the first
/// [`trace`] otherwise), so that a timed trace measures only the tracing.
pub fn prepare(precision: Precision) -> Result<(), String> {
    pipeline(gpu()?, precision, false).map(|_| ())
}

/// As [`prepare`], for a polarized plaid trace.
pub fn prepare_figures(precision: Precision) -> Result<(), String> {
    figure_pipeline(gpu()?, precision).map(|_| ())
}

/// As [`prepare`], for the polarization kernel.
pub fn prepare_pol(precision: Precision) -> Result<(), String> {
    pipeline(gpu()?, precision, true).map(|_| ())
}

/// An f64 as the kernel's words: `f32` one word, `df64` two, `qf128` up to three (exact).
fn words(p: Precision, x: f64) -> [f32; 4] {
    match p {
        Precision::Df64 => {
            let d = Df::from_f64(x);
            [d.hi, d.lo, 0.0, 0.0]
        }
        Precision::Qf128 => Qf::from_f64(x).0,
        _ => [x as f32, 0.0, 0.0, 0.0],
    }
}

/// A double-double as the kernel's words (as `R::from_dd` on the CPU).
fn words_dd(p: Precision, (hi, lo): (f64, f64)) -> [f32; 4] {
    match p {
        Precision::Df64 => {
            let d = Df::from_dd(hi, lo);
            [d.hi, d.lo, 0.0, 0.0]
        }
        Precision::Qf128 => Qf::from_dd(hi, lo).0,
        _ => [f32::from_dd(hi, lo), 0.0, 0.0, 0.0],
    }
}

/// Words back to a double-double (exact).
#[cfg(test)]
fn unwords(w: &[f32]) -> (f64, f64) {
    Qf([w[0], w[1], w[2], w[3]]).to_dd()
}

/// The systems as the kernel's two tables: a 4-word entry per system at the head of `meta`
/// (first scalar, first meta word, number of surfaces), then each system's scalars and meta words.
fn pack(systems: &[&BatchSystem], p: Precision) -> (Vec<[f32; 4]>, Vec<u32>) {
    use pt_core::hprec::{LN2, PIO2, TWO_PI};
    let mut sc = vec![words_dd(p, PIO2), words_dd(p, LN2), words_dd(p, TWO_PI)];
    let mut meta = vec![0u32; 4 * systems.len()];
    let mut mesh_at: Vec<(usize, std::sync::Arc<pt_core::batch::BatchMesh>)> = vec![];
    for (j, sys) in systems.iter().enumerate() {
        meta[4 * j] = sc.len() as u32;
        meta[4 * j + 1] = meta.len() as u32;
        meta[4 * j + 2] = sys.surfaces.len() as u32;
        sc.extend([sys.n_ambient, sys.n_ambient_im, sys.wavelength_um].map(|x| words(p, x)));
        // the coating layers go after the surfaces, the polynomial terms and Q-con coefficients after them
        let mut layer_at = sc.len() + SS * sys.surfaces.len();
        let mut term_at = layer_at + sys.surfaces.iter().map(|s| 3 * s.layers.len()).sum::<usize>();
        for s in &sys.surfaces {
            let mut v = vec![0.0f64; SS];
            v[..3].copy_from_slice(&s.origin);
            v[3..12].copy_from_slice(&s.rot);
            v[12] = s.c;
            v[13] = s.k;
            v[14] = s.n_out;
            let t = edge_tolerance(p.eps());
            let (ak, a0, a1) = match s.aperture {
                Aperture::None => (0, 0.0, 0.0),
                Aperture::Circular { radius } => (1, radius * radius * (1.0 + t), 0.0),
                Aperture::Annular { inner, outer } => (2, outer * outer * (1.0 + t), inner * inner * (1.0 - t)),
                Aperture::Rectangular { half_x, half_y } => (3, half_x * (1.0 + t), half_y * (1.0 + t)),
                // (x/hx)² + (y/hy)² ≤ 1 + t, as (x/hx′)² + (y/hy′)² ≤ 1 with h′ = h√(1 + t)
                Aperture::Elliptical { half_x, half_y } => (4, half_x * (1.0 + t).sqrt(), half_y * (1.0 + t).sqrt()),
            };
            v[15] = a0;
            v[16] = a1;
            match s.kind {
                Kind::EvenAsphere => {
                    for (i, a) in s.coeffs.iter().take(MAX_COEFFS).enumerate() {
                        v[17 + i] = *a;
                    }
                }
                Kind::Biconic => {
                    v[17] = s.c2;
                    v[18] = s.k2;
                }
                Kind::Qcon => v[17] = s.norm,
                _ => {}
            }
            v[29] = s.n_out_im;
            if let Some(g) = &s.grating {
                v[30] = g.ratio;
                v[31..34].copy_from_slice(&g.tv);
                v[34] = g.cos_a;
                v[35] = g.sin_a;
                v[36] = g.t_pass;
                v[37] = g.t_block;
            }
            if let Some((c, dt)) = &s.grin {
                v[38..44].copy_from_slice(c);
                v[44] = *dt;
            }
            if let Some(tp) = &s.taper {
                v[45..48].copy_from_slice(tp);
            }
            sc.extend(v.iter().map(|x| words(p, *x)));
            let kind = s.kind as u32;
            let (n_terms, term_words) = match s.kind {
                Kind::Poly => (s.terms.len(), 3 * s.terms.len()),
                Kind::Mesh => s.mesh.as_ref().map_or((0, 0), |mm| (mm.tris.len(), 9 * mm.tris.len())),
                _ => (s.coeffs.len(), if s.kind == Kind::Qcon { s.coeffs.len() } else { 0 }),
            };
            let flags = s.reflect as u32 | (s.absorb as u32) << 1 | (s.grating.is_some() as u32) << 2 | (s.grin.is_some() as u32) << 3 | (s.taper.is_some() as u32) << 4;
            let mut m = [0u32; MS];
            m[..9].copy_from_slice(&[kind, n_terms as u32, ak, flags, s.index as u32, layer_at as u32, s.layers.len() as u32, term_at as u32, s.max_deg]);
            m[9] = s.grating.as_ref().map_or(0, |g| g.order as u32);
            if let Some(mm) = &s.mesh {
                // the BVH after the system's surfaces (m[10] is set there)
                m[8] = mm.nodes.len() as u32;
                mesh_at.push((meta.len(), mm.clone()));
            }
            meta.extend(m);
            layer_at += 3 * s.layers.len();
            term_at += term_words;
        }
        for (at, mm) in mesh_at.drain(..) {
            meta[at + 10] = meta.len() as u32;
            for nd in &mm.nodes {
                meta.extend(nd.lo.iter().chain(&nd.hi).map(|x| (*x as f32).to_bits()));
                meta.extend([nd.start, nd.len, nd.left, nd.right]);
            }
            meta.extend(&mm.ids);
        }
        for s in &sys.surfaces {
            for (n, kappa, d) in &s.layers {
                sc.extend([*n, *kappa, *d].map(|x| words(p, x)));
            }
        }
        for s in &sys.surfaces {
            match s.kind {
                Kind::Poly => {
                    for &(i, j, a) in &s.terms {
                        sc.extend([words(p, i as f64), words(p, j as f64), words_dd(p, a)]);
                    }
                }
                Kind::Qcon => sc.extend(s.coeffs.iter().map(|a| words(p, *a))),
                Kind::Mesh => {
                    if let Some(mm) = &s.mesh {
                        for t in &mm.tris {
                            sc.extend(t.iter().map(|x| words(p, *x)));
                        }
                    }
                }
                _ => {}
            }
        }
    }
    if meta.is_empty() {
        meta.push(0); // a binding cannot be empty
    }
    (sc, meta)
}

/// The kernel's inputs for several systems, each with its rays, as one launch gets them: the scalar
/// table (one 4-word entry a value), the meta words, the rays (`W` words a value: position, direction)
/// and each ray's system. For checking another driver's packing (the browser's WebGPU path, `web/gpu.js`).
pub fn packed(jobs: &[(&BatchSystem, &[Ray])], p: Precision) -> (Vec<[f32; 4]>, Vec<u32>, Vec<f32>, Vec<u32>) {
    let systems: Vec<&BatchSystem> = jobs.iter().map(|j| j.0).collect();
    let (sc, meta) = pack(&systems, p);
    let w = width(p);
    let mut rays = vec![];
    let mut ids = vec![];
    for (j, (_, rs)) in jobs.iter().enumerate() {
        for r in rs.iter() {
            for x in [r.r.x, r.r.y, r.r.z, r.k.x, r.k.y, r.k.z] {
                rays.extend_from_slice(&words(p, x)[..w]);
            }
            ids.push(j as u32);
        }
    }
    (sc, meta, rays, ids)
}

fn f32s(v: &[[f32; 4]]) -> Vec<u8> {
    v.iter().flatten().flat_map(|x| x.to_le_bytes()).collect()
}

fn u32s(v: &[u32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

/// Words per value in the ray buffers (`W` in the kernel).
fn width(p: Precision) -> usize {
    match p {
        Precision::Df64 => 2,
        Precision::Qf128 => 4,
        _ => 1,
    }
}

/// Bytes per ray of the outputs: rays, stop codes, polarization.
fn out_bytes(w: usize, pol: bool) -> [usize; 3] {
    [4 * 7 * w, 8, if pol { 4 * PW * w } else { 0 }]
}

/// Rays per block of the parallel packing and unpacking.
const BLOCK: usize = 2048;

/// Trace `rays` on the GPU at `precision` (`f32`, `df64` or `qf128`).
pub fn trace(sys: &BatchSystem, rays: &[Ray], precision: Precision) -> Result<Vec<BatchRay>, String> {
    Ok(trace_many(&[(sys, rays)], precision)?.pop().unwrap_or_default())
}

/// Trace several systems, each with its own rays, in as few launches as the
/// buffers allow (one for an optimizer's Jacobian: every perturbed system at once).
pub fn trace_many(jobs: &[(&BatchSystem, &[Ray])], precision: Precision) -> Result<Vec<Vec<BatchRay>>, String> {
    trace_many_map(jobs, precision, false, |_, _, r, _| *r)
}

/// As [`trace_many`], with each ray's polarization. Fails if a system's
/// polarization needs the full tracer ([`BatchSystem::pol_unsupported`]).
pub fn trace_many_pol(jobs: &[(&BatchSystem, &[Ray])], precision: Precision) -> Result<Vec<Vec<(BatchRay, BatchPol)>>, String> {
    trace_many_map(jobs, precision, true, |_, _, r, p| (*r, *p.expect("traced with polarization")))
}

/// As [`trace_many_pol`], with the rays and their polarization as two lists per system.
pub fn trace_many_pol_split(jobs: &[(&BatchSystem, &[Ray])], precision: Precision) -> Result<Vec<Traced>, String> {
    Ok(trace_many_pol(jobs, precision)?.into_iter().map(|v| v.into_iter().unzip()).collect())
}

/// Rays, and their polarization (empty without it).
pub type Traced = (Vec<BatchRay>, Vec<BatchPol>);

/// Trace several systems, each with its own rays (with their polarization if `pol`), and hand
/// each traced ray to `f` as it is read back: `f(system, ray index, ray, polarization)`. The
/// records are built on the stack, so a caller that keeps only what it needs (where a ray
/// landed, a few figures) never stores the full double-double records. Per system, the results in ray order.
pub fn trace_many_map<T: Send>(jobs: &[(&BatchSystem, &[Ray])], precision: Precision, pol: bool, f: impl Fn(usize, usize, &BatchRay, Option<&BatchPol>) -> T + Sync) -> Result<Vec<Vec<T>>, String> {
    if pol {
        if let Some(why) = jobs.iter().find_map(|j| j.0.pol_unsupported.clone()) {
            return Err(why);
        }
    }
    launch(jobs, precision, pol, &f)
}

/// The ray buffers, kept between launches and grown as needed (a fresh
/// buffer is cleared by the driver and freed again, both costly at this size).
struct Bufs {
    params: wgpu::Buffer,
    rin: wgpu::Buffer,
    rout: wgpu::Buffer,
    sout: wgpu::Buffer,
    pout: wgpu::Buffer,
    /// rout, sout and pout land here, one after the other, for one mapping.
    stage: wgpu::Buffer,
}

fn bufs() -> &'static Mutex<Option<Bufs>> {
    static B: OnceLock<Mutex<Option<Bufs>>> = OnceLock::new();
    B.get_or_init(|| Mutex::new(None))
}

/// `b` if it holds `need` bytes, else a new buffer with a quarter to spare (up to `max`).
fn grown(dev: &wgpu::Device, b: Option<wgpu::Buffer>, need: u64, max: u64, usage: wgpu::BufferUsages, label: &str) -> wgpu::Buffer {
    let need = need.max(16).next_multiple_of(16);
    match b {
        Some(b) if b.size() >= need => b,
        _ => {
            let size = (need + need / 4).next_multiple_of(256).min(max.max(need));
            dev.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size, usage, mapped_at_creation: false })
        }
    }
}

type Visit<'f, T> = dyn Fn(usize, usize, &BatchRay, Option<&BatchPol>) -> T + Sync + 'f;

fn launch<T: Send>(jobs: &[(&BatchSystem, &[Ray])], precision: Precision, pol: bool, f: &Visit<T>) -> Result<Vec<Vec<T>>, String> {
    let g = gpu()?;
    let pl = pipeline(g, precision, pol)?;
    let systems: Vec<&BatchSystem> = jobs.iter().map(|j| j.0).collect();
    let t = std::time::Instant::now();
    let (sc, meta) = pack(&systems, precision);
    add_time(|m| m.pack += ms_since(t));
    let t = std::time::Instant::now();
    let dev = &g.device;
    let sc_buf = dev.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("scalars"), contents: &f32s(&sc), usage: wgpu::BufferUsages::STORAGE });
    let meta_buf = dev.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("meta"), contents: &u32s(&meta), usage: wgpu::BufferUsages::STORAGE });
    add_time(|m| m.upload += ms_since(t));
    // each ray with its system and its index there
    let flat: Vec<(u32, u32, &Ray)> = jobs.iter().enumerate().flat_map(|(j, (_, rays))| rays.iter().enumerate().map(move |(i, r)| (j as u32, i as u32, r))).collect();
    // rays per launch: what the largest buffer holds (the staging buffer holds all the outputs)
    let w = width(precision);
    let per_ray = out_bytes(w, pol).iter().sum::<usize>() as u64;
    let chunk = ((g.info.max_buffer / per_ray) as usize).clamp(1, 1 << 22);
    let mut cache = bufs().lock().unwrap_or_else(|e| e.into_inner());
    let mut parts = vec![];
    for part in flat.chunks(chunk) {
        parts.push(run(g, &mut cache, &pl, &sc_buf, &meta_buf, systems.len(), part, precision, pol, f)?);
    }
    drop(cache);
    let mut all = if parts.len() == 1 { parts.pop().unwrap_or_default() } else { parts.into_iter().flatten().collect() };
    if jobs.len() == 1 {
        return Ok(vec![all]);
    }
    // per system, in order (moving each result once)
    let mut it = all.drain(..);
    Ok(jobs.iter().map(|(_, rs)| it.by_ref().take(rs.len()).collect()).collect())
}

#[allow(clippy::too_many_arguments)]
fn run<T: Send>(g: &Gpu, cache: &mut Option<Bufs>, pl: &wgpu::ComputePipeline, sc: &wgpu::Buffer, meta: &wgpu::Buffer, n_sys: usize, rays: &[(u32, u32, &Ray)], p: Precision, pol: bool, f: &Visit<T>) -> Result<Vec<T>, String> {
    let dev = &g.device;
    let n = rays.len();
    if n == 0 {
        return Ok(vec![]);
    }
    let w = width(p);
    let t = std::time::Instant::now();
    // the rays as words, W per value, in blocks across the CPU's threads
    let blocks = n.div_ceil(BLOCK);
    let rin: Vec<u8> = pt_core::par::map_range(blocks, |b| {
        let mut v = Vec::with_capacity(BLOCK * 6 * w * 4);
        for (_, _, r) in &rays[b * BLOCK..((b + 1) * BLOCK).min(n)] {
            for x in [r.r.x, r.r.y, r.r.z, r.k.x, r.k.y, r.k.z] {
                for word in &words(p, x)[..w] {
                    v.extend(word.to_le_bytes());
                }
            }
        }
        v
    })
    .concat();
    let ids: Vec<u8> = rays.iter().flat_map(|(j, _, _)| [j.to_le_bytes(), [0; 4]]).flatten().collect();
    add_time(|m| m.pack += ms_since(t));

    let t = std::time::Instant::now();
    let groups = (n as u32).div_ceil(WORKGROUP);
    let gx = groups.min(g.max_wg.max(1));
    let gy = groups.div_ceil(gx);
    let mut params = vec![];
    for word in [n as u32, n_sys as u32, 1.0f32.to_bits(), gx * WORKGROUP] {
        params.extend(word.to_le_bytes());
    }
    let [ob, sb, pb] = out_bytes(w, pol).map(|b| (b * n) as u64);
    let max = g.info.max_buffer;
    let storage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::COPY_SRC;
    let old = cache.take();
    let (o_params, o_rin, o_rout, o_sout, o_pout, o_stage) = match old {
        Some(b) => (Some(b.params), Some(b.rin), Some(b.rout), Some(b.sout), Some(b.pout), Some(b.stage)),
        None => (None, None, None, None, None, None),
    };
    let bf = Bufs {
        params: grown(dev, o_params, 16, max, wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, "params"),
        rin: grown(dev, o_rin, rin.len() as u64, max, storage, "rays"),
        rout: grown(dev, o_rout, ob, max, storage, "out"),
        sout: grown(dev, o_sout, sb, max, storage, "stops"),
        pout: grown(dev, o_pout, pb, max, storage, "polarization"),
        stage: grown(dev, o_stage, ob + sb + pb, max, wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, "read back"),
    };
    g.queue.write_buffer(&bf.params, 0, &params);
    g.queue.write_buffer(&bf.rin, 0, &rin);
    // in: each ray's system; out: its stop code and surface
    g.queue.write_buffer(&bf.sout, 0, &ids);
    let bg = dev.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pl.get_bind_group_layout(0),
        entries: &[
            wgpu::BindGroupEntry { binding: 0, resource: bf.params.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 1, resource: sc.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 2, resource: meta.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 3, resource: bf.rin.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 4, resource: bf.rout.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 5, resource: bf.sout.as_entire_binding() },
            wgpu::BindGroupEntry { binding: 6, resource: bf.pout.as_entire_binding() },
        ],
    });
    add_time(|m| m.upload += ms_since(t));

    let t = std::time::Instant::now();
    let wait = |what: &str| dev.poll(wgpu::PollType::wait_indefinitely()).map(|_| ()).map_err(|e| format!("GPU {what} failed: {e}"));
    let mut enc = dev.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: None });
    {
        let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor { label: None, timestamp_writes: None });
        pass.set_pipeline(pl);
        pass.set_bind_group(0, &bg, &[]);
        pass.dispatch_workgroups(gx, gy, 1);
    }
    g.queue.submit([enc.finish()]);
    wait("wait")?;
    add_time(|m| m.kernel += ms_since(t));

    let t = std::time::Instant::now();
    let mut enc = dev.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: None });
    enc.copy_buffer_to_buffer(&bf.rout, 0, &bf.stage, 0, ob);
    enc.copy_buffer_to_buffer(&bf.sout, 0, &bf.stage, ob, sb);
    if pol {
        enc.copy_buffer_to_buffer(&bf.pout, 0, &bf.stage, ob + sb, pb);
    }
    g.queue.submit([enc.finish()]);
    let total = ob + sb + pb;
    let slice = bf.stage.slice(..total);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    wait("read-back")?;
    rx.recv().map_err(|e| e.to_string())?.map_err(|e| format!("GPU read-back failed: {e}"))?;
    add_time(|m| m.download += ms_since(t));

    // block by block across the CPU's threads: the block's words copied out of the mapping at once
    // (a driver may map it uncached, where reading value by value is slow and a block copy is not),
    // then the records of a few rays at a time built and handed to `f`
    let t = std::time::Instant::now();
    let ns = [std::sync::atomic::AtomicU64::new(0), std::sync::atomic::AtomicU64::new(0)];
    let out = {
        let view = slice.get_mapped_range().map_err(|e| format!("GPU read-back failed: {e}"))?;
        let bytes: &[u8] = &view;
        let (rb, rest) = bytes.split_at(ob as usize);
        let (stb, pfb) = rest.split_at(sb as usize);
        let src = Src { rb, stb, pfb: if pol { pfb } else { &[] }, rays };
        match w {
            1 => unpack::<1, T>(&src, f, &ns),
            2 => unpack::<2, T>(&src, f, &ns),
            _ => unpack::<4, T>(&src, f, &ns),
        }
    };
    bf.stage.unmap();
    *cache = Some(bf);
    let wall = ms_since(t);
    let [a, b] = ns.map(|n| n.into_inner() as f64);
    let share = if a + b > 0.0 { a / (a + b) } else { 1.0 };
    add_time(|m| {
        m.unpack += wall * share;
        m.visit += wall * (1.0 - share);
        m.launches += 1;
    });
    Ok(out)
}

/// The read-back of one launch: rays (7 values each), stop codes (2 words each), polarization (`PW` values each, or none).
struct Src<'a, 'r> {
    rb: &'a [u8],
    stb: &'a [u8],
    pfb: &'a [u8],
    rays: &'a [(u32, u32, &'r Ray)],
}

/// Value `i` of `W` words in `b` as a double-double (exact).
#[inline(always)]
fn value<const W: usize>(b: &[u8], i: usize) -> (f64, f64) {
    let word = |k: usize| {
        let at = 4 * (W * i + k);
        f32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
    };
    match W {
        1 => (word(0) as f64, 0.0),
        // the sum of two f32 words, exactly
        2 => pt_core::hprec::ef64::two_sum(word(0) as f64, word(1) as f64),
        _ => Qf([word(0), word(1), word(2), word(3)]).to_dd(),
    }
}

/// Rays per piece of a block: their records are built together, then visited (the records stay in cache).
const PIECE: usize = 128;

/// Every ray's records, built and handed to `f`, across the CPU's threads; `ns` sums the
/// nanoseconds spent building the records and in `f`.
fn unpack<const W: usize, T: Send>(src: &Src, f: &Visit<T>, ns: &[std::sync::atomic::AtomicU64; 2]) -> Vec<T> {
    use std::sync::atomic::Ordering::Relaxed;
    let n = src.rays.len();
    let mut v: Vec<T> = Vec::with_capacity(n);
    let (rw, pw) = (7 * W * 4, if src.pfb.is_empty() { 0 } else { PW * W * 4 });
    v.spare_capacity_mut()[..n].par_chunks_mut(BLOCK).enumerate().for_each(|(b, ch)| {
        let (lo, hi) = (b * BLOCK, b * BLOCK + ch.len());
        let t0 = std::time::Instant::now();
        let rb = src.rb[lo * rw..hi * rw].to_vec();
        let stb = src.stb[lo * 8..hi * 8].to_vec();
        let pfb = src.pfb[lo * pw..hi * pw].to_vec();
        let u = |i: usize| u32::from_le_bytes([stb[4 * i], stb[4 * i + 1], stb[4 * i + 2], stb[4 * i + 3]]);
        let mut recs: Vec<(BatchRay, Option<BatchPol>)> = Vec::with_capacity(PIECE);
        let (mut t_build, mut t_visit) = (t0.elapsed().as_nanos() as u64, 0u64);
        for (p, piece) in ch.chunks_mut(PIECE).enumerate() {
            let t1 = std::time::Instant::now();
            recs.clear();
            for i in p * PIECE..p * PIECE + piece.len() {
                let wv = |j: usize| value::<W>(&rb, 7 * i + j);
                let ray = BatchRay { stop: Stop::from_code(u(2 * i)), at: u(2 * i + 1) as usize, r: [wv(0), wv(1), wv(2)], k: [wv(3), wv(4), wv(5)], opl: wv(6) };
                let pol = (pw > 0).then(|| {
                    let pv = |j: usize| value::<W>(&pfb, PW * i + j);
                    let v3 = |a: usize| [pv(a), pv(a + 1), pv(a + 2)];
                    BatchPol {
                        prt: std::array::from_fn(|j| [pv(2 * j), pv(2 * j + 1)]),
                        q: std::array::from_fn(|j| pv(18 + j)),
                        flux: pv(27),
                        s_in: v3(28),
                        p_in: v3(31),
                        s_out: v3(34),
                        p_out: v3(37),
                        hit: pv(40).0 > 0.5,
                    }
                });
                recs.push((ray, pol));
            }
            let t2 = std::time::Instant::now();
            for (k, (slot, (ray, pol))) in piece.iter_mut().zip(&recs).enumerate() {
                let (j, i, _) = src.rays[lo + p * PIECE + k];
                slot.write(f(j as usize, i as usize, ray, pol.as_ref()));
            }
            t_build += (t2 - t1).as_nanos() as u64;
            t_visit += t2.elapsed().as_nanos() as u64;
        }
        ns[0].fetch_add(t_build, Relaxed);
        ns[1].fetch_add(t_visit, Relaxed);
    });
    // SAFETY: the chunks cover 0..n, and every slot of each chunk was written above
    unsafe { v.set_len(n) };
    v
}

/// Rays per block of the reduce pass (one invocation sums a block).
pub const REDUCE_BLOCK: usize = 256;
/// u32 words per block that the reduce pass writes (`RW` in reduce.wgsl), without and with polarization.
fn reduce_words(pol: bool) -> usize {
    if pol { 32 } else { 24 }
}
/// Polarization figures per ray of a polarized plaid trace (`FW` in trace.wgsl and reduce.wgsl).
const FW: usize = 4;

/// The reduce kernel's source for `w` words per value, summing the polarization figures too with `pol`.
pub fn reduce_source(w: usize, pol: bool) -> String {
    let drop: &[&str] = if pol { &[] } else { &["POL"] };
    format!("const W: u32 = {w}u;\nconst RW: u32 = {}u;\n{}\n{}", reduce_words(pol), include_str!("wgsl/eft.wgsl"), cut(include_str!("wgsl/reduce.wgsl"), drop))
}

fn reduce_pipeline(g: &Gpu, w: usize, pol: bool) -> Result<wgpu::ComputePipeline, String> {
    let key = (match w { 1 => "reduce 1", 2 => "reduce 2", _ => "reduce 4" }, pol);
    if let Some(pl) = g.pipelines.lock().unwrap().get(&key) {
        return Ok(pl.clone());
    }
    use Bind::*;
    let binds: &[Bind] = if pol { &[Uniform, Read, Read, Write, Write, Read] } else { &[Uniform, Read, Read, Write, Write] };
    let pl = make_pipeline(g, key.0, &reduce_source(w, pol), binds)?;
    g.pipelines.lock().unwrap().insert(key, pl.clone());
    Ok(pl)
}

/// The generate kernel's source: the rays of a pupil grid, made on the device.
pub fn gen_source(p: Precision) -> Result<String, String> {
    Ok(format!("{}\n{}\n{}", prelude(p)?, include_str!("wgsl/eft.wgsl"), include_str!("wgsl/gen.wgsl")))
}

fn gen_pipeline(g: &Gpu, p: Precision) -> Result<wgpu::ComputePipeline, String> {
    let key = (match width(p) { 1 => "generate 1", 2 => "generate 2", _ => "generate 4" }, false);
    if let Some(pl) = g.pipelines.lock().unwrap().get(&key) {
        return Ok(pl.clone());
    }
    use Bind::*;
    let pl = make_pipeline(g, key.0, &gen_source(p)?, &[Uniform, Read, Read, Write])?;
    g.pipelines.lock().unwrap().insert(key, pl.clone());
    Ok(pl)
}

/// The aim kernel's source: the rays of a pupil grid, aimed at the stop on the device.
pub fn aim_source(p: Precision) -> Result<String, String> {
    Ok(format!("{}\n{}\n{}", prelude(p)?, include_str!("wgsl/eft.wgsl"), include_str!("wgsl/aim.wgsl")))
}

fn aim_pipeline(g: &Gpu, p: Precision) -> Result<wgpu::ComputePipeline, String> {
    let key = (match width(p) { 1 => "aim 1", 2 => "aim 2", _ => "aim 4" }, false);
    if let Some(pl) = g.pipelines.lock().unwrap().get(&key) {
        return Ok(pl.clone());
    }
    use Bind::*;
    let pl = make_pipeline(g, key.0, &aim_source(p)?, &[Uniform, Read, Read, Write, Read, Write, Read, Read])?;
    g.pipelines.lock().unwrap().insert(key, pl.clone());
    Ok(pl)
}

/// How the device aims the rays of a [`DeviceRays`] at the stop: the columns' and rows' values
/// are then stop targets (mm, in the stop's frame), and each ray starts at the map's launch
/// point and takes `steps` steps with the map's derivative, tracing to the stop through `sys`.
pub struct DeviceAim<'a> {
    /// The system up to the stop without apertures, and the caller's key for it (as
    /// [`Reducer::trace`]'s; distinct from the keys of the systems traced in full).
    pub key: usize,
    pub sys: &'a BatchSystem,
    pub map: &'a pt_core::analysis::AimMap,
    /// Point source: its position, then three unused. Collimated beam: where the ray through
    /// (0, 0) on z = 0 starts, then the direction.
    pub launch: [f64; 6],
    /// Traces to the stop per ray (one correction each).
    pub steps: u32,
}

/// Words of aiming state per ray (aim.wgsl's SW).
fn aim_state_words(w: usize) -> usize {
    2 * w + 8
}

/// Consecutive rays of a pupil grid, for the device to generate: each ray is a column and a
/// row of the grid, and its coordinates are the column's and the row's value.
/// Collimated beam: `r = (cols[c], row value, fixed[0])`, `k = fixed[1..4]`, exactly the ray the
/// host would pack. Point source: `r = fixed[0..3]`, `k = (cols[c], row value, fixed[3])`
/// normalized on the device in the kernel's arithmetic (the host's ray to a unit of it).
pub struct DeviceRays<'a> {
    pub point: bool,
    pub fixed: [f64; 4],
    /// One value per column of the grid.
    pub cols: &'a [f64],
    /// The rows these rays lie in, in order: the row's value, the index one past its last ray,
    /// and the column its ray would have at index 0 (wrapping: column = that + index).
    pub rows: &'a [(f64, u32, u32)],
    /// Aim the rays at the stop (`fixed` is then unused).
    pub aim: Option<DeviceAim<'a>>,
}

impl DeviceRays<'_> {
    /// Number of rays.
    pub fn len(&self) -> usize {
        self.rows.last().map_or(0, |r| r.1 as usize)
    }
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
    /// Ray `i` as the host makes it (for tests, and to see what the device is asked for).
    pub fn ray(&self, i: usize, wl: f64) -> Ray {
        let j = self.rows.partition_point(|r| r.1 as usize <= i);
        let (x, y) = (self.cols[self.rows[j].2.wrapping_add(i as u32) as usize], self.rows[j].0);
        let f = self.fixed;
        if self.point {
            Ray::new(pt_core::V3::new(f[0], f[1], f[2]), pt_core::V3::new(x, y, f[3]), wl)
        } else {
            Ray { r: pt_core::V3::new(x, y, f[0]), k: pt_core::V3::new(f[1], f[2], f[3]), wavelength_um: wl }
        }
    }
}

/// What receives a launch's sums: the caller's tag for the launch, and the sums.
pub type Visited<'a> = dyn FnMut(usize, &pt_core::reduce::Reduced) + 'a;

/// A launch on the device whose block sums are still to be read back.
struct Pending {
    tag: usize,
    /// Which read-back buffer holds them.
    stage: usize,
    bytes: u64,
    /// (`None`: wait for the latest submission instead)
    index: Option<wgpu::SubmissionIndex>,
    mapped: std::sync::mpsc::Receiver<Result<(), wgpu::BufferAsyncError>>,
}

/// The reduce pass's blocks (RW words each) added up in double-double: runs of 1024 blocks
/// across the threads, the runs then in order, so the result does not depend on the threads.
fn sum_blocks(bytes: &[u8], w: usize, pol: bool) -> pt_core::reduce::Reduced {
    let rw = reduce_words(pol);
    let deg2 = pt_core::hprec::Dd::new((180.0 / std::f64::consts::PI).powi(2), 0.0);
    let run = |part: &[u8]| {
        let mut acc = pt_core::reduce::Reduced::default();
        for b in part.chunks_exact(rw * 4) {
            let u = |j: usize| u32::from_le_bytes([b[4 * j], b[4 * j + 1], b[4 * j + 2], b[4 * j + 3]]);
            let f = |j: usize| f32::from_bits(u(j));
            let val = |j: usize| match w {
                1 => (f(j) as f64, 0.0),
                2 => pt_core::hprec::ef64::two_sum(f(j) as f64, f(j + 1) as f64),
                _ => Qf([f(j), f(j + 1), f(j + 2), f(j + 3)]).to_dd(),
            };
            let pair = |j: usize| pt_core::hprec::ef64::two_sum(f(j) as f64, f(j + 1) as f64);
            for (j, count) in acc.counts.iter_mut().enumerate() {
                *count += u(j) as u64;
            }
            acc.outside += u(5) as u64;
            acc.moments.add_about(u(0) as u64, val(6), val(10), std::array::from_fn(|k| pair(14 + 2 * k)));
            if pol {
                let two = |j: usize| {
                    let v = pair(j);
                    pt_core::hprec::Dd::new(v.0, v.1)
                };
                acc.pol.merge(&pt_core::reduce::PolSums { n: u(22) as u64, t: two(24), d: two(26), nr: u(23) as u64, r2: two(28) * deg2 });
            }
        }
        acc
    };
    let runs: Vec<pt_core::reduce::Reduced> = bytes.par_chunks(1024 * rw * 4).map(run).collect();
    let mut all = pt_core::reduce::Reduced::default();
    for r in &runs {
        all.merge(r);
    }
    all
}

/// Where a launch's rays come from.
enum From<'a> {
    Host(&'a [Ray]),
    Device(&'a DeviceRays<'a>),
}

/// Rays one plaid launch holds: what the device's largest buffer takes of the widest per-ray
/// buffer (the traced rays), at most 4M.
pub fn reduce_chunk_rays(precision: Precision) -> Result<usize, String> {
    let g = gpu()?;
    Ok(((g.info.max_buffer / (28 * width(precision)) as u64) as usize).clamp(1, 1 << 22))
}

/// Bytes of device memory a plaid launch of `n` rays takes (rays in, rays out, fates, block sums).
pub fn reduce_device_bytes(precision: Precision, n: usize) -> u64 {
    let w = width(precision) as u64;
    n as u64 * (24 * w + 28 * w + 8) + (n.div_ceil(REDUCE_BLOCK) * reduce_words(false) * 4) as u64
}

/// Bytes of device memory the aiming state of `n` rays takes, on top of [`reduce_device_bytes`].
pub fn aim_device_bytes(precision: Precision, n: usize) -> u64 {
    (n * aim_state_words(width(precision)) * 4) as u64
}

/// A plaid trace on the GPU: rays are traced (with `pol`, their polarization figures too) and summed on the device, block by
/// block, and only the block sums are read back, with an optional grid of ray counts kept on
/// the device until asked for. One per request.
pub struct Reducer {
    precision: Precision,
    /// Trace the polarization, and sum its figures.
    pol: bool,
    trace_pl: wgpu::ComputePipeline,
    /// The geometric kernel, for tracing to the stop.
    aim_trace_pl: wgpu::ComputePipeline,
    reduce_pl: wgpu::ComputePipeline,
    grid: Option<pt_core::reduce::Grid>,
    grid_buf: wgpu::Buffer,
    /// Rays counted on the device since the grid was last read (a cell is a u32).
    grid_pending: u64,
    image: Vec<u64>,
    params: wgpu::Buffer,
    red: Option<wgpu::Buffer>,
    /// Read-back buffers, used in turn: one may still be waiting for its launch.
    stages: [Option<wgpu::Buffer>; 2],
    /// The launch whose block sums have not been read back yet.
    pending: Option<Pending>,
    /// The generate pass, once rays are made on the device: its kernel, parameters, tables and rows.
    gen: Option<(wgpu::ComputePipeline, wgpu::Buffer)>,
    gen_tab: Option<wgpu::Buffer>,
    gen_rows: Option<wgpu::Buffer>,
    /// The aim pass, once rays are aimed on the device: its kernel, the parameters of its
    /// first and of its later passes, the map and the rays' state.
    aim: Option<(wgpu::ComputePipeline, wgpu::Buffer, wgpu::Buffer, wgpu::Buffer)>,
    aim_state: Option<wgpu::Buffer>,
    /// Packed systems by the caller's key.
    systems: Vec<(usize, wgpu::Buffer, wgpu::Buffer)>,
}

impl Reducer {
    pub fn new(precision: Precision, pol: bool, grid: Option<pt_core::reduce::Grid>) -> Result<Reducer, String> {
        let g = gpu()?;
        let w = width(precision);
        // a count a cell, and with polarization the two words of its transmission
        let cells = grid.map_or(1, |g| g.cells().max(1)) as u64 * if pol { 3 } else { 1 };
        if cells * 4 > g.info.max_buffer {
            return Err(format!("an image grid of {} cells does not fit the GPU's largest buffer ({} MB)", grid.map_or(1, |g| g.cells()), g.info.max_buffer >> 20));
        }
        let scope = g.device.push_error_scope(wgpu::ErrorFilter::OutOfMemory);
        let grid_buf = g.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("image grid"),
            size: (cells * 4).next_multiple_of(16),
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let params = g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("reduce params"), size: 64, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        if let Some(e) = pollster::block_on(scope.pop()) {
            return Err(format!("the GPU has no memory for the image grid: {e}"));
        }
        Ok(Reducer {
            precision,
            pol,
            trace_pl: if pol { figure_pipeline(g, precision)? } else { pipeline(g, precision, false)? },
            aim_trace_pl: pipeline(g, precision, false)?,
            reduce_pl: reduce_pipeline(g, w, pol)?,
            image: vec![0; grid.map_or(0, |g| g.cells() * if pol { 2 } else { 1 })],
            grid,
            grid_buf,
            grid_pending: 0,
            params,
            red: None,
            stages: [None, None],
            pending: None,
            gen: None,
            gen_tab: None,
            gen_rows: None,
            aim: None,
            aim_state: None,
            systems: vec![],
        })
    }

    /// Trace `rays` through `sys` and sum them on the device. The sums of a launch reach `visit`
    /// with the caller's `tag` once they are read back: during a later call (the device traces
    /// the next launch while the host adds up the last one) or in [`Reducer::finish`], always
    /// in the order of the launches. `key` names the system: its packed form is kept for the
    /// next call with the same key.
    pub fn trace(&mut self, key: usize, tag: usize, sys: &BatchSystem, rays: &[Ray], visit: &mut Visited) -> Result<(), String> {
        let g = gpu()?;
        self.system(g, key, sys);
        let chunk = reduce_chunk_rays(self.precision)?;
        for part in rays.chunks(chunk) {
            self.launch(g, key, tag, From::Host(part), visit)?;
        }
        Ok(())
    }

    /// As [`Reducer::trace`], on rays the device generates itself: nothing per ray is made,
    /// packed or uploaded by the host. At most [`reduce_chunk_rays`] rays a call.
    pub fn trace_device(&mut self, key: usize, tag: usize, sys: &BatchSystem, rays: &DeviceRays, visit: &mut Visited) -> Result<(), String> {
        let g = gpu()?;
        let most = reduce_chunk_rays(self.precision)?;
        if rays.len() > most {
            return Err(format!("{} rays in one launch: the GPU takes {most}", rays.len()));
        }
        if let Some(a) = &rays.aim {
            if self.aim.is_none() {
                let buf = |label, size, usage| g.device.create_buffer(&wgpu::BufferDescriptor { label: Some(label), size, usage, mapped_at_creation: false });
                let uniform = wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST;
                self.aim = Some((aim_pipeline(g, self.precision)?, buf("aim first", 32, uniform), buf("aim step", 32, uniform), buf("aim map", 4 * 246, wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST)));
            }
            self.system(g, a.key, a.sys);
        } else if self.gen.is_none() {
            let params = g.device.create_buffer(&wgpu::BufferDescriptor { label: Some("generate params"), size: 32, usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
            self.gen = Some((gen_pipeline(g, self.precision)?, params));
        }
        self.system(g, key, sys);
        self.launch(g, key, tag, From::Device(rays), visit)
    }

    /// Read back the last launch's sums: call once after the last `trace`.
    pub fn finish(&mut self, visit: &mut Visited) -> Result<(), String> {
        match self.pending.take() {
            Some(p) => self.collect(gpu()?, p, visit),
            None => Ok(()),
        }
    }

    /// Wait for a launch, and add up its blocks across the threads.
    fn collect(&mut self, g: &Gpu, p: Pending, visit: &mut Visited) -> Result<(), String> {
        let t = std::time::Instant::now();
        g.device.poll(wgpu::PollType::Wait { submission_index: p.index, timeout: None }).map_err(|e| format!("GPU wait failed: {e}"))?;
        p.mapped.recv().map_err(|e| e.to_string())?.map_err(|e| format!("GPU read-back failed: {e}"))?;
        add_time(|m| m.kernel += ms_since(t));
        let t = std::time::Instant::now();
        let stage = self.stages[p.stage].as_ref().expect("the launch's read-back buffer");
        let w = width(self.precision);
        let sums = {
            let view = stage.slice(..p.bytes).get_mapped_range().map_err(|e| format!("GPU read-back failed: {e}"))?;
            add_time(|m| m.download += ms_since(t));
            let t = std::time::Instant::now();
            let sums = sum_blocks(&view, w, self.pol);
            add_time(|m| {
                m.unpack += ms_since(t);
                m.launches += 1;
            });
            sums
        };
        stage.unmap();
        visit(p.tag, &sums);
        Ok(())
    }

    fn system(&mut self, g: &Gpu, key: usize, sys: &BatchSystem) {
        if self.systems.iter().any(|s| s.0 == key) {
            return;
        }
        let t = std::time::Instant::now();
        let (sc, meta) = pack(&[sys], self.precision);
        add_time(|m| m.pack += ms_since(t));
        let t = std::time::Instant::now();
        let sc_buf = g.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("scalars"), contents: &f32s(&sc), usage: wgpu::BufferUsages::STORAGE });
        let meta_buf = g.device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("meta"), contents: &u32s(&meta), usage: wgpu::BufferUsages::STORAGE });
        add_time(|m| m.upload += ms_since(t));
        self.systems.push((key, sc_buf, meta_buf));
    }

    fn launch(&mut self, g: &Gpu, key: usize, tag: usize, src: From, visit: &mut Visited) -> Result<(), String> {
        let dev = &g.device;
        let n = match &src {
            From::Host(rays) => rays.len(),
            From::Device(d) => d.len(),
        };
        if n == 0 {
            return Ok(());
        }
        let p = self.precision;
        let w = width(p);
        let t = std::time::Instant::now();
        // the rays as words, or the tables the device makes them from
        let (rin, tab, rows) = match &src {
            From::Host(rays) => (pack_rays(n, |i| &rays[i], p), vec![], vec![]),
            From::Device(d) => {
                let mut tab = Vec::with_capacity((16 + d.cols.len() + d.rows.len()) * w * 4);
                // the shared values: four of the launch, or the aim's sixteen (launch, stop frame)
                let shared: Vec<f64> = match &d.aim {
                    None => d.fixed.to_vec(),
                    Some(a) => a.launch.iter().chain(&a.map.frame).copied().chain([0.0]).collect(),
                };
                for x in shared.iter().chain(d.cols).chain(d.rows.iter().map(|r| &r.0)) {
                    for word in &words(p, *x)[..w] {
                        tab.extend(word.to_le_bytes());
                    }
                }
                let rows: Vec<u8> = d.rows.iter().flat_map(|r| [r.1, r.2]).flat_map(|x| x.to_le_bytes()).collect();
                (vec![], tab, rows)
            }
        };
        let rin_bytes = (n * 6 * w * 4) as u64;
        add_time(|m| m.pack += ms_since(t));

        let t = std::time::Instant::now();
        // the grid's cells are u32: read it back before a cell could overflow
        if self.grid.is_some() && self.grid_pending + n as u64 > u32::MAX as u64 {
            self.read_grid(g)?;
        }
        let groups = (n as u32).div_ceil(WORKGROUP);
        let gx = groups.min(g.max_wg.max(1));
        let gy = groups.div_ceil(gx);
        let mut params = vec![];
        for word in [n as u32, 1, 1.0f32.to_bits(), gx * WORKGROUP] {
            params.extend(word.to_le_bytes());
        }
        let blocks = n.div_ceil(REDUCE_BLOCK);
        let bgroups = (blocks as u32).div_ceil(WORKGROUP);
        let bx = bgroups.min(g.max_wg.max(1));
        let by = bgroups.div_ceil(bx);
        let gr = self.grid;
        let split = |x: f64| {
            let hi = x as f32;
            (hi, if w > 1 { (x - hi as f64) as f32 } else { 0.0 })
        };
        let (gx0, gy0) = (split(gr.map_or(0.0, |g| g.x0)), split(gr.map_or(0.0, |g| g.y0)));
        let mut rp = vec![];
        for word in [n as u32, REDUCE_BLOCK as u32, 1.0f32.to_bits(), gr.is_some() as u32, gr.map_or(1, |g| g.nx), gr.map_or(1, |g| g.ny), bx * WORKGROUP, 0] {
            rp.extend(word.to_le_bytes());
        }
        for x in [gx0.0, gy0.0, gr.map_or(0.0, |g| g.inv_dx) as f32, gr.map_or(0.0, |g| g.inv_dy) as f32, gx0.1, gy0.1, 0.0, 0.0] {
            rp.extend(x.to_le_bytes());
        }
        let [ob, sb, _] = out_bytes(w, false).map(|b| (b * n) as u64);
        let rb = (blocks * reduce_words(self.pol) * 4) as u64;
        let pb = if self.pol { (n * FW * w * 4) as u64 } else { 16 };
        let max = g.info.max_buffer;
        let storage = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::COPY_SRC;
        let scope = dev.push_error_scope(wgpu::ErrorFilter::OutOfMemory);
        let mut cache = bufs().lock().unwrap_or_else(|e| e.into_inner());
        let old = cache.take();
        let (o_params, o_rin, o_rout, o_sout, o_pout, o_stage) = match old {
            Some(b) => (Some(b.params), Some(b.rin), Some(b.rout), Some(b.sout), Some(b.pout), Some(b.stage)),
            None => (None, None, None, None, None, None),
        };
        let bf = Bufs {
            params: grown(dev, o_params, 16, max, wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST, "params"),
            rin: grown(dev, o_rin, rin_bytes, max, storage, "rays"),
            rout: grown(dev, o_rout, ob, max, storage, "out"),
            sout: grown(dev, o_sout, sb, max, storage, "stops"),
            pout: grown(dev, o_pout, pb, max, storage, "polarization"),
            stage: grown(dev, o_stage, 16, max, wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, "read back"),
        };
        let red = grown(dev, self.red.take(), rb, max, storage, "block sums");
        // the read-back buffer that the launch before this one is not using
        let si = self.pending.as_ref().map_or(0, |p| 1 - p.stage);
        let stage = grown(dev, self.stages[si].take(), rb, max, wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, "block sums read back");
        let read = wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST;
        let aim = match &src {
            From::Device(DeviceRays { aim: Some(a), .. }) => Some(a),
            _ => None,
        };
        let state = aim.map(|_| grown(dev, self.aim_state.take(), (n * aim_state_words(w) * 4) as u64, max, storage, "aim state"));
        let gen_bufs = match &src {
            From::Host(_) => None,
            From::Device(_) => Some((grown(dev, self.gen_tab.take(), tab.len() as u64, max, read, "generate tables"), grown(dev, self.gen_rows.take(), rows.len() as u64, max, read, "generate rows"))),
        };
        if let Some(e) = pollster::block_on(scope.pop()) {
            return Err(format!("the GPU ran out of memory for {n} rays in one launch: {e}"));
        }
        g.queue.write_buffer(&bf.params, 0, &params);
        g.queue.write_buffer(&self.params, 0, &rp);
        let groups_row = gx * WORKGROUP;
        // the aim pass: its first run, and its later ones
        let aim_bgs = match (&src, &gen_bufs, &self.aim, &state, aim) {
            (From::Device(d), Some((tb, rw)), Some((pl, first, step, map)), Some(st), Some(a)) => {
                let m = a.map;
                let mut fit: Vec<u8> = vec![];
                for x in [m.center.0, m.center.1, 1.0 / m.scale.0, 1.0 / m.scale.1].iter().chain(&m.cx).chain(&m.cy) {
                    fit.extend((*x as f32).to_le_bytes());
                }
                g.queue.write_buffer(map, 0, &fit);
                g.queue.write_buffer(tb, 0, &tab);
                g.queue.write_buffer(rw, 0, &rows);
                let group = |params: &wgpu::Buffer, first: bool| {
                    let mut words = vec![];
                    for word in [n as u32, d.rows.len() as u32, d.cols.len() as u32, d.point as u32 | if first { 2 } else { 0 }, groups_row, 1.0f32.to_bits(), m.degree as u32, 0] {
                        words.extend(word.to_le_bytes());
                    }
                    g.queue.write_buffer(params, 0, &words);
                    dev.create_bind_group(&wgpu::BindGroupDescriptor {
                        label: None,
                        layout: &pl.get_bind_group_layout(0),
                        entries: &[
                            wgpu::BindGroupEntry { binding: 0, resource: params.as_entire_binding() },
                            wgpu::BindGroupEntry { binding: 1, resource: tb.as_entire_binding() },
                            wgpu::BindGroupEntry { binding: 2, resource: rw.as_entire_binding() },
                            wgpu::BindGroupEntry { binding: 3, resource: bf.rin.as_entire_binding() },
                            wgpu::BindGroupEntry { binding: 4, resource: map.as_entire_binding() },
                            wgpu::BindGroupEntry { binding: 5, resource: st.as_entire_binding() },
                            wgpu::BindGroupEntry { binding: 6, resource: bf.rout.as_entire_binding() },
                            wgpu::BindGroupEntry { binding: 7, resource: bf.sout.as_entire_binding() },
                        ],
                    })
                };
                Some((group(first, true), group(step, false)))
            }
            _ => None,
        };
        let gen_bg = match (&src, &gen_bufs, &self.gen) {
            (From::Device(DeviceRays { aim: Some(_), .. }), _, _) => None,
            (From::Device(d), Some((tb, rw)), Some((pl, gp))) => {
                let mut words = vec![];
                for word in [n as u32, d.rows.len() as u32, d.cols.len() as u32, d.point as u32, groups_row, 1.0f32.to_bits(), 0, 0] {
                    words.extend(word.to_le_bytes());
                }
                g.queue.write_buffer(gp, 0, &words);
                g.queue.write_buffer(tb, 0, &tab);
                g.queue.write_buffer(rw, 0, &rows);
                Some(dev.create_bind_group(&wgpu::BindGroupDescriptor {
                    label: None,
                    layout: &pl.get_bind_group_layout(0),
                    entries: &[
                        wgpu::BindGroupEntry { binding: 0, resource: gp.as_entire_binding() },
                        wgpu::BindGroupEntry { binding: 1, resource: tb.as_entire_binding() },
                        wgpu::BindGroupEntry { binding: 2, resource: rw.as_entire_binding() },
                        wgpu::BindGroupEntry { binding: 3, resource: bf.rin.as_entire_binding() },
                    ],
                }))
            }
            _ => {
                if matches!(src, From::Host(_)) {
                    g.queue.write_buffer(&bf.rin, 0, &rin);
                }
                None
            }
        };
        let trace_bg = |key: usize, pl: &wgpu::ComputePipeline| {
            let (_, sc, meta) = self.systems.iter().find(|s| s.0 == key).expect("packed above");
            dev.create_bind_group(&wgpu::BindGroupDescriptor {
                label: None,
                layout: &pl.get_bind_group_layout(0),
                entries: &[
                    wgpu::BindGroupEntry { binding: 0, resource: bf.params.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 1, resource: sc.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 2, resource: meta.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 3, resource: bf.rin.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 4, resource: bf.rout.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 5, resource: bf.sout.as_entire_binding() },
                    wgpu::BindGroupEntry { binding: 6, resource: bf.pout.as_entire_binding() },
                ],
            })
        };
        let bg = trace_bg(key, &self.trace_pl);
        let aim_trace_bg = aim.map(|a| trace_bg(a.key, &self.aim_trace_pl));
        let mut sums: Vec<&wgpu::Buffer> = vec![&self.params, &bf.rout, &bf.sout, &red, &self.grid_buf];
        if self.pol {
            sums.push(&bf.pout);
        }
        let entries: Vec<wgpu::BindGroupEntry> = sums.iter().enumerate().map(|(i, b)| wgpu::BindGroupEntry { binding: i as u32, resource: b.as_entire_binding() }).collect();
        let bg2 = dev.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &self.reduce_pl.get_bind_group_layout(0), entries: &entries });
        add_time(|m| m.upload += ms_since(t));

        let t = std::time::Instant::now();
        let mut enc = dev.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: None });
        // every ray in system 0 (the kernel reads its system from `sout`, then writes its fate there)
        enc.clear_buffer(&bf.sout, 0, Some(sb));
        if let (Some((first, step)), Some((pl, ..)), Some(to_stop), Some(a)) = (&aim_bgs, &self.aim, &aim_trace_bg, aim) {
            // start at the map's point, then `steps` times: trace to the stop, correct
            for round in 0..=a.steps.max(1) {
                {
                    let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor { label: None, timestamp_writes: None });
                    pass.set_pipeline(pl);
                    pass.set_bind_group(0, if round == 0 { first } else { step }, &[]);
                    pass.dispatch_workgroups(gx, gy, 1);
                }
                if round > 0 {
                    enc.clear_buffer(&bf.sout, 0, Some(sb));
                }
                if round < a.steps.max(1) {
                    let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor { label: None, timestamp_writes: None });
                    pass.set_pipeline(&self.aim_trace_pl);
                    pass.set_bind_group(0, to_stop, &[]);
                    pass.dispatch_workgroups(gx, gy, 1);
                }
            }
        }
        if let (Some(bg), Some((pl, _))) = (&gen_bg, &self.gen) {
            let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor { label: None, timestamp_writes: None });
            pass.set_pipeline(pl);
            pass.set_bind_group(0, bg, &[]);
            pass.dispatch_workgroups(gx, gy, 1);
        }
        {
            let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor { label: None, timestamp_writes: None });
            pass.set_pipeline(&self.trace_pl);
            pass.set_bind_group(0, &bg, &[]);
            pass.dispatch_workgroups(gx, gy, 1);
        }
        {
            let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor { label: None, timestamp_writes: None });
            pass.set_pipeline(&self.reduce_pl);
            pass.set_bind_group(0, &bg2, &[]);
            pass.dispatch_workgroups(bx, by, 1);
        }
        enc.copy_buffer_to_buffer(&red, 0, &stage, 0, rb);
        let commands = enc.finish();
        add_time(|m| m.upload += ms_since(t));
        // (a software device traces inside the submission)
        let t = std::time::Instant::now();
        let index = g.queue.submit([commands]);
        let (tx, mapped) = std::sync::mpsc::channel();
        stage.slice(..rb).map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        add_time(|m| m.kernel += ms_since(t));
        self.grid_pending += n as u64;
        *cache = Some(bf);
        drop(cache);
        self.red = Some(red);
        self.stages[si] = Some(stage);
        if let Some((tb, rw)) = gen_bufs {
            self.gen_tab = Some(tb);
            self.gen_rows = Some(rw);
        }
        self.aim_state = state;
        // the device is tracing this launch: meanwhile, the sums of the one before
        let before = self.pending.replace(Pending { tag, stage: si, bytes: rb, index, mapped });
        match before {
            Some(p) => self.collect(g, p, visit),
            None => Ok(()),
        }
    }

    /// Add the device's grid to the host's counts and zero it.
    fn read_grid(&mut self, g: &Gpu) -> Result<(), String> {
        let Some(gr) = self.grid else { return Ok(()) };
        if self.grid_pending == 0 {
            return Ok(());
        }
        let t = std::time::Instant::now();
        let dev = &g.device;
        let cells = gr.cells();
        let size = (cells * if self.pol { 12 } else { 4 }) as u64;
        let stage = dev.create_buffer(&wgpu::BufferDescriptor { label: Some("grid read back"), size: size.next_multiple_of(16), usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let mut enc = dev.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: None });
        enc.copy_buffer_to_buffer(&self.grid_buf, 0, &stage, 0, size);
        enc.clear_buffer(&self.grid_buf, 0, None);
        g.queue.submit([enc.finish()]);
        let slice = stage.slice(..size);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        dev.poll(wgpu::PollType::wait_indefinitely()).map_err(|e| format!("GPU read-back failed: {e}"))?;
        rx.recv().map_err(|e| e.to_string())?.map_err(|e| format!("GPU read-back failed: {e}"))?;
        {
            let view = slice.get_mapped_range().map_err(|e| format!("GPU read-back failed: {e}"))?;
            for (i, b) in view.as_chunks::<4>().0.iter().enumerate() {
                let v = u32::from_le_bytes(*b) as u64;
                // counts, then the transmissions' low words, then their high words
                if i < 2 * cells {
                    self.image[i] += v;
                } else {
                    self.image[i - cells] += v << 32;
                }
            }
        }
        stage.unmap();
        self.grid_pending = 0;
        add_time(|m| m.download += ms_since(t));
        Ok(())
    }

    /// Rays per grid cell so far (row-major from the lower-left corner; empty without a grid), and with polarization
    /// then each cell's transmission in units of [`pt_core::reduce::WEIGHT_UNIT`].
    pub fn image(&mut self) -> Result<&[u64], String> {
        self.read_grid(gpu()?)?;
        Ok(&self.image)
    }
}

/// `n` rays as the kernel's words (position, direction: 6 values, W words each), in blocks across the CPU's threads.
fn pack_rays<'a>(n: usize, at: impl Fn(usize) -> &'a Ray + Sync + Send, p: Precision) -> Vec<u8> {
    let w = width(p);
    let mut out = vec![0u8; n * 6 * w * 4];
    out.par_chunks_mut(BLOCK * 6 * w * 4).enumerate().for_each(|(b, ch)| {
        for (i, rec) in ch.chunks_exact_mut(6 * w * 4).enumerate() {
            let r = at(b * BLOCK + i);
            for (j, x) in [r.r.x, r.r.y, r.r.z, r.k.x, r.k.y, r.k.z].into_iter().enumerate() {
                for (k, word) in words(p, x)[..w].iter().enumerate() {
                    rec[4 * (j * w + k)..4 * (j * w + k) + 4].copy_from_slice(&word.to_le_bytes());
                }
            }
        }
    });
    out
}

#[cfg(test)]
fn read_back(g: &Gpu, buf: &wgpu::Buffer) -> Result<Vec<u8>, String> {
    let slice = buf.slice(..);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    g.device.poll(wgpu::PollType::wait_indefinitely()).map_err(|e| format!("GPU wait failed: {e}"))?;
    rx.recv().map_err(|e| e.to_string())?.map_err(|e| format!("GPU read-back failed: {e}"))?;
    let data = slice.get_mapped_range().map_err(|e| format!("GPU read-back failed: {e}"))?.to_vec();
    buf.unmap();
    Ok(data)
}

#[cfg(test)]
mod tests {
    use super::*;
    use pt_core::batch::trace_cpu;
    use pt_core::material::Material;
    use pt_core::surface::Shape;
    use pt_core::system::{from_prescription, Row};
    use pt_core::V3;

    /// Doublet, tilted aspheric singlet, a fold mirror and a rectangular image.
    fn system() -> pt_core::system::System {
        let glass = Material::Constant { n: 1.5168, k: 0.0 };
        let flint = Material::Constant { n: 1.6727, k: 0.0 };
        let rows = vec![
            Row::new(61.0, 6.0, glass.clone(), 12.5),
            Row::new(-44.0, 2.5, flint, 12.5),
            Row::new(-128.0, 5.0, Material::air(), 12.5),
            Row::new(80.0, 4.0, glass, 12.0).conic(-0.6),
            Row::new(f64::INFINITY, 80.0, Material::air(), 12.0),
            Row::new(f64::INFINITY, 0.0, Material::air(), 40.0),
        ];
        let mut sys = from_prescription("t", Material::air(), &rows);
        if let Shape::Conic { c, k } = sys.surfaces[3].shape.clone() {
            sys.surfaces[3].shape = Shape::EvenAsphere { c, k, coeffs: vec![-2.0e-6, 3.0e-9, -1.0e-12] };
        }
        let a = 0.02f64;
        sys.surfaces[3].rotation = nalgebra::Rotation3::from_axis_angle(&V3::x_axis(), a).into_inner();
        sys.surfaces[5].aperture = Aperture::Rectangular { half_x: 3.0, half_y: 4.0 };
        sys
    }

    fn rays() -> Vec<Ray> {
        let mut v = vec![];
        for i in -20..=20 {
            for j in -20..=20 {
                let (x, y) = (i as f64 * 0.6, j as f64 * 0.6);
                v.push(Ray { r: pt_core::V3::new(x, y, -10.0), k: pt_core::V3::new(0.0, 0.03f64.sin(), 0.03f64.cos()), wavelength_um: 0.5876 });
            }
        }
        v
    }

    /// The GPU kernels against the CPU arithmetic they copy. Skips when the
    /// machine has no GPU (CI); runs on a software Vulkan (lavapipe) too.
    #[test]
    fn gpu_matches_cpu() {
        let Ok(inf) = info() else {
            eprintln!("no GPU adapter: skipped");
            return;
        };
        eprintln!("GPU: {} ({}, {})", inf.name, inf.backend, inf.device_type);
        let sys = system();
        let p = sys.prepare(0.5876);
        let b = BatchSystem::new(&p).unwrap();
        let rays = rays();
        let reference = trace_cpu(&b, &rays, Precision::Dd);
        for (prec, tol) in [(Precision::F32, 1e-3), (Precision::Df64, 1e-10), (Precision::Qf128, 1e-24)] {
            let got = trace(&b, &rays, prec).unwrap();
            let mut worst = 0.0f64;
            let mut n_ok = 0;
            let mut differ = 0;
            for (g, w) in got.iter().zip(&reference) {
                if g.stop != w.stop {
                    differ += 1;
                    continue;
                }
                if g.stop != Stop::Ok {
                    continue;
                }
                n_ok += 1;
                let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0) + (a.1 - b.1)).abs();
                for i in 0..3 {
                    worst = worst.max(d(g.r[i], w.r[i])).max(d(g.k[i], w.k[i]));
                }
                worst = worst.max(d(g.opl, w.opl));
            }
            eprintln!("{}: {n_ok} rays, worst deviation from dd {worst:e} mm, {differ} with another fate", prec.name());
            assert!(n_ok > 300 && differ <= 2, "{}: {n_ok} through, {differ} differ", prec.name());
            assert!(worst < tol, "{}: worst deviation {worst:e} ≥ {tol:e}", prec.name());
        }
    }

    /// Biconic, XY polynomial, Zernike and Q-con surfaces, all in one launch, against
    /// the CPU in double-double.
    #[test]
    fn freeforms_match_cpu() {
        if info().is_err() {
            eprintln!("no GPU adapter: skipped");
            return;
        }
        let (c, k) = (1.0 / 80.0, -0.6);
        let fringe: Vec<f64> = (0..37).map(|j| if j == 0 { 0.0 } else { 0.004 * (-1f64).powi(j) / (1.0 + j as f64) }).collect();
        let shapes = [
            Shape::Biconic { cx: c, cy: 1.0 / 95.0, kx: k, ky: 0.3 },
            Shape::Polynomial { c, k, terms: vec![[2.0, 0.0, 1e-4], [0.0, 2.0, -8e-5], [1.0, 1.0, 5e-5], [3.0, 0.0, 2e-6], [1.0, 2.0, -1e-6], [4.0, 0.0, 3e-8], [0.0, 4.0, 1e-8]] },
            Shape::Zernike { c, k, norm: 12.0, coeffs: fringe, standard: false },
            Shape::Zernike { c, k, norm: 12.5, coeffs: (0..28).map(|j| if j < 3 { 0.0 } else { 0.003 * (j as f64 * 0.7).sin() }).collect(), standard: true },
            Shape::Qcon { c, k, norm: 12.0, coeffs: vec![0.01, -0.005, 0.002, 0.001, -0.0005, 0.0002] },
        ];
        let systems: Vec<BatchSystem> = shapes
            .into_iter()
            .map(|shape| {
                let mut sys = system();
                sys.surfaces[3].shape = shape;
                BatchSystem::new(&sys.prepare(0.5876)).unwrap()
            })
            .collect();
        let rays = rays();
        let jobs: Vec<(&BatchSystem, &[Ray])> = systems.iter().map(|b| (b, &rays[..])).collect();
        // qf128: 1e-27 mm on most shapes; a Fringe Zernike reached 1.8e-24 mm on an RTX 5070 (Vulkan)
        for (prec, tol) in [(Precision::F32, 1e-3), (Precision::Df64, 1e-10), (Precision::Qf128, 1e-22)] {
            let got = trace_many(&jobs, prec).unwrap();
            for (n, (b, g)) in systems.iter().zip(&got).enumerate() {
                let reference = trace_cpu(b, &rays, Precision::Dd);
                let mut worst = 0.0f64;
                let (mut n_ok, mut differ) = (0, 0);
                for (g, w) in g.iter().zip(&reference) {
                    if g.stop != w.stop {
                        differ += 1;
                        continue;
                    }
                    if g.stop != Stop::Ok {
                        continue;
                    }
                    n_ok += 1;
                    let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0) + (a.1 - b.1)).abs();
                    for i in 0..3 {
                        worst = worst.max(d(g.r[i], w.r[i])).max(d(g.k[i], w.k[i]));
                    }
                    worst = worst.max(d(g.opl, w.opl));
                }
                eprintln!("shape {n} {}: {n_ok} rays, worst {worst:e} mm, {differ} with another fate", prec.name());
                assert!(n_ok > 300 && differ <= 2, "shape {n} {}: {n_ok} through, {differ} differ", prec.name());
                assert!(worst < tol, "shape {n} {}: worst deviation {worst:e} ≥ {tol:e}", prec.name());
            }
        }
    }

    /// Several systems (different surface counts, one with no rays) in one launch give
    /// exactly what each gives alone.
    #[test]
    fn many_systems_in_one_launch() {
        if info().is_err() {
            eprintln!("no GPU adapter: skipped");
            return;
        }
        let a = BatchSystem::new(&system().prepare(0.5876)).unwrap();
        let mut short = system();
        short.surfaces.remove(3);
        short.surfaces.remove(3);
        let b = BatchSystem::new(&short.prepare(0.4861)).unwrap();
        let (ra, rb) = (rays(), rays()[100..400].to_vec());
        for prec in PRECISIONS {
            let both = trace_many(&[(&a, &ra), (&b, &[]), (&b, &rb), (&a, &ra[..7])], prec).unwrap();
            assert_eq!(both.iter().map(|v| v.len()).collect::<Vec<_>>(), vec![ra.len(), 0, rb.len(), 7]);
            assert_eq!(both[0], trace(&a, &ra, prec).unwrap(), "{}", prec.name());
            assert_eq!(both[2], trace(&b, &rb, prec).unwrap(), "{}", prec.name());
            assert_eq!(both[3][..], both[0][..7]);
            assert!(both[2].iter().all(|r| r.at < 4 || r.stop != Stop::Ok));
        }
    }

    /// The polarization (PRT, Q, flux, bases) on the GPU against the CPU in
    /// double-double, through coatings, absorbing glass and a metal mirror.
    #[test]
    fn polarization_matches_cpu() {
        use pt_core::thinfilm::coating::{Coating, Medium, Thickness};
        if info().is_err() {
            eprintln!("no GPU adapter: skipped");
            return;
        }
        let q = |n: f64| (Medium::index(n), Thickness::Qwot { at_um: 0.55 });
        let ar = Coating::new("ar").layer(q(1.38).0, q(1.38).1);
        let hr = Coating::new("hr").repeat(5, |c| c.layer(q(2.1).0, q(2.1).1).layer(q(1.46).0, q(1.46).1));
        let metal = Coating::new("m").layer(Medium::iso(Material::Constant { n: 0.96, k: 6.69 }), Thickness::Nm(30.0));
        let glass = Material::Constant { n: 1.5168, k: 2.0e-6 };
        let rows = vec![
            Row::new(61.0, 6.0, glass.clone(), 12.5).coating(ar.clone()),
            Row::new(-44.0, 2.5, Material::Constant { n: 1.6727, k: 0.0 }, 12.5),
            Row::new(-128.0, 5.0, Material::air(), 12.5).coating(hr),
            Row::new(80.0, 4.0, glass, 12.0).conic(-0.6).coating(metal),
            Row::new(f64::INFINITY, 80.0, Material::air(), 12.0).coating(ar),
            Row::new(f64::INFINITY, 0.0, Material::air(), 40.0),
        ];
        let lens = BatchSystem::new(&from_prescription("lens", Material::air(), &rows).prepare(0.5876)).unwrap();
        let mut m = Row::new(-300.0, -120.0, Material::Constant { n: 0.96, k: 6.69 }, 20.0);
        m.mirror = true;
        let mirror = BatchSystem::new(&from_prescription("mirror", Material::air(), &[m, Row::new(f64::INFINITY, 0.0, Material::air(), 40.0)]).prepare(0.4861)).unwrap();
        let rays = rays();
        let jobs = [(&lens, rays.as_slice()), (&mirror, rays.as_slice())];
        let reference = pt_core::batch::trace_cpu_many_pol(&jobs, Precision::Dd).unwrap();
        for (prec, tol) in [(Precision::F32, 1e-5), (Precision::Df64, 1e-12), (Precision::Qf128, 1e-26)] {
            let got = trace_many_pol(&jobs, prec).unwrap();
            for (gs, ws) in got.iter().zip(&reference) {
                let (mut worst, mut n_ok) = (0.0f64, 0);
                for ((g, gp), (w, wp)) in gs.iter().zip(ws) {
                    if g.stop != Stop::Ok || w.stop != Stop::Ok {
                        continue;
                    }
                    n_ok += 1;
                    assert_eq!(gp.hit, wp.hit);
                    let d = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0) + (a.1 - b.1)).abs();
                    for j in 0..9 {
                        worst = worst.max(d(gp.prt[j][0], wp.prt[j][0])).max(d(gp.prt[j][1], wp.prt[j][1])).max(d(gp.q[j], wp.q[j]));
                    }
                    worst = worst.max(d(gp.flux, wp.flux));
                    for a in 0..3 {
                        for (x, y) in [(gp.s_in, wp.s_in), (gp.p_in, wp.p_in), (gp.s_out, wp.s_out), (gp.p_out, wp.p_out)] {
                            worst = worst.max(d(x[a], y[a]));
                        }
                    }
                }
                eprintln!("{}: {n_ok} rays, worst polarization deviation from dd {worst:e}", prec.name());
                assert!(n_ok > 300, "{}: {n_ok} rays through", prec.name());
                assert!(worst < tol, "{}: worst {worst:e} ≥ {tol:e}", prec.name());
            }
        }
    }

    /// Every float operation of the SPIR-V gets its decoration (no GPU needed).
    #[test]
    fn spirv_marks_float_ops() {
        for (p, pol) in PRECISIONS.iter().flat_map(|p| [(*p, false), (*p, true)]) {
            let spv = spirv_exact(&shader_source(p, pol).unwrap()).unwrap();
            assert_eq!(spv[0], 0x0723_0203); // SPIR-V magic
            let (mut ops, mut marked) = (std::collections::HashSet::new(), std::collections::HashSet::new());
            let mut i = 5;
            while i < spv.len() {
                let (op, wc) = (spv[i] & 0xffff, (spv[i] >> 16) as usize);
                if [127, 129, 131, 133, 136, 140, 141, 142, 148].contains(&op) {
                    ops.insert(spv[i + 2]);
                }
                if op == 71 && spv[i + 2] == 42 {
                    marked.insert(spv[i + 1]);
                }
                i += wc;
            }
            assert!(ops.len() > 20, "{}: {} float operations", p.name(), ops.len());
            assert_eq!(ops, marked, "{}", p.name());
        }
    }

    /// The browser's WebGPU kernels (web/build.py embeds them for web/gpu.js) are this crate's f32
    /// kernels, character for character (no GPU needed; skipped without python3).
    #[test]
    fn browser_kernels_match() {
        let build = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../web/build.py");
        let ours = [
            ("geo", shader_source(Precision::F32, false).unwrap()),
            ("pol", shader_source(Precision::F32, true).unwrap()),
            ("reduce", reduce_source(1, false)),
            ("figures", figure_source(Precision::F32).unwrap()),
            ("reduce_pol", reduce_source(1, true)),
            ("gen", gen_source(Precision::F32).unwrap()),
            ("aim", aim_source(Precision::F32).unwrap()),
        ];
        for (key, source) in ours {
            let out = match std::process::Command::new(if cfg!(windows) { "python" } else { "python3" }).arg(&build).args(["--print-wgsl", key]).output() {
                Ok(o) if o.status.success() => o.stdout,
                Ok(o) => panic!("web/build.py --print-wgsl {key}: {}", String::from_utf8_lossy(&o.stderr)),
                Err(e) => {
                    eprintln!("no python3 ({e}): skipped");
                    return;
                }
            };
            // (line ends as the system and the checkout have them)
            let plain = |s: &str| s.replace('\r', "");
            assert!(plain(&String::from_utf8(out).unwrap()) == plain(&source), "the browser's {key} kernel differs from this crate's");
        }
    }

    /// Every kernel parses and validates (no GPU needed).
    #[test]
    fn kernels_validate() {
        for (p, pol) in PRECISIONS.iter().flat_map(|p| [(*p, false), (*p, true)]) {
            let src = shader_source(p, pol).unwrap();
            let module = naga::front::wgsl::parse_str(&src).unwrap_or_else(|e| panic!("{}: {}", p.name(), e.emit_to_string(&src)));
            naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
                .validate(&module)
                .unwrap_or_else(|e| panic!("{}: {e:?}", p.name()));
        }
        // the plaid passes
        for p in PRECISIONS {
            for (what, src) in [("reduce", reduce_source(width(p), false)), ("polarized reduce", reduce_source(width(p), true)), ("figures", figure_source(p).unwrap()), ("generate", gen_source(p).unwrap()), ("aim", aim_source(p).unwrap())] {
                let module = naga::front::wgsl::parse_str(&src).unwrap_or_else(|e| panic!("{what} {}: {}", p.name(), e.emit_to_string(&src)));
                naga::valid::Validator::new(naga::valid::ValidationFlags::all(), naga::valid::Capabilities::empty())
                    .validate(&module)
                    .unwrap_or_else(|e| panic!("{what} {}: {e:?}", p.name()));
            }
        }
        assert!(shader_source(Precision::F64, false).is_err());
    }
}

#[cfg(test)]
mod ops {
    use super::*;

    /// Run `op(a, b)` for each pair on the GPU in precision `p`; the kernel
    /// writes add, sub, mul, div, sqrt(a).
    pub fn run_ops(p: Precision, pairs: &[(f64, f64)]) -> Option<Vec<[(f64, f64); 5]>> {
        run_body(p, pairs, "    outp[5u * i] = r_store(r_add(a, b));\n    outp[5u * i + 1u] = r_store(r_sub(a, b));\n    outp[5u * i + 2u] = r_store(r_mul(a, b));\n    outp[5u * i + 3u] = r_store(r_div(a, b));\n    outp[5u * i + 4u] = r_store(r_sqrt(a));\n")
    }

    pub fn run_body(p: Precision, pairs: &[(f64, f64)], body: &str) -> Option<Vec<[(f64, f64); 5]>> {
        let g = gpu().ok()?;
        let src = format!(
            "{}\n{}\n{}",
            prelude(p).unwrap(),
            include_str!("wgsl/eft.wgsl"),
            r#"
struct Params { n_rays: u32, n_sys: u32, one: f32, row: u32 }
@group(0) @binding(0) var<uniform> U: Params;
@group(0) @binding(1) var<storage, read> inp: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> outp: array<vec4<f32>>;
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= U.n_rays) { return; }
    let a = r_load(inp[2u * i]);
    let b = r_load(inp[2u * i + 1u]);
BODY}
"#
        ).replace("BODY", body);
        let dev = &g.device;
        let pl = make_pipeline(g, "ops", &src, &[Bind::Uniform, Bind::Read, Bind::Write]).unwrap();
        let n = pairs.len();
        let inp: Vec<[f32; 4]> = pairs.iter().flat_map(|(a, b)| [words(p, *a), words(p, *b)]).collect();
        let mut params = vec![];
        for w in [n as u32, 0, 1.0f32.to_bits(), 0] {
            params.extend(w.to_le_bytes());
        }
        let pbuf = dev.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: &params, usage: wgpu::BufferUsages::UNIFORM });
        let ibuf = dev.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: None, contents: &f32s(&inp), usage: wgpu::BufferUsages::STORAGE });
        let size = (5 * 16 * n) as u64;
        let obuf = dev.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC, mapped_at_creation: false });
        let rbuf = dev.create_buffer(&wgpu::BufferDescriptor { label: None, size, usage: wgpu::BufferUsages::MAP_READ | wgpu::BufferUsages::COPY_DST, mapped_at_creation: false });
        let bg = dev.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &pl.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: pbuf.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: ibuf.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 2, resource: obuf.as_entire_binding() },
            ],
        });
        let mut enc = dev.create_command_encoder(&wgpu::CommandEncoderDescriptor { label: None });
        {
            let mut pass = enc.begin_compute_pass(&wgpu::ComputePassDescriptor { label: None, timestamp_writes: None });
            pass.set_pipeline(&pl);
            pass.set_bind_group(0, &bg, &[]);
            pass.dispatch_workgroups((n as u32).div_ceil(64), 1, 1);
        }
        enc.copy_buffer_to_buffer(&obuf, 0, &rbuf, 0, size);
        g.queue.submit([enc.finish()]);
        let bytes = read_back(g, &rbuf).unwrap();
        let fl: Vec<f32> = bytes.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
        Some((0..n).map(|i| std::array::from_fn(|j| unwords(&fl[(5 * i + j) * 4..(5 * i + j) * 4 + 4]))).collect())
    }

    /// Each operation of each GPU type against double-double. The first pair is
    /// the one that showed Mesa reassociating qf128 arithmetic before the kernels
    /// were marked `NoContraction`.
    #[test]
    fn gpu_arithmetic_matches_cpu() {
        use pt_core::hprec::Dd;
        let pairs = [(std::f64::consts::FRAC_PI_2, std::f64::consts::FRAC_1_PI), (std::f64::consts::PI, std::f64::consts::E), (100.0 / 3.0, 7.0 / 9.0), (2.0, 3.0), (1.0e-3 / 7.0, 123.456), (61.0, -44.0)];
        for p in PRECISIONS {
            let Some(got) = run_ops(p, &pairs) else {
                eprintln!("no GPU adapter: skipped");
                return;
            };
            for ((a, b), g) in pairs.iter().zip(&got) {
                let (a, b) = (Dd::from_f64(*a), Dd::from_f64(*b));
                let want = [a + b, a - b, a * b, a / b, a.sqrt()];
                for (j, (gw, w)) in g.iter().zip(want).enumerate() {
                    let e = ((Dd { hi: gw.0, lo: gw.1 } - w).approx() / w.approx()).abs();
                    // f32 division and square root on a GPU are not correctly rounded (WGSL allows 2.5 ulp)
                    let bound = if p == Precision::F32 { 8.0 * p.eps() } else { 64.0 * p.eps() };
                    assert!(e < bound, "{} op {j} on ({:e}, {:e}): relative error {e:e} ≥ {bound:e}", p.name(), a.hi, b.hi);
                }
            }
        }
    }
}
