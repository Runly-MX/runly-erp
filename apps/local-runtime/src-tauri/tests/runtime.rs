// Local state: PIN lockout survives a restart, sealed files resist swapping/tampering, audit chain is checked.
#![cfg(windows)]
use runly_local_runtime_lib::{identity, runtime::Runtime, vault};
use std::path::PathBuf;

fn dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("runly-lr-test-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}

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
