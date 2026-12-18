//! AirFlow D2 customers on real SQLite: a minimal list (malformed entries never stored), search, a cart naming its
//! customer is re-priced with the customer's group rule, and the sale carries { id, priceGroup } and the receipt the name.
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MASTER: [u8; 32] = [5u8; 32];
const ANA: &str = "00000000-0000-4000-8000-00000000a0a0";
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-cust-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }

fn setup(d: &Path) -> Store {
    let mut s = Store::open(&d.join("store.db"), &MASTER).unwrap();
    let row = json!({ "productId": "p-A", "rows": [{ "id": "A", "productId": "p-A", "sku": "SKU-A", "name": "Producto A", "priceMinor": 10000, "price": "100.00", "currency": "MXN",
        "tax": { "rate": "0.0000", "included": true }, "priceVersion": 1, "active": true, "trackStock": false }] });
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row], "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 1, "digest": hexsha(b"p-A"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": 100, "epoch": 0 }), 5).unwrap();
    s.till_open(&who("u1"), &actor("u1"), &id(1), "500.00", &json!([]), 6).unwrap();
    // 10% off for the MAYOREO price group only
    s.price_rules_install("co", 1, &json!([{ "id": "r-may", "kind": "PERCENT", "priority": 1, "percent": "10", "customerGroups": ["MAYOREO"] }]), 7).unwrap();
    s
}

#[test]
fn a_named_customer_reprices_the_cart_and_travels_with_the_sale() {
    let d = dir("sale");
    let mut s = setup(&d);
    let r = s.customers_install("co", &[json!({ "id": ANA, "name": "Ana Pérez", "priceGroup": "MAYOREO" }), json!({ "id": "bad", "name": "X" }),
        json!({ "id": id(77), "name": "  " }), json!({ "id": id(78), "name": "Beto", "priceGroup": null, "phone": "5512345678" })], 8).unwrap();
    assert_eq!(r["installed"], 2, "malformed entries are skipped");
    assert_eq!(s.customers_search("co", "perez", 20).unwrap()["customers"][0]["id"], ANA, "accent- and case-insensitive search");
    let stored: String = s.conn.query_row("SELECT group_concat(name) FROM pos_customer", [], |x| x.get(0)).unwrap();
    assert!(!stored.contains("5512345678"));

    let w = who("u1");
    let c = id(100);
    s.cart_create(&w, &id(101), &c, 10).unwrap();
    s.cart_add(&w, &c, &id(102), Some("SKU-A"), None, 1, 11).unwrap();
    assert_eq!(s.cart_get(&w, &c, 12).unwrap()["totals"]["totalAmount"], "100.00", "no customer: no group rule");
    assert_eq!(s.cart_set_customer(&w, &c, &id(103), Some(&id(999)), 13).unwrap_err(), "CUSTOMER_NOT_FOUND");
    let named = s.cart_set_customer(&w, &c, &id(104), Some(ANA), 14).unwrap();
    assert_eq!((named["customer"]["name"].as_str(), named["totals"]["totalAmount"].as_str()), (Some("Ana Pérez"), Some("90.00")), "the group rule applies");
    let cleared = s.cart_set_customer(&w, &c, &id(105), None, 15).unwrap();
    assert_eq!((cleared["customer"].is_null(), cleared["totals"]["totalAmount"].as_str()), (true, Some("100.00")));
    s.cart_set_customer(&w, &c, &id(106), Some(ANA), 16).unwrap();

    let h = s.cart_prepare(&w, &c, &id(107), "90.00", 17).unwrap()["preparedHash"].as_str().unwrap().to_string();
    s.charge_begin(&w, &id(108), &c, &h, 18).unwrap();
    let sale = s.charge_confirm(&w, &actor("u1"), &id(108), &json!([{ "method": "CASH", "tendered": "90.00" }]), &json!({}), 1, 19).unwrap();
    assert_eq!(sale["receipt"]["customer"], json!({ "id": ANA, "name": "Ana Pérez" }));
    let op = s.claim_commerce(100, 100).unwrap().into_iter().find(|o| o["opType"] == "commerce.sale.commit").unwrap();
    assert_eq!(op["payload"]["customer"], json!({ "id": ANA, "priceGroup": "MAYOREO" }), "only id and price group travel");
    let p: &Value = &op["payload"];
    assert_eq!(p["lines"][0]["ruleDiscount"], "10.00");
}
