//! The optimiser's validation cases (also shown by `pt validate`) must pass.
#[test]
fn api_validation_cases_pass() {
    let mut rep = pt_core::validation::Report::default();
    pt_api::validation::extend(&mut rep);
    for c in &rep.cases {
        println!("{} {} expected {} computed {}", c.id, if c.pass { "ok" } else { "FAIL" }, c.expected, c.computed);
    }
    assert!(rep.all_pass());
}
