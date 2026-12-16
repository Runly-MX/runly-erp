//! F05-A standalone POS analytics on real SQLite: analytics-v1 over this register's own sealed sales, refunds and cancellations.
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f05a-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }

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
fn cents(v: &Value) -> i64 { (v.as_str().unwrap().parse::<f64>().unwrap() * 100.0).round() as i64 }

#[test]
fn local_analytics_follow_the_contract_with_cancellations_apart_from_returns_and_no_costs() {
    let d = dir("analytics"); let mut s = setup(&d, 500);
    let s1 = sell(&mut s, 1, &[("SKU-A", 3), ("SKU-E", 10)]);       // 99.99 + 0.50 = 100.49
    let s2 = sell(&mut s, 2, &[("SKU-A", 1)]);                      // 33.33, later cancelled
    let (sid1, a1) = (s1["saleId"].as_str().unwrap().to_string(), line_id(&s1, 0));
    let r = refund(&mut s, 100, &sid1, &req(&[(&a1, 1, "RESALABLE")]), 100).unwrap();      // partial return of one unit: 33.33
    assert_eq!(r["total"], "33.33");
    refund(&mut s, 200, s2["saleId"].as_str().unwrap(), &cancel_req(&s2), 101).unwrap();   // cancellation of sale 2: 33.33
    let sold = cents(&s1["total"]) + cents(&s2["total"]);
    let w = who("u1");
    let a = s.local_analytics(&w, &json!({ "from": 0, "to": 1_000 }), false, true).unwrap();
    if let Ok(p) = std::env::var("F05A_DUMP") { std::fs::write(p, serde_json::to_vec(&a).unwrap()).unwrap(); } // lets the UI harness render the real shape
    let c = &a["current"];
    assert_eq!(a["contract"], "analytics-v1");
    assert_eq!(cents(&c["salesTotal"]), sold);
    assert_eq!((c["returns"]["total"].clone(), c["returns"]["documents"].clone()), (json!("33.33"), json!(1)));
    assert_eq!((c["cancellations"]["total"].clone(), c["cancellations"]["documents"].clone()), (json!("33.33"), json!(1)), "the cancellation is not also a return");
    assert_eq!(cents(&c["netTotal"]), sold - 3333 - 3333);
    assert_eq!((c["transactions"].clone(), c["cancelledTransactions"].clone()), (json!(2), json!(1)));
    assert_eq!(cents(&c["avgTicket"]), sold - 6666, "ticket = net total / non-cancelled sales");
    // Units never mix and are exact: 3 + 1 pieces of A sold, 1 returned and 1 cancelled; 10 pieces of E.
    let q = a["quantities"].as_array().unwrap().iter().find(|x| x["unit"] == "PIECE").unwrap().clone();
    assert_eq!((q["sold"].clone(), q["returned"].clone(), q["net"].clone()), (json!("14.000"), json!("2.000"), json!("12.000")));
    // The register's own scope, never the company's; the cash payment adds up with the movements; costs are unavailable (not zero).
    assert_eq!((a["scope"]["kind"].clone(), a["scope"]["local"].clone(), a["scope"]["restrictedToOwn"].clone()), (json!("DEVICE"), json!(true), json!(true)));
    assert_eq!(a["cost"]["status"], "UNAVAILABLE");
    assert!(a["scope"]["pendingSync"].as_i64().unwrap() > 0 && a["scope"]["partial"] == true, "unacknowledged operations make the data partial");
    let pay = a["payments"].as_array().unwrap().iter().find(|p| p["method"] == "CASH").unwrap().clone();
    assert_eq!((cents(&pay["collected"]), cents(&pay["refunded"])), (sold, 6666));
    let sess = &a["sessions"][0];
    let cur = s.till_current(&w, true).unwrap();
    assert_eq!(sess["expected"], cur["summary"]["expected"], "expected cash is the till's own figure, not a recomputation");
    assert_eq!(cents(&sess["expected"]), 50_000 + sold - 6666);
    // Another operator sees nothing of u1 unless supervisor; a supervisor can narrow by operator and sees the inventory of the register.
    let other = s.local_analytics(&who("u2"), &json!({ "from": 0, "to": 1_000 }), false, true).unwrap();
    assert_eq!((other["current"]["transactions"].clone(), other["sessions"].as_array().unwrap().len(), other["inventory"].clone()), (json!(0), 0, Value::Null));
    let sup = s.local_analytics(&who("u2"), &json!({ "from": 0, "to": 1_000, "operatorId": "u1" }), true, true).unwrap();
    assert_eq!(sup["current"]["transactions"], 2);
    assert_eq!(sup["inventory"]["rows"][0]["assigned"], "20.000");
    // The period decides: nothing is counted outside it, and a bad range is refused.
    assert_eq!(s.local_analytics(&w, &json!({ "from": 5_000, "to": 6_000 }), false, true).unwrap()["current"]["transactions"], 0);
    assert_eq!(s.local_analytics(&w, &json!({ "from": 10, "to": 10 }), false, true).unwrap_err(), "INVALID_ARG:range");
}
