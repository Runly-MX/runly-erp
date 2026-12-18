//! F02-E: commercial delivery state machine on real SQLite: claim order and attachments, acks that only count when
//! signed by the pinned trust AND bound to the op id + content hash, waiting/reconciliation polling, crash while in
//! flight, sealed reprint notes, spooler timeout -> UNKNOWN, and in-place upgrades v5 -> v7 and v6 -> v7 with data.
use ring::rand::SystemRandom;
use ring::signature::{Ed25519KeyPair, KeyPair};
use runly_local_runtime_lib::identity::{b64e, Trust, TrustKey};
use runly_local_runtime_lib::store::cart::{sha_hex, Who};
use runly_local_runtime_lib::store::commerce_sync::{verify_ack, verify_ack_historical, ack_message, ACK_VERSION, RECONCILE_POLL_MS};
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::{Store, MIGRATIONS};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f02e-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }

/// F05-C0: today's projection code writes the unit-rule columns schema v18 adds. A store written under an older schema lends them
/// for the seeding and drops them before the upgrade (the quantity columns of those fixtures are exact-scale values written by
/// today's code, so the real before/after proof is the history lab, which seeds with the previous runtime).
fn lend_exact(s: &Store) { for t in ["catalog_item", "catalog_stage_item"] { for c in ["quantity_unit", "quantity_min", "quantity_step", "image_ref"] { s.conn.execute(&format!("ALTER TABLE {t} ADD COLUMN {c} TEXT"), []).unwrap(); } } }
fn unlend_exact(s: &Store) { for t in ["catalog_item", "catalog_stage_item"] { for c in ["quantity_unit", "quantity_min", "quantity_step", "image_ref"] { s.conn.execute(&format!("ALTER TABLE {t} DROP COLUMN {c}"), []).unwrap(); } } }
fn open(d: &Path) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn id(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn who(user: &str) -> Who<'_> { Who { company: "co", outlet: "o1", terminal: "t1", user, can_discount: true, is_supervisor: false } }
fn actor(user: &str) -> Actor { Actor { user_id: user.into(), device_id: "dev".into(), instance_id: "inst".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 } }
fn hexsha(b: &[u8]) -> String { ring::digest::digest(&ring::digest::SHA256, b).as_ref().iter().map(|x| format!("{x:02x}")).collect() }
fn state(s: &Store, op: &str) -> (String, Option<String>, i64) { s.conn.query_row("SELECT state,last_error,next_attempt_at FROM outbox WHERE op_id=?1", [op], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap() }

fn catalog(s: &mut Store) {
    let row = json!({ "productId": "p-A", "rows": [{ "id": "A", "productId": "p-A", "variantId": null, "sku": "SKU-A", "barcode": "750A", "name": "Producto A", "variantLabel": null,
        "priceMinor": 100, "price": "10.00", "currency": "MXN", "tax": { "rate": "16.0000", "included": false }, "priceVersion": 1, "active": true, "trackStock": false }] });
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[row], "c", g, 2).unwrap();
    s.projection_finish("co", &json!({ "count": 1, "digest": hexsha(b"p-A"), "variantCount": 0, "variantDigest": hexsha(b"") }), f, g, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 3).unwrap();
    s.folio_install_series("co", &json!({ "seriesId": "s1", "code": "T1", "outletId": "o1", "terminalId": "t1", "generation": 1, "status": "ACTIVE" }), 5).unwrap();
    // Raw row: the stores built here at v5/v6 predate folio_lease.purpose (v11), which the current installer writes.
    s.conn.execute("INSERT INTO folio_lease(company_id,lease_id,series_id,epoch,range_from,range_to,status,installed_at) VALUES('co','l1','s1',0,1,500,'ACTIVE',5)", []).unwrap();
}
fn setup(d: &Path) -> Store { let mut s = open(d); catalog(&mut s); s.till_open(&who("u1"), &actor("u1"), &id(1), "100.00", &json!([]), 1).unwrap(); s }
fn sell(s: &mut Store, n: u32, at: i64) -> Value {
    let w = who("u1");
    let c = id(n);
    s.cart_create(&w, &id(10_000 + n), &c, at).unwrap();
    s.cart_add(&w, &c, &id(20_000 + n), Some("SKU-A"), None, 1, at).unwrap();
    let total = s.cart_get(&w, &c, at).unwrap()["totals"]["totalAmount"].as_str().unwrap().to_string();
    let hash = s.cart_prepare(&w, &c, &id(30_000 + n), &total, at).unwrap()["preparedHash"].as_str().unwrap().to_string();
    s.charge_begin(&w, &id(40_000 + n), &c, &hash, at).unwrap();
    s.charge_confirm(&w, &actor("u1"), &id(40_000 + n), &json!([{ "method": "CASH", "tendered": "100.00" }]), &json!({ "cashierName": "Ana" }), 1, at).unwrap()
}

struct Instance { key: Ed25519KeyPair, trust: Trust }
fn instance() -> Instance {
    let pkcs8 = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).unwrap();
    let key = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
    let trust = Trust { instance_id: "inst".into(), keys: vec![TrustKey { kid: "k1".into(), public_key: b64e(key.public_key().as_ref()), endorsed_by: None }], recovery_key: None, trust_version: 1, min_grant_serial: 0, retired: vec![] };
    Instance { key, trust }
}
fn ack(i: &Instance, op: &Value, state: &str, code: Option<&str>) -> Value {
    let mut a = json!({ "v": ACK_VERSION, "opId": op["opId"], "entityId": "e", "payloadHash": op["hash"], "state": state, "centralRef": format!("ref:{}", op["seq"]), "reasonCode": code, "kid": "k1" });
    a["sig"] = json!(b64e(i.key.sign(ack_message("inst", "dev", &a).as_bytes()).as_ref()));
    a
}
fn sent(batch: &[Value]) -> Vec<(String, String)> { batch.iter().map(|o| (o["opId"].as_str().unwrap().to_string(), o["hash"].as_str().unwrap().to_string())).collect() }

#[test]
fn claim_sends_in_journal_order_with_the_receipt_and_only_verified_acks_count() {
    let d = dir("acks");
    let mut s = setup(&d);
    let w = who("u1");
    let sales: Vec<Value> = (1..=4).map(|n| sell(&mut s, n, 10 + n as i64)).collect();
    s.till_movement(&w, &actor("u1"), &id(2), "IN", "20.00", &json!({ "reason": "Cambio" }), None, 30).unwrap();
    let batch = s.claim_commerce(100, 100).unwrap();
    let types: Vec<&str> = batch.iter().map(|o| o["opType"].as_str().unwrap()).collect();
    assert_eq!(types, ["commerce.session.open", "commerce.sale.commit", "commerce.sale.commit", "commerce.sale.commit", "commerce.sale.commit", "commerce.cash.movement"]);
    assert!(batch.windows(2).all(|p| p[0]["seq"].as_i64() < p[1]["seq"].as_i64()));
    let sale = &batch[1];
    let receipt = &sale["attachments"]["receipt"];
    assert_eq!(receipt["saleId"], sale["payload"]["saleId"]);
    let mut body = receipt.clone(); body.as_object_mut().unwrap().remove("integrity");
    assert_eq!(json!(sha_hex(&body)), sale["payload"]["receiptHash"], "the receipt travels exactly as it was issued");
    assert_eq!(sale["hash"], json!(sha_hex(&sale["payload"])));
    assert_eq!(state(&s, batch[0]["opId"].as_str().unwrap()).0, "IN_FLIGHT");
    assert!(s.claim_commerce(100, 100).unwrap().is_empty(), "an op in flight is never claimed twice");

    let i = instance();
    let mut forged = ack(&i, &batch[5], "APPLIED", None); forged["sig"] = json!(b64e(&[1u8; 64]));
    let mut rebound = ack(&i, &batch[4], "APPLIED", None); rebound["payloadHash"] = json!("0".repeat(64)); // valid shape, other content
    let acks = vec![ack(&i, &batch[0], "APPLIED", None), ack(&i, &batch[1], "DUPLICATE", None), ack(&i, &batch[2], "WAITING_DEPENDENCY", Some("SESSION_PENDING")),
        ack(&i, &batch[3], "RECONCILE", Some("QUOTA_EXCEEDED")), rebound, forged];
    let tally = s.apply_commerce_acks(&sent(&batch), &acks, &i.trust, "dev", 1_000).unwrap();
    assert_eq!(tally["acknowledged"], 2); assert_eq!(tally["waiting"], 1); assert_eq!(tally["reconcile"], 1); assert_eq!(tally["invalidAck"], 2);
    let st: Vec<(String, Option<String>, i64)> = batch.iter().map(|o| state(&s, o["opId"].as_str().unwrap())).collect();
    assert_eq!(st[0].0, "ACKNOWLEDGED"); assert_eq!(st[1].0, "ACKNOWLEDGED");
    assert_eq!((st[2].0.as_str(), st[2].1.as_deref(), st[2].2), ("RETRYABLE", Some("SESSION_PENDING"), 31_000));
    assert_eq!((st[3].0.as_str(), st[3].1.as_deref(), st[3].2), ("RECONCILIATION_REQUIRED", Some("QUOTA_EXCEEDED"), 1_000 + RECONCILE_POLL_MS));
    assert_eq!((st[4].0.as_str(), st[4].1.as_deref()), ("RETRYABLE", Some("ACK_INVALID")), "an ack for other content is no answer");
    assert_eq!((st[5].0.as_str(), st[5].1.as_deref()), ("RETRYABLE", Some("ACK_INVALID")), "a forged signature is no answer");
    assert_eq!(s.conn.query_row("SELECT remote_ref FROM outbox WHERE op_id=?1", [batch[0]["opId"].as_str().unwrap()], |r| r.get::<_, String>(0)).unwrap(), "ref:1");
    assert_eq!(s.conn.query_row("SELECT COUNT(*) FROM commerce_ack", [], |r| r.get::<_, i64>(0)).unwrap(), 4, "only verified acks are kept as evidence");
    let c = s.commerce_status().unwrap();
    assert_eq!((c["consolidated"].as_i64(), c["waiting"].as_i64(), c["reconcile"].as_i64(), c["pending"].as_i64()), (Some(2), Some(1), Some(1), Some(2)));
    assert_eq!(c["salesPending"], 3);
    let states = s.commerce_sale_states(&[sales[0]["saleId"].as_str().unwrap().to_string()]).unwrap();
    assert_eq!(states[sales[0]["saleId"].as_str().unwrap()]["state"], "ACKNOWLEDGED");

    // Polling: waits come back after ~30 s, reconciliation after its poll interval; acknowledged ops never.
    let later: Vec<String> = s.claim_commerce(31_000 + 4_000, 100).unwrap().iter().map(|o| o["opId"].as_str().unwrap().to_string()).collect();
    assert!(later.contains(&batch[2]["opId"].as_str().unwrap().to_string()) && !later.contains(&batch[3]["opId"].as_str().unwrap().to_string()));
    s.commerce_failed(&later.iter().map(|x| (x.clone(), String::new())).collect::<Vec<_>>(), "UNREACHABLE", Some(0), 40_000).unwrap();
    let poll: Vec<Value> = s.claim_commerce(1_000 + RECONCILE_POLL_MS, 100).unwrap();
    assert!(poll.iter().any(|o| o["opId"] == batch[3]["opId"]), "a person may have resolved it: ask again");
    assert!(!poll.iter().any(|o| o["opId"] == batch[0]["opId"]));
    // A refusal is final (CONFLICT) and recorded.
    let refused: Vec<Value> = poll.iter().filter(|o| o["opId"] == batch[3]["opId"]).cloned().collect();
    s.apply_commerce_acks(&sent(&refused), &[ack(&i, &refused[0], "RESOLVED", Some("REJECTED_BY_REVIEW"))], &i.trust, "dev", 2_000_000).unwrap();
    assert_eq!(state(&s, batch[3]["opId"].as_str().unwrap()).0, "CONFLICT");
    assert_eq!(s.conn.query_row("SELECT code FROM conflict WHERE op_id=?1", [batch[3]["opId"].as_str().unwrap()], |r| r.get::<_, String>(0)).unwrap(), "REJECTED_BY_REVIEW");
}

#[test]
fn a_crash_in_flight_resends_the_same_ops_with_the_same_content() {
    let d = dir("crash");
    let mut s = setup(&d);
    sell(&mut s, 1, 10);
    let first = s.claim_commerce(100, 100).unwrap();
    drop(s); // killed while the request was on the wire
    let mut s = open(&d);
    assert_eq!(s.recover_in_flight(200).unwrap(), 2);
    let again = s.claim_commerce(200, 100).unwrap();
    assert_eq!(sent(&first), sent(&again), "same op ids, same hashes: the instance answers DUPLICATE, never a second sale");
}

#[test]
fn reprint_notes_are_sealed_and_a_hung_spooler_leaves_the_job_unknown() {
    let d = dir("print");
    let mut s = setup(&d);
    let w = who("u1");
    s.printer_set(&w, &json!({ "printer": "Lab Printer", "paper": 80, "columns": 42, "mode": "MANUAL", "version": 0 }), 5).unwrap();
    let sid = sell(&mut s, 1, 20)["saleId"].as_str().unwrap().to_string();
    let j = s.job_enqueue(&w, "SALE", Some(&sid), "REPRINT", Some("Ana Lopez: cliente pidió copia"), 30).unwrap();
    let (plain, sealed): (Option<String>, Option<Vec<u8>>) = s.conn.query_row("SELECT note, note_sealed FROM print_job WHERE job_id=?1", [&j], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert!(plain.is_none() && sealed.is_some(), "the note is not stored in clear");
    assert!(!String::from_utf8_lossy(&sealed.unwrap()).contains("Ana Lopez"));
    assert_eq!(s.job_get(&w, &j).unwrap()["note"], "Ana Lopez: cliente pidió copia");
    s.print_claim(&w, &j, 31).unwrap();
    let r = s.print_finish(&w, &j, &Err("SPOOLER_TIMEOUT".into()), 90).unwrap();
    assert_eq!((r["state"].as_str(), r["error"].as_str()), (Some("UNKNOWN"), Some("SPOOLER_TIMEOUT")), "never FAILED: it may still print, so it is not resent");
    assert!(s.print_claim(&w, &j, 91).is_err(), "UNKNOWN is only resolved by a person");
}

#[test]
fn v5_and_v6_stores_with_data_upgrade_to_v7_and_their_operations_are_deliverable() {
    // v5 (F02-C): an open till with a movement written by that schema.
    let d = dir("v5");
    {
        let mut s = Store::open_with(&d.join("store.db"), &MASTER, &MIGRATIONS[..5]).unwrap();
        lend_exact(&s);
        catalog(&mut s);
        s.till_open(&who("u1"), &actor("u1"), &id(1), "100.00", &json!([]), 1).unwrap();
        s.till_movement(&who("u1"), &actor("u1"), &id(2), "IN", "5.00", &json!({ "reason": "Cambio" }), None, 2).unwrap();
        unlend_exact(&s);
        assert_eq!(s.schema_version().unwrap(), 5);
    }
    let mut s = open(&d);
    assert_eq!(s.schema_version().unwrap(), MIGRATIONS.last().unwrap().version);
    assert!(d.join("store.pre-v5").exists(), "pre-upgrade snapshot kept");
    assert_eq!(s.till_current(&who("u1"), true).unwrap()["summary"]["expected"], "105.00");
    sell(&mut s, 1, 10);
    let ops = s.claim_commerce(100, 100).unwrap();
    assert_eq!(ops.len(), 3, "the v5 session + movement and the new sale are all deliverable");
    assert!(s.verify_integrity().unwrap()["ok"].as_bool().unwrap());
    // v6 (F02-D): sales and a print job with a plain note survive; the old note stays readable.
    let d = dir("v6");
    {
        let mut s = Store::open_with(&d.join("store.db"), &MASTER, &MIGRATIONS[..6]).unwrap();
        lend_exact(&s);
        catalog(&mut s);
        s.till_open(&who("u1"), &actor("u1"), &id(1), "100.00", &json!([]), 1).unwrap();
        // The committed sale's result reads v8 tables; a v6 schema only needs the row itself.
        // Today's folio_take filters by purpose (v11): lend the column for the sale, then drop it so the store stays v6.
        s.conn.execute("ALTER TABLE folio_lease ADD COLUMN purpose TEXT NOT NULL DEFAULT 'NORMAL'", []).unwrap();
        // Same for the v13 printer columns the sale's print-intent lookup reads (F04-A).
        for c in ["adapter TEXT NOT NULL DEFAULT 'WINDOWS_GDI'", "profile TEXT NOT NULL DEFAULT 'generic-80'", "alias TEXT"] { s.conn.execute(&format!("ALTER TABLE printer_config ADD COLUMN {c}"), []).unwrap(); }
        // And the v17 template tables the sale reads its template reference from (F05-B).
        s.conn.execute_batch(include_str!("../src/store/sql/017_receipt_templates.sql")).unwrap();
        // And the v21 card tenders the charge reads (AirFlow D2).
        s.conn.execute_batch(include_str!("../src/store/sql/021_charge_tender.sql")).unwrap();
        s.conn.execute_batch("CREATE TABLE print_policy_local(company_id TEXT, terminal_id TEXT, version INTEGER, mandatory_sale INTEGER, mandatory_cancellation INTEGER, mandatory_refund INTEGER, copies INTEGER, primary_printer TEXT, fallback_printer TEXT, source TEXT, updated_at INTEGER, updated_by TEXT)").unwrap(); // R08 table the sale reads, lent like the others
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| sell(&mut s, 1, 10)));
        s.conn.execute_batch("DROP TABLE receipt_template_active; DROP TABLE receipt_template_version; DROP TABLE print_policy_local; DROP TABLE charge_tender;").unwrap();
        for c in ["adapter", "profile", "alias"] { s.conn.execute(&format!("ALTER TABLE printer_config DROP COLUMN {c}"), []).unwrap(); }
        s.conn.execute("ALTER TABLE folio_lease DROP COLUMN purpose", []).unwrap();
        unlend_exact(&s);
        let sid: String = s.conn.query_row("SELECT sale_id FROM sale", [], |r| r.get(0)).unwrap();
        s.conn.execute("INSERT INTO print_job(job_id,company_id,terminal_id,doc_kind,doc_id,origin,copy,state,note,created_by,created_at,updated_at) VALUES('j-old','co','t1','SALE',?1,'REPRINT',1,'QUEUED','nota antigua','u1',11,11)", [sid]).unwrap();
    }
    let s = open(&d);
    assert_eq!(s.schema_version().unwrap(), MIGRATIONS.last().unwrap().version);
    assert_eq!(s.job_get(&who("u1"), "j-old").unwrap()["note"], "nota antigua");
    assert_eq!(s.conn.query_row("SELECT COUNT(*) FROM sale", [], |r| r.get::<_, i64>(0)).unwrap(), 1);
    assert_eq!(s.conn.query_row("SELECT COUNT(*) FROM pragma_foreign_key_check", [], |r| r.get::<_, i64>(0)).unwrap(), 0);
}

// F03-A: once a key is retired, an ack it signs no longer counts (it could drop pending work), but the acks recorded
// while it was trusted still verify for audit and history.
#[test]
fn a_retired_key_cannot_acknowledge_new_work_but_history_still_verifies() {
    let d = dir("acks-retired");
    let mut s = setup(&d);
    let i = instance();
    let sale = sell(&mut s, 1, 10);
    let batch = s.claim_commerce(100, 100).unwrap();
    let op = batch.iter().find(|o| o["opType"] == "commerce.sale.commit").unwrap();
    let a = ack(&i, op, "ACCEPTED", None);
    let (opid, hash) = (op["opId"].as_str().unwrap(), op["hash"].as_str().unwrap());
    assert!(verify_ack(&i.trust, "dev", opid, hash, &a));
    let mut retired = i.trust.clone();
    retired.retired = std::mem::take(&mut retired.keys);
    retired.keys = vec![TrustKey { kid: "k2".into(), public_key: b64e(&[0u8; 32]), endorsed_by: None }];
    assert!(!verify_ack(&retired, "dev", opid, hash, &a), "a retired key cannot acknowledge new work");
    assert!(verify_ack_historical(&retired, "dev", opid, hash, &a), "the recorded ack still verifies for history");
    let _ = sale;
    let _ = std::fs::remove_dir_all(d);
}

#[test]
fn f03e_restore_walk_uses_sequences_not_clocks() {
    // Acks recorded with wildly wrong clocks (year 1970 and far future): the walk never looks at them.
    let d = dir("restore-walk");
    let mut s = setup(&d);
    let i = instance();
    for n in 1..=3 { sell(&mut s, n, 10); }
    let batch = s.claim_commerce(100, 100).unwrap();
    let acks: Vec<Value> = batch.iter().map(|o| ack(&i, o, "APPLIED", None)).collect();
    s.apply_commerce_acks(&sent(&batch), &acks, &i.trust, "dev", 1).unwrap();
    let all: Vec<(String, i64)> = batch.iter().map(|o| (o["opId"].as_str().unwrap().to_string(), o["seq"].as_i64().unwrap())).collect();
    let (boundary, cursor, done) = s.restore_begin("r1", i64::MAX / 2).unwrap();
    assert!(boundary >= all.last().unwrap().1 && cursor == 0 && !done);
    sell(&mut s, 4, 20); // made after the register learned of the restore: above the boundary
    assert_eq!(s.restore_begin("r1", 0).unwrap().0, boundary, "the boundary is fixed at first sight");
    let page = s.restore_page("r1", 500).unwrap();
    assert_eq!(page.len(), all.len(), "every acknowledged commercial op is offered, whatever its ack time");
    assert!(page.iter().zip(&all).all(|(p, (id, seq))| p["opId"] == *id && p["seq"] == *seq && p["hash"].as_str().unwrap().len() == 64));
    // The Edge lacks the last op and holds the second with other content (divergent): both are delivered again.
    let last = all.last().unwrap().clone();
    let requeue = vec![last.0.clone(), all[1].0.clone()];
    assert_eq!(s.restore_apply("r1", &requeue, 1, last.1, true, 5).unwrap(), 2);
    assert_eq!(state(&s, &all[0].0).0, "ACKNOWLEDGED");
    assert_eq!(state(&s, &last.0), ("PENDING".into(), Some("EDGE_RESTORED".into()), 0));
    assert_eq!(s.meta("edge_restore_seen").unwrap().as_deref(), Some("r1"));
    assert!(s.restore_page("r1", 500).unwrap().is_empty(), "the cursor moved past the walked ops");
    assert_eq!(s.restore_begin("r1", 0).unwrap().2, true);
}
