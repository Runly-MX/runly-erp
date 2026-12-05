//! Field sealing (AES-256-GCM) and the journal MAC. Keys derive from one master secret held in the vault
//! (HKDF-SHA256, one label per use), so a copy of the database file alone reveals no payload.
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use ring::hkdf::{Salt, HKDF_SHA256};
use ring::hmac;
use ring::rand::{SecureRandom, SystemRandom};

const FORMAT: u8 = 1;

pub struct Keys {
    enc: LessSafeKey,
    pub mac: hmac::Key,
}

struct Len(usize);
impl ring::hkdf::KeyType for Len {
    fn len(&self) -> usize { self.0 }
}
fn derive(master: &[u8], label: &str) -> Result<Vec<u8>, String> {
    let salt = Salt::new(HKDF_SHA256, b"runly.local-runtime.store/v1");
    let mut out = vec![0u8; 32];
    salt.extract(master).expand(&[label.as_bytes()], Len(32)).map_err(|_| "KDF_FAILED")?.fill(&mut out).map_err(|_| "KDF_FAILED")?;
    Ok(out)
}

impl Keys {
    pub fn derive(master: &[u8]) -> Result<Keys, String> {
        if master.len() < 32 {
            return Err("MASTER_KEY_INVALID".into());
        }
        let enc = UnboundKey::new(&AES_256_GCM, &derive(master, "field-encryption")?).map_err(|_| "KDF_FAILED")?;
        Ok(Keys { enc: LessSafeKey::new(enc), mac: hmac::Key::new(hmac::HMAC_SHA256, &derive(master, "journal-mac")?) })
    }

    /// `aad` binds the ciphertext to its row (table|company|id): a payload moved to another row fails to open.
    pub fn seal(&self, aad: &str, plain: &[u8]) -> Result<Vec<u8>, String> {
        let mut nonce = [0u8; 12];
        SystemRandom::new().fill(&mut nonce).map_err(|_| "RNG_FAILED")?;
        let mut buf = plain.to_vec();
        self.enc.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(aad.as_bytes()), &mut buf).map_err(|_| "SEAL_FAILED")?;
        let mut out = vec![FORMAT];
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&buf);
        Ok(out)
    }

    pub fn open(&self, aad: &str, sealed: &[u8]) -> Result<Vec<u8>, String> {
        if sealed.len() < 1 + 12 + 16 || sealed[0] != FORMAT {
            return Err("FIELD_INVALID".into());
        }
        let mut nonce = [0u8; 12];
        nonce.copy_from_slice(&sealed[1..13]);
        let mut buf = sealed[13..].to_vec();
        let plain = self.enc.open_in_place(Nonce::assume_unique_for_key(nonce), Aad::from(aad.as_bytes()), &mut buf).map_err(|_| "FIELD_TAMPERED")?;
        Ok(plain.to_vec())
    }

    pub fn mac_b64(&self, data: &[u8]) -> String {
        crate::identity::b64e(hmac::sign(&self.mac, data).as_ref())
    }
}
