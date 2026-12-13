//! F05-C0: the Rust side of the exact quantity contract equals the shared vectors used by JS and the central engine.
use runly_local_runtime_lib::quantity::{format_milli, validate_sale, Rule};
use serde_json::Value;

#[test]
fn shared_quantity_vectors() {
    let v: Value = serde_json::from_str(include_str!("../../../../packages/local-identity/src/vectors/quantity-vectors.json")).unwrap();
    let cases = v["cases"].as_array().unwrap();
    assert!(cases.len() >= 25);
    for c in cases {
        let rule = Rule { unit: c["unit"].as_str().unwrap(), min: c["min"].as_str().unwrap(), step: c["step"].as_str().unwrap(), track_stock: c["trackStock"].as_bool().unwrap() };
        let got = validate_sale(&rule, c["qty"].as_str().unwrap());
        let e = &c["expect"];
        if e["ok"].as_bool().unwrap() { assert_eq!(got, Ok(e["milli"].as_i64().unwrap()), "{c}"); } else { assert_eq!(got, Err(e["reason"].as_str().unwrap()), "{c}"); }
    }
    assert_eq!(format_milli(850), "0.850");
    assert_eq!(format_milli(5000), "5.000");
}
