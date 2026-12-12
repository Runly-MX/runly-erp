//! F04-A: Device Hub on real SQLite: adapter/profile configuration, raw ESC/POS claim with payload hash, the job lifecycle
//! with the new adapter, the device view and its honesty levels, and the guarantee that no print outcome touches commerce.
#![allow(dead_code)]
use runly_local_runtime_lib::receipt::Line;
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::docs::validate_png;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::sale::set_fault;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f02d-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
fn open(d: &Path) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn count(s: &Store, t: &str) -> i64 { s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap() }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn text(lines: &[Line]) -> String { lines.iter().filter_map(|l| l.text().map(|x| x.0.to_string())).collect::<Vec<_>>().join("\n") }
/// Every table a sale or a reprint could touch commercially.
fn effects(s: &Store) -> Vec<i64> { ["sale", "sale_payment", "stock_consumption", "cash_movement", "journal", "commercial_identity", "folio_issued", "outbox"].iter().map(|t| s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap_or(-1)).collect() }

fn setup(d: &Path) -> Store {
    let mut s = open(d);
    let row = json!({ "productId": "p-A", "rows": [{ "id": "A", "productId": "p-A", "variantId": null, "sku": "SKU-A", "barcode": "750A", "name": "Producto A", "variantLabel": null,
        "priceMinor": 100, "price": "10.00", "currency": "MXN", "tax": { "rate": "16.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": false }] });
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row], "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 1, "digest": hexsha(b"p-A"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": 500, "epoch": 0 }), 5).unwrap();
    s.till_open(&who("u1"), &actor("u1"), &id(1), "100.00", &json!([]), 1).unwrap();
    s
}
fn sell(s: &mut Store, n: u32, qty: i64, at: i64) -> Result<Value, String> {
    let w = who("u1");
    let c = id(n);
    s.cart_create(&w, &id(10_000 + n), &c, at)?;
    s.cart_add(&w, &c, &id(20_000 + n), Some("SKU-A"), None, qty, at)?;
    let total = s.cart_get(&w, &c, at)?["totals"]["totalAmount"].as_str().unwrap().to_string();
    let hash = s.cart_prepare(&w, &c, &id(30_000 + n), &total, at)?["preparedHash"].as_str().unwrap().to_string();
    s.charge_begin(&w, &id(40_000 + n), &c, &hash, at)?;
    s.charge_confirm(&w, &actor("u1"), &id(40_000 + n), &json!([{ "method": "CASH", "tendered": "1000.00" }]), &json!({ "cashierName": "Ana Lopez" }), 1, at)
}


#[test]
fn migration_13_keeps_existing_terminals_on_the_gdi_path() {
    let d = dir("mig");
    let s = open(&d);
    let w = who("u1");
    let cfg = s.printer_get(&s.conn, &w).unwrap();
    assert_eq!((cfg["adapter"].as_str(), cfg["profile"].as_str()), (Some("WINDOWS_GDI"), Some("generic-80")));
    let v: i64 = s.conn.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0)).unwrap();
    assert_eq!(v, runly_local_runtime_lib::store::migrations::MIGRATIONS.last().unwrap().version);
}

#[test]
fn adapter_and_profile_are_validated_and_the_profile_fixes_the_paper() {
    let d = dir("cfg");
    let mut s = open(&d);
    let w = who("u1");
    let mut bad = |c: Value| s.printer_set(&w, &c, 1).unwrap_err();
    assert_eq!(bad(json!({ "printer": "P", "adapter": "TCP", "paper": 80, "mode": "MANUAL", "version": 0 })), "INVALID_ARG:adapter");
    assert_eq!(bad(json!({ "printer": "P", "adapter": "ESCPOS_RAW", "profile": "epson-magic", "mode": "MANUAL", "version": 0 })), "INVALID_ARG:profile");
    assert_eq!(bad(json!({ "printer": "P", "adapter": "ESCPOS_RAW", "profile": "generic-58", "columns": 48, "mode": "MANUAL", "version": 0 })), "INVALID_ARG:columns");
    assert_eq!(bad(json!({ "printer": "P", "adapter": "ESCPOS_RAW", "profile": "generic-58", "alias": "a\u{7}b", "mode": "MANUAL", "version": 0 })), "INVALID_ARG:alias");
    let ok = s.printer_set(&w, &json!({ "printer": "P", "adapter": "ESCPOS_RAW", "profile": "generic-58", "paper": 80, "alias": "  Caja 1 ", "mode": "MANUAL", "version": 0 }), 2).unwrap();
    assert_eq!((ok["paper"].as_i64(), ok["columns"].as_i64(), ok["alias"].as_str(), ok["profile"].as_str()), (Some(58), Some(32), Some("Caja 1"), Some("generic-58")));
    assert_eq!(s.printer_set(&w, &json!({ "printer": "P", "paper": 80, "mode": "MANUAL", "version": 0 }), 3).unwrap_err(), "VERSION_CONFLICT");
}

#[test]
fn a_raw_job_is_rendered_at_claim_time_hashed_and_never_changes_commerce() {
    let d = dir("raw");
    let mut s = setup(&d);
    let w = who("u1");
    s.printer_set(&w, &json!({ "printer": "Lab Thermal", "adapter": "ESCPOS_RAW", "profile": "generic-80", "mode": "MANUAL", "version": 0 }), 5).unwrap();
    let sale = sell(&mut s, 1, 3, 20).unwrap();
    let sid = sale["saleId"].as_str().unwrap().to_string();
    let before = effects(&s);
    let j = s.job_enqueue(&w, "SALE", Some(&sid), "MANUAL", None, 30).unwrap();
    let t = s.print_claim(&w, &j, 31).unwrap();
    let bytes = t.bytes.clone().expect("raw adapter carries its bytes");
    assert_eq!(t.adapter, "ESCPOS_RAW");
    assert_eq!(&bytes[..5], &[0x1b, 0x40, 0x1b, 0x74, 19]);
    assert_eq!(&bytes[bytes.len() - 4..], &[0x1d, 0x56, 66, 3], "cut at the end for an 80 mm cutter profile");
    assert!(bytes.windows(sale["folio"].as_str().unwrap().len()).any(|x| x == sale["folio"].as_str().unwrap().as_bytes()), "the issued folio is in the bytes");
    let job = s.job_get(&w, &j).unwrap();
    assert_eq!((job["adapter"].as_str(), job["payloadBytes"].as_i64()), (Some("ESCPOS_RAW"), Some(bytes.len() as i64)));
    let sha: String = s.conn.query_row("SELECT payload_sha FROM print_job WHERE job_id=?1", [&j], |r| r.get(0)).unwrap();
    assert_eq!(sha, hexsha(&bytes));
    // the spooler accepted it: SUBMITTED, never PRINTED; only a person confirms paper
    assert_eq!(s.print_finish(&w, &j, &Ok(9), 32).unwrap()["state"], json!("SUBMITTED"));
    // reprint of the same document through the same adapter is a marked copy with other bytes, same folio
    let j2 = s.job_enqueue(&w, "SALE", Some(&sid), "REPRINT", Some("Reimpresion x"), 40).unwrap();
    let t2 = s.print_claim(&w, &j2, 41).unwrap();
    assert_ne!(t2.bytes.unwrap(), bytes);
    // a lost answer (restart while SENDING) is UNKNOWN and not resent
    drop(s);
    let mut s = open(&d);
    assert_eq!(s.job_get(&w, &j2).unwrap()["state"], json!("UNKNOWN"));
    assert!(s.print_claim(&w, &j2, 50).unwrap_err().starts_with("JOB_NOT_DISPATCHABLE:UNKNOWN"));
    assert_eq!(effects(&s), before, "no sale, folio, payment, stock, cash or journal row from any print outcome");
}

#[test]
fn a_profile_without_a_cutter_gets_feed_instead_of_the_cut_command() {
    let d = dir("nocut");
    let mut s = setup(&d);
    let w = who("u1");
    s.printer_set(&w, &json!({ "printer": "Lab 58", "adapter": "ESCPOS_RAW", "profile": "generic-58", "mode": "MANUAL", "version": 0 }), 5).unwrap();
    let j = s.job_enqueue(&w, "TEST", None, "TEST", None, 6).unwrap();
    let b = s.print_claim(&w, &j, 7).unwrap().bytes.unwrap();
    assert!(!b.windows(2).any(|x| x == [0x1d, 0x56]));
    assert!(b.windows(3).any(|x| x == [0x1d, 0x28, 0x6b]), "the test page carries a QR");
}

#[test]
fn the_device_view_never_claims_more_than_what_a_person_saw() {
    let d = dir("view");
    let mut s = setup(&d);
    let w = who("u1");
    let v = s.device_hub(&w).unwrap();
    assert!(v["devices"].as_array().unwrap().is_empty());
    assert_eq!(v["unconfigured"]["state"], json!("UNCONFIGURED"));
    assert!(v["notImplemented"].as_array().unwrap().iter().any(|x| x == "scale") && !v["notImplemented"].as_array().unwrap().iter().any(|x| x == "scanner") && !v["notImplemented"].as_array().unwrap().iter().any(|x| x == "cash_drawer"));
    s.printer_set(&w, &json!({ "printer": "Lab Thermal", "adapter": "ESCPOS_RAW", "profile": "generic-80", "mode": "MANUAL", "version": 0 }), 5).unwrap();
    let dev = |s: &Store| s.device_hub(&w).unwrap()["devices"][0].clone();
    assert_eq!((dev(&s)["testLevel"].as_str(), dev(&s)["compatibility"].as_str(), dev(&s)["physicallyCertified"].as_bool()), (Some("NONE"), Some("BY_PROFILE"), Some(false)));
    assert_eq!(dev(&s)["capabilities"]["drawer"], json!(true), "the profile declares the drawer kick; a drawer still needs its own configuration");
    let j = s.job_enqueue(&w, "TEST", None, "TEST", None, 6).unwrap();
    s.print_claim(&w, &j, 7).unwrap();
    s.print_finish(&w, &j, &Ok(1), 8).unwrap();
    assert_eq!(dev(&s)["testLevel"], json!("SENT"), "accepted by the spooler is not paper");
    s.print_resolve(&w, &j, "PRINTED", 9).unwrap();
    assert_eq!(dev(&s)["testLevel"], json!("OPERATOR_CONFIRMED"));
    assert_eq!(dev(&s)["physicallyCertified"], json!(false), "one operator confirmation never certifies a model");
    // another printer: the evidence of the previous one does not carry over
    let v = s.device_hub(&w).unwrap()["devices"][0]["config"]["version"].as_i64().unwrap();
    s.printer_set(&w, &json!({ "printer": "Other", "adapter": "ESCPOS_RAW", "profile": "generic-80", "mode": "MANUAL", "version": v }), 10).unwrap();
    assert_eq!(dev(&s)["testLevel"], json!("NONE"));
    // a failed test is reported as such
    let j = s.job_enqueue(&w, "TEST", None, "TEST", None, 11).unwrap();
    s.print_claim(&w, &j, 12).unwrap();
    s.print_finish(&w, &j, &Err("PRINTER_OFFLINE".into()), 13).unwrap();
    assert_eq!(dev(&s)["testLevel"], json!("FAILED_OR_UNKNOWN"));
    assert_eq!(s.device_hub(&w).unwrap()["diagnostics"]["topErrors"][0]["code"], json!("PRINTER_OFFLINE"));
}

#[test]
fn another_terminal_sees_neither_the_device_nor_its_jobs() {
    let d = dir("iso");
    let mut s = open(&d);
    let w = who("u1");
    s.printer_set(&w, &json!({ "printer": "Mine", "adapter": "ESCPOS_RAW", "profile": "generic-80", "mode": "MANUAL", "version": 0 }), 5).unwrap();
    let j = s.job_enqueue(&w, "TEST", None, "TEST", None, 6).unwrap();
    let other = Who { company: "co", outlet: "o1", terminal: "t2", user: "u2", can_discount: false, is_supervisor: false };
    assert!(s.device_hub(&other).unwrap()["devices"].as_array().unwrap().is_empty());
    assert_eq!(s.job_get(&other, &j).unwrap_err(), "JOB_NOT_FOUND");
    assert_eq!(s.print_claim(&other, &j, 7).unwrap_err(), "JOB_NOT_FOUND");
}
