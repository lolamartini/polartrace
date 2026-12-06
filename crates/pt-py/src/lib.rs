//! `polartrace._native`: the Polartrace engine linked into Python.
//!
//! One function does the work: `call(request_json) -> answer_json`, exactly the
//! line protocol of `pt api` without the process. The GIL is released while the
//! engine runs, so Python threads can trace in parallel.
use pyo3::prelude::*;

/// Handle one JSON request (a string with `cmd`) and return the JSON answer.
/// Errors come back as `{"error": "..."}`, as from `pt api`.
#[pyfunction]
fn call(py: Python<'_>, request: &str) -> String {
    let req = request.to_owned();
    py.allow_threads(move || pt_api::call(&req))
}

/// Handle several requests; the answers come back in order.
#[pyfunction]
fn call_many(py: Python<'_>, requests: Vec<String>) -> Vec<String> {
    py.allow_threads(move || requests.iter().map(|r| pt_api::call(r)).collect())
}

/// Version of the linked engine.
#[pyfunction]
fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[pymodule]
fn _native(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(call, m)?)?;
    m.add_function(wrap_pyfunction!(call_many, m)?)?;
    m.add_function(wrap_pyfunction!(version, m)?)?;
    Ok(())
}
