//! F02-A: ADR-05 on SQLite (folios, leases, restore epoch, identity) and money equivalence with the shared vectors.
use runly_local_runtime_lib::money::{line_totals, Line};
use runly_local_runtime_lib::store::journal::Actor;
use runly_local_runtime_lib::store::Store;
use serde_json::{json, Value};
use ring as _;
use std::path::PathBuf;

const MASTER: [u8; 32] = [7u8; 32];
fn dir(name: &str) -> PathBuf { let d = std::env::temp_dir().join(format!("runly-f02a-{name}-{}", std::process::id())); let _ = std::fs::remove_dir_all(&d); std::fs::create_dir_all(&d).unwrap(); d }
fn actor() -> Actor { Actor { user_id: "u1".into(), device_id: "d1".into(), instance_id: "i1".into(), company_id: "co".into(), app_id: "runly.prototype".into(), grant_serial: 1, clock_high_water: 1 } }
fn uuid(n: u32) -> String { format!("00000000-0000-4000-8000-{n:012}") }
fn open(d: &PathBuf) -> Store { Store::open(&d.join("store.db"), &MASTER).unwrap() }
fn series(s: &mut Store) { s.folio_install_series("co", &json!({"seriesId":"s1","code":"CTR-C01-A","outletId":"o1","terminalId":"t1","generation":1}), 1).unwrap(); }
fn lease(s: &mut Store, id: &str, from: i64, to: i64, epoch: i64) -> Result<Value, String> { s.folio_install_lease("co", &json!({"leaseId":id,"seriesId":"s1","from":from,"to":to,"epoch":epoch}), 1) }
fn issue(s: &mut Store, n: u32) -> Result<Value, String> { s.folio_issue(&actor(), "s1", &uuid(n), "commerce.lab.folio", "LAB", None, json!({"lab":true}), 10 + n as i64) }
fn text(v: &Value) -> String { v["folio"]["text"].as_str().unwrap().to_string() }

#[test]
fn folios_are_monotonic_idempotent_and_roll_back_with_their_operation() {
    let d = dir("mono"); let mut s = open(&d); series(&mut s); lease(&mut s, "l1", 128, 131, 0).unwrap();
    assert_eq!(text(&issue(&mut s, 1).unwrap()), "CTR-C01-A-00000128");
    assert_eq!(text(&issue(&mut s, 2).unwrap()), "CTR-C01-A-00000129");
    // Retry of a confirmed operation: same folio, nothing new consumed.
    let again = issue(&mut s, 1).unwrap();
    assert_eq!(again["replayed"], json!(true)); assert_eq!(text(&again), "CTR-C01-A-00000128");
    // A failing operation consumes no number (same transaction).
    let bad = s.folio_issue(&actor(), "s1", &uuid(3), "commerce.lab.folio", "BOGUS", None, json!({}), 20);
    assert_eq!(bad.err().unwrap(), "INVALID_KIND");
    assert_eq!(text(&issue(&mut s, 3).unwrap()), "CTR-C01-A-00000130");
    assert_eq!(text(&issue(&mut s, 4).unwrap()), "CTR-C01-A-00000131");
    assert_eq!(issue(&mut s, 5).err().unwrap(), "LEASE_EXHAUSTED");
    // Issued folios are immutable.
    assert!(s.conn.execute("DELETE FROM folio_issued", []).is_err());
    assert!(s.conn.execute("UPDATE folio_issued SET number=1", []).is_err());
    let n: i64 = s.conn.query_row("SELECT COUNT(*) FROM journal", [], |r| r.get(0)).unwrap();
    assert_eq!(n, 4, "exactly one journal row per issued folio");
}

#[test]
fn leases_never_overlap_and_a_second_lease_continues_the_series() {
    let d = dir("lease"); let mut s = open(&d); series(&mut s);
    lease(&mut s, "l1", 1, 2, 0).unwrap();
    assert_eq!(lease(&mut s, "l2", 2, 5, 0).err().unwrap(), "LEASE_OVERLAP");
    assert_eq!(lease(&mut s, "l1", 1, 9, 0).err().unwrap(), "LEASE_ID_REUSED", "a lease id cannot be reused with another range");
    issue(&mut s, 1).unwrap(); issue(&mut s, 2).unwrap();
    assert_eq!(issue(&mut s, 3).err().unwrap(), "LEASE_EXHAUSTED");
    lease(&mut s, "l3", 100, 101, 0).unwrap();
    assert_eq!(text(&issue(&mut s, 3).unwrap()), "CTR-C01-A-00000100");
    // Revoked series stop issuing and cannot be reactivated locally.
    s.folio_install_series("co", &json!({"seriesId":"s1","code":"CTR-C01-A","outletId":"o1","terminalId":"t1","generation":1,"status":"REVOKED"}), 5).unwrap();
    assert_eq!(issue(&mut s, 4).err().unwrap(), "SERIES_REVOKED");
    assert_eq!(s.folio_install_series("co", &json!({"seriesId":"s1","code":"CTR-C01-A","outletId":"o1","terminalId":"t1","generation":1,"status":"ACTIVE"}), 6).err().unwrap(), "SERIES_REVOKED");
}

#[test]
fn restoring_an_old_backup_blocks_issuing_until_a_fresh_lease_so_no_folio_is_reused() {
    let d = dir("restore"); let mut s = open(&d); series(&mut s); lease(&mut s, "l1", 1, 1000, 0).unwrap();
    issue(&mut s, 1).unwrap();
    let bk = s.backup_create(&d.join("bk"), "d1", "co", 100).unwrap();
    let _ = bk;
    for i in 2..=5 { issue(&mut s, i).unwrap(); } // numbers 2..5 are issued AFTER the backup and then "lost" by the restore
    let s = s.backup_restore(&d.join("bk").join("runly-backup-100.db"), "d1", &MASTER, 200).unwrap();
    let mut s = s;
    assert!(s.restore_epoch().unwrap() >= 1);
    // The restored copy believes 1 is the last number; handing out 2 again would duplicate a folio that really existed.
    assert_eq!(issue(&mut s, 6).err().unwrap(), "LEASE_FROM_BEFORE_RESTORE");
    // Old-epoch leases are refused; the server grants a NEW range above everything it ever leased.
    assert_eq!(lease(&mut s, "l2", 1001, 1010, 0).err().unwrap(), "LEASE_FROM_BEFORE_RESTORE");
    let ep = s.restore_epoch().unwrap(); lease(&mut s, "l2", 1001, 1010, ep).unwrap();
    assert_eq!(text(&issue(&mut s, 6).unwrap()), "CTR-C01-A-00001001");
}

#[test]
fn identity_conflicts_roll_back_the_folio_and_known_retries_are_recognised() {
    let d = dir("ident"); let mut s = open(&d); series(&mut s); lease(&mut s, "l1", 1, 10, 0).unwrap();
    let h1 = "a".repeat(64); let h2 = "b".repeat(64); let sale = uuid(900);
    s.folio_issue(&actor(), "s1", &uuid(1), "commerce.lab.folio", "LAB", Some(("SALE", &sale, &h1)), json!({}), 10).unwrap();
    // Same identity, other operation, same content -> known (no second folio); other content -> grave conflict.
    assert_eq!(s.folio_issue(&actor(), "s1", &uuid(2), "commerce.lab.folio", "LAB", Some(("SALE", &sale, &h1)), json!({"x":1}), 11).err().unwrap(), "IDENTITY_KNOWN");
    assert_eq!(s.folio_issue(&actor(), "s1", &uuid(3), "commerce.lab.folio", "LAB", Some(("SALE", &sale, &h2)), json!({"x":2}), 12).err().unwrap(), "IDENTITY_CONFLICT");
    let n: i64 = s.conn.query_row("SELECT COUNT(*) FROM folio_issued", [], |r| r.get(0)).unwrap();
    assert_eq!(n, 1, "rejected operations consumed no folio");
    assert_eq!(text(&issue(&mut s, 4).unwrap()), "CTR-C01-A-00000002");
}

#[test]
fn concurrent_terminals_and_threads_never_share_a_number() {
    let d = dir("conc"); let mut s = open(&d); series(&mut s); lease(&mut s, "l1", 1, 400, 0).unwrap(); drop(s);
    let hs: Vec<_> = (0..4u32).map(|t| { let d = d.clone(); std::thread::spawn(move || {
        let mut s = Store::open(&d.join("store.db"), &MASTER).unwrap(); let mut got = vec![];
        for i in 0..50u32 { let n = 1000 + t * 100 + i; loop { match s.folio_issue(&actor(), "s1", &uuid(n), "commerce.lab.folio", "LAB", None, json!({}), n as i64) { Ok(v) => { got.push(v["folio"]["number"].as_i64().unwrap()); break } Err(e) if e == "DB_BUSY" => std::thread::sleep(std::time::Duration::from_millis(5)), Err(e) => panic!("{e}") } } }
        got }) }).collect();
    let mut all: Vec<i64> = hs.into_iter().flat_map(|h| h.join().unwrap()).collect(); all.sort();
    assert_eq!(all.len(), 200); all.dedup(); assert_eq!(all.len(), 200, "no duplicate folio"); assert_eq!(*all.last().unwrap(), 200, "dense: no skipped numbers without a cause");
}

#[test]
fn full_disk_leaves_no_consumed_folio() {
    let d = dir("full"); let mut s = open(&d); series(&mut s); lease(&mut s, "l1", 1, 400, 0).unwrap(); issue(&mut s, 1).unwrap();
    let pages: i64 = s.conn.query_row("PRAGMA page_count", [], |r| r.get(0)).unwrap();
    s.limit_pages(pages).unwrap();
    let mut failed = false;
    for i in 2..300 { match issue(&mut s, i) { Ok(_) => {}, Err(e) => { assert_eq!(e, "STORAGE_FULL"); failed = true; break } } }
    assert!(failed);
    s.limit_pages(1_000_000).unwrap();
    let issued: i64 = s.conn.query_row("SELECT COUNT(*) FROM folio_issued", [], |r| r.get(0)).unwrap();
    let journal: i64 = s.conn.query_row("SELECT COUNT(*) FROM journal", [], |r| r.get(0)).unwrap();
    assert_eq!(issued, journal, "every folio has its operation");
    let max: i64 = s.conn.query_row("SELECT MAX(number) FROM folio_issued", [], |r| r.get(0)).unwrap();
    assert_eq!(max, issued, "dense after the failed attempt");
}

#[test]
fn money_matches_the_shared_vectors() {
    let v: Value = serde_json::from_str(include_str!("../../../../packages/local-identity/src/vectors/money-vectors.json")).unwrap();
    let mut n = 0;
    for c in v["cases"].as_array().unwrap() {
        let i = &c["in"]; let g = |k: &str| i[k].as_str().unwrap_or("0").to_string();
        let (q, u, r, d) = (g("quantity"), g("unitPrice"), g("taxRate"), g("discountAmount"));
        let got = line_totals(&Line { quantity: &q, unit_price: &u, tax_rate: &r, tax_included: i["taxIncluded"].as_bool().unwrap(), discount: &d });
        match (c.get("error"), got) {
            (Some(e), Err(code)) => assert_eq!(e.as_str().unwrap(), code, "{i}"),
            (None, Ok(t)) => { assert_eq!(c["out"]["netBase"], json!(t.net_base), "{i}"); assert_eq!(c["out"]["taxAmount"], json!(t.tax_amount), "{i}"); assert_eq!(c["out"]["totalAmount"], json!(t.total_amount), "{i}"); }
            (e, g) => panic!("mismatch {i}: expected {e:?} got {:?}", g.map(|t| t.total_amount)),
        }
        n += 1;
    }
    assert!(n > 300);
}

// ---- F02-A: atomic catalog activation ----
fn prow(pid: &str, n: usize, price: i64) -> Value {
    json!({ "productId": pid, "rows": (0..n).map(|i| json!({ "id": format!("{pid}-{i}"), "productId": pid, "variantId": if n > 1 { json!(format!("v{pid}{i}")) } else { Value::Null }, "sku": format!("{pid}-S{i}"), "barcode": format!("{pid}-B{i}"),
        "name": format!("Prod {pid}"), "variantLabel": if n > 1 { json!(format!("T{i}")) } else { Value::Null }, "priceMinor": price, "price": "10.0000", "currency": "MXN", "tax": { "rate": "0.1600", "included": true }, "priceVersion": 3, "active": true })).collect::<Vec<_>>() })
}
fn man(ids: &[&str], vids: &[&str]) -> Value {
    let h = |v: &[&str]| { let mut v = v.to_vec(); v.sort(); ring::digest::digest(&ring::digest::SHA256, v.join(",").as_bytes()).as_ref().iter().map(|b| format!("{b:02x}")).collect::<String>() };
    json!({ "count": ids.len(), "digest": h(ids), "variantCount": vids.len(), "variantDigest": h(vids) })
}
fn complete(s: &mut Store) {
    let (g, f) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[prow("p1", 1, 1000), prow("p2", 2, 2000)], "c1", g, 2).unwrap();
    assert_eq!(s.projection_finish("co", &man(&["p1", "p2"], &["vp20", "vp21"]), f, g, &json!({"projectionVersion":1}), 3).unwrap()["state"], "COMPLETE");
}
fn price(s: &Store, code: &str) -> i64 { s.catalog_by_code("co", code).unwrap().unwrap()["priceMinor"].as_i64().unwrap() }

#[test]
fn a_cut_update_keeps_the_previous_complete_catalog_and_resumes_after_a_restart() {
    let d = dir("stage1"); let mut s = open(&d); complete(&mut s);
    let (g, f) = s.projection_begin("co", 10).unwrap();
    s.apply_projection_page("co", &[prow("p1", 1, 1111)], "c2", g, 11).unwrap();
    // "Download cut here": the till still sells at the OLD price, from the old complete version.
    assert_eq!(price(&s, "p1-S0"), 1000);
    drop(s);
    let mut s = open(&d); // restart during the download
    assert_eq!(price(&s, "p1-S0"), 1000, "restart does not expose or lose the previous version");
    assert_eq!(s.projection_cursor("co").unwrap().as_deref(), Some("c2"), "resumes where it stopped");
    let (g, f2) = s.projection_begin("co", 12).unwrap(); let _ = f;
    s.apply_projection_page("co", &[prow("p2", 2, 2500)], "c3", g, 13).unwrap();
    let v = s.projection_finish("co", &man(&["p1", "p2"], &["vp20", "vp21"]), f2, g, &json!({"projectionVersion":2}), 14).unwrap();
    assert_eq!(v["activated"], true);
    assert_eq!((price(&s, "p1-S0"), price(&s, "p2-S1")), (1111, 2500), "both changes arrive together on activation");
    assert_eq!(s.projection_status("co").unwrap()["projectionVersion"], 2);
}

#[test]
fn a_rejected_update_never_mixes_versions_and_removed_variants_are_detected() {
    let d = dir("stage2"); let mut s = open(&d); complete(&mut s);
    let (g, f) = s.projection_begin("co", 10).unwrap();
    s.apply_projection_page("co", &[prow("p1", 1, 999), prow("p3", 1, 300)], "c2", g, 11).unwrap();
    // The server says it has p1,p2 only (p3 is not part of it): the whole update is refused, nothing is mixed.
    let v = s.projection_finish("co", &man(&["p1", "p2"], &["vp20", "vp21"]), f, g, &json!({}), 12).unwrap();
    assert_eq!(v["activated"], false);
    assert_eq!((price(&s, "p1-S0"), s.catalog_by_code("co", "p3-S0").unwrap().is_none()), (1000, true));
    // A variant removed on the server (product count unchanged) is caught by the variant digest.
    let (g, f) = s.projection_begin("co", 13).unwrap();
    s.apply_projection_page("co", &[prow("p1", 1, 1000), prow("p2", 2, 2000)], "c3", g, 14).unwrap();
    let v = s.projection_finish("co", &man(&["p1", "p2"], &["vp20"]), f, g, &json!({}), 15).unwrap();
    assert_eq!(v["activated"], false);
}

#[test]
fn invalidation_and_first_download_fail_closed() {
    let d = dir("stage3"); let mut s = open(&d);
    // First download interrupted: unusable.
    let (g, _) = s.projection_begin("co", 1).unwrap();
    s.apply_projection_page("co", &[prow("p1", 1, 1000)], "c1", g, 2).unwrap();
    assert_eq!(s.catalog_by_code("co", "p1-S0").unwrap_err(), "PROJECTION_INCOMPLETE");
    drop(s); let mut s = open(&d);
    assert_eq!(s.catalog_search("co", "prod", 5, None).unwrap_err(), "PROJECTION_INCOMPLETE", "a restart does not make a partial first download usable");
    let (g, f) = s.projection_begin("co", 3).unwrap();
    s.apply_projection_page("co", &[prow("p1", 1, 1000), prow("p2", 2, 2000)], "c1", g, 4).unwrap();
    s.projection_finish("co", &man(&["p1", "p2"], &["vp20", "vp21"]), f, g, &json!({}), 5).unwrap();
    assert_eq!(price(&s, "p1-S0"), 1000);
    // Server-ordered invalidation (mandatory block): the previous version is NOT kept.
    s.projection_invalidate("co", 6).unwrap();
    assert_eq!(s.catalog_by_code("co", "p1-S0").unwrap_err(), "PROJECTION_INCOMPLETE");
    assert!(s.projection_cursor("co").unwrap().is_none(), "recovery restarts from a full pass");
}

#[test]
fn canonical_json_hashes_equal_the_shared_vectors() {
    let v: Value = serde_json::from_str(include_str!("../../../../packages/local-identity/src/vectors/identity-vectors.json")).unwrap();
    for c in v["cases"].as_array().unwrap() {
        let canon = serde_json::to_string(&c["value"]).unwrap(); // serde_json maps are sorted: same bytes as the JS canonicalJson
        assert_eq!(canon, c["canonical"].as_str().unwrap());
        let h: String = ring::digest::digest(&ring::digest::SHA256, canon.as_bytes()).as_ref().iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(h, c["sha256"].as_str().unwrap());
    }
}

#[test]
fn financial_payloads_are_not_recoverable_from_the_database_wal_or_backups() {
    let d = dir("sealed"); let mut s = open(&d); series(&mut s); lease(&mut s, "l1", 1, 50, 0).unwrap();
    let secret = "SENTINEL-CLIENTE-JUAN-PEREZ-TOTAL-98765.43";
    s.folio_issue(&actor(), "s1", &uuid(1), "commerce.lab.folio", "LAB", None, json!({ "customer": secret, "totalAmount": "98765.43" }), 10).unwrap();
    let bk = s.backup_create(&d.join("bk"), "d1", "co", 99).unwrap(); let _ = bk;
    // Live database + WAL (before checkpoint) + backup: none contains the clear payload; the folio number is intentionally not a secret.
    let scan = |p: &PathBuf| std::fs::read(p).map(|b| String::from_utf8_lossy(&b).contains("SENTINEL-CLIENTE") || String::from_utf8_lossy(&b).contains("98765.43")).unwrap_or(false);
    let files = [d.join("store.db"), d.join("store.db-wal"), d.join("bk").join("runly-backup-99.db")];
    for f in &files { assert!(!scan(f), "clear payload found in {}", f.display()); }
    // And it IS recoverable through the sealed path with the right keys.
    let h = s.history("co", 5).unwrap();
    assert_eq!(h[0]["payload"]["customer"], json!(secret));
}

/// F02-A measurements (run in release): `cargo test --release --test folio -- --ignored --nocapture`.
#[test]
#[ignore]
fn bench_f02a() {
    use std::time::Instant;
    let pct = |v: &mut Vec<u128>, p: f64| { v.sort(); v[((v.len() as f64 - 1.0) * p) as usize] as f64 / 1000.0 };
    for n in [3_000usize, 10_000, 100_000] {
        let d = dir(&format!("bench{n}")); let mut s = open(&d); series(&mut s); lease(&mut s, "l1", 1, 100_000, 0).unwrap();
        let ids: Vec<String> = (0..n).map(|i| format!("p{i}")).collect(); let idr: Vec<&str> = ids.iter().map(|x| x.as_str()).collect();
        let vids: Vec<&str> = vec![];
        let t = Instant::now();
        let (g, f) = s.projection_begin("co", 1).unwrap();
        for chunk in ids.chunks(500) { let items: Vec<Value> = chunk.iter().map(|id| prow(id, 1, 1000)).collect(); s.apply_projection_page("co", &items, "c", g, 2).unwrap(); }
        s.projection_finish("co", &man(&idr, &vids), f, g, &json!({}), 3).unwrap();
        let first = t.elapsed().as_millis();
        // update: 2% of products changed, staged then activated atomically
        let t = Instant::now();
        let (g, f) = s.projection_begin("co", 4).unwrap();
        let changed: Vec<Value> = ids.iter().step_by(50).map(|id| prow(id, 1, 1234)).collect();
        for chunk in changed.chunks(500) { s.apply_projection_page("co", chunk, "c2", g, 5).unwrap(); }
        let stage_ms = t.elapsed().as_millis();
        let t = Instant::now();
        assert_eq!(s.projection_finish("co", &man(&idr, &vids), f, g, &json!({}), 6).unwrap()["activated"], true);
        let activate_ms = t.elapsed().as_millis();
        let (mut sku, mut part) = (vec![], vec![]);
        for i in 0..300 { let t = Instant::now(); s.catalog_by_code("co", &format!("p{}-S0", (i * 37) % n)).unwrap(); sku.push(t.elapsed().as_micros()); }
        for _ in 0..30 { let t = Instant::now(); s.catalog_search("co", "prod p77", 20, None).unwrap(); part.push(t.elapsed().as_micros()); }
        let mut fol = vec![];
        for i in 0..2000u32 { let t = Instant::now(); issue(&mut s, 10_000 + i).unwrap(); fol.push(t.elapsed().as_micros()); }
        let db = std::fs::metadata(d.join("store.db")).unwrap().len() as f64 / 1_048_576.0;
        println!("BENCH n={n} firstDownload={first}ms stage2%={stage_ms}ms activate={activate_ms}ms sku_p50={:.2}ms sku_p95={:.2}ms partial_p50={:.2}ms folio+journal_p50={:.2}ms p95={:.2}ms db={db:.1}MiB", pct(&mut sku, 0.5), pct(&mut sku, 0.95), pct(&mut part, 0.5), pct(&mut fol, 0.5), pct(&mut fol, 0.95));
    }
}
