//! F04-B: the drawer follows the COMMERCIAL AUTHORITY. Under an Edge a sale opens it only once the verified Edge ack resolves it (never
//! on a lost or missing response, never twice, never for an old ack read again); a pulse queued before a consolidation is not queued again.
//! Own test binary: EDGE_MODE is process-wide.
#![allow(dead_code)]
use runly_local_runtime_lib::receipt::Line;
use runly_local_runtime_lib::store::cart::Who;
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
fn tcp(s: &mut Store, name: &str, port: i64, now: i64) -> String {
    s.device_save(&who("u1"), &json!({ "kind": "PRINTER", "name": name, "transport": "TCP", "host": "127.0.0.1", "port": port, "profile": "generic-80" }), Some("127.0.0.1".into()), true, now).unwrap()["device"]["deviceId"].as_str().unwrap().to_string()
}

fn actions(s: &Store) -> i64 { count(s, "device_action") }
fn ack(s: &Store, sale: &str) { s.conn.execute("UPDATE outbox SET state='ACKNOWLEDGED' WHERE op_id=(SELECT op_id FROM sale WHERE sale_id=?1)", [sale]).unwrap(); }

#[test]
fn the_drawer_waits_for_the_edge_and_never_opens_twice() {
    let d = dir("edge");
    let mut s = setup(&d);
    let w = who("u1");
    let p = s.device_save(&w, &json!({ "kind": "PRINTER", "name": "LAN", "transport": "TCP", "host": "192.168.1.50", "port": 9100, "profile": "generic-80" }), Some("192.168.1.50".into()), true, 5).unwrap()["device"]["deviceId"].as_str().unwrap().to_string();
    s.device_save(&w, &json!({ "kind": "DRAWER", "name": "Cajon", "parentDeviceId": p, "openOn": ["SALE"] }), None, true, 6).unwrap();
    // Standalone sale (consolidation case): its pulse is queued with the sale.
    let a = sell(&mut s, 1, 100);
    assert_eq!(actions(&s), 1);
    runly_local_runtime_lib::store::EDGE_MODE.store(true, std::sync::atomic::Ordering::Relaxed);
    // Edge mode: the sale is confirmed locally but the Edge has not answered: no pulse, however many times it is asked.
    let b = sell(&mut s, 2, 110);
    let b_id = b["saleId"].as_str().unwrap();
    assert_eq!(actions(&s), 1, "a sale awaiting the Edge opens nothing");
    assert_eq!(s.edge_resolve(&w, b_id, 111).unwrap()["state"], json!("PENDING_VERIFICATION"));
    assert_eq!(s.edge_resolve(&w, b_id, 112).unwrap()["state"], json!("PENDING_VERIFICATION"));
    assert_eq!(actions(&s), 1, "a lost or missing Edge response never opens the drawer early");
    // The verified ack arrives: exactly one pulse, and asking again changes nothing.
    ack(&s, b_id);
    assert_eq!(s.edge_resolve(&w, b_id, 120).unwrap()["state"], json!("CONFIRMED_EDGE"));
    assert_eq!(s.edge_resolve(&w, b_id, 121).unwrap()["state"], json!("CONFIRMED_EDGE"));
    assert_eq!(actions(&s), 2);
    // Consolidation: a sale that already queued its pulse before the Edge confirmed it does not queue another.
    let a_id = a["saleId"].as_str().unwrap();
    ack(&s, a_id);
    assert_eq!(s.edge_resolve(&w, a_id, 130).unwrap()["state"], json!("CONFIRMED_EDGE"));
    assert_eq!(actions(&s), 2, "consolidating an already-opened sale opens nothing");
    // An old ack read again (recovery) never opens the drawer now.
    let c = sell(&mut s, 3, 200);
    let c_id = c["saleId"].as_str().unwrap();
    ack(&s, c_id);
    assert_eq!(s.edge_resolve(&w, c_id, 200 + 200_000).unwrap()["state"], json!("CONFIRMED_EDGE"));
    assert_eq!(actions(&s), 2, "an old confirmation does not open the drawer late");
    // Contingency: the local session is the authority for the cash it takes, so the sale queues its pulse at once; when the Edge
    // later confirms (consolidation) nothing is queued again.
    s.folio_install_lease("co", &json!({ "leaseId": "lc", "seriesId": "s1", "from": 501, "to": 600, "epoch": 0, "purpose": "CONTINGENCY" }), 300).unwrap();
    s.set_meta("contingency", &json!({ "contingencyId": "cc1", "state": "ACTIVE" }).to_string()).unwrap();
    runly_local_runtime_lib::store::CONTINGENCY.store(true, std::sync::atomic::Ordering::Relaxed);
    let k = sell(&mut s, 4, 400);
    assert_eq!(actions(&s), 3, "a contingency sale opens the drawer from its own confirmation");
    runly_local_runtime_lib::store::CONTINGENCY.store(false, std::sync::atomic::Ordering::Relaxed);
    let k_id = k["saleId"].as_str().unwrap();
    ack(&s, k_id);
    assert_eq!(s.edge_resolve(&w, k_id, 410).unwrap()["state"], json!("CONFIRMED_EDGE"));
    assert_eq!(actions(&s), 3, "the consolidation of a contingency sale opens nothing again");
    runly_local_runtime_lib::store::EDGE_MODE.store(false, std::sync::atomic::Ordering::Relaxed);
}
