//! F02-B: the Rust runtime reproduces the JS reference results for trust rotation and retirement (laboratory keys only).
use runly_local_runtime_lib::identity::{apply_trust_update, Trust};
use serde_json::{json, Value};

#[test]
fn trust_updates_match_the_js_reference_vectors() {
    let v: Value = serde_json::from_str(include_str!("../../../../packages/local-identity/src/vectors/trust-vectors.json")).unwrap();
    let mut n = 0;
    for c in v["cases"].as_array().unwrap() {
        let state: Trust = serde_json::from_value(c["state"].clone()).unwrap();
        let got = apply_trust_update(&state, &c["update"]);
        match (&c["expect"]["ok"].as_bool().unwrap(), got) {
            (true, Ok(next)) => assert_eq!(serde_json::to_value(&next).unwrap(), c["expect"]["state"], "{}", c["name"]),
            (false, Err(code)) => assert_eq!(json!(code), c["expect"]["code"], "{}", c["name"]),
            (_, other) => panic!("{}: expected {} got {:?}", c["name"], c["expect"], other.map(|t| t.trust_version)),
        }
        n += 1;
    }
    assert_eq!(n, 10);
}
