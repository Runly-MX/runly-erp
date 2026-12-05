//! Local runtime state: device key, pinned trust, grant, operator credentials and lockouts, a synthetic local
//! resource and pending operations. Every file is sealed separately (vault.rs) with its own purpose; the audit
//! log is an HMAC chain keyed by a sealed secret. Functions take `now` so tests control the clock.
use crate::identity::{self, Attempts, Expect, Trust};
use crate::vault;
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;

pub const APP_ID: &str = "runly.prototype";

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Credential {
    pub salt: String,
    pub verifier: String,
    pub iterations: u32,
    #[serde(rename = "enrolledAt")]
    pub enrolled_at: i64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Identity {
    #[serde(rename = "deviceId")]
    pub device_id: Option<String>,
    #[serde(rename = "companyId")]
    pub company_id: Option<String>,
    pub trust: Option<Trust>,
    pub grant: Option<String>,
    #[serde(rename = "highestSerial")]
    pub highest_serial: i64,
    #[serde(rename = "highWater")]
    pub high_water: i64,
    pub revoked: bool,
    pub credentials: BTreeMap<String, Credential>,
    /// PIN attempts live with the grant: deleting them means deleting the device identity (admin re-provision).
    #[serde(default)]
    pub attempts: BTreeMap<String, Attempts>,
}

pub struct Session {
    pub user_id: String,
}

pub struct Runtime {
    dir: PathBuf,
    pub session: Option<Session>,
}

fn purpose(name: &str) -> String {
    format!("runly.local-runtime/{APP_ID}/{name}/v1")
}
fn random(n: usize) -> Result<Vec<u8>, String> {
    let mut b = vec![0u8; n];
    SystemRandom::new().fill(&mut b).map_err(|_| "RNG_FAILED")?;
    Ok(b)
}
pub fn uuid_v4() -> Result<String, String> {
    let mut b = random(16)?;
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    Ok(format!("{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32]))
}

impl Runtime {
    pub fn new(dir: PathBuf) -> Result<Self, String> {
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(Runtime { dir, session: None })
    }

    // ---- sealed files -------------------------------------------------------------------------------
    fn read(&self, name: &str) -> Result<Option<Vec<u8>>, String> {
        match fs::read(self.dir.join(name)) {
            Ok(bytes) => vault::open(&purpose(name), &bytes).map(Some),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }
    fn write(&self, name: &str, data: &[u8]) -> Result<(), String> {
        let sealed = vault::seal(&purpose(name), data)?;
        let tmp = self.dir.join(format!("{name}.tmp"));
        fs::write(&tmp, sealed).map_err(|e| e.to_string())?;
        fs::rename(&tmp, self.dir.join(name)).map_err(|e| e.to_string())
    }
    fn read_json<T: DeserializeOwned + Default>(&self, name: &str) -> Result<T, String> {
        match self.read(name)? {
            Some(b) => serde_json::from_slice(&b).map_err(|e| e.to_string()),
            None => Ok(T::default()),
        }
    }
    fn write_json<T: Serialize>(&self, name: &str, v: &T) -> Result<(), String> {
        self.write(name, &serde_json::to_vec(v).map_err(|e| e.to_string())?)
    }
    fn remove(&self, name: &str) {
        let _ = fs::remove_file(self.dir.join(name));
    }
    fn secret(&self, name: &str) -> Result<Vec<u8>, String> {
        if let Some(s) = self.read(name)? {
            return Ok(s);
        }
        let s = random(32)?;
        self.write(name, &s)?;
        Ok(s)
    }

    pub fn identity(&self) -> Result<Identity, String> {
        self.read_json("identity.json")
    }
    fn save_identity(&self, id: &Identity) -> Result<(), String> {
        self.write_json("identity.json", id)
    }

    /// Device key pair, created once and kept sealed. Only fixed-format messages are ever signed with it.
    fn device_key(&self) -> Result<Ed25519KeyPair, String> {
        let pkcs8 = match self.read("device.key")? {
            Some(p) => p,
            None => {
                let doc = Ed25519KeyPair::generate_pkcs8(&SystemRandom::new()).map_err(|_| "KEYGEN_FAILED")?;
                self.write("device.key", doc.as_ref())?;
                doc.as_ref().to_vec()
            }
        };
        Ed25519KeyPair::from_pkcs8(&pkcs8).map_err(|_| "DEVICE_KEY_INVALID".into())
    }
    /// A revoked key is never provisioned again: re-provisioning after revocation starts with a new key.
    pub fn discard_device_key(&self) {
        self.remove("device.key");
    }
    /// Same request id until a provisioning answer is installed, so a lost answer is retried, not duplicated.
    pub fn provision_request(&self) -> Result<String, String> {
        if let Some(b) = self.read("provision-request")? {
            return String::from_utf8(b).map_err(|e| e.to_string());
        }
        let id = uuid_v4()?;
        self.write("provision-request", id.as_bytes())?;
        Ok(id)
    }
    pub fn clear_provision_request(&self) {
        self.remove("provision-request");
    }
    pub fn device_public_key(&self) -> Result<String, String> {
        Ok(identity::b64e(self.device_key()?.public_key().as_ref()))
    }
    pub fn sign_provision(&self, instance_id: &str, company_id: &str, request_id: &str) -> Result<String, String> {
        let k = self.device_key()?;
        let msg = identity::provision_message(instance_id, company_id, APP_ID, request_id, &identity::b64e(k.public_key().as_ref()));
        Ok(identity::b64e(k.sign(msg.as_bytes()).as_ref()))
    }
    pub fn sign_renew(&self, instance_id: &str, device_id: &str, serial: i64, timestamp: i64) -> Result<String, String> {
        let msg = identity::renew_message(instance_id, device_id, serial, timestamp);
        Ok(identity::b64e(self.device_key()?.sign(msg.as_bytes()).as_ref()))
    }

    // ---- audit (tamper-evident chain) ---------------------------------------------------------------
    pub fn audit(&self, now: i64, event: &str, user: Option<&str>) -> Result<(), String> {
        let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &self.secret("audit.key")?);
        let path = self.dir.join("audit.log");
        let prev = fs::read_to_string(&path).ok().and_then(|t| t.lines().last().and_then(|l| serde_json::from_str::<Value>(l).ok()))
            .and_then(|v| v.get("mac").and_then(Value::as_str).map(String::from)).unwrap_or_default();
        let entry = json!({ "at": now, "event": event, "user": user });
        let mac = identity::b64e(ring::hmac::sign(&key, format!("{prev}{entry}").as_bytes()).as_ref());
        let mut f = fs::OpenOptions::new().create(true).append(true).open(path).map_err(|e| e.to_string())?;
        writeln!(f, "{}", json!({ "at": now, "event": event, "user": user, "mac": mac })).map_err(|e| e.to_string())
    }
    pub fn audit_chain_valid(&self) -> Result<bool, String> {
        let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &self.secret("audit.key")?);
        let mut prev = String::new();
        for line in fs::read_to_string(self.dir.join("audit.log")).unwrap_or_default().lines() {
            let v: Value = serde_json::from_str(line).map_err(|e| e.to_string())?;
            let entry = json!({ "at": v["at"], "event": v["event"], "user": v["user"] });
            let mac = v["mac"].as_str().unwrap_or_default().to_string();
            let expected = identity::b64d(&mac).map_err(String::from)?;
            if ring::hmac::verify(&key, format!("{prev}{entry}").as_bytes(), &expected).is_err() {
                return Ok(false);
            }
            prev = mac;
        }
        Ok(true)
    }

    // ---- clock and grant ----------------------------------------------------------------------------
    /// Moves the clock floor forward. Called on every command.
    pub fn observe(&self, now: i64) -> Result<Identity, String> {
        let mut id = self.identity()?;
        if now > id.high_water {
            id.high_water = now;
            self.save_identity(&id)?;
        }
        Ok(id)
    }

    pub fn claims(&self, id: &Identity) -> Option<Value> {
        let (token, trust, device_id) = (id.grant.as_ref()?, id.trust.as_ref()?, id.device_id.as_ref()?);
        let key = self.device_public_key().ok()?;
        identity::verify_grant(token, trust, &Expect { device_id, device_key: &key, company_id: id.company_id.as_deref(), app_id: APP_ID, highest_serial: id.highest_serial }).ok()
    }

    /// Verifies and installs a grant (provisioning or renewal). Endorsements extend the pinned trust first.
    pub fn install_grant(&self, token: &str, device_id: &str, company_id: &str, trust: Option<Trust>, endorsements: &[String], server_time: i64) -> Result<Value, String> {
        let mut id = self.identity()?;
        let mut pinned = match (id.trust.clone(), trust) {
            (Some(t), _) => t, // never replaced by what a server says later: only extended by endorsements
            (None, Some(t)) => t,
            (None, None) => return Err("NO_TRUST".into()),
        };
        for e in endorsements {
            if let Ok(next) = identity::accept_endorsement(e, &pinned) {
                pinned = next;
            }
        }
        let key = self.device_public_key()?;
        // Serials count per device: a re-provisioned device (new key, new id) starts again.
        let floor = if id.device_id.as_deref() == Some(device_id) { id.highest_serial } else { 0 };
        let claims = identity::verify_grant(token, &pinned, &Expect { device_id, device_key: &key, company_id: Some(company_id), app_id: APP_ID, highest_serial: floor })
            .map_err(String::from)?;
        id.device_id = Some(device_id.into());
        id.company_id = Some(company_id.into());
        id.trust = Some(pinned);
        id.grant = Some(token.into());
        id.highest_serial = claims["serial"].as_i64().unwrap_or(0);
        // The signed issue time is the instance's clock: a floor raised by a clock that jumped forward resets here.
        id.high_water = claims["iat"].as_i64().unwrap_or(server_time);
        id.revoked = false;
        self.save_identity(&id)?;
        if self.read("data.json")?.is_none() {
            self.write_json("data.json", &json!([{ "sku": "SYN-001", "name": "Producto sintetico 1", "price": 10 }, { "sku": "SYN-002", "name": "Producto sintetico 2", "price": 25 }]))?;
        }
        Ok(claims)
    }

    /// Revoked at reconnect: grant, credentials and downloaded data are removed; pending operations stay.
    pub fn apply_revocation(&mut self, now: i64) -> Result<(), String> {
        let mut id = self.identity()?;
        id.revoked = true;
        id.grant = None;
        id.credentials.clear();
        self.save_identity(&id)?;
        self.remove("data.json");
        self.session = None;
        self.audit(now, "revoked", None)
    }

    // ---- operators ----------------------------------------------------------------------------------
    pub fn enroll(&self, user_id: &str, pin: &str, now: i64) -> Result<(), String> {
        if !identity::valid_pin(pin) {
            return Err("PIN_FORMAT".into());
        }
        let mut id = self.identity()?;
        let claims = self.claims(&id).ok_or("NOT_PROVISIONED")?;
        let listed = claims["users"].as_array().map_or(false, |u| u.iter().any(|x| x["userId"].as_str() == Some(user_id)));
        if !listed {
            return Err("UNKNOWN_USER".into());
        }
        let salt = random(16)?;
        let verifier = identity::pin_verifier(pin, &salt, identity::PIN_ITERATIONS, &self.secret("pepper.key")?);
        id.credentials.insert(user_id.into(), Credential { salt: identity::b64e(&salt), verifier: identity::b64e(&verifier), iterations: identity::PIN_ITERATIONS, enrolled_at: now });
        self.save_identity(&id)?;
        self.audit(now, "pin-enrolled", Some(user_id))
    }

    pub fn login(&mut self, user_id: &str, pin: &str, now: i64) -> Result<Value, String> {
        let mut id = self.observe(now)?;
        let cred = id.credentials.get(user_id).cloned().ok_or("NOT_ENROLLED")?;
        let current = id.attempts.get(user_id).cloned().unwrap_or_default();
        let pending = match identity::begin_attempt(&current, now) {
            Ok(p) => p,
            Err(retry_at) => return Ok(json!({ "ok": false, "reason": "LOCKED", "retryAt": retry_at })),
        };
        id.attempts.insert(user_id.into(), pending.clone());
        self.save_identity(&id)?; // persisted before checking: a kill here keeps the count
        let ok = identity::pin_matches(pin, &identity::b64d(&cred.salt).map_err(String::from)?, cred.iterations, &self.secret("pepper.key")?, &identity::b64d(&cred.verifier).map_err(String::from)?);
        if ok {
            id.attempts.insert(user_id.into(), Attempts::default());
            self.save_identity(&id)?;
            self.session = Some(Session { user_id: user_id.into() });
        }
        self.audit(now, if ok { "login" } else { "login-failed" }, Some(user_id))?;
        Ok(if ok { json!({ "ok": true }) } else { json!({ "ok": false, "reason": if pending.locked_until > now { "LOCKED" } else { "BAD_PIN" }, "retryAt": pending.locked_until }) })
    }

    pub fn authorize(&self, capability: &str, intent: &str, now: i64) -> Result<(bool, &'static str), String> {
        let id = self.observe(now)?;
        let user = self.session.as_ref().map(|s| s.user_id.as_str());
        if user.is_none() && intent != "sync" {
            return Ok((false, "NO_OPERATOR"));
        }
        let claims = self.claims(&id);
        if claims.is_none() && id.revoked {
            // A revoked device keeps no grant; recovery needs a supervisor who was enrolled before.
            return Ok((false, "REVOKED"));
        }
        Ok(identity::decide(claims.as_ref(), id.revoked, now, id.high_water, user, capability, intent))
    }

    pub fn catalog(&self, now: i64) -> Result<Value, String> {
        match self.authorize("prototype.catalog.read", "read", now)? {
            (true, reason) => Ok(json!({ "ok": true, "reason": reason, "items": self.read_json::<Value>("data.json")? })),
            (false, reason) => Ok(json!({ "ok": false, "reason": reason })),
        }
    }

    pub fn create_note(&self, text: &str, now: i64) -> Result<Value, String> {
        let (allow, reason) = self.authorize("prototype.note.create", "create", now)?;
        if !allow {
            return Ok(json!({ "ok": false, "reason": reason }));
        }
        let mut queue: Vec<Value> = self.read_json("queue.json")?;
        let user = self.session.as_ref().map(|s| s.user_id.clone());
        queue.push(json!({ "id": uuid_v4()?, "text": text.chars().take(200).collect::<String>(), "user": user, "at": now }));
        self.write_json("queue.json", &queue)?;
        self.audit(now, "note-created", user.as_deref())?;
        Ok(json!({ "ok": true, "pending": queue.len() }))
    }

    pub fn pending(&self) -> Result<Vec<Value>, String> {
        self.read_json("queue.json")
    }

    pub fn status(&self, now: i64) -> Result<Value, String> {
        let id = self.observe(now)?;
        let claims = self.claims(&id);
        let rollback = claims.as_ref().map_or(false, |c| identity::clock_rollback(id.high_water.max(c["iat"].as_i64().unwrap_or(0)), now, c["maxClockSkewMs"].as_i64().unwrap_or(600_000)));
        Ok(json!({
            "appId": APP_ID,
            "protectedStorage": vault::BACKEND,
            "provisioned": claims.is_some(),
            "revoked": id.revoked,
            "deviceId": id.device_id,
            "companyId": id.company_id,
            "instanceId": id.trust.as_ref().map(|t| t.instance_id.clone()),
            "clockRollback": rollback,
            "grant": claims.as_ref().map(|c| json!({
                "serial": c["serial"], "iat": c["iat"], "exp": c["exp"], "capabilities": c["capabilities"],
                "users": c["users"].as_array().map(|u| u.iter().map(|x| json!({ "userId": x["userId"], "name": x["name"], "capabilities": x["capabilities"], "enrolled": id.credentials.contains_key(x["userId"].as_str().unwrap_or("")) })).collect::<Vec<_>>()),
            })),
            "operator": self.session.as_ref().map(|s| s.user_id.clone()),
            "pending": self.pending()?.len(),
            "auditIntact": self.audit_chain_valid()?,
        }))
    }
}
