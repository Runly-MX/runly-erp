//! Identity commands: provisioning (instance or Edge), sign-in with PIN, authorization, renewal and the
//! administrator's provisioning options. Credentials are used per request and never stored.
use crate::commands::{display_reset, guard, lock, now, Rt};
use crate::identity::Trust;
use crate::runtime::APP_ID;
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::{Manager, WebviewWindow};

// ---- cloud calls (only while connected) -------------------------------------------------------------
struct Api {
    base: String,
    token: String,
    company: String,
    http: reqwest::Client,
}
impl Api {
    async fn login(base: &str, identifier: &str, password: &str, company: &str, pin: Option<&str>) -> Result<Api, String> {
        let base = base.trim_end_matches('/').to_string();
        if !(base.starts_with("https://") || (cfg!(debug_assertions) && base.starts_with("http://") && pin.is_none())) {
            return Err("HTTPS_REQUIRED".into());
        }
        let http = crate::net::client_pinned(15, pin)?;
        let res = http.post(format!("{base}/auth/login")).json(&json!({ "identifier": identifier, "password": password })).send().await.map_err(|e| crate::net::reason(&e))?;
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
        let res = req.send().await.map_err(|e| crate::net::reason(&e))?;
        let status = res.status().as_u16();
        Ok((status, res.json().await.unwrap_or(Value::Null)))
    }
}
/// First pin: the instance's current trust state (keys, recovery authority, trust version, retired keys), received
/// over verified TLS from an administrator's session. Afterwards only signed updates and endorsements change it.
fn trust_of(v: &Value) -> Option<Trust> {
    let t: Trust = serde_json::from_value(v.clone()).ok()?;
    (!t.keys.is_empty()).then_some(t)
}
fn trust_updates_of(v: &Value) -> Vec<Value> {
    v.get("trustUpdates").and_then(Value::as_array).cloned().unwrap_or_default()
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
    /// F03-A: CA fingerprint shown by the Runly Edge administration; present = provision against that Edge.
    #[serde(rename = "edgeFingerprint")]
    edge_fingerprint: Option<String>,
}

/// Reads an Edge's signed-identity summary through a client that trusts only the pinned CA.
async fn edge_identity(http: &reqwest::Client, base: &str) -> Result<Value, String> {
    let res = http.get(format!("{base}/edge/identity")).send().await.map_err(|e| crate::net::reason(&e))?;
    if !res.status().is_success() { return Err(crate::net::answer_reason(res).await) }
    let body: Value = res.json().await.map_err(|_| "BAD_RESPONSE")?;
    Ok(body["data"].clone())
}

/// Wizard step "Huella del servidor": shows which Edge answers (name, company, outlet, mode) before any credential
/// is typed. A wrong fingerprint fails the TLS handshake (TLS_CERTIFICATE_REJECTED), never falls back.
#[tauri::command]
pub async fn edge_probe(window: WebviewWindow, api_url: String, fingerprint: String) -> Result<Value, String> {
    guard(&window)?;
    let base = api_url.trim_end_matches('/').to_string();
    if !base.starts_with("https://") { return Err("HTTPS_REQUIRED".into()) }
    let http = crate::net::client_pinned(8, Some(&fingerprint))?;
    let t = std::time::Instant::now();
    let id = edge_identity(&http, &base).await?;
    Ok(json!({ "edgeId": id["edgeId"], "name": id["name"], "companyId": id["companyId"], "outletId": id["outletId"], "mode": id["mode"], "version": id["version"], "upstream": id["upstream"], "ms": t.elapsed().as_millis() as u64 }))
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
    // F05-B CP0: moving to another company never strands or mixes the previous one's work. While any of its operations
    // is undelivered the move is refused (nothing is deleted): deliver them, or finish the supervised recovery first.
    {
        let r = lock(&rt)?;
        if let Some(st) = r.store.as_ref() {
            if st.foreign_pending(&input.company_id)? > 0 { return Err("COMPANY_CHANGE_PENDING_WORK".into()); }
        }
    }
    // Another company or terminal may follow: nothing of the previous one stays on a customer screen.
    crate::display::close(window.app_handle(), false);
    crate::display::forget();
    let pin = match &input.edge_fingerprint {
        Some(f) if !f.trim().is_empty() => Some(crate::net::fingerprint_hex(&crate::net::normalize_fingerprint(f).ok_or("EDGE_FINGERPRINT_INVALID")?)),
        _ => None,
    };
    // An Edge-linked device only re-provisions against its own Edge; an instance device never turns into an Edge
    // device by itself (its pinned instance differs: WRONG_INSTANCE below).
    if let Some(linked) = lock(&rt)?.identity()?.edge {
        if pin.as_deref() != Some(linked.ca_fingerprint.as_str()) || linked.base != input.api_url.trim_end_matches('/') { return Err("EDGE_LINKED".into()) }
    }
    let api = Api::login(&input.api_url, &input.identifier, &input.password, &input.company_id, pin.as_deref()).await?;
    let edge = match &pin {
        None => None,
        Some(fp) => {
            let id = edge_identity(&api.http, &api.base).await?;
            if id["caFingerprint"].as_str() != Some(fp.as_str()) || id["companyId"].as_str() != Some(input.company_id.as_str()) { return Err("EDGE_MISMATCH".into()) }
            Some(crate::runtime::EdgeLink { base: api.base.clone(), ca_fingerprint: fp.clone(), edge_id: id["edgeId"].as_str().ok_or("BAD_RESPONSE")?.into(), name: id["name"].as_str().map(String::from) })
        }
    };
    let (trust_status, trust_body) = api.call(reqwest::Method::GET, "/offline-devices/trust", None).await?;
    if trust_status != 200 { return Err(trust_body["code"].as_str().map(String::from).unwrap_or_else(|| format!("HTTP_{trust_status}"))); }
    let server_trust = trust_of(&trust_body["data"]).ok_or("BAD_TRUST")?;
    if let Some(l) = &edge { if l.edge_id != server_trust.instance_id { return Err("EDGE_MISMATCH".into()) } }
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
    let claims = r.install_grant(token, device_id, &input.company_id, Some(server_trust), &trust_updates_of(&trust_body["data"]), &endorsements_of(&trust_body["data"]), t)?;
    r.clear_provision_request();
    let via_edge = edge.is_some();
    if via_edge { r.set_edge_link(edge)?; } else { r.set_instance_url(&api.base, false)?; }
    r.audit(t, if via_edge { "provisioned-edge" } else { "provisioned" }, None)?;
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
    let mut r = lock(&rt)?;
    let out = r.login(&user_id, &pin, now());
    if out.as_ref().is_ok_and(|v| v["ok"] == json!(true)) { display_reset(&window, &mut r); }
    out
}

#[tauri::command]
pub fn identity_logout(window: WebviewWindow, rt: Rt) -> Result<Value, String> {
    guard(&window)?;
    let mut r = lock(&rt)?;
    let user = r.session.take().map(|s| s.user_id);
    r.audit(now(), "logout", user.as_deref())?;
    display_reset(&window, &mut r);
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
    let pin = lock(&rt)?.edge_pin_for(&api_url)?;
    let api = Api::login(&api_url, &identifier, &password, &company_id, pin.as_deref()).await?;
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
    let claims = r.install_grant(data["grant"].as_str().ok_or("BAD_RESPONSE")?, &device_id, &company_id, None, &trust_updates_of(&data["trust"]), &endorsements_of(&data["trust"]), server_time)?;
    r.audit(t, "renewed", None)?;
    Ok(json!({ "ok": true, "status": "ACTIVE", "serial": claims["serial"], "exp": claims["exp"], "kid": claims.pointer("/iss/kid"), "staleSerial": data["staleSerial"] }))
}

#[derive(Deserialize)]
pub struct OptionsInput {
    #[serde(rename = "apiUrl")]
    api_url: String,
    identifier: String,
    password: String,
    #[serde(rename = "companyId")]
    company_id: Option<String>,
    #[serde(rename = "edgeFingerprint")]
    edge_fingerprint: Option<String>,
}

/// F02-F: lists what the administrator may choose while provisioning this terminal (companies, then outlets,
/// terminals and eligible operators). The credentials are used for this request only and never stored.
#[tauri::command]
pub async fn identity_provision_options(window: WebviewWindow, input: OptionsInput) -> Result<Value, String> {
    guard(&window)?;
    let company = input.company_id.clone().unwrap_or_default();
    let api = Api::login(&input.api_url, &input.identifier, &input.password, &company, input.edge_fingerprint.as_deref().filter(|f| !f.trim().is_empty())).await?;
    let path = format!("/offline-devices/provision-options?appId={}{}", crate::runtime::APP_ID, if company.is_empty() { String::new() } else { format!("&companyId={company}") });
    let (status, body) = api.call(reqwest::Method::GET, &path, None).await?;
    if status != 200 { return Err(body["code"].as_str().map(String::from).unwrap_or_else(|| format!("HTTP_{status}"))); }
    Ok(body["data"].clone())
}
