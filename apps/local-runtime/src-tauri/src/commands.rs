//! Scoped native commands. Each one checks that it was invoked by the packaged UI of the main window (the
//! capability already denies remote origins; this is the second wall). Nothing here runs SQL, spawns
//! processes, touches arbitrary paths or returns key material.
use crate::identity::{Trust, TrustKey};
use crate::runtime::{Runtime, APP_ID};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{State, Url, WebviewWindow};

type Rt<'a> = State<'a, Mutex<Runtime>>;

pub fn local_ui(url: &Url) -> bool {
    ((url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (["http", "https"].contains(&url.scheme()) && url.host_str() == Some("tauri.localhost")))
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}
fn guard(w: &WebviewWindow) -> Result<(), String> {
    match w.url() {
        Ok(u) if w.label() == "main" && local_ui(&u) => Ok(()),
        _ => Err("LOCAL_ONLY".into()),
    }
}
fn now() -> i64 {
    let real = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
    // Debug builds only: the lab simulates a moved system clock across restarts.
    let offset = if cfg!(debug_assertions) { std::env::var("RUNLY_LR_CLOCK_OFFSET_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(0) } else { 0 };
    real + offset
}
fn lock<'a>(rt: &'a Rt) -> Result<std::sync::MutexGuard<'a, Runtime>, String> {
    rt.lock().map_err(|_| "STATE_POISONED".into())
}

// ---- cloud calls (only while connected) -------------------------------------------------------------
struct Api {
    base: String,
    token: String,
    company: String,
    http: reqwest::Client,
}
impl Api {
    async fn login(base: &str, identifier: &str, password: &str, company: &str) -> Result<Api, String> {
        let base = base.trim_end_matches('/').to_string();
        if !(base.starts_with("https://") || (cfg!(debug_assertions) && base.starts_with("http://"))) {
            return Err("HTTPS_REQUIRED".into());
        }
        let http = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().map_err(|e| e.to_string())?;
        let res = http.post(format!("{base}/auth/login")).json(&json!({ "identifier": identifier, "password": password })).send().await.map_err(|_| "UNREACHABLE")?;
        if !res.status().is_success() {
            return Err("LOGIN_FAILED".into());
        }
        let body: Value = res.json().await.map_err(|_| "BAD_RESPONSE")?;
        let token = body.pointer("/data/access_token").and_then(Value::as_str).ok_or("BAD_RESPONSE")?.to_string();
        Ok(Api { base, token, company: company.into(), http })
    }
    async fn call(&self, method: reqwest::Method, path: &str, body: Option<Value>) -> Result<(u16, Value), String> {
        let mut req = self.http.request(method, format!("{}{path}", self.base)).bearer_auth(&self.token).header("X-Runly-Company-Id", &self.company);
        if let Some(b) = body {
            req = req.json(&b);
        }
        let res = req.send().await.map_err(|_| "UNREACHABLE")?;
        let status = res.status().as_u16();
        Ok((status, res.json().await.unwrap_or(Value::Null)))
    }
}
fn trust_of(v: &Value) -> Option<Trust> {
    let keys = v.get("keys")?.as_array()?.iter().filter_map(|k| Some(TrustKey { kid: k.get("kid")?.as_str()?.into(), public_key: k.get("publicKey")?.as_str()?.into() })).collect();
    Some(Trust { instance_id: v.get("instanceId")?.as_str()?.into(), keys })
}
fn endorsements_of(v: &Value) -> Vec<String> {
    v.get("endorsements").and_then(Value::as_array).map(|a| a.iter().filter_map(|e| e.as_str().map(String::from)).collect()).unwrap_or_default()
}

#[derive(Deserialize)]
pub struct Operator {
    #[serde(rename = "userId")]
    user_id: String,
    pin: String,
}
#[derive(Deserialize)]
pub struct ProvisionInput {
    #[serde(rename = "apiUrl")]
    api_url: String,
    identifier: String,
    password: String,
    #[serde(rename = "companyId")]
    company_id: String,
    label: Option<String>,
    validity: Option<String>,
    #[serde(rename = "branchId")]
    branch_id: Option<String>,
    #[serde(rename = "terminalId")]
    terminal_id: Option<String>,
    operators: Vec<Operator>,
}

#[tauri::command]
pub fn identity_status(window: WebviewWindow, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    lock(&rt)?.status(now())
}

/// Provisioning needs an administrator signed in to the instance (identity.devices.provision); the instance's
/// public keys are pinned on first provisioning and later only extended through endorsements.
#[tauri::command]
pub async fn identity_provision(window: WebviewWindow, rt: Rt<'_>, input: ProvisionInput) -> Result<Value, String> {
    guard(&window)?;
    let api = Api::login(&input.api_url, &input.identifier, &input.password, &input.company_id).await?;
    let (_, trust_body) = api.call(reqwest::Method::GET, "/offline-devices/trust", None).await?;
    let server_trust = trust_of(&trust_body["data"]).ok_or("BAD_TRUST")?;
    let (request_id, public_key, proof) = {
        let r = lock(&rt)?;
        let id = r.identity()?;
        if let Some(pinned) = &id.trust {
            if pinned.instance_id != server_trust.instance_id {
                return Err("WRONG_INSTANCE".into());
            }
        }
        if id.revoked {
            r.discard_device_key();
        }
        let request_id = r.provision_request()?;
        (request_id.clone(), r.device_public_key()?, r.sign_provision(&server_trust.instance_id, &input.company_id, &request_id)?)
    };
    let users: Vec<Value> = input.operators.iter().map(|o| json!({ "userId": o.user_id })).collect();
    let (status, body) = api
        .call(reqwest::Method::POST, "/offline-devices/provision", Some(json!({
            "provisionRequestId": request_id, "appId": APP_ID, "label": input.label.unwrap_or_else(|| "Prototipo local".into()),
            "devicePublicKey": public_key, "proof": proof, "users": users, "validity": input.validity.unwrap_or_else(|| "7d".into()), "branchId": input.branch_id, "terminalId": input.terminal_id,
        })))
        .await?;
    if status != 201 {
        return Err(body["code"].as_str().unwrap_or("PROVISION_FAILED").to_string());
    }
    let data = &body["data"];
    let device_id = data.pointer("/device/id").and_then(Value::as_str).ok_or("BAD_RESPONSE")?;
    let token = data["grant"].as_str().ok_or("BAD_RESPONSE")?;
    let t = now();
    let r = lock(&rt)?;
    let claims = r.install_grant(token, device_id, &input.company_id, Some(server_trust), &endorsements_of(&trust_body["data"]), t)?;
    r.clear_provision_request();
    r.audit(t, "provisioned", None)?;
    let mut enrolled = vec![];
    for o in &input.operators {
        if r.enroll(&o.user_id, &o.pin, t).is_ok() {
            enrolled.push(o.user_id.clone());
        }
    }
    Ok(json!({ "ok": true, "deviceId": device_id, "serial": claims["serial"], "exp": claims["exp"], "enrolled": enrolled, "replayed": data["replayed"] }))
}

#[tauri::command]
pub fn identity_login(window: WebviewWindow, rt: Rt, user_id: String, pin: String) -> Result<Value, String> {
    guard(&window)?;
    lock(&rt)?.login(&user_id, &pin, now())
}

#[tauri::command]
pub fn identity_logout(window: WebviewWindow, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    let mut r = lock(&rt)?;
    let user = r.session.take().map(|s| s.user_id);
    r.audit(now(), "logout", user.as_deref())?;
    Ok(json!({ "ok": true }))
}

#[tauri::command]
pub fn identity_authorize(window: WebviewWindow, rt: Rt, capability: String, intent: String) -> Result<Value, String> {
    guard(&window)?;
    let (allow, reason) = lock(&rt)?.authorize(&capability, &intent, now())?;
    Ok(json!({ "allow": allow, "reason": reason }))
}

/// Reconnect: a grant user signs in, the device proves its key, and the instance answers with a new grant,
/// key endorsements, or revocation (which removes local access but keeps pending operations).
#[tauri::command]
pub async fn identity_renew(window: WebviewWindow, rt: Rt<'_>, api_url: String, identifier: String, password: String) -> Result<Value, String> {
    guard(&window)?;
    let (device_id, company_id, instance_id, serial) = {
        let id = lock(&rt)?.identity()?;
        (id.device_id.ok_or("NOT_PROVISIONED")?, id.company_id.ok_or("NOT_PROVISIONED")?, id.trust.ok_or("NOT_PROVISIONED")?.instance_id, id.highest_serial)
    };
    let api = Api::login(&api_url, &identifier, &password, &company_id).await?;
    let t = now();
    let proof = lock(&rt)?.sign_renew(&instance_id, &device_id, serial, t)?;
    let (status, body) = api.call(reqwest::Method::POST, &format!("/offline-devices/{device_id}/renew"), Some(json!({ "serial": serial, "timestamp": t, "proof": proof }))).await?;
    let mut r = lock(&rt)?;
    if status == 410 || body.pointer("/data/status").and_then(Value::as_str) == Some("REVOKED") {
        r.apply_revocation(t)?;
        return Ok(json!({ "ok": true, "status": "REVOKED", "pending": r.pending()?.len() }));
    }
    if status != 200 {
        return Err(body["code"].as_str().unwrap_or("RENEW_FAILED").to_string());
    }
    let data = &body["data"];
    let server_time = data["serverTime"].as_i64().unwrap_or(t);
    let claims = r.install_grant(data["grant"].as_str().ok_or("BAD_RESPONSE")?, &device_id, &company_id, None, &endorsements_of(&data["trust"]), server_time)?;
    r.audit(t, "renewed", None)?;
    Ok(json!({ "ok": true, "status": "ACTIVE", "serial": claims["serial"], "exp": claims["exp"], "kid": claims.pointer("/iss/kid"), "staleSerial": data["staleSerial"] }))
}

#[tauri::command]
pub fn local_catalog_search(window: WebviewWindow, rt: Rt, query: Option<String>, limit: Option<i64>, after: Option<String>) -> Result<Value, String> {
    guard(&window)?;
    lock(&rt)?.catalog_search(query.as_deref().unwrap_or("").chars().take(80).collect::<String>().as_str(), limit.unwrap_or(25), after, now())
}

/// Development simulation only: records a simulated receipt through the Local Transaction Engine.
#[tauri::command]
pub fn local_sim_create(window: WebviewWindow, rt: Rt, op_id: String, code: String, qty: i64) -> Result<Value, String> {
    guard(&window)?;
    lock(&rt)?.sim_create(&op_id, &code.chars().take(64).collect::<String>(), qty, now())
}

#[tauri::command]
pub fn local_history(window: WebviewWindow, rt: Rt, limit: Option<i64>) -> Result<Value, String> {
    guard(&window)?;
    lock(&rt)?.history(limit.unwrap_or(50), now())
}

#[tauri::command]
pub fn local_pending(window: WebviewWindow, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    Ok(json!({ "items": lock(&rt)?.pending()? }))
}

fn https_or_debug(base: &str) -> Result<String, String> {
    let base = base.trim_end_matches('/').to_string();
    if base.starts_with("https://") || (cfg!(debug_assertions) && base.starts_with("http://")) { Ok(base) } else { Err("HTTPS_REQUIRED".into()) }
}

/// One sync round: send due operations (same op ids on every retry), then download catalog changes by cursor.
/// The runtime lock is never held across a network call.
#[tauri::command]
pub async fn sync_run(window: WebviewWindow, rt: Rt<'_>, base_url: String, real: Option<bool>) -> Result<Value, String> {
    guard(&window)?;
    let base = https_or_debug(&base_url)?;
    let http = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().map_err(|e| e.to_string())?;
    let (device_id, company_id, instance_id) = lock(&rt)?.sync_context()?;
    let t = now();
    let (batch, local_max) = { let mut r = lock(&rt)?; let st = r.store_mut()?; (st.claim_batch(t, 50)?, st.max_seq()?) };
    let sent: Vec<String> = batch.iter().filter_map(|o| o["opId"].as_str().map(String::from)).collect();
    let mut summary = json!({ "sent": sent.len() });
    if !batch.is_empty() {
        let body = serde_json::to_vec(&json!({ "deviceId": device_id, "instanceId": instance_id, "companyId": company_id, "ops": batch })).map_err(|e| e.to_string())?;
        let proof = lock(&rt)?.sign_sync(&instance_id, &device_id, t, &body)?;
        let sent_result = http.post(format!("{base}/ref-sync/push")).header("content-type", "application/json").header("x-runly-device", &device_id).header("x-runly-timestamp", t.to_string()).header("x-runly-proof", proof).body(body).send().await;
        // Resolve the network outcome first; the lock is only taken once nothing is left to await.
        let outcome: Result<Value, String> = match sent_result {
            Ok(res) if res.status().is_success() => res.json::<Value>().await.map_err(|_| "REPLY_LOST".to_string()),
            Ok(res) => Err(format!("HTTP_{}", res.status().as_u16())),
            Err(_) => Err("UNREACHABLE".into()),
        };
        let mut r = lock(&rt)?;
        match outcome {
            // A cut-off answer is the same as no answer: the server may have applied the batch, and resending
            // the same op ids is what resolves it.
            Ok(reply) => summary["push"] = r.store_mut()?.apply_push_reply(&sent, &reply, local_max, now())?,
            Err(code) => { r.store_mut()?.push_failed(&sent, &code, now())?; summary["push"] = json!({ "error": code }); }
        }
    }
    // Pull: pages until the server says it is done; each page commits data and cursor together.
    // `real` reads the instance's cashier projection (verified against its manifest); otherwise the lab reference feed.
    let real = real.unwrap_or(false);
    let (gen, full) = if real { lock(&rt)?.store_mut()?.projection_begin(&company_id, now())? } else { (0, false) };
    let mut pages = 0;
    let mut applied = json!({ "upserts": 0, "deleted": 0 });
    let mut verdict = Value::Null;
    loop {
        let cursor = if real { lock(&rt)?.store_mut()?.projection_cursor(&company_id)? } else { lock(&rt)?.store_mut()?.cursor(&company_id, "catalog")? };
        let enc = |c: &String| c.replace('|', "%7C").replace(':', "%3A");
        let path = if real { format!("/offline-devices/sync/catalog?limit=500{}", cursor.as_ref().map(|c| format!("&cursor={}", enc(c))).unwrap_or_default()) }
            else { format!("/ref-sync/catalog?limit=2000{}", cursor.as_ref().map(|c| format!("&cursor={c}")).unwrap_or_default()) };
        let url = format!("{base}{path}");
        let ts = now();
        let proof = lock(&rt)?.sign_sync(&instance_id, &device_id, ts, path.as_bytes())?;
        let res = match http.get(&url).header("x-runly-device", &device_id).header("x-runly-timestamp", ts.to_string()).header("x-runly-proof", proof).send().await {
            Ok(r) if r.status().is_success() => r,
            Ok(r) => { summary["pull"] = json!({ "error": format!("HTTP_{}", r.status().as_u16()) }); break; }
            Err(_) => { summary["pull"] = json!({ "error": "UNREACHABLE" }); break; }
        };
        let page: Value = res.json().await.map_err(|_| "BAD_RESPONSE")?;
        let next = page["nextCursor"].as_str().ok_or("BAD_RESPONSE")?.to_string();
        let more = page["hasMore"].as_bool().unwrap_or(false);
        if real && page["invalidate"] == json!(true) {
            // Server order: the catalog is no longer authorised for commercial use on this device.
            lock(&rt)?.store_mut()?.projection_invalidate(&company_id, now())?;
            summary["pull"] = json!({ "error": "CATALOG_INVALIDATED" });
            break;
        }
        if real {
            let items = page["items"].as_array().cloned().unwrap_or_default();
            let r = lock(&rt)?.store_mut()?.apply_projection_page(&company_id, &items, &next, gen, now())?;
            applied["upserts"] = json!(applied["upserts"].as_i64().unwrap_or(0) + r["rows"].as_i64().unwrap_or(0));
            if !more {
                if page["manifest"].is_null() { summary["pull"] = json!({ "error": "NO_MANIFEST" }); break; }
                verdict = lock(&rt)?.store_mut()?.projection_finish(&company_id, &page["manifest"], full, gen, &page, now())?;
            }
        } else {
            let items = page["items"].as_array().cloned().unwrap_or_default();
            let tombs: Vec<String> = page["tombstones"].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default();
            let r = lock(&rt)?.store_mut()?.apply_catalog_page(&company_id, &items, &tombs, &next, now())?;
            applied["upserts"] = json!(applied["upserts"].as_i64().unwrap_or(0) + r["upserts"].as_i64().unwrap_or(0));
            applied["deleted"] = json!(applied["deleted"].as_i64().unwrap_or(0) + r["deleted"].as_i64().unwrap_or(0));
        }
        pages += 1;
        if !more || pages >= 500 { break; }
    }
    if summary.get("pull").is_none() { summary["pull"] = json!({ "pages": pages, "applied": applied, "verdict": verdict }); }
    let r = lock(&rt)?;
    let status = r.store.as_ref().map(|s| s.sync_status(&company_id, now())).transpose()?;
    Ok(json!({ "ok": true, "summary": summary, "status": status }))
}

#[tauri::command]
pub fn sync_status(window: WebviewWindow, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    let (_, company_id, _) = lock(&rt)?.sync_context()?;
    let r = lock(&rt)?;
    Ok(json!({ "ok": true, "status": r.store.as_ref().map(|s| s.sync_status(&company_id, now())).transpose()? }))
}

/// Supervisor-only storage maintenance. Restore takes a backup NAME from the backups folder, never a path.
#[tauri::command]
pub fn storage_backup(window: WebviewWindow, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    let mut r = lock(&rt)?;
    let t = now();
    let (allow, reason) = r.authorize("device.recover", "recover", t)?;
    if !allow { return Ok(json!({ "ok": false, "reason": reason })); }
    let (device_id, company_id, _) = r.sync_context()?;
    let dir = r.backup_dir();
    let manifest = r.store_mut()?.backup_create(&dir, &device_id, &company_id, t)?;
    r.audit(t, "backup-created", r.session.as_ref().map(|s| s.user_id.clone()).as_deref())?;
    Ok(json!({ "ok": true, "manifest": manifest }))
}

#[tauri::command]
pub fn storage_restore(window: WebviewWindow, rt: Rt, name: String) -> Result<Value, String> {
    guard(&window)?;
    let mut r = lock(&rt)?;
    let t = now();
    let (allow, reason) = r.authorize("device.recover", "recover", t)?;
    if !allow { return Ok(json!({ "ok": false, "reason": reason })); }
    r.restore_backup(&name, t)
}

#[tauri::command]
pub fn storage_verify(window: WebviewWindow, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    lock(&rt)?.store_mut()?.verify_integrity()
}

/// Supervised recovery: pending operations can be exported (never deleted) even when the grant expired.
#[tauri::command]
pub fn identity_recover_export(window: WebviewWindow, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    let r = lock(&rt)?;
    let t = now();
    let (allow, reason) = r.authorize("device.recover", "recover", t)?;
    if !allow {
        return Ok(json!({ "ok": false, "reason": reason }));
    }
    let user = r.session.as_ref().map(|s| s.user_id.clone());
    r.audit(t, "recover-export", user.as_deref())?;
    let items = match r.store.as_ref() { Some(st) => st.pending_export()?, None => vec![] };
    Ok(json!({ "ok": true, "reason": reason, "items": items }))
}
