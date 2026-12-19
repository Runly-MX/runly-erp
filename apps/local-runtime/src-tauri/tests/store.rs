// F01-D store tests: migrations, atomic engine, journal/outbox, encryption at rest, backups, fault injection.
mod common;
use runly_local_runtime_lib::store::journal::{Actor, Op};
use runly_local_runtime_lib::store::{Migration, Store, MIGRATIONS};
use serde_json::{json, Value};
use std::path::PathBuf;

const MASTER: [u8; 32] = [7; 32];
fn dir(name: &str) -> common::TempDir { common::TempDir::new(std::env::temp_dir().join(format!("runly-store-{name}-{}", std::process::id())), true) }
fn actor(company: &str) -> Actor {
    Actor { user_id: "u1".into(), device_id: "dev1".into(), instance_id: "inst".into(), company_id: company.into(), app_id: "runly.prototype".into(), grant_serial: 1, clock_high_water: 1 }
}
fn open(d: &PathBuf) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn items(n: usize, rev: i64) -> Vec<Value> {
    (0..n).map(|i| json!({ "id": format!("it-{i}"), "sku": format!("SKU-{i:06}"), "barcode": format!("750{i:010}"), "name": format!("Producto {i} Ñandú"), "priceMinor": 1000 + i as i64, "active": true, "rev": rev })).collect()
}
fn uuid(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn seeded(d: &PathBuf, n: usize) -> Store { let mut s = open(d); s.apply_catalog_page("co", &items(n, 1), &[], "c1", 1).unwrap(); s }
fn row_count(s: &Store, t: &str) -> i64 { s.conn.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get(0)).unwrap() }

#[test]
fn migration_checksums_accept_lf_crlf_and_legacy_records_without_rewriting_them() {
    let d=dir("line-endings");let s=open(&d);
    let legacy = |sql: &str| runly_local_runtime_lib::identity::b64e(ring::digest::digest(&ring::digest::SHA256,sql.replace("\r\n","\n").replace("\n","\r\n").as_bytes()).as_ref());
    for m in MIGRATIONS {s.conn.execute("UPDATE schema_migrations SET checksum=?2 WHERE version=?1",rusqlite::params![m.version,legacy(m.sql)]).unwrap();}
    drop(s);let s=open(&d);
    for m in MIGRATIONS {
        let sum:String=s.conn.query_row("SELECT checksum FROM schema_migrations WHERE version=?1",[m.version],|r|r.get(0)).unwrap();
        assert_eq!(sum,legacy(m.sql),"historical migration evidence is never rewritten");
    }
    drop(s);std::fs::remove_dir_all(d).unwrap();
}

#[test]
fn migrations_are_versioned_immutable_and_never_rebuild() {
    let d = dir("mig");
    // A database created by the F01-D binary (schema v1) with a committed local operation.
    let v1 = || Store::open_with(&d.join("store.db"), &MASTER, &MIGRATIONS[..1]);
    let mut s = v1().unwrap();
    for i in 0..3 { s.conn.execute("INSERT INTO catalog_item(company_id,id,sku,name,name_norm,price_minor,active,rev) VALUES('co',?1,?2,'N','n',100,1,1)", [format!("it-{i}"), format!("SKU-{i:06}")]).unwrap(); }
    let op = Op { op_id: &uuid(1), op_type: "sim.receipt.create", contract_version: 1, payload: json!({}) };
    s.commit(&actor("co"), &op, 10, |_| Ok(json!({}))).unwrap();
    assert_eq!(s.schema_version().unwrap(), 1);
    drop(s);
    // Upgrading keeps the data, adds the projection columns and leaves a pre-upgrade snapshot.
    let mut s = open(&d);
    assert_eq!(s.schema_version().unwrap(), MIGRATIONS.last().unwrap().version);
    assert_eq!(row_count(&s, "journal"), 1);
    assert_eq!(row_count(&s, "catalog_item"), 3);
    assert!(d.join("store.pre-v1").exists());
    assert!(s.catalog_by_code("co", "SKU-000001").unwrap().is_some(), "legacy rows stay readable (no projection state)");
    drop(s);
    let current=MIGRATIONS.last().unwrap().version;
    assert_eq!(open(&d).schema_version().unwrap(), current, "reopen is a no-op");
    // A failing next migration rolls back as a unit, preserving data and the pre-upgrade snapshot.
    let mut bad=MIGRATIONS.to_vec();bad.push(Migration{version:current+1,name:"bad",sql:"ALTER TABLE catalog_item ADD COLUMN x TEXT; THIS IS NOT SQL;"});
    let err = Store::open_with(&d.join("store.db"), &MASTER, &bad).err().unwrap();
    assert!(err.starts_with(&format!("MIGRATION_FAILED:{}",current+1)), "{err}");
    let s = open(&d);
    assert_eq!(s.schema_version().unwrap(), current);
    assert_eq!(row_count(&s, "journal"), 1);
    assert!(s.conn.prepare("SELECT x FROM catalog_item").is_err(), "partial DDL was rolled back");
    assert!(d.join(format!("store.pre-v{current}")).exists());
    drop(s);
    // A good next migration applies, and editing that applied migration is refused.
    let mut good=MIGRATIONS.to_vec();good.push(Migration{version:current+1,name:"good",sql:"CREATE TABLE extra(a INTEGER);"});
    let s = Store::open_with(&d.join("store.db"), &MASTER, &good).unwrap();
    assert_eq!(s.schema_version().unwrap(), current+1);
    drop(s);
    let mut edited=MIGRATIONS.to_vec();edited.push(Migration{version:current+1,name:"good",sql:"CREATE TABLE extra(a INTEGER, b INTEGER);"});
    assert_eq!(Store::open_with(&d.join("store.db"), &MASTER, &edited).err().unwrap(), "MIGRATION_TAMPERED");
    // A database newer than this binary is refused, not rebuilt.
    assert_eq!(Store::open(&d.join("store.db"), &MASTER).err().unwrap(), "SCHEMA_TOO_NEW");
}

fn rows_for(pid: &str, n: usize, price: i64) -> Value {
    json!({ "productId": pid, "ver": "v", "rows": (0..n).map(|i| json!({ "id": format!("{pid}-{i}"), "productId": pid, "variantId": if n > 1 { json!(format!("v{i}")) } else { Value::Null }, "sku": format!("{pid}-S{i}"), "barcode": format!("{pid}-B{i}"),
        "name": format!("Prod {pid}"), "variantLabel": if n > 1 { json!(format!("T{i}")) } else { Value::Null }, "priceMinor": price, "price": "10.0000", "currency": "MXN", "tax": { "rate": "0.1600", "included": true }, "priceVersion": 3, "active": true })).collect::<Vec<_>>() })
}
fn manifest(ids: &[&str]) -> Value {
    let mut v: Vec<&str> = ids.to_vec();
    v.sort();
    let d = ring::digest::digest(&ring::digest::SHA256, v.join(",").as_bytes());
    json!({ "count": v.len(), "digest": d.as_ref().iter().map(|b| format!("{b:02x}")).collect::<String>() })
}

#[test]
fn projection_is_unusable_until_the_manifest_matches_and_hard_deletes_are_dropped() {
    let d = dir("proj");
    let mut s = open(&d);
    let (gen, full) = s.projection_begin("co", 1).unwrap();
    assert!(full);
    s.apply_projection_page("co", &[rows_for("p1", 1, 1000), rows_for("p2", 3, 2000)], "c1", gen, 2).unwrap();
    assert_eq!(s.catalog_by_code("co", "p1-S0").unwrap_err(), "PROJECTION_INCOMPLETE", "a partial download is not usable");
    assert_eq!(s.catalog_search("co", "prod", 10, None).unwrap_err(), "PROJECTION_INCOMPLETE");
    // A manifest that does not match (server lists a product we never received) keeps it blocked and restarts.
    let v = s.projection_finish("co", &manifest(&["p1", "p2", "p3"]), full, gen, &json!({}), 3).unwrap();
    assert_eq!(v["state"], "INCOMPLETE");
    assert_eq!(s.cursor("co", "catalog").unwrap(), None);
    // The restarted pass receives everything and verifies.
    let (gen, full) = s.projection_begin("co", 4).unwrap();
    assert!(full && gen == 2);
    s.apply_projection_page("co", &[rows_for("p1", 1, 1000), rows_for("p2", 3, 2000), rows_for("p3", 1, 300)], "c2", gen, 5).unwrap();
    let v = s.projection_finish("co", &manifest(&["p1", "p2", "p3"]), full, gen, &json!({ "projectionVersion": 1, "outletId": "o1", "currency": "MXN" }), 6).unwrap();
    assert_eq!(v["state"], "COMPLETE");
    assert_eq!(s.projection_status("co").unwrap()["manifestDigest"], manifest(&["p1", "p2", "p3"])["digest"], "the reference a future sale cites");
    let hit = s.catalog_by_code("co", "p2-S1").unwrap().unwrap();
    assert_eq!((hit["variantLabel"].as_str(), hit["taxRate"].as_str(), hit["price"].as_str(), hit["priceVersion"].as_i64()), (Some("T1"), Some("0.1600"), Some("10.0000"), Some(3)));
    // Incremental: a price change and a variant removed from p2 replace that product's rows together.
    let (gen, full) = s.projection_begin("co", 7).unwrap();
    assert!(!full);
    s.apply_projection_page("co", &[rows_for("p2", 2, 2500)], "c3", gen, 8).unwrap();
    assert!(s.catalog_by_code("co", "p2-S2").unwrap().is_some(), "an update in progress does not change what the till sells");
    assert_eq!(s.projection_finish("co", &manifest(&["p1", "p2", "p3"]), full, gen, &json!({}), 9).unwrap()["activated"], true);
    assert!(s.catalog_by_code("co", "p2-S2").unwrap().is_none(), "removed variant is gone once activated");
    assert_eq!(s.catalog_by_code("co", "p2-S1").unwrap().unwrap()["priceMinor"], 2500);
    // The server hard-deleted p3: no cursor shows it, the manifest does. The update is rejected as a whole, the
    // previous COMPLETE version keeps serving, and the next run stages a full pass that drops p3 on activation.
    let (gen, full) = s.projection_begin("co", 10).unwrap();
    let v = s.projection_finish("co", &manifest(&["p1", "p2"]), full, gen, &json!({}), 11).unwrap();
    assert_eq!((v["activated"].clone(), v["rejected"].clone()), (json!(false), json!("MANIFEST_MISMATCH")));
    assert!(s.catalog_by_code("co", "p1-S0").unwrap().is_some());
    let (gen, full) = s.projection_begin("co", 12).unwrap();
    assert!(s.projection_cursor("co").unwrap().is_none(), "a forced full pass restarts from the beginning");
    s.apply_projection_page("co", &[rows_for("p1", 1, 1000), rows_for("p2", 2, 2500)], "c4", gen, 13).unwrap();
    assert!(s.catalog_by_code("co", "p3-S0").unwrap().is_some(), "still the previous version until activation");
    let v = s.projection_finish("co", &manifest(&["p1", "p2"]), full, gen, &json!({}), 14).unwrap();
    assert_eq!((v["state"].clone(), v["mode"].clone()), (json!("COMPLETE"), json!("FULL")));
    assert!(s.catalog_by_code("co", "p3-S0").unwrap().is_none(), "the deleted product no longer sells");
    // A cut pass resumes as a full pass (it must still drop what the server no longer lists).
    drop(s);
    let mut s = open(&d);
    assert_eq!(s.projection_status("co").unwrap()["state"], "COMPLETE");
}

#[test]
fn engine_is_atomic_and_idempotent() {
    let d = dir("engine");
    let mut s = seeded(&d, 5);
    let a = actor("co");
    // Domain failure: nothing is written anywhere.
    assert_eq!(s.sim_receipt_create(&a, &uuid(1), "NOPE", 1, 5).unwrap_err(), "ITEM_NOT_FOUND");
    assert_eq!(s.sim_receipt_create(&a, &uuid(1), "SKU-000001", 0, 5).unwrap_err(), "INVALID_QTY");
    // A failure inside the transaction after the domain row was written rolls the domain row back too.
    let op = Op { op_id: &uuid(2), op_type: "sim.receipt.create", contract_version: 1, payload: json!({}) };
    let err = s.commit(&a, &op, 5, |tx| { tx.execute("INSERT INTO sim_receipt VALUES(?1,'co','i','s',1,1,'u',1)", [uuid(2)]).unwrap(); Err("BOOM".into()) }).unwrap_err();
    assert_eq!(err, "BOOM");
    assert_eq!((row_count(&s, "journal"), row_count(&s, "outbox"), row_count(&s, "sim_receipt")), (0, 0, 0));
    // Success writes all three; a retry with the same id and content applies nothing new.
    let ok = s.sim_receipt_create(&a, &uuid(3), "SKU-000002", 3, 6).unwrap();
    assert_eq!(ok["replayed"], false);
    assert_eq!(ok["result"]["totalMinor"], 3 * 1002);
    let again = s.sim_receipt_create(&a, &uuid(3), "SKU-000002", 3, 7).unwrap();
    assert_eq!((again["replayed"].as_bool(), row_count(&s, "journal"), row_count(&s, "sim_receipt")), (Some(true), 1, 1));
    // Same id with different content is refused.
    assert_eq!(s.sim_receipt_create(&a, &uuid(3), "SKU-000002", 4, 8).unwrap_err(), "OP_ID_REUSED");
    // Company isolation: another company cannot see or sell this company's items.
    assert_eq!(s.sim_receipt_create(&actor("other"), &uuid(4), "SKU-000002", 1, 9).unwrap_err(), "ITEM_NOT_FOUND");
    assert!(s.verify_integrity().unwrap()["ok"].as_bool().unwrap());
    // The journal is append-only at the SQL level.
    assert!(s.conn.execute("DELETE FROM journal", []).is_err());
    assert!(s.conn.execute("UPDATE journal SET actor_id='x'", []).is_err());
}

#[test]
fn payloads_are_sealed_and_tampering_is_detected() {
    let d = dir("seal");
    let mut s = seeded(&d, 2);
    let marker = "MARCADOR-SECRETO-ZZ";
    let op = Op { op_id: &uuid(1), op_type: "sim.receipt.create", contract_version: 1, payload: json!({ "customer": marker }) };
    s.commit(&actor("co"), &op, 1, |_| Ok(json!({}))).unwrap();
    // Everything reaches the WAL and the file before we look at the bytes.
    let wal = std::fs::read(d.join("store.db-wal")).unwrap_or_default();
    let main = std::fs::read(d.join("store.db")).unwrap();
    let contains = |h: &[u8], n: &str| h.windows(n.len()).any(|w| w == n.as_bytes());
    assert!(!contains(&main, marker) && !contains(&wal, marker), "payload must not appear in the db or the WAL");
    // Honest limit: catalog columns are searchable, so they are NOT encrypted.
    assert!(contains(&main, "Producto 1") || contains(&wal, "Producto 1"));
    // Wrong master key: the sealed payload does not open.
    let other = Store::open(&d.join("store.db"), &[9; 32]);
    drop(s);
    let bad = other.unwrap().verify_integrity().unwrap();
    assert_eq!(bad["ok"], false);
    // Row moved to another op id (ciphertext bound to its row) or edited with the trigger removed: chain breaks.
    let s = open(&d);
    s.conn.execute_batch("DROP TRIGGER journal_no_update; UPDATE journal SET actor_id='mallory';").unwrap();
    assert_eq!(s.verify_integrity().unwrap()["chainIntact"], false);
}

#[test]
fn disk_full_and_lock_are_clean_errors() {
    let d = dir("full");
    let mut s = seeded(&d, 20);
    s.sim_receipt_create(&actor("co"), &uuid(1), "SKU-000001", 1, 1).unwrap();
    let pages: i64 = s.conn.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap();
    s.limit_pages(pages).unwrap();
    let mut failed = None;
    for i in 0..400 {
        if let Err(e) = s.sim_receipt_create(&actor("co"), &uuid(100 + i), "SKU-000002", 1, 2) { failed = Some(e); break; }
    }
    assert_eq!(failed.as_deref(), Some("STORAGE_FULL"));
    s.limit_pages(1_000_000).unwrap();
    let report = s.verify_integrity().unwrap();
    assert!(report["ok"].as_bool().unwrap(), "{report}");
    s.lock_exclusive().unwrap();
    assert!(Store::open(&d.join("store.db"), &MASTER).is_err(), "second process is kept out");
}

#[test]
fn outbox_state_machine_survives_lost_replies_and_crashes() {
    let d = dir("outbox");
    let mut s = seeded(&d, 5);
    let a = actor("co");
    for i in 0..3 { s.sim_receipt_create(&a, &uuid(i + 1), "SKU-000001", 1, 10).unwrap(); }
    let batch = s.claim_batch(100, 10).unwrap();
    assert_eq!(batch.len(), 3);
    assert_eq!(batch[0]["opId"], uuid(1));
    assert!(s.claim_batch(100, 10).unwrap().is_empty(), "in flight ops are not claimed twice");
    // Unknown outcome (process killed while IN_FLIGHT): back to RETRYABLE with the SAME op ids.
    drop(s);
    let mut s = open(&d);
    assert_eq!(s.recover_in_flight(200).unwrap(), 3);
    let again = s.claim_batch(200, 10).unwrap();
    assert_eq!(again.iter().map(|o| o["opId"].clone()).collect::<Vec<_>>(), batch.iter().map(|o| o["opId"].clone()).collect::<Vec<_>>());
    let ids: Vec<String> = again.iter().map(|o| o["opId"].as_str().unwrap().to_string()).collect();
    // The server already had op 1 (reply was lost earlier): DUPLICATE counts as delivered. Op 2 conflicts, op 3 got no answer.
    let reply = json!({ "results": [{ "opId": ids[0], "status": "DUPLICATE", "remoteRef": "R1" }, { "opId": ids[1], "status": "CONFLICT", "code": "PRICE_CHANGED", "detail": "x" }], "maxSeq": 3 });
    let r = s.apply_push_reply(&ids, &reply, 3, 300).unwrap();
    assert_eq!((r["acked"].as_i64(), r["conflicts"].as_i64(), r["retry"].as_i64()), (Some(1), Some(1), Some(1)));
    let states: Vec<(String, String)> = s.conn.prepare("SELECT o.op_id,o.state FROM outbox o JOIN journal j USING(op_id) ORDER BY j.seq").unwrap().query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap().map(|r| r.unwrap()).collect();
    assert_eq!(states.iter().map(|x| x.1.as_str()).collect::<Vec<_>>(), ["ACKNOWLEDGED", "CONFLICT", "RETRYABLE"]);
    assert_eq!(row_count(&s, "conflict"), 1);
    // Backoff: not due immediately, due later; the conflicted op is never resent automatically.
    assert!(s.claim_batch(300, 10).unwrap().is_empty());
    assert_eq!(s.claim_batch(300 + 400_000, 10).unwrap().len(), 1);
    // Transport failure keeps it resendable and records why.
    s.push_failed(&[ids[2].clone()], "UNREACHABLE", 500).unwrap();
    let (st, err): (String, String) = s.conn.query_row("SELECT state,last_error FROM outbox WHERE op_id=?1", [&ids[2]], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!((st.as_str(), err.as_str()), ("RETRYABLE", "UNREACHABLE"));
    // A server that has seen more of this device than the local journal: rollback flagged.
    let r = s.apply_push_reply(&[], &json!({ "results": [], "maxSeq": 99 }), 3, 600).unwrap();
    assert_eq!(r["reconcile"], true);
    assert_eq!(s.meta("reconcile").unwrap().as_deref(), Some("RESTORE_BEHIND_REMOTE"));
}

#[test]
fn catalog_sync_is_incremental_atomic_and_searchable() {
    let d = dir("catalog");
    let mut s = open(&d);
    s.apply_catalog_page("co", &items(1000, 1), &[], "cur-1", 1).unwrap();
    assert_eq!((s.catalog_count("co").unwrap(), s.cursor("co", "catalog").unwrap().as_deref()), (1000, Some("cur-1")));
    // Incremental page: a newer revision wins, an older one is ignored, a tombstone removes.
    let newer = json!({ "id": "it-5", "sku": "SKU-000005", "name": "Renombrado", "priceMinor": 1, "active": true, "rev": 2 });
    let older = json!({ "id": "it-6", "sku": "SKU-000006", "name": "Viejo", "priceMinor": 1, "active": true, "rev": 0 });
    s.apply_catalog_page("co", &[newer, older], &["it-7".into()], "cur-2", 2).unwrap();
    assert_eq!(s.catalog_by_code("co", "SKU-000005").unwrap().unwrap()["name"], "Renombrado");
    assert_eq!(s.catalog_by_code("co", "SKU-000006").unwrap().unwrap()["name"], "Producto 6 Ñandú");
    assert!(s.catalog_by_code("co", "SKU-000007").unwrap().is_none());
    // A bad item aborts the page and the cursor stays where it was.
    let err = s.apply_catalog_page("co", &[json!({ "id": "bad" })], &[], "cur-3", 3).unwrap_err();
    assert_eq!(err, "BAD_ITEM");
    assert_eq!(s.cursor("co", "catalog").unwrap().as_deref(), Some("cur-2"));
    // Exact barcode, accent-insensitive prefix, substring, SKU prefix, paging.
    assert_eq!(s.catalog_by_code("co", "7500000000042").unwrap().unwrap()["sku"], "SKU-000042");
    assert_eq!(s.catalog_search("co", "producto 42", 5, None).unwrap()["items"][0]["sku"], "SKU-000042");
    assert!(s.catalog_search("co", "NANDU", 5, None).unwrap()["items"].as_array().unwrap().len() == 5);
    assert_eq!(s.catalog_search("co", "sku-00099", 50, None).unwrap()["items"].as_array().unwrap().len(), 10);
    let p1 = s.catalog_search("co", "", 100, None).unwrap();
    let p2 = s.catalog_search("co", "", 100, p1["next"].as_str()).unwrap();
    assert_ne!(p1["items"][99]["id"], p2["items"][0]["id"]);
    assert_eq!(s.catalog_search("other", "producto", 5, None).unwrap()["items"].as_array().unwrap().len(), 0);
}

#[test]
fn backup_restore_keeps_identity_out_and_marks_the_rollback() {
    let d = dir("backup");
    let mut s = seeded(&d, 3);
    let a = actor("co");
    s.sim_receipt_create(&a, &uuid(1), "SKU-000001", 1, 10).unwrap();
    let manifest = s.backup_create(&d.join("backups"), "dev1", "co", 1000).unwrap();
    assert_eq!(manifest["journalMaxSeq"], 1);
    s.sim_receipt_create(&a, &uuid(2), "SKU-000001", 1, 11).unwrap();
    drop(s);
    let file = d.join("backups").join("runly-backup-1000.db");
    // Wrong device, corrupted file and wrong keys are all refused before anything is replaced.
    assert_eq!(open(&d).backup_restore(&file, "dev2", &MASTER, 2000).err().unwrap(), "BACKUP_OTHER_DEVICE");
    assert_eq!(open(&d).backup_restore(&file, "dev1", &[1; 32], 2000).err().unwrap(), "BACKUP_UNREADABLE");
    let tampered = d.join("backups").join("runly-backup-1001.db");
    std::fs::copy(&file, &tampered).unwrap();
    std::fs::copy(file.with_extension("json"), tampered.with_extension("json")).unwrap();
    let mut bytes = std::fs::read(&tampered).unwrap(); let n = bytes.len() / 2; bytes[n] ^= 0xff; std::fs::write(&tampered, bytes).unwrap();
    assert_eq!(open(&d).backup_restore(&tampered, "dev1", &MASTER, 2000).err().unwrap(), "BACKUP_CORRUPT");
    assert_eq!(row_count(&open(&d), "journal"), 2, "refused restores changed nothing");
    // A good restore: the later operation is rolled back from the live db but the replaced file is kept.
    let s = open(&d).backup_restore(&file, "dev1", &MASTER, 2000).unwrap();
    assert_eq!(row_count(&s, "journal"), 1);
    assert_eq!((s.restore_epoch().unwrap(), s.meta("reconcile").unwrap().as_deref()), (1, Some("RESTORED_BACKUP")));
    assert!(d.join("store.db.replaced-2000").exists());
    let kept = Store::open(&d.join("store.db.replaced-2000"), &MASTER).unwrap();
    assert_eq!(row_count(&kept, "journal"), 2, "the lost operation stays recoverable");
    assert!(s.verify_integrity().unwrap()["ok"].as_bool().unwrap());
}

#[test]
fn concurrent_writers_never_corrupt_the_chain() {
    let d = dir("conc");
    drop(seeded(&d, 3));
    let handles: Vec<_> = (0..4).map(|t| {
        let path = d.join("store.db");
        std::thread::spawn(move || {
            let mut s = Store::open(&path, &MASTER).unwrap();
            for i in 0..40u32 { s.sim_receipt_create(&actor("co"), &uuid(t * 1000 + i + 1), "SKU-000001", 1, 5).unwrap(); }
        })
    }).collect();
    for h in handles { h.join().unwrap(); }
    let s = open(&d);
    assert_eq!(row_count(&s, "journal"), 160);
    assert!(s.verify_integrity().unwrap()["ok"].as_bool().unwrap());
}

// Crash safety: a child process that aborts mid-transaction (before commit) and one that aborts right after commit.
#[test]
fn abrupt_exit_loses_nothing_committed_and_keeps_nothing_half_done() {
    if let Ok(mode) = std::env::var("RUNLY_CRASH_MODE") {
        let d = PathBuf::from(std::env::var("RUNLY_CRASH_DIR").unwrap());
        let mut s = open(&d);
        let a = actor("co");
        let op = Op { op_id: &uuid(if mode == "before" { 1 } else { 2 }), op_type: "sim.receipt.create", contract_version: 1, payload: json!({}) };
        if mode == "before" {
            let _ = s.commit(&a, &op, 1, |tx| { tx.execute("INSERT INTO sim_receipt VALUES(?1,'co','i','s',1,1,'u',1)", [uuid(1)]).unwrap(); std::process::abort() });
        } else {
            s.commit(&a, &op, 1, |_| Ok(json!({}))).unwrap();
            std::process::abort();
        }
        return;
    }
    let d = dir("crash");
    drop(seeded(&d, 2));
    for mode in ["before", "after"] {
        let st = std::process::Command::new(std::env::current_exe().unwrap()).args(["--exact", "abrupt_exit_loses_nothing_committed_and_keeps_nothing_half_done"]).env("RUNLY_CRASH_MODE", mode).env("RUNLY_CRASH_DIR", &d).status().unwrap();
        assert!(!st.success());
    }
    let s = open(&d);
    assert_eq!((row_count(&s, "journal"), row_count(&s, "outbox"), row_count(&s, "sim_receipt")), (1, 1, 0), "the committed op survives; the one killed mid-transaction left nothing");
    assert!(s.verify_integrity().unwrap()["ok"].as_bool().unwrap());
}

// cargo test --release --test store -- --ignored --nocapture bench
#[test]
#[ignore]
fn bench() {
    for n in [3_000usize, 10_000, 50_000, 100_000] {
        let d = dir(&format!("bench{n}"));
        let t = std::time::Instant::now();
        let mut s = open(&d);
        let open_ms = t.elapsed().as_millis();
        let all = items(n, 1);
        let t = std::time::Instant::now();
        for chunk in all.chunks(2000) { s.apply_catalog_page("co", chunk, &[], "c", 1).unwrap(); }
        let import_ms = t.elapsed().as_millis();
        let t = std::time::Instant::now();
        let upd: Vec<Value> = items(n, 2).into_iter().take(500).collect();
        s.apply_catalog_page("co", &upd, &[], "c2", 2).unwrap();
        let incr_ms = t.elapsed().as_millis();
        let avg = |f: &dyn Fn(usize)| { let t = std::time::Instant::now(); for i in 0..50 { f(i * 7 % n) } t.elapsed().as_micros() as f64 / 50.0 / 1000.0 };
        let exact = avg(&|i| { s.catalog_by_code("co", &format!("SKU-{i:06}")).unwrap(); });
        let barcode = avg(&|i| { s.catalog_by_code("co", &format!("750{i:010}")).unwrap(); });
        let prefix = avg(&|i| { s.catalog_search("co", &format!("producto {i}"), 25, None).unwrap(); });
        let contains = avg(&|_| { s.catalog_search("co", "ndu", 25, None).unwrap(); });
        let page = avg(&|_| { s.catalog_search("co", "", 50, Some("producto 5\0it-5")).unwrap(); });
        drop(s);
        let t = std::time::Instant::now();
        let s = open(&d);
        let reopen_ms = t.elapsed().as_millis();
        s.conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE)").unwrap();
        let size = std::fs::metadata(d.join("store.db")).unwrap().len() / 1024;
        println!("BENCH n={n} open={open_ms}ms reopen={reopen_ms}ms import={import_ms}ms incr500={incr_ms}ms exact={exact:.2}ms barcode={barcode:.2}ms prefix={prefix:.2}ms contains={contains:.2}ms page={page:.2}ms size={size}KiB");
    }
}

// F03-A P0: RUSTSEC-2026-0459 / CVE-2026-119375 (WAL with a different page size returns uninitialized page-cache
// memory) is fixed in SQLite 3.54.0. Asserts the SQLite actually linked into the binary, not the Cargo.toml line.
#[test]
fn bundled_sqlite_has_the_wal_page_size_fix() {
    let v = rusqlite::version_number();
    assert!(v >= 3_054_000, "linked SQLite {} is older than 3.54.0", rusqlite::version());
    let d = dir("sqlite-version");
    let s = open(&d);
    let linked: String = s.conn.query_row("SELECT sqlite_version()", [], |r| r.get(0)).unwrap();
    assert_eq!(linked, rusqlite::version());
}

fn no_sku(pid: &str, sku: Value) -> Value {
    json!({ "productId": pid, "ver": "v", "rows": [{ "id": format!("{pid}-0"), "productId": pid, "variantId": Value::Null, "sku": sku, "barcode": Value::Null,
        "name": format!("Menu {pid}"), "variantLabel": Value::Null, "priceMinor": 4900, "price": "49.0000", "currency": "MXN", "tax": { "rate": "0.1600", "included": true }, "priceVersion": 1, "active": true }] })
}

#[test]
fn products_without_sku_sync_full_incremental_and_after_reopen_while_real_skus_stay_unique() {
    // rc.4 A-1: a cafe menu (several products without SKU) used to break the whole catalog download.
    let d = dir("nosku");
    let mut s = open(&d);
    let (gen, full) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[no_sku("m1", Value::Null), no_sku("m2", json!("")), no_sku("m3", json!("  ")), rows_for("p1", 1, 1000)], "c1", gen, 2).unwrap();
    assert_eq!(s.projection_finish("co", &manifest(&["m1", "m2", "m3", "p1"]), full, gen, &json!({}), 3).unwrap()["state"], "COMPLETE");
    let skus: Vec<Option<String>> = s.conn.prepare("SELECT sku FROM catalog_item ORDER BY id").unwrap().query_map([], |r| r.get(0)).unwrap().map(|x| x.unwrap()).collect();
    assert_eq!(skus, vec![None, None, None, Some("p1-S0".into())], "a missing SKU is NULL, never an invented or empty code");
    assert_eq!(s.catalog_search("co", "menu", 10, None).unwrap()["items"].as_array().unwrap().len(), 3);
    assert!(s.catalog_by_code("co", "").is_err() || s.catalog_by_code("co", "").unwrap().is_none(), "an empty code never matches a product without SKU");
    // Incremental (staged) update of products without SKU, then a restart.
    let (gen, full) = s.projection_begin("co", 4).unwrap();
    assert!(!full);
    s.apply_projection_page("co", &[no_sku("m2", Value::Null), no_sku("m4", Value::Null)], "c2", gen, 5).unwrap();
    assert_eq!(s.projection_finish("co", &manifest(&["m1", "m2", "m3", "m4", "p1"]), full, gen, &json!({}), 6).unwrap()["activated"], true);
    drop(s);
    let mut s = open(&d);
    assert_eq!(s.catalog_search("co", "menu", 10, None).unwrap()["items"].as_array().unwrap().len(), 4);
    // Real SKUs keep the catalog contract: two different products with the same SKU are still refused.
    let (gen, full) = s.projection_begin("co", 7).unwrap();
    s.apply_projection_page("co", &[no_sku("x1", json!("DUP")), no_sku("x2", json!("DUP"))], "c3", gen, 8).unwrap();
    assert!(s.projection_finish("co", &manifest(&["m1", "m2", "m3", "m4", "p1", "x1", "x2"]), full, gen, &json!({}), 9).is_err(), "duplicate real SKU refused on activation");
    assert_eq!(s.catalog_search("co", "menu", 10, None).unwrap()["items"].as_array().unwrap().len(), 4, "the previous complete version keeps serving");
}

#[test]
fn v26_migrates_a_v25_store_keeping_every_row_and_turning_empty_skus_into_null() {
    let d = dir("v26");
    let v25 = || Store::open_with(&d.join("store.db"), &MASTER, &MIGRATIONS[..25]);
    {
        let s = v25().unwrap();
        s.conn.execute("INSERT INTO catalog_item(company_id,id,sku,name,name_norm,price_minor,rev,product_id,quantity_unit,image_ref) VALUES('co','a','','Cafe','cafe',4900,1,'pa','PIECE','img-a'),('co','b','SKU-B','Pan','pan',1500,1,'pb','KG',NULL)", []).unwrap();
        s.conn.execute("INSERT INTO catalog_stage_item(company_id,id,sku,name,name_norm,price_minor,active,product_id) VALUES('co','a','','Cafe','cafe',4900,1,'pa')", []).unwrap();
    }
    let s = Store::open(&d.join("store.db"), &MASTER).unwrap();
    let v: i64 = s.conn.query_row("SELECT MAX(version) FROM schema_migrations", [], |r| r.get(0)).unwrap();
    assert_eq!(v, 26);
    let rows: Vec<(String, Option<String>, Option<String>, Option<String>)> = s.conn.prepare("SELECT id,sku,quantity_unit,image_ref FROM catalog_item ORDER BY id").unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).unwrap().map(|x| x.unwrap()).collect();
    assert_eq!(rows, vec![("a".into(), None, Some("PIECE".into()), Some("img-a".into())), ("b".into(), Some("SKU-B".into()), Some("KG".into()), None)]);
    let staged: Option<String> = s.conn.query_row("SELECT sku FROM catalog_stage_item", [], |r| r.get(0)).unwrap();
    assert_eq!(staged, None);
    assert!(d.join("store.pre-v25").exists(), "the pre-upgrade snapshot is the documented rollback");
}
