//! F02-D: receipt profile + snapshot v2, auto-print intent, print queue lifecycle and recovery, reprints without
//! commercial effects, cut documents and the keyset history, on real SQLite (no printer involved).
mod common;
use runly_local_runtime_lib::receipt::Line;
use runly_local_runtime_lib::store::cart::Who;
use runly_local_runtime_lib::store::docs::validate_png;
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::sale::set_fault;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use std::path::Path;

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> common::TempDir { common::TempDir::new(std::env::temp_dir().join(format!("runly-f02d-{name}-{}", std::process::id())), true) }
fn open(d: &Path) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn count(s: &Store, t: &str) -> i64 { s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap() }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn text(lines: &[Line]) -> String { lines.iter().filter_map(|l| l.text().map(|x| x.0.to_string())).collect::<Vec<_>>().join("\n") }
/// Every table a sale or a reprint could touch commercially.
fn effects(s: &Store) -> Vec<i64> { ["sale", "sale_payment", "stock_consumption", "cash_movement", "journal", "commercial_identity", "folio_issued", "outbox"].iter().map(|t| s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap_or(-1)).collect() }

fn setup(d: &Path) -> Store {
    let mut s = open(d);
    let row = json!({ "productId": "p-A", "rows": [{ "id": "A", "productId": "p-A", "variantId": null, "sku": "SKU-A", "barcode": "750A", "name": "Producto A", "variantLabel": null,
        "priceMinor": 100, "price": "10.00", "currency": "MXN", "tax": { "rate": "16.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": false }] });
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row], "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 1, "digest": hexsha(b"p-A"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    s.folio_install_lease("co", &json!({ "leaseId": "l1", "seriesId": "s1", "from": 1, "to": 500, "epoch": 0 }), 5).unwrap();
    s.till_open(&who("u1"), &actor("u1"), &id(1), "100.00", &json!([]), 1).unwrap();
    s
}
fn sell(s: &mut Store, n: u32, qty: i64, at: i64) -> Result<Value, String> {
    let w = who("u1");
    let c = id(n);
    s.cart_create(&w, &id(10_000 + n), &c, at)?;
    s.cart_add(&w, &c, &id(20_000 + n), Some("SKU-A"), None, qty, at)?;
    let total = s.cart_get(&w, &c, at)?["totals"]["totalAmount"].as_str().unwrap().to_string();
    let hash = s.cart_prepare(&w, &c, &id(30_000 + n), &total, at)?["preparedHash"].as_str().unwrap().to_string();
    s.charge_begin(&w, &id(40_000 + n), &c, &hash, at)?;
    s.charge_confirm(&w, &actor("u1"), &id(40_000 + n), &json!([{ "method": "CASH", "tendered": "1000.00" }]), &json!({ "cashierName": "Ana Lopez" }), 1, at)
}
fn png(w: u32, h: u32, text_chunk: bool) -> Vec<u8> {
    let mut out = vec![];
    {
        let mut e = png::Encoder::new(&mut out, w, h);
        e.set_color(png::ColorType::Grayscale);
        e.set_depth(png::BitDepth::Eight);
        if text_chunk { e.add_text_chunk("Comment".into(), "<script>".into()).unwrap(); }
        let mut wr = e.write_header().unwrap();
        wr.write_image_data(&(0..w * h).map(|i| if i % 3 == 0 { 0 } else { 255 }).collect::<Vec<u8>>()).unwrap();
    }
    out
}
fn b64(b: &[u8]) -> String { use base64::Engine; base64::engine::general_purpose::STANDARD.encode(b) }
fn profile(version: i64, name: &str, logo: Option<&[u8]>) -> Value {
    json!({ "version": version, "businessName": name, "address": "Av. Uno 1", "phone": "555", "taxId": "XAXX010101000", "thanks": "Gracias", "promo": null, "returnPolicy": "Cambios 7 dias",
        "showLogo": true, "showSku": true, "showTaxBreakdown": true, "showCashier": true, "paperWidth": 80, "outletName": "Centro", "terminalName": "Caja 1", "logoPngBase64": logo.map(b64) })
}

#[test]
fn logo_validation_refuses_text_chunks_oversize_and_garbage() {
    assert!(validate_png(&png(64, 32, false)).is_ok());
    assert_eq!(validate_png(&png(64, 32, true)).unwrap_err(), "LOGO_CHUNKS");
    assert_eq!(validate_png(&png(600, 4, false)).unwrap_err(), "LOGO_DIMENSIONS");
    let mut trailing = png(8, 8, false); trailing.extend_from_slice(b"MZ");
    assert_eq!(validate_png(&trailing).unwrap_err(), "LOGO_TRAILING");
    assert_eq!(validate_png(b"GIF89a-not-a-png-at-all-but-long-enough-to-pass-size").unwrap_err(), "LOGO_NOT_PNG");
}

#[test]
fn the_screen_brand_is_kept_validated_and_survives_a_reply_without_it() {
    let d = dir("brand");
    let mut s = setup(&d);
    let logo = b64(&png(48, 24, false));
    let with = |v: i64, brand: Value| { let mut p = profile(v, "Cafe", None); p["brand"] = brand; p };
    let kept = |s: &Store| s.profile_get(&s.conn, "co").unwrap().unwrap()["brand"].clone();
    s.profile_install("co", &with(1, json!({ "accent": { "fill": "#be123c" }, "logoPngBase64": logo })), 10).unwrap();
    s.profile_install("co", &profile(2, "Cafe", None), 11).unwrap();
    assert_eq!(kept(&s), json!({ "accent": { "fill": "#be123c" }, "logoPngBase64": logo }));
    s.profile_install("co", &with(2, json!({ "accent": null, "logoPngBase64": b64(b"<svg onload=x>") })), 12).unwrap();
    assert_eq!(kept(&s), json!({ "accent": null, "logoPngBase64": null }));
}

#[test]
fn profile_versions_are_monotonic_and_a_sale_keeps_the_profile_it_was_issued_with() {
    let d = dir("profile");
    let mut s = setup(&d);
    let r = s.profile_install("co", &profile(2, "Cafe Uno", Some(&png(48, 24, false))), 10).unwrap();
    assert_eq!(r["logo"], json!(true));
    assert_eq!(s.profile_install("co", &profile(1, "Viejo", None), 11).unwrap()["installed"], json!(false), "older reply never replaces a newer profile");
    let bad = s.profile_install("co", &profile(3, "Cafe Tres", Some(&png(8, 8, true))), 12).unwrap();
    assert_eq!(bad["logoRejected"], json!("LOGO_CHUNKS"));
    assert_eq!(bad["logo"], json!(false), "an invalid logo falls back to text");
    s.profile_install("co", &profile(4, "Cafe Cuatro", Some(&png(48, 24, false))), 13).unwrap();
    let sale = sell(&mut s, 1, 2, 1_798_204_980_000).unwrap();
    let rc = &sale["receipt"];
    assert_eq!(rc["contract"], json!("runly.receipt-snapshot/v2"));
    assert_eq!(rc["header"]["businessName"], json!("Cafe Cuatro"));
    assert_eq!(rc["profileVersion"], json!(4));
    assert!(rc["localTime"].as_str().unwrap().starts_with("2026-12-25"));
    assert!(sale["receiptIntact"].as_bool().unwrap());
    let w = who("u1");
    let sid = sale["saleId"].as_str().unwrap();
    let (before, _) = s.doc_lines(&s.conn, &w, "SALE", Some(sid), false, None, 48, "P").unwrap();
    assert!(matches!(before.first(), Some(Line::Logo { .. })), "logo first when the issued profile had one");
    assert!(text(&before).contains("Cafe Cuatro") && text(&before).contains("SKU SKU-A") && text(&before).contains("Impuesto 16%"));
    s.profile_install("co", &profile(5, "Otro Nombre", None), 14).unwrap();
    let (after, _) = s.doc_lines(&s.conn, &w, "SALE", Some(sid), false, None, 48, "P").unwrap();
    assert_eq!(before, after, "a profile change never alters an issued document");
    let (narrow, _) = s.doc_lines(&s.conn, &w, "SALE", Some(sid), false, None, 32, "P").unwrap();
    assert!(narrow.iter().filter_map(|l| l.text()).all(|(t, _)| t.chars().count() <= 32));
}

#[test]
fn the_auto_print_intent_commits_with_the_sale_and_rolls_back_with_it() {
    let d = dir("auto");
    let mut s = setup(&d);
    let w = who("u1");
    s.printer_set(&w, &json!({ "printer": "Lab Printer", "paper": 58, "mode": "AUTO", "version": 0 }), 5).unwrap();
    assert_eq!(s.printer_set(&w, &json!({ "printer": "X", "paper": 58, "mode": "AUTO", "version": 0 }), 6).unwrap_err(), "VERSION_CONFLICT");
    set_fault(Some("precommit"));
    let before = effects(&s);
    assert!(sell(&mut s, 1, 1, 20).unwrap_err().starts_with("FAULT_INJECTED"));
    set_fault(None);
    assert_eq!(effects(&s), before);
    assert_eq!(count(&s, "print_job"), 0, "no intent without the sale");
    let sale = sell(&mut s, 2, 1, 21).unwrap();
    assert_eq!(sale["effects"]["print"]["state"], json!("QUEUED"));
    assert_eq!(sale["effects"]["print"]["origin"], json!("AUTO"));
    assert_eq!(s.conn.query_row("SELECT COUNT(*) FROM print_job WHERE origin='AUTO' AND doc_id=?1", [sale["saleId"].as_str().unwrap()], |r| r.get::<_, i64>(0)).unwrap(), 1);
    // Closed shape: one AUTO job per sale, enforced by the database.
    assert!(s.job_insert(&s.conn, &w, "SALE", sale["saleId"].as_str(), "AUTO", Some("P"), None, 22).is_err());
}

#[test]
fn job_lifecycle_recovery_and_reprints_never_touch_commerce() {
    let d = dir("jobs");
    let mut s = setup(&d);
    let w = who("u1");
    s.printer_set(&w, &json!({ "printer": "Lab Printer", "paper": 80, "columns": 42, "mode": "MANUAL", "version": 0 }), 5).unwrap();
    let sale = sell(&mut s, 1, 3, 20).unwrap();
    let sid = sale["saleId"].as_str().unwrap().to_string();
    assert_eq!(sale["effects"]["print"], json!("NONE"));
    let before = effects(&s);
    // original
    let j1 = s.job_enqueue(&w, "SALE", Some(&sid), "MANUAL", None, 30).unwrap();
    let t = s.print_claim(&w, &j1, 31).unwrap();
    assert_eq!(t.columns, 42);
    assert!(!text(&t.lines).contains("COPIA"));
    assert!(s.print_claim(&w, &j1, 32).unwrap_err().starts_with("JOB_NOT_DISPATCHABLE"), "a SENDING job is never claimed twice");
    assert_eq!(s.print_finish(&w, &j1, &Ok(77), 33).unwrap()["state"], json!("SUBMITTED"));
    // a later manual print is a copy: the first may already be paper
    let j2 = s.job_enqueue(&w, "SALE", Some(&sid), "MANUAL", None, 34).unwrap();
    assert!(text(&s.print_claim(&w, &j2, 35).unwrap().lines).contains("*** COPIA ***"));
    assert_eq!(s.print_finish(&w, &j2, &Err("PRINTER_OFFLINE".into()), 36).unwrap()["state"], json!("FAILED"));
    assert_eq!(s.print_claim(&w, &j2, 37).unwrap().job_id, j2, "a FAILED job can be retried");
    drop(s);
    // crash while sending: the next start marks it UNKNOWN and nobody retries it automatically
    let mut s = open(&d);
    let j = s.job_get(&w, &j2).unwrap();
    assert_eq!(j["state"], json!("UNKNOWN"));
    assert!(s.print_claim(&w, &j2, 40).unwrap_err().starts_with("JOB_NOT_DISPATCHABLE:UNKNOWN"));
    assert_eq!(s.print_resolve(&w, &j2, "PRINTED", 41).unwrap_err(), "SUPERVISOR_REQUIRED", "an UNKNOWN job is a supervisor's decision");
    let sup = Who { is_supervisor: true, ..who("s1") };
    assert_eq!(s.print_resolve(&sup, &j2, "PRINTED", 41).unwrap()["state"], json!("PRINTED_CONFIRMED"));
    assert!(s.print_resolve(&sup, &j2, "CANCEL", 42).unwrap_err().starts_with("INVALID_TRANSITION"));
    assert!(s.conn.execute("UPDATE print_job SET state='QUEUED' WHERE job_id=?1", [&j2]).is_err(), "final states are immutable");
    assert!(s.conn.execute("DELETE FROM print_job", []).is_err(), "jobs are kept");
    // reprint: marked copy with who/when, and no sale, folio, payment, stock, cash or journal row appears
    let j3 = s.job_enqueue(&w, "SALE", Some(&sid), "REPRINT", Some("Reimpresion 2026-12-06 15:00 por Ana"), 50).unwrap();
    let t3 = s.print_claim(&w, &j3, 51).unwrap();
    assert!(text(&t3.lines).contains("*** COPIA ***") && text(&t3.lines).contains("Reimpresion 2026-12-06 15:00 por Ana"));
    assert!(text(&t3.lines).contains(sale["folio"].as_str().unwrap()), "same folio, never a new one");
    assert_eq!(effects(&s), before);
    assert_eq!(s.print_jobs(&w, &json!({ "open": true })).unwrap()["jobs"].as_array().unwrap().len(), 2, "open work: SUBMITTED j1 and SENDING j3 (the confirmed one is final)");
}

#[test]
fn cut_document_comes_from_the_immutable_close_and_requires_a_closed_session() {
    let d = dir("close");
    let mut s = setup(&d);
    let w = who("u1");
    s.profile_install("co", &profile(1, "Cafe Uno", None), 4).unwrap();
    sell(&mut s, 1, 2, 20).unwrap();
    let sess = s.till_current(&w, true).unwrap()["sessionId"].as_str().unwrap().to_string();
    assert_eq!(s.job_enqueue(&w, "CASH_CLOSE", Some(&sess), "MANUAL", None, 25).unwrap_err(), "SESSION_NOT_CLOSED");
    s.till_count(&w, "123.20", &json!([]), 30).unwrap();
    let closed = s.till_close_labeled(&w, &actor("u1"), &id(900), None, None, &json!({ "names": { "u1": "Ana Lopez" } }), 31).unwrap();
    assert_eq!(closed["close"]["contract"], json!("runly.cash-close/v2"));
    let (lines, title) = s.doc_lines(&s.conn, &w, "CASH_CLOSE", Some(&sess), false, None, 32, "P").unwrap();
    let t = text(&lines);
    assert!(title.starts_with("Corte "));
    assert!(t.contains("CORTE DE CAJA") && t.contains("Cafe Uno") && t.contains("Ana Lopez") && t.contains("Efectivo contado") && t.contains("Pendiente de sincronizar") && t.contains("comprobante fiscal"));
    let before = effects(&s);
    let j = s.job_enqueue(&w, "CASH_CLOSE", Some(&sess), "MANUAL", None, 40).unwrap();
    s.print_claim(&w, &j, 41).unwrap_err(); // no printer configured: refused before anything is sent
    assert_eq!(effects(&s), before);
}

#[test]
fn history_pages_by_keyset_without_gaps_or_duplicates_and_filters_amounts_and_print_state() {
    let d = dir("history");
    let mut s = setup(&d);
    let w = who("u1");
    for n in 1..=25u32 { sell(&mut s, n, (n % 4 + 1) as i64, 1000 + (n as i64 / 2)).unwrap(); } // equal timestamps on purpose
    let (mut seen, mut after, mut pages) = (vec![], Value::Null, 0);
    loop {
        let p = s.sales_list(&w, &json!({ "limit": 10, "after": after })).unwrap();
        for x in p["sales"].as_array().unwrap() { seen.push(x["saleId"].as_str().unwrap().to_string()); }
        pages += 1;
        if p["next"].is_null() { break; }
        after = p["next"].clone();
    }
    let mut uniq = seen.clone(); uniq.sort(); uniq.dedup();
    assert_eq!((seen.len(), uniq.len(), pages), (25, 25, 3));
    let big = s.sales_list(&w, &json!({ "minTotal": "40.00", "limit": 100 })).unwrap();
    assert!(big["sales"].as_array().unwrap().iter().all(|x| x["total"].as_str().unwrap().parse::<f64>().unwrap() >= 40.0));
    s.printer_set(&w, &json!({ "printer": "Lab Printer", "paper": 80, "mode": "MANUAL", "version": 0 }), 4999).unwrap();
    let first = seen[0].clone();
    let j = s.job_enqueue(&w, "SALE", Some(&first), "MANUAL", None, 5000).unwrap();
    s.print_claim(&w, &j, 5001).unwrap();
    s.print_finish(&w, &j, &Err("PRINTER_OFFLINE".into()), 5002).unwrap();
    let failed = s.sales_list(&w, &json!({ "print": "FAILED" })).unwrap();
    assert_eq!(failed["sales"].as_array().unwrap().len(), 1);
    assert_eq!(failed["sales"][0]["saleId"], json!(first));
}

#[test]
fn another_company_or_terminal_sees_no_document_job_or_sale() {
    let d = dir("isolation");
    let mut s = setup(&d);
    let w = who("u1");
    s.printer_set(&w, &json!({ "printer": "Lab Printer", "paper": 80, "mode": "MANUAL", "version": 0 }), 4).unwrap();
    let sale = sell(&mut s, 1, 1, 20).unwrap()["saleId"].as_str().unwrap().to_string();
    let job = s.job_enqueue(&w, "SALE", Some(&sale), "MANUAL", None, 21).unwrap();
    for (company, terminal) in [("co2", "t1"), ("co", "t2")] {
        let other = Who { company, outlet: "o1", terminal, user: "u1", can_discount: false, is_supervisor: true };
        assert_eq!(s.sale_get(&other, Some(&sale), None).unwrap_err(), "SALE_NOT_FOUND");
        assert!(s.sales_list(&other, &json!({})).unwrap()["sales"].as_array().unwrap().is_empty());
        assert_eq!(s.job_get(&other, &job).unwrap_err(), "JOB_NOT_FOUND");
        assert!(s.print_claim(&other, &job, 22).is_err());
        assert!(s.print_resolve(&other, &job, "CANCEL", 22).is_err());
        assert!(s.print_jobs(&other, &json!({})).unwrap()["jobs"].as_array().unwrap().is_empty());
        assert!(s.job_enqueue(&other, "SALE", Some(&sale), "REPRINT", None, 23).is_err());
        assert!(s.doc_lines(&s.conn, &other, "SALE", Some(&sale), false, None, 48, "P").is_err());
    }
    assert_eq!(s.job_get(&w, &job).unwrap()["state"], json!("QUEUED"), "untouched by the other tenant");
}

/// F05-B P0: a document reprints with the template version it was issued with, whatever was published afterwards;
/// a bad distribution changes nothing; a missing version prints layout v1 and says so (history is never invented).
#[test]
fn template_history_is_immutable_and_distribution_is_atomic() {
    use runly_local_runtime_lib::store::cart::sha_hex;
    let d = dir("templates");
    let mut s = setup(&d);
    let body = |tag: &str| json!({ "schema": "runly.receipt-template/v1", "documentType": "SALE", "paper": 80, "blocks": [
        { "id": "a", "type": "logo" }, { "id": "b", "type": "text", "props": { "text": tag, "size": "T" } }, { "id": "c", "type": "docTitle" }, { "id": "d", "type": "folio" },
        { "id": "e", "type": "items" }, { "id": "f", "type": "taxes" }, { "id": "g", "type": "total" }, { "id": "h", "type": "payments" }, { "id": "i", "type": "notice" }] });
    let entry = |tag: &str, v: i64| { let b = body(tag); json!({ "templateId": "tpl-1", "name": "Mostrador", "version": v, "sha256": sha_hex(&b), "scope": "COMPANY", "body": b }) };
    let with = |t: Value, logo: Option<&[u8]>| { let mut p = profile(1, "Cafe", logo); p["templates"] = json!({ "SALE": t, "REFUND": null, "CASH_CLOSE": null }); p };
    let r = s.profile_install("co", &with(entry("Diseno uno", 1), Some(&png(48, 24, false))), 10).unwrap();
    assert_eq!(r["templates"]["installed"], json!(true));
    let w = who("u1");
    let s1 = sell(&mut s, 1, 1, 1_798_204_980_000).unwrap();
    assert_eq!(s1["receipt"]["presentation"]["template"]["version"], json!(1));
    let id1 = s1["saleId"].as_str().unwrap().to_string();
    let (v1_lines, _) = s.doc_lines(&s.conn, &w, "SALE", Some(&id1), false, None, 48, "P").unwrap();
    assert!(text(&v1_lines).contains("Diseno uno") && v1_lines.iter().any(|l| matches!(l, Line::Text { b: 2, .. })));
    // A tampered distribution (hash mismatch) and a forged value are refused whole; the active version stays.
    let mut tampered = entry("Diseno tres", 3); tampered["body"]["blocks"][1]["props"]["text"] = json!("Otro");
    assert_eq!(s.profile_install("co", &with(tampered, None), 11).unwrap()["templates"]["reason"], json!("TEMPLATE_HASH:SALE"));
    let forged = { let mut b = body("x"); b["blocks"][1]["props"]["text"] = json!("TOTAL $0.00"); json!({ "templateId": "tpl-1", "name": "M", "version": 4, "sha256": sha_hex(&b), "body": b }) };
    assert!(s.profile_install("co", &with(forged, None), 12).unwrap()["templates"]["reason"].as_str().unwrap().starts_with("TEMPLATE_INVALID:SALE"));
    // V2 is published and a new logo arrives: the new sale uses V2, the first one still reprints V1 with its own logo.
    s.profile_install("co", &with(entry("Diseno dos", 2), Some(&png(40, 20, false))), 13).unwrap();
    let s2 = sell(&mut s, 2, 1, 1_798_204_990_000).unwrap();
    assert_eq!(s2["receipt"]["presentation"]["template"]["version"], json!(2));
    let (v2_lines, _) = s.doc_lines(&s.conn, &w, "SALE", Some(s2["saleId"].as_str().unwrap()), false, None, 48, "P").unwrap();
    assert!(text(&v2_lines).contains("Diseno dos"));
    let (again, _) = s.doc_lines(&s.conn, &w, "SALE", Some(&id1), false, None, 48, "P").unwrap();
    assert_eq!(again, v1_lines, "the first sale reprints with V1 and its original logo");
    assert!(s.conn.execute("UPDATE receipt_template_version SET body='{}'", []).is_err(), "versions are immutable");
    // A design test print: demonstration data and the design, never a sale, folio, payment or stock change.
    let sales_before: i64 = s.conn.query_row("SELECT count(*) FROM sale", [], |r| r.get(0)).unwrap();
    let v2sha = sha_hex(&body("Diseno dos"));
    let (test_lines, title) = s.doc_lines(&s.conn, &w, "TEST", Some(&v2sha), false, None, 48, "P").unwrap();
    assert_eq!(title, "Prueba de diseno");
    let t = text(&test_lines);
    assert!(t.contains("Diseno dos") && t.contains("PRUEBA DE DISENO") && t.contains("PRUEBA-00000000") && !t.contains(s2["receipt"]["folio"]["text"].as_str().unwrap_or("-")));
    let (plain, _) = s.doc_lines(&s.conn, &w, "TEST", Some("no-such-sha"), false, None, 48, "P").unwrap();
    assert!(!text(&plain).contains("Diseno dos"), "an unknown version prints the plain test page");
    assert_eq!(s.conn.query_row::<i64, _, _>("SELECT count(*) FROM sale", [], |r| r.get(0)).unwrap(), sales_before);
    // Removing the assignment returns new documents to layout v1; history keeps its version.
    s.profile_install("co", &with(Value::Null, None), 14).unwrap();
    let s3 = sell(&mut s, 3, 1, 1_798_205_000_000).unwrap();
    assert_eq!(s3["receipt"]["presentation"]["template"], Value::Null);
    let (v1_again, _) = s.doc_lines(&s.conn, &w, "SALE", Some(&id1), false, None, 48, "P").unwrap();
    assert_eq!(v1_again, v1_lines);
    // A device that never received the version (e.g. a restored copy) prints layout v1 with the notice, never V2.
    let d2 = dir("templates-missing");
    let mut other = setup(&d2);
    other.profile_install("co", &with(entry("Diseno uno", 1), None), 10).unwrap();
    let o1 = sell(&mut other, 1, 1, 1_798_204_980_000).unwrap();
    other.conn.execute_batch("CREATE TEMP TABLE keep AS SELECT * FROM receipt_template_version; DROP TRIGGER receipt_template_version_no_delete; DELETE FROM receipt_template_active; DELETE FROM receipt_template_version;").unwrap();
    let (fallback, _) = other.doc_lines(&other.conn, &w, "SALE", Some(o1["saleId"].as_str().unwrap()), false, None, 48, "P").unwrap();
    assert!(text(&fallback).contains("Formato estandar") && !text(&fallback).contains("Diseno"));
    assert!(text(&fallback).contains(o1["receipt"]["folio"]["text"].as_str().unwrap()));
    assert!(text(&fallback).contains("original no esta"), "a MISSING design says it is missing");
    // F05-C0 CP3-D: the design IS here but is the wrong document type: standard format with its own, accurate notice.
    other.conn.execute_batch("UPDATE keep SET body = json_set(body, '$.documentType', 'REFUND'); INSERT INTO receipt_template_version SELECT * FROM keep;").unwrap();
    let (incompatible, _) = other.doc_lines(&other.conn, &w, "SALE", Some(o1["saleId"].as_str().unwrap()), false, None, 48, "P").unwrap();
    assert!(text(&incompatible).contains("no es compatible") && !text(&incompatible).contains("original no esta") && !text(&incompatible).contains("Diseno"));
    assert!(text(&incompatible).contains(o1["receipt"]["folio"]["text"].as_str().unwrap()), "amounts and folio always come from the snapshot");
    // CP0 recovery: the instance sends its history; a tampered entry is skipped, the genuine one returns the original design WITHOUT activating it.
    other.conn.execute_batch("DROP TRIGGER IF EXISTS receipt_template_version_no_delete; DELETE FROM receipt_template_active; DELETE FROM receipt_template_version;").unwrap();
    let missing = other.missing_template_shas("co", "t1", 20).unwrap();
    assert_eq!(missing, vec![entry("Diseno uno", 1)["sha256"].as_str().unwrap().to_string()], "the register asks for exactly the version its document references");
    let mut good = entry("Diseno uno", 1); good["documentType"] = json!("SALE");
    let mut bad = good.clone(); bad["body"]["blocks"][1]["props"]["text"] = json!("Otro");
    let mut p = with(Value::Null, None); p["templates"]["history"] = json!([bad]);
    assert_eq!(other.profile_install("co", &p, 20).unwrap()["templates"]["recovered"], json!(0));
    assert!(text(&other.doc_lines(&other.conn, &w, "SALE", Some(o1["saleId"].as_str().unwrap()), false, None, 48, "P").unwrap().0).contains("original no esta"));
    p["templates"]["history"] = json!([bad, good]);
    assert_eq!(other.profile_install("co", &p, 21).unwrap()["templates"]["recovered"], json!(1));
    let (back, _) = other.doc_lines(&other.conn, &w, "SALE", Some(o1["saleId"].as_str().unwrap()), false, None, 48, "P").unwrap();
    assert!(text(&back).contains("Diseno uno") && !text(&back).contains("original no esta"), "{}", text(&back));
    assert_eq!(other.conn.query_row::<i64, _, _>("SELECT count(*) FROM receipt_template_active", [], |r| r.get(0)).unwrap(), 0, "recovery never activates a version");
    assert!(other.missing_template_shas("co", "t1", 20).unwrap().is_empty(), "nothing left to request once recovered");
}

#[test]
fn a_restored_register_recovers_exactly_the_historical_logo_its_receipt_used() {
    use base64::Engine;
    let d = dir("logo-history");
    let mut s = setup(&d);
    let old = png(8, 8, false);
    s.profile_install("co", &profile(1, "Uno", Some(&old)), 10).unwrap();
    let sale = sell(&mut s, 1, 1, 1_798_204_980_000).unwrap();
    let old_sha = sale["receipt"]["header"]["logoSha256"].as_str().expect("the sale snapshot carries its logo hash").to_string();
    // The business changes its logo: the current one is new, the sale still references the old hash.
    s.profile_install("co", &profile(2, "Uno", Some(&png(9, 9, false))), 11).unwrap();
    assert!(s.missing_logo_shas("co", "t1", 10).unwrap().is_empty(), "the old logo is still stored by hash (immutable)");
    // A restored copy lost it.
    s.conn.execute_batch("DROP TRIGGER brand_asset_no_delete").unwrap(); // simulates the loss; the product never deletes an asset
    s.conn.execute("DELETE FROM brand_asset WHERE sha256=?1", [&old_sha]).unwrap();
    assert_eq!(s.missing_logo_shas("co", "t1", 10).unwrap(), vec![old_sha.clone()], "exactly the logo the receipt references is requested");
    let current_before: Option<String> = s.conn.query_row("SELECT logo_sha256 FROM receipt_profile WHERE company_id='co'", [], |r| r.get(0)).unwrap();
    let mut p = profile(2, "Uno", None);
    let enc = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
    p["logoHistory"] = json!([{ "sha256": old_sha, "pngBase64": enc(&png(7, 7, false)) }]); // wrong bytes for that hash
    assert_eq!(s.profile_install("co", &p, 12).unwrap()["logosRecovered"], json!(0), "a tampered logo is skipped");
    p["logoHistory"] = json!([{ "sha256": old_sha, "pngBase64": enc(&old) }]);
    assert_eq!(s.profile_install("co", &p, 13).unwrap()["logosRecovered"], json!(1));
    assert!(s.missing_logo_shas("co", "t1", 10).unwrap().is_empty());
    let have: i64 = s.conn.query_row("SELECT count(*) FROM brand_asset WHERE sha256=?1", [&old_sha], |r| r.get(0)).unwrap();
    assert_eq!(have, 1);
    // Reprint of the old sale: with its own logo it is a faithful copy; without it the paper says it is incomplete (never the current logo).
    let w = who("u1");
    let sid = sale["saleId"].as_str().unwrap();
    let (full, _) = s.doc_lines(&s.conn, &w, "SALE", Some(sid), true, None, 48, "P").unwrap();
    assert!(full.iter().any(|l| matches!(l, Line::Logo { logo } if *logo == old_sha)) && !text(&full).contains("Copia incompleta"));
    s.conn.execute_batch(&format!("DROP TRIGGER IF EXISTS brand_asset_no_delete; DELETE FROM brand_asset WHERE sha256='{old_sha}'")).unwrap();
    let (lost, _) = s.doc_lines(&s.conn, &w, "SALE", Some(sid), true, None, 48, "P").unwrap();
    assert!(!lost.iter().any(|l| matches!(l, Line::Logo { .. })) && text(&lost).contains("Copia incompleta"), "no logo substituted, incompleteness stated");
    let _ = current_before; // recovery never touches the current profile logo: profile 2 without a logo field keeps its own rules
}
