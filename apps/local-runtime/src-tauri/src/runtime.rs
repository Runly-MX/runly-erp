//! Local runtime state: device key, pinned trust, grant, operator credentials and lockouts, a synthetic local
//! resource and pending operations. Every file is sealed separately (vault.rs) with its own purpose; the audit
//! log is an HMAC chain keyed by a sealed secret. Functions take `now` so tests control the clock.
use crate::identity::{self, Attempts, Expect, Trust};
use crate::store::journal::Actor;
use crate::store::Store;
use crate::vault;
use ring::rand::{SecureRandom, SystemRandom};
use ring::signature::{Ed25519KeyPair, KeyPair};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;

/// One binary per app (each app has its own vault and data directory): `RUNLY_LR_APP_ID=runly.pos cargo build`
/// makes the POS preparation shell. Anything else is the diagnostic prototype.
pub const APP_ID: &str = match option_env!("RUNLY_LR_APP_ID") { Some(v) => v, None => "runly.prototype" };
/// Capability of this app for `name` ("catalog.read" -> "pos.catalog.read" or "prototype.catalog.read").
pub fn cap(name: &str) -> String { format!("{}.{name}", APP_ID.trim_start_matches("runly.")) }
pub const PREPARATION_ONLY: bool = !matches!(option_env!("RUNLY_LR_APP_ID"), None);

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
    /// F03-A: set when the device was provisioned by a Runly Edge. Every later call goes only to that base and
    /// only trusts the Edge CA pinned (by SHA-256 fingerprint) at provisioning.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edge: Option<EdgeLink>,
    /// D1: the central instance this device syncs with. Kept in the sealed identity so a forced kill or power loss
    /// that wipes WebView2 storage cannot leave a register selling without a sync destination.
    #[serde(default, rename = "instanceUrl", skip_serializing_if = "Option::is_none")]
    pub instance_url: Option<String>,
    /// People of the grant that the instance no longer lets in (deactivated, or without permission). It only takes away:
    /// the signed grant stays the limit. A new grant replaces the list.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub withdrawn: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct EdgeLink {
    pub base: String,
    #[serde(rename = "caFingerprint")]
    pub ca_fingerprint: String,
    #[serde(rename = "edgeId")]
    pub edge_id: String,
    pub name: Option<String>,
}

pub struct Session {
    pub user_id: String,
}

pub struct Runtime {
    dir: PathBuf,
    pub session: Option<Session>,
    /// Transactional store (F01-D). None means protected storage or the database could not be opened: the
    /// runtime stays up (identity still works) and every data command answers `storage_error`.
    pub store: Option<Store>,
    pub storage_error: Option<String>,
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
        let mut rt = Runtime { dir, session: None, store: None, storage_error: None };
        rt.open_store();
        rt.retire_previous_device_leases();
        Ok(rt)
    }

    /// Up to rc.6 a register linked again kept the previous device's folio ranges and every sale went to reconciliation.
    /// Repaired once per installation: ranges older than the last link are not this device's.
    fn retire_previous_device_leases(&mut self) {
        const DONE: &str = "lease_owner_checked";
        let linked = fs::read_to_string(self.dir.join("audit.log")).unwrap_or_default().lines().rev()
            .filter_map(|l| serde_json::from_str::<Value>(l).ok()).find(|v| v["event"].as_str().is_some_and(|e| e.starts_with("provisioned"))).and_then(|v| v["at"].as_i64());
        let Some(st) = self.store.as_mut() else { return };
        if !matches!(st.meta(DONE), Ok(None)) { return }
        let repaired = match linked {
            Some(at) => st.folio_retire_leases(at).and_then(|n| if n > 0 { st.folio_forget_requests() } else { Ok(()) }),
            None => Ok(()),
        };
        if repaired.is_ok() { let _ = st.set_meta(DONE, "1"); }
    }

    /// Fails closed: no master key (no protected storage) means no database, never a plain-text fallback.
    fn open_store(&mut self) {
        let opened = self.secret("db.master").and_then(|master| {
            let store = Store::open(&self.dir.join("store.db"), &master)?;
            store.lock_exclusive()?;
            Ok(store)
        });
        match opened {
            Ok(store) => {
                let _ = store.recover_in_flight(0);
                self.store = Some(store);
                if let Ok(id) = self.identity() { crate::store::EDGE_MODE.store(id.edge.is_some(), std::sync::atomic::Ordering::Relaxed); }
                // F03-D: a contingency (active or reconciling) survives a restart: the register keeps the autonomous engine.
                let active = self.store.as_ref().and_then(|s| s.meta("contingency").ok().flatten()).is_some();
                crate::store::CONTINGENCY.store(active, std::sync::atomic::Ordering::Relaxed);
                if let Err(e) = self.import_legacy_queue() {
                    self.storage_error = Some(format!("LEGACY_IMPORT_FAILED:{e}"));
                }
            }
            Err(e) => self.storage_error = Some(e),
        }
    }

    pub fn store_mut(&mut self) -> Result<&mut Store, String> {
        let err = self.storage_error.clone().unwrap_or_else(|| "STORAGE_UNAVAILABLE".into());
        self.store.as_mut().ok_or(err)
    }

    pub fn master_key(&self) -> Result<Vec<u8>, String> {
        self.secret("db.master")
    }

    /// F01-C kept pending notes in a sealed `queue.json`. They are real pending work: they move into the
    /// journal (same op ids) and only then is the old file set aside. Nothing is dropped.
    fn import_legacy_queue(&mut self) -> Result<(), String> {
        let Some(old) = self.read("queue.json")? else { return Ok(()) };
        let notes: Vec<Value> = serde_json::from_slice(&old).map_err(|e| e.to_string())?;
        let id = self.identity()?;
        if !notes.is_empty() && (id.device_id.is_none() || id.company_id.is_none() || id.trust.is_none()) {
            return Err("IDENTITY_MISSING".into());
        }
        for n in &notes {
            let actor = Actor { user_id: n["user"].as_str().unwrap_or("unknown").into(), device_id: id.device_id.clone().unwrap_or_default(), instance_id: id.trust.as_ref().map(|t| t.instance_id.clone()).unwrap_or_default(), company_id: id.company_id.clone().unwrap_or_default(), app_id: APP_ID.into(), grant_serial: id.highest_serial, clock_high_water: id.high_water };
            let op_id = n["id"].as_str().unwrap_or_default().to_string();
            let op = crate::store::journal::Op { op_id: &op_id, op_type: "prototype.note.create", contract_version: 1, payload: json!({ "text": n["text"] }) };
            self.store_mut()?.commit(&actor, &op, n["at"].as_i64().unwrap_or(0), |_| Ok(json!({})))?;
        }
        fs::rename(self.dir.join("queue.json"), self.dir.join("queue.json.imported")).map_err(|e| e.to_string())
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
        use std::io::Write;
        let sealed = vault::seal(&purpose(name), data)?;
        let tmp = self.dir.join(format!("{name}.tmp"));
        // Flushed before the rename: after a power cut the file is either the old one or the complete new one.
        let mut f = fs::File::create(&tmp).map_err(|e| e.to_string())?;
        f.write_all(&sealed).and_then(|_| f.sync_all()).map_err(|e| e.to_string())?;
        drop(f);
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

    /// The verified grant without the people the instance withdrew: every decision about a person reads it from here.
    pub fn claims(&self, id: &Identity) -> Option<Value> {
        let mut c = self.grant_claims(id)?;
        if let Some(users) = c["users"].as_array_mut() { users.retain(|u| !id.withdrawn.iter().any(|w| u["userId"].as_str() == Some(w))); }
        Some(c)
    }

    fn grant_claims(&self, id: &Identity) -> Option<Value> {
        let (token, trust, device_id) = (id.grant.as_ref()?, id.trust.as_ref()?, id.device_id.as_ref()?);
        let key = self.device_public_key().ok()?;
        identity::verify_grant(token, trust, &Expect { device_id, device_key: &key, company_id: id.company_id.as_deref(), app_id: APP_ID, highest_serial: id.highest_serial }).ok()
    }

    /// Verifies and installs a grant (provisioning or renewal). Signed trust updates (rotation, retirement by the
    /// recovery authority) apply first, in order; then endorsements extend the trust. The grant must verify against
    /// the result: a grant signed by a retired key is refused.
    #[allow(clippy::too_many_arguments)]
    pub fn install_grant(&self, token: &str, device_id: &str, company_id: &str, trust: Option<Trust>, updates: &[Value], endorsements: &[String], server_time: i64) -> Result<Value, String> {
        let mut id = self.identity()?;
        let mut pinned = match (id.trust.clone(), trust) {
            (Some(t), _) => t, // never replaced by what a server says later: only extended by endorsements
            (None, Some(t)) => t,
            (None, None) => return Err("NO_TRUST".into()),
        };
        let mut ordered: Vec<&Value> = updates.iter().collect();
        ordered.sort_by_key(|u| u["trustVersion"].as_i64().unwrap_or(0));
        for u in ordered {
            if u["trustVersion"].as_i64().unwrap_or(0) <= pinned.trust_version {
                continue; // already applied, or pinned at a later version
            }
            match identity::apply_trust_update(&pinned, u) {
                Ok(next) => {
                    let _ = self.audit(server_time, &format!("trust-update-v{}", next.trust_version), None);
                    pinned = next;
                }
                Err(code) => {
                    let _ = self.audit(server_time, &format!("trust-update-refused-{code}"), None);
                    break; // later versions depend on this one
                }
            }
        }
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
        id.withdrawn.clear();
        self.save_identity(&id)?;
        Ok(claims)
    }

    /// A charge or refund that already started and has no result yet (money may be moving).
    fn money_in_progress(&self) -> Result<bool, String> {
        let Some(st) = self.store.as_ref() else { return Ok(false) };
        st.conn.query_row("SELECT EXISTS(SELECT 1 FROM charge_attempt WHERE state='STARTED') OR EXISTS(SELECT 1 FROM refund_attempt WHERE state='STARTED')", [], |r| r.get(0)).map_err(crate::store::db_err)
    }

    /// The instance answered who may still use this register. The person signed in keeps it until a charge or refund in
    /// progress ends: cutting it there would leave money without its sale. The next sync applies it.
    pub fn set_people(&mut self, active: &[String], now: i64) -> Result<(), String> {
        let mut id = self.identity()?;
        let Some(c) = self.grant_claims(&id) else { return Ok(()) };
        let mut out: Vec<String> = c["users"].as_array().map(|u| u.iter().filter_map(|x| x["userId"].as_str()).filter(|u| !active.iter().any(|a| a == u)).map(String::from).collect()).unwrap_or_default();
        let me = self.session.as_ref().map(|s| s.user_id.clone());
        if me.as_ref().is_some_and(|m| out.contains(m)) && self.money_in_progress()? { out.retain(|u| Some(u) != me.as_ref()); }
        if out == id.withdrawn { return Ok(()) }
        let gone: Vec<String> = out.iter().filter(|u| !id.withdrawn.contains(u)).cloned().collect();
        if me.is_some_and(|m| out.contains(&m)) { self.session = None; }
        id.withdrawn = out;
        self.save_identity(&id)?;
        for u in &gone { self.audit(now, "person-withdrawn", Some(u))?; }
        Ok(())
    }

    /// Why nobody can be taken out right now, if so.
    pub fn people_blocker(&self) -> Result<Option<&'static str>, String> { Ok(if self.money_in_progress()? { Some("CHARGE_IN_PROGRESS") } else { None }) }

    /// An administrator took this person out: the PIN goes, and the session if it is theirs. Sales and shifts stay.
    pub fn forget_person(&mut self, user_id: &str, now: i64) -> Result<(), String> {
        let mut id = self.identity()?;
        id.credentials.remove(user_id);
        id.attempts.remove(user_id);
        self.save_identity(&id)?;
        if self.session.as_ref().is_some_and(|s| s.user_id == user_id) { self.session = None; }
        self.audit(now, "person-removed", Some(user_id))
    }

    /// Revoked at reconnect: grant, credentials and downloaded data are removed; pending operations stay.
    pub fn apply_revocation(&mut self, now: i64) -> Result<(), String> {
        let mut id = self.identity()?;
        id.revoked = true;
        id.grant = None;
        id.credentials.clear();
        self.save_identity(&id)?;
        // Downloaded data is rebuildable and goes; the journal, outbox and receipts are never touched.
        if let Some(st) = self.store.as_ref() {
            // F04-E: the projection's bookkeeping goes with its rows; a kept "seen"/state made the next provisioning's full
            // pass skip every product and fail its manifest forever (catalog empty after a terminal change).
            st.conn.execute_batch("DELETE FROM catalog_item; DELETE FROM sync_cursor; DELETE FROM stock_quota; DELETE FROM catalog_product_seen; \
                DELETE FROM catalog_stage_item; DELETE FROM catalog_stage_seen; DELETE FROM catalog_stage; DELETE FROM projection_state; DELETE FROM catalog_image; DELETE FROM catalog_image_miss; DELETE FROM pos_customer;").map_err(crate::store::db_err)?;
            // Open cash sessions keep every sale and movement; they can no longer operate and need reconciliation.
            st.till_mark_reconciliation()?;
        }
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
        id.attempts.remove(user_id); // an administrator just gave this person a new PIN: the old lockout is over
        id.credentials.insert(user_id.into(), Credential { salt: identity::b64e(&salt), verifier: identity::b64e(&verifier), iterations: identity::PIN_ITERATIONS, enrolled_at: now });
        self.save_identity(&id)?;
        self.audit(now, "pin-enrolled", Some(user_id))
    }

    pub fn login(&mut self, user_id: &str, pin: &str, now: i64) -> Result<Value, String> {
        let r = self.verify_pin(user_id, pin, now)?;
        if r["ok"] == json!(true) {
            self.session = Some(Session { user_id: user_id.into() });
        }
        Ok(r)
    }

    /// PIN check with the same lockout as login, without changing the session (used for supervisor approvals).
    pub fn verify_pin(&mut self, user_id: &str, pin: &str, now: i64) -> Result<Value, String> {
        let mut id = self.observe(now)?;
        // A PIN outlives the grant that listed its owner; the owner no longer listed does not get in with it.
        if self.claims(&id).is_some_and(|c| !c["users"].as_array().is_some_and(|u| u.iter().any(|x| x["userId"].as_str() == Some(user_id)))) { return Err("NOT_ENROLLED".into()) }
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

    // ---- local data commands (F01-D). Authorization is decided here, by Rust, on every call. ---------
    pub(crate) fn actor(&self, id: &Identity, user: &str) -> Result<Actor, String> {
        Ok(Actor {
            user_id: user.into(), device_id: id.device_id.clone().ok_or("NOT_PROVISIONED")?, instance_id: id.trust.as_ref().ok_or("NOT_PROVISIONED")?.instance_id.clone(),
            company_id: id.company_id.clone().ok_or("NOT_PROVISIONED")?, app_id: APP_ID.into(), grant_serial: id.highest_serial, clock_high_water: id.high_water,
        })
    }
    pub(crate) fn gate(&self, capability: &str, intent: &str, now: i64) -> Result<Result<(Identity, String), Value>, String> {
        let (allow, reason) = self.authorize(capability, intent, now)?;
        if !allow {
            return Ok(Err(json!({ "ok": false, "reason": reason })));
        }
        let id = self.identity()?;
        let user = self.session.as_ref().map(|s| s.user_id.clone()).unwrap_or_default();
        Ok(Ok((id, user)))
    }

    pub fn catalog_search(&mut self, query: &str, limit: i64, after: Option<String>, now: i64) -> Result<Value, String> {
        let (id, _) = match self.gate(&cap("catalog.read"), "read", now)? { Ok(v) => v, Err(denied) => return Ok(denied) };
        let outlet = self.claims(&id).and_then(|c| c["branchId"].as_str().map(str::to_string)).unwrap_or_default();
        let company = id.company_id.ok_or("NOT_PROVISIONED")?;
        let mut page = self.store_mut()?.catalog_search(&company, query, limit, after.as_deref())?;
        // rc.4: tile badges (display only; a store without rules or a read error simply shows none).
        if after.is_none() { page["promos"] = self.store_mut()?.promo_badges(&company, &outlet, now).unwrap_or_else(|_| json!([])); }
        page["ok"] = json!(true);
        Ok(page)
    }

    /// AirFlow D2: cached product photos for the tiles on screen (same authorization as the catalog itself).
    pub fn catalog_images(&mut self, refs: &[String], now: i64) -> Result<Value, String> {
        let (id, _) = match self.gate(&cap("catalog.read"), "read", now)? { Ok(v) => v, Err(denied) => return Ok(denied) };
        let company = id.company_id.ok_or("NOT_PROVISIONED")?;
        Ok(json!({ "ok": true, "images": self.store_mut()?.images_get(&company, refs, now)? }))
    }

    pub fn sim_create(&mut self, op_id: &str, code: &str, qty: i64, now: i64) -> Result<Value, String> {
        if PREPARATION_ONLY { return Err("PREPARATION_ONLY".into()); }
        let (id, user) = match self.gate("prototype.sim.create", "create", now)? { Ok(v) => v, Err(denied) => return Ok(denied) };
        if !is_uuid(op_id) {
            return Err("INVALID_OP_ID".into());
        }
        let actor = self.actor(&id, &user)?;
        let out = self.store_mut()?.sim_receipt_create(&actor, op_id, code, qty, now)?;
        self.audit(now, "sim-receipt", Some(&user))?;
        Ok(out)
    }

    pub fn history(&mut self, limit: i64, now: i64) -> Result<Value, String> {
        let (id, _) = match self.gate(&cap("catalog.read"), "read", now)? { Ok(v) => v, Err(denied) => return Ok(denied) };
        let company = id.company_id.ok_or("NOT_PROVISIONED")?;
        Ok(json!({ "ok": true, "items": self.store_mut()?.history(&company, limit)? }))
    }

    /// Unacknowledged operations. Sync intent is always allowed (pending work must stay deliverable).
    pub fn pending(&self) -> Result<Vec<Value>, String> {
        let Some(st) = self.store.as_ref() else { return Ok(vec![]) };
        let mut q = st.conn.prepare("SELECT o.op_id, o.state FROM outbox o JOIN journal j USING(op_id) WHERE o.state<>'ACKNOWLEDGED' ORDER BY j.seq").map_err(crate::store::db_err)?;
        let rows = q.query_map([], |r| Ok(json!({ "opId": r.get::<_, String>(0)?, "state": r.get::<_, String>(1)? }))).map_err(crate::store::db_err)?;
        rows.collect::<Result<_, _>>().map_err(crate::store::db_err)
    }

    /// Identity facts the sync client needs; available even after revocation so pending work can be delivered.
    pub fn set_edge_link(&self, link: Option<EdgeLink>) -> Result<(), String> {
        let mut id = self.identity()?;
        id.edge = link;
        crate::store::EDGE_MODE.store(id.edge.is_some(), std::sync::atomic::Ordering::Relaxed);
        self.save_identity(&id)
    }
    /// Pinned fingerprint for `base`: None for an instance-provisioned device; EDGE_LINKED when an Edge-linked
    /// device is pointed anywhere but its Edge (no silent fallback to the cloud or to another server).
    pub fn edge_pin_for(&self, base: &str) -> Result<Option<String>, String> {
        match self.identity()?.edge {
            None => Ok(None),
            Some(l) if l.base == base.trim_end_matches('/') => Ok(Some(l.ca_fingerprint)),
            Some(_) => Err("EDGE_LINKED".into()),
        }
    }
    /// D1: where this device syncs: its Edge, or the central instance it was provisioned against.
    pub fn sync_base(&self) -> Result<Option<String>, String> {
        let id = self.identity()?;
        Ok(id.edge.map(|l| l.base).or(id.instance_url))
    }
    /// D1: the base a sync uses. Empty means the stored one; another address is refused, never adopted silently.
    pub fn resolve_base(&self, requested: &str) -> Result<String, String> {
        let requested = requested.trim().trim_end_matches('/');
        let edge = self.identity()?.edge.is_some();
        match self.sync_base()? {
            Some(stored) if requested.is_empty() || requested == stored => Ok(stored),
            Some(_) => Err(if edge { "EDGE_LINKED" } else { "INSTANCE_MISMATCH" }.into()),
            None if requested.is_empty() => Err("INSTANCE_URL_MISSING".into()),
            None => Ok(requested.to_string()),
        }
    }
    /// D1: stores the central base. `only_if_missing` is the adoption path for devices provisioned before D1: it runs
    /// only after the instance accepted this device's signed request at that base.
    pub fn set_instance_url(&self, base: &str, only_if_missing: bool) -> Result<(), String> {
        let mut id = self.identity()?;
        if id.edge.is_some() || (only_if_missing && id.instance_url.is_some()) { return Ok(()); }
        id.instance_url = Some(base.trim_end_matches('/').to_string());
        self.save_identity(&id)
    }
    pub fn sync_context(&self) -> Result<(String, String, String), String> {
        let id = self.identity()?;
        Ok((id.device_id.ok_or("NOT_PROVISIONED")?, id.company_id.ok_or("NOT_PROVISIONED")?, id.trust.ok_or("NOT_PROVISIONED")?.instance_id))
    }
    /// Device proof for sync requests: fixed-format message over the body digest, never arbitrary content.
    pub fn sign_sync(&self, instance_id: &str, device_id: &str, timestamp: i64, body: &[u8]) -> Result<String, String> {
        let digest = ring::digest::digest(&ring::digest::SHA256, body);
        let hex: String = digest.as_ref().iter().map(|b| format!("{b:02x}")).collect();
        let msg = format!("runly.sync/v1|{instance_id}|{device_id}|{timestamp}|{hex}");
        Ok(identity::b64e(self.device_key()?.sign(msg.as_bytes()).as_ref()))
    }

    /// F02-E: device signature over a recovery package message (fixed prefix; never arbitrary content).
    pub fn sign_recovery_package(&self, msg: &str) -> Result<String, String> {
        if !msg.starts_with(crate::store::commerce_sync::RECOVERY_PACKAGE_VERSION) { return Err("BAD_MESSAGE".into()); }
        Ok(identity::b64e(self.device_key()?.sign(msg.as_bytes()).as_ref()))
    }

    /// Restores a named backup from the backups folder (a name, never a path). Identity and grant are not part
    /// of a backup, so a restore cannot bring back a revoked or older authorization.
    pub fn restore_backup(&mut self, name: &str, now: i64) -> Result<Value, String> {
        let valid = name.strip_prefix("runly-backup-").and_then(|n| n.strip_suffix(".db")).map_or(false, |n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
        if !valid {
            return Err("INVALID_BACKUP_NAME".into());
        }
        let (device_id, _, _) = self.sync_context()?;
        let master = self.master_key()?;
        let file = self.backup_dir().join(name);
        let store = self.store.take().ok_or("STORAGE_UNAVAILABLE")?;
        let path = self.dir.join("store.db");
        match store.backup_restore(&file, &device_id, &master, now) {
            Ok(restored) => {
                restored.lock_exclusive()?;
                let epoch = restored.restore_epoch()?;
                self.store = Some(restored);
                self.audit(now, "backup-restored", self.session.as_ref().map(|s| s.user_id.clone()).as_deref())?;
                Ok(json!({ "ok": true, "restoreEpoch": epoch }))
            }
            Err(e) => {
                // The live file was not replaced unless the error came after the rename; reopen what is on disk.
                let reopened = Store::open(&path, &master).and_then(|s| { s.lock_exclusive()?; Ok(s) });
                self.store = reopened.ok();
                Err(e)
            }
        }
    }

    /// Why this register cannot start over yet: work that exists nowhere else, or a shift still open.
    pub fn reset_blocker(&self) -> Result<Option<&'static str>, String> {
        let Some(st) = self.store.as_ref() else { return Ok(Some("STORAGE_UNAVAILABLE")) }; // unreadable: nobody can tell what it holds
        if st.undelivered()? > 0 { return Ok(Some("RESET_PENDING_WORK")) }
        if st.till_live_count()? > 0 { return Ok(Some("RESET_TILL_OPEN")) }
        if st.meta("contingency")?.is_some() { return Ok(Some("RESET_CONTINGENCY")) }
        Ok(None)
    }

    /// Back to a register that was never linked. Nothing is deleted: every sealed file moves to retired/<time>, where support
    /// can still open it on this same computer. The display preferences (shell.json) stay.
    pub fn reset(&mut self, now: i64) -> Result<(), String> {
        if let Some(why) = self.reset_blocker()? { return Err(why.into()) }
        let user = self.session.as_ref().map(|s| s.user_id.clone());
        self.audit(now, "reset", user.as_deref())?;
        let old = self.dir.join("retired").join(now.to_string());
        fs::create_dir_all(&old).map_err(|e| e.to_string())?;
        self.session = None;
        self.store = None; // closes the database: Windows does not move an open file
        // The identity goes first and the database key last: a kill in between leaves either an unlinked register or a
        // database that its key still opens.
        let rank = |n: &str| match n { "identity.json" => 0, "db.master" => 2, _ => 1 };
        let mut names: Vec<String> = fs::read_dir(&self.dir).map_err(|e| e.to_string())?.flatten()
            .filter(|e| e.path().is_file() || e.file_name() == "backups").map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n != "shell.json").collect();
        names.sort_by_key(|n| rank(n));
        let moved = names.iter().try_for_each(|n| fs::rename(self.dir.join(n), old.join(n)).map_err(|e| format!("RESET_INCOMPLETE:{e}")));
        crate::store::EDGE_MODE.store(false, std::sync::atomic::Ordering::Relaxed);
        self.storage_error = None;
        self.open_store();
        moved
    }

    pub fn backup_dir(&self) -> PathBuf {
        self.dir.join("backups")
    }
    pub fn dir(&self) -> &std::path::Path {
        &self.dir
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
            "terminalId": claims.as_ref().and_then(|c| c["terminalId"].as_str().map(String::from)),
            "instanceId": id.trust.as_ref().map(|t| t.instance_id.clone()),
            "edge": id.edge.as_ref().map(|l| json!({ "base": l.base, "edgeId": l.edge_id, "name": l.name, "caFingerprint": l.ca_fingerprint })),
            "instanceUrl": id.edge.as_ref().map(|l| l.base.clone()).or(id.instance_url.clone()),
            "clockRollback": rollback,
            "grant": claims.as_ref().map(|c| json!({
                "serial": c["serial"], "iat": c["iat"], "exp": c["exp"], "capabilities": c["capabilities"],
                "users": c["users"].as_array().map(|u| u.iter().map(|x| json!({ "userId": x["userId"], "name": x["name"], "capabilities": x["capabilities"], "enrolled": id.credentials.contains_key(x["userId"].as_str().unwrap_or("")) })).collect::<Vec<_>>()),
            })),
            "brand": id.company_id.as_deref().and_then(|c| self.store.as_ref().and_then(|s| s.profile_get(&s.conn, c).ok().flatten()))
                .map(|p| json!({ "name": p["businessName"], "accent": p["brand"]["accent"], "logo": p["brand"]["logoPngBase64"] })),
            "operator": self.session.as_ref().map(|s| s.user_id.clone()),
            "pending": self.pending()?.len(),
            "storage": self.storage_status(),
            "auditIntact": self.audit_chain_valid()?,
        }))
    }

    pub fn storage_status(&self) -> Value {
        match self.store.as_ref() {
            None => json!({ "ok": false, "error": self.storage_error, "engine": "sqlite" }),
            Some(st) => json!({
                "ok": self.storage_error.is_none(), "error": self.storage_error, "engine": "sqlite-wal", "encryption": "field-aes-256-gcm", "pageEncryption": false,
                "schemaVersion": st.schema_version().ok(), "restoreEpoch": st.restore_epoch().ok(), "outbox": st.outbox_counts().ok(), "reconcile": st.meta("reconcile").ok().flatten(),
            }),
        }
    }
}

pub fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36 && b.iter().enumerate().all(|(i, c)| if [8, 13, 18, 23].contains(&i) { *c == b'-' } else { c.is_ascii_hexdigit() })
}
