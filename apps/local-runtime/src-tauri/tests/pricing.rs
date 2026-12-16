//! F05-C: the Rust price engine must equal the shared vectors that the JS engine also runs.
use runly_local_runtime_lib::pricing::{manual_discount, price_cart};
use runly_local_runtime_lib::money::{cents, fmt_minor};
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

#[test]
fn manual_discount_matches_the_shared_vectors() {
    let v: Value = serde_json::from_str(include_str!("../../../../packages/local-identity/src/vectors/pricing-vectors.json")).unwrap();
    for c in v["manual"].as_array().unwrap() {
        let i = &c["in"];
        let got = manual_discount(cents(i["gross"].as_str().unwrap()).unwrap(), cents(i["ruleDiscount"].as_str().unwrap_or("0")).unwrap(), i["type"].as_str(), i["value"].as_str());
        match (c.get("error"), got) {
            (Some(e), Err(code)) => assert_eq!(e.as_str().unwrap(), code, "{}", c["name"]),
            (None, Ok((r, m))) => assert_eq!(c["out"], json!({ "ruleDiscount": fmt_minor(r), "manualDiscount": fmt_minor(m), "discountAmount": fmt_minor(r + m) }), "{}", c["name"]),
            (e, g) => panic!("{}: expected {e:?} got {g:?}", c["name"]),
        }
    }
}
