//! `cargo test` runs the whole validation suite, as `pt validate` does: the
//! pt-core cases plus every case that lives in this crate (optimisation,
//! literature classics, continuity sweeps, the independent thin-film code,
//! the randomised invariants, …).
#[test]
fn whole_validation_suite_passes() {
    let mut rep = pt_core::validation::run();
    let core = rep.cases.len();
    pt_api::validation::extend(&mut rep);
    assert!(rep.cases.len() > core, "pt-api added no cases");
    let mut ids = std::collections::HashSet::new();
    let mut failed = vec![];
    for c in &rep.cases {
        assert!(ids.insert(c.id.clone()), "duplicate case id {}", c.id);
        if !c.pass {
            println!("FAIL {:8} expected {:.8e} computed {:.8e} tol {:.1e}  {}", c.id, c.expected, c.computed, c.tolerance, c.title);
            failed.push(c.id.clone());
        }
    }
    println!("{} cases, {} figures", rep.cases.len(), rep.figures.len());
    assert!(failed.is_empty(), "failed cases: {failed:?}");
}
