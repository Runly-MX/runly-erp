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
}
