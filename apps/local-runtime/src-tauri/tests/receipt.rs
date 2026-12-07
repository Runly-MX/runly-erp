//! F02-D: the Rust receipt layout reproduces the JS reference (packages/local-identity/src/receipt-layout.js) exactly.
use runly_local_runtime_lib::receipt::{layout_close, layout_refund, layout_sale, receipt_html, DocOpts, Line};
use serde_json::Value;

fn opts(v: &Value) -> DocOpts {
    let o = |k: &str| v[k].as_str().map(str::to_string);
    DocOpts { copy: v["copy"].as_bool().unwrap_or(false), copy_note: o("copyNote"), local_time: o("localTime"), sync_label: o("syncLabel") }
}

#[test]
fn every_vector_matches_the_js_reference() {
    let vectors: Vec<Value> = serde_json::from_str(include_str!("receipt_vectors.json")).unwrap();
    assert!(vectors.len() >= 20);
    for v in &vectors {
        let cols = v["columns"].as_u64().unwrap() as usize;
        let lines = match v["kind"].as_str() { Some("CASH_CLOSE") => layout_close(&v["snapshot"], &opts(&v["opts"]), cols), Some("REFUND") => layout_refund(&v["snapshot"], &opts(&v["opts"]), cols), _ => layout_sale(&v["snapshot"], &opts(&v["opts"]), cols) };
        assert_eq!(serde_json::to_value(&lines).unwrap(), v["lines"], "{}@{}", v["name"], cols);
    }
}

#[test]
fn html_escapes_and_rejects_a_non_base64_logo() {
    let lines = vec![Line::Logo { logo: "x".into() }, Line::Text { t: "<script>".into(), b: 1 }];
    let h = receipt_html(&lines, "t", 32, Some("x\"><script>"));
    assert!(h.contains("&lt;script&gt;") && !h.contains("<script>") && !h.contains("<img") && h.contains("default-src 'none'"));
    assert!(receipt_html(&lines, "t", 32, Some("iVBORw0KGgo=")).contains("data:image/png;base64,iVBORw0KGgo="));
}
