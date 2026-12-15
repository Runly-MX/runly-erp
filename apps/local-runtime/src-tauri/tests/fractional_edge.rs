//! F05-C0 CP3-A: under a shared (permanent) Edge the register sells measured items; contingency sells them only against an exact quota (CP3-C).
//! Own test binary: EDGE_MODE and CONTINGENCY are process-wide.
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::sync::atomic::Ordering::Relaxed;

const MASTER: [u8; 32] = [7u8; 32];
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who() -> Who<'static> { Who { company: "co", outlet: "o1", terminal: "t1", user: "u1", can_discount: true, is_supervisor: false } }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn row(id: &str, unit: &str, min: &str, step: &str) -> Value {
    json!({ "id": id, "productId": format!("p-{id}"), "variantId": null, "sku": id, "barcode": format!("bc-{id}"), "name": id, "variantLabel": null, "priceMinor": 0, "price": "89.90", "currency": "MXN",
        "tax": { "rate": "0.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": true, "quantityUnit": unit, "quantityMin": min, "quantityStep": step })
}

#[test]
fn an_edge_register_adds_measured_items_without_a_quota_and_contingency_needs_an_exact_quota() {
    let d = std::env::temp_dir().join(format!("runly-cp3a-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap();
    let mut s = Store::open(&d.join("store.db"), &MASTER).unwrap();
    let rows = vec![row("PZ", "PIECE", "1", "1"), row("KG", "KG", "0.005", "0.005")];
    let (g, f) = s.projection_begin("co", 1).unwrap();
    let pages: Vec<Value> = rows.iter().map(|r| json!({ "productId": r["productId"], "rows": [r] })).collect();
    s.apply_projection_page("co", &pages, "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 2, "digest": hexsha(b"p-KG,p-PZ"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1" }), 3).unwrap();
    let w = who();
    let c = id(1);
    s.cart_create(&w, &id(100), &c, 10).unwrap();
    // No Edge: no quota at all, so the autonomous engine refuses the measured item (nothing to sell against).
    assert!(s.cart_add_qty(&w, &c, &id(200), Some("KG"), None, Some("0.600"), 11).is_err());
    runly_local_runtime_lib::store::EDGE_MODE.store(true, Relaxed);
    let cart = s.cart_add_qty(&w, &c, &id(201), Some("KG"), None, Some("0.600"), 12).expect("a measured item is added under a shared Edge");
    assert_eq!(cart["lines"][0]["qtyMilli"], json!(600));
    s.cart_add_qty(&w, &c, &id(202), Some("PZ"), None, None, 13).expect("a piece still adds");
    // CP3-C: contingency (the Edge is lost) sells measured items against the exact quota the Edge reserved, never without one.
    runly_local_runtime_lib::store::EDGE_MODE.store(false, Relaxed);
    runly_local_runtime_lib::store::CONTINGENCY.store(true, Relaxed);
    let c2 = id(2);
    s.cart_create(&w, &id(101), &c2, 14).unwrap(); // a cart that started under the Edge is not carried into the contingency
    let none = s.cart_add_qty(&w, &c2, &id(203), Some("KG"), None, Some("0.100"), 14).unwrap_err();
    assert!(none.starts_with("NO_VALID_QUOTA"), "no quota, no fractional sale in contingency: {none}");
    s.quota_install("co", "t1", &[json!({ "terminalId": "t1", "assignmentId": "a1", "itemId": "KG", "assigned": "2.150", "consumedKnown": "0", "version": 1, "expiresAt": null })], 15).unwrap();
    let ok = s.cart_add_qty(&w, &c2, &id(204), Some("KG"), None, Some("0.850"), 16);
    assert!(ok.is_ok(), "within the 2.150 kg quota: {ok:?}");
    // the first cart still holds 0.600 kg of the quota (an open cart keeps its reservation) and this one 0.850: 0.701 more is refused, 0.700 is the exact remainder
    assert!(s.cart_add_qty(&w, &c2, &id(205), Some("KG"), None, Some("0.701"), 17).is_err(), "above the quota is refused");
    let rest = s.cart_add_qty(&w, &c2, &id(206), Some("KG"), None, Some("0.700"), 18); assert!(rest.is_ok(), "the exact remainder sells: {rest:?}");
    runly_local_runtime_lib::store::CONTINGENCY.store(false, Relaxed);
}
