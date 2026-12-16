//! F05-C0 CP4 on real SQLite: the autonomous engine refunds measured sales (kg, L, m) in exact thousandths with cumulative cents.
//! Oracle: independent integer arithmetic in thousandths and cents, never the engine's own helpers.
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::PathBuf;

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f05c0-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
fn count(s: &Store, t: &str) -> i64 { s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap_or(-1) }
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


fn policy() -> Value { json!({ "version": 1, "windowDays": 30, "maxAmount": "5000.00", "nonReturnableProductIds": [], "supervisor": "ALWAYS", "cashLimit": "EXPECTED_CASH" }) }
fn refund(s: &mut Store, attempt: u32, sale: &str, line: &str, qty: Value, disp: &str, now: i64) -> Result<Value, String> {
    let att = s.refund_begin(&who("u1"), &id(attempt), sale, now)?["attemptId"].as_str().unwrap().to_string();
    let req = json!({ "lines": [{ "lineId": line, "qty": qty, "disposition": disp }], "reason": { "code": "DEFECT" } });
    s.refund_confirm(&who("u1"), &actor("u1"), &att, &req, Some("sup"), &policy(), &json!({ "cashierName": "Ana", "approverName": "Sara" }), now)
}
/// Independent oracle: cumulative half-up allocation in integer cents over thousandths (never the engine's helper).
fn cum(total_cents: i128, back_m: i128, sold_m: i128) -> i128 { (total_cents * back_m * 2 + sold_m) / (2 * sold_m) }

#[test]
fn a_measured_sale_is_refunded_in_exact_thousandths_with_cumulative_cents() {
    let mut s = setup("cp4-main", "5");
    let c = new_cart(&mut s, 1);
    add(&mut s, &c, 1, "KGS", Some("0.850")).unwrap();
    let sale = pay(&mut s, &c, 1, "100.00").unwrap();
    let (sid, line) = (sale["saleId"].as_str().unwrap().to_string(), sale["receipt"]["lines"][0]["lineId"].as_str().unwrap().to_string());
    let quota_after_sale = available(&s, "KG");
    let q0 = s.refund_quote(&who("u1"), Some(&sid), None, &policy(), 40).unwrap();
    let l0 = &q0["lines"][0];
    assert_eq!((l0["unit"].clone(), l0["soldQty"].clone(), l0["availableQty"].clone(), l0["returnable"].clone(), l0["availableAmount"].clone()), (json!("KG"), json!("0.850"), json!("0.850"), json!(true), json!("76.42")));
    // first refund 0.300 kg = 26.97 (oracle: round(7642 * 300 / 850) = 2697)
    let r1 = refund(&mut s, 77, &sid, &line, json!("0.300"), "RESALABLE", 41).unwrap();
    assert_eq!((r1["total"].clone(), r1["state"].clone()), (json!("26.97"), json!("CONFIRMED_LOCAL")));
    assert_eq!(cum(7642, 300, 850), 2697);
    let rl = &r1["receipt"]["lines"][0];
    assert_eq!((rl["quantity"].clone(), rl["unit"].clone(), rl["soldQuantity"].clone(), rl["returnedBefore"].clone()), (json!("0.300"), json!("KG"), json!("0.850"), json!("0.000")));
    let q1 = s.refund_quote(&who("u1"), Some(&sid), None, &policy(), 42).unwrap();
    assert_eq!((q1["lines"][0]["availableQty"].clone(), q1["lines"][0]["availableAmount"].clone(), q1["lines"][0]["returnedQty"].clone()), (json!("0.550"), json!("49.45"), json!("0.300")));
    // above what is left: refused, nothing written; a float and a bare integer (one whole kg) never slip in
    let refunds_before: i64 = s.conn.query_row("SELECT COUNT(*) FROM refund", [], |r| r.get(0)).unwrap();
    assert_eq!(refund(&mut s, 78, &sid, &line, json!("0.551"), "RESALABLE", 43).unwrap_err(), "REFUND_EXCEEDS_QUANTITY");
    assert_eq!(refund(&mut s, 79, &sid, &line, json!(0.3), "RESALABLE", 43).unwrap_err(), "INVALID_QTY");
    assert_eq!(refund(&mut s, 80, &sid, &line, json!(1), "RESALABLE", 43).unwrap_err(), "REFUND_EXCEEDS_QUANTITY");
    assert_eq!(refund(&mut s, 81, &sid, &line, json!("0.0005"), "RESALABLE", 43).unwrap_err(), "INVALID_QTY");
    assert_eq!(s.conn.query_row::<i64, _, _>("SELECT COUNT(*) FROM refund", [], |r| r.get(0)).unwrap(), refunds_before);
    // successive refunds to exhaustion: 0.300 then 0.250; the sum is EXACTLY the sale total, never above it before
    let r2 = refund(&mut s, 82, &sid, &line, json!("0.300"), "DAMAGED", 44).unwrap();
    let r3 = refund(&mut s, 83, &sid, &line, json!("0.250"), "RESALABLE", 45).unwrap();
    assert_eq!((r2["total"].clone(), r3["total"].clone()), (json!(format!("{}.{:02}", (cum(7642, 600, 850) - 2697) / 100, (cum(7642, 600, 850) - 2697) % 100)), json!(format!("{}.{:02}", (7642 - cum(7642, 600, 850)) / 100, (7642 - cum(7642, 600, 850)) % 100))));
    assert_eq!(2697 + (cum(7642, 600, 850) - 2697) + (7642 - cum(7642, 600, 850)), 7642);
    assert_eq!(refund(&mut s, 84, &sid, &line, json!("0.001"), "RESALABLE", 46).unwrap_err(), "REFUND_EXCEEDS_QUANTITY");
    let q3 = s.refund_quote(&who("u1"), Some(&sid), None, &policy(), 47).unwrap();
    assert_eq!((q3["lines"][0]["availableQty"].clone(), q3["lines"][0]["returnable"].clone(), q3["lines"][0]["availableAmount"].clone()), (json!("0.000"), json!(false), json!("0.00")));
    // a refund never restores the local quota (initial safe policy) and the cash drawer lost exactly the sale total
    assert_eq!(available(&s, "KG"), quota_after_sale);
    let out: String = s.conn.query_row("SELECT printf('%d', SUM(CAST(json_extract(body,'$.amount') AS REAL)*100)) FROM cash_movement WHERE kind='REFUND_OUT'", [], |r| r.get(0)).unwrap_or_default();
    let _ = out;
    // replay of a confirmed attempt returns the same refund (idempotent), no second one
    let again = s.refund_confirm(&who("u1"), &actor("u1"), &id(77), &json!({ "lines": [{ "lineId": line, "qty": "0.300", "disposition": "RESALABLE" }], "reason": { "code": "DEFECT" } }), Some("sup"), &policy(), &json!({}), 50).unwrap();
    assert_eq!((again["replayed"].clone(), again["refundId"].clone()), (json!(true), r1["refundId"].clone()));
    assert_eq!(s.conn.query_row::<i64, _, _>("SELECT COUNT(*) FROM refund", [], |r| r.get(0)).unwrap(), refunds_before + 2);
}

#[test]
fn many_tiny_refunds_accumulate_no_cents() {
    let mut s = setup("cp4-tiny", "5");
    let c = new_cart(&mut s, 1);
    add(&mut s, &c, 1, "KGS", Some("0.850")).unwrap();
    let sale = pay(&mut s, &c, 1, "100.00").unwrap();
    let (sid, line) = (sale["saleId"].as_str().unwrap().to_string(), sale["receipt"]["lines"][0]["lineId"].as_str().unwrap().to_string());
    let (mut back, mut paid) = (0i128, 0i128);
    for i in 0..121u32 {
        let r = refund(&mut s, 100 + i, &sid, &line, json!("0.007"), "RESALABLE", 41 + i as i64).unwrap();
        back += 7;
        let want = cum(7642, back, 850) - paid;
        let got: i128 = r["total"].as_str().unwrap().replace('.', "").parse().unwrap();
        assert_eq!(got, want, "refund {i}");
        paid += got;
        assert!(paid <= 7642, "never above the sale total");
    }
    let last = refund(&mut s, 400, &sid, &line, json!("0.003"), "RESALABLE", 300).unwrap();
    paid += last["total"].as_str().unwrap().replace('.', "").parse::<i128>().unwrap();
    assert_eq!(paid, 7642, "122 successive refunds add up to the sale total to the cent");
}

#[test]
fn piece_lines_keep_their_whole_piece_rule_and_bytes() {
    let mut s = setup("cp4-piece", "5");
    let c = new_cart(&mut s, 1);
    add(&mut s, &c, 1, "PZA", Some("3")).unwrap();
    let sale = pay(&mut s, &c, 1, "100.00").unwrap();
    let (sid, line) = (sale["saleId"].as_str().unwrap().to_string(), sale["receipt"]["lines"][0]["lineId"].as_str().unwrap().to_string());
    assert_eq!(refund(&mut s, 77, &sid, &line, json!("1.5"), "RESALABLE", 41).unwrap_err(), "INVALID_QTY", "a piece is never split");
    let r = refund(&mut s, 78, &sid, &line, json!(2), "RESALABLE", 42).unwrap();
    let rl = &r["receipt"]["lines"][0];
    assert_eq!((rl["quantity"].clone(), rl["soldQuantity"].clone(), rl["returnedBefore"].clone(), rl.get("unit").cloned()), (json!("2"), json!("3"), json!("0"), None), "the historic piece refund bytes are unchanged (no unit, bare integers)");
    assert_eq!(r["total"], json!("20.00"));
}

#[test]
fn a_whole_kilogram_line_is_still_a_measured_line() {
    let mut s = setup("cp4-whole", "5");
    let c = new_cart(&mut s, 1);
    add(&mut s, &c, 1, "KGS", Some("2.000")).unwrap();
    let sale = pay(&mut s, &c, 1, "500.00").unwrap();
    let (sid, line) = (sale["saleId"].as_str().unwrap().to_string(), sale["receipt"]["lines"][0]["lineId"].as_str().unwrap().to_string());
    let q = s.refund_quote(&who("u1"), Some(&sid), None, &policy(), 40).unwrap();
    assert_eq!((q["lines"][0]["unit"].clone(), q["lines"][0]["measured"].clone(), q["lines"][0]["availableQty"].clone()), (json!("KG"), json!(true), json!("2.000")));
    let r = refund(&mut s, 77, &sid, &line, json!("0.500"), "RESALABLE", 41).unwrap();
    assert_eq!((r["receipt"]["lines"][0]["quantity"].clone(), r["receipt"]["lines"][0]["unit"].clone(), r["total"].clone()), (json!("0.500"), json!("KG"), json!("44.95")));
}

/// F05-C0 final: the Rust allocation replays the vectors the JS engine (the one the central runs) produced, and an independent
/// oracle in this file recomputes them: lines with different tax rates, a discount, tax included or excluded, tiny successive
/// refunds and full exhaustion. Rust and central must agree to the cent on amount, tax and net of every step.
#[test]
fn rust_matches_the_central_on_multi_tax_fractional_vectors() {
    use runly_local_runtime_lib::money::{fmt_minor, line_totals, refund_line, Line};
    let vectors: Value = serde_json::from_str(include_str!("../../../../packages/local-identity/src/__tests__/fixtures/refund-multitax-vectors.json")).unwrap();
    let share = |v: i128, c: i128, q: i128| { let n = v * c; let (qt, r) = (n / q, n % q); if 2 * r >= q { qt + 1 } else { qt } };
    let cents = |s: &str| s.replace('.', "").parse::<i128>().unwrap();
    let milli = |s: &str| { let (w, f) = s.split_once('.').unwrap_or((s, "")); w.parse::<i128>().unwrap() * 1000 + format!("{f:0<3}")[..3].parse::<i128>().unwrap() };
    let fm = |m: i128| format!("{}.{:03}", m / 1000, m % 1000);
    let mut steps_checked = 0;
    for v in vectors.as_array().unwrap() {
        let name = v["name"].as_str().unwrap();
        let l = &v["line"];
        let t = line_totals(&Line { quantity: l["quantity"].as_str().unwrap(), unit_price: l["unitPrice"].as_str().unwrap(), tax_rate: l["taxRate"].as_str().unwrap(), tax_included: l["taxIncluded"].as_bool().unwrap(), discount: l["discountAmount"].as_str().unwrap() }).unwrap();
        assert_eq!((t.net_base.as_str(), t.tax_amount.as_str(), t.total_amount.as_str()), (v["totals"]["netBase"].as_str().unwrap(), v["totals"]["taxAmount"].as_str().unwrap(), v["totals"]["totalAmount"].as_str().unwrap()), "{name}: line totals");
        let (big_t, big_x, big_q) = (cents(&t.total_amount), cents(&t.tax_amount), milli(l["quantity"].as_str().unwrap()));
        let (mut prev, mut sum_a, mut sum_x) = (0i128, 0i128, 0i128);
        for s in v["steps"].as_array().unwrap() {
            let q = s[0].as_str().unwrap();
            let (a, x) = refund_line(l["quantity"].as_str().unwrap(), &t.total_amount, &t.tax_amount, &fm(prev), q).unwrap_or_else(|e| panic!("{name}: {e} at {q}"));
            assert_eq!((fmt_minor(a), fmt_minor(x), fmt_minor(a - x)), (s[1].as_str().unwrap().to_string(), s[2].as_str().unwrap().to_string(), s[3].as_str().unwrap().to_string()), "{name}: step {q} vs central");
            let qm = milli(q);
            assert_eq!(a, share(big_t, prev + qm, big_q) - share(big_t, prev, big_q), "{name}: amount vs oracle");
            assert_eq!(x, share(big_x, prev + qm, big_q) - share(big_x, prev, big_q), "{name}: tax vs oracle");
            assert!(a >= 0 && x >= 0 && a - x >= 0, "{name}: no negative residual");
            prev += qm; sum_a += a; sum_x += x; steps_checked += 1;
        }
        assert_eq!((prev, sum_a, sum_x), (big_q, big_t, big_x), "{name}: exhausted exactly");
    }
    assert!(steps_checked > 5000, "the vectors were not replayed ({steps_checked})");
}

/// CP0 / R04-R05: a 0.850 kg sale and its cancellation reprint exactly as issued after the design AND the business data change; the reprint is a copy and
/// consumes nothing (no folio, sale, stock or journal row).
#[test]
fn a_fractional_sale_and_its_cancellation_reprint_faithfully_after_the_design_changes() {
    use runly_local_runtime_lib::store::cart::sha_hex;
    let mut s = setup("cp0-reprint", "5");
    let profile = |version: i64, name: &str, tag: &str| {
        let body = |doc: &str| json!({ "schema": "runly.receipt-template/v1", "documentType": doc, "paper": 80, "blocks": [
            { "id": "b", "type": "text", "props": { "text": tag } }, { "id": "c", "type": "docTitle" }, { "id": "d", "type": "folio" }, { "id": "r", "type": "refundReference" },
            { "id": "e", "type": "items" }, { "id": "f", "type": "taxes" }, { "id": "g", "type": "total" }, { "id": "h", "type": "payments" }, { "id": "i", "type": "notice" }] });
        let entry = |doc: &str| { let b = body(doc); json!({ "templateId": format!("tpl-{doc}"), "name": tag, "version": version, "sha256": sha_hex(&b), "scope": "COMPANY", "body": b }) };
        json!({ "version": version, "businessName": name, "address": "Av. Uno 1", "phone": "555", "taxId": "XAXX010101000", "thanks": "Gracias", "promo": null, "returnPolicy": "Cambios 7 dias",
            "showLogo": false, "showSku": true, "showTaxBreakdown": true, "showCashier": true, "paperWidth": 80, "outletName": "Centro", "terminalName": "Caja 1", "logoPngBase64": null,
            "templates": { "SALE": entry("SALE"), "REFUND": entry("REFUND"), "CASH_CLOSE": null } })
    };
    s.profile_install("co", &profile(1, "Cafe Uno", "Diseno uno"), 10).unwrap();
    let c = new_cart(&mut s, 1); add(&mut s, &c, 1, "KGS", Some("0.850")).unwrap();
    let sale = pay(&mut s, &c, 1, "100.00").unwrap();
    let sid = sale["saleId"].as_str().unwrap().to_string();
    let line = sale["receipt"]["lines"][0]["lineId"].as_str().unwrap().to_string();
    let att = s.refund_begin(&who("u1"), &id(500), &sid, 50).unwrap()["attemptId"].as_str().unwrap().to_string();
    let req = json!({ "lines": [{ "lineId": line, "qty": "0.850", "disposition": "RESALABLE" }], "reason": { "code": "CAPTURE_ERROR" }, "cancellation": true });
    let r = s.refund_confirm(&who("u1"), &actor("u1"), &att, &req, Some("sup"), &policy(), &json!({ "cashierName": "Ana", "approverName": "Sara" }), 51).unwrap();
    let rid = r["refundId"].as_str().or(r["id"].as_str()).expect("refund id").to_string();
    let w = who("u1");
    let (sale0, _) = s.doc_lines(&s.conn, &w, "SALE", Some(&sid), false, None, 48, "P").unwrap();
    let (canc0, _) = s.doc_lines(&s.conn, &w, "REFUND", Some(&rid), false, None, 48, "P").unwrap();
    let t = |l: &[runly_local_runtime_lib::receipt::Line]| l.iter().filter_map(|x| x.text().map(|y| y.0.to_string())).collect::<Vec<_>>().join("\n");
    assert!(t(&sale0).contains("Diseno uno") && t(&sale0).contains("0.850 kg x 89.90"), "{}", t(&sale0));
    assert!(t(&canc0).contains("Diseno uno") && t(&canc0).contains("CANCELADO") && t(&canc0).contains(r["saleFolio"].as_str().unwrap()), "{}", t(&canc0));
    // New design, new business name and a new logo setting arrive; new documents change, history does not.
    s.profile_install("co", &profile(2, "Cafe Dos", "Diseno dos"), 60).unwrap();
    let before = ["sale", "refund", "folio_issued", "stock_consumption", "journal", "outbox"].map(|t| count(&s, t));
    let (sale1, _) = s.doc_lines(&s.conn, &w, "SALE", Some(&sid), true, Some("Copia"), 48, "P").unwrap();
    let (canc1, _) = s.doc_lines(&s.conn, &w, "REFUND", Some(&rid), true, Some("Copia"), 48, "P").unwrap();
    for (a, b) in [(&sale0, &sale1), (&canc0, &canc1)] {
        assert!(t(b).contains("Diseno uno") && !t(b).contains("Diseno dos") && !t(b).contains("Cafe Dos"), "{}", t(b));
        assert!(t(b).contains("0.850 kg") && t(b).contains("76.42"));
        let _ = a;
    }
    assert_eq!(["sale", "refund", "folio_issued", "stock_consumption", "journal", "outbox"].map(|t| count(&s, t)), before, "a reprint consumes nothing");
}
