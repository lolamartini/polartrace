//! How much memory a request may use: free RAM is measured, and a large trace sizes its
//! chunks from it, so that it never allocates what the machine does not have.
use serde_json::Value;

/// Free memory the process could take now (bytes), within its container's limit; `None`
/// where it cannot be measured (the WebAssembly build).
pub(crate) fn available() -> Option<u64> {
    #[cfg(not(target_arch = "wasm32"))]
    {
        let mut s = sysinfo::System::new().ok()?;
        s.refresh_memory();
        let mut a = s.available_memory();
        if a == 0 {
            a = s.free_memory();
        }
        if let Some(c) = s.cgroup_limits() {
            a = a.min(c.free_memory);
        }
        (a > 0).then_some(a)
    }
    #[cfg(target_arch = "wasm32")]
    {
        None
    }
}

/// Assumed when free memory cannot be measured.
const UNKNOWN: u64 = 512 << 20;

/// The memory a request may use for its working arrays.
#[derive(Clone, Copy, Debug)]
pub(crate) struct Budget {
    /// Bytes the request may hold at once.
    pub bytes: u64,
    /// Free memory measured when the request started.
    pub available: Option<u64>,
    /// Whether the request set the budget itself (`memory_limit_mb`).
    pub given: bool,
}

impl Budget {
    /// `memory_limit_mb` of the request, else half of the free memory (the other half stays
    /// for the response, the rest of the process and the machine).
    pub fn of(req: &Value) -> Result<Budget, String> {
        let available = available();
        match req.get("memory_limit_mb").filter(|v| !v.is_null()) {
            Some(v) => {
                let mb = v.as_f64().filter(|x| x.is_finite() && *x > 0.0).ok_or("memory_limit_mb must be a positive number (MB)")?;
                Ok(Budget { bytes: (mb * 1048576.0) as u64, available, given: true })
            }
            None => Ok(Budget { bytes: available.unwrap_or(UNKNOWN) / 2, available, given: false }),
        }
    }
    pub fn mb(bytes: u64) -> f64 {
        // three significant digits below 10 MB, tenths above
        let mb = bytes as f64 / 1048576.0;
        if mb >= 10.0 || mb <= 0.0 {
            (mb * 10.0).round() / 10.0
        } else {
            let p = 10f64.powi(2 - mb.log10().floor() as i32);
            (mb * p).round() / p
        }
    }
    /// For an error message: what the budget is and where it comes from.
    pub fn describe(&self) -> String {
        match (self.given, self.available) {
            (true, _) => format!("memory_limit_mb allows {} MB", Budget::mb(self.bytes)),
            (false, Some(a)) => format!("{} MB of memory are free and a request uses at most half", Budget::mb(a)),
            (false, None) => format!("free memory cannot be measured here, so {} MB are assumed", Budget::mb(self.bytes)),
        }
    }
}
