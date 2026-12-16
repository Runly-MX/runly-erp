//! F05-C price rules on the register: installed rule set, cart repricing, manual discount on top, version monotonic.
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f05c-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }

fn open(d: &Path) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn policy() -> Value { json!({ "version": 1, "windowDays": 30, "maxAmount": "5000.00", "nonReturnableProductIds": [], "supervisor": "ALWAYS", "cashLimit": "EXPECTED_CASH" }) }

fn row(item: &str, price: &str, rate: &str, track: Option<bool>) -> Value {
    json!({ "productId": format!("p-{item}"), "rows": [{ "id": item, "productId": format!("p-{item}"), "variantId": null, "sku": format!("SKU-{item}"), "barcode": format!("750{item}"), "name": format!("Producto {item}"), "variantLabel": null,
        "priceMinor": 100, "price": price, "currency": "MXN", "tax": { "rate": rate, "included": true }, "priceVersion": 1, "active": true, "trackStock": track }] })
}
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn setup(d: &Path, folios: i64) -> Store {
    let mut s = open(d);
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row("A", "33.33", "16.0000", Some(true)), row("E", "0.05", "0.0000", Some(false))], "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 2, "digest": hexsha(b"p-A,p-E"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    s.quota_install("co", "t1", &[json!({ "assignmentId": "q-A", "itemId": "A", "terminalId": "t1", "assigned": "20", "consumedKnown": "0", "version": 1, "expiresAt": null })], 5).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": folios, "epoch": 0 }), 5).unwrap();
    s.till_open(&who("u1"), &actor("u1"), &id(1), "500.00", &json!([]), 1).unwrap();
    s
}
/// A cash sale of `items`; returns the sale result.
fn sell(s: &mut Store, n: u32, items: &[(&str, i64)]) -> Value {
    let w = who("u1");
    let c = id(n);
    s.cart_create(&w, &id(10_000 + n), &c, 10).unwrap();
    for (i, (code, q)) in items.iter().enumerate() { s.cart_add(&w, &c, &id(20_000 + n * 10 + i as u32), Some(code), None, *q, 11).unwrap(); }
    let total = s.cart_get(&w, &c, 12).unwrap()["totals"]["totalAmount"].as_str().unwrap().to_string();
    let h = s.cart_prepare(&w, &c, &id(30_000 + n), &total, 13).unwrap()["preparedHash"].as_str().unwrap().to_string();
    s.charge_begin(&w, &id(40_000 + n), &c, &h, 20).unwrap();
    s.charge_confirm(&w, &actor("u1"), &id(40_000 + n), &json!([{ "method": "CASH", "tendered": total }]), &json!({}), 1, 21).unwrap()
}
fn line_id(sale: &Value, i: usize) -> String { sale["receipt"]["lines"][i]["lineId"].as_str().unwrap().to_string() }
fn req(lines: &[(&str, i64, &str)]) -> Value { json!({ "lines": lines.iter().map(|(l, q, d)| json!({ "lineId": l, "qty": q, "disposition": d })).collect::<Vec<_>>(), "reason": { "code": "DEFECT" } }) }
fn refund(s: &mut Store, attempt: u32, sale: &str, r: &Value, now: i64) -> Result<Value, String> {
    // A live attempt of the same sale is adopted (one at a time): confirm the one begin returns.
    let att = s.refund_begin(&who("u1"), &id(attempt), sale, now)?["attemptId"].as_str().unwrap().to_string();
    s.refund_confirm(&who("u1"), &actor("u1"), &att, r, Some("sup"), &policy(), &json!({ "cashierName": "Ana", "approverName": "Sara" }), now)
}


fn cancel_req(sale: &Value) -> Value {
    let lines: Vec<Value> = sale["receipt"]["lines"].as_array().unwrap().iter().map(|l| json!({ "lineId": l["lineId"], "qty": l["quantity"].as_str().unwrap().parse::<i64>().unwrap(), "disposition": "RESALABLE" })).collect();
    json!({ "lines": lines, "reason": { "code": "CAPTURE_ERROR" }, "cancellation": true })
}


fn t(v: &Value) -> String { v.as_str().unwrap().to_string() }

#[test]
fn rules_apply_in_the_cart_and_the_manual_discount_stacks_on_what_is_left() {
    let d = dir("pricing"); let mut s = setup(&d, 500);
    let w = who("u1");
    let rule = json!({ "id": "r2x1", "kind": "BUY_PAY", "priority": 1, "buy": 2, "pay": 1, "target": { "productIds": ["p-A"] } });
    assert_eq!(s.price_rules_install("co", 2, &json!([rule]), 50).unwrap()["installed"], json!(true));
    // an older version never replaces a newer one
    assert_eq!(s.price_rules_install("co", 1, &json!([]), 51).unwrap()["installed"], json!(false));
    let c = id(1);
    s.cart_create(&w, &id(100), &c, 60).unwrap();
    let v = s.cart_add(&w, &c, &id(101), Some("SKU-A"), None, 3, 61).unwrap();
    let line = &v["lines"][0];
    // 3 x 33.33 = 99.99 gross, 1 free unit = 33.33 rule discount, tax included 16%: total 66.66
    assert_eq!(line["ruleDiscount"], "33.33");
    assert_eq!(line["pricing"]["appliedRuleIds"], json!(["r2x1"]));
    assert_eq!(line["pricing"]["ruleSetVersion"], json!(2));
    assert_eq!(v["totals"]["totalAmount"], "66.66");
    // manual 5% applies to what is left: 66.66 x 5% = 3.333 -> 3.33, total 63.33
    let lid = t(&line["lineId"]);
    let v = s.cart_discount(&w, &c, &id(102), &lid, "PERCENT", "5.0000", None, 62).unwrap();
    assert_eq!(v["lines"][0]["discount"]["amount"], "36.66");
    assert_eq!(v["totals"]["totalAmount"], "63.33");
    // after the promotion window (validTo in the past) the same cart gets no rule effect
    let old = json!({ "id": "r2x1", "kind": "BUY_PAY", "priority": 1, "buy": 2, "pay": 1, "validTo": "1970-01-01T00:00:00Z" });
    s.price_rules_install("co", 3, &json!([old]), 70).unwrap();
    let v = s.cart_set_qty(&w, &c, &id(103), &lid, 3, 71).unwrap();
    assert_eq!(v["lines"][0]["ruleDiscount"], "0.00");
    assert_eq!(v["lines"][0]["pricing"], Value::Null);
}

fn hexsha2(b: &[u8]) -> String { hexsha(b) }
fn policy2() -> Value { policy() }

#[test]
fn partial_returns_of_a_promotion_sale_add_up_to_what_was_charged_with_no_residue() {
    let _ = (hexsha2(b""), policy2());
    let d = dir("refunds"); let mut s = setup(&d, 500);
    s.price_rules_install("co", 2, &json!([{ "id": "r2x1", "kind": "BUY_PAY", "priority": 1, "buy": 2, "pay": 1 }]), 50).unwrap();
    let w = who("u1"); let c = id(1);
    s.cart_create(&w, &id(100), &c, 60).unwrap();
    s.cart_add(&w, &c, &id(101), Some("SKU-A"), None, 3, 61).unwrap();
    let total = t(&s.cart_get(&w, &c, 62).unwrap()["totals"]["totalAmount"]);
    assert_eq!(total, "66.66");
    let h = t(&s.cart_prepare(&w, &c, &id(102), &total, 63).unwrap()["preparedHash"]);
    s.charge_begin(&w, &id(103), &c, &h, 64).unwrap();
    let sale = s.charge_confirm(&w, &actor("u1"), &id(103), &json!([{ "method": "CASH", "tendered": total }]), &json!({}), 1, 65).unwrap();
    assert_eq!(sale["total"], "66.66");
    let (sid, lid) = (t(&sale["saleId"]), t(&sale["receipt"]["lines"][0]["lineId"]));
    let mut sum = 0i64;
    for (n, attempt) in [(1, 200u32), (1, 201), (1, 202)] {
        let r = refund(&mut s, attempt, &sid, &json!({ "lines": [{ "lineId": lid, "qty": n, "disposition": "RESALABLE" }], "reason": { "code": "DEFECT" } }), 100 + attempt as i64).unwrap();
        sum += (t(&r["total"]).replace('.', "")).parse::<i64>().unwrap();
    }
    assert_eq!(sum, 6666, "three one-unit returns add up to exactly the charged total");
}
