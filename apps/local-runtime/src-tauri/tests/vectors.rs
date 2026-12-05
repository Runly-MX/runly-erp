// The Rust runtime must agree with the JS issuer and policy on every golden vector.
use runly_local_runtime_lib::identity::{accept_endorsement, decide, verify_grant, Expect, Trust};
use serde_json::Value;

fn vectors() -> Value {
    serde_json::from_str(include_str!("vectors.json")).unwrap()
}
fn expect_of(e: &Value) -> (String, String, String, String, i64) {
    let s = |k: &str| e[k].as_str().unwrap().to_string();
    (s("deviceId"), s("deviceKey"), s("companyId"), s("appId"), e["highestSerial"].as_i64().unwrap())
}

#[test]
fn grants_verify_like_js() {
    let v = vectors();
    let trust: Trust = serde_json::from_value(v["trust"].clone()).unwrap();
    for case in v["grants"].as_array().unwrap() {
        let (d, k, c, a, s) = expect_of(&case["expect"]);
        let got = verify_grant(case["token"].as_str().unwrap(), &trust, &Expect { device_id: &d, device_key: &k, company_id: Some(&c), app_id: &a, highest_serial: s });
        let code = match got { Ok(_) => "OK", Err(e) => e };
        assert_eq!(code, case["code"].as_str().unwrap(), "case {}", case["name"]);
    }
}

#[test]
fn decisions_match_js() {
    let v = vectors();
    for case in v["decisions"].as_array().unwrap() {
        let i = &case["input"];
        let (allow, reason) = decide(Some(&v["claims"]), i["revoked"].as_bool().unwrap(), i["now"].as_i64().unwrap(), i["highWater"].as_i64().unwrap(), i["userId"].as_str(), i["capability"].as_str().unwrap(), i["intent"].as_str().unwrap());
        assert_eq!((allow, reason), (case["allow"].as_bool().unwrap(), case["reason"].as_str().unwrap()), "case {}", case["name"]);
    }
}

#[test]
fn key_rotation_needs_an_endorsement_from_a_trusted_key() {
    let v = vectors();
    let trust: Trust = serde_json::from_value(v["trust"].clone()).unwrap();
    let (d, k, c, a, _) = expect_of(&v["expect"]);
    let e = Expect { device_id: &d, device_key: &k, company_id: Some(&c), app_id: &a, highest_serial: 3 };
    let rotated = v["rotatedGrant"].as_str().unwrap();
    assert_eq!(verify_grant(rotated, &trust, &e).unwrap_err(), "UNKNOWN_KEY");
    assert_eq!(accept_endorsement(v["forgedEndorsement"].as_str().unwrap(), &trust).unwrap_err(), "BAD_SIGNATURE");
    let next = accept_endorsement(v["endorsement"].as_str().unwrap(), &trust).unwrap();
    assert_eq!(verify_grant(rotated, &next, &e).unwrap()["serial"], 4);
}
