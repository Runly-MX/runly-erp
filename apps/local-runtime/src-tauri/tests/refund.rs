//! F02-E2 on real SQLite: refunds of this terminal's own sales. Partial/successive/total refunds with exact cumulative
//! amounts, persistent limits, authority (release), policy, supervisor, cash, idempotency, fault injection, real process
//! aborts, handover after restart, close with refunds, sync payload, and an upgrade from a v7 store with data.
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::refund::REFUND_FAULT_POINTS;
use runly_local_runtime_lib::store::sale::set_fault;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f02e2-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }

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
fn policy() -> Value { json!({ "version": 1, "windowDays": 30, "maxAmount": "5000.00", "nonReturnableProductIds": [], "supervisor": "ALWAYS", "cashLimit": "EXPECTED_CASH" }) }
const DAY: i64 = 86_400_000;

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

#[test]
fn successive_partial_refunds_add_up_exactly_and_never_exceed_the_sale() {
    let d = dir("partial"); let mut s = setup(&d, 500);
    let sale = sell(&mut s, 1, &[("SKU-A", 3), ("SKU-E", 10)]);
    let (sid, a, e) = (sale["saleId"].as_str().unwrap().to_string(), line_id(&sale, 0), line_id(&sale, 1));
    let sale_hash: String = s.conn.query_row("SELECT receipt_hash FROM sale", [], |r| r.get(0)).unwrap();
    let r1 = refund(&mut s, 100, &sid, &req(&[(&a, 1, "RESALABLE")]), 100).unwrap();
    assert_eq!((r1["total"].clone(), r1["folio"].clone(), r1["saleFolio"].clone()), (json!("33.33"), json!("T1-00000002"), json!("T1-00000001")), "own folio from the same series, never the sale's");
    assert_eq!(r1["receipt"]["notice"], "Comprobante de devolucion. No es un CFDI ni una nota de credito fiscal.");
    // Ten single refunds of the 10 x 0.05 line add up to the line exactly (the rounding edge cases are in the shared vectors).
    let mut e_total = 0i64;
    for i in 0..10 { let r = refund(&mut s, 200 + i, &sid, &req(&[(&e, 1, "DAMAGED")]), 101 + i as i64).unwrap(); e_total += (r["total"].as_str().unwrap().parse::<f64>().unwrap() * 100.0).round() as i64; }
    assert_eq!(e_total, 50, "the 0.50 line refunds 0.50 in total");
    assert_eq!(refund(&mut s, 300, &sid, &req(&[(&e, 1, "DAMAGED")]), 120).unwrap_err(), "REFUND_EXCEEDS_QUANTITY");
    let r2 = refund(&mut s, 301, &sid, &req(&[(&a, 2, "INSPECTION")]), 121).unwrap();
    assert_eq!(r2["total"], "66.66", "the last units take the remainder: 99.99 in total");
    assert_eq!(refund(&mut s, 302, &sid, &req(&[(&a, 1, "RESALABLE")]), 122).unwrap_err(), "REFUND_EXCEEDS_QUANTITY");
    // The trigger enforces the limit even if the caller is wrong.
    let err = s.conn.execute("INSERT INTO refund_line(refund_id,sale_id,line_id,item_id,sold_qty,qty,disposition) VALUES((SELECT refund_id FROM refund LIMIT 1),?1,?2,'A',3,1,'RESALABLE')", [&sid, &a]).unwrap_err().to_string();
    assert!(err.contains("REFUND") , "{err}");
    let q = s.refund_quote(&who("u1"), Some(&sid), None, &policy(), 130).unwrap();
    assert!(q["lines"].as_array().unwrap().iter().all(|l| l["availableQty"] == 0 && l["availableAmount"] == "0.00"));
    assert_eq!(q["refunds"].as_array().unwrap().len(), 12);
    // The sale is untouched and shows as fully refunded; the drawer paid out exactly the sale total.
    assert_eq!(s.conn.query_row("SELECT receipt_hash FROM sale", [], |r| r.get::<_, String>(0)).unwrap(), sale_hash);
    assert_eq!(s.sale_get(&who("u1"), Some(&sid), None).unwrap()["refundState"], "FULL");
    let cur = s.till_current(&who("u1"), true).unwrap();
    assert_eq!((cur["summary"]["refundsOut"].clone(), cur["summary"]["refundsCount"].clone(), cur["summary"]["cashOut"].clone(), cur["summary"]["expected"].clone()), (json!("100.49"), json!(12), json!("0.00"), json!("500.00")));
    // Returned goods never re-enter the local quota.
    assert_eq!(s.quota_status("co", 200).unwrap()["quotas"][0]["available"], json!(17));
    for (t, n) in [("refund", 12), ("refund_line", 12), ("folio_issued", 13), ("commercial_identity", 13)] { assert_eq!(count(&s, t), n, "{t}"); }
}

#[test]
fn policy_supervisor_cash_window_and_authority_are_enforced() {
    let d = dir("policy"); let mut s = setup(&d, 500); let w = who("u1");
    let sale = sell(&mut s, 1, &[("SKU-A", 2)]);
    let (sid, a) = (sale["saleId"].as_str().unwrap().to_string(), line_id(&sale, 0));
    s.refund_begin(&w, &id(100), &sid, 30).unwrap();
    let r = req(&[(&a, 1, "RESALABLE")]);
    let conf = |s: &mut Store, ap: Option<&str>, p: &Value, now: i64| s.refund_confirm(&w, &actor("u1"), &id(100), &r, ap, p, &json!({}), now);
    assert_eq!(conf(&mut s, None, &policy(), 31).unwrap_err(), "SUPERVISOR_REQUIRED");
    assert_eq!(conf(&mut s, Some("sup"), &Value::Null, 31).unwrap_err(), "REFUND_POLICY_MISSING");
    assert_eq!(conf(&mut s, Some("sup"), &json!({ "version": 1, "windowDays": 30, "maxAmount": "10.00" }), 31).unwrap_err(), "REFUND_LIMIT_EXCEEDED");
    assert_eq!(conf(&mut s, Some("sup"), &json!({ "version": 1, "windowDays": 30, "maxAmount": "500.00", "nonReturnableProductIds": ["p-A"] }), 31).unwrap_err(), "NON_RETURNABLE:SKU-A");
    assert_eq!(conf(&mut s, Some("sup"), &policy(), 21 + 31 * DAY).unwrap_err(), "REFUND_WINDOW_EXPIRED");
    assert_eq!(s.refund_confirm(&w, &actor("u1"), &id(100), &json!({ "lines": [{ "lineId": a, "qty": 1, "disposition": "RESALABLE" }], "reason": { "code": "OTHER" } }), Some("sup"), &policy(), &json!({}), 31).unwrap_err(), "REASON_REQUIRED");
    // The drawer only holds the float plus the sale: a refund larger than the expected cash is refused.
    s.till_movement(&w, &actor("u1"), &id(7), "OUT", "560.00", &json!({ "reason": "Deposito" }), Some("sup"), 32).unwrap();
    assert_eq!(conf(&mut s, Some("sup"), &policy(), 33).unwrap_err(), "INSUFFICIENT_CASH");
    s.till_movement(&w, &actor("u1"), &id(8), "IN", "100.00", &json!({ "reason": "Cambio" }), None, 34).unwrap();
    assert_eq!(conf(&mut s, Some("sup"), &policy(), 35).unwrap()["total"], "33.33");
    // Release: final, depends on every refund, and blocks any later local refund (also at the SQL level).
    let rel = s.refund_release(&w, &actor("u1"), &id(500), &sid, Some("sup"), 40).unwrap();
    assert_eq!(rel["refunds"], 1);
    assert_eq!(s.refund_release(&w, &actor("u1"), &id(500), &sid, Some("sup"), 41).unwrap()["replayed"], true);
    assert_eq!(s.refund_release(&w, &actor("u1"), &id(501), &sid, Some("sup"), 41).unwrap_err(), "REFUND_AUTHORITY_RELEASED");
    let q = s.refund_quote(&w, Some(&sid), None, &policy(), 42).unwrap();
    assert_eq!((q["refundable"].clone(), q["blocked"].clone(), q["authority"]["holder"].clone()), (json!(false), json!("REFUND_AUTHORITY_RELEASED"), json!("INSTANCE")));
    s.refund_begin(&w, &id(101), &sid, 43).unwrap();
    assert_eq!(s.refund_confirm(&w, &actor("u1"), &id(101), &r, Some("sup"), &policy(), &json!({}), 44).unwrap_err(), "REFUND_AUTHORITY_RELEASED");
    let env: Vec<Value> = s.claim_commerce(1_000_000, 50).unwrap();
    let release = env.iter().find(|o| o["opType"] == "commerce.refund.release").unwrap();
    let refund_op = env.iter().find(|o| o["opType"] == "commerce.refund.commit").unwrap();
    assert!(refund_op["seq"].as_i64() < release["seq"].as_i64());
    assert_eq!(release["payload"]["dependsOn"], json!([sid, refund_op["payload"]["refundId"]]));
    assert_eq!(refund_op["attachments"]["receipt"]["refundId"], refund_op["payload"]["refundId"], "the refund receipt travels with the operation");
    assert_eq!(refund_op["payload"]["dependsOn"][1], json!(sid));
    // A sale of another terminal is not refundable here.
    let other = Who { company: "co", outlet: "o1", terminal: "t2", user: "u1", can_discount: false, is_supervisor: false };
    assert_eq!(s.refund_quote(&other, Some(&sid), None, &policy(), 50).unwrap_err(), "SALE_NOT_FOUND");
}

#[test]
fn same_attempt_replays_and_other_content_is_an_incident() {
    let d = dir("idem"); let mut s = setup(&d, 500); let w = who("u1");
    let sale = sell(&mut s, 1, &[("SKU-A", 2)]);
    let (sid, a) = (sale["saleId"].as_str().unwrap().to_string(), line_id(&sale, 0));
    let first = refund(&mut s, 100, &sid, &req(&[(&a, 1, "RESALABLE")]), 30).unwrap();
    // Double Enter / double click / lost IPC reply: the same attempt returns the same refund.
    let again = s.refund_confirm(&w, &actor("u1"), &id(100), &req(&[(&a, 1, "RESALABLE")]), Some("sup"), &policy(), &json!({}), 31).unwrap();
    assert_eq!((again["refundId"].clone(), again["replayed"].clone()), (first["refundId"].clone(), json!(true)));
    assert_eq!(s.refund_begin(&w, &id(100), &sid, 32).unwrap()["state"], "CONFIRMED");
    assert_eq!(s.refund_status(&w, &id(100)).unwrap()["refundId"], first["refundId"]);
    assert_eq!(s.refund_confirm(&w, &actor("u1"), &id(100), &req(&[(&a, 2, "RESALABLE")]), Some("sup"), &policy(), &json!({}), 33).unwrap_err(), "ATTEMPT_CONFLICT");
    assert_eq!(count(&s, "refund"), 1);
    assert_eq!(s.till_incidents(&w, 10).unwrap()["incidents"][0]["kind"], "REFUND_ATTEMPT_CONFLICT");
    // A second begin for the same sale while one is live adopts it.
    s.refund_begin(&w, &id(101), &sid, 34).unwrap();
    assert_eq!(s.refund_begin(&w, &id(102), &sid, 35).unwrap()["attemptId"], id(101));
}

#[test]
fn injected_failures_leave_nothing_then_the_refund_commits_once() {
    let d = dir("fault"); let mut s = setup(&d, 500);
    let sale = sell(&mut s, 1, &[("SKU-A", 2)]);
    let (sid, a) = (sale["saleId"].as_str().unwrap().to_string(), line_id(&sale, 0));
    s.refund_begin(&who("u1"), &id(100), &sid, 30).unwrap();
    let before: Vec<i64> = ["refund", "refund_line", "folio_issued", "commercial_identity", "journal", "outbox", "cash_movement"].iter().map(|t| count(&s, t)).collect();
    for p in REFUND_FAULT_POINTS {
        set_fault(Some(p));
        let e = s.refund_confirm(&who("u1"), &actor("u1"), &id(100), &req(&[(&a, 1, "RESALABLE")]), Some("sup"), &policy(), &json!({}), 31).unwrap_err();
        set_fault(None);
        assert_eq!(e, format!("FAULT_INJECTED:{p}"));
        let now: Vec<i64> = ["refund", "refund_line", "folio_issued", "commercial_identity", "journal", "outbox", "cash_movement"].iter().map(|t| count(&s, t)).collect();
        assert_eq!(now, before, "nothing partial after {p}");
    }
    assert_eq!(s.refund_confirm(&who("u1"), &actor("u1"), &id(100), &req(&[(&a, 1, "RESALABLE")]), Some("sup"), &policy(), &json!({}), 32).unwrap()["folio"], "T1-00000002");
}

#[test]
fn refund_crash_child() {
    // Runs only as a child of the abort test: the refund aborts the process at the point named by RUNLY_LR_FAULT.
    let Ok(d) = std::env::var("RUNLY_REFUND_CHILD") else { return };
    let mut s = open(Path::new(&d));
    let (sid, a): (String, String) = (std::env::var("RUNLY_REFUND_SALE").unwrap(), std::env::var("RUNLY_REFUND_LINE").unwrap());
    let _ = s.refund_begin(&who("u1"), &id(100), &sid, 30);
    let _ = s.refund_confirm(&who("u1"), &actor("u1"), &id(100), &req(&[(&a, 1, "RESALABLE")]), Some("sup"), &policy(), &json!({}), 31);
    std::process::exit(3);
}

#[test]
fn a_real_abort_before_commit_leaves_nothing_and_after_commit_needs_a_supervised_handover() {
    let d = dir("abort"); let mut s = setup(&d, 500);
    let sale = sell(&mut s, 1, &[("SKU-A", 2)]);
    let (sid, a) = (sale["saleId"].as_str().unwrap().to_string(), line_id(&sale, 0));
    drop(s);
    for (p, committed) in [("refund_precommit", false), ("refund_postcommit", true)] {
        let st = std::process::Command::new(std::env::current_exe().unwrap()).args(["--exact", "refund_crash_child", "--test-threads=1", "--nocapture"])
            .env("RUNLY_REFUND_CHILD", &d).env("RUNLY_REFUND_SALE", &sid).env("RUNLY_REFUND_LINE", &a).env("RUNLY_LR_FAULT", format!("{p}:abort")).output().unwrap().status;
        assert!(!st.success() && st.code() != Some(3), "{p}: the child must really abort");
        let s = open(&d);
        assert_eq!(count(&s, "refund"), committed as i64, "{p}");
        assert_eq!(s.conn.query_row("SELECT state FROM refund_attempt WHERE attempt_id=?1", [id(100)], |r| r.get::<_, String>(0)).unwrap(), if committed { "CONFIRMED" } else { "STARTED" });
    }
    // After restart: the refund exists once, its cash handover is unknown, counting is blocked until a supervisor decides.
    let mut s = open(&d); let w = who("u1");
    let p = s.refund_pending(&w).unwrap();
    let rid = p["handovers"][0]["refundId"].as_str().unwrap().to_string();
    assert_eq!(p["handovers"][0]["interrupted"], true);
    assert_eq!(s.till_count(&w, "466.67", &json!([]), 40).unwrap_err(), "UNRESOLVED_REFUND_HANDOVER");
    assert_eq!(s.refund_handover(&w, &rid, "DELIVERED", None, None, 41).unwrap_err(), "SUPERVISOR_REQUIRED");
    assert_eq!(s.refund_status(&w, &id(100)).unwrap()["refundId"], json!(rid), "the original result is recoverable");
    s.refund_handover(&w, &rid, "NOT_DELIVERED", Some("sup"), Some("El cliente se fue"), 42).unwrap();
    assert_eq!(s.refund_handover(&w, &rid, "DELIVERED", Some("sup"), None, 43).unwrap_err(), "HANDOVER_ALREADY_RECORDED");
    assert_eq!(s.till_incidents(&w, 5).unwrap()["incidents"][0]["kind"], "REFUND_CASH_NOT_DELIVERED");
    // The close accounts the refund on its own line; the counted surplus is the undelivered cash.
    let c = s.till_count(&w, "500.00", &json!([]), 44).unwrap();
    assert_eq!((c["summary"]["refundsOut"].clone(), c["summary"]["expected"].clone(), c["difference"].clone()), (json!("33.33"), json!("533.33"), json!("-33.33")));
}

#[test]
fn same_run_handover_needs_no_supervisor_and_close_carries_refunds() {
    let d = dir("close"); let mut s = setup(&d, 500); let w = who("u1");
    let sale = sell(&mut s, 1, &[("SKU-A", 1)]);
    let r = refund(&mut s, 100, sale["saleId"].as_str().unwrap(), &req(&[(&line_id(&sale, 0), 1, "RESALABLE")]), 30).unwrap();
    assert_eq!(r["handover"], "PENDING");
    s.refund_handover(&w, r["refundId"].as_str().unwrap(), "DELIVERED", None, None, 31).unwrap();
    s.till_count(&w, "500.00", &json!([]), 32).unwrap();
    let close = s.till_close(&w, &actor("u1"), &id(900), None, None, 33).unwrap();
    let sm = &close["close"]["summary"];
    assert_eq!((sm["cashSales"].clone(), sm["refundsOut"].clone(), sm["refundsCount"].clone(), sm["expected"].clone()), (json!("33.33"), json!("33.33"), json!(1), json!("500.00")));
    // A refund document prints and previews like a sale, with its own title and the original folio.
    let (lines, title) = s.doc_lines(&s.conn, &w, "REFUND", r["refundId"].as_str(), false, None, 32, "-").unwrap();
    let text: Vec<String> = lines.iter().filter_map(|l| l.text().map(|t| t.0.to_string())).collect();
    assert_eq!(title, "T1-00000002");
    assert!(text.iter().any(|t| t.contains("DEVOLUCION")) && text.iter().any(|t| t.contains("Venta original") && t.contains("T1-00000001")));
    s.job_enqueue(&w, "REFUND", r["refundId"].as_str(), "REPRINT", Some("copia"), 34).unwrap();
}

#[test]
fn upgrade_from_a_v7_store_with_sales_keeps_everything() {
    use runly_local_runtime_lib::store::{Migration, MIGRATIONS};
    let d = dir("upgrade");
    {
        let v7: &[Migration] = &MIGRATIONS[..7];
        let mut s = Store::open_with(&d.join("store.db"), &MASTER, v7).unwrap();
        lend_exact(&s);
        let (g, f) = s.projection_begin("co", 1).unwrap();
        s.apply_projection_page("co", &[row("A", "33.33", "16.0000", Some(true))], "c", g, 2).unwrap();
        s.projection_finish("co", &json!({ "count": 1, "digest": hexsha(b"p-A"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
        s.quota_install("co", "t1", &[json!({ "assignmentId": "q-A", "itemId": "A", "terminalId": "t1", "assigned": "5", "consumedKnown": "0", "version": 1, "expiresAt": null })], 5).unwrap();
        s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
        // Today's lease code writes folio_lease.purpose (v11) and grant_evidence (v12): lend both, drop them before the upgrade.
        s.conn.execute("ALTER TABLE folio_lease ADD COLUMN purpose TEXT NOT NULL DEFAULT 'NORMAL'", []).unwrap();
        s.conn.execute("ALTER TABLE folio_lease ADD COLUMN grant_evidence TEXT", []).unwrap();
        // F04-A: the printer lookup and the test job read/write the v13 printer and job columns.
        for c in ["adapter TEXT NOT NULL DEFAULT 'WINDOWS_GDI'", "profile TEXT NOT NULL DEFAULT 'generic-80'", "alias TEXT"] { s.conn.execute(&format!("ALTER TABLE printer_config ADD COLUMN {c}"), []).unwrap(); }
        s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": 50, "epoch": 0 }), 5).unwrap();
        s.till_open(&who("u1"), &actor("u1"), &id(1), "100.00", &json!([]), 1).unwrap();
        // The sale commits; the v8 read after it (refund state) cannot run on a v7 schema, which a real binary never uses.
        let w = who("u1");
        s.cart_create(&w, &id(9), &id(8), 10).unwrap();
        s.cart_add(&w, &id(8), &id(7), Some("SKU-A"), None, 1, 11).unwrap();
        let h = s.cart_prepare(&w, &id(8), &id(6), "33.33", 13).unwrap()["preparedHash"].as_str().unwrap().to_string();
        s.charge_begin(&w, &id(5), &id(8), &h, 20).unwrap();
        s.conn.execute_batch(include_str!("../src/store/sql/017_receipt_templates.sql")).unwrap(); // lent for the sale (F05-B), dropped below
        s.conn.execute_batch(include_str!("../src/store/sql/021_charge_tender.sql")).unwrap(); // AirFlow D2 tenders the charge reads, lent like the others
        s.conn.execute_batch("CREATE TABLE print_policy_local(company_id TEXT, terminal_id TEXT, version INTEGER, mandatory_sale INTEGER, mandatory_cancellation INTEGER, mandatory_refund INTEGER, copies INTEGER, primary_printer TEXT, fallback_printer TEXT, source TEXT, updated_at INTEGER, updated_by TEXT)").unwrap(); // lent for the sale (R08), dropped below
        let _ = s.charge_confirm(&w, &actor("u1"), &id(5), &json!([{ "method": "CASH", "tendered": "33.33" }]), &json!({}), 1, 21);
        s.conn.execute_batch("DROP TABLE receipt_template_active; DROP TABLE receipt_template_version; DROP TABLE print_policy_local; DROP TABLE charge_tender;").unwrap();
        s.job_enqueue(&who("u1"), "TEST", None, "TEST", None, 22).unwrap();
        for c in ["adapter", "profile", "alias"] { s.conn.execute(&format!("ALTER TABLE printer_config DROP COLUMN {c}"), []).unwrap(); }
        s.conn.execute("ALTER TABLE folio_lease DROP COLUMN purpose", []).unwrap();
        s.conn.execute("ALTER TABLE folio_lease DROP COLUMN grant_evidence", []).unwrap();
        unlend_exact(&s);
        assert_eq!(s.schema_version().unwrap(), 7);
    }
    let mut s = open(&d);
    assert_eq!(s.schema_version().unwrap(), MIGRATIONS.last().unwrap().version);
    assert!(d.join("store.pre-v7").exists(), "pre-upgrade snapshot");
    for (t, n) in [("sale", 1), ("print_job", 1), ("journal", 2)] { assert_eq!(count(&s, t), n, "{t}"); }
    let sale = s.sales_list(&who("u1"), &json!({})).unwrap()["sales"][0].clone();
    assert_eq!(sale["refundState"], "NONE");
    let full = s.sale_get(&who("u1"), sale["saleId"].as_str(), None).unwrap();
    assert_eq!(refund(&mut s, 100, sale["saleId"].as_str().unwrap(), &req(&[(&line_id(&full, 0), 1, "RESALABLE")]), 30).unwrap()["total"], "33.33");
}

/// F04-A: the refund receipt reaches the thermal printer through the same raw adapter as a sale; printing it (or failing to)
/// creates no refund, folio, payment, stock or cash row.
#[test]
fn a_refund_receipt_prints_through_the_raw_adapter_without_any_commercial_effect() {
    let d = dir("raw-refund"); let mut s = setup(&d, 500);
    let w = who("u1");
    s.printer_set(&w, &json!({ "printer": "Lab Thermal", "adapter": "ESCPOS_RAW", "profile": "generic-80", "mode": "MANUAL", "version": 0 }), 6).unwrap();
    let sale = sell(&mut s, 1, &[("SKU-A", 2)]);
    let (sid, a) = (sale["saleId"].as_str().unwrap().to_string(), line_id(&sale, 0));
    let r = refund(&mut s, 100, &sid, &req(&[(&a, 1, "RESALABLE")]), 100).unwrap();
    let rid = r["refundId"].as_str().unwrap().to_string();
    let tables = ["sale", "refund", "sale_payment", "stock_consumption", "cash_movement", "journal", "folio_issued", "outbox"];
    let before: Vec<i64> = tables.iter().map(|t| count(&s, t)).collect();
    let j = s.job_enqueue(&w, "REFUND", Some(&rid), "MANUAL", None, 110).unwrap();
    let t = s.print_claim(&w, &j, 111).unwrap();
    let bytes = t.bytes.expect("raw bytes");
    let folio = r["folio"].as_str().unwrap();
    assert!(bytes.windows(folio.len()).any(|x| x == folio.as_bytes()), "the refund's own folio is printed");
    assert!(bytes.windows(10).any(|x| x == b"devolucion"));
    assert_eq!(&bytes[bytes.len() - 4..], &[0x1d, 0x56, 66, 3]);
    s.print_finish(&w, &j, &Err("PRINTER_OFFLINE".into()), 112).unwrap();
    assert_eq!(tables.iter().map(|t| count(&s, t)).collect::<Vec<_>>(), before);
}

/// R06: a cancellation is a full refund of a sale without refunds that keeps the sale's folio on its document and marks it CANCELADO.
fn cancel_req(sale: &Value) -> Value {
    let lines: Vec<Value> = sale["receipt"]["lines"].as_array().unwrap().iter().map(|l| json!({ "lineId": l["lineId"], "qty": l["quantity"].as_str().unwrap().parse::<i64>().unwrap(), "disposition": "RESALABLE" })).collect();
    json!({ "lines": lines, "reason": { "code": "CAPTURE_ERROR" }, "cancellation": true })
}

#[test]
fn a_cancellation_covers_the_whole_sale_once_and_prints_the_sale_folio_as_cancelado() {
    let d = dir("cancel"); let mut s = setup(&d, 500);
    let sale = sell(&mut s, 1, &[("SKU-A", 3), ("SKU-E", 10)]);
    let sid = sale["saleId"].as_str().unwrap().to_string();
    let cash_before: String = s.conn.query_row("SELECT COUNT(*) FROM cash_movement WHERE kind='REFUND_OUT'", [], |r| r.get::<_, i64>(0).map(|n| n.to_string())).unwrap();
    assert_eq!(cash_before, "0");
    let r = refund(&mut s, 300, &sid, &cancel_req(&sale), 100).unwrap();
    assert_eq!(r["state"], "CONFIRMED_LOCAL");
    assert_eq!(r["total"], sale["receipt"]["totals"]["totalAmount"], "the whole sale is compensated");
    assert_ne!(r["folio"], r["saleFolio"], "the cancellation keeps its own internal identity and folio");
    assert_eq!(r["receipt"]["cancellation"], true);
    let opts = runly_local_runtime_lib::receipt::DocOpts { copy: false, copy_note: None, local_time: None, sync_label: None };
    let text = serde_json::to_string(&runly_local_runtime_lib::receipt::layout_refund(&r["receipt"], &opts, 42)).unwrap();
    assert!(text.contains("VENTA CANCELADA") && text.contains("CANCELADO"), "{text}");
    assert!(text.contains(r["saleFolio"].as_str().unwrap()), "the document shows the sale folio");
    // A second cancellation, a refund after it and a replay change nothing.
    assert!(refund(&mut s, 301, &sid, &cancel_req(&sale), 101).is_err());
    assert_eq!(count(&s, "refund"), 1);
    assert_eq!(count(&s, "outbox"), 3, "till open + sale + one cancellation");
}

#[test]
fn a_cancellation_is_refused_after_a_refund_or_when_it_does_not_cover_every_line() {
    let d = dir("cancel-refused"); let mut s = setup(&d, 500);
    let sale = sell(&mut s, 1, &[("SKU-A", 3)]);
    let (sid, a) = (sale["saleId"].as_str().unwrap().to_string(), line_id(&sale, 0));
    let mut partial = req(&[(&a, 2, "RESALABLE")]); partial["cancellation"] = json!(true);
    assert_eq!(refund(&mut s, 310, &sid, &partial, 100).unwrap_err(), "CANCEL_NOT_FULL");
    assert_eq!(count(&s, "refund"), 0);
    refund(&mut s, 311, &sid, &req(&[(&a, 1, "RESALABLE")]), 101).unwrap();
    let e = refund(&mut s, 312, &sid, &cancel_req(&sale), 102).unwrap_err();
    assert_eq!(e, "CANCEL_AFTER_REFUND");
    assert_eq!(count(&s, "refund"), 1, "only the plain refund exists");
}

#[test]
fn a_mandatory_policy_queues_the_authorised_copies_for_a_cancellation_and_central_is_monotonic() {
    let d = dir("print-policy"); let mut s = setup(&d, 500);
    let w = who("u1");
    let pol = |source: &str, version: i64, copies: i64| json!({ "source": source, "version": version, "copies": copies, "mandatory": { "SALE": false, "CANCELLATION": true, "REFUND": false }, "primaryPrinter": "Primary test printer", "fallbackPrinter": "Fallback test printer" });
    assert_eq!(s.print_policy_set(&w, &pol("CENTRAL", 3, 2), 50).unwrap()["version"], 3);
    // An older central version never lowers the obligation; the edge cannot override a central policy.
    assert_eq!(s.print_policy_set(&w, &pol("CENTRAL", 2, 1), 51).unwrap()["copies"], 2);
    assert_eq!(s.print_policy_set(&w, &pol("EDGE_LOCAL", 3, 1), 52).unwrap_err(), "POLICY_OWNED_BY_CENTRAL");
    assert!(s.print_policy_set(&w, &pol("CENTRAL", 4, 9), 53).is_err(), "copies are bounded 1..5");
    let sale = sell(&mut s, 1, &[("SKU-A", 3)]);
    let sid = sale["saleId"].as_str().unwrap().to_string();
    let jobs = |s: &Store| -> (i64, i64) { (s.conn.query_row("SELECT COUNT(*) FROM print_job WHERE origin='AUTO' AND doc_kind='REFUND'", [], |r| r.get(0)).unwrap(), s.conn.query_row("SELECT COALESCE(SUM(copies),0) FROM print_job WHERE printer='Primary test printer'", [], |r| r.get(0)).unwrap()) };
    assert_eq!(jobs(&s), (0, 0), "a sale is not mandatory under this policy and the terminal is not in AUTO mode");
    refund(&mut s, 300, &sid, &cancel_req(&sale), 100).unwrap();
    assert_eq!(jobs(&s), (1, 2), "one idempotent AUTO job carrying the two authorised copies, to the primary printer, never the fallback");
    let job: String = s.conn.query_row("SELECT job_id FROM print_job WHERE origin='AUTO'", [], |r| r.get(0)).unwrap();
    // Each authorised copy has its own result: after copy 1 went and copy 2 failed, a retry only owes copy 2.
    assert_eq!(s.print_copy_plan(&w, &job).unwrap(), (2, 0));
    s.print_copy_record(&w, &job, 1, &Ok(7), 150).unwrap();
    s.print_copy_record(&w, &job, 2, &Err("PRINTER_OFFLINE".into()), 151).unwrap();
    assert_eq!(s.print_copy_plan(&w, &job).unwrap(), (2, 1), "copy 1 is never sent again");
    s.print_copy_record(&w, &job, 2, &Err("SPOOLER_TIMEOUT".into()), 152).unwrap();
    let c2: String = s.conn.query_row("SELECT state FROM print_job_copy WHERE job_id=?1 AND copy_no=2", [&job], |r| r.get(0)).unwrap();
    assert_eq!(c2, "UNKNOWN", "an uncertain copy is never confused with a failed one");
    // A CONFIRMED failure moves the job once to the alternate printer; a failure there stays FAILED; an uncertain result never moves it.
    let state = |s: &Store| -> (String, String) { s.conn.query_row("SELECT state, printer FROM print_job WHERE job_id=?1", [&job], |r| Ok((r.get(0)?, r.get(1)?))).unwrap() };
    // A job bound to a Device Hub device must follow the alternate printer to ITS device, not keep routing to the failed one.
    for (id, name) in [("dev-p", "Primary test printer"), ("dev-f", "Fallback test printer")] {
        s.conn.execute("INSERT INTO device(device_id,company_id,terminal_id,kind,name,transport,host,port,version,updated_at,updated_by) VALUES(?1,'co','t1','PRINTER',?2,'TCP','127.0.0.1',9100,1,1,'u1')", rusqlite::params![id, name]).unwrap();
    }
    s.conn.execute("UPDATE print_job SET state='SENDING', device_id='dev-p' WHERE job_id=?1", [&job]).unwrap();
    s.print_finish(&w, &job, &Err("PRINTER_OFFLINE".into()), 200).unwrap();
    assert_eq!(state(&s), ("QUEUED".into(), "Fallback test printer".into()));
    let dev: Option<String> = s.conn.query_row("SELECT device_id FROM print_job WHERE job_id=?1", [&job], |r| r.get(0)).unwrap();
    assert_eq!(dev.as_deref(), Some("dev-f"), "the alternate printer re-routes the Device Hub device too");
    s.conn.execute("UPDATE print_job SET state='SENDING' WHERE job_id=?1", [&job]).unwrap();
    s.print_finish(&w, &job, &Err("PRINTER_OFFLINE".into()), 201).unwrap();
    assert_eq!(state(&s).0, "FAILED", "the alternate printer is tried once");
    s.conn.execute("UPDATE print_job SET state='SENDING', printer='Primary test printer' WHERE job_id=?1", [&job]).unwrap();
    s.print_finish(&w, &job, &Err("SPOOLER_TIMEOUT".into()), 202).unwrap();
    assert_eq!(state(&s), ("UNKNOWN".into(), "Primary test printer".into()), "an unknown result is never resent to another printer");
    // R08: a mandatory automatic job cannot be closed as an ordinary cancel; an authorised exception needs a reason, keeps the
    // obligation (job + document) and is idempotent.
    s.conn.execute("UPDATE print_job SET state='FAILED' WHERE job_id=?1", [&job]).unwrap();
    assert_eq!(s.print_resolve(&w, &job, "CANCEL", 210).unwrap_err(), "PRINT_MANDATORY_EXCEPTION_REQUIRED");
    assert_eq!(s.print_exception(&w, &actor("u1"), &job, "no", 211).unwrap_err(), "INVALID_ARG:reason");
    let ex = s.print_exception(&w, &actor("u1"), &job, "Impresora sin papel, venta urgente", 212).unwrap();
    assert_eq!(ex["state"], "CANCELLED");
    assert_eq!(s.print_exception(&w, &actor("u1"), &job, "otra razon distinta", 213).unwrap()["state"], "CANCELLED");
    assert_eq!(count(&s, "print_exception_local"), 1, "one exception per job");
    assert_eq!(count(&s, "outbox"), 4, "till open + sale + cancellation + the exception, journaled once");
    assert_eq!(count(&s, "refund"), 1, "the cancellation itself is untouched");
    drop(s); let s = open(&d);
    assert_eq!(jobs(&s), (1, 2), "recovered after a restart without another job");
    drop(s); std::fs::remove_dir_all(d).unwrap();
}
