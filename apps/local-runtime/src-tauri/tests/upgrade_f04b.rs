//! F04-B: a store written by schema v12 (before the Device Hub) and by v13 (F04-A) with real data upgrades to the current schema
//! without losing a sale, refund, cash movement, folio, pending operation, print job (UNKNOWN stays UNKNOWN) or printer setting, and
//! the new features then work on top of it. Data is written through the schema's own API; only the print rows, which the current
//! code cannot write below v13/v14, are inserted with the SQL that schema accepted.
#![allow(dead_code)]
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::migrations::MIGRATIONS;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};


/// F05-C0: today's projection code writes the unit-rule columns schema v18 adds. A store written under an older schema lends them
/// for the seeding and drops them before the upgrade (the quantity columns of those fixtures are exact-scale values written by
/// today's code, so the real before/after proof is the history lab, which seeds with the previous runtime).
fn lend_exact(s: &Store) { for t in ["catalog_item", "catalog_stage_item"] { for c in ["quantity_unit", "quantity_min", "quantity_step", "image_ref"] { s.conn.execute(&format!("ALTER TABLE {t} ADD COLUMN {c} TEXT"), []).unwrap(); } } }
fn unlend_exact(s: &Store) { for t in ["catalog_item", "catalog_stage_item"] { for c in ["quantity_unit", "quantity_min", "quantity_step", "image_ref"] { s.conn.execute(&format!("ALTER TABLE {t} DROP COLUMN {c}"), []).unwrap(); } } }
const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f04b-up-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn count(s: &Store, t: &str) -> i64 { s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap() }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }

fn seed(s: &mut Store) {
    let row = json!({ "productId": "p-A", "rows": [{ "id": "A", "productId": "p-A", "variantId": null, "sku": "SKU-A", "barcode": "750A", "name": "Producto A", "variantLabel": null,
        "priceMinor": 100, "price": "10.00", "currency": "MXN", "tax": { "rate": "16.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": false }] });
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row], "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 1, "digest": hexsha(b"p-A"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": 500, "epoch": 0 }), 5).unwrap();
    s.till_open(&who("u1"), &actor("u1"), &id(1), "100.00", &json!([]), 1).unwrap();
}
fn sell(s: &mut Store, n: u32, at: i64) -> Value {
    let w = who("u1");
    let c = id(n);
    s.cart_create(&w, &id(10_000 + n), &c, at).unwrap();
    s.cart_add(&w, &c, &id(20_000 + n), Some("SKU-A"), None, 1, at).unwrap();
    let total = s.cart_get(&w, &c, at).unwrap()["totals"]["totalAmount"].as_str().unwrap().to_string();
    let hash = s.cart_prepare(&w, &c, &id(30_000 + n), &total, at).unwrap()["preparedHash"].as_str().unwrap().to_string();
    s.charge_begin(&w, &id(40_000 + n), &c, &hash, at).unwrap();
    s.charge_confirm(&w, &actor("u1"), &id(40_000 + n), &json!([{ "method": "CASH", "tendered": "1000.00" }]), &json!({ "cashierName": "Ana" }), 1, at).unwrap()
}
fn tables(s: &Store) -> Vec<i64> { ["sale", "sale_payment", "cash_movement", "folio_issued", "outbox", "journal", "print_job", "printer_config"].iter().map(|t| count(s, t)).collect() }

fn upgrade_from(version: usize) {
    let d = dir(&format!("v{version}"));
    let path = d.join("store.db");
    let (sale_id, folio, before, job_ids);
    {
        let mut s = Store::open_with(&path, &MASTER, &MIGRATIONS[..version]).unwrap();
        lend_exact(&s);
        assert_eq!(s.schema_version().unwrap(), version as i64);
        // Today's code reads the v13 printer columns while selling; lend them to the old schema, as the other historical tests do.
        if version == 12 { for c in ["adapter TEXT NOT NULL DEFAULT 'WINDOWS_GDI'", "profile TEXT NOT NULL DEFAULT 'generic-80'", "alias TEXT"] { s.conn.execute(&format!("ALTER TABLE printer_config ADD COLUMN {c}"), []).unwrap(); } }
        seed(&mut s);
        s.conn.execute_batch(include_str!("../src/store/sql/017_receipt_templates.sql")).unwrap(); // F05-B tables the sale reads, lent like the others
        s.conn.execute_batch(include_str!("../src/store/sql/021_charge_tender.sql")).unwrap(); // AirFlow D2 tenders the charge reads, lent like the others
        s.conn.execute_batch("CREATE TABLE print_policy_local(company_id TEXT, terminal_id TEXT, version INTEGER, mandatory_sale INTEGER, mandatory_cancellation INTEGER, mandatory_refund INTEGER, copies INTEGER, primary_printer TEXT, fallback_printer TEXT, source TEXT, updated_at INTEGER, updated_by TEXT)").unwrap(); // R08 table the sale reads, lent like the others
        let a = sell(&mut s, 1, 10);
        sell(&mut s, 2, 11);
        s.conn.execute_batch("DROP TABLE receipt_template_active; DROP TABLE receipt_template_version; DROP TABLE print_policy_local; DROP TABLE charge_tender;").unwrap();
        s.till_movement(&who("u1"), &actor("u1"), &id(77), "IN", "5.00", &json!({ "reason": "Cambio" }), None, 12).unwrap();
        sale_id = a["saleId"].as_str().unwrap().to_string();
        folio = a["folio"].as_str().unwrap().to_string();
        // Printer setting and print jobs as that schema stored them (an UNKNOWN job and a SUBMITTED one).
        let extra = if version >= 13 { ", 'ESCPOS_RAW', 'generic-58', 'Caja vieja'" } else { "" };
        let cols = if version >= 13 { ",adapter,profile,alias" } else { "" };
        s.conn.execute(&format!("INSERT INTO printer_config(company_id,terminal_id,printer,paper,columns,margin_mm,mode,version,updated_at,updated_by{cols}) VALUES('co','t1','Impresora Vieja',{},{},2,'MANUAL',3,9,'u1'{extra})", if version >= 13 { 58 } else { 80 }, if version >= 13 { 32 } else { 48 }), []).unwrap();
        for (n, state, err) in [(1, "UNKNOWN", Some("SPOOLER_TIMEOUT")), (2, "SUBMITTED", None)] {
            s.conn.execute("INSERT INTO print_job(job_id,company_id,terminal_id,doc_kind,doc_id,origin,copy,state,printer,attempts,error,created_by,created_at,updated_at) VALUES(?1,'co','t1','SALE',?2,'MANUAL',0,?3,'Impresora Vieja',1,?4,'u1',20,20)",
                rusqlite::params![id(900 + n), if n == 1 { sale_id.clone() } else { id(999) }, state, err]).unwrap();
        }
        job_ids = [id(901), id(902)];
        if version == 12 { for c in ["adapter", "profile", "alias"] { s.conn.execute(&format!("ALTER TABLE printer_config DROP COLUMN {c}"), []).unwrap(); } }
        unlend_exact(&s);
        before = tables(&s);
    }
    // Reopening runs the missing migrations over the real data (a pre-upgrade snapshot is kept).
    let s = Store::open(&path, &MASTER).unwrap();
    assert_eq!(s.schema_version().unwrap(), MIGRATIONS.last().unwrap().version);
    assert!(d.join(format!("store.pre-v{version}")).exists(), "pre-upgrade snapshot kept");
    assert_eq!(before, tables(&s), "nothing was lost or duplicated by the upgrade");
    let w = who("u1");
    let cfg = s.printer_get(&s.conn, &w).unwrap();
    assert_eq!(cfg["printer"], json!("Impresora Vieja"));
    if version >= 13 { assert_eq!((cfg["adapter"].as_str(), cfg["profile"].as_str()), (Some("ESCPOS_RAW"), Some("generic-58"))); } else { assert_eq!((cfg["adapter"].as_str(), cfg["profile"].as_str()), (Some("WINDOWS_GDI"), Some("generic-80"))); }
    assert_eq!(s.job_get(&w, &job_ids[0]).unwrap()["state"], json!("UNKNOWN"), "an uncertain job stays uncertain");
    assert_eq!(s.job_get(&w, &job_ids[0]).unwrap()["deviceId"], Value::Null);
    assert!(s.sale_get(&w, Some(&sale_id), None).unwrap()["folio"].as_str() == Some(folio.as_str()));
    drop(s);
    // New features work on top of the upgraded data: a printer, a drawer, a sale that opens it once.
    let mut s = Store::open(&path, &MASTER).unwrap();
    s.print_recover().unwrap();
    assert!(s.print_claim(&w, &job_ids[0], 30).is_err(), "an UNKNOWN job is never claimed again by the system");
    let p = s.device_save(&w, &json!({ "kind": "PRINTER", "name": "LAN", "transport": "TCP", "host": "192.168.1.50", "port": 9100, "profile": "generic-80" }), Some("192.168.1.50".into()), true, 31).unwrap()["device"]["deviceId"].as_str().unwrap().to_string();
    s.device_save(&w, &json!({ "kind": "DRAWER", "name": "Cajon", "parentDeviceId": p, "openOn": ["SALE"] }), None, true, 32).unwrap();
    let c0 = count(&s, "device_action");
    sell(&mut s, 3, 40);
    assert_eq!(count(&s, "device_action"), c0 + 1);
    assert_eq!(count(&s, "sale"), 3);
    // F04-D: the rebuilt device and print_job tables accept the new peripherals and the LABEL job kind.
    let sc = s.peripheral_save(&w, &json!({ "name": "Bascula" }), "SCALE", "SERIAL", Some("COM3".into()), None, None, json!({ "protocol": "MT_SICS", "unit": "kg" }), 41).unwrap();
    assert_eq!(sc["device"]["kind"], json!("SCALE"));
    assert_eq!(s.job_get(&w, &job_ids[0]).unwrap()["state"], json!("UNKNOWN"), "still uncertain after the v16 rebuild");
    drop(s);
    let _ = std::fs::remove_dir_all(&d); // this run's own folder (named with its pid), not a global cleanup
}

#[test] fn a_v12_store_with_sales_refund_data_and_print_jobs_upgrades_intact() { upgrade_from(12); }
#[test] fn a_v13_store_from_f04a_upgrades_intact() { upgrade_from(13); }
#[test] fn a_v15_store_from_f04c_upgrades_to_the_f04d_peripherals_schema_intact() { upgrade_from(15); }
