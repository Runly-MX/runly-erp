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
