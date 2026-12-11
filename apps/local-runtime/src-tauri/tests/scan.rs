//! F04-C: scan profiles (validation, versions, isolation, honest test record) and code resolution for the sale
//! (exact first, ambiguity explicit, leading zeros and case kept, GS1 UPC-A/EAN-13 only as a fallback).
use runly_local_runtime_lib::store::cart::{resolve_code, Who};
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f04c-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
fn open(d: &Path) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn who(t: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: t, user: "u1", can_discount: false, is_supervisor: false } }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn item(id: &str, sku: &str, barcode: Option<&str>, active: bool) -> Value {
    json!({ "productId": format!("p-{id}"), "rows": [{ "id": id, "productId": format!("p-{id}"), "variantId": null, "sku": sku, "barcode": barcode, "name": format!("Producto {id}"), "variantLabel": null,
        "priceMinor": 100, "price": "1.00", "currency": "MXN", "tax": { "rate": "16.0000", "included": false }, "priceVersion": 1, "active": active, "trackStock": false }] })
}
fn catalog(s: &mut Store, rows: &[Value]) {
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", rows, "c", g, 2).unwrap();
    let ids: Vec<String> = rows.iter().map(|r| r["productId"].as_str().unwrap().to_string()).collect();
    let mut sorted = ids.clone(); sorted.sort();
    s.projection_finish("co", &json!({ "count": rows.len(), "digest": hexsha(sorted.join("\n").as_bytes()), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
}

#[test]
fn codes_resolve_exactly_once_and_ambiguity_is_never_silent() {
    let d = dir("codes");
    let mut s = open(&d);
    catalog(&mut s, &[item("A", "SKU-A", Some("0075010000017"), true), item("B", "sn-b", Some("750000000002"), true), item("C", "SKU-C", Some("7777"), true), item("D", "SKU-D", Some("7777"), true), item("E", "SKU-E", Some("8888"), false)]);
    let r = |c: &str| resolve_code(&s.conn, "co", c);
    assert_eq!(r("SKU-A").unwrap().as_deref(), Some("A"));
    assert_eq!(r("0075010000017").unwrap().as_deref(), Some("A"), "leading zeros are part of the code");
    assert_eq!(r("75010000017").unwrap(), None, "a number without its zeros is another code");
    assert_eq!(r("SN-B").unwrap(), None, "case is significant (serials)");
    assert_eq!(r("750000000002").unwrap().as_deref(), Some("B"));
    assert_eq!(r("0750000000002").unwrap().as_deref(), Some("B"), "EAN-13 read of a UPC-A barcode: GS1 fallback");
    assert_eq!(r("075010000017").unwrap().as_deref(), Some("A"), "UPC-A read of an EAN-13 with a leading 0: GS1 fallback");
    assert_eq!(r("7777").unwrap_err(), "CODE_AMBIGUOUS");
    assert_eq!(r("8888").unwrap().as_deref(), Some("E"), "an inactive item is found; the sale refuses it (ITEM_INACTIVE)");
    assert_eq!(r("AB\u{7}C").unwrap_err(), "INVALID_CODE");
    assert_eq!(r(&"9".repeat(129)).unwrap_err(), "INVALID_CODE");
    assert_eq!(r("01\u{1d}10ABC").unwrap(), None, "a GS1 group separator is data, not an error");
}

#[test]
fn scan_profiles_are_validated_versioned_per_terminal_and_keep_no_value() {
    let d = dir("profiles");
    let mut s = open(&d);
    let (w, other) = (who("t1"), who("t2"));
    let base = json!({ "name": "Lector caja", "source": "KEYBOARD", "prefix": "", "suffix": "ENTER", "minLength": 4, "maxLength": 64, "maxGapMs": 35, "symbologies": ["EAN13", "CODE128"], "normalize": { "trim": true } });
    for (k, v, why) in [("suffix", json!("CRLF"), "INVALID_ARG:suffix"), ("maxGapMs", json!(1), "INVALID_ARG:maxGapMs"), ("minLength", json!(80), "INVALID_ARG:length"), ("prefix", json!("\u{7}"), "INVALID_ARG:prefix"), ("symbologies", json!(["PDF999"]), "INVALID_ARG:symbologies"), ("name", json!(""), "INVALID_ARG:name")] {
        let mut a = base.clone(); a[k] = v;
        assert_eq!(s.scan_profile_save(&w, "runly.pos", &a, 1).unwrap_err(), why, "{k}");
    }
    let p = s.scan_profile_save(&w, "runly.pos", &base, 2).unwrap()["profile"].clone();
    let id = p["profileId"].as_str().unwrap().to_string();
    assert_eq!((p["compatibility"].as_str(), p["physicallyCertified"].as_bool()), (Some("PROFILE_ONLY"), Some(false)));
    assert_eq!(s.scan_profiles(&w, "runly.pos").unwrap()["activeKeyboardProfile"], json!(id));
    assert!(s.scan_profiles(&other, "runly.pos").unwrap()["profiles"].as_array().unwrap().is_empty(), "another terminal sees nothing");
    assert!(s.scan_profiles(&w, "runly.desktop").unwrap()["profiles"].as_array().unwrap().is_empty(), "another application sees nothing");
    let mut upd = base.clone(); upd["profileId"] = json!(id); upd["version"] = json!(1); upd["suffix"] = json!("TAB");
    assert_eq!(s.scan_profile_save(&w, "runly.pos", &upd, 3).unwrap()["profile"]["suffix"], json!("TAB"));
    assert_eq!(s.scan_profile_save(&w, "runly.pos", &upd, 4).unwrap_err(), "VERSION_CONFLICT", "a stale screen cannot overwrite");
    assert_eq!(s.scan_profile_save(&other, "runly.pos", &{ let mut x = upd.clone(); x["version"] = json!(2); x }, 4).unwrap_err(), "VERSION_CONFLICT", "nor another terminal");
    let t = s.scan_test_record(&w, "runly.pos", &id, &json!({ "length": 13, "suffix": "TAB", "gapMs": 9, "count": 5, "value": "7501234567890" }), 5).unwrap()["profile"].clone();
    assert_eq!(t["lastTest"], json!({ "at": 5, "length": 13, "suffix": "TAB", "gapMs": 9, "count": 5 }));
    let dump: String = s.conn.query_row("SELECT group_concat(quote(profile_id)||name||prefix||normalize||coalesce(last_test_suffix,'')) FROM scan_profile", [], |r| r.get(0)).unwrap();
    assert!(!dump.contains("7501234567890"), "the value read in a test is never stored");
    let off = s.scan_profile_disable(&w, "runly.pos", &id, 2, 6).unwrap()["profile"].clone();
    assert_eq!(off["enabled"], json!(false));
    assert!(s.scan_profiles(&w, "runly.pos").unwrap()["activeKeyboardProfile"].is_null());
    for i in 0..7 { let mut a = base.clone(); a["name"] = json!(format!("P{i}")); s.scan_profile_save(&w, "runly.pos", &a, 7).unwrap(); }
    assert_eq!(s.scan_profile_save(&w, "runly.pos", &base, 8).unwrap_err(), "TOO_MANY_PROFILES");
}
