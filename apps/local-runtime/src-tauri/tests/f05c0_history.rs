//! F05-C0 CP2-A history lab, today's side. Run ONLY by `scripts/f05c0-sqlite-history.mjs` (ignored otherwise, so a plain `cargo test`
//! never counts it as passed): it opens the store the previous runtime wrote and proves the v18 upgrade kept its meaning.
#![allow(dead_code)]
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::migrations::{Migration, MIGRATIONS};
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::PathBuf;
include!("fixtures/f05c0_dump.rs");

const MASTER: [u8; 32] = [7u8; 32];
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }

/// Compares the dump taken before with the dump after: every table equal, except that quantity columns are 1000x (same meaning, new
/// scale) and catalog tables carry the three new unit-rule columns (NULL: a historic row is a piece item).
fn assert_preserved(before: &Value, after: &Value) {
    for (t, rows) in before.as_object().unwrap() {
        let a = after[t].as_array().unwrap_or_else(|| panic!("table {t} disappeared"));
        let mut want: Vec<String> = rows.as_array().unwrap().iter().map(|r| {
            let mut r = r.clone();
            for (qt, qc) in QTY_COLS { if qt == t { if let Some(v) = r[*qc].as_i64() { r[*qc] = json!(v * 1000); } } }
            r.to_string()
        }).collect();
        let mut got: Vec<String> = a.iter().map(|r| {
            let mut r = r.clone();
            if let Some(o) = r.as_object_mut() { for c in ["quantity_unit", "quantity_min", "quantity_step", "image_ref"] { if t.starts_with("catalog_") && o.contains_key(c) { assert_eq!(o.get(c), Some(&Value::Null), "{t}.{c} is NULL for a historic row"); o.remove(c); } } }
            r.to_string()
        }).collect();
        if t == "runtime_meta" { got.retain(|r| !r.contains("catalog_force_full:")); } // the migration schedules a full catalog re-download
        want.sort(); got.sort();
        assert_eq!(want, got, "table {t} kept every row and byte");
    }
}

#[test]
#[ignore]
fn history_lab_upgrade_preserves_everything_and_is_atomic() {
    let dir = PathBuf::from(std::env::var("F05C0_HIST_DIR").expect("F05C0_HIST_DIR"));
    let out = PathBuf::from(std::env::var("F05C0_MIGRATED_DIR").expect("F05C0_MIGRATED_DIR"));
    let facts: Value = serde_json::from_slice(&std::fs::read(dir.join("before.json")).unwrap()).unwrap();
    let before = &facts["dump"];

    // 1. Atomicity: a migration that dies half way (the real 018 followed by a statement that fails) leaves the v17 store untouched.
    let broken = dir.join("atomic"); let _ = std::fs::remove_dir_all(&broken); std::fs::create_dir_all(&broken).unwrap();
    std::fs::copy(dir.join("store.db"), broken.join("store.db")).unwrap();
    let sql: &'static str = Box::leak(format!("{}\nINSERT INTO table_that_does_not_exist VALUES(1);", include_str!("../src/store/sql/018_exact_quantities.sql")).into_boxed_str());
    let mut list: Vec<Migration> = MIGRATIONS[..17].to_vec();
    list.push(Migration { version: 18, name: "exact_quantities", sql });
    let err = Store::open_with(&broken.join("store.db"), &MASTER, &list).err().expect("the broken migration must fail");
    assert!(err.starts_with("MIGRATION_FAILED:18"), "{err}");
    {
        let raw = rusqlite::Connection::open(broken.join("store.db")).unwrap();
        assert_eq!(raw.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get::<_, i64>(0)).unwrap(), 17, "still v17 after the failure");
        assert_eq!(dump_all(&raw), *before, "a failed upgrade changed nothing, not even the quantities");
    }
    // ... and the retry with the real migration succeeds on that same file.
    let s = Store::open(&broken.join("store.db"), &MASTER).unwrap();
    assert_eq!(s.schema_version().unwrap(), 19);
    drop(s);

    // 2. The real upgrade.
    let mut s = Store::open(&dir.join("store.db"), &MASTER).unwrap();
    assert_eq!(s.schema_version().unwrap(), 19);
    assert!(dir.join("store.pre-v17").exists(), "the pre-upgrade snapshot is kept");
    assert_eq!(s.conn.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
    assert_preserved(before, &dump_all(&s.conn));
    assert!(s.verify_integrity().unwrap()["ok"].as_bool().unwrap(), "journal chain and signed operations still verify");

    // 3. Meaning: five pieces are still five pieces, the quota still has the same free pieces, the suspended cart resumes with its total.
    let w = who("u1");
    let q = s.quota_status("co", 100).unwrap();
    let a = &q["quotas"][0];
    // 20 assigned - 1 known - 2 sold here - 3 held by the suspended cart = 14 (the refund returns stock centrally, not to this quota).
    assert_eq!((a["assigned"].clone(), a["consumedKnown"].clone(), a["soldLocal"].clone(), a["reserved"].clone(), a["availableMilli"].clone()), (json!(20), json!(1), json!(2), json!(3), json!(14_000)));
    let cart_id = facts["suspendedCart"].as_str().unwrap();
    let resumed = s.cart_resume(&w, cart_id, &id(30_900), 110).unwrap();
    assert_eq!((resumed["lines"][0]["qty"].clone(), resumed["lines"][0]["qtyText"].clone().as_str().map(String::from)), (json!(3), None), "a line sealed before the upgrade still reads as 3 pieces");
    let c = s.cart_get(&w, cart_id, 111).unwrap();
    assert_eq!(c["totals"]["totalAmount"], "34.80", "3 x 10.00 + 16% tax");
    // The pre-upgrade cart is sellable, and its sale carries the plain number older consumers read.
    let total = c["totals"]["totalAmount"].as_str().unwrap().to_string();
    let h = s.cart_prepare(&w, cart_id, &id(31_900), &total, 112).unwrap()["preparedHash"].as_str().unwrap().to_string();
    s.charge_begin(&w, &id(41_900), cart_id, &h, 113).unwrap();
    s.charge_confirm(&w, &actor("u1"), &id(41_900), &json!([{ "method": "CASH", "tendered": "50.00" }]), &json!({}), 1, 114).unwrap();
    let ops = s.claim_commerce(100, 100).unwrap();
    let last = ops.iter().filter(|o| o["opType"] == "commerce.sale.commit").last().unwrap();
    assert_eq!((last["payload"]["consumption"][0]["qty"].clone(), last["payload"].get("quantityContract").is_none()), (json!(3), true));

    // 4. New capability on the migrated store: a catalog refresh brings a kilogram item and an offline sale of 0.850 kg is exact.
    let rows = |_g: i64| json!({ "productId": "p-K", "rows": [{ "id": "K", "productId": "p-K", "variantId": null, "sku": "SKU-K", "barcode": "750K", "name": "Granel", "variantLabel": null, "priceMinor": 0, "price": "89.90", "currency": "MXN",
        "tax": { "rate": "0.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": true, "quantityUnit": "KG", "quantityMin": "0.005", "quantityStep": "0.005" }] });
    let (g, f) = s.projection_begin("co", 2).unwrap();
    s.apply_projection_page("co", &[rows(1)], "c", g, 200).unwrap();
    let pa = json!({ "productId": "p-A", "rows": [{ "id": "A", "productId": "p-A", "variantId": null, "sku": "SKU-A", "barcode": "750A", "name": "Producto A", "variantLabel": null, "priceMinor": 100, "price": "10.00", "currency": "MXN", "tax": { "rate": "16.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": true, "quantityUnit": "PIECE", "quantityMin": "1", "quantityStep": "1" }] });
    let pe = json!({ "productId": "p-E", "rows": [{ "id": "E", "productId": "p-E", "variantId": null, "sku": "SKU-E", "barcode": "750E", "name": "Producto E", "variantLabel": null, "priceMinor": 100, "price": "185.50", "currency": "MXN", "tax": { "rate": "0.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": false, "quantityUnit": "PIECE", "quantityMin": "1", "quantityStep": "1" }] });
    s.apply_projection_page("co", &[pa, pe], "c", g, 201).unwrap();
    s.projection_finish("co", &json!({ "count": 3, "digest": hexsha(b"p-A,p-E,p-K"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 2, "outletId": "o1", "currency": "MXN" }), 202).unwrap();
    s.quota_install("co", "t1", &[json!({ "assignmentId": "q-K", "itemId": "K", "terminalId": "t1", "assigned": "5", "consumedKnown": "0", "version": 1, "expiresAt": null })], 203).unwrap();
    let kc = id(950);
    s.cart_create(&w, &id(10_950), &kc, 210).unwrap();
    s.cart_add_qty(&w, &kc, &id(20_950), Some("SKU-K"), None, Some("0.850"), 211).unwrap();
    let tot = s.cart_get(&w, &kc, 212).unwrap()["totals"]["totalAmount"].as_str().unwrap().to_string();
    assert_eq!(tot, "76.42");
    let h = s.cart_prepare(&w, &kc, &id(31_950), &tot, 213).unwrap()["preparedHash"].as_str().unwrap().to_string();
    s.charge_begin(&w, &id(41_950), &kc, &h, 214).unwrap();
    s.charge_confirm(&w, &actor("u1"), &id(41_950), &json!([{ "method": "CASH", "tendered": "100.00" }]), &json!({}), 1, 215).unwrap();
    let k = s.quota_status("co", 300).unwrap()["quotas"].as_array().unwrap().iter().find(|q| q["itemId"] == "K").unwrap().clone();
    assert_eq!(k["availableMilli"], json!(4150));
    // Historical sales and the print job are untouched by all of this.
    assert_eq!(s.conn.query_row("SELECT state FROM print_job WHERE job_id=?1", [id(901)], |r| r.get::<_, String>(0)).unwrap(), "UNKNOWN");
    assert!(s.verify_integrity().unwrap()["ok"].as_bool().unwrap());
    drop(s);

    // 5. Hand the migrated file to the previous runtime, which must refuse it.
    let _ = std::fs::remove_dir_all(&out); std::fs::create_dir_all(&out).unwrap();
    std::fs::copy(dir.join("store.db"), out.join("store.db")).unwrap();
    println!("HISTORY VERIFIED");
}
