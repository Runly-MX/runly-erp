//! Offline grant verification and local decisions. Same contract as packages/local-identity (JS); the
//! golden vectors in tests/vectors.json are produced by the JS issuer and must verify here.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use ring::signature::{UnparsedPublicKey, ED25519};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::num::NonZeroU32;

pub const GRANT_VERSION: &str = "runly.offline-grant/v1";
pub const ENDORSEMENT_VERSION: &str = "runly.offline-key-endorsement/v1";
pub const PIN_ITERATIONS: u32 = 210_000;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct TrustKey {
    pub kid: String,
    #[serde(rename = "publicKey")]
    pub public_key: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Trust {
    #[serde(rename = "instanceId")]
    pub instance_id: String,
    pub keys: Vec<TrustKey>,
}

pub fn b64d(s: &str) -> Result<Vec<u8>, &'static str> {
    B64.decode(s.trim_end_matches('=')).map_err(|_| "MALFORMED")
}
pub fn b64e(b: &[u8]) -> String {
    B64.encode(b)
}
fn num(c: &Value, k: &str) -> Option<i64> {
    c.get(k).and_then(|v| v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)))
}
fn text<'a>(c: &'a Value, k: &str) -> Option<&'a str> {
    c.get(k).and_then(Value::as_str)
}

pub fn provision_message(instance_id: &str, company_id: &str, app_id: &str, request_id: &str, device_key: &str) -> String {
    ["runly.offline-provision/v1", instance_id, company_id, app_id, request_id, device_key].join("|")
}
pub fn renew_message(instance_id: &str, device_id: &str, serial: i64, timestamp: i64) -> String {
    format!("runly.offline-renew/v1|{instance_id}|{device_id}|{serial}|{timestamp}")
}

/// Claims of a token, only after one trusted key verified its signature.
pub fn decode_verified(token: &str, keys: &[TrustKey]) -> Result<Value, &'static str> {
    let mut parts = token.split('.');
    let (payload, sig) = match (parts.next(), parts.next(), parts.next()) {
        (Some(p), Some(s), None) if !p.is_empty() && !s.is_empty() => (p, s),
        _ => return Err("MALFORMED"),
    };
    let claims: Value = serde_json::from_slice(&b64d(payload)?).map_err(|_| "MALFORMED")?;
    let kid = claims.pointer("/iss/kid").and_then(Value::as_str).ok_or("UNKNOWN_KEY")?;
    let key = keys.iter().find(|k| k.kid == kid).ok_or("UNKNOWN_KEY")?;
    UnparsedPublicKey::new(&ED25519, b64d(&key.public_key)?)
        .verify(payload.as_bytes(), &b64d(sig)?)
        .map_err(|_| "BAD_SIGNATURE")?;
    Ok(claims)
}

pub struct Expect<'a> {
    pub device_id: &'a str,
    pub device_key: &'a str,
    pub company_id: Option<&'a str>,
    pub app_id: &'a str,
    pub highest_serial: i64,
}

pub fn verify_grant(token: &str, trust: &Trust, e: &Expect) -> Result<Value, &'static str> {
    let c = decode_verified(token, &trust.keys)?;
    if text(&c, "v") != Some(GRANT_VERSION) {
        return Err("WRONG_VERSION");
    }
    let inst = Some(trust.instance_id.as_str());
    if text(&c, "instanceId") != inst || c.pointer("/iss/instanceId").and_then(Value::as_str) != inst {
        return Err("WRONG_INSTANCE");
    }
    if text(&c, "deviceId") != Some(e.device_id) || text(&c, "deviceKey") != Some(e.device_key) {
        return Err("WRONG_DEVICE");
    }
    if let Some(company) = e.company_id {
        if text(&c, "companyId") != Some(company) {
            return Err("WRONG_COMPANY");
        }
    }
    if text(&c, "appId") != Some(e.app_id) {
        return Err("WRONG_APP");
    }
    let serial = num(&c, "serial").ok_or("MALFORMED")?;
    if serial < e.highest_serial {
        return Err("ROLLBACK");
    }
    match (num(&c, "iat"), num(&c, "exp")) {
        (Some(iat), Some(exp)) if exp > iat => Ok(c),
        _ => Err("MALFORMED"),
    }
}

/// A new instance key enters the trust set only when a key already trusted endorsed it.
pub fn accept_endorsement(token: &str, trust: &Trust) -> Result<Trust, &'static str> {
    let c = decode_verified(token, &trust.keys)?;
    let kid = c.pointer("/key/kid").and_then(Value::as_str);
    let pk = c.pointer("/key/publicKey").and_then(Value::as_str);
    match (text(&c, "v"), text(&c, "instanceId"), kid, pk) {
        (Some(ENDORSEMENT_VERSION), Some(inst), Some(kid), Some(pk)) if inst == trust.instance_id => {
            let mut next = trust.clone();
            if !next.keys.iter().any(|k| k.kid == kid) {
                next.keys.push(TrustKey { kid: kid.into(), public_key: pk.into() });
            }
            Ok(next)
        }
        _ => Err("MALFORMED"),
    }
}

fn find_user<'a>(c: &'a Value, user: &str) -> Option<&'a Value> {
    c.get("users")?.as_array()?.iter().find(|u| text(u, "userId") == Some(user))
}
pub fn has_cap(c: &Value, user: &str, cap: &str) -> bool {
    let listed = |v: Option<&Value>| v.and_then(Value::as_array).map_or(false, |a| a.iter().any(|x| x.as_str() == Some(cap)));
    listed(c.get("capabilities")) && listed(find_user(c, user).and_then(|u| u.get("capabilities")))
}

/// Clock floor: a clock set back past the latest time seen blocks new operations.
pub fn clock_rollback(high_water: i64, now: i64, skew: i64) -> bool {
    now + skew < high_water
}

/// intent: create | read | sync | recover. Same rules as decide() in packages/local-identity/src/policy.js.
pub fn decide(c: Option<&Value>, revoked: bool, now: i64, high_water: i64, user: Option<&str>, cap: &str, intent: &str) -> (bool, &'static str) {
    if intent == "sync" {
        return (true, "SYNC_ALWAYS");
    }
    let c = match c {
        Some(c) => c,
        None => return (false, "NOT_PROVISIONED"),
    };
    let has = |cap: &str| user.map_or(false, |u| has_cap(c, u, cap));
    if revoked {
        return (intent == "recover" && has("device.recover"), "REVOKED");
    }
    let skew = num(c, "maxClockSkewMs").unwrap_or(600_000);
    let iat = num(c, "iat").unwrap_or(0);
    if clock_rollback(high_water.max(iat), now, skew) {
        return (intent == "recover" && has("device.recover"), "CLOCK_ROLLBACK");
    }
    if now + skew < num(c, "nbf").unwrap_or(iat) {
        return (false, "NOT_YET_VALID");
    }
    let u = match user.and_then(|u| find_user(c, u)) {
        Some(u) => u,
        None => return (false, "UNKNOWN_USER"),
    };
    if intent == "recover" {
        return (has("device.recover"), "RECOVER");
    }
    if !has(cap) {
        return (false, "CAPABILITY_DENIED");
    }
    let exp = num(c, "exp").unwrap_or(0);
    if intent == "read" {
        let grace = num(c, "readGraceMs").unwrap_or(0);
        return if now < exp + grace { (true, if now < exp { "VALID" } else { "READ_GRACE" }) } else { (false, "EXPIRED") };
    }
    if now >= exp {
        return (false, "EXPIRED");
    }
    if let Some(user_exp) = num(u, "exp") {
        if now >= user_exp {
            return (false, "OPERATOR_EXPIRED");
        }
    }
    (true, "VALID")
}

// ---- operator PIN -------------------------------------------------------------------------------------

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct Attempts {
    pub failures: u32,
    #[serde(rename = "lockedUntil")]
    pub locked_until: i64,
}

pub fn lock_duration(failures: u32) -> i64 {
    if failures < 5 {
        0
    } else {
        (60_000i64 << (failures - 5).min(20)).min(86_400_000)
    }
}
/// Counted as a failure before the PIN is checked; the caller persists the result first.
pub fn begin_attempt(s: &Attempts, now: i64) -> Result<Attempts, i64> {
    if now < s.locked_until {
        return Err(s.locked_until);
    }
    let failures = s.failures + 1;
    Ok(Attempts { failures, locked_until: now + lock_duration(failures) })
}

pub fn valid_pin(pin: &str) -> bool {
    let b = pin.as_bytes();
    (6..=12).contains(&b.len()) && b.iter().all(u8::is_ascii_digit) && !b.iter().all(|c| *c == b[0])
}

/// PBKDF2-SHA256 of the PIN, then HMAC with a device-bound pepper sealed by the OS: a copied credential
/// file cannot be brute-forced elsewhere without the pepper.
pub fn pin_verifier(pin: &str, salt: &[u8], iterations: u32, pepper: &[u8]) -> Vec<u8> {
    let mut dk = [0u8; 32];
    ring::pbkdf2::derive(ring::pbkdf2::PBKDF2_HMAC_SHA256, NonZeroU32::new(iterations.max(1)).unwrap(), salt, pin.as_bytes(), &mut dk);
    ring::hmac::sign(&ring::hmac::Key::new(ring::hmac::HMAC_SHA256, pepper), &dk).as_ref().to_vec()
}
pub fn pin_matches(pin: &str, salt: &[u8], iterations: u32, pepper: &[u8], expected: &[u8]) -> bool {
    let mut dk = [0u8; 32];
    ring::pbkdf2::derive(ring::pbkdf2::PBKDF2_HMAC_SHA256, NonZeroU32::new(iterations.max(1)).unwrap(), salt, pin.as_bytes(), &mut dk);
    ring::hmac::verify(&ring::hmac::Key::new(ring::hmac::HMAC_SHA256, pepper), &dk, expected).is_ok()
}
