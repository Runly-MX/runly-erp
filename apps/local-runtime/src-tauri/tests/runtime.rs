// Local state: PIN lockout survives a restart, sealed files resist swapping/tampering, audit chain is checked.
#![cfg(windows)]
mod common;
use runly_local_runtime_lib::{identity, runtime::Runtime, vault};
use std::path::PathBuf;

fn dir(name: &str) -> common::TempDir { common::TempDir::new(std::env::temp_dir().join(format!("runly-lr-test-{name}-{}", std::process::id())), false) }

#[test]
fn dpapi_binds_purpose() {
    let sealed = vault::seal("purpose-a", b"secret").unwrap();
    assert_ne!(&sealed[..], b"secret");
    assert_eq!(vault::open("purpose-a", &sealed).unwrap(), b"secret");
    assert!(vault::open("purpose-b", &sealed).is_err());
    let mut bad = sealed.clone();
    let n = bad.len() - 5;
    bad[n] ^= 1;
    assert!(vault::open("purpose-a", &bad).is_err());
}

/// A register linked again up to rc.6 kept the previous device's folios: opening it with this build retires them, once.
#[test]
fn folios_of_the_previous_link_are_retired_when_a_damaged_register_opens() {
    use serde_json::json;
    let d = dir("relinked");
    let mut rt = Runtime::new(d.to_path_buf()).unwrap();
    let s = rt.store_mut().unwrap();
    s.folio_install_series("co", &json!({"seriesId":"s1","code":"C1","outletId":"o1","terminalId":"t1","generation":1}), 1).unwrap();
    s.folio_install_lease("co", &json!({"leaseId":"old","seriesId":"s1","from":1,"to":500,"epoch":0}), 1).unwrap();
    s.folio_install_lease("co", &json!({"leaseId":"new","seriesId":"s1","from":501,"to":900,"epoch":0}), i64::MAX - 1).unwrap();
    rt.audit(1000, "provisioned", None).unwrap();
    s_state(&mut rt, "old", "ACTIVE");
    rt.store_mut().unwrap().conn.execute("DELETE FROM runtime_meta WHERE key='lease_owner_checked'", []).unwrap(); // an rc.6 store has no mark
    drop(rt);
    let mut rt = Runtime::new(d.to_path_buf()).unwrap();
    s_state(&mut rt, "old", "EXHAUSTED");
    s_state(&mut rt, "new", "ACTIVE");
}
fn s_state(rt: &mut Runtime, lease: &str, want: &str) {
    let got: String = rt.store_mut().unwrap().conn.query_row("SELECT status FROM folio_lease WHERE lease_id=?1", [lease], |r| r.get(0)).unwrap();
    assert_eq!(got, want, "{lease}");
}

/// Starting over never loses work: undelivered operations and an open shift refuse it, and what is left is archived, not deleted.
#[test]
fn reset_refuses_pending_work_and_archives_the_rest() {
    use runly_local_runtime_lib::store::journal::{Actor, Op};
    use serde_json::json;
    let d = dir("reset");
    let mut rt = Runtime::new(d.to_path_buf()).unwrap();
    std::fs::write(d.join("shell.json"), br#"{"prefs":{"theme":"dark"}}"#).unwrap();
    let who = Actor { user_id: "u".into(), device_id: "dev".into(), instance_id: "i".into(), company_id: "co".into(), app_id: "runly.pos".into(), grant_serial: 1, clock_high_water: 0 };
    let op = Op { op_id: "00000000-0000-4000-8000-000000000001", op_type: "prototype.note.create", contract_version: 1, payload: json!({}) };
    rt.store_mut().unwrap().commit(&who, &op, 5, |_| Ok(json!({}))).unwrap();
    assert_eq!(rt.reset(10).unwrap_err(), "RESET_PENDING_WORK");
    rt.store_mut().unwrap().conn.execute("UPDATE outbox SET state='ACKNOWLEDGED'", []).unwrap();
    rt.store_mut().unwrap().conn.execute_batch("PRAGMA foreign_keys=OFF; INSERT INTO till_session(session_id,company_id,outlet_id,terminal_id,device_id,opened_by,open_op_id,currency,state,opened_at,body,body_mac) VALUES('s','co','o','t','dev','u','00000000-0000-4000-8000-000000000001','MXN','OPEN',1,x'00',x'00')").unwrap();
    assert_eq!(rt.reset(11).unwrap_err(), "RESET_TILL_OPEN");
    rt.store_mut().unwrap().conn.execute("UPDATE till_session SET state='CLOSED'", []).unwrap();
    let key = rt.device_public_key().unwrap();
    rt.reset(12).unwrap();
    assert!(d.join("retired/12/store.db").is_file() && d.join("retired/12/db.master").is_file(), "the old register is archived, not deleted");
    assert!(d.join("shell.json").is_file(), "display preferences stay");
    let journal: i64 = rt.store_mut().unwrap().conn.query_row("SELECT COUNT(*) FROM journal", [], |r| r.get(0)).unwrap();
    assert_eq!(journal, 0, "a new empty store is open");
    assert_ne!(rt.device_public_key().unwrap(), key, "a new device identity");
    drop(rt);
    assert!(Runtime::new(d.to_path_buf()).unwrap().storage_error.is_none(), "and it opens again after a restart");
}

#[test]
fn pin_rules_and_lockout() {
    assert!(identity::valid_pin("482913"));
    assert!(!identity::valid_pin("111111") && !identity::valid_pin("12345") && !identity::valid_pin("12a456"));
    let mut s = identity::Attempts::default();
    for _ in 0..4 {
        s = identity::begin_attempt(&s, 1000).unwrap();
        assert_eq!(s.locked_until, 1000);
    }
    s = identity::begin_attempt(&s, 1000).unwrap();
    assert_eq!(s.locked_until, 61_000);
    assert_eq!(identity::begin_attempt(&s, 30_000).unwrap_err(), 61_000);
    assert_eq!(identity::lock_duration(30), 86_400_000);
    let salt = b"0123456789abcdef";
    let v = identity::pin_verifier("482913", salt, 1000, b"pepper");
    assert!(identity::pin_matches("482913", salt, 1000, b"pepper", &v));
    assert!(!identity::pin_matches("482914", salt, 1000, b"pepper", &v));
    assert!(!identity::pin_matches("482913", salt, 1000, b"other-pepper", &v));
}

#[test]
fn files_are_sealed_and_swaps_are_detected() {
    let d = dir("seal");
    let rt = Runtime::new(d.clone()).unwrap();
    let key = rt.device_public_key().unwrap();
    assert_eq!(rt.device_public_key().unwrap(), key, "device key is stable across calls");
    rt.audit(1, "a", None).unwrap();
    rt.audit(2, "b", Some("u")).unwrap();
    assert!(rt.audit_chain_valid().unwrap());
    // Plain bytes never reach disk.
    let raw = std::fs::read(d.join("device.key")).unwrap();
    assert!(!raw.windows(5).any(|w| w == b"\x30\x51\x02\x01\x01"));
    // A sealed file swapped into another name does not open (purpose entropy).
    std::fs::copy(d.join("device.key"), d.join("identity.json")).unwrap();
    assert!(rt.identity().is_err());
    // Editing the audit log breaks the chain.
    let log = std::fs::read_to_string(d.join("audit.log")).unwrap().replace("\"b\"", "\"c\"");
    std::fs::write(d.join("audit.log"), log).unwrap();
    assert!(!rt.audit_chain_valid().unwrap());
    let _ = std::fs::remove_dir_all(d);
}

fn seal_file(d: &PathBuf, name: &str, data: &[u8]) {
    // The vault purpose follows the build's app id (runly.pos builds seal under runly.pos).
    let purpose = format!("runly.local-runtime/{}/{name}/v1", runly_local_runtime_lib::runtime::APP_ID);
    std::fs::write(d.join(name), vault::seal(&purpose, data).unwrap()).unwrap();
}

#[test]
fn f01c_pending_queue_moves_into_the_journal_without_loss() {
    let d = dir("legacy");
    std::fs::create_dir_all(&d).unwrap();
    let queue = serde_json::json!([{ "id": "00000000-0000-4000-8000-000000000001", "text": "nota 1", "user": "u1", "at": 5 }, { "id": "00000000-0000-4000-8000-000000000002", "text": "nota 2", "user": "u1", "at": 6 }]);
    seal_file(&d, "queue.json", queue.to_string().as_bytes());
    // Without a device identity the notes cannot be attributed: the old file must stay exactly where it is.
    let rt = Runtime::new(d.clone()).unwrap();
    assert!(rt.storage_error.as_deref().unwrap_or("").starts_with("LEGACY_IMPORT_FAILED"));
    assert!(d.join("queue.json").exists() && rt.pending().unwrap().is_empty());
    drop(rt);
    let id = serde_json::json!({ "deviceId": "dev1", "companyId": "co", "trust": { "instanceId": "inst", "keys": [] }, "highestSerial": 1, "highWater": 10, "revoked": false, "credentials": {}, "attempts": {} });
    seal_file(&d, "identity.json", id.to_string().as_bytes());
    let rt = Runtime::new(d.clone()).unwrap();
    assert!(rt.storage_error.is_none(), "{:?}", rt.storage_error);
    assert_eq!(rt.pending().unwrap().len(), 2);
    assert!(!d.join("queue.json").exists() && d.join("queue.json.imported").exists());
    let ids: Vec<String> = rt.pending().unwrap().iter().map(|p| p["opId"].as_str().unwrap().to_string()).collect();
    assert_eq!(ids, ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"]);
    drop(rt);
    assert_eq!(Runtime::new(d.clone()).unwrap().pending().unwrap().len(), 2, "importing twice does not duplicate");
    let _ = std::fs::remove_dir_all(d);
}

#[test]
fn f04e_revocation_drops_the_whole_catalog_projection() {
    let d = dir("revoke-projection");
    std::fs::create_dir_all(&d).unwrap();
    let id = serde_json::json!({ "deviceId": "dev1", "companyId": "co", "trust": { "instanceId": "inst", "keys": [] }, "highestSerial": 1, "highWater": 10, "revoked": false, "credentials": {}, "attempts": {} });
    seal_file(&d, "identity.json", id.to_string().as_bytes());
    let mut rt = Runtime::new(d.clone()).unwrap();
    rt.store.as_ref().unwrap().conn.execute_batch("INSERT INTO catalog_product_seen VALUES('co','p1',1); \
        INSERT INTO projection_state(company_id,resource,state,gen,updated_at) VALUES('co','catalog','COMPLETE',1,1);").unwrap();
    rt.apply_revocation(2).unwrap();
    let c = &rt.store.as_ref().unwrap().conn;
    // A kept "seen" set or COMPLETE state made the next provisioning's full pass skip every product (empty catalog).
    for t in ["catalog_product_seen", "projection_state", "catalog_item", "sync_cursor"] {
        assert_eq!(c.query_row(&format!("SELECT COUNT(*) FROM {t}"), [], |r| r.get::<_, i64>(0)).unwrap(), 0, "{t}");
    }
    drop(rt);
    let _ = std::fs::remove_dir_all(d);
}

#[test]
fn storage_fails_closed_when_the_master_key_cannot_be_opened() {
    let d = dir("nokey");
    let rt = Runtime::new(d.clone()).unwrap();
    assert!(rt.store.is_some());
    rt.audit(1, "x", None).unwrap();
    drop(rt);
    // A swapped sealed file (wrong purpose) does not open: no database, no plain-text fallback.
    std::fs::copy(d.join("audit.key"), d.join("db.master")).unwrap();
    let rt = Runtime::new(d.clone()).unwrap();
    assert!(rt.store.is_none() && rt.storage_error.is_some());
    let _ = std::fs::remove_dir_all(d);
}

// ---- F03-A P0: trust updates integrated in the runtime (not only the pure function) ----------------------------
mod trust_wiring {
    use super::dir;
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
    use ring::signature::{Ed25519KeyPair, KeyPair};
    use runly_local_runtime_lib::identity::{trust_update_message, Trust, TrustKey, ENDORSEMENT_VERSION, GRANT_VERSION};
    use runly_local_runtime_lib::runtime::{Runtime, APP_ID};
    use serde_json::{json, Value};

    fn key(seed: u8) -> Ed25519KeyPair { Ed25519KeyPair::from_seed_unchecked(&[seed; 32]).unwrap() }
    fn pk(k: &Ed25519KeyPair) -> String { B64.encode(k.public_key().as_ref()) }
    fn token(k: &Ed25519KeyPair, claims: Value) -> String {
        let p = B64.encode(claims.to_string());
        format!("{p}.{}", B64.encode(k.sign(p.as_bytes()).as_ref()))
    }
    fn grant(k: &Ed25519KeyPair, kid: &str, device_key: &str, serial: i64) -> String {
        token(k, json!({ "v": GRANT_VERSION, "instanceId": "inst", "iss": { "instanceId": "inst", "kid": kid }, "deviceId": "dev1", "deviceKey": device_key,
            "companyId": "co1", "appId": APP_ID, "serial": serial, "iat": 1000 + serial, "exp": 9_000_000_000_000i64, "users": [{ "userId": "u1", "capabilities": [] }] }))
    }
    fn endorse(signer: &Ed25519KeyPair, signer_kid: &str, kid: &str, k: &Ed25519KeyPair) -> String {
        token(signer, json!({ "v": ENDORSEMENT_VERSION, "iss": { "instanceId": "inst", "kid": signer_kid }, "instanceId": "inst", "key": { "kid": kid, "publicKey": pk(k) }, "iat": 1 }))
    }
    fn update(signer: &Ed25519KeyPair, mut u: Value) -> Value {
        u["instanceId"] = json!("inst");
        u["signature"] = json!(B64.encode(signer.sign(trust_update_message(&u).as_bytes()).as_ref()));
        u
    }

    #[test]
    fn retirement_reaches_grants_endorsements_and_keeps_pending_work() {
        let d = dir("trust-wiring");
        let rt = Runtime::new(d.clone()).unwrap();
        let dk = rt.device_public_key().unwrap();
        let (k1, k2, attacker, k4, recovery) = (key(1), key(2), key(3), key(4), key(9));
        let pinned = Trust { instance_id: "inst".into(), keys: vec![TrustKey { kid: "k1".into(), public_key: pk(&k1), endorsed_by: None }], recovery_key: Some(pk(&recovery)), trust_version: 1, min_grant_serial: 0, retired: vec![] };

        // 1. Ordinary rotation: k1 endorses k2; a grant signed by k2 installs.
        rt.install_grant(&grant(&k1, "k1", &dk, 1), "dev1", "co1", Some(pinned), &[], &[], 1).unwrap();
        rt.install_grant(&grant(&k2, "k2", &dk, 2), "dev1", "co1", None, &[], &[endorse(&k1, "k1", "k2", &k2)], 2).unwrap();
        // 2. A compromised k2 slips in an attacker key (the device cannot know yet).
        rt.install_grant(&grant(&attacker, "k3", &dk, 3), "dev1", "co1", None, &[], &[endorse(&k2, "k2", "k3", &attacker)], 3).unwrap();
        // Pending work recorded before the retirement.
        let pending_before = rt.pending().unwrap().len();

        // 3. A forged retirement signed by an operational key is refused: the trust stays as it was.
        let forged = update(&k1, json!({ "trustVersion": 2, "action": "RETIRE", "retireKids": ["k2"], "addKeys": [], "minGrantSerial": 0 }));
        rt.install_grant(&grant(&k2, "k2", &dk, 4), "dev1", "co1", None, &[forged], &[], 4).unwrap();
        assert_eq!(rt.identity().unwrap().trust.unwrap().trust_version, 1, "an operational key cannot retire");

        // 4. Recovery retires k1 (ordinary) and k2 (compromised); k3 falls with k2; k4 is the new key.
        let retire = update(&recovery, json!({ "trustVersion": 2, "action": "RETIRE", "retireKids": ["k1", "k2"], "keepKids": [], "addKeys": [{ "kid": "k4", "publicKey": pk(&k4) }], "minGrantSerial": 0 }));
        // A grant from the attacker key in the same response is refused after the update applies.
        assert_eq!(rt.install_grant(&grant(&attacker, "k3", &dk, 5), "dev1", "co1", None, &[retire.clone()], &[], 5).unwrap_err(), "UNKNOWN_KEY");
        rt.install_grant(&grant(&k4, "k4", &dk, 5), "dev1", "co1", None, &[retire.clone()], &[], 5).unwrap();
        let t = rt.identity().unwrap().trust.unwrap();
        assert_eq!((t.trust_version, t.keys.iter().map(|k| k.kid.as_str()).collect::<Vec<_>>()), (2, vec!["k4"]));
        assert_eq!(t.retired.iter().map(|k| k.kid.as_str()).collect::<Vec<_>>(), vec!["k1", "k2", "k3"], "retired keys kept for history only");

        // 5. The retired key can no longer endorse or come back; a replayed (older) update changes nothing.
        rt.install_grant(&grant(&k4, "k4", &dk, 6), "dev1", "co1", None, &[retire], &[endorse(&k2, "k2", "k5", &key(5)), endorse(&k4, "k4", "k2", &k2)], 6).unwrap();
        let t = rt.identity().unwrap().trust.unwrap();
        assert_eq!(t.keys.iter().map(|k| k.kid.as_str()).collect::<Vec<_>>(), vec!["k4"]);

        // 6. Pending operations are untouched by trust changes.
        assert_eq!(rt.pending().unwrap().len(), pending_before);
        let _ = std::fs::remove_dir_all(d);
    }

    #[test]
    fn a_device_that_missed_updates_catches_up_in_order_and_stops_at_a_gap() {
        let d = dir("trust-catchup");
        let rt = Runtime::new(d.clone()).unwrap();
        let dk = rt.device_public_key().unwrap();
        let (k1, k2, k3, recovery) = (key(11), key(12), key(13), key(19));
        let pinned = Trust { instance_id: "inst".into(), keys: vec![TrustKey { kid: "k1".into(), public_key: pk(&k1), endorsed_by: None }], recovery_key: Some(pk(&recovery)), trust_version: 1, min_grant_serial: 0, retired: vec![] };
        rt.install_grant(&grant(&k1, "k1", &dk, 1), "dev1", "co1", Some(pinned), &[], &[], 1).unwrap();
        // Offline for two updates: rotation to k2 (by k1), then retirement of k1 keeping k2. Delivered out of order.
        let u2 = update(&k1, json!({ "trustVersion": 2, "action": "ROTATE", "signedBy": "k1", "addKeys": [{ "kid": "k2", "publicKey": pk(&k2) }], "retireKids": [], "minGrantSerial": 0 }));
        let u3 = update(&recovery, json!({ "trustVersion": 3, "action": "RETIRE", "retireKids": ["k1"], "keepKids": ["k2"], "addKeys": [], "minGrantSerial": 0 }));
        rt.install_grant(&grant(&k2, "k2", &dk, 2), "dev1", "co1", None, &[u3, u2], &[], 2).unwrap();
        let t = rt.identity().unwrap().trust.unwrap();
        assert_eq!((t.trust_version, t.keys.len(), t.retired.len()), (3, 1, 1));
        // A gap (v5 without v4) is not applied: the grant signed by the key it would add is refused.
        let u5 = update(&recovery, json!({ "trustVersion": 5, "action": "ROTATE", "addKeys": [{ "kid": "k3", "publicKey": pk(&k3) }], "retireKids": [], "minGrantSerial": 0 }));
        assert_eq!(rt.install_grant(&grant(&k3, "k3", &dk, 3), "dev1", "co1", None, &[u5], &[], 3).unwrap_err(), "UNKNOWN_KEY");
        assert_eq!(rt.identity().unwrap().trust.unwrap().trust_version, 3);
        let _ = std::fs::remove_dir_all(d);
    }
}

/// D1: the sync destination lives in the sealed identity: it survives a restart (a new Runtime on the same directory),
/// an empty request uses it, another address is refused, and adoption never replaces a stored one.
#[test]
fn instance_url_is_kept_and_never_changes_silently() {
    let d = dir("instance-url");
    let rt = Runtime::new(d.clone()).unwrap();
    assert_eq!(rt.resolve_base("").unwrap_err(), "INSTANCE_URL_MISSING");
    assert_eq!(rt.resolve_base("https://a.example/").unwrap(), "https://a.example", "a device without one may try an address");
    rt.set_instance_url("https://a.example/", true).unwrap();
    rt.set_instance_url("https://b.example", true).unwrap();
    drop(rt);
    let rt = Runtime::new(d.clone()).unwrap();
    assert_eq!(rt.resolve_base("").unwrap(), "https://a.example", "kept across a restart; adoption did not replace it");
    assert_eq!(rt.resolve_base("https://a.example/").unwrap(), "https://a.example");
    assert_eq!(rt.resolve_base("https://b.example").unwrap_err(), "INSTANCE_MISMATCH");
    rt.set_instance_url("https://a2.example", false).unwrap(); // re-provisioning (credentials, same instance) may move it
    assert_eq!(rt.resolve_base("").unwrap(), "https://a2.example");
    assert_eq!(rt.status(1).unwrap()["instanceUrl"], "https://a2.example");
}
