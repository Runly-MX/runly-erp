//! F05-C: the Rust price engine must equal the shared vectors that the JS engine also runs.
use runly_local_runtime_lib::pricing::price_cart;
use serde_json::{json, Value};

#[test]
fn pricing_matches_the_shared_vectors() {
    let v: Value = serde_json::from_str(include_str!("../../../../packages/local-identity/src/vectors/pricing-vectors.json")).unwrap();
    let mut n = 0;
    for c in v["cases"].as_array().unwrap() {
        let got = price_cart(&json!({ "version": 1, "rules": c["rules"] }), &c["ctx"], c["lines"].as_array().unwrap());
        match (c.get("error"), got) {
            (Some(e), Err(code)) => assert_eq!(e.as_str().unwrap(), code, "{}", c["name"]),
            (None, Ok(r)) => assert_eq!(c["out"], r["lines"], "{}", c["name"]),
            (e, g) => panic!("{}: expected {e:?} got {g:?}", c["name"]),
        }
        n += 1;
    }
    assert!(n >= 21);
}
