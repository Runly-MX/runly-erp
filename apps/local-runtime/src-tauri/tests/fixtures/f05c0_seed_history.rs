//! F05-C0 CP2-A history lab, previous-runtime side: copied into the tree of the runtime BEFORE schema v18 and run there, so the store it
//! writes is made by that runtime's own code (sales, a refund, a suspended cart, an active quota, folios, pending operations, identities,
//! templates, an UNKNOWN print job and printer settings). Not a normal test of today's tree.
#![allow(dead_code)]
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::PathBuf;
include!("f05c0_dump.rs");

const MASTER: [u8; 32] = [7u8; 32];
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn row(id: &str, price: &str, rate: &str, track: bool) -> Value {
    json!({ "productId": format!("p-{id}"), "rows": [{ "id": id, "productId": format!("p-{id}"), "variantId": null, "sku": format!("SKU-{id}"), "barcode": format!("750{id}"), "name": format!("Producto {id}"), "variantLabel": null,
        "priceMinor": 100, "price": price, "currency": "MXN", "tax": { "rate": rate, "included": false }, "priceVersion": 1, "active": true, "trackStock": track }] })
}
fn sell(s: &mut Store, n: u32, code: &str, qty: i64, tendered: &str) -> Value {
    let w = who("u1"); let c = id(n);
    s.cart_create(&w, &id(10_000 + n), &c, 10).unwrap();
    s.cart_add(&w, &c, &id(20_000 + n), Some(code), None, qty, 11).unwrap();
    let total = s.cart_get(&w, &c, 12).unwrap()["totals"]["totalAmount"].as_str().unwrap().to_string();
    let h = s.cart_prepare(&w, &c, &id(30_000 + n), &total, 13).unwrap()["preparedHash"].as_str().unwrap().to_string();
    s.charge_begin(&w, &id(40_000 + n), &c, &h, 20).unwrap();
    s.charge_confirm(&w, &actor("u1"), &id(40_000 + n), &json!([{ "method": "CASH", "tendered": tendered }]), &json!({ "cashierName": "Ana" }), 1, 21).unwrap()
}

#[test]
fn seed_a_populated_previous_runtime_store() {
    let dir = PathBuf::from(std::env::var("F05C0_HIST_DIR").expect("F05C0_HIST_DIR"));
    let _ = std::fs::remove_dir_all(&dir); std::fs::create_dir_all(&dir).unwrap();
    let mut s = Store::open(&dir.join("store.db"), &MASTER).unwrap();
    assert_eq!(s.schema_version().unwrap(), 17, "the seeder must run on the runtime before F05-C0");
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row("A", "10.00", "16.0000", true), row("E", "185.50", "0.0000", false)], "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 2, "digest": hexsha(b"p-A,p-E"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    s.quota_install("co", "t1", &[json!({ "assignmentId": "q-A", "itemId": "A", "terminalId": "t1", "assigned": "20", "consumedKnown": "1", "version": 1, "expiresAt": null })], 5).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": 500, "epoch": 0 }), 5).unwrap();
    s.till_open(&who("u1"), &actor("u1"), &id(1), "500.00", &json!([]), 1).unwrap();
    let sale1 = sell(&mut s, 101, "SKU-A", 2, "100.00");
    sell(&mut s, 102, "SKU-E", 1, "200.00");
    // A refund of one piece of the first sale (REFUND folio, refund_line, cash movement, pending operation).
    let policy = json!({ "version": 1, "windowDays": 30, "maxAmount": "5000.00", "nonReturnableProductIds": [], "supervisor": "ALWAYS", "cashLimit": "EXPECTED_CASH" });
    let att = s.refund_begin(&who("u1"), &id(77), sale1["saleId"].as_str().unwrap(), 30).unwrap()["attemptId"].as_str().unwrap().to_string();
    let q = s.refund_quote(&who("u1"), sale1["saleId"].as_str(), None, &policy, 30).unwrap();
    let req = json!({ "lines": [{ "lineId": q["lines"][0]["lineId"], "qty": 1, "disposition": "RESALABLE" }], "reason": { "code": "OTHER", "text": "prueba" } });
    s.refund_confirm(&who("u1"), &actor("u1"), &att, &req, Some("sup"), &policy, &json!({ "cashierName": "Ana", "approverName": "Sara" }), 31).unwrap();
    // A suspended cart holding 3 pieces of the quota.
    let w = who("u1");
    s.cart_create(&w, &id(10_900), &id(900), 40).unwrap();
    s.cart_add(&w, &id(900), &id(20_900), Some("SKU-A"), None, 3, 41).unwrap();
    s.cart_suspend(&w, &id(900), &id(21_900), 42).unwrap();
    // Printer setting, an UNKNOWN print job and an installed historical template, as that runtime stored them.
    s.conn.execute("INSERT INTO printer_config(company_id,terminal_id,printer,paper,columns,margin_mm,mode,version,updated_at,updated_by,adapter,profile,alias) VALUES('co','t1','Impresora Vieja',80,48,2,'AUTO',1,50,'u1','ESCPOS_RAW','generic-80','Caja vieja')", []).unwrap();
    s.conn.execute("INSERT INTO print_job(job_id,company_id,terminal_id,doc_kind,doc_id,origin,copy,state,printer,attempts,error,created_by,created_at,updated_at) VALUES(?1,'co','t1','SALE',?2,'AUTO',1,'UNKNOWN','Impresora Vieja',1,'SPOOLER_TIMEOUT','u1',60,60)",
        rusqlite::params![id(901), sale1["saleId"].as_str()]).unwrap();
    s.conn.execute("INSERT INTO receipt_template_version(company_id,sha256,template_id,version,document_type,name,body,installed_at) VALUES('co','aa11','tpl-old',3,'SALE','Diseno historico','{\"documentType\":\"SALE\"}',70)", []).unwrap();
    s.conn.execute("INSERT INTO receipt_template_active(company_id,document_type,sha256,scope,installed_at) VALUES('co','SALE','aa11','COMPANY',70)", []).unwrap();
    let dump = dump_all(&s.conn);
    let facts = json!({ "saleFolio": sale1["folio"], "saleTotal": sale1["total"], "suspendedCart": id(900), "dump": dump });
    std::fs::write(dir.join("before.json"), serde_json::to_vec(&facts).unwrap()).unwrap();
}

#[test]
fn the_previous_runtime_refuses_the_newer_schema() {
    let dir = PathBuf::from(std::env::var("F05C0_MIGRATED_DIR").expect("F05C0_MIGRATED_DIR"));
    let e = Store::open(&dir.join("store.db"), &MASTER).err().expect("an old binary must not open a v18 store");
    assert_eq!(e, "SCHEMA_TOO_NEW");
}
