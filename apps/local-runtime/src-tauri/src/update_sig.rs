//! Update validation: a release manifest is accepted only if its Ed25519 signature verifies against the pinned
//! update key and the installer bytes hash to the manifest's SHA-256. No download, install or key lives here; the
//! production private key is held by the owner outside the repository and tests use throwaway keys only.
use serde_json::Value;

fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

pub fn sha256_hex(bytes: &[u8]) -> String { hex(ring::digest::digest(&ring::digest::SHA256, bytes).as_ref()) }

/// Returns the manifest when signature and installer hash both hold; the error never says which secret was wrong.
pub fn verify_release(manifest: &str, signature_b64: &str, public_key_b64: &str, installer: &[u8]) -> Result<Value, String> {
    if !crate::identity::verify_with(public_key_b64, manifest, signature_b64) { return Err("UPDATE_SIGNATURE_INVALID".into()); }
    let m: Value = serde_json::from_str(manifest).map_err(|_| "UPDATE_MANIFEST_INVALID".to_string())?;
    let want = m["sha256"].as_str().ok_or("UPDATE_MANIFEST_INVALID")?;
    if !want.eq_ignore_ascii_case(&sha256_hex(installer)) { return Err("UPDATE_HASH_MISMATCH".into()); }
    Ok(m)
}

/// Production key: the owner pins the public half here (or in a signed config) before shipping updates. Empty = every
/// update is refused, never accepted unsigned. Labs may inject a throwaway key through the environment.
pub const UPDATE_PUBLIC_KEY: &str = "";

pub fn pinned_key() -> String {
    if crate::net::LAB_OVERRIDES { if let Ok(k) = std::env::var("RUNLY_LR_UPDATE_PUBKEY") { return k; } }
    UPDATE_PUBLIC_KEY.to_string()
}

fn parts(v: &str) -> (Vec<u64>, Option<String>) {
    let (core, pre) = match v.split_once('-') { Some((c, p)) => (c, Some(p.to_string())), None => (v, None) };
    (core.split('.').map(|x| x.parse().unwrap_or(0)).collect(), pre)
}
/// True when `new` is strictly newer than `cur` (a release without a pre-release tag beats the same tag; rc.10 beats rc.2).
pub fn is_newer(new: &str, cur: &str) -> bool {
    let (a, ap) = parts(new); let (b, bp) = parts(cur);
    if a != b { return a > b; }
    match (ap, bp) {
        (None, None) => false, (None, Some(_)) => true, (Some(_), None) => false,
        (Some(x), Some(y)) => { let n = |s: &str| s.split('.').map(|t| t.parse::<u64>().map(|v| (1, v, String::new())).unwrap_or((0, 0, t.to_string()))).collect::<Vec<_>>(); n(&x) > n(&y) }
    }
}

/// Everything that must hold before an installer may run: signed manifest, matching installer bytes, this product, a strictly newer
/// version, and a data schema this build can still read. Nothing is executed here.
pub fn authorize(manifest: &str, signature: &str, key: &str, installer: &[u8], product: &str, current: &str, max_schema: i64) -> Result<Value, String> {
    if key.is_empty() { return Err("UPDATE_KEY_NOT_PINNED".into()); }
    let m = verify_release(manifest, signature, key, installer)?;
    if m["product"].as_str() != Some(product) { return Err("UPDATE_WRONG_PRODUCT".into()); }
    let v = m["version"].as_str().ok_or("UPDATE_MANIFEST_INVALID")?;
    if !is_newer(v, current) { return Err("UPDATE_NOT_NEWER".into()); }
    if m["minSchema"].as_i64().unwrap_or(0) > max_schema { return Err("UPDATE_SCHEMA_TOO_NEW".into()); }
    Ok(m)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};

    fn b64(b: &[u8]) -> String { crate::identity::b64e(b) }

    #[test]
    fn signed_release_verifies_and_tampering_is_rejected() {
        let rng = ring::rand::SystemRandom::new();
        let pkcs8 = Ed25519KeyPair::generate_pkcs8(&rng).unwrap(); // throwaway test key, never a commercial one
        let kp = Ed25519KeyPair::from_pkcs8(pkcs8.as_ref()).unwrap();
        let pubk = b64(kp.public_key().as_ref());
        let installer = b"installer-bytes";
        let manifest = format!("{{\"version\":\"0.10.0\",\"sha256\":\"{}\"}}", sha256_hex(installer));
        let sig = b64(kp.sign(manifest.as_bytes()).as_ref());
        assert!(verify_release(&manifest, &sig, &pubk, installer).is_ok());
        assert_eq!(verify_release(&manifest, &sig, &pubk, b"other").unwrap_err(), "UPDATE_HASH_MISMATCH");
        let forged = manifest.replace("0.10.0", "9.9.9");
        assert_eq!(verify_release(&forged, &sig, &pubk, installer).unwrap_err(), "UPDATE_SIGNATURE_INVALID");
        let other = Ed25519KeyPair::from_pkcs8(Ed25519KeyPair::generate_pkcs8(&rng).unwrap().as_ref()).unwrap();
        assert_eq!(verify_release(&manifest, &b64(other.sign(manifest.as_bytes()).as_ref()), &pubk, installer).unwrap_err(), "UPDATE_SIGNATURE_INVALID");
    }

    #[test]
    fn authorization_rejects_wrong_product_old_version_and_unpinned_key() {
        let rng = ring::rand::SystemRandom::new();
        let kp = Ed25519KeyPair::from_pkcs8(Ed25519KeyPair::generate_pkcs8(&rng).unwrap().as_ref()).unwrap();
        let pubk = b64(kp.public_key().as_ref());
        let inst = b"x";
        let mk = |product: &str, ver: &str, schema: i64| { let m = format!("{{\"product\":\"{product}\",\"version\":\"{ver}\",\"minSchema\":{schema},\"sha256\":\"{}\"}}", sha256_hex(inst)); let s = b64(kp.sign(m.as_bytes()).as_ref()); (m, s) };
        let (m, s) = mk("mx.runly.pos", "0.10.0-rc.3", 1);
        assert!(authorize(&m, &s, &pubk, inst, "mx.runly.pos", "0.10.0-rc.2", 5).is_ok());
        assert_eq!(authorize(&m, &s, "", inst, "mx.runly.pos", "0.10.0-rc.2", 5).unwrap_err(), "UPDATE_KEY_NOT_PINNED");
        assert_eq!(authorize(&m, &s, &pubk, inst, "mx.runly.pos.lab", "0.10.0-rc.2", 5).unwrap_err(), "UPDATE_WRONG_PRODUCT");
        assert_eq!(authorize(&m, &s, &pubk, inst, "mx.runly.pos", "0.10.0-rc.3", 5).unwrap_err(), "UPDATE_NOT_NEWER");
        let (m2, s2) = mk("mx.runly.pos", "0.9.0", 1);
        assert_eq!(authorize(&m2, &s2, &pubk, inst, "mx.runly.pos", "0.10.0-rc.2", 5).unwrap_err(), "UPDATE_NOT_NEWER");
        let (m3, s3) = mk("mx.runly.pos", "0.10.0", 9);
        assert_eq!(authorize(&m3, &s3, &pubk, inst, "mx.runly.pos", "0.10.0-rc.2", 5).unwrap_err(), "UPDATE_SCHEMA_TOO_NEW");
        assert!(is_newer("0.10.0-rc.10", "0.10.0-rc.2") && is_newer("0.10.0", "0.10.0-rc.9") && !is_newer("0.10.0-rc.1", "0.10.0"));
    }
}
