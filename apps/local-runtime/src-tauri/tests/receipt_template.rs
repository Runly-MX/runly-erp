//! F05-B: the Rust template layout and validator reproduce the JS reference (packages/local-identity/src/receipt-template.js).
use runly_local_runtime_lib::receipt::{layout_close, layout_refund, layout_sale, DocOpts};
use runly_local_runtime_lib::receipt_template::{layout_doc, validate};
use serde_json::{json, Value};

fn opts(v: &Value) -> DocOpts {
    let o = |k: &str| v[k].as_str().map(str::to_string);
    DocOpts { copy: v["copy"].as_bool().unwrap_or(false), copy_note: o("copyNote"), local_time: o("localTime"), sync_label: o("syncLabel") }
}
fn vectors() -> Value { serde_json::from_str(include_str!("receipt_template_vectors.json")).unwrap() }

#[test]
fn every_template_vector_matches_the_js_reference() {
    let v = vectors();
    let layout = v["layout"].as_array().unwrap();
    assert!(layout.len() >= 150);
    for x in layout {
        let cols = x["columns"].as_u64().unwrap() as usize;
        let (lines, err) = layout_doc(x["kind"].as_str().unwrap(), &x["snapshot"], &opts(&x["opts"]), cols, Some(&x["template"]));
        assert_eq!(err, None, "{}", x["name"]);
        assert_eq!(serde_json::to_value(&lines).unwrap(), x["lines"], "{}@{}", x["name"], cols);
    }
}

#[test]
fn validation_verdicts_match_the_js_reference() {
    for x in vectors()["validation"].as_array().unwrap() {
        let r = validate(&x["body"]);
        assert_eq!(r.is_ok(), x["ok"].as_bool().unwrap(), "{} {:?}", x["name"], r);
        if let Err(code) = r { assert!(x["codes"].as_array().unwrap().iter().any(|c| c == code.as_str()), "{}: {code} not in {}", x["name"], x["codes"]); }
    }
}

#[test]
fn an_unusable_template_falls_back_to_layout_v1_and_says_so() {
    let v = vectors();
    let x = &v["layout"][0];
    let cols = x["columns"].as_u64().unwrap() as usize;
    let v1 = match x["kind"].as_str() { Some("REFUND") => layout_refund(&x["snapshot"], &opts(&x["opts"]), cols), Some("CASH_CLOSE") => layout_close(&x["snapshot"], &opts(&x["opts"]), cols), _ => layout_sale(&x["snapshot"], &opts(&x["opts"]), cols) };
    let mut bad = x["template"].clone();
    bad["blocks"].as_array_mut().unwrap().push(json!({ "id": "evil", "type": "text", "props": { "text": "TOTAL $0.00" } }));
    let (lines, err) = layout_doc(x["kind"].as_str().unwrap(), &x["snapshot"], &opts(&x["opts"]), cols, Some(&bad));
    assert_eq!((lines, err.as_deref()), (v1.clone(), Some("TEXT_FORGES_VALUE")));
    let mut other = x["template"].clone();
    other["documentType"] = json!("CASH_CLOSE");
    assert_eq!(layout_doc(x["kind"].as_str().unwrap(), &x["snapshot"], &opts(&x["opts"]), cols, Some(&other)), (v1, Some("TEMPLATE_DOC_MISMATCH".into())));
}
