//! F02-C on real SQLite: cash session, atomic charge, idempotency, fault injection (in-process errors AND real
//! process aborts), stock consumption, folios, movements, count/close, restart recovery and protection.
mod common;
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::sale::{set_fault, FAULT_POINTS};
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::Path;

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> common::TempDir { common::TempDir::new(std::env::temp_dir().join(format!("runly-f02c-{name}-{}", std::process::id())), true) }

/// F05-C0: today's projection code writes the unit-rule columns schema v18 adds. A store written under an older schema lends them
/// for the seeding and drops them before the upgrade (the quantity columns of those fixtures are exact-scale values written by
/// today's code, so the real before/after proof is the history lab, which seeds with the previous runtime).
fn lend_exact(s: &Store) { for t in ["catalog_item", "catalog_stage_item"] { for c in ["quantity_unit", "quantity_min", "quantity_step", "image_ref"] { s.conn.execute(&format!("ALTER TABLE {t} ADD COLUMN {c} TEXT"), []).unwrap(); } } }
fn unlend_exact(s: &Store) { for t in ["catalog_item", "catalog_stage_item"] { for c in ["quantity_unit", "quantity_min", "quantity_step", "image_ref"] { s.conn.execute(&format!("ALTER TABLE {t} DROP COLUMN {c}"), []).unwrap(); } } }
fn open(d: &Path) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn count(s: &Store, t: &str) -> i64 { s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap() }

fn row(item: &str, price: &str, rate: &str, track: Option<bool>, ver: i64) -> Value {
    json!({ "productId": format!("p-{item}"), "rows": [{ "id": item, "productId": format!("p-{item}"), "variantId": null, "sku": format!("SKU-{item}"), "barcode": format!("750{item}"), "name": format!("Producto {item}"), "variantLabel": null,
        "priceMinor": 100, "price": price, "currency": "MXN", "tax": { "rate": rate, "included": false }, "priceVersion": ver, "active": true, "trackStock": track }] })
}
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn catalog(s: &mut Store, a_price: &str, ver: i64) {
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row("A", a_price, "16.0000", Some(true), ver), row("E", "185.50", "0.0000", Some(false), 1)], "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 2, "digest": hexsha(b"p-A,p-E"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": ver, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
}
fn setup(d: &Path, folios: i64, quota_a: i64) -> Store {
    let mut s = open(d);
    catalog(&mut s, "10.00", 1);
    s.quota_install("co", "t1", &[json!({ "assignmentId": "q-A", "itemId": "A", "terminalId": "t1", "assigned": quota_a.to_string(), "consumedKnown": "0", "version": 1, "expiresAt": null })], 5).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": folios, "epoch": 0 }), 5).unwrap();
    s
}
/// A prepared cart: `n` distinguishes ids; returns (cart, hash, total).
fn ready(s: &mut Store, w: &Who, n: u32, items: &[(&str, i64)]) -> (String, String, String) {
    let c = id(n);
    s.cart_create(w, &id(10_000 + n), &c, 10).unwrap();
    for (i, (code, q)) in items.iter().enumerate() { s.cart_add(w, &c, &id(20_000 + n * 10 + i as u32), Some(code), None, *q, 11).unwrap(); }
    let total = s.cart_get(w, &c, 12).unwrap()["totals"]["totalAmount"].as_str().unwrap().to_string();
    let v = s.cart_prepare(w, &c, &id(30_000 + n), &total, 13).unwrap();
    (c, v["preparedHash"].as_str().unwrap().to_string(), total)
}
fn cash(t: &str) -> Value { json!([{ "method": "CASH", "tendered": t }]) }
fn open_till(s: &mut Store, w: &Who, opening: &str) -> Value { s.till_open(w, &actor(w.user), &id(1), opening, &json!([]), 1).unwrap() }
fn charge(s: &mut Store, w: &Who, attempt: u32, cart: &str, hash: &str, tendered: &str) -> Result<Value, String> {
    s.charge_begin(w, &id(attempt), cart, hash, 20)?;
    s.charge_confirm(w, &actor(w.user), &id(attempt), &cash(tendered), &json!({}), 1, 21)
}

#[test]
fn cash_sale_is_one_atomic_record_with_exact_change() {
    let d = dir("happy"); let mut s = setup(&d, 500, 10); let w = who("u1");
    open_till(&mut s, &w, "500.00");
    let (c, h, total) = ready(&mut s, &w, 1, &[("SKU-E", 1)]);
    assert_eq!(total, "185.50");
    let r = charge(&mut s, &w, 100, &c, &h, "200.00").unwrap();
    assert_eq!((r["total"].clone(), r["tendered"].clone(), r["change"].clone(), r["folio"].clone()), (json!("185.50"), json!("200.00"), json!("14.50"), json!("T1-00000001")));
    assert_eq!(r["receiptIntact"], true); assert_eq!(r["sync"], "PENDING_SYNC");
    // Every part exists exactly once.
    for (t, n) in [("sale", 1), ("sale_payment", 1), ("folio_issued", 1), ("commercial_identity", 1), ("journal", 2), ("outbox", 2), ("cash_movement", 2), ("stock_consumption", 0)] { assert_eq!(count(&s, t), n, "{t}"); }
    // The drawer gains 185.50, not the 200.00 handed over.
    let cur = s.till_current(&w, true).unwrap();
    assert_eq!(cur["summary"]["cashSales"], "185.50"); assert_eq!(cur["summary"]["expected"], "685.50");
    assert_eq!(s.cart_get(&w, &c, 30).unwrap()["state"], "PAID");
    assert_eq!(s.cart_cancel(&w, &c, &id(99), 31).unwrap_err(), "CART_PAID");
    // Commercial operations are never picked up by the generic push.
    assert!(s.claim_batch(1_000_000, 50).unwrap().is_empty());
    // The receipt carries the snapshot, not today's catalog.
    assert_eq!(r["receipt"]["lines"][0]["snapshot"]["unitPrice"], "185.50"); assert_eq!(r["receipt"]["notice"], "Comprobante de venta. No es un CFDI.");
}

#[test]
fn cash_input_is_validated_and_other_methods_are_refused() {
    let d = dir("cashin"); let mut s = setup(&d, 500, 10); let w = who("u1");
    open_till(&mut s, &w, "0");
    let (c, h, _) = ready(&mut s, &w, 1, &[("SKU-E", 1)]);
    s.charge_begin(&w, &id(100), &c, &h, 20).unwrap();
    let a = actor("u1");
    for (t, e) in [("185.49", "INSUFFICIENT_CASH"), ("10.005", "INVALID_AMOUNT"), ("-200", "INVALID_AMOUNT"), ("abc", "INVALID_AMOUNT"), ("", "INVALID_AMOUNT"), ("1e3", "INVALID_AMOUNT"), ("999999999999999.00", "INVALID_AMOUNT")] {
        assert_eq!(s.charge_confirm(&w, &a, &id(100), &cash(t), &json!({}), 1, 21).unwrap_err(), e, "{t}");
    }
    assert_eq!(s.charge_confirm(&w, &a, &id(100), &json!([{ "method": "CARD", "amount": "185.50" }]), &json!({}), 1, 21).unwrap_err(), "INVALID_PAYMENT"); // cards are tenders (charge_tender), never inline
    assert_eq!(s.charge_confirm(&w, &a, &id(100), &json!([{ "method": "TRANSFER" }]), &json!({}), 1, 21).unwrap_err(), "PAYMENT_METHOD_UNAVAILABLE_OFFLINE");
    assert_eq!(s.charge_confirm(&w, &a, &id(100), &json!([{ "method": "CASH", "tendered": "100.00" }, { "method": "CASH", "tendered": "100.00" }]), &json!({}), 1, 21).unwrap_err(), "INVALID_PAYMENT");
    assert_eq!(count(&s, "sale") + count(&s, "folio_issued"), 0, "rejected payments leave nothing");
    // Exact payment and a large amount.
    let r = s.charge_confirm(&w, &a, &id(100), &cash("185.50"), &json!({}), 1, 22).unwrap();
    assert_eq!(r["change"], "0.00");
    let (c2, h2, _) = ready(&mut s, &w, 2, &[("SKU-E", 1000)]);
    let r = charge(&mut s, &w, 101, &c2, &h2, "200000.00").unwrap();
    assert_eq!((r["total"].clone(), r["change"].clone()), (json!("185500.00"), json!("14500.00")));
}

#[test]
fn retries_never_create_a_second_sale() {
    let d = dir("idem"); let mut s = setup(&d, 500, 10); let w = who("u1"); let a = actor("u1");
    open_till(&mut s, &w, "100.00");
    let (c, h, _) = ready(&mut s, &w, 1, &[("SKU-A", 2)]);
    let first = charge(&mut s, &w, 100, &c, &h, "50.00").unwrap();
    // Double click / double Enter / lost IPC reply: the same attempt returns the same sale.
    for _ in 0..3 { let again = s.charge_confirm(&w, &a, &id(100), &cash("50.00"), &json!({}), 1, 22).unwrap(); assert_eq!((again["saleId"].clone(), again["replayed"].clone()), (first["saleId"].clone(), json!(true))); }
    // Same attempt, different content: grave conflict.
    assert_eq!(s.charge_confirm(&w, &a, &id(100), &cash("60.00"), &json!({}), 1, 23).unwrap_err(), "ATTEMPT_CONFLICT");
    // A new attempt on the paid cart: refused with the original sale.
    let b = s.charge_begin(&w, &id(101), &c, &h, 24).unwrap();
    assert_eq!((b["reason"].clone(), b["saleId"].clone()), (json!("ALREADY_CHARGED"), first["saleId"].clone()));
    for (t, n) in [("sale", 1), ("sale_payment", 1), ("folio_issued", 1), ("stock_consumption", 1)] { assert_eq!(count(&s, t), n, "{t}"); }
    assert_eq!(s.till_current(&w, true).unwrap()["summary"]["cashSales"], "23.20");
    // A second begin while one is live adopts it (one charge per cart at a time).
    let (c2, h2, _) = ready(&mut s, &w, 2, &[("SKU-E", 1)]);
    s.charge_begin(&w, &id(102), &c2, &h2, 25).unwrap();
    assert_eq!(s.charge_begin(&w, &id(103), &c2, &h2, 26).unwrap()["attemptId"], json!(id(102)));
    // Unknown attempt cannot charge.
    assert_eq!(s.charge_confirm(&w, &a, &id(104), &cash("500.00"), &json!({}), 1, 27).unwrap_err(), "ATTEMPT_UNKNOWN");
}

/// Commercial effects of the store, to compare before/after an interrupted charge.
fn effects(s: &Store) -> Vec<i64> {
    ["sale", "sale_payment", "folio_issued", "commercial_identity", "stock_consumption", "cash_movement", "journal", "outbox"].iter().map(|t| count(s, t)).collect::<Vec<_>>()
        .into_iter().chain([s.conn.query_row("SELECT COUNT(*) FROM cart WHERE state='PAID'", [], |r| r.get(0)).unwrap(), s.conn.query_row("SELECT COALESCE(SUM(qty),0) FROM cart_reserve", [], |r| r.get(0)).unwrap()]).collect()
}
/// `units`: stock-tracked units the sale consumes (0 for untracked items).
fn assert_all_or_nothing(s: &Store, before: &[i64], committed: bool, units: i64) {
    let after = effects(s);
    if committed {
        assert_eq!(after[..8], before[..8].iter().zip([1, 1, 1, 1, i64::from(units > 0), 1, 1, 1]).map(|(a, b)| a + b).collect::<Vec<_>>()[..], "complete sale");
        assert_eq!(after[8], before[8] + 1); assert_eq!(after[9], before[9] - units * 1000, "reservation became consumption");
    } else {
        assert_eq!(after, before, "nothing partial");
    }
    assert!(s.verify_integrity().unwrap()["ok"] == json!(true));
}

#[test]
fn an_injected_failure_at_any_point_rolls_everything_back_and_the_retry_succeeds() {
    let d = dir("faults"); let mut s = setup(&d, 500, 50); let w = who("u1"); let a = actor("u1");
    open_till(&mut s, &w, "0");
    for (i, p) in FAULT_POINTS.iter().enumerate() {
        let (c, h, _) = ready(&mut s, &w, 10 + i as u32, &[("SKU-A", 2)]);
        let att = id(200 + i as u32);
        s.charge_begin(&w, &att, &c, &h, 20).unwrap();
        let before = effects(&s);
        set_fault(Some(p));
        let r = s.charge_confirm(&w, &a, &att, &cash("100.00"), &json!({}), 1, 21);
        set_fault(None);
        if *p == "postcommit" {
            // The commit happened; only the reply was lost. Asking again gives the original sale.
            assert!(r.is_err()); assert_all_or_nothing(&s, &before, true, 2);
            assert_eq!(s.charge_status(&w, &att).unwrap()["attemptState"], "CONFIRMED");
            assert_eq!(s.charge_confirm(&w, &a, &att, &cash("100.00"), &json!({}), 1, 22).unwrap()["replayed"], true);
        } else {
            assert_eq!(r.unwrap_err(), format!("FAULT_INJECTED:{p}"));
            assert_all_or_nothing(&s, &before, false, 2);
            assert_eq!(s.charge_status(&w, &att).unwrap()["state"], "STARTED");
            let ok = s.charge_confirm(&w, &a, &att, &cash("100.00"), &json!({}), 1, 22).unwrap();
            assert_eq!(ok["replayed"], false);
            assert_all_or_nothing(&s, &before, true, 2);
        }
    }
    // Folios stayed gap-free: a rolled-back charge never consumes a number.
    let n: Vec<i64> = s.conn.prepare("SELECT number FROM folio_issued ORDER BY number").unwrap().query_map([], |r| r.get(0)).unwrap().map(|x| x.unwrap()).collect();
    assert_eq!(n, (1..=FAULT_POINTS.len() as i64).collect::<Vec<_>>());
}

/// Child half of the crash test: runs only when the parent sets RUNLY_TILL_CHILD (otherwise a no-op pass).
#[test]
fn crash_child() {
    let Ok(d) = std::env::var("RUNLY_TILL_CHILD") else { return };
    let mut s = open(Path::new(&d));
    let _ = s.charge_confirm(&who("u1"), &actor("u1"), &id(300), &cash("100.00"), &json!({}), 1, 21);
    std::process::exit(3); // reached only if the fault did not abort
}

#[test]
fn a_real_process_abort_at_any_point_leaves_all_or_nothing() {
    for p in FAULT_POINTS.iter().filter(|p| **p != "start") {
        let d = dir(&format!("crash-{p}"));
        let before = {
            let mut s = setup(&d, 500, 10); let w = who("u1");
            open_till(&mut s, &w, "0");
            let (c, h, _) = ready(&mut s, &w, 1, &[("SKU-A", 2)]);
            s.charge_begin(&w, &id(300), &c, &h, 20).unwrap();
            effects(&s)
        };
        let st = std::process::Command::new(std::env::current_exe().unwrap()).args(["--exact", "crash_child", "--test-threads=1", "--nocapture"])
            .env("RUNLY_TILL_CHILD", &d).env("RUNLY_LR_FAULT", format!("{p}:abort")).output().unwrap().status;
        assert!(!st.success() && st.code() != Some(3), "{p}: the child must die at the fault");
        let mut s = open(&d); let w = who("u1");
        let committed = *p == "postcommit";
        assert_all_or_nothing(&s, &before, committed, 2);
        // After the restart the attempt is either confirmed (reply lost) or an interrupted, unresolved attempt.
        let status = s.charge_status(&w, &id(300)).unwrap();
        if committed { assert_eq!(status["attemptState"], "CONFIRMED"); } else { assert_eq!((status["state"].clone(), status["interrupted"].clone()), (json!("STARTED"), json!(true))); }
        // Retrying the same attempt completes it exactly once.
        let r = s.charge_confirm(&w, &actor("u1"), &id(300), &cash("100.00"), &json!({}), 1, 30).unwrap();
        assert_eq!(r["replayed"], json!(committed), "{p}");
        assert_eq!(count(&s, "sale"), 1);
    }
}

#[test]
fn interrupted_attempt_needs_a_reason_to_abandon_and_becomes_an_incident() {
    let d = dir("abandon");
    { let mut s = setup(&d, 500, 10); let w = who("u1"); open_till(&mut s, &w, "0"); let (c, h, _) = ready(&mut s, &w, 1, &[("SKU-E", 1)]); s.charge_begin(&w, &id(400), &c, &h, 20).unwrap(); }
    let mut s = open(&d); let w = who("u1"); // restart: the attempt was not begun by this process
    assert_eq!(s.charge_pending(&w).unwrap()["attempts"][0]["interrupted"], true);
    assert_eq!(s.till_count(&w, "0", &json!([]), 30).unwrap_err(), "UNRESOLVED_CHARGE", "cannot close over an unknown charge");
    assert_eq!(s.charge_abandon(&w, &id(400), None, 31).unwrap_err(), "REASON_REQUIRED");
    assert_eq!(s.charge_abandon(&w, &id(400), Some("El cliente no pagó"), 32).unwrap()["incident"], true);
    assert_eq!(s.till_incidents(&w, 10).unwrap()["incidents"][0]["kind"], "CHARGE_INTERRUPTED_ABANDONED");
    assert_eq!(count(&s, "sale"), 0, "an abandoned attempt never becomes a paid sale");
    assert_eq!(s.charge_confirm(&w, &actor("u1"), &id(400), &cash("200.00"), &json!({}), 1, 33).unwrap_err(), "ATTEMPT_ABANDONED");
    // A cancel inside the dialog (same process) needs no reason and leaves no incident.
    let (c, h, _) = ready(&mut s, &w, 2, &[("SKU-E", 1)]);
    s.charge_begin(&w, &id(401), &c, &h, 34).unwrap();
    assert_eq!(s.charge_abandon(&w, &id(401), None, 35).unwrap()["incident"], false);
}

#[test]
fn disk_full_during_the_charge_leaves_nothing_and_can_be_retried() {
    let d = dir("full"); let mut s = setup(&d, 500, 10); let w = who("u1"); let a = actor("u1");
    open_till(&mut s, &w, "0");
    let carts: Vec<(String, String)> = (0..60).map(|i| { let (c, h, _) = ready(&mut s, &w, 1 + i, &[("SKU-E", 1)]); s.charge_begin(&w, &id(500 + i), &c, &h, 20).unwrap(); (c, h) }).collect();
    // The disk fills during the working day: charge until a charge hits the cap.
    let pages: i64 = s.conn.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap();
    s.limit_pages(pages).unwrap();
    let mut hit = None;
    for i in 0..carts.len() as u32 {
        let before = effects(&s);
        match s.charge_confirm(&w, &a, &id(500 + i), &cash("200.00"), &json!({}), 1, 21) {
            Ok(_) => continue,
            Err(e) => { assert_eq!(e, "STORAGE_FULL"); assert_all_or_nothing(&s, &before, false, 0); hit = Some((i, before)); break }
        }
    }
    let (i, before) = hit.expect("the cap was reached");
    assert_eq!(s.charge_status(&w, &id(500 + i)).unwrap()["state"], "STARTED");
    s.limit_pages(1_000_000).unwrap();
    s.charge_confirm(&w, &a, &id(500 + i), &cash("200.00"), &json!({}), 1, 22).unwrap();
    assert_all_or_nothing(&s, &before, true, 0);
}

#[test]
fn stock_folio_and_catalog_guards_hold_at_charge_time() {
    let d = dir("guards"); let mut s = setup(&d, 2, 3); let w = who("u1"); let a = actor("u1");
    open_till(&mut s, &w, "0");
    // Last unit: two carts cannot both hold it; after selling, the unit is gone from the pool.
    let (c1, h1, _) = ready(&mut s, &w, 1, &[("SKU-A", 3)]);
    let c2 = id(2); s.cart_create(&w, &id(10_002), &c2, 10).unwrap();
    assert!(s.cart_add(&w, &c2, &id(20_020), Some("SKU-A"), None, 1, 11).unwrap_err().starts_with("QUOTA_EXCEEDED"));
    charge(&mut s, &w, 600, &c1, &h1, "40.00").unwrap();
    assert!(s.cart_add(&w, &c2, &id(20_021), Some("SKU-A"), None, 1, 12).unwrap_err().starts_with("QUOTA_EXCEEDED"), "sold units are consumed, not returned");
    assert_eq!(s.quota_status("co", 13).unwrap()["quotas"][0]["soldLocal"], 3);
    // A higher server quota version that already counts the sale (consumed_known) is not double-subtracted once synced.
    s.conn.execute("UPDATE stock_consumption SET synced=1", []).unwrap();
    s.quota_install("co", "t1", &[json!({ "assignmentId": "q-A", "itemId": "A", "terminalId": "t1", "assigned": "5", "consumedKnown": "3", "version": 2, "expiresAt": null })], 14).unwrap();
    assert_eq!(s.quota_status("co", 15).unwrap()["quotas"][0]["available"], 2);
    assert_eq!(s.conn.execute("UPDATE stock_consumption SET synced=0", []).unwrap_err().to_string().contains("CONSUMPTION_IMMUTABLE"), true);
    // Quota withdrawn between prepare and charge: refused, nothing consumed.
    let (c3, h3, _) = ready(&mut s, &w, 3, &[("SKU-A", 1)]);
    s.charge_begin(&w, &id(601), &c3, &h3, 20).unwrap();
    s.quota_install("co", "t1", &[], 16).unwrap();
    assert!(s.charge_confirm(&w, &a, &id(601), &cash("20.00"), &json!({}), 1, 21).unwrap_err().starts_with("NO_VALID_QUOTA"));
    // Catalog changed after preparing: the charge stops for review (neither yesterday's nor today's price silently).
    s.quota_install("co", "t1", &[json!({ "assignmentId": "q-A", "itemId": "A", "terminalId": "t1", "assigned": "10", "consumedKnown": "3", "version": 3, "expiresAt": null })], 17).unwrap();
    catalog(&mut s, "12.00", 2);
    assert_eq!(s.charge_confirm(&w, &a, &id(601), &cash("20.00"), &json!({}), 1, 22).unwrap_err(), "REVIEW_REQUIRED");
    // Folio range exhausted (2 numbers): the second sale works, the third is refused before any effect.
    catalog(&mut s, "10.00", 3);
    let (c4, h4, _) = ready(&mut s, &w, 4, &[("SKU-E", 1)]);
    charge(&mut s, &w, 602, &c4, &h4, "200.00").unwrap();
    let (c5, h5, _) = ready(&mut s, &w, 5, &[("SKU-E", 1)]);
    s.charge_begin(&w, &id(603), &c5, &h5, 20).unwrap();
    let before = effects(&s);
    assert_eq!(s.charge_confirm(&w, &a, &id(603), &cash("200.00"), &json!({}), 1, 21).unwrap_err(), "LEASE_EXHAUSTED");
    assert_eq!(effects(&s), before);
    // The confirmed receipt did not change with the catalog.
    let first = s.sales_list(&w, &json!({ "folio": "T1-00000001" })).unwrap()["sales"][0]["saleId"].as_str().unwrap().to_string();
    let r = s.sale_get(&w, Some(&first), None).unwrap();
    assert_eq!((r["receipt"]["lines"][0]["snapshot"]["unitPrice"].clone(), r["receiptIntact"].clone()), (json!("10.00"), json!(true)));
}

#[test]
fn tampering_with_the_prepared_cart_or_the_hash_is_refused() {
    let d = dir("tamper"); let mut s = setup(&d, 500, 10); let w = who("u1");
    open_till(&mut s, &w, "0");
    let (c, h, _) = ready(&mut s, &w, 1, &[("SKU-E", 1)]);
    assert_eq!(s.charge_begin(&w, &id(700), &c, &"0".repeat(64), 20).unwrap_err(), "PREPARED_CHANGED");
    s.charge_begin(&w, &id(700), &c, &h, 20).unwrap();
    // Flip one byte of the sealed body on disk.
    s.conn.execute("UPDATE cart SET body=substr(body,1,20)||X'00'||substr(body,22) WHERE cart_id=?1", [&c]).unwrap();
    assert!(s.charge_confirm(&w, &actor("u1"), &id(700), &cash("200.00"), &json!({}), 1, 21).is_err());
    assert_eq!(count(&s, "sale"), 0);
}

#[test]
fn session_rules_movements_count_and_close() {
    let d = dir("till"); let mut s = setup(&d, 500, 10); let w = who("u1"); let a = actor("u1");
    // No session: no charge.
    let (c, h, _) = ready(&mut s, &w, 1, &[("SKU-E", 1)]);
    assert_eq!(s.charge_begin(&w, &id(800), &c, &h, 20).unwrap_err(), "NO_OPEN_SESSION");
    assert_eq!(s.till_open(&w, &a, &id(1), "100.00", &json!([{ "value": "50.00", "count": 1 }]), 1).unwrap_err(), "DENOMINATIONS_MISMATCH");
    let o = s.till_open(&w, &a, &id(1), "100.00", &json!([{ "value": "50.00", "count": 2 }]), 1).unwrap();
    assert_eq!(s.till_open(&w, &a, &id(1), "100.00", &json!([]), 1).unwrap()["sessionId"], o["sessionId"], "lost reply: same session");
    assert_eq!(s.till_open(&w, &a, &id(2), "100.00", &json!([]), 1).unwrap_err(), "SESSION_ALREADY_OPEN");
    assert_eq!(s.till_open(&who("u2"), &actor("u2"), &id(3), "5.00", &json!([]), 1).unwrap_err(), "SESSION_ALREADY_OPEN", "another operator, same terminal");
    // Another operator sells in the same session (shift change without closing).
    charge(&mut s, &w, 800, &c, &h, "200.00").unwrap();
    let w2 = who("u2");
    let (c2, h2, _) = ready(&mut s, &w2, 2, &[("SKU-A", 1)]);
    charge(&mut s, &w2, 801, &c2, &h2, "11.60").unwrap();
    // Movements.
    assert_eq!(s.till_movement(&w, &a, &id(900), "IN", "50.00", &json!({}), None, 30).unwrap_err(), "REASON_REQUIRED");
    s.till_movement(&w, &a, &id(900), "IN", "50.00", &json!({ "reason": "Cambio del banco" }), None, 30).unwrap();
    assert_eq!(s.till_movement(&w, &a, &id(900), "IN", "50.00", &json!({ "reason": "Cambio del banco" }), None, 30).unwrap()["replayed"], true);
    assert_eq!(s.till_movement(&w, &a, &id(901), "OUT", "20.00", &json!({ "reason": "Retiro" }), None, 31).unwrap_err(), "SUPERVISOR_REQUIRED");
    assert_eq!(s.till_movement(&w, &a, &id(901), "OUT", "9999.00", &json!({ "reason": "Retiro" }), Some("sup"), 31).unwrap_err(), "INSUFFICIENT_CASH");
    let out = s.till_movement(&w, &a, &id(901), "OUT", "200.00", &json!({ "reason": "Retiro a caja fuerte" }), Some("sup"), 31).unwrap();
    assert_eq!(out["movement"]["approvedBy"], "sup"); assert_eq!(out["movement"]["by"], "u1", "operator and supervisor stay distinct");
    assert_eq!(s.till_movement(&w, &a, &id(902), "CORRECTION_IN", "1.00", &json!({ "reason": "x" }), Some("sup"), 32).unwrap_err(), "CORRECTION_NEEDS_REFERENCE");
    let mv = out["movementId"].as_str().unwrap().to_string();
    s.till_movement(&w, &a, &id(902), "CORRECTION_IN", "10.00", &json!({ "reason": "Retiro capturado de más", "refMovementId": mv }), Some("sup"), 32).unwrap();
    assert!(s.conn.execute("DELETE FROM cash_movement", []).is_err(), "history cannot be deleted to square the drawer");
    // expected = 100 + 185.50 + 11.60 + 50 - 200 + 10 = 157.10
    assert_eq!(s.till_current(&w, true).unwrap()["summary"]["expected"], "157.10");
    assert!(s.till_current(&w, false).unwrap().get("summary").is_none(), "blind policy hides the expected amount");
    // Count: shortage beyond the limit needs reason and supervisor; new sales stop while counting.
    let k = s.till_count(&w, "100.00", &json!([{ "value": "100.00", "count": 1 }]), 40).unwrap();
    assert_eq!((k["difference"].clone(), k["approvalRequired"].clone(), k["state"].clone()), (json!("-57.10"), json!(true), json!("CLOSING")));
    let (c3, h3, _) = ready(&mut s, &w, 3, &[("SKU-E", 1)]);
    assert_eq!(s.charge_begin(&w, &id(802), &c3, &h3, 41).unwrap_err(), "SESSION_CLOSING");
    assert_eq!(s.till_close(&w, &a, &id(950), None, None, 42).unwrap_err(), "REASON_REQUIRED");
    assert_eq!(s.till_close(&w, &a, &id(950), Some("Faltante"), None, 42).unwrap_err(), "SUPERVISOR_REQUIRED");
    // Recount: exact count closes with only the operator.
    s.till_count(&w, "157.10", &json!([]), 43).unwrap();
    let closed = s.till_close(&w, &a, &id(950), None, None, 44).unwrap();
    assert_eq!((closed["close"]["difference"].clone(), closed["close"]["summary"]["salesCount"].clone()), (json!("0.00"), json!(2)));
    assert_eq!(s.till_close(&w, &a, &id(950), None, None, 45).unwrap()["replayed"], true, "repeated close = same close");
    assert_eq!(s.till_close(&w, &a, &id(951), None, None, 45).unwrap_err(), "NO_OPEN_SESSION");
    assert!(s.conn.execute("UPDATE till_session SET state='OPEN'", []).is_err(), "a closed session never reopens");
    assert_eq!(s.charge_begin(&w, &id(803), &c3, &h3, 46).unwrap_err(), "NO_OPEN_SESSION");
    // A new session with a surplus records an incident.
    s.till_open(&w, &a, &id(4), "0", &json!([]), 50).unwrap();
    s.till_count(&w, "5.00", &json!([]), 51).unwrap();
    s.till_close(&w, &a, &id(952), Some("Sobrante sin explicar"), None, 52).unwrap();
    assert_eq!(s.till_incidents(&w, 10).unwrap()["incidents"][0]["kind"], "CASH_SURPLUS");
    assert_eq!(s.till_history(&w, 10).unwrap()["sessions"].as_array().unwrap().len(), 2);
}

#[test]
fn restart_recovers_session_and_sales_and_revocation_keeps_them() {
    let d = dir("restart");
    let sale = { let mut s = setup(&d, 500, 10); let w = who("u1"); open_till(&mut s, &w, "100.00"); let (c, h, _) = ready(&mut s, &w, 1, &[("SKU-E", 1)]); charge(&mut s, &w, 100, &c, &h, "200.00").unwrap()["saleId"].clone() };
    let s = open(&d); let w = who("u1");
    let cur = s.till_current(&w, true).unwrap();
    assert_eq!((cur["state"].clone(), cur["summary"]["expected"].clone()), (json!("OPEN"), json!("285.50")));
    let list = s.sales_list(&w, &json!({})).unwrap();
    assert_eq!((list["sales"][0]["saleId"].clone(), list["sales"][0]["sync"].clone()), (sale.clone(), json!("PENDING_SYNC")));
    assert_eq!(s.sale_get(&w, None, Some("T1-00000001")).unwrap()["receiptIntact"], true);
    // Another company or terminal sees nothing.
    let other = Who { company: "co2", outlet: "o1", terminal: "t1", user: "u1", can_discount: false, is_supervisor: false };
    assert_eq!(s.sales_list(&other, &json!({})).unwrap()["sales"].as_array().unwrap().len(), 0);
    assert_eq!(s.sale_get(&Who { terminal: "t2", ..who("u1") }, sale.as_str(), None).unwrap_err(), "SALE_NOT_FOUND");
    // Revocation: the session needs reconciliation, nothing commercial is lost, everything is exportable.
    assert_eq!(s.till_mark_reconciliation().unwrap(), 1);
    assert_eq!(s.till_current(&w, true).unwrap()["state"], "NONE");
    assert_eq!(count(&s, "sale"), 1);
    let exported: Vec<String> = s.pending_export(w.company).unwrap().iter().map(|o| o["type"].as_str().unwrap().to_string()).collect();
    assert_eq!(exported, vec!["commerce.session.open", "commerce.sale.commit"]);
    // F05-B CP0: another company never sees them, and a move to another company waits for them.
    assert!(s.pending_export("another-company").unwrap().is_empty());
    assert_eq!(s.foreign_pending(w.company).unwrap(), 0);
    assert_eq!(s.foreign_pending("another-company").unwrap(), 2);
    // Amounts are sealed: not in the file or its WAL.
    s.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)").unwrap();
    for f in ["store.db", "store.db-wal"] { if let Ok(b) = std::fs::read(d.join(f)) { let t = String::from_utf8_lossy(&b); for a in ["285.50", "14.50", "200.00"] { assert!(!t.contains(a), "{a} in clear in {f}"); } } }
}

#[test]
fn a_v4_database_with_carts_upgrades_in_place() {
    use runly_local_runtime_lib::store::MIGRATIONS;
    let d = dir("upgrade");
    {
        let mut s = Store::open_with(&d.join("store.db"), &MASTER, &MIGRATIONS[..4]).unwrap();
        lend_exact(&s);
        catalog(&mut s, "10.00", 1);
        s.quota_install("co", "t1", &[json!({ "assignmentId": "q-A", "itemId": "A", "terminalId": "t1", "assigned": "5", "consumedKnown": "0", "version": 1, "expiresAt": null })], 5).unwrap();
        // The v4 binary reserved units; this binary's quota code needs v5 tables, so the reservation row is written as v4 wrote it.
        let w = who("u1"); s.cart_create(&w, &id(1), &id(2), 10).unwrap(); s.cart_add(&w, &id(2), &id(3), Some("SKU-E"), None, 1, 11).unwrap();
        s.conn.execute("INSERT INTO cart_reserve(cart_id,item_id,qty) VALUES(?1,'A',2)", [id(2)]).unwrap();
        unlend_exact(&s);
    }
    let s = open(&d);
    assert_eq!(s.schema_version().unwrap(), MIGRATIONS.last().unwrap().version);
    assert_eq!(s.conn.query_row("SELECT qty FROM cart_reserve WHERE cart_id=?1", [id(2)], |r| r.get::<_, i64>(0)).unwrap(), 2000, "two pieces written by the v4 binary are 2000 thousandths, still in their cart");
    assert_eq!(s.conn.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
}

/// Simulated day: 2 operators, 100 sales, movements, restart, close; totals reconcile exactly.
#[test]
fn simulated_day_reconciles() { day(100, "day100"); }
#[test]
#[ignore]
fn simulated_day_1000_and_10000() { day(1000, "day1k"); day(10_000, "day10k"); }

fn day(n: u32, name: &str) {
    let d = dir(name); let mut s = setup(&d, n as i64 + 10, (n as i64) * 2); let a1 = actor("u1");
    s.till_open(&who("u1"), &a1, &id(1), "500.00", &json!([]), 1).unwrap();
    let (mut total, mut times) = (0i128, vec![]);
    let to_c = |x: &str| { let (w, f) = x.split_once('.').unwrap(); w.parse::<i128>().unwrap() * 100 + f.parse::<i128>().unwrap() };
    for i in 0..n {
        let user = if i % 2 == 0 { "u1" } else { "u2" };
        let w = who(user);
        let items: &[(&str, i64)] = if i % 3 == 0 { &[("SKU-A", 1), ("SKU-E", 1)] } else { &[("SKU-E", 1)] };
        let (c, h, t) = ready(&mut s, &w, 100_000 + i, items);
        let t0 = std::time::Instant::now();
        let r = charge(&mut s, &w, 1_000_000 + i, &c, &h, "500.00").unwrap();
        times.push(t0.elapsed().as_secs_f64() * 1000.0);
        assert_eq!(r["total"], json!(t));
        total += to_c(&t);
        if i == n / 2 { drop(s); s = open(&d); } // restart mid-day
    }
    s.till_movement(&who("u1"), &a1, &id(2), "OUT", "100.00", &json!({ "reason": "Retiro" }), Some("sup"), 50).unwrap();
    let cur = s.till_current(&who("u1"), true).unwrap();
    let fmt = |c: i128| format!("{}.{:02}", c / 100, c % 100);
    assert_eq!(cur["summary"]["cashSales"], json!(fmt(total)));
    assert_eq!(cur["summary"]["expected"], json!(fmt(50_000 + total - 10_000)));
    assert_eq!(count(&s, "sale"), n as i64);
    let max: i64 = s.conn.query_row("SELECT MAX(number) FROM folio_issued", [], |r| r.get(0)).unwrap();
    assert_eq!(max, n as i64, "consecutive folios, no gaps");
    assert_eq!(s.verify_integrity().unwrap()["ok"], true);
    s.till_count(&who("u2"), &fmt(50_000 + total - 10_000 - 3_000), &json!([]), 60).unwrap();
    let c = s.till_close(&who("u2"), &actor("u2"), &id(3), Some("Faltante de caja"), None, 61).unwrap();
    assert_eq!(c["close"]["difference"], "-30.00");
    times.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let p = |q: f64| times[((times.len() as f64 - 1.0) * q) as usize];
    s.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)").unwrap();
    let size = std::fs::metadata(d.join("store.db")).map(|m| m.len()).unwrap_or(0) + std::fs::metadata(d.join("store.db-wal")).map(|m| m.len()).unwrap_or(0);
    println!("DAY n={n} confirm p50={:.2}ms p95={:.2}ms max={:.2}ms db+wal={} KiB journal={}", p(0.5), p(0.95), p(1.0), size / 1024, count(&s, "journal"));
}

#[test]
fn a_cancelled_charge_reopens_the_same_sale_and_a_live_attempt_blocks_it() {
    // rc.4 acceptance C10: Esc on the charge used to leave the sale prepared, so the next read silently opened another.
    let d = dir("reopen");
    let mut s = setup(&d, 10, 5);
    let w = who("u1");
    open_till(&mut s, &w, "500.00");
    let (c, h, _) = ready(&mut s, &w, 1, &[("SKU-E", 1)]);
    s.charge_begin(&w, &id(500), &c, &h, 20).unwrap();
    assert_eq!(s.cart_reopen(&w, &c, &id(501), 21).unwrap_err(), "CHARGE_IN_PROGRESS", "never while a payment may be in progress");
    s.charge_abandon(&w, &id(500), None, 22).unwrap();
    let v = s.cart_reopen(&w, &c, &id(502), 23).unwrap();
    assert_eq!(v["state"], "DRAFT");
    assert_eq!(s.cart_reopen(&w, &c, &id(502), 24).unwrap()["state"], "DRAFT", "same op id replays");
    s.cart_add(&w, &c, &id(503), Some("SKU-E"), None, 1, 25).unwrap();
    let g = s.cart_get(&w, &c, 26).unwrap();
    assert_eq!(g["lines"].as_array().unwrap().len(), 1, "the new read joined the SAME sale");
    let total = g["totals"]["totalAmount"].as_str().unwrap().to_string();
    let p = s.cart_prepare(&w, &c, &id(504), &total, 27).unwrap();
    let r = charge(&mut s, &w, 505, &c, p["preparedHash"].as_str().unwrap(), "500.00").unwrap();
    assert_eq!(r["receipt"]["totals"]["totalAmount"].as_str(), Some(total.as_str()));
    assert_eq!(count(&s, "sale"), 1, "one sale, the abandoned attempt kept as a record");
    assert_eq!(count(&s, "charge_attempt"), 2);
}
