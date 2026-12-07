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
    /// Key that vouched for this one (endorsement or rotation). Retiring it retires this key too, unless kept.
    #[serde(rename = "endorsedBy", default, skip_serializing_if = "Option::is_none")]
    pub endorsed_by: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct Trust {
    #[serde(rename = "instanceId")]
    pub instance_id: String,
    pub keys: Vec<TrustKey>,
    /// Independent recovery authority pinned at provisioning (public key only; the private key is held offline).
    /// Legacy devices have none: a compromised signing key then requires re-provisioning.
    #[serde(rename = "recoveryKey", default, skip_serializing_if = "Option::is_none")]
    pub recovery_key: Option<String>,
    #[serde(rename = "trustVersion", default = "one")]
    pub trust_version: i64,
    #[serde(rename = "minGrantSerial", default)]
    pub min_grant_serial: i64,
    /// Retired keys: never authorise anything new; kept only to verify historical records.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub retired: Vec<TrustKey>,
}
fn one() -> i64 { 1 }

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
    if serial < trust.min_grant_serial {
        return Err("BELOW_TRUST_FLOOR"); // raised by the recovery authority with a retirement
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
            if trust.retired.iter().any(|k| k.kid == kid) {
                return Err("RETIRED_KEY");
            }
            let mut next = trust.clone();
            if !next.keys.iter().any(|k| k.kid == kid) {
                let by = c.pointer("/iss/kid").and_then(Value::as_str).map(String::from);
                next.keys.push(TrustKey { kid: kid.into(), public_key: pk.into(), endorsed_by: by });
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

// ---- Trust updates (F02-B): rotation and retirement of signing keys, mirrored from packages/local-identity/src/trust-recovery.js ----
pub fn trust_update_message(u: &Value) -> String {
    let list = |k: &str| -> Vec<String> { u[k].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default() };
    let mut retire = list("retireKids");
    retire.sort();
    let mut add: Vec<String> = u["addKeys"].as_array().map(|a| a.iter().map(|k| format!("{}:{}", k["kid"].as_str().unwrap_or(""), k["publicKey"].as_str().unwrap_or(""))).collect()).unwrap_or_default();
    add.sort();
    let mut keep = list("keepKids");
    keep.sort();
    ["runly.trust-update/v2", u["instanceId"].as_str().unwrap_or(""), &u["trustVersion"].as_i64().unwrap_or(0).to_string(), u["action"].as_str().unwrap_or(""), &retire.join(","), &add.join(","), &u["minGrantSerial"].as_i64().unwrap_or(0).to_string(), &keep.join(",")].join("|")
}
pub(crate) fn verify_with(public_key: &str, msg: &str, sig: &str) -> bool {
    match (b64d(public_key), b64d(sig)) { (Ok(k), Ok(sig)) => UnparsedPublicKey::new(&ED25519, k).verify(msg.as_bytes(), &sig).is_ok(), _ => false }
}
/// Next pinned trust, or why not. Retirement is authorised ONLY by the recovery authority: a compromised signing
/// key must not vouch for its own removal. Versions are strictly sequential (no rollback, no gaps).
pub fn apply_trust_update(state: &Trust, u: &Value) -> Result<Trust, &'static str> {
    let recovery = state.recovery_key.as_deref().ok_or("NO_RECOVERY_AUTHORITY")?;
    let action = u["action"].as_str().unwrap_or("");
    if action != "ROTATE" && action != "RETIRE" { return Err("BAD_ACTION"); }
    if u["instanceId"].as_str() != Some(state.instance_id.as_str()) { return Err("OTHER_INSTANCE"); }
    let version = u["trustVersion"].as_i64().ok_or("BAD_ACTION")?;
    if version <= state.trust_version { return Err("ROLLBACK"); }
    if version != state.trust_version + 1 { return Err("VERSION_GAP"); }
    let (msg, sig) = (trust_update_message(u), u["signature"].as_str().unwrap_or(""));
    let strs = |k: &str| -> Vec<String> { u[k].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default() };
    let (retire_kids, keep_kids) = (strs("retireKids"), strs("keepKids"));
    if action == "ROTATE" {
        let by_key = u["signedBy"].as_str().and_then(|kid| state.keys.iter().find(|k| k.kid == kid)).is_some_and(|k| verify_with(&k.public_key, &msg, sig));
        if !by_key && !verify_with(recovery, &msg, sig) { return Err("BAD_SIGNATURE"); }
        if !retire_kids.is_empty() || !keep_kids.is_empty() { return Err("ROTATE_CANNOT_RETIRE"); }
    } else if !verify_with(recovery, &msg, sig) {
        return Err("RECOVERY_SIGNATURE_REQUIRED");
    }
    let signer = u["signedBy"].as_str().filter(|kid| action == "ROTATE" && state.keys.iter().any(|k| k.kid == *kid)).map(String::from);
    let add: Vec<TrustKey> = u["addKeys"].as_array().map(|a| a.iter().filter_map(|k| Some(TrustKey { kid: k["kid"].as_str()?.into(), public_key: k["publicKey"].as_str()?.into(), endorsed_by: signer.clone() })).collect()).unwrap_or_default();
    if add.iter().any(|k| state.retired.iter().any(|r| r.kid == k.kid)) { return Err("RETIRED_KEY"); }
    let retire = cascade(&state.keys, &retire_kids, &keep_kids);
    let mut keys: Vec<TrustKey> = state.keys.iter().filter(|k| !retire.contains(&k.kid)).cloned().collect();
    let kept = keys.len();
    keys.extend(add.iter().cloned());
    let mut kids: Vec<&str> = keys.iter().map(|k| k.kid.as_str()).collect();
    kids.sort();
    kids.dedup();
    if kids.len() != keys.len() { return Err("DUPLICATE_KID"); }
    if keys.is_empty() { return Err("WOULD_LEAVE_NO_KEY"); }
    if action == "RETIRE" && add.is_empty() && kept == state.keys.len() { return Err("NOTHING_RETIRED"); }
    let mut retired = state.retired.clone();
    retired.extend(state.keys.iter().filter(|k| retire.contains(&k.kid)).cloned());
    Ok(Trust { instance_id: state.instance_id.clone(), keys, recovery_key: state.recovery_key.clone(), trust_version: version, min_grant_serial: state.min_grant_serial.max(u["minGrantSerial"].as_i64().unwrap_or(0)), retired })
}
/// Retired kids plus every key they endorsed, transitively, except the ones the recovery authority keeps.
pub fn cascade(keys: &[TrustKey], retire: &[String], keep: &[String]) -> Vec<String> {
    let mut out: Vec<String> = retire.to_vec();
    loop {
        let more: Vec<String> = keys.iter().filter(|k| !out.contains(&k.kid) && !keep.contains(&k.kid) && k.endorsed_by.as_ref().is_some_and(|b| out.contains(b))).map(|k| k.kid.clone()).collect();
        if more.is_empty() { return out; }
        out.extend(more);
    }
}
