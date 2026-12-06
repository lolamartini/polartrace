//! `cargo test` runs the full physics validation suite.
#[test]
fn all_validation_cases_pass() {
    let rep = pt_core::validation::run();
    let mut failed = vec![];
    for c in &rep.cases {
        println!("{:7} {:5} expected {:>14.8e} computed {:>14.8e} tol {:.1e}  {}", c.id, if c.pass { "ok" } else { "FAIL" }, c.expected, c.computed, c.tolerance, c.title);
        if !c.pass {
            failed.push(c.id.clone());
        }
    }
    assert!(failed.is_empty(), "failed cases: {failed:?}");
}
