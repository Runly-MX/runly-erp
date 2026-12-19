//! AirFlow Delivery 2 on real SQLite: externally approved card registered as a persistent tender, mixed card + cash,
//! the invariants of docs/superpowers/specs/2026-12-17-pos-airflow-delivery2-payments-design.md (I1-I6).
mod common;
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::Path;

const MASTER: [u8; 32] = [9u8; 32];
fn dir(name: &str) -> common::TempDir { common::TempDir::new(std::env::temp_dir().join(format!("runly-pay-{name}-{}", std::process::id())), true) }
fn open(d: &Path) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str, sup: bool) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: sup } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn count(s: &Store, t: &str) -> i64 { s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap() }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }

fn setup(d: &Path) -> Store {
    let mut s = open(d);
    let row = json!({ "productId": "p-E", "rows": [{ "id": "E", "productId": "p-E", "variantId": null, "sku": "SKU-E", "barcode": "750E", "name": "Producto E", "variantLabel": null,
        "priceMinor": 100, "price": "185.50", "currency": "MXN", "tax": { "rate": "0.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": false }] });
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row], "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 1, "digest": hexsha(b"p-E"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": 100, "epoch": 0 }), 5).unwrap();
    s.till_open(&who("u1", false), &actor("u1"), &id(1), "500.00", &json!([]), 6).unwrap();
    s
}
/// A prepared cart of one 185.50 item with a started attempt `attempt`.
fn begun(s: &mut Store, w: &Who, n: u32, attempt: u32) {
    let c = id(n);
    s.cart_create(w, &id(10_000 + n), &c, 10).unwrap();
    s.cart_add(w, &c, &id(20_000 + n), Some("SKU-E"), None, 1, 11).unwrap();
    let v = s.cart_prepare(w, &c, &id(30_000 + n), "185.50", 13).unwrap();
    s.charge_begin(w, &id(attempt), &c, v["preparedHash"].as_str().unwrap(), 20).unwrap();
}
fn card(amount: &str, code: &str) -> Value { json!({ "method": "CARD", "amount": amount, "authCode": code, "last4": "4242" }) }
fn confirm(s: &mut Store, w: &Who, attempt: u32, payments: Value) -> Result<Value, String> { s.charge_confirm(w, &actor(w.user), &id(attempt), &payments, &json!({}), 1, 30) }

#[test]
fn mixed_card_and_cash_adds_up_and_only_cash_enters_the_drawer() {
    let d = dir("mixed"); let mut s = setup(&d); let w = who("u1", false);
    begun(&mut s, &w, 1, 100);
    let t = s.charge_tender(&w, &id(100), &id(500), &card("100.00", "a1b2c3"), true, 21).unwrap();
    assert_eq!((t["paid"].clone(), t["due"].clone()), (json!("100.00"), json!("85.50")));
    let r = confirm(&mut s, &w, 100, json!([{ "method": "CASH", "tendered": "100.00" }])).unwrap();
    // I1 + I2: applied adds up to the total, change only from cash.
    let p = r["receipt"]["payments"].as_array().unwrap();
    assert_eq!(p.len(), 2);
    assert_eq!((p[0]["method"].clone(), p[0]["applied"].clone(), p[0]["reference"]["authCode"].clone(), p[0]["reference"]["last4"].clone()), (json!("CARD"), json!("100.00"), json!("A1B2C3"), json!("4242")));
    assert_eq!((p[1]["method"].clone(), p[1]["applied"].clone(), p[1]["tendered"].clone(), p[1]["change"].clone()), (json!("CASH"), json!("85.50"), json!("100.00"), json!("14.50")));
    assert_eq!((r["total"].clone(), r["change"].clone()), (json!("185.50"), json!("14.50")));
    assert_eq!(count(&s, "sale_payment"), 2);
    // I3: the drawer gains 85.50 only; the card total is reported apart.
    let cur = s.till_current(&w, true).unwrap();
    assert_eq!((cur["summary"]["cashSales"].clone(), cur["summary"]["expected"].clone(), cur["summary"]["byMethod"]["CARD"].clone()), (json!("85.50"), json!("585.50"), json!("100.00")));
}

#[test]
fn full_card_needs_no_cash_and_changes_nothing_in_the_drawer() {
    let d = dir("full"); let mut s = setup(&d); let w = who("u1", false);
    begun(&mut s, &w, 1, 100);
    s.charge_tender(&w, &id(100), &id(500), &card("185.50", "ZX9"), true, 21).unwrap_err(); // 3 chars: too short
    s.charge_tender(&w, &id(100), &id(500), &card("185.50", "ZX90"), true, 21).unwrap();
    let r = confirm(&mut s, &w, 100, json!([])).unwrap();
    assert_eq!((r["change"].clone(), r["receipt"]["payments"].as_array().unwrap().len()), (json!("0.00"), 1));
    assert_eq!(s.till_current(&w, true).unwrap()["summary"]["expected"], "500.00");
}

#[test]
fn card_never_exceeds_what_is_due_and_cash_must_cover_the_rest() {
    let d = dir("limits"); let mut s = setup(&d); let w = who("u1", false);
    begun(&mut s, &w, 1, 100);
    assert_eq!(s.charge_tender(&w, &id(100), &id(500), &card("185.51", "AAAA"), true, 21).unwrap_err(), "CARD_EXCEEDS_DUE");
    s.charge_tender(&w, &id(100), &id(500), &card("100.00", "AAAA"), true, 21).unwrap();
    assert_eq!(s.charge_tender(&w, &id(100), &id(501), &card("85.51", "BBBB"), true, 22).unwrap_err(), "CARD_EXCEEDS_DUE");
    assert_eq!(confirm(&mut s, &w, 100, json!([{ "method": "CASH", "tendered": "85.49" }])).unwrap_err(), "INSUFFICIENT_CASH");
    assert_eq!(confirm(&mut s, &w, 100, json!([])).unwrap_err(), "INSUFFICIENT_CASH");
    assert_eq!(confirm(&mut s, &w, 100, json!([{ "method": "CASH", "tendered": "1" }, { "method": "CASH", "tendered": "2" }])).unwrap_err(), "INVALID_PAYMENT");
    assert_eq!(confirm(&mut s, &w, 100, json!([{ "method": "CARD", "tendered": "85.50" }])).unwrap_err(), "INVALID_PAYMENT");
    assert_eq!(count(&s, "sale"), 0);
}

#[test]
fn card_data_beyond_the_approval_code_is_refused_and_card_needs_the_grant() {
    let d = dir("pan"); let mut s = setup(&d); let w = who("u1", false);
    begun(&mut s, &w, 1, 100);
    assert_eq!(s.charge_tender(&w, &id(100), &id(500), &card("10.00", "AAAA"), false, 21).unwrap_err(), "PAYMENT_METHOD_NOT_ENABLED");
    for bad in [json!({ "method": "CARD", "amount": "10.00", "authCode": "4111111111111111" }), json!({ "method": "CARD", "amount": "10.00", "authCode": "AAAA", "last4": "41111" }),
                json!({ "method": "CARD", "amount": "10.00", "authCode": "AAAA", "note": "4111 1111 1111 1111" }), json!({ "method": "CARD", "amount": "10.00", "authCode": "AA-AA" }),
                json!({ "method": "TRANSFER", "amount": "10.00", "authCode": "AAAA" }), json!({ "method": "CARD", "amount": "0.00", "authCode": "AAAA" })] {
        assert!(s.charge_tender(&w, &id(100), &id(500), &bad, true, 21).is_err(), "{bad}");
    }
    assert_eq!(s.charge_tender(&w, &id(100), &id(500), &json!({ "method": "CARD", "amount": "10.00", "authCode": "AAAA", "x": "1234123412341234" }), true, 21).unwrap_err(), "CARD_DATA_FORBIDDEN");
    assert_eq!(count(&s, "charge_tender"), 0);
}

#[test]
fn tenders_and_confirmation_are_idempotent() {
    let d = dir("idem"); let mut s = setup(&d); let w = who("u1", false);
    begun(&mut s, &w, 1, 100);
    s.charge_tender(&w, &id(100), &id(500), &card("100.00", "AAAA"), true, 21).unwrap();
    // The same tender again (lost reply) is the same tender; the same id with other data is a conflict.
    assert_eq!(s.charge_tender(&w, &id(100), &id(500), &card("100.00", "AAAA"), true, 22).unwrap()["replayed"], true);
    assert_eq!(s.charge_tender(&w, &id(100), &id(500), &card("90.00", "AAAA"), true, 22).unwrap_err(), "TENDER_CONFLICT");
    let a = confirm(&mut s, &w, 100, json!([{ "method": "CASH", "tendered": "90.00" }])).unwrap();
    let b = confirm(&mut s, &w, 100, json!([{ "method": "CASH", "tendered": "90.00" }])).unwrap();
    assert_eq!((a["saleId"].clone(), b["replayed"].clone()), (b["saleId"].clone(), json!(true)));
    assert_eq!(confirm(&mut s, &w, 100, json!([{ "method": "CASH", "tendered": "95.00" }])).unwrap_err(), "ATTEMPT_CONFLICT");
    assert_eq!(s.charge_tender(&w, &id(100), &id(501), &card("1.00", "BBBB"), true, 23).unwrap_err(), "ATTEMPT_CLOSED");
    assert_eq!(count(&s, "sale"), 1);
}

#[test]
fn a_recorded_card_survives_a_restart_and_only_a_supervisor_drops_it() {
    let d = dir("crash");
    { let mut s = setup(&d); let w = who("u1", false); begun(&mut s, &w, 1, 100); s.charge_tender(&w, &id(100), &id(500), &card("100.00", "AAAA"), true, 21).unwrap(); }
    let mut s = open(&d); let w = who("u1", false);
    let p = s.charge_pending(&w).unwrap();
    let att = &p["attempts"][0];
    assert_eq!((att["interrupted"].clone(), att["tenders"][0]["amount"].clone(), att["tenders"][0]["authCode"].clone()), (json!(true), json!("100.00"), json!("AAAA")));
    // Voiding or abandoning a recorded card needs a supervisor: the bank terminal must reverse it first.
    assert_eq!(s.charge_tender_void(&w, &id(100), &id(500), None, 40).unwrap_err(), "SUPERVISOR_REQUIRED");
    assert_eq!(s.charge_abandon(&w, &id(100), Some("cliente se fue"), 41).unwrap_err(), "SUPERVISOR_REQUIRED");
    let sup = who("u1", true);
    s.charge_abandon(&sup, &id(100), Some("cliente se fue"), 42).unwrap();
    let kinds: Vec<String> = { let mut q = s.conn.prepare("SELECT kind FROM till_incident").unwrap(); q.query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect() };
    assert!(kinds.iter().any(|k| k == "CHARGE_ABANDONED_WITH_CARD"), "{kinds:?}");
}

#[test]
fn a_voided_tender_stops_counting() {
    let d = dir("void"); let mut s = setup(&d); let w = who("u1", false);
    begun(&mut s, &w, 1, 100);
    s.charge_tender(&w, &id(100), &id(500), &card("100.00", "AAAA"), true, 21).unwrap();
    let v = s.charge_tender_void(&w, &id(100), &id(500), Some("sup"), 22).unwrap();
    assert_eq!((v["paid"].clone(), v["due"].clone()), (json!("0.00"), json!("185.50")));
    let r = confirm(&mut s, &w, 100, json!([{ "method": "CASH", "tendered": "200.00" }])).unwrap();
    assert_eq!((r["receipt"]["payments"].as_array().unwrap().len(), r["change"].clone()), (1, json!("14.50")));
}

fn policy() -> Value { json!({ "version": 1, "windowDays": 30, "maxAmount": "5000.00", "nonReturnableProductIds": [], "supervisor": "ALWAYS", "cashLimit": "EXPECTED_CASH" }) }
fn refund(s: &mut Store, attempt: u32, sale: &Value, card: Value) -> Result<Value, String> {
    let w = who("u1", false);
    let line = sale["receipt"]["lines"][0]["lineId"].as_str().unwrap().to_string();
    let att = s.refund_begin(&w, &id(attempt), sale["saleId"].as_str().unwrap(), 50)?["attemptId"].as_str().unwrap().to_string(); // adopts the live attempt
    let r = json!({ "lines": [{ "lineId": line, "qty": 1, "disposition": "RESALABLE" }], "reason": { "code": "DEFECT" }, "card": card });
    s.refund_confirm(&w, &actor("u1"), &att, &r, Some("sup"), &policy(), &json!({}), 51)
}

#[test]
fn a_refund_gives_back_each_method_at_most_what_it_took() {
    let d = dir("refund"); let mut s = setup(&d); let w = who("u1", false);
    begun(&mut s, &w, 1, 100);
    s.charge_tender(&w, &id(100), &id(500), &card("100.00", "AAAA"), true, 21).unwrap();
    let sale = confirm(&mut s, &w, 100, json!([{ "method": "CASH", "tendered": "85.50" }])).unwrap();
    // I7: all in cash would hand out the card part as cash; more to the card than it paid is refused too.
    assert_eq!(refund(&mut s, 200, &sale, Value::Null).unwrap_err(), "REFUND_METHOD_EXCEEDED");
    assert_eq!(refund(&mut s, 201, &sale, json!({ "amount": "100.01", "authCode": "REV1" })).unwrap_err(), "REFUND_METHOD_EXCEEDED");
    assert_eq!(refund(&mut s, 202, &sale, json!({ "amount": "100.00", "authCode": "4111111111111111" })).unwrap_err(), "CARD_DATA_FORBIDDEN");
    let r = refund(&mut s, 203, &sale, json!({ "amount": "100.00", "authCode": "rev1", "last4": "4242" })).unwrap();
    let p = r["receipt"]["payments"].as_array().unwrap();
    assert_eq!((p[0]["method"].clone(), p[0]["amount"].clone(), p[0]["reference"]["authCode"].clone(), p[1]["method"].clone(), p[1]["amount"].clone()), (json!("CARD"), json!("100.00"), json!("REV1"), json!("CASH"), json!("85.50")));
    // The drawer loses only the 85.50 it took.
    let sm = s.till_current(&w, true).unwrap()["summary"].clone();
    assert_eq!((sm["refundsOut"].clone(), sm["expected"].clone(), sm["refundsCount"].clone()), (json!("85.50"), json!("500.00"), json!(1)));
    // The rest of the sale back to the card only: no cash, no handover to wait for.
    let sale2 = { begun(&mut s, &w, 2, 101); s.charge_tender(&w, &id(101), &id(501), &card("185.50", "BBBB"), true, 60).unwrap(); confirm(&mut s, &w, 101, json!([])).unwrap() };
    let r2 = refund(&mut s, 204, &sale2, json!({ "amount": "185.50", "authCode": "REV2" })).unwrap();
    assert_eq!((r2["handover"].clone(), r2["receipt"]["payments"].as_array().unwrap().len()), (json!("DELIVERED"), 1));
    assert_eq!(s.till_current(&w, true).unwrap()["summary"]["refundsCount"], 1);
}

/// AirFlow closure D1/D2: a credit hold and a confirmed transfer recorded with their central ids; the sale carries only
/// those ids; credit belongs to the cart's customer; refunds of such sales are made at the instance.
#[test]
fn online_tenders_travel_with_their_central_id_and_stay_with_the_customer() {
    let d = dir("online"); let mut s = setup(&d); let w = who("u1", false);
    let ana = id(900);
    s.customers_install("co", &[json!({ "id": ana, "name": "Ana" })], 7).unwrap();
    let c = id(1);
    s.cart_create(&w, &id(10_001), &c, 10).unwrap();
    s.cart_add(&w, &c, &id(20_001), Some("SKU-E"), None, 1, 11).unwrap();
    s.cart_set_customer(&w, &c, &id(20_002), Some(&ana), 12).unwrap();
    let v = s.cart_prepare(&w, &c, &id(30_001), "185.50", 13).unwrap();
    s.charge_begin(&w, &id(100), &c, v["preparedHash"].as_str().unwrap(), 20).unwrap();
    assert_eq!(s.tender_online_check(&w, &id(100), "185.51").unwrap_err(), "TENDER_EXCEEDS_DUE");
    let credit = |amt: &str, contact: &str| json!({ "method": "CREDIT", "amount": amt, "centralId": id(700), "contactId": contact });
    assert_eq!(s.charge_tender_online(&w, &id(100), &id(700), &json!({ "method": "CREDIT", "amount": "100.00", "centralId": id(700) }), 21).unwrap_err(), "INVALID_PAYMENT", "credit needs the customer");
    s.charge_tender_online(&w, &id(100), &id(700), &credit("100.00", &ana), 21).unwrap();
    assert_eq!(s.charge_tender_online(&w, &id(100), &id(700), &credit("100.00", &ana), 22).unwrap()["replayed"], true);
    let t = s.charge_tender_online(&w, &id(100), &id(701), &json!({ "method": "TRANSFER", "amount": "85.50", "centralId": id(701) }), 23).unwrap();
    assert_eq!(t["due"], "0.00");
    let r = confirm(&mut s, &w, 100, json!([])).unwrap();
    let p = r["receipt"]["payments"].as_array().unwrap();
    assert_eq!((p[0]["method"].clone(), p[0]["reference"].clone()), (json!("CREDIT"), json!({ "centralId": id(700) })));
    assert_eq!((p[1]["method"].clone(), p[1]["applied"].clone()), (json!("TRANSFER"), json!("85.50")));
    assert_eq!(s.till_current(&w, true).unwrap()["summary"]["expected"], "500.00", "nothing entered the drawer");
    // Refund on the register: the account / bank movement goes back at the instance.
    let q = s.refund_quote(&w, r["saleId"].as_str(), None, &json!({ "version": 1, "maxAmount": "5000.00", "windowDays": 30 }), 40).unwrap();
    assert_eq!((q["refundable"].clone(), q["blocked"].clone()), (json!(false), json!("REFUND_AT_INSTANCE")));
}

#[test]
fn credit_of_another_customer_is_refused_at_commit() {
    let d = dir("customer"); let mut s = setup(&d); let w = who("u1", false);
    let (ana, beto) = (id(900), id(901));
    s.customers_install("co", &[json!({ "id": ana, "name": "Ana" }), json!({ "id": beto, "name": "Beto" })], 7).unwrap();
    let c = id(1);
    s.cart_create(&w, &id(10_001), &c, 10).unwrap();
    s.cart_add(&w, &c, &id(20_001), Some("SKU-E"), None, 1, 11).unwrap();
    s.cart_set_customer(&w, &c, &id(20_002), Some(&beto), 12).unwrap();
    let v = s.cart_prepare(&w, &c, &id(30_001), "185.50", 13).unwrap();
    s.charge_begin(&w, &id(100), &c, v["preparedHash"].as_str().unwrap(), 20).unwrap();
    s.charge_tender_online(&w, &id(100), &id(700), &json!({ "method": "POINTS", "amount": "185.50", "centralId": id(700), "contactId": ana }), 21).unwrap();
    assert_eq!(confirm(&mut s, &w, 100, json!([])).unwrap_err(), "CUSTOMER_CHANGED");
    assert_eq!(count(&s, "sale"), 0);
}

#[test]
fn unused_holds_are_released_by_sync_and_a_hold_alone_needs_no_supervisor() {
    let d = dir("holds"); let mut s = setup(&d); let w = who("u1", false);
    let ana = id(900);
    s.customers_install("co", &[json!({ "id": ana, "name": "Ana" })], 7).unwrap();
    let begin = |s: &mut Store, n: u32, attempt: u32| {
        let c = id(n);
        s.cart_create(&w, &id(10_000 + n), &c, 10).unwrap();
        s.cart_add(&w, &c, &id(20_000 + n), Some("SKU-E"), None, 1, 11).unwrap();
        s.cart_set_customer(&w, &c, &id(25_000 + n), Some(&ana), 12).unwrap();
        let v = s.cart_prepare(&w, &c, &id(30_000 + n), "185.50", 13).unwrap();
        s.charge_begin(&w, &id(attempt), &c, v["preparedHash"].as_str().unwrap(), 20).unwrap();
    };
    // A: hold recorded, sale abandoned by the cashier (no supervisor: nobody was charged).
    begin(&mut s, 1, 100);
    s.hold_intent("co", &id(100), "CREDIT", 21).unwrap();
    s.hold_intent("co", &id(100), "CREDIT", 22).unwrap();
    s.charge_tender_online(&w, &id(100), &id(700), &json!({ "method": "CREDIT", "amount": "100.00", "centralId": id(700), "contactId": ana }), 23).unwrap();
    assert!(s.holds_to_release("co").unwrap().is_empty(), "an open attempt is left alone");
    s.charge_abandon(&w, &id(100), None, 24).unwrap();
    // B: the answer was lost (no tender), the customer paid cash.
    begin(&mut s, 2, 101);
    s.hold_intent("co", &id(101), "POINTS", 25).unwrap();
    confirm(&mut s, &w, 101, json!([{ "method": "CASH", "tendered": "200.00" }])).unwrap();
    // C: the hold was used by the sale: never released.
    begin(&mut s, 3, 102);
    s.hold_intent("co", &id(102), "CREDIT", 26).unwrap();
    s.charge_tender_online(&w, &id(102), &id(702), &json!({ "method": "CREDIT", "amount": "185.50", "centralId": id(702), "contactId": ana }), 27).unwrap();
    confirm(&mut s, &w, 102, json!([])).unwrap();
    // Survives a restart.
    drop(s); let mut s = open(&d);
    let due = s.holds_to_release("co").unwrap();
    assert_eq!(due, vec![(id(100), "CREDIT".to_string()), (id(101), "POINTS".to_string())]);
    s.hold_released("co", &id(100), "CREDIT", 30).unwrap();
    assert_eq!(s.holds_to_release("co").unwrap(), vec![(id(101), "POINTS".to_string())], "released once");
}

#[test]
fn a_quote_charges_its_quoted_price_and_its_lines_cannot_be_edited() {
    let d = dir("quote"); let mut s = setup(&d); let w = who("u1", false);
    let q = |status: &str, valid: i64, lines: Value| json!({ "id": id(800), "number": 7, "status": status, "validUntilMs": valid, "totalAmount": "170.00", "contactId": null, "lines": lines });
    let line = json!({ "productId": "p-E", "quantity": "2.000", "unitPrice": "90.00", "discountAmount": "10.00" });
    assert_eq!(s.cart_from_quote(&w, &id(1), &q("EXPIRED", 99, json!([line])), false, 10).unwrap_err(), "QUOTE_EXPIRED");
    assert_eq!(s.cart_from_quote(&w, &id(1), &q("DRAFT", 9, json!([line])), false, 10).unwrap_err(), "QUOTE_EXPIRED", "validity checked on the register clock too");
    assert_eq!(s.cart_from_quote(&w, &id(1), &q("CONVERTED", 99, json!([line])), false, 10).unwrap_err(), "QUOTE_NOT_CHARGEABLE");
    assert_eq!(s.cart_from_quote(&w, &id(1), &q("DRAFT", 99, json!([line, line])), false, 10).unwrap_err(), "QUOTE_DUPLICATE_PRODUCT");
    let c = s.cart_from_quote(&w, &id(2), &q("DRAFT", 99, json!([line])), false, 10).unwrap();
    assert_eq!(s.cart_from_quote(&w, &id(2), &q("DRAFT", 99, json!([line])), false, 11).unwrap()["cartId"], c["cartId"], "a retry is the same cart");
    let cart = c["cartId"].as_str().unwrap().to_string();
    assert_eq!(c["totals"]["totalAmount"], "170.00", "2 x 90.00 - 10.00, not today's 185.50");
    let pinned = c["lines"][0]["lineId"].as_str().unwrap().to_string();
    assert_eq!(s.cart_set_qty_text(&w, &cart, &id(3), &pinned, "3", 12).unwrap_err(), "QUOTE_LINE_LOCKED");
    assert_eq!(s.cart_set_qty_text(&w, &cart, &id(4), &pinned, "0", 12).unwrap_err(), "QUOTE_LINE_LOCKED");
    assert_eq!(s.cart_discount(&w, &cart, &id(5), &pinned, "AMOUNT", "5.00", None, 12).unwrap_err(), "QUOTE_LINE_LOCKED");
    let more = s.cart_add(&w, &cart, &id(6), Some("SKU-E"), None, 1, 12).unwrap();
    assert_eq!((more["lines"].as_array().unwrap().len(), more["totals"]["totalAmount"].clone()), (2, json!("355.50")), "the same product scanned again is a new line at today's price");
    let v = s.cart_prepare(&w, &cart, &id(7), "355.50", 13).unwrap();
    s.charge_begin(&w, &id(100), &cart, v["preparedHash"].as_str().unwrap(), 20).unwrap();
    let r = confirm(&mut s, &w, 100, json!([{ "method": "CASH", "tendered": "400.00" }])).unwrap();
    let lines = r["receipt"]["lines"].as_array().unwrap();
    assert_eq!(r["receipt"]["quote"]["number"], 7);
    assert_eq!((lines[0]["snapshot"]["unitPrice"].clone(), lines[0]["ruleDiscount"].clone(), lines[0]["pricing"]["pinned"].clone(), lines[0]["pricing"]["quoteId"].clone()), (json!("90.00"), json!("10.00"), json!("quote"), json!(id(800))));
    assert!(lines[1]["pricing"]["pinned"].is_null());
}
