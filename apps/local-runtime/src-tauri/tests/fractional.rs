//! F05-C0 CP2-B on real SQLite: the autonomous engine sells measured items (kg, L, m) with exact quantities against exact quotas.
//! Oracle: independent integer arithmetic in thousandths and cents, never the engine's own helpers.
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::PathBuf;

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f05c0-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn row(id: &str, sku: &str, price: &str, unit: &str, min: &str, step: &str, track: bool) -> Value {
    json!({ "id": id, "productId": format!("p-{id}"), "variantId": null, "sku": sku, "barcode": format!("bc-{sku}"), "name": format!("Producto {sku}"), "variantLabel": null, "priceMinor": 0, "price": price, "currency": "MXN",
        "tax": { "rate": "0.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": track, "quantityUnit": unit, "quantityMin": min, "quantityStep": step })
}
fn setup(name: &str, quota_kg: &str) -> Store {
    let d = dir(name);
    let mut s = Store::open(&d.join("store.db"), &MASTER).unwrap();
    let rows: Vec<Value> = vec![row("PZ", "PZA", "10.00", "PIECE", "1", "1", true), row("KG", "KGS", "89.90", "KG", "0.005", "0.005", true), row("LT", "LTS", "25.00", "L", "0.250", "0.250", true),
        row("MT", "MTS", "40.00", "M", "0.100", "0.010", true), row("SV", "SRV", "100.00", "PIECE", "1", "1", false)];
    let (g, f) = s.projection_begin("co", 1).unwrap();
    let pages: Vec<Value> = rows.iter().map(|r| json!({ "productId": r["productId"], "rows": [r] })).collect();
    s.apply_projection_page("co", &pages, "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 5, "digest": hexsha(b"p-KG,p-LT,p-MT,p-PZ,p-SV"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    let q = |a: &str, item: &str, v: i64, assigned: &str| json!({ "assignmentId": a, "itemId": item, "terminalId": "t1", "assigned": assigned, "consumedKnown": "0", "version": v, "expiresAt": null });
    s.quota_install("co", "t1", &[q("q-pz", "PZ", 1, "10"), q("q-kg", "KG", 1, quota_kg), q("q-lt", "LT", 1, "2"), q("q-mt", "MT", 1, "4")], 5).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": 500, "epoch": 0 }), 5).unwrap();
    s.till_open(&who("u1"), &actor("u1"), &id(1), "500.00", &json!([]), 1).unwrap();
    s
}
fn new_cart(s: &mut Store, n: u32) -> String { let c = id(n); s.cart_create(&who("u1"), &id(10_000 + n), &c, 10).unwrap(); c }
fn add(s: &mut Store, c: &str, n: u32, code: &str, qty: Option<&str>) -> Result<Value, String> { s.cart_add_qty(&who("u1"), c, &id(20_000 + n), Some(code), None, qty, 11) }
fn pay(s: &mut Store, c: &str, n: u32, tendered: &str) -> Result<Value, String> {
    let w = who("u1");
    let total = s.cart_get(&w, c, 12).unwrap()["totals"]["totalAmount"].as_str().unwrap().to_string();
    let h = s.cart_prepare(&w, c, &id(30_000 + n), &total, 13)?["preparedHash"].as_str().unwrap().to_string();
    s.charge_begin(&w, &id(40_000 + n), c, &h, 20)?;
    s.charge_confirm(&w, &actor("u1"), &id(40_000 + n), &json!([{ "method": "CASH", "tendered": tendered }]), &json!({}), 1, 21)
}
fn available(s: &Store, item: &str) -> i64 { s.quota_status("co", 30).unwrap()["quotas"].as_array().unwrap().iter().find(|q| q["itemId"] == item).unwrap()["availableMilli"].as_i64().unwrap() }

#[test]
fn a_measured_item_needs_an_explicit_exact_quantity_and_respects_its_rule() {
    let mut s = setup("rule", "5");
    let c = new_cart(&mut s, 1);
    assert_eq!(add(&mut s, &c, 1, "KGS", None).unwrap_err(), "QUANTITY_REQUIRED:KG", "scanning a kg item never adds one kilogram");
    for (n, bad, why) in [(2, "0.8555", "INVALID_QTY"), (4, "0.004", "QTY_BELOW_MINIMUM"), (5, "0", "INVALID_QTY"), (6, "-1", "INVALID_QTY"), (7, "1e3", "INVALID_QTY"), (8, " 1", "INVALID_QTY"), (9, "0.052", "QTY_NOT_MULTIPLE_OF_STEP"), (3, "0.855", "OK")] {
        let r = add(&mut s, &c, n, "KGS", Some(bad));
        if why == "OK" { r.unwrap(); } else { assert_eq!(r.unwrap_err(), why, "{bad}"); }
    }
    // A piece item keeps its whole-piece rule and the one-piece default.
    let c2 = new_cart(&mut s, 2);
    assert_eq!(add(&mut s, &c2, 20, "PZA", Some("1.5")).unwrap_err(), "QTY_FRACTION_NOT_ALLOWED");
    let l = add(&mut s, &c2, 21, "PZA", None).unwrap();
    assert_eq!((l["lines"][0]["qty"].clone(), l["lines"][0]["qtyMilli"].clone()), (json!(1), json!(1000)));
    // The uncontrolled piece item keeps its historic exemption (services, bulk): fractions stay possible.
    let l = add(&mut s, &c2, 22, "SRV", Some("0.5")).unwrap();
    assert_eq!(l["lines"][1]["qtyMilli"], json!(500));
}

#[test]
fn offline_kilogram_sale_matches_the_oracle_and_the_quota_is_consumed_exactly() {
    let mut s = setup("sale", "5");
    let c = new_cart(&mut s, 1);
    let l = add(&mut s, &c, 1, "KGS", Some("0.850")).unwrap();
    // Oracle: 850 g x 89.90 = 76.415 -> half-up cents 76.42.
    assert_eq!(l["totals"]["totalAmount"], "76.42");
    assert_eq!(l["lines"][0]["qtyText"], "0.85");
    assert_eq!(available(&s, "KG"), 5000 - 850, "the cart already holds 0.850 kg of the quota");
    let r = pay(&mut s, &c, 1, "100.00").unwrap();
    assert_eq!((r["total"].clone(), r["change"].clone()), (json!("76.42"), json!("23.58")));
    assert_eq!(available(&s, "KG"), 4150, "quota remaining after the sale is exactly 4.150 kg");
    let consumed: i64 = s.conn.query_row("SELECT SUM(qty) FROM stock_consumption WHERE item_id='KG'", [], |r| r.get(0)).unwrap();
    assert_eq!(consumed, 850);
    // The signed operation carries the exact decimal and declares the contract only because a measured line is in it.
    let ops = s.claim_commerce(100, 100).unwrap();
    let sale = ops.iter().find(|o| o["opType"] == "commerce.sale.commit").unwrap();
    let p = &sale["payload"];
    assert_eq!((p["quantityContract"].clone(), p["consumption"][0]["qty"].clone(), p["lines"][0]["quantity"].clone()), (json!("exact-v1"), json!("0.85"), json!("0.85")));
    assert_eq!(p["lines"][0]["unit"], "KG");
    // A second sale: 4.150 kg is left, 4.151 is refused and nothing moves.
    let c2 = new_cart(&mut s, 2);
    assert_eq!(add(&mut s, &c2, 30, "KGS", Some("4.155")).unwrap_err(), "QUOTA_EXCEEDED:KG");
    add(&mut s, &c2, 31, "KGS", Some("4.150")).unwrap();
    assert_eq!(available(&s, "KG"), 0);
    pay(&mut s, &c2, 2, "1000.00").unwrap();
    assert_eq!(available(&s, "KG"), 0, "exact exhaustion");
    let c3 = new_cart(&mut s, 3);
    assert_eq!(add(&mut s, &c3, 40, "KGS", Some("0.050")).unwrap_err(), "QUOTA_EXCEEDED:KG");
}

#[test]
fn a_piece_only_sale_keeps_the_signed_shape_older_consumers_read() {
    let mut s = setup("piece", "5");
    let c = new_cart(&mut s, 1);
    add(&mut s, &c, 1, "PZA", Some("3")).unwrap();
    pay(&mut s, &c, 1, "100.00").unwrap();
    let ops = s.claim_commerce(100, 100).unwrap();
    let p = &ops.iter().find(|o| o["opType"] == "commerce.sale.commit").unwrap()["payload"];
    assert!(p.get("quantityContract").is_none(), "a piece-only sale does not declare the contract");
    assert_eq!((p["consumption"][0]["qty"].clone(), p["lines"][0]["quantity"].clone()), (json!(3), json!("3")));
    assert_eq!(available(&s, "PZ"), 7000);
}

#[test]
fn mixed_cart_sells_piece_kilogram_litre_and_metre_with_exact_totals() {
    let mut s = setup("mixed", "5");
    let c = new_cart(&mut s, 1);
    add(&mut s, &c, 1, "PZA", Some("2")).unwrap();
    add(&mut s, &c, 2, "KGS", Some("1.250")).unwrap();
    add(&mut s, &c, 3, "LTS", Some("1.500")).unwrap();
    let v = add(&mut s, &c, 4, "MTS", Some("3.750")).unwrap();
    // Oracle in cents: 2x10.00 + 1.250x89.90 (112.375 -> 112.38) + 1.5x25.00 + 3.75x40.00.
    assert_eq!(v["totals"]["totalAmount"], "319.88");
    assert_eq!(add(&mut s, &c, 5, "LTS", Some("0.100")).unwrap_err(), "QTY_NOT_MULTIPLE_OF_STEP");
    pay(&mut s, &c, 1, "400.00").unwrap();
    assert_eq!([available(&s, "PZ"), available(&s, "KG"), available(&s, "LT"), available(&s, "MT")], [8000, 3750, 500, 250].map(|x: i64| x));
    // Set-qty re-validates against the rule the line was added under.
    let c2 = new_cart(&mut s, 2);
    let l = add(&mut s, &c2, 10, "KGS", Some("0.500")).unwrap();
    let line = l["lines"][0]["lineId"].as_str().unwrap().to_string();
    assert_eq!(s.cart_set_qty_text(&who("u1"), &c2, &id(50), &line, "0.001", 12).unwrap_err(), "QTY_BELOW_MINIMUM");
    let v = s.cart_set_qty_text(&who("u1"), &c2, &id(51), &line, "0.100", 12).unwrap();
    assert_eq!(v["lines"][0]["qtyMilli"], json!(100));
    assert_eq!(s.cart_set_qty_text(&who("u1"), &c2, &id(52), &line, "0", 12).unwrap()["lines"].as_array().unwrap().len(), 0);
}

#[test]
fn offline_refunds_of_a_fractional_sale_stay_blocked_and_history_still_reads() {
    let mut s = setup("refund", "5");
    let c = new_cart(&mut s, 1);
    add(&mut s, &c, 1, "KGS", Some("0.850")).unwrap();
    let sale = pay(&mut s, &c, 1, "100.00").unwrap();
    let policy = json!({ "version": 1, "windowDays": 30, "maxAmount": "5000.00", "nonReturnableProductIds": [], "supervisor": "ALWAYS", "cashLimit": "EXPECTED_CASH" });
    let q = s.refund_quote(&who("u1"), sale["saleId"].as_str(), None, &policy, 40).unwrap();
    let att = s.refund_begin(&who("u1"), &id(77), sale["saleId"].as_str().unwrap(), 40).unwrap()["attemptId"].as_str().unwrap().to_string();
    let req = json!({ "lines": [{ "lineId": q["lines"][0]["lineId"], "qty": 1, "disposition": "RESALABLE" }], "reason": { "code": "OTHER", "text": "x" } });
    assert_eq!(s.refund_confirm(&who("u1"), &actor("u1"), &att, &req, Some("sup"), &policy, &json!({ "cashierName": "Ana", "approverName": "Sara" }), 41).unwrap_err(), "FRACTIONAL_REFUND_NOT_AVAILABLE");
    let l = &q["lines"][0];
    assert_eq!((l["returnable"].clone(), l["reason"].clone(), l["availableQty"].clone()), (json!(false), json!("FRACTIONAL_REFUND_NOT_AVAILABLE"), json!(0)));
}

#[test]
fn hundreds_of_small_sales_never_drift() {
    let mut s = setup("many", "5");
    let mut sold = 0i64;
    for n in 1..=200u32 {
        let c = new_cart(&mut s, n);
        add(&mut s, &c, n, "KGS", Some("0.005")).unwrap();
        pay(&mut s, &c, n, "10.00").unwrap();
        sold += 5;
    }
    assert_eq!(available(&s, "KG"), 5000 - sold, "200 x 0.005 kg = exactly 1.000 kg");
    let (rows, sum): (i64, i64) = s.conn.query_row("SELECT COUNT(*),SUM(qty) FROM stock_consumption WHERE item_id='KG'", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!((rows, sum), (200, 1000));
}

// ---- scale readings (CP2-C): a weight becomes a quantity only after Rust re-checks the scale's own last reading ----
use runly_local_runtime_lib::scale::{check_for_sale, event, mark_applied, Dec, Frame};
fn reading(dev: &str, stable: bool, milli6: i64, unit: &str, now: i64) -> Value { event(dev, "LABSCALE1", "kg", Ok(Frame::Weight { stable, value: Dec(milli6), unit: unit.into() }), None, Some("PREVIEW"), now) }

#[test]
fn a_confirmed_stable_weight_becomes_the_quantity_and_is_used_once() {
    let mut s = setup("weight", "5");
    let c = new_cart(&mut s, 1);
    let ev = reading("scale-ok", true, 850_000, "kg", 1_000);
    let rid = ev["readingId"].as_str().unwrap();
    let w = check_for_sale("scale-ok", rid, 1_500).unwrap();
    assert_eq!((w.net.as_str(), w.unit.as_str()), ("0.85", "kg"));
    let src = json!({ "kind": "SCALE", "unit": w.unit, "deviceId": "scale-ok", "readingId": rid, "seq": w.seq, "simulated": w.simulated });
    let v = s.cart_add_weight(&who("u1"), &c, &id(20_001), "KG", &w.net, &src, 11).unwrap();
    assert_eq!((v["totals"]["totalAmount"].clone(), v["lines"][0]["qtyMilli"].clone(), v["lines"][0]["qtySource"]["kind"].clone()), (json!("76.42"), json!(850), json!("SCALE")));
    mark_applied(rid);
    assert_eq!(check_for_sale("scale-ok", rid, 1_600).unwrap_err(), "WEIGHT_ALREADY_APPLIED", "one weighing, one quantity");
    // A typed correction replaces the origin; a second kind of input makes the line MIXED.
    let line = v["lines"][0]["lineId"].as_str().unwrap().to_string();
    assert_eq!(s.cart_set_qty_text(&who("u1"), &c, &id(51), &line, "0.900", 12).unwrap()["lines"][0]["qtySource"]["kind"], "MANUAL");
}

#[test]
fn unstable_stale_malformed_foreign_or_imprecise_weights_are_never_applied() {
    // Unstable: the scale itself says the weight is moving.
    let e = reading("scale-u", false, 850_000, "kg", 1_000);
    assert_eq!(check_for_sale("scale-u", e["readingId"].as_str().unwrap(), 1_100).unwrap_err(), "WEIGHT_UNSTABLE");
    // Expired: only 3 seconds of validity.
    let e = reading("scale-s", true, 850_000, "kg", 1_000);
    assert_eq!(check_for_sale("scale-s", e["readingId"].as_str().unwrap(), 1_000 + 3_001).unwrap_err(), "WEIGHT_STALE");
    // Another unit is reported by the adapter as UNIT_MISMATCH and never converted.
    let e = reading("scale-g", true, 850_000, "g", 1_000);
    assert_eq!(check_for_sale("scale-g", e["readingId"].as_str().unwrap(), 1_100).unwrap_err(), "WEIGHT_UNIT_MISMATCH");
    // Zero is not a weight; a disconnection is not zero.
    let e = reading("scale-z", true, 0, "kg", 1_000);
    assert_eq!(check_for_sale("scale-z", e["readingId"].as_str().unwrap(), 1_100).unwrap_err(), "WEIGHT_ZERO");
    let e = event("scale-d", "LABSCALE1", "kg", Err("SCALE_DISCONNECTED".into()), None, Some("PREVIEW"), 1_000);
    assert_eq!(check_for_sale("scale-d", e["readingId"].as_str().unwrap(), 1_100).unwrap_err(), "WEIGHT_DISCONNECTED");
    let e = event("scale-m", "LABSCALE1", "kg", Err("SCALE_MALFORMED".into()), None, Some("PREVIEW"), 1_000);
    assert_eq!(check_for_sale("scale-m", e["readingId"].as_str().unwrap(), 1_100).unwrap_err(), "WEIGHT_MALFORMED");
    // A reading the operator did not see (another id) is not the scale's current one.
    let e = reading("scale-n", true, 850_000, "kg", 1_000);
    assert_eq!(check_for_sale("scale-n", "00000000-0000-4000-8000-00000000dead", 1_100).unwrap_err(), "WEIGHT_NOT_CURRENT");
    let _ = e;
    // More than three significant decimals would need rounding: refused, never rounded.
    let e = reading("scale-p", true, 850_500, "kg", 1_000);
    assert_eq!(check_for_sale("scale-p", e["readingId"].as_str().unwrap(), 1_100).unwrap_err(), "WEIGHT_PRECISION");
}

#[test]
fn a_weight_only_applies_to_a_kilogram_item_below_the_quota_and_the_item_rule() {
    let mut s = setup("weight-rules", "1");
    let c = new_cart(&mut s, 1);
    let src = |u: &str| json!({ "kind": "SCALE", "unit": u, "deviceId": "d", "readingId": "r", "seq": 1, "simulated": true });
    assert_eq!(s.cart_add_weight(&who("u1"), &c, &id(20_001), "LT", "0.500", &src("kg"), 11).unwrap_err(), "WEIGHT_UNIT_MISMATCH", "a litre item is not weighed");
    assert_eq!(s.cart_add_weight(&who("u1"), &c, &id(20_002), "PZ", "1", &src("kg"), 11).unwrap_err(), "WEIGHT_UNIT_MISMATCH");
    assert_eq!(s.cart_add_weight(&who("u1"), &c, &id(20_003), "KG", "0.850", &src("g"), 11).unwrap_err(), "WEIGHT_UNIT_MISMATCH", "grams are never converted");
    assert_eq!(s.cart_add_weight(&who("u1"), &c, &id(20_004), "KG", "1.250", &src("kg"), 11).unwrap_err(), "QUOTA_EXCEEDED:KG", "the quota still binds a weighed quantity");
    assert_eq!(s.cart_add_weight(&who("u1"), &c, &id(20_005), "KG", "0.003", &src("kg"), 11).unwrap_err(), "QTY_BELOW_MINIMUM");
}

#[test]
fn cart_reservations_follow_the_cart_lifecycle_for_pieces_and_measured_items() {
    let mut s = setup("reserve-lifecycle", "5");
    // Active cart: holds. Cancel: releases locally, no sale and no consumption. Same rule for a piece and a kilogram line.
    let c = new_cart(&mut s, 1);
    add(&mut s, &c, 1, "KGS", Some("0.850")).unwrap();
    add(&mut s, &c, 2, "PZA", Some("3")).unwrap();
    assert_eq!((available(&s, "KG"), available(&s, "PZ")), (4150, 7000));
    s.cart_cancel(&who("u1"), &c, &id(50_001), 40).unwrap();
    assert_eq!((available(&s, "KG"), available(&s, "PZ")), (5000, 10000), "cancel returns both reservations to the terminal's quota");
    let n = |s: &Store, t: &str| -> i64 { s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap() };
    assert_eq!((n(&s, "sale"), n(&s, "stock_consumption")), (0, 0), "releasing a reservation never writes a commercial result");
    // Replaying the same cancel operation is idempotent and releases nothing twice.
    s.cart_cancel(&who("u1"), &c, &id(50_001), 41).unwrap();
    assert_eq!(available(&s, "KG"), 5000);
    // Suspended: keeps the hold (until the hold expires); resumed: still holding; cancelled: freed.
    let c2 = new_cart(&mut s, 2);
    add(&mut s, &c2, 3, "KGS", Some("0.500")).unwrap();
    s.cart_suspend(&who("u1"), &c2, &id(50_002), 42).unwrap();
    assert_eq!(available(&s, "KG"), 4500, "a suspended cart keeps its hold");
    assert_eq!(s.cart_resume(&who("u1"), &c2, &id(50_003), 43).unwrap()["state"], "DRAFT");
    assert_eq!(available(&s, "KG"), 4500);
    s.cart_cancel(&who("u1"), &c2, &id(50_004), 44).unwrap();
    assert_eq!(available(&s, "KG"), 5000);
    // A confirmed sale is never released by cancelling its cart and consumes exactly what it sold.
    let c3 = new_cart(&mut s, 3);
    add(&mut s, &c3, 4, "KGS", Some("0.850")).unwrap();
    pay(&mut s, &c3, 3, "100.00").unwrap();
    assert_eq!(s.cart_cancel(&who("u1"), &c3, &id(50_005), 45).unwrap_err(), "CART_PAID");
    assert_eq!(available(&s, "KG"), 4150);
    // An abandoned DRAFT cart (screen forgot it, engine did not) keeps holding until it is cancelled: documented policy.
    let c4 = new_cart(&mut s, 4);
    add(&mut s, &c4, 5, "KGS", Some("0.850")).unwrap();
    assert_eq!(available(&s, "KG"), 3300);
    s.cart_cancel(&who("u1"), &c4, &id(50_006), 46).unwrap();
    assert_eq!(available(&s, "KG"), 4150);
}

#[test]
fn a_consolidated_sale_is_not_subtracted_twice_once_the_instance_reports_it_consumed() {
    let mut s = setup("no-double-count", "5");
    let q = |a: &str, item: &str, v: i64, assigned: &str, consumed: &str| json!({ "assignmentId": a, "itemId": item, "terminalId": "t1", "assigned": assigned, "consumedKnown": consumed, "version": v, "expiresAt": null });
    let c = new_cart(&mut s, 1);
    add(&mut s, &c, 1, "KGS", Some("0.850")).unwrap();
    add(&mut s, &c, 2, "PZA", Some("2")).unwrap();
    pay(&mut s, &c, 1, "1000.00").unwrap();
    assert_eq!((available(&s, "KG"), available(&s, "PZ")), (4150, 8000));
    // The instance already counts the sale in its totals but has NOT acknowledged the operation yet: the local count must stay.
    s.quota_install("co", "t1", &[q("q-kg", "KG", 2, "5", "0.85"), q("q-pz", "PZ", 2, "10", "2")], 50).unwrap();
    assert_eq!((available(&s, "KG"), available(&s, "PZ")), (3300, 6000), "before the acknowledgement the unit is counted by both sides: the conservative state");
    // Once the operation is acknowledged, the next newer quota row replaces the local count instead of adding to it.
    s.conn.execute("UPDATE outbox SET state='ACKNOWLEDGED' WHERE op_id IN (SELECT op_id FROM sale)", []).unwrap();
    s.quota_install("co", "t1", &[q("q-kg", "KG", 3, "5", "0.85"), q("q-pz", "PZ", 3, "10", "2")], 51).unwrap();
    assert_eq!((available(&s, "KG"), available(&s, "PZ")), (4150, 8000), "pieces and kilograms: 5 - 0.850 = 4.150 and 10 - 2 = 8, never subtracted twice");
    // A later sale is counted locally again until it is acknowledged and a newer quota row arrives.
    let c2 = new_cart(&mut s, 2);
    add(&mut s, &c2, 3, "KGS", Some("1.000")).unwrap();
    pay(&mut s, &c2, 2, "1000.00").unwrap();
    assert_eq!(available(&s, "KG"), 3150);
}
