//! The binary ray file (`.ptrays`) that `trace_batch` writes when its rays do not fit the
//! response (`output: "file"`), and that `parse_rays` reads back with `path`.
//!
//! Little-endian. A 64-byte header, then one fixed-length record per ray in trace order:
//!
//! | header bytes | |
//! |---|---|
//! | 0–7 | the text `PTRAYS1` and a zero byte |
//! | 8–11 | u32 header length (64) |
//! | 12–15 | u32 record length (80, plus 24 with polarization figures, plus 56 with low words) |
//! | 16–23 | u64 number of rays |
//! | 24–27 | u32 flags: 1 = polarization figures, 2 = low words |
//! | 28–31 | u32 precision: 0 f32, 1 df64, 2 f64, 3 qf128, 4 dd |
//! | 32–63 | zero |
//!
//! | record | |
//! |---|---|
//! | 8 × f64 | x, y, z (mm), direction kx, ky, kz, optical path (mm), wavelength (µm) |
//! | 4 × u32 | status (0 ok, 1 missed, 2 vignetted, 3 absorbed, 4 evanescent), surface row where it stopped, field index, wavelength index |
//! | 3 × f64, flag 1 | transmission, diattenuation, retardance (deg); NaN for a ray without them |
//! | 7 × f64, flag 2 | what to add to x, y, z, kx, ky, kz and the optical path for the full qf128 or dd value |
// (the WebAssembly build has no files: it keeps only the refusal)
#![cfg_attr(target_arch = "wasm32", allow(dead_code, unused_imports))]
use serde_json::{json, Value};

pub(crate) const MAGIC: &[u8; 8] = b"PTRAYS1\0";
pub(crate) const HEADER: usize = 64;
pub(crate) const FLAG_POL: u32 = 1;
pub(crate) const FLAG_LO: u32 = 2;

pub(crate) fn record_len(flags: u32) -> usize {
    80 + if flags & FLAG_POL != 0 { 24 } else { 0 } + if flags & FLAG_LO != 0 { 56 } else { 0 }
}

/// One ray of the file.
pub(crate) struct Record {
    /// x, y, z, kx, ky, kz, optical path, wavelength.
    pub v: [f64; 8],
    pub status: u32,
    pub at: u32,
    pub field: u32,
    pub wl_index: u32,
    pub pol: [f64; 3],
    pub lo: [f64; 7],
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) use native::*;

#[cfg(not(target_arch = "wasm32"))]
mod native {
    use super::*;
    use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
    use std::path::{Path, PathBuf};

    pub(crate) struct Writer {
        file: BufWriter<std::fs::File>,
        pub path: PathBuf,
        flags: u32,
        pub count: u64,
    }

    /// Where a spilled trace goes: `path` (a file, or a directory to put one in), else the
    /// system's temporary directory.
    pub(crate) fn spill_path(given: Option<&str>) -> Result<PathBuf, String> {
        static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let name = || {
            let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
            format!("trace_batch-{}-{t}-{}.ptrays", std::process::id(), SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed))
        };
        match given {
            Some(p) if Path::new(p).is_dir() => Ok(Path::new(p).join(name())),
            Some(p) => Ok(PathBuf::from(p)),
            None => {
                let dir = std::env::temp_dir().join("polartrace");
                std::fs::create_dir_all(&dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
                Ok(dir.join(name()))
            }
        }
    }

    impl Writer {
        pub fn create(path: &Path, flags: u32, precision: u32) -> Result<Writer, String> {
            let f = std::fs::File::create(path).map_err(|e| format!("could not create the ray file {}: {e}", path.display()))?;
            let mut file = BufWriter::with_capacity(1 << 20, f);
            let mut h = [0u8; HEADER];
            h[..8].copy_from_slice(MAGIC);
            h[8..12].copy_from_slice(&(HEADER as u32).to_le_bytes());
            h[12..16].copy_from_slice(&(record_len(flags) as u32).to_le_bytes());
            h[24..28].copy_from_slice(&flags.to_le_bytes());
            h[28..32].copy_from_slice(&precision.to_le_bytes());
            let path = path.to_path_buf();
            file.write_all(&h).map_err(|e| format!("could not write the ray file {}: {e}", path.display()))?;
            Ok(Writer { file, path, flags, count: 0 })
        }
        fn fail(&self, e: std::io::Error) -> String {
            // a partial file is of no use
            let _ = std::fs::remove_file(&self.path);
            format!("could not write the ray file {} after {} rays ({e}); the partial file was removed", self.path.display(), self.count)
        }
        pub fn write(&mut self, r: &Record) -> Result<(), String> {
            let mut b = [0u8; 160];
            let mut at = 0;
            let mut put = |bytes: &[u8]| {
                b[at..at + bytes.len()].copy_from_slice(bytes);
                at += bytes.len();
            };
            r.v.iter().for_each(|x| put(&x.to_le_bytes()));
            [r.status, r.at, r.field, r.wl_index].iter().for_each(|x| put(&x.to_le_bytes()));
            if self.flags & FLAG_POL != 0 {
                r.pol.iter().for_each(|x| put(&x.to_le_bytes()));
            }
            if self.flags & FLAG_LO != 0 {
                r.lo.iter().for_each(|x| put(&x.to_le_bytes()));
            }
            self.file.write_all(&b[..at]).map_err(|e| self.fail(e))?;
            self.count += 1;
            Ok(())
        }
        /// Write the ray count into the header and close the file: its size in bytes.
        pub fn finish(mut self) -> Result<u64, String> {
            let done = (|| {
                self.file.flush()?;
                let f = self.file.get_mut();
                f.seek(SeekFrom::Start(16))?;
                f.write_all(&self.count.to_le_bytes())?;
                f.sync_all()?;
                f.metadata().map(|m| m.len())
            })();
            done.map_err(|e| self.fail(e))
        }
    }

    /// `parse_rays` with `path`: a `.ptrays` file (`offset`, `limit` rays of it), or a text ray file.
    pub(crate) fn parse_path(req: &Value) -> Result<Value, String> {
        let path = req["path"].as_str().ok_or("path must be a file name")?;
        let mut f = std::fs::File::open(path).map_err(|e| format!("could not open {path}: {e}"))?;
        let size = f.metadata().map_err(|e| format!("could not read {path}: {e}"))?.len();
        let budget = crate::mem::Budget::of(req)?;
        let mut h = [0u8; HEADER];
        let is_binary = size >= HEADER as u64 && f.read_exact(&mut h).is_ok() && &h[..8] == MAGIC;
        if !is_binary {
            // a text ray file: its rays as JSON take about ten times its size
            if size.saturating_mul(10) > budget.bytes {
                return Err(format!("{path} is {} MB of text, too large to parse here ({})", crate::mem::Budget::mb(size), budget.describe()));
            }
            let text = std::fs::read_to_string(path).map_err(|e| format!("could not read {path}: {e}"))?;
            return crate::luminaire::parse_rays(&text);
        }
        let u32_at = |i: usize| u32::from_le_bytes([h[i], h[i + 1], h[i + 2], h[i + 3]]);
        let (hl, rl, flags) = (u32_at(8) as u64, u32_at(12) as usize, u32_at(24));
        let total = u64::from_le_bytes(h[16..24].try_into().expect("8 bytes"));
        if hl < HEADER as u64 || rl < record_len(flags) || size < hl + total.saturating_mul(rl as u64) {
            return Err(format!("{path} is not a complete .ptrays file (header {hl} bytes, {total} records of {rl} bytes, file {size} bytes)"));
        }
        let offset = req.get("offset").and_then(|v| v.as_u64()).unwrap_or(0).min(total);
        // about 400 bytes a ray as JSON
        let fit = (budget.bytes / 400).max(1);
        let limit = match req.get("limit").and_then(|v| v.as_u64()) {
            Some(l) if l > fit => return Err(format!("limit {l}: only about {fit} rays fit in memory as JSON ({}); read the file in parts with offset and limit, or directly (polartrace.read_rays in Python)", budget.describe())),
            Some(l) => l,
            None => 100_000.min(fit),
        };
        let n = limit.min(total - offset);
        f.seek(SeekFrom::Start(hl + offset * rl as u64)).map_err(|e| format!("could not read {path}: {e}"))?;
        let mut r = std::io::BufReader::with_capacity(1 << 20, f);
        let mut rec = vec![0u8; rl];
        let mut rays = Vec::with_capacity(n as usize);
        let mut status = [0u64; 5];
        for _ in 0..n {
            r.read_exact(&mut rec).map_err(|e| format!("could not read {path}: {e}"))?;
            let fv = |i: usize| f64::from_le_bytes(rec[8 * i..8 * i + 8].try_into().expect("8 bytes"));
            let st = u32::from_le_bytes(rec[64..68].try_into().expect("4 bytes")).min(4);
            status[st as usize] += 1;
            if st != 0 {
                continue;
            }
            let power = if flags & FLAG_POL != 0 { Some(fv(10)).filter(|x| x.is_finite()).unwrap_or(1.0) } else { 1.0 };
            rays.push(json!([fv(0), fv(1), fv(2), fv(3), fv(4), fv(5), power, fv(7)]));
        }
        let next = offset + n;
        Ok(json!({
            "format": "ptrays", "total": total, "offset": offset, "read": n, "next_offset": if next < total { json!(next) } else { Value::Null },
            "count": rays.len(), "rays": rays,
            "counts": {"ok": status[0], "missed": status[1], "vignetted": status[2], "absorbed": status[3], "evanescent": status[4]},
            "polarization": flags & FLAG_POL != 0, "low_words": flags & FLAG_LO != 0,
        }))
    }
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn parse_path(_: &Value) -> Result<Value, String> {
    Err("this build of the engine cannot read files: give the ray file's contents as text".into())
}
