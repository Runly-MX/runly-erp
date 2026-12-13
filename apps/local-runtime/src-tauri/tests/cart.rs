//! F02-B: local sale preparation on real SQLite: carts, reservations, quota, review, prepared snapshot.
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::PathBuf;

const MASTER: [u8; 32] = [9u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f02b-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
fn open(d: &PathBuf) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who<'a>(user: &'a str, terminal: &'a str) -> Who<'a> { Who { company: "co", outlet: "o1", terminal, user, can_discount: true, is_supervisor: false } }

fn row(item: &str, price: &str, rate: &str, included: bool, track: Option<bool>, ver: i64) -> Value {
    json!({ "productId": format!("p-{item}"), "rows": [{ "id": item, "productId": format!("p-{item}"), "variantId": null, "sku": format!("SKU-{item}"), "barcode": format!("750{item}"), "name": format!("Producto {item}"), "variantLabel": null,
        "priceMinor": 100, "price": price, "currency": "MXN", "tax": { "rate": rate, "included": included }, "priceVersion": ver, "active": true, "trackStock": track }] })
}
fn man(ids: &[&str]) -> Value {
    let mut v = ids.to_vec(); v.sort();
    json!({ "count": v.len(), "digest": ring::digest::digest(&ring::digest::SHA256, v.join(",").as_bytes()).as_ref().iter().map(|b| format!("{b:02x}")).collect::<String>(), "variantCount": 0, "variantDigest": ring::digest::digest(&ring::digest::SHA256, b"").as_ref().iter().map(|b| format!("{b:02x}")).collect::<String>() })
}
/// Catalog: A tracked 16% excl, B untracked 8% incl, C unknown stock, D tracked.
fn catalog(s: &mut Store) {
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row("A", "10.00", "16.0000", false, Some(true), 1), row("B", "33.33", "8.0000", true, Some(false), 1), row("C", "5.00", "0.0000", false, None, 1), row("D", "7.00", "16.0000", false, Some(true), 1)], "c", g, 2).unwrap();
    s.projection_finish("co", &man(&["p-A", "p-B", "p-C", "p-D"]), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
}
fn quota(s: &mut Store, item: &str, assigned: i64, version: i64, expires: Option<i64>) {
    s.quota_install("co", "t1", &[json!({ "assignmentId": format!("q-{item}"), "itemId": item, "terminalId": "t1", "assigned": assigned.to_string(), "consumedKnown": "0", "version": version, "expiresAt": expires })], 5).unwrap();
}
fn new_cart(s: &mut Store, w: &Who, n: u32) -> String { let c = id(n); s.cart_create(w, &id(1000 + n), &c, 10).unwrap(); c }
fn total(v: &Value) -> String { v["totals"]["totalAmount"].as_str().unwrap().to_string() }

#[test]
fn totals_use_the_exact_money_rules_and_survive_a_restart() {
    let d = dir("totals"); let mut s = open(&d); catalog(&mut s); quota(&mut s, "A", 10, 1, None);
    let w = who("u1", "t1"); let c = new_cart(&mut s, &w, 1);
    // A: 3 x 10.00 excl 16% = 30.00 + 4.80; B: 2 x 33.33 incl 8% = 66.66 (base 61.72 + tax 4.94)
    s.cart_add(&w, &c, &id(11), Some("SKU-A"), None, 3, 20).unwrap();
    let v = s.cart_add(&w, &c, &id(12), Some("750B"), None, 2, 21).unwrap();
    assert_eq!(total(&v), "101.46"); assert_eq!(v["totals"]["taxAmount"], "9.74");
    // Replaying the same op id after a lost reply changes nothing.
    assert_eq!(total(&s.cart_add(&w, &c, &id(12), Some("750B"), None, 2, 22).unwrap()), "101.46");
    drop(s);
    let mut s = open(&d); // closed and reopened
    let v = s.cart_get(&w, &c, 30).unwrap();
    assert_eq!((total(&v), v["state"].clone(), v["lines"].as_array().unwrap().len()), ("101.46".into(), json!("DRAFT"), 2));
    // The sealed body is not recoverable from the file or its WAL.
    s.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)").unwrap();
    for f in ["store.db", "store.db-wal"] { if let Ok(b) = std::fs::read(d.join(f)) { let t = String::from_utf8_lossy(&b); assert!(!t.contains("101.46"), "amounts in clear in {f}"); } }
    // No sale artifacts exist: preparing a sale is not selling.
    for t in ["journal", "outbox", "folio_issued", "commercial_identity"] { assert_eq!(s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get::<_, i64>(0)).unwrap(), 0, "{t}"); }
}

#[test]
fn repeated_scan_raises_the_line_and_a_retry_does_not() {
    let d = dir("scan"); let mut s = open(&d); catalog(&mut s); quota(&mut s, "A", 10, 1, None);
    let w = who("u1", "t1"); let c = new_cart(&mut s, &w, 1);
    s.cart_add(&w, &c, &id(11), Some("SKU-A"), None, 1, 20).unwrap();
    s.cart_add(&w, &c, &id(12), Some("750A"), None, 1, 21).unwrap(); // second physical scan (barcode of the same item)
    s.cart_add(&w, &c, &id(12), Some("750A"), None, 1, 22).unwrap(); // duplicate delivery of the SAME scan event id
    let v = s.cart_get(&w, &c, 23).unwrap();
    assert_eq!(v["lines"].as_array().unwrap().len(), 1); assert_eq!(v["lines"][0]["qty"], 2);
    assert_eq!(s.cart_add(&w, &c, &id(13), Some("nope"), None, 1, 24).unwrap_err(), "ITEM_NOT_FOUND");
    assert_eq!(s.cart_add(&w, &c, &id(14), Some("SKU-A"), None, 0, 24).unwrap_err(), "INVALID_QTY");
    assert_eq!(s.cart_add(&w, &c, &id(15), Some("SKU-A"), None, -3, 24).unwrap_err(), "INVALID_QTY");
    // Quantity edits and removal.
    let line = v["lines"][0]["lineId"].as_str().unwrap().to_string();
    assert_eq!(total(&s.cart_set_qty(&w, &c, &id(16), &line, 5, 25).unwrap()), "58.00");
    assert_eq!(s.cart_set_qty(&w, &c, &id(17), &line, 0, 26).unwrap()["lines"].as_array().unwrap().len(), 0);
}

#[test]
fn stock_is_never_assumed_unlimited_and_the_last_unit_goes_to_one_cart() {
    let d = dir("stock"); let mut s = open(&d); catalog(&mut s);
    let w = who("u1", "t1"); let c1 = new_cart(&mut s, &w, 1); let c2 = new_cart(&mut s, &w, 2);
    assert_eq!(s.cart_add(&w, &c1, &id(11), Some("SKU-A"), None, 1, 20).unwrap_err(), "NO_VALID_QUOTA:".to_string() + "A", "tracked with no quota is blocked");
    assert!(s.cart_add(&w, &c1, &id(12), Some("SKU-C"), None, 1, 20).unwrap_err().starts_with("STOCK_UNKNOWN"), "unknown stock is blocked, not unlimited");
    assert!(s.cart_add(&w, &c1, &id(13), Some("SKU-B"), None, 50, 20).is_ok(), "explicitly untracked sells freely");
    quota(&mut s, "A", 3, 1, None);
    s.cart_add(&w, &c1, &id(14), Some("SKU-A"), None, 2, 21).unwrap();
    assert!(s.cart_add(&w, &c2, &id(15), Some("SKU-A"), None, 2, 22).unwrap_err().starts_with("QUOTA_EXCEEDED"), "only 1 left for the second cart");
    s.cart_add(&w, &c2, &id(16), Some("SKU-A"), None, 1, 23).unwrap(); // the last unit
    assert!(s.cart_add(&w, &c1, &id(17), Some("SKU-A"), None, 1, 24).unwrap_err().starts_with("QUOTA_EXCEEDED"));
    // Cancelling frees it; reducing a line frees part of it.
    s.cart_cancel(&w, &c2, &id(18), 25).unwrap();
    s.cart_add(&w, &c1, &id(19), Some("SKU-A"), None, 1, 26).unwrap();
    let status = s.quota_status("co", 27).unwrap();
    assert_eq!((status["quotas"][0]["reserved"].clone(), status["quotas"][0]["available"].clone()), (json!(3), json!(0)));
    // Expired quota blocks new reservations.
    assert!(s.cart_add(&w, &c1, &id(20), Some("SKU-B"), None, 1, 28).is_ok());
    quota(&mut s, "D", 5, 1, Some(100));
    assert!(s.cart_add(&w, &c1, &id(21), Some("SKU-D"), None, 1, 200).unwrap_err().starts_with("NO_VALID_QUOTA"));
}

#[test]
fn two_handles_racing_for_the_last_unit_never_both_win() {
    let d = dir("race"); let mut s = open(&d); catalog(&mut s); quota(&mut s, "A", 1, 1, None);
    let w = who("u1", "t1"); let carts: Vec<String> = (1..=6).map(|n| new_cart(&mut s, &w, n)).collect(); drop(s);
    let hs: Vec<_> = carts.into_iter().enumerate().map(|(i, c)| { let d = d.clone(); std::thread::spawn(move || {
        let mut s = Store::open(&d.join("store.db"), &MASTER).unwrap(); let w = who("u1", "t1");
        loop { match s.cart_add(&w, &c, &id(500 + i as u32), Some("SKU-A"), None, 1, 50) { Err(e) if e.contains("DB_BUSY") => std::thread::sleep(std::time::Duration::from_millis(5)), r => return r.is_ok() } } }) }).collect();
    let winners = hs.into_iter().map(|h| h.join().unwrap()).filter(|x| *x).count();
    assert_eq!(winners, 1);
    let s = open(&d); assert_eq!(s.conn.query_row("SELECT COALESCE(SUM(qty),0) FROM cart_reserve", [], |r| r.get::<_, i64>(0)).unwrap(), 1000);
}

#[test]
fn suspend_resume_hold_expiry_takeover_and_isolation() {
    let d = dir("susp"); let mut s = open(&d); catalog(&mut s); quota(&mut s, "A", 2, 1, None);
    let w1 = who("u1", "t1"); let w2 = who("u2", "t1"); let c = new_cart(&mut s, &w1, 1);
    s.cart_add(&w1, &c, &id(11), Some("SKU-A"), None, 2, 20).unwrap();
    assert_eq!(s.cart_suspend(&w1, &c, &id(12), 21).unwrap()["state"], "SUSPENDED");
    // While suspended it still holds its units.
    let other = new_cart(&mut s, &w2, 2);
    assert!(s.cart_add(&w2, &other, &id(13), Some("SKU-A"), None, 1, 22).unwrap_err().starts_with("QUOTA_EXCEEDED"));
    // A DRAFT of another operator cannot be edited; a suspended one can be taken over on this terminal, and it is recorded.
    assert_eq!(s.cart_set_qty(&w2, &other, &id(14), "x", 1, 23).unwrap_err(), "LINE_NOT_FOUND");
    let mine = new_cart(&mut s, &w1, 3);
    assert_eq!(s.cart_add(&w2, &mine, &id(15), Some("SKU-B"), None, 1, 24).unwrap_err(), "CART_OWNED_BY_OTHER");
    // After the hold, units go back to the pool; resuming re-reserves or flags the loss.
    assert_eq!(s.cart_expire_holds("co", 21 + 12 * 3_600_000 + 1).unwrap(), 1);
    s.cart_add(&w2, &other, &id(16), Some("SKU-A"), None, 2, 100_000_000).unwrap(); // another cart took them
    let v = s.cart_resume(&w2, &c, &id(17), 100_000_001).unwrap();
    assert_eq!((v["state"].clone(), v["operatorId"].clone(), v["reservationReleased"].clone()), (json!("DRAFT"), json!("u2"), json!(true)));
    assert!(v["review"].as_array().unwrap().iter().any(|r| r["reason"] == "RESERVATION_LOST"), "never silently accepted");
    assert_eq!(s.cart_add(&w2, &c, &id(18), Some("SKU-B"), None, 1, 100_000_002).unwrap_err(), "REVIEW_REQUIRED");
    // Other terminal / other company see nothing.
    let t2 = who("u1", "t2"); assert_eq!(s.cart_get(&t2, &c, 1).unwrap_err(), "CART_NOT_FOUND");
    let co2 = Who { company: "co2", ..who("u1", "t1") }; assert_eq!(s.cart_get(&co2, &c, 1).unwrap_err(), "CART_NOT_FOUND");
    // Cancel releases; only a supervisor cancels a colleague's cart.
    assert_eq!(s.cart_cancel(&w1, &other, &id(19), 100_000_003).unwrap_err(), "CART_OWNED_BY_OTHER");
    let sup = Who { is_supervisor: true, ..who("u3", "t1") };
    assert_eq!(s.cart_cancel(&sup, &other, &id(20), 100_000_004).unwrap()["state"], "CANCELLED");
    assert_eq!(s.cart_create(&w1, &id(1001), &id(77), 1).unwrap()["cartId"], json!(id(1)), "create replay returns the same cart");
}

#[test]
fn discounts_follow_authority_and_amounts_match_money_rules() {
    let d = dir("disc"); let mut s = open(&d); catalog(&mut s);
    let w = who("u1", "t1"); let c = new_cart(&mut s, &w, 1);
    let v = s.cart_add(&w, &c, &id(11), Some("SKU-B"), None, 3, 20).unwrap(); let line = v["lines"][0]["lineId"].as_str().unwrap().to_string();
    let none = Who { can_discount: false, ..who("u1", "t1") };
    assert_eq!(s.cart_discount(&none, &c, &id(12), &line, "PERCENT", "5.0000", None, 21).unwrap_err(), "DISCOUNT_NOT_AUTHORIZED");
    // 5% of 99.99 = 5.00 (half up) -> 94.99 incl 8%.
    let v = s.cart_discount(&w, &c, &id(13), &line, "PERCENT", "5.0000", None, 22).unwrap();
    assert_eq!(v["lines"][0]["discount"]["amount"], "5.00"); assert_eq!(total(&v), "94.99");
    assert_eq!(s.cart_discount(&w, &c, &id(14), &line, "PERCENT", "10.0001", None, 23).unwrap_err(), "SUPERVISOR_REQUIRED");
    assert_eq!(s.cart_discount(&w, &c, &id(15), &line, "PERCENT", "30.0000", Some("u1"), 24).unwrap_err(), "SUPERVISOR_MUST_DIFFER");
    let v = s.cart_discount(&w, &c, &id(16), &line, "PERCENT", "30.0000", Some("sup"), 25).unwrap();
    assert_eq!(v["authorizations"][0]["approvedBy"], "sup");
    assert_eq!(s.cart_discount(&w, &c, &id(17), &line, "AMOUNT", "1000", None, 26).unwrap_err(), "INVALID_DISCOUNT", "no 10.00 by accident");
    assert_eq!(s.cart_discount(&w, &c, &id(18), &line, "AMOUNT", "100.00", Some("sup"), 27).unwrap_err(), "DISCOUNT_EXCEEDS_LINE");
    assert_eq!(s.cart_discount(&w, &c, &id(19), &line, "AMOUNT", "1.00", None, 28).unwrap()["lines"][0]["discount"]["amount"], "1.00");
    assert_eq!(total(&s.cart_discount(&w, &c, &id(20), &line, "NONE", "", None, 29).unwrap()), "99.99");
}

#[test]
fn catalog_changes_are_flagged_never_applied_silently_and_must_be_reviewed() {
    let d = dir("review"); let mut s = open(&d); catalog(&mut s); quota(&mut s, "A", 5, 1, None);
    let w = who("u1", "t1"); let c = new_cart(&mut s, &w, 1);
    s.cart_add(&w, &c, &id(11), Some("SKU-A"), None, 2, 20).unwrap(); s.cart_add(&w, &c, &id(12), Some("SKU-B"), None, 1, 21).unwrap();
    let before = total(&s.cart_get(&w, &c, 22).unwrap());
    // Server update: A price 10 -> 12 and B deactivated, activated atomically.
    let (g, f) = s.projection_begin("co", 30).unwrap();
    let mut b = row("B", "33.33", "8.0000", true, Some(false), 2); b["rows"][0]["active"] = json!(false);
    s.apply_projection_page("co", &[row("A", "12.00", "16.0000", false, Some(true), 2), b], "c2", g, 31).unwrap();
    assert_eq!(total(&s.cart_get(&w, &c, 31).unwrap()), before, "staged data does not touch an open cart");
    s.projection_finish("co", &man(&["p-A", "p-B", "p-C", "p-D"]), f, g, &json!({ "projectionVersion": 2 }), 32).unwrap();
    assert_eq!(s.projection_status("co").unwrap()["currency"], "MXN", "a pass without currency keeps the known one (till open needs it)");
    let v = s.cart_get(&w, &c, 33).unwrap();
    let reasons: Vec<String> = v["review"].as_array().unwrap().iter().map(|r| r["reason"].as_str().unwrap().to_string()).collect();
    assert!(reasons.contains(&"PRICE_CHANGED".to_string()) && reasons.contains(&"INACTIVE".to_string()), "{reasons:?}");
    assert_eq!(total(&v), before, "amounts the operator reviewed do not move by themselves");
    assert_eq!(s.cart_prepare(&w, &c, &id(13), &before, 34).unwrap_err(), "REVIEW_REQUIRED");
    let v = s.cart_accept_changes(&w, &c, &id(14), 35).unwrap();
    assert_eq!(v["lines"].as_array().unwrap().len(), 1, "the deactivated product is dropped, not kept because it was added earlier");
    assert_eq!(total(&v), "27.84"); assert!(v["review"].as_array().unwrap().is_empty());
    assert!(s.cart_prepare(&w, &c, &id(15), "27.84", 36).is_ok());
    // An invalidated catalog blocks everything, including a prepared cart.
    s.projection_invalidate("co", 40).unwrap();
    let v = s.cart_get(&w, &c, 41).unwrap();
    assert_eq!((v["state"].clone(), v["review"][0]["reason"].clone()), (json!("DRAFT"), json!("CATALOG_INVALIDATED")));
    assert_eq!(s.cart_prepare(&w, &c, &id(16), "27.84", 42).unwrap_err(), "PROJECTION_INCOMPLETE");
    assert_eq!(s.cart_add(&w, &c, &id(17), Some("SKU-A"), None, 1, 43).unwrap_err(), "REVIEW_REQUIRED");
}

#[test]
fn prepare_freezes_a_verifiable_snapshot_and_refuses_a_manipulated_total() {
    let d = dir("prep"); let mut s = open(&d); catalog(&mut s); quota(&mut s, "A", 5, 1, None);
    let w = who("u1", "t1"); let c = new_cart(&mut s, &w, 1);
    assert_eq!(s.cart_prepare(&w, &c, &id(10), "0.00", 20).unwrap_err(), "CART_EMPTY");
    s.cart_add(&w, &c, &id(11), Some("SKU-A"), None, 2, 21).unwrap();
    assert_eq!(s.cart_prepare(&w, &c, &id(12), "1.00", 22).unwrap_err(), "TOTAL_MISMATCH", "the UI cannot dictate the total");
    let v = s.cart_prepare(&w, &c, &id(13), "23.20", 23).unwrap();
    assert_eq!(v["state"], "READY_FOR_PAYMENT");
    let hash = v["preparedHash"].as_str().unwrap().to_string();
    let p = s.cart_prepared(&w, &c, &hash).unwrap();
    assert_eq!((p["contract"].clone(), p["totals"]["totalAmount"].clone(), p["reservations"][0]["qtyMilli"].clone()), (json!("runly.prepared-sale/v1"), json!("23.20"), json!(2000)));
    assert_eq!(s.cart_prepared(&w, &c, &"0".repeat(64)).unwrap_err(), "PREPARED_CHANGED");
    // Editing reopens it: the old hash is dead and no payment state exists anywhere.
    assert_eq!(s.cart_add(&w, &c, &id(14), Some("SKU-A"), None, 1, 24).unwrap_err(), "CART_NOT_EDITABLE");
    let v = s.cart_suspend(&w, &c, &id(15), 25).unwrap(); assert!(v["preparedHash"].is_null());
    assert_eq!(s.cart_prepared(&w, &c, &hash).unwrap_err(), "NOT_PREPARED");
    // Tampering with the stored cart (outside the runtime) is detected on read.
    s.conn.execute("UPDATE cart SET body=body||x'00' WHERE cart_id=?1", [&c]).unwrap();
    assert!(s.cart_get(&w, &c, 26).is_err());
    for t in ["journal", "outbox", "folio_issued", "commercial_identity"] { assert_eq!(s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get::<_, i64>(0)).unwrap(), 0, "{t}: no sale artifacts"); }
}

#[test]
fn restore_keeps_carts_without_inventing_stock_and_quota_updates_respect_versions() {
    let d = dir("rest"); let mut s = open(&d); catalog(&mut s); quota(&mut s, "A", 2, 3, None);
    let w = who("u1", "t1"); let c = new_cart(&mut s, &w, 1); s.cart_add(&w, &c, &id(11), Some("SKU-A"), None, 2, 20).unwrap();
    quota(&mut s, "A", 99, 2, None); // an older assignment version never overwrites a newer one
    assert_eq!(s.quota_status("co", 30).unwrap()["quotas"][0]["assigned"], 2);
    // Another terminal's quota is never installed here.
    s.quota_install("co", "t1", &[json!({ "assignmentId": "q-A", "itemId": "A", "terminalId": "t1", "assigned": "2", "consumedKnown": "0", "version": 3 }), json!({ "assignmentId": "x", "itemId": "D", "terminalId": "t9", "assigned": "9", "consumedKnown": "0", "version": 1 })], 31).unwrap();
    assert_eq!(s.quota_status("co", 32).unwrap()["quotas"].as_array().unwrap().len(), 1);
    // Assignment withdrawn by the server: the existing cart is not silently extended.
    s.quota_install("co", "t1", &[], 33).unwrap();
    let w2 = who("u1", "t1"); let c2 = new_cart(&mut s, &w2, 2);
    assert!(s.cart_add(&w2, &c2, &id(12), Some("SKU-A"), None, 1, 34).unwrap_err().starts_with("NO_VALID_QUOTA"));
}

/// Release measurements of the cart engine: `cargo test --release --test cart -- --ignored --nocapture`.
#[test]
#[ignore]
fn bench_cart() {
    use std::time::Instant;
    let med = |v: &mut Vec<u128>| { v.sort(); v[v.len() / 2] as f64 / 1000.0 };
    for n in [3_000usize, 10_000, 50_000, 100_000] {
        let d = dir(&format!("bcart{n}")); let mut s = open(&d);
        let ids: Vec<String> = (0..n).map(|i| format!("p{i}")).collect();
        let (g, f) = s.projection_begin("co", 1).unwrap();
        for ch in ids.chunks(500) { let items: Vec<Value> = ch.iter().map(|i| { let mut r = row(i, "10.00", "16.0000", false, Some(false), 1); r["productId"] = json!(format!("pp-{i}")); r }).collect(); s.apply_projection_page("co", &items, "c", g, 2).unwrap(); }
        let pids: Vec<String> = ids.iter().map(|i| format!("pp-{i}")).collect(); let pr: Vec<&str> = pids.iter().map(|x| x.as_str()).collect();
        s.projection_finish("co", &man(&pr), f, g, &json!({}), 3).unwrap();
        let w = who("u1", "t1"); let c = new_cart(&mut s, &w, 1);
        let (mut add, mut qty) = (vec![], vec![]);
        for i in 0..60u32 { let t = Instant::now(); s.cart_add(&w, &c, &id(2000 + i), Some(&format!("SKU-p{}", (i as usize * 97) % n)), None, 1, 20).unwrap(); add.push(t.elapsed().as_micros()); }
        let v = s.cart_get(&w, &c, 21).unwrap(); let line = v["lines"][0]["lineId"].as_str().unwrap().to_string();
        for i in 0..40u32 { let t = Instant::now(); s.cart_set_qty(&w, &c, &id(3000 + i), &line, 2 + (i as i64 % 5), 22).unwrap(); qty.push(t.elapsed().as_micros()); }
        let t = Instant::now(); let v = s.cart_get(&w, &c, 23).unwrap(); let get_ms = t.elapsed().as_micros() as f64 / 1000.0;
        let total = v["totals"]["totalAmount"].as_str().unwrap().to_string();
        let t = Instant::now(); s.cart_prepare(&w, &c, &id(4000), &total, 24).unwrap(); let prep = t.elapsed().as_micros() as f64 / 1000.0;
        let t = Instant::now(); s.cart_suspend(&w, &c, &id(4001), 25).unwrap(); s.cart_resume(&w, &c, &id(4002), 26).unwrap(); let sr = t.elapsed().as_micros() as f64 / 1000.0;
        println!("CARTBENCH n={n} add_p50={:.2}ms setQty_p50={:.2}ms get(60 lines)={get_ms:.2}ms prepare={prep:.2}ms suspend+resume={sr:.2}ms", med(&mut add), med(&mut qty));
    }
}
