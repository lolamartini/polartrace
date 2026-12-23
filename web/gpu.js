// Browser GPU experiment: trace_batch on WebGPU, in f32 only.
//
// A driver, not engine physics: the kernel is the native GPU backend's own WGSL (crates/pt-gpu/src/wgsl:
// the f32 prelude, eft.wgsl and trace.wgsl, with or without the polarization lines), which web/build.py
// joins exactly as pt_gpu::shader_source does and puts in front of this file as self.PT_GPU_WGSL.
// The rays come from the JavaScript engine (PTEngineJS.batch.plan: sources, aiming, one batch system per
// wavelength), this file packs them as pt_gpu::pack does, runs the kernel and reads the records back, and
// the engine builds the trace_batch response from them (PTEngineJS.batch.finish).
//
// Only f32: df64 and qf128 rest on error-free transformations that need every operation rounded as written.
// Natively the kernels go to Vulkan as SPIR-V marked NoContraction; WebGPU takes WGSL only, which has no
// way to forbid the driver from fusing a·b + c, so those kernels could lose their low words silently.
// probe() measures two_sum and two_prod on the device and reports what it finds; it enables nothing.
//
// It runs in the Script and Notebook workers (pt.gpu), where `await` is allowed; the page itself never loads it.
(function (root) {
  'use strict';
  // scalars per surface, polarization values per ray, meta words per surface, threads per workgroup (as pt-gpu)
  const SS = 48, PW = 41, MS = 11, WORKGROUP = 64;
  const KIND = { plane: 0, conic: 1, asphere: 2, poly: 3, biconic: 4, qcon: 5, mesh: 6 };
  const STOPS = ['ok', 'missed', 'vignetted', 'absorbed', 'evanescent'];
  const MAX_COEFFS = 12;
  const F = Math.fround, EPS = 5.960464477539063e-8;
  // aperture edges: 256 roundoffs of f32 (batch::edge_tolerance)
  const EDGE_TOL = Math.max(256 * EPS, 1e-9);
  // π/2, ln 2 and 2π as double-doubles (hprec::PIO2, LN2, TWO_PI)
  const PIO2 = [Math.PI / 2, 6.123233995736766e-17], LN2 = [Math.LN2, 2.3190468138462996e-17], TWO_PI = [2 * Math.PI, 2.4492935982947064e-16];
  // a double-double as one f32 (f32's Real::from_dd: each part rounded, then summed in f32)
  const fromDd = (d) => F(F(d[0]) + F(d[1]));
  const bits = (() => { const f = new Float32Array(1), u = new Uint32Array(f.buffer); return (x) => { f[0] = x; return u[0]; }; })();

  /** The systems as the kernel's two tables (pt_gpu::pack at f32): `sc` one 4-word entry a value (the f32 and three
   * zeros), `meta` the u32 words. Each system is a batch system of the JavaScript engine (batchSystem in engine.js). */
  function pack(systems) {
    const vals = [fromDd(PIO2), fromDd(LN2), fromDd(TWO_PI)];
    const meta = new Array(4 * systems.length).fill(0);
    systems.forEach((sys, j) => {
      meta[4 * j] = vals.length;
      meta[4 * j + 1] = meta.length;
      meta[4 * j + 2] = sys.surfaces.length;
      vals.push(sys.nAmbient, sys.nAmbientIm, sys.wl);
      // the coating layers go after the surfaces, the polynomial terms, Q-con coefficients and triangles after them
      let layerAt = vals.length + SS * sys.surfaces.length;
      let termAt = layerAt + sys.surfaces.reduce((a, s) => a + 3 * s.layers.length, 0);
      const meshAt = [];
      for (const s of sys.surfaces) {
        const v = new Array(SS).fill(0);
        for (let i = 0; i < 3; i++) v[i] = s.origin[i];
        for (let i = 0; i < 9; i++) v[3 + i] = s.rot[(i / 3) | 0][i % 3];
        // a mesh has no conic base (BatchSystem::new leaves it a plane)
        if (s.kind !== 'mesh') { v[12] = s.c; v[13] = s.k; }
        v[14] = s.nOut;
        const ap = s.ap, t = EDGE_TOL;
        let ak = 0, a0 = 0, a1 = 0;
        if (ap && ap.Circular) { ak = 1; a0 = ap.Circular.radius * ap.Circular.radius * (1 + t); }
        else if (ap && ap.Annular) { ak = 2; a0 = ap.Annular.outer * ap.Annular.outer * (1 + t); a1 = ap.Annular.inner * ap.Annular.inner * (1 - t); }
        else if (ap && ap.Rectangular) { ak = 3; a0 = ap.Rectangular.half_x * (1 + t); a1 = ap.Rectangular.half_y * (1 + t); }
        // (x/hx)² + (y/hy)² ≤ 1 + t, as (x/hx′)² + (y/hy′)² ≤ 1 with h′ = h√(1 + t)
        else if (ap && ap.Elliptical) { ak = 4; a0 = ap.Elliptical.half_x * Math.sqrt(1 + t); a1 = ap.Elliptical.half_y * Math.sqrt(1 + t); }
        v[15] = a0; v[16] = a1;
        if (s.kind === 'asphere') s.coeffs.slice(0, MAX_COEFFS).forEach((a, i) => { v[17 + i] = a; });
        else if (s.kind === 'biconic') { v[17] = s.c2; v[18] = s.k2; }
        else if (s.kind === 'qcon') v[17] = s.norm;
        v[29] = s.nOutIm;
        const g = s.grating;
        if (g) { v[30] = g.ratio; v[31] = g.tv[0]; v[32] = g.tv[1]; v[33] = g.tv[2]; v[34] = g.cosA; v[35] = g.sinA; v[36] = g.tPass; v[37] = g.tBlock; }
        if (s.grin) { for (let i = 0; i < 6; i++) v[38 + i] = s.grin[0][i]; v[44] = s.grin[1]; }
        if (s.taper) { v[45] = s.taper[0]; v[46] = s.taper[1]; v[47] = s.taper[2]; }
        for (const x of v) vals.push(x);
        const kind = KIND[s.kind];
        if (kind === undefined) throw new Error("the GPU path has no surface kind '" + s.kind + "'");
        let nTerms, termWords;
        if (s.kind === 'poly') { nTerms = s.terms.length; termWords = 3 * nTerms; }
        else if (s.kind === 'mesh') { nTerms = s.mesh.tris.length; termWords = 9 * nTerms; }
        else { nTerms = s.coeffs.length; termWords = s.kind === 'qcon' ? nTerms : 0; }
        const flags = (s.reflect ? 1 : 0) | (s.absorb ? 2 : 0) | (g ? 4 : 0) | (s.grin ? 8 : 0) | (s.taper ? 16 : 0);
        const m = [kind, nTerms, ak, flags, s.index, layerAt, s.layers.length, termAt, s.maxDeg, g ? g.order >>> 0 : 0, 0];
        if (s.kind === 'mesh') { m[8] = s.mesh.nodes.length; meshAt.push([meta.length, s.mesh]); }
        for (const x of m) meta.push(x);
        layerAt += 3 * s.layers.length;
        termAt += termWords;
      }
      // each mesh's BVH after the system's surfaces: boxes (f32 bits), start, len, left, right; then the triangles' ids
      for (const [at, mm] of meshAt) {
        meta[at + 10] = meta.length;
        for (const nd of mm.nodes) {
          for (const x of nd.lo.concat(nd.hi)) meta.push(bits(x));
          // an inner node: its children (start and len 0, as mesh::flat_nodes); a leaf: its triangles, no children
          meta.push(...(nd.left >= 0 ? [0, 0, nd.left, nd.right] : [nd.start, nd.len, 0xffffffff, 0xffffffff]));
        }
        for (const tr of mm.tris) meta.push(tr.id);
      }
      for (const s of sys.surfaces) for (const l of s.layers) vals.push(l[0], l[1], l[2]);
      for (const s of sys.surfaces) {
        if (s.kind === 'poly') for (const [i, jj, a] of s.terms) vals.push(i, jj, fromDd(a));
        else if (s.kind === 'qcon') for (const a of s.coeffs) vals.push(a);
        else if (s.kind === 'mesh') for (const tr of s.mesh.tris) vals.push(...tr.a, ...tr.b, ...tr.c);
      }
    });
    if (!meta.length) meta.push(0); // a binding cannot be empty
    const sc = new Float32Array(4 * vals.length);
    vals.forEach((x, i) => { sc[4 * i] = x; });
    return { sc, meta: Uint32Array.from(meta) };
  }

  /** Rays [{r, k}] with their system's index as the kernel reads them: 6 f32 each, and [system, 0] in the stop buffer. */
  function packRays(rays, sysOf) {
    const n = rays.length, rin = new Float32Array(6 * n), ids = new Uint32Array(2 * n);
    for (let i = 0; i < n; i++) {
      const r = rays[i];
      rin[6 * i] = r.r[0]; rin[6 * i + 1] = r.r[1]; rin[6 * i + 2] = r.r[2];
      rin[6 * i + 3] = r.k[0]; rin[6 * i + 4] = r.k[1]; rin[6 * i + 5] = r.k[2];
      ids[2 * i] = sysOf(i);
    }
    return { rin, ids };
  }

  /** The read-back (rout: 7 f32 a ray, sout: stop code and surface, pout: PW f32 a ray or none) as the records
   * batchTrace gives (values as [hi, lo] double-doubles), for rays `from` … `from + n − 1` into `out`. */
  function unpack(rout, sout, pout, n, out, from) {
    const v = (x) => [x, 0];
    for (let i = 0; i < n; i++) {
      const b = 7 * i, code = sout[2 * i];
      const rec = { stop: STOPS[code] || 'absorbed', at: sout[2 * i + 1], r: [v(rout[b]), v(rout[b + 1]), v(rout[b + 2])], k: [v(rout[b + 3]), v(rout[b + 4]), v(rout[b + 5])], opl: v(rout[b + 6]) };
      if (pout) {
        const p = PW * i, pv = (j) => [pout[p + j], 0], v3 = (a) => [pv(a), pv(a + 1), pv(a + 2)], prt = [], q = [];
        for (let j = 0; j < 9; j++) { prt.push([pv(2 * j), pv(2 * j + 1)]); q.push(pv(18 + j)); }
        rec.pol = { prt, q, flux: pv(27), s_in: v3(28), p_in: v3(31), s_out: v3(34), p_out: v3(37), hit: pout[p + 40] > 0.5 };
      }
      out[from + i] = rec;
    }
  }

  // ───────── the device ─────────
  let devP = null;
  const kernels = () => root.PT_GPU_WGSL || null;
  function noGpu() {
    if (typeof navigator === 'undefined' || !navigator.gpu) {
      return 'WebGPU is not available here: ' + (root.isSecureContext === false ? 'the page is not a secure context (open it from a file, localhost or https).'
        : 'this browser has none or it is switched off (Chrome or Edge 113 or later; on Linux start Chrome with --enable-unsafe-webgpu).');
    }
    return null;
  }
  async function open() {
    const why = noGpu();
    if (why) throw new Error(why);
    if (!devP) {
      devP = (async () => {
        const t0 = performance.now();
        const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
        if (!adapter) throw new Error('WebGPU is on, but the browser offers no GPU adapter (check chrome://gpu: the GPU may be blocklisted).');
        const L = adapter.limits, ts = adapter.features.has('timestamp-query');
        const want = {};
        for (const k of ['maxStorageBufferBindingSize', 'maxBufferSize', 'maxComputeWorkgroupsPerDimension', 'maxStorageBuffersPerShaderStage']) want[k] = L[k];
        const device = await adapter.requestDevice({ requiredFeatures: ts ? ['timestamp-query'] : [], requiredLimits: want });
        device.lost.then(() => { devP = null; });
        const ai = adapter.info || {};
        const limits = { maxStorageBufferBindingSize: device.limits.maxStorageBufferBindingSize, maxBufferSize: device.limits.maxBufferSize,
          maxComputeWorkgroupsPerDimension: device.limits.maxComputeWorkgroupsPerDimension, maxStorageBuffersPerShaderStage: device.limits.maxStorageBuffersPerShaderStage,
          maxComputeInvocationsPerWorkgroup: device.limits.maxComputeInvocationsPerWorkgroup };
        const info = { api: 'webgpu', vendor: ai.vendor || '', architecture: ai.architecture || '', device: ai.device || '', description: ai.description || '',
          fallback: !!(ai.isFallbackAdapter || adapter.isFallbackAdapter), timestamp_query: ts, limits, precisions: ['f32'],
          max_buffer_mb: Math.min(limits.maxStorageBufferBindingSize, limits.maxBufferSize) / 1048576 };
        return { adapter, device, info, pipelines: {}, ms_open: performance.now() - t0 };
      })();
      devP.catch(() => { devP = null; });
    }
    return devP;
  }
  // the kernel's bind group 0: params uniform, scalars, meta, rays in (read); rays out, stops, polarization (read-write)
  const TRACE_BINDS = ['uniform', 'read-only-storage', 'read-only-storage', 'read-only-storage', 'storage', 'storage', 'storage'];
  async function compile(D, key, code, binds) {
    if (D.pipelines[key]) return [D.pipelines[key], 0];
    const t0 = performance.now(), device = D.device;
    device.pushErrorScope('validation');
    const module = device.createShaderModule({ label: key, code });
    const bgl = device.createBindGroupLayout({ entries: binds.map((type, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } })) });
    let pl;
    try {
      pl = await device.createComputePipelineAsync({ label: key, layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }), compute: { module, entryPoint: 'main' } });
    } catch (e) {
      const ci = module.getCompilationInfo ? await module.getCompilationInfo() : null;
      const msgs = ci ? ci.messages.filter((m) => m.type === 'error').slice(0, 5).map((m) => m.lineNum + ':' + m.linePos + ' ' + m.message).join('\n') : '';
      await device.popErrorScope();
      throw new Error('the ' + key + ' kernel did not compile: ' + e.message + (msgs ? '\n' + msgs : ''));
    }
    const err = await device.popErrorScope();
    if (err) throw new Error('the ' + key + ' kernel did not compile: ' + err.message);
    D.pipelines[key] = { pl, bgl };
    return [D.pipelines[key], performance.now() - t0];
  }

  /** The adapter in use: vendor, architecture, limits, timestamp queries (or an error with the reason). */
  async function info() { return (await open()).info; }

  /** Rays per launch: what the largest buffer holds (the staging buffer holds all the outputs), as pt-gpu. */
  function chunkRays(D, pol) {
    const perRay = 4 * 7 + 8 + (pol ? 4 * PW : 0), max = Math.min(D.info.limits.maxStorageBufferBindingSize, D.info.limits.maxBufferSize);
    return Math.max(1, Math.min(Math.floor(max / Math.max(perRay, 24)), 1 << 22));
  }

  /** Copy part of a buffer back to the CPU (one mapping). */
  async function readBack(device, src, size) {
    const st = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const enc = device.createCommandEncoder();
    enc.copyBufferToBuffer(src, 0, st, 0, size);
    device.queue.submit([enc.finish()]);
    await st.mapAsync(GPUMapMode.READ);
    const out = st.getMappedRange().slice(0);
    st.unmap(); st.destroy();
    return out;
  }
  const size16 = (b) => Math.max(16, Math.ceil(b / 16) * 16);

  /**
   * trace_batch on the GPU in f32: the same request and the same response as the engine's trace_batch, with
   * backend "gpu", `device` (the adapter, its limits) and `gpu_timing` (ms: open and compile once, then pack, upload,
   * kernel (submit to done; kernel_gpu from timestamp queries where the adapter has them), download, unpack,
   * launches). `check: true` compares with the CPU in dd, as trace_batch does, and lists the rays whose fate differs.
   * opts: { cpu: true } also traces on the CPU in f32 (the JavaScript engine) and compares; { chunk: n } caps the
   * rays per launch (to try the splitting).
   */
  async function traceBatch(request, opts) {
    opts = opts || {};
    const E = root.PTEngineJS;
    if (!E || !E.batch) throw new Error('the GPU path needs the JavaScript engine (PTEngineJS) in the same worker');
    const req = JSON.parse(JSON.stringify(request));
    req.backend = 'gpu';
    if (req.precision === undefined) req.precision = 'f32';
    const plan = E.batch.plan(req);
    const K = kernels();
    if (!K) throw new Error('this build has no WebGPU kernel (web/build.py embeds it)');
    const D = await open(), device = D.device;
    const [P, msCompile] = await compile(D, plan.polar ? 'f32 polarization' : 'f32', plan.polar ? K.pol : K.geo, TRACE_BINDS);
    const T = { open: D.ms_open, compile: msCompile, pack: 0, upload: 0, kernel: 0, kernel_gpu: D.info.timestamp_query ? 0 : null, download: 0, unpack: 0, launches: 0 };
    D.ms_open = 0;
    // every job (one system per wavelength) in one table; each ray looks up its system
    let t = performance.now();
    const { sc, meta } = pack(plan.jobs.map((j) => j.bsys));
    const flat = [], sysOf = [], starts = [];
    plan.jobs.forEach((job, j) => { starts.push(flat.length); for (const r of job.rays) { flat.push(r); sysOf.push(j); } });
    T.pack += performance.now() - t;
    t = performance.now();
    const storage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const mk = (data, usage) => { const b = device.createBuffer({ size: size16(data.byteLength), usage }); device.queue.writeBuffer(b, 0, data); return b; };
    const scBuf = mk(sc, storage), metaBuf = mk(meta, storage);
    T.upload += performance.now() - t;
    const N = flat.length, chunk = Math.max(1, Math.min(opts.chunk > 0 ? opts.chunk | 0 : Infinity, chunkRays(D, plan.polar)));
    // lean: a summary without the check goes straight from the read-back arrays to the answer, with no record per
    // ray (building them costs more than the kernel on a fast GPU); opts.records: true forces the records
    const lean = !opts.records && plan.output === 'summary' && !plan.check, views = [];
    const recs = new Array(N), maxWg = D.info.limits.maxComputeWorkgroupsPerDimension;
    const qs = D.info.timestamp_query ? device.createQuerySet({ type: 'timestamp', count: 2 }) : null;
    const qBuf = qs ? device.createBuffer({ size: 16, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC }) : null;
    const tGpu0 = performance.now();
    for (let from = 0; from < N; from += chunk) {
      const n = Math.min(chunk, N - from);
      t = performance.now();
      const { rin, ids } = packRays(flat.slice(from, from + n), (i) => sysOf[from + i]);
      T.pack += performance.now() - t;
      t = performance.now();
      const groups = Math.ceil(n / WORKGROUP), gx = Math.min(groups, Math.max(1, maxWg)), gy = Math.ceil(groups / gx);
      const params = new Uint32Array([n, plan.jobs.length, 0, gx * WORKGROUP]);
      new Float32Array(params.buffer, 8, 1)[0] = 1;
      const [ob, sb, pb] = [4 * 7 * n, 8 * n, plan.polar ? 4 * PW * n : 0];
      const pBuf = mk(params, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), rinBuf = mk(rin, storage);
      const rout = device.createBuffer({ size: size16(ob), usage: storage }), sout = mk(ids, storage), pout = device.createBuffer({ size: size16(pb), usage: storage });
      const stage = device.createBuffer({ size: size16(ob) + size16(sb) + size16(pb), usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const bg = device.createBindGroup({ layout: P.bgl, entries: [pBuf, scBuf, metaBuf, rinBuf, rout, sout, pout].map((buffer, binding) => ({ binding, resource: { buffer } })) });
      T.upload += performance.now() - t;
      t = performance.now();
      let enc = device.createCommandEncoder();
      const pass = enc.beginComputePass(qs ? { timestampWrites: { querySet: qs, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 } } : {});
      pass.setPipeline(P.pl); pass.setBindGroup(0, bg); pass.dispatchWorkgroups(gx, gy, 1); pass.end();
      if (qs) enc.resolveQuerySet(qs, 0, 2, qBuf, 0);
      device.queue.submit([enc.finish()]);
      await device.queue.onSubmittedWorkDone();
      T.kernel += performance.now() - t;
      t = performance.now();
      enc = device.createCommandEncoder();
      enc.copyBufferToBuffer(rout, 0, stage, 0, size16(ob));
      enc.copyBufferToBuffer(sout, 0, stage, size16(ob), size16(sb));
      if (pb) enc.copyBufferToBuffer(pout, 0, stage, size16(ob) + size16(sb), size16(pb));
      device.queue.submit([enc.finish()]);
      await stage.mapAsync(GPUMapMode.READ);
      const bytes = stage.getMappedRange().slice(0);
      stage.unmap();
      T.download += performance.now() - t;
      if (qs) {
        const tsb = new BigUint64Array(await readBack(device, qBuf, 16));
        if (tsb[1] > tsb[0]) T.kernel_gpu += Number(tsb[1] - tsb[0]) / 1e6;
      }
      const view = { from, n, rout: new Float32Array(bytes, 0, 7 * n), sout: new Uint32Array(bytes, size16(ob), 2 * n), pout: pb ? new Float32Array(bytes, size16(ob) + size16(sb), PW * n) : null };
      if (lean) views.push(view);
      else {
        t = performance.now();
        unpack(view.rout, view.sout, view.pout, n, recs, from);
        T.unpack += performance.now() - t;
      }
      T.launches++;
      for (const b of [pBuf, rinBuf, rout, sout, pout, stage]) b.destroy();
    }
    const msWall = performance.now() - tGpu0;
    scBuf.destroy(); metaBuf.destroy();
    if (qs) { qs.destroy(); qBuf.destroy(); }
    let res;
    if (lean) {
      t = performance.now();
      let msFig;
      [res, msFig] = summarize(plan, views, starts, E);
      // the polarization figures are not in `ms`, as on the CPU (trace_batch's ms is the tracing)
      T.figures = msFig;
      T.unpack += performance.now() - t - msFig;
      // the records only for the CPU comparison, outside the timing
      if (opts.cpu) for (const v of views) unpack(v.rout, v.sout, v.pout, v.n, recs, v.from);
    }
    const outs = plan.jobs.map((job, j) => recs.slice(starts[j], starts[j] + job.rays.length));
    const ms = T.pack + T.upload + T.kernel + T.download + T.unpack;
    if (lean) Object.assign(res, { ms, rays_per_s: ms > 0 ? N / (ms / 1e3) : 0 });
    else res = E.batch.finish(plan, outs, ms);
    res.records = !lean;
    for (const k of Object.keys(T)) if (typeof T[k] === 'number') T[k] = +T[k].toFixed(3);
    T.chunk_rays = chunk;
    T.wall = +msWall.toFixed(3);
    res.backend = 'gpu';
    res.device = D.info;
    res.gpu_timing = T;
    res.rays_per_s = ms > 0 ? N / (ms / 1e3) : 0;
    // the kernel alone (timestamp queries where the adapter has them): what the GPU could give without the copies and records
    const kt = T.kernel_gpu > 0 ? T.kernel_gpu : T.kernel;
    res.rays_per_s_kernel = kt > 0 ? N / (kt / 1e3) : 0;
    // rays whose fate differs from a reference, and whether each grazes an aperture edge
    const fates = (ref) => {
      const list = [];
      plan.jobs.forEach((job, j) => job.idx.forEach((i, m) => {
        const g = outs[j][m], w = ref[j][m];
        if (g.stop !== w.stop && list.length < 50) list.push({ ray: i, gpu: g.stop, gpu_at: g.at, ref: w.stop, ref_at: w.at, grazing: grazes(plan, j, job.rays[m]) });
      }));
      return list;
    };
    if (plan.check) res.check.fates = fates(plan.jobs.map((job, j) => plan.cpu(j, 'dd')));
    if (opts.cpu) {
      const t1 = performance.now(), cpu = plan.jobs.map((job, j) => plan.cpu(j, 'f32')), msCpu = performance.now() - t1;
      const c = compare(outs, cpu);
      res.cpu = Object.assign({ precision: 'f32', ms: msCpu, rays_per_s: msCpu > 0 ? N / (msCpu / 1e3) : 0, speedup: ms > 0 ? msCpu / ms : null }, c, { fates: fates(cpu) });
    }
    return res;
  }
  /** trace_batch's summary (counts, spots, polarization means) straight from the read-back arrays, summed in the
   * order traceBatchFinish sums them, so it gives the same numbers without a record per ray. */
  function summarize(plan, views, starts, E) {
    const { srs, wls, jobs, A, polar } = plan, n = srs.length, pos = new Int32Array(n);
    jobs.forEach((job, j) => job.idx.forEach((i, m) => { pos[i] = starts[j] + m; }));
    // flat ray index → its chunk and place there
    const vOf = new Int32Array(n);
    views.forEach((v, k) => vOf.fill(k, v.from, v.from + v.n));
    const at = (f) => { const v = views[vOf[f]]; return [v, f - v.from]; };
    const counts = { ok: 0, missed: 0, vignetted: 0, absorbed: 0, evanescent: 0 };
    const nFields = srs.reduce((m, b) => Math.max(m, b.field + 1), 0), groups = new Map();
    const figs = [];
    let msFig = 0;
    for (let i = 0; i < n; i++) {
      const [v, q] = at(pos[i]), stop = STOPS[v.sout[2 * q]] || 'absorbed';
      counts[stop]++;
      if (stop !== 'ok') continue;
      const key = srs[i].field * wls.length + wls.indexOf(srs[i].wl);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push([v.rout[7 * q], v.rout[7 * q + 1]]);
      if (polar && v.pout && v.pout[PW * q + 40] > 0.5) {
        const p = v.pout, b = PW * q, s3 = (a) => [p[b + a], p[b + a + 1], p[b + a + 2]];
        const basis = (sv, pv) => ({ s: sv, p: pv, k: E.batch.cross(sv, pv) });
        const pe = { prt: [0, 1, 2].map((r) => [0, 1, 2].map((c) => [p[b + 2 * (3 * r + c)], p[b + 2 * (3 * r + c) + 1]])), q: [0, 1, 2].map((r) => [0, 1, 2].map((c) => p[b + 18 + 3 * r + c])),
          first: basis(s3(28), s3(31)), last: basis(s3(34), s3(37)), flux: p[b + 27], kEnd: [v.rout[7 * q + 3], v.rout[7 * q + 4], v.rout[7 * q + 5]] };
        const t0 = performance.now();
        figs.push(E.batch.figure(pe, srs[i].k));
        msFig += performance.now() - t0;
      }
    }
    const spots = [];
    for (let fi = 0; fi < nFields; fi++) wls.forEach((wl, wi) => {
      const pts = groups.get(fi * wls.length + wi);
      if (!pts) return;
      const m = pts.length; let cx = 0, cy = 0;
      for (const p of pts) { cx += p[0] / m; cy += p[1] / m; }
      const rms = Math.sqrt(pts.reduce((a, p) => a + (p[0] - cx) ** 2 + (p[1] - cy) ** 2, 0) / m);
      spots.push({ field_index: fi, wl, wl_index: wi, rays: m, centroid: [cx, cy], rms });
    });
    const res = { backend: plan.backend, precision: A.name, unit_roundoff: A.EPS, n, counts, spots, ms: 0, ms_rays: plan.msRays, rays_per_s: 0 };
    if (polar) {
      const k = Math.max(figs.length, 1), rets = figs.map((f) => f[0]).filter((x) => Number.isFinite(x));
      res.polarization = { rays: figs.length, transmission_mean: figs.reduce((a, f) => a + f[3], 0) / k, diattenuation_mean: figs.reduce((a, f) => a + f[1], 0) / k,
        retardance_rms_deg: Math.sqrt(rets.reduce((a, x) => a + x * x, 0) / Math.max(rets.length, 1)) };
    }
    return [res, msFig];
  }
  // the largest deviations between two traces of the same rays (per job, records as batchTrace gives)
  function compare(a, b) {
    const d = (x, y) => Math.abs((x[0] - y[0]) + (x[1] - y[1]));
    let dr = 0, dk = 0, dopl = 0, dprt = 0, dflux = 0, both = 0, differ = 0;
    a.forEach((ga, j) => ga.forEach((g, m) => {
      const w = b[j][m];
      if (g.stop !== w.stop) { differ++; return; }
      if (g.stop !== 'ok') return;
      both++;
      for (let i = 0; i < 3; i++) { dr = Math.max(dr, d(g.r[i], w.r[i])); dk = Math.max(dk, d(g.k[i], w.k[i])); }
      dopl = Math.max(dopl, d(g.opl, w.opl));
      if (g.pol && w.pol) {
        for (let i = 0; i < 9; i++) dprt = Math.max(dprt, d(g.pol.prt[i][0], w.pol.prt[i][0]), d(g.pol.prt[i][1], w.pol.prt[i][1]));
        dflux = Math.max(dflux, d(g.pol.flux, w.pol.flux));
      }
    }));
    const o = { rays_compared: both, fates_differ: differ, max_dr_mm: dr, max_dk: dk, max_dopl_mm: dopl };
    if (a.length && a[0].length && a[0][0].pol) { o.max_dprt = dprt; o.max_dflux = dflux; }
    return o;
  }
  // a ray grazes an aperture edge if every aperture 10⁻⁴ (relative) larger or smaller changes its fate in dd
  function scaleAp(ap, f) {
    if (!ap || ap === 'None') return ap;
    if (ap.Circular) return { Circular: { radius: ap.Circular.radius * f } };
    if (ap.Annular) return { Annular: { inner: ap.Annular.inner / f, outer: ap.Annular.outer * f } };
    if (ap.Rectangular) return { Rectangular: { half_x: ap.Rectangular.half_x * f, half_y: ap.Rectangular.half_y * f } };
    if (ap.Elliptical) return { Elliptical: { half_x: ap.Elliptical.half_x * f, half_y: ap.Elliptical.half_y * f } };
    return ap;
  }
  function grazes(plan, j, ray) {
    const b = plan.jobs[j].bsys;
    const fate = (f) => plan.trace(Object.assign({}, b, { surfaces: b.surfaces.map((s) => Object.assign({}, s, { ap: scaleAp(s.ap, f) })) }), [ray], 'dd')[0].stop;
    return fate(1 + 1e-4) !== fate(1 - 1e-4);
  }

  /**
   * Whether this device rounds two_sum and two_prod (eft.wgsl) as written, as the df64 and qf128 kernels need:
   * `pairs` random f32 pairs over a wide range of sizes, each result compared with the exact one (in f64).
   * It reports only; the browser path stays f32 whatever it finds.
   */
  async function probe(pairs) {
    const n = Math.max(64, Math.min(pairs | 0 || 65536, 1 << 20));
    const K = kernels();
    if (!K) throw new Error('this build has no WebGPU kernel (web/build.py embeds it)');
    const D = await open(), device = D.device;
    const src = K.prelude + '\n' + K.eft + '\n' + [
      'struct Params { n_rays: u32, n_sys: u32, one: f32, row: u32 }',
      '@group(0) @binding(0) var<uniform> U: Params;',
      '@group(0) @binding(1) var<storage, read> inp: array<vec2<f32>>;',
      '@group(0) @binding(2) var<storage, read_write> outp: array<vec4<f32>>;',
      '@compute @workgroup_size(64)',
      'fn main(@builtin(global_invocation_id) gid: vec3<u32>) {',
      '    let i = gid.x + gid.y * U.row;',
      '    if (i >= U.n_rays) { return; }',
      '    let a = inp[i].x;',
      '    let b = inp[i].y;',
      '    outp[i] = vec4<f32>(two_sum(a, b), two_prod(a, b));',
      '}'].join('\n');
    const [P] = await compile(D, 'eft probe', src, ['uniform', 'read-only-storage', 'storage']);
    // random f32 pairs: signs, mantissas and exponents spread over ±2⁴⁰ apart, sums of nearly cancelling pairs among them
    let seed = 12345;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
    const inp = new Float32Array(2 * n);
    for (let i = 0; i < n; i++) {
      const a = F((rnd() * 2 - 1) * Math.pow(2, Math.floor(rnd() * 40 - 20)));
      const b = i % 4 === 0 ? F(-a * (1 + (rnd() - 0.5) * 1e-5)) : F((rnd() * 2 - 1) * Math.pow(2, Math.floor(rnd() * 40 - 20)));
      inp[2 * i] = a; inp[2 * i + 1] = b;
    }
    const groups = Math.ceil(n / 64), gx = Math.min(groups, D.info.limits.maxComputeWorkgroupsPerDimension), gy = Math.ceil(groups / gx);
    const params = new Uint32Array([n, 0, 0, gx * 64]);
    new Float32Array(params.buffer, 8, 1)[0] = 1;
    const usage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    const mk = (data, u) => { const b = device.createBuffer({ size: size16(data.byteLength), usage: u }); device.queue.writeBuffer(b, 0, data); return b; };
    const pBuf = mk(params, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST), iBuf = mk(inp, usage), oBuf = device.createBuffer({ size: 16 * n, usage });
    const enc = device.createCommandEncoder(), pass = enc.beginComputePass();
    pass.setPipeline(P.pl);
    pass.setBindGroup(0, device.createBindGroup({ layout: P.bgl, entries: [pBuf, iBuf, oBuf].map((buffer, binding) => ({ binding, resource: { buffer } })) }));
    pass.dispatchWorkgroups(gx, gy, 1); pass.end();
    device.queue.submit([enc.finish()]);
    const o = new Float32Array(await readBack(device, oBuf, 16 * n));
    for (const b of [pBuf, iBuf, oBuf]) b.destroy();
    let sumBad = 0, prodBad = 0, sumHi = 0, prodHi = 0, finite = 0;
    const examples = [];
    for (let i = 0; i < n; i++) {
      const a = inp[2 * i], b = inp[2 * i + 1], s = o[4 * i], e = o[4 * i + 1], p = o[4 * i + 2], q = o[4 * i + 3];
      // a + b and a·b of two f32 are exact in f64 here (exponents within 2⁴⁰ of each other, 24-bit mantissas)
      const sum = a + b, prod = a * b;
      if (!Number.isFinite(prod) || !Number.isFinite(sum)) continue;
      finite++;
      if (s !== F(sum)) sumHi++;
      if (p !== F(prod)) prodHi++;
      if (s + e !== sum) { sumBad++; if (examples.length < 4) examples.push({ op: 'two_sum', a, b, s, e, exact_error: sum - s }); }
      if (p + q !== prod) { prodBad++; if (examples.length < 8) examples.push({ op: 'two_prod', a, b, p, e: q, exact_error: prod - p }); }
    }
    const exact = sumBad === 0 && prodBad === 0;
    return { pairs: finite, two_sum_inexact: sumBad, two_prod_inexact: prodBad, leading_word_wrong: sumHi + prodHi, exact, device: D.info,
      verdict: exact ? 'two_sum and two_prod were exact on every pair: this device and driver did not fuse or reorder them here (a test, not a guarantee; the browser path stays f32)'
        : 'two_sum or two_prod lost their error terms on this device: the df64 and qf128 kernels would not be exact here', examples };
  }

  const api = { traceBatch, info, probe, pack, packRays, unpack, compare, available: () => noGpu() === null };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PTGpu = api;
})(typeof self !== 'undefined' ? self : this);
