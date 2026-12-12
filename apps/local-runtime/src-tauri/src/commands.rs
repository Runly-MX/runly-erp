//! Scoped native commands. Each one checks that it was invoked by the packaged UI of the main window (the
//! capability already denies remote origins; this is the second wall). Nothing here runs SQL, spawns
//! processes, touches arbitrary paths or returns key material.
use crate::identity::Trust;
use crate::runtime::{Runtime, APP_ID};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{Manager, State, Url, WebviewWindow};

pub(crate) type Rt<'a> = State<'a, Mutex<Runtime>>;

pub fn local_ui(url: &Url) -> bool {
    ((url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || (["http", "https"].contains(&url.scheme()) && url.host_str() == Some("tauri.localhost")))
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
}
pub(crate) fn guard(w: &WebviewWindow) -> Result<(), String> {
    match w.url() {
        Ok(u) if w.label() == "main" && local_ui(&u) => Ok(()),
        _ => Err("LOCAL_ONLY".into()),
    }
}
pub(crate) fn now() -> i64 {
    let real = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
    // Debug and lab builds only (compiled out of the product): the lab simulates a register whose clock is wrong.
    #[cfg(any(debug_assertions, feature = "lab"))]
    let real = real + std::env::var("RUNLY_LR_CLOCK_OFFSET_MS").ok().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
    real
}
pub(crate) fn lock<'a>(rt: &'a Rt) -> Result<std::sync::MutexGuard<'a, Runtime>, String> {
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
    if via_edge { r.set_edge_link(edge)?; }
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

/// POS workspace: closed action set, authorization decided in Rust on every call.
#[tauri::command]
pub fn pos_cart(window: WebviewWindow, rt: Rt, action: String, args: Option<Value>) -> Result<Value, String> {
    guard(&window)?;
    let mut r = lock(&rt)?;
    let out = r.pos_cart(&action, &args.unwrap_or(Value::Null), now());
    // F04-D: the customer display mirrors only what Rust just authorized and completed.
    if let Ok(v) = &out { if v["ok"] != json!(false) && matches!(action.as_str(), "create" | "add" | "setQty" | "discount" | "accept" | "resume" | "prepare" | "cancel" | "suspend") {
        if let Some(((co, t), cfg)) = r.display_cfg() { drop(r); crate::display::after_cart((&co, &t), cfg, &action, v); crate::display::flush(window.app_handle()); }
    } }
    out
}

/// F02-C: cash session, movements, charge and local sales history. Closed action set, decided in Rust.
#[tauri::command]
pub fn pos_till(window: WebviewWindow, rt: Rt, action: String, args: Option<Value>) -> Result<Value, String> {
    guard(&window)?;
    let mut r = lock(&rt)?;
    let out = r.pos_till(&action, &args.unwrap_or(Value::Null), now());
    if matches!(action.as_str(), "chargeBegin" | "charge" | "chargeAbandon") {
        let res = match &out { Ok(v) if v["ok"] == json!(false) => None, Ok(v) => Some(Ok(v)), Err(e) => Some(Err(e.as_str())) };
        if let Some(res) = res { if let Some(((co, t), cfg)) = r.display_cfg() { drop(r); crate::display::after_till((&co, &t), cfg, &action, res); crate::display::flush(window.app_handle()); } }
    }
    out
}

/// Operator change or lock: the customer screen goes back to the welcome view.
fn display_reset(window: &WebviewWindow, r: &mut Runtime) {
    if let Some(((co, t), cfg)) = r.display_cfg() { crate::display::reset((&co, &t), cfg); crate::display::flush(window.app_handle()); }
}

/// F02-D: documents, printer configuration and print queue (no printing). Closed action set, decided in Rust.
#[tauri::command]
pub fn pos_doc(window: WebviewWindow, rt: Rt, action: String, args: Option<Value>) -> Result<Value, String> {
    guard(&window)?;
    lock(&rt)?.pos_doc(&action, &args.unwrap_or(Value::Null), now())
}

/// F02-D: the actions that talk to Windows printing. The runtime lock is NEVER held while the spooler works:
/// claim (lock) -> print (blocking thread, no lock) -> record the outcome (lock).
#[tauri::command]
pub async fn pos_print(window: WebviewWindow, rt: Rt<'_>, action: String, args: Option<Value>) -> Result<Value, String> {
    guard(&window)?;
    let a = args.unwrap_or(Value::Null);
    let blocking = |f: Box<dyn FnOnce() -> Result<Value, String> + Send>| async move { tauri::async_runtime::spawn_blocking(f).await.map_err(|_| "PRINT_THREAD".to_string())? };
    match action.as_str() {
        "printers" => {
            // Listing printers needs the same authorization as configuring one.
            if let Err(d) = lock(&rt)?.pos_doc("printer", &Value::Null, now()).and_then(|v| if v["ok"] == json!(false) { Err(v.to_string()) } else { Ok(v) }) { return Ok(serde_json::from_str(&d).unwrap_or(json!({ "ok": false, "reason": d }))); }
            blocking(Box::new(crate::print::printers)).await
        }
        "print" => {
            let job = a["jobId"].as_str().filter(|j| crate::runtime::is_uuid(j)).ok_or("INVALID_ARG:jobId")?.to_string();
            let task = match lock(&rt)?.doc_claim(&job, now())? { Ok(t) => t, Err(denied) => return Ok(denied) };
            let output = crate::print::lab_output_dir().map(|d| d.join(format!("{job}.pdf")));
            let t2 = task.clone();
            // F02-E: a hung spooler must not freeze the till. After the timeout the job becomes UNKNOWN (it may still
            // print) and is never resent automatically; the detached thread finishes or dies on its own.
            let outcome = tauri::async_runtime::spawn_blocking(move || {
                let (tx, rx) = std::sync::mpsc::channel();
                std::thread::spawn(move || {
                    if cfg!(debug_assertions) { if let Some(ms) = std::env::var("RUNLY_LR_PRINT_HANG_MS").ok().and_then(|v| v.parse::<u64>().ok()) { std::thread::sleep(std::time::Duration::from_millis(ms)); } }
                    let _ = tx.send(crate::print::print(&t2, output.as_deref()));
                });
                rx.recv_timeout(spooler_timeout()).unwrap_or_else(|_| Err("SPOOLER_TIMEOUT".to_string()))
            }).await.map_err(|_| "PRINT_THREAD".to_string())?;
            let spooler = match &outcome { Ok(id) => { let (p, id) = (task.printer.clone(), *id); blocking(Box::new(move || Ok(crate::print::job_status(&p, id)))).await.unwrap_or(Value::Null) } Err(_) => Value::Null };
            let rec = lock(&rt)?.doc_finish(&job, &outcome, now())?;
            Ok(json!({ "ok": outcome.is_ok(), "job": rec, "error": outcome.err(), "spooler": spooler }))
        }
        // F04-B: device registry, LAN probe, serial/Bluetooth ports and the drawer. Authorization is decided in Rust per action.
        "deviceSave" => {
            let tcp = a["transport"] == json!("TCP") && a["kind"] == json!("PRINTER");
            let pinned = if tcp {
                let host = a["host"].as_str().filter(|h| !h.is_empty() && h.len() <= 253).ok_or("INVALID_ARG:host")?.to_string();
                let port = a["port"].as_i64().unwrap_or(i64::from(crate::transport::DEFAULT_PORT));
                let port = u16::try_from(port).map_err(|_| "DEST_PORT_NOT_ALLOWED".to_string())?;
                // DNS happens HERE, outside the runtime lock; the validated address is what gets stored and used afterwards.
                match blocking(Box::new(move || crate::transport::resolve_for_save(&host, port).map(|ip| json!(ip.to_string())))).await {
                    Ok(v) => v.as_str().map(String::from),
                    Err(code) => return Ok(json!({ "ok": false, "reason": code })),
                }
            } else { None };
            let com_ok = a["transport"] != json!("BLUETOOTH_COM") || a["target"].as_str().is_some_and(|t| crate::transport::com_ports().iter().any(|p| p.name == t && p.bluetooth));
            lock(&rt)?.device_save(&a, pinned, com_ok, now())
        }
        "probe" => {
            let auth = lock(&rt)?.pos_doc("manageCheck", &Value::Null, now())?;
            if auth["ok"] == json!(false) { return Ok(auth); }
            let host = a["host"].as_str().filter(|h| !h.is_empty() && h.len() <= 253).ok_or("INVALID_ARG:host")?.to_string();
            let port = u16::try_from(a["port"].as_i64().unwrap_or(i64::from(crate::transport::DEFAULT_PORT))).map_err(|_| "DEST_PORT_NOT_ALLOWED".to_string())?;
            let cm = a["connectTimeoutMs"].as_u64().unwrap_or(3000).clamp(300, 15000);
            let r = blocking(Box::new(move || {
                let ip = crate::transport::resolve_for_save(&host, port)?.to_string();
                crate::transport::probe_tcp(&crate::transport::Net { ip: &ip, port, connect_ms: cm, write_ms: 0 })?;
                Ok(json!({ "ok": true }))
            })).await;
            // "reachable" is the only level a probe can reach: no byte is sent, so nothing is known about paper.
            Ok(match r { Ok(_) => json!({ "ok": true, "reachable": true, "level": "REACHABLE" }), Err(code) => json!({ "ok": true, "reachable": false, "code": code }) })
        }
        "ports" => {
            let auth = lock(&rt)?.pos_doc("manageCheck", &Value::Null, now())?;
            if auth["ok"] == json!(false) { return Ok(auth); }
            blocking(Box::new(|| Ok(json!({ "ok": true, "ports": crate::transport::com_ports().iter().map(|p| json!({ "name": p.name, "bluetooth": p.bluetooth, "simulated": p.simulated })).collect::<Vec<_>>(),
                "note": "Bluetooth Classic por puerto COM virtual de Windows; BLE no se trata como serie." })))).await
        }
        // F04-D: scales, label printers and the customer display (registry + validation in Rust; ports checked here).
        "peripheralSave" => {
            let kind = a["kind"].as_str().unwrap_or("").to_string();
            let tgt = a["target"].as_str().unwrap_or("").to_string();
            let tcp = kind == "LABEL_PRINTER" && a["transport"] == json!("TCP");
            let pinned = if tcp {
                let host = a["host"].as_str().filter(|h| !h.is_empty() && h.len() <= 253).ok_or("INVALID_ARG:host")?.to_string();
                let port = u16::try_from(a["port"].as_i64().unwrap_or(i64::from(crate::transport::DEFAULT_PORT))).map_err(|_| "DEST_PORT_NOT_ALLOWED".to_string())?;
                match blocking(Box::new(move || crate::transport::resolve_for_save(&host, port).map(|ip| json!(ip.to_string())))).await { Ok(v) => v.as_str().map(String::from), Err(code) => return Ok(json!({ "ok": false, "reason": code })) }
            } else { None };
            let bt = a["transport"] == json!("BLUETOOTH_COM");
            if kind == "LABEL_PRINTER" && a["transport"] == json!("WINDOWS_RAW") {
                // A label printer on the spooler must be a real, non-virtual Windows printer the person picked (never
                // OneNote/PDF/XPS/Fax, never an automatic choice); in lab builds the controlled sink is also accepted.
                let ok = (tgt == crate::print::LAB_SINK_PRINTER && crate::print::lab_raw_sink().is_some())
                    || blocking(Box::new(|| crate::print::printers())).await.ok().and_then(|v| v["printers"].as_array().cloned()).is_some_and(|list| list.iter().any(|p| p["name"] == json!(tgt) && p["virtual"] != json!(true)));
                return lock(&rt)?.peripheral_save(&a, None, ok, now());
            }
            if kind == "DISPLAY" {
                let ok = crate::display::monitors(window.app_handle()).iter().any(|m| m.name == tgt);
                return lock(&rt)?.peripheral_save(&a, None, ok, now());
            }
            let port_ok = blocking(Box::new(move || Ok(json!(if kind == "SCALE" { crate::scale::port_allowed(&tgt) } else if bt { crate::transport::com_ports().iter().any(|p| p.name == tgt && p.bluetooth) } else { true })))).await? == json!(true);
            lock(&rt)?.peripheral_save(&a, pinned, port_ok, now())
        }
        "peripherals" => lock(&rt)?.peripherals(now()),
        "labelTemplates" => { let auth = lock(&rt)?.peripherals(now())?; if auth["ok"] == json!(false) { return Ok(auth); } Ok(json!({ "ok": true, "templates": crate::label::templates(), "maxQuantity": crate::label::MAX_QTY, "supervisorQuantity": crate::label::SUPERVISOR_QTY })) }
        "labelPreview" | "labelPrint" => lock(&rt)?.label_request(&a, action == "labelPrint", now()),
        "labelConfirm" => lock(&rt)?.label_confirm(&a, now()),
        "displayMonitors" | "displayOpen" | "displayClose" | "displayStatus" | "displayTest" => {
            let manage = matches!(action.as_str(), "displayMonitors" | "displayTest");
            let app = window.app_handle().clone();
            let cfg = {
                let mut r = lock(&rt)?;
                if let Err(d) = r.display_gate(manage, now())? { return Ok(d); }
                r.display_cfg()
            };
            if action == "displayMonitors" { return Ok(json!({ "ok": true, "monitors": crate::display::monitors_json(&app) })); }
            if action == "displayClose" { crate::display::close(&app, true); return Ok(json!({ "ok": true, "status": crate::display::status(&app) })); }
            let Some(((co, term), cfg)) = cfg else { return Ok(json!({ "ok": false, "reason": "DISPLAY_NOT_CONFIGURED", "status": crate::display::status(&app) })); };
            match action.as_str() {
                "displayStatus" => {
                    let present = crate::display::monitors(&app).iter().any(|m| Some(m.name.as_str()) == cfg["monitor"].as_str());
                    Ok(json!({ "ok": true, "status": crate::display::status(&app), "monitorPresent": present, "monitor": cfg["monitor"], "mode": cfg["mode"] }))
                }
                "displayTest" => { crate::display::test((&co, &term), cfg); crate::display::flush(&app); Ok(json!({ "ok": true, "status": crate::display::status(&app) })) }
                _ => Ok(crate::display::open(&app, (&co, &term), &cfg, a["auto"] == json!(true))),
            }
        }
        "scalePorts" => {
            let auth = lock(&rt)?.pos_doc("manageCheck", &Value::Null, now())?;
            if auth["ok"] == json!(false) { return Ok(auth); }
            blocking(Box::new(|| Ok(json!({ "ok": true, "ports": crate::scale::ports(), "protocols": crate::scale::PROTOCOLS, "units": crate::scale::UNITS, "bauds": crate::scale::BAUDS })))).await
        }
        "scaleRead" | "scaleTest" | "scaleTare" => {
            let id = a["deviceId"].as_str().filter(|j| crate::runtime::is_uuid(j)).ok_or("INVALID_ARG:deviceId")?.to_string();
            let t = match lock(&rt)?.scale_target(&id, action != "scaleRead", now())? { Ok(t) => t, Err(d) => return Ok(d) };
            // A reading never adds anything to a sale: the only contexts are a preview and the hub test.
            let ctx = if action == "scaleRead" { a["context"].as_str().filter(|c| *c == "PREVIEW").unwrap_or("PREVIEW") } else { "TEST" }.to_string();
            let (tare, test) = (action == "scaleTare", action == "scaleTest");
            blocking(Box::new(move || {
                use crate::scale::{exchange, parse, Cmd};
                let started = std::time::Instant::now();
                let mut raw = vec![];
                let mut ask = |cmd: Cmd| { let line = exchange(&t.serial, cmd); if let Ok(l) = &line { raw.push(l.clone()); } line.and_then(|l| parse(cmd, &l)) };
                let tare_result = if tare { Some(ask(Cmd::Tare)) } else { None };
                let w = ask(Cmd::Immediate);
                let tv = if t.read_tare && w.is_ok() { Some(ask(Cmd::TareQuery)) } else { None };
                let ev = crate::scale::event(&t.device_id, &t.serial.port, &t.unit, w, tv, Some(&ctx), now());
                let mut out = json!({ "ok": true, "event": ev, "ms": started.elapsed().as_millis() as u64 });
                if test { out["raw"] = json!(raw); }
                if let Some(r) = tare_result { out["tare"] = match r { Ok(crate::scale::Frame::Tare { value, unit }) => json!({ "status": "TARED", "value": value.text(), "unit": unit, "source": "SCALE" }), Ok(crate::scale::Frame::Busy) => json!({ "status": "BUSY" }), Ok(_) => json!({ "status": "REFUSED_BY_SCALE" }), Err(e) => json!({ "status": "FAILED", "error": e }) }; }
                Ok(out)
            })).await
        }
        "drawerOpen" => {
            let req = lock(&rt)?.drawer_request(&a, now())?;
            if req["ok"] != json!(true) || req["replayed"] == json!(true) { return Ok(req); }
            let id = req["actionId"].as_str().ok_or("ACTION_ID")?.to_string();
            run_action(&rt, &id).await
        }
        "diagnosticsExport" => {
            let d = lock(&rt)?.pos_doc("diagnostics", &Value::Null, now())?;
            if d["ok"] == json!(false) { return Ok(d); }
            let dir = export_dir(&window)?.parent().map(|p| p.join("Diagnosticos")).ok_or("EXPORT_DIR")?;
            let dir = if cfg!(debug_assertions) && std::env::var("RUNLY_LR_EXPORT_DIR").is_ok() { export_dir(&window)? } else { dir };
            std::fs::create_dir_all(&dir).map_err(|_| "EXPORT_DIR")?;
            let path = dir.join(format!("diagnostico-dispositivos-{}.json", now()));
            std::fs::write(&path, serde_json::to_vec_pretty(&d).map_err(|_| "EXPORT_WRITE")?).map_err(|_| "EXPORT_WRITE")?;
            Ok(json!({ "ok": true, "path": path.to_string_lossy() }))
        }
        "actionsFlush" => {
            let ids = match lock(&rt)?.actions_pending(now())? { Ok(v) => v, Err(d) => return Ok(d) };
            let mut out = vec![];
            for id in ids { out.push(match run_action(&rt, &id).await { Ok(v) => v, Err(e) => json!({ "ok": false, "actionId": id, "error": e }) }); }
            Ok(json!({ "ok": true, "actions": out }))
        }
        "export" => {
            let kind = a["kind"].as_str().filter(|k| ["SALE", "CASH_CLOSE", "REFUND"].contains(k)).ok_or("INVALID_ARG:kind")?.to_string();
            let id = a["id"].as_str().filter(|j| crate::runtime::is_uuid(j)).ok_or("INVALID_ARG:id")?.to_string();
            let (title, html, mut task) = match lock(&rt)?.doc_export(&kind, Some(&id), now())? { Ok(v) => v, Err(denied) => return Ok(denied) };
            let dir = export_dir(&window)?;
            std::fs::create_dir_all(&dir).map_err(|_| "EXPORT_DIR")?;
            let safe: String = title.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).take(60).collect();
            let base = dir.join(format!("{safe}-{}", now()));
            if a["format"] == "PDF" {
                // Silent PDF through the Windows virtual printer, to a path chosen here (never a dialog).
                let pdf = blocking(Box::new(crate::print::printers)).await?["printers"].as_array().and_then(|l| l.iter().find(|p| p["virtualPdf"] == json!(true)).and_then(|p| p["name"].as_str().map(String::from)));
                if let Some(printer) = pdf {
                    task.printer = printer;
                    let path = base.with_extension("pdf");
                    let p2 = path.clone();
                    let r = tauri::async_runtime::spawn_blocking(move || crate::print::print(&task, Some(&p2))).await.map_err(|_| "PRINT_THREAD".to_string())?;
                    // The spooler writes the file asynchronously; report the path and whether it already exists.
                    return Ok(json!({ "ok": r.is_ok(), "format": "PDF", "path": path.to_string_lossy(), "error": r.err(), "written": path.exists() }));
                }
            }
            let path = base.with_extension("html");
            std::fs::write(&path, html).map_err(|_| "EXPORT_WRITE")?;
            Ok(json!({ "ok": true, "format": "HTML", "path": path.to_string_lossy(), "pdfUnavailable": a["format"] == "PDF" }))
        }
        _ => Err("UNKNOWN_ACTION".into()),
    }
}

/// F04-B: claim (lock) -> send (blocking thread, no lock, bounded) -> record the outcome (lock). An uncertain result is
/// recorded as UNKNOWN and never repeated by the system.
async fn run_action(rt: &Rt<'_>, id: &str) -> Result<Value, String> {
    let task = match lock(rt)?.action_claim(id, now())? { Ok(t) => t, Err(denied) => return Ok(denied) };
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || { let _ = tx.send(crate::print::print(&task, None)); });
        rx.recv_timeout(spooler_timeout()).unwrap_or_else(|_| Err("SPOOLER_TIMEOUT".to_string()))
    }).await.map_err(|_| "PRINT_THREAD".to_string())?;
    let rec = lock(rt)?.action_finish(id, &outcome, now())?;
    Ok(json!({ "ok": outcome.is_ok(), "action": rec, "error": outcome.err() }))
}

/// Exports go to Documents\Runly POS\Comprobantes (debug builds: RUNLY_LR_EXPORT_DIR for the lab). Never a path from the UI.
fn export_dir(window: &WebviewWindow) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    if cfg!(debug_assertions) { if let Ok(d) = std::env::var("RUNLY_LR_EXPORT_DIR") { if !d.is_empty() { return Ok(d.into()); } } }
    Ok(window.app_handle().path().document_dir().map_err(|_| "EXPORT_DIR")?.join("Runly POS").join("Comprobantes"))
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

fn spooler_timeout() -> std::time::Duration {
    let lab = if cfg!(debug_assertions) { std::env::var("RUNLY_LR_SPOOLER_TIMEOUT_MS").ok().and_then(|v| v.parse::<u64>().ok()) } else { None };
    std::time::Duration::from_millis(lab.unwrap_or(45_000))
}

pub(crate) fn https_or_debug(base: &str) -> Result<String, String> {
    let base = base.trim_end_matches('/').to_string();
    if base.starts_with("https://") || (cfg!(debug_assertions) && base.starts_with("http://")) { Ok(base) } else { Err("HTTPS_REQUIRED".into()) }
}

/// One sync round: send due operations (same op ids on every retry), then download catalog changes by cursor.
/// The runtime lock is never held across a network call.
#[tauri::command]
pub async fn sync_run(window: WebviewWindow, rt: Rt<'_>, base_url: String, real: Option<bool>) -> Result<Value, String> {
    guard(&window)?;
    let base = https_or_debug(&base_url)?;
    let http = crate::net::client_pinned(15, lock(&rt)?.edge_pin_for(&base)?.as_deref())?;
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
            Err(e) => Err(crate::net::reason(&e).into()),
        };
        let mut r = lock(&rt)?;
        match outcome {
            // A cut-off answer is the same as no answer: the server may have applied the batch, and resending
            // the same op ids is what resolves it.
            Ok(reply) => summary["push"] = r.store_mut()?.apply_push_reply(&sent, &reply, local_max, now())?,
            Err(code) => { r.store_mut()?.push_failed(&sent, &code, now())?; summary["push"] = json!({ "error": code }); }
        }
    }
    // F02-E: commercial operations (sessions, sales + receipts, movements, closes) go to the instance's dedicated
    // endpoint, independent of the catalog pull below; acks are verified before anything is marked consolidated.
    if real.unwrap_or(false) {
        summary["commerce"] = crate::commerce_cmd::commerce_push(&rt, &http, &base, &device_id, &instance_id).await;
        if summary["commerce"]["revoked"] == json!(true) {
            // Same contract as a 410 on the generic push: callers read summary.revoked.
            summary["revoked"] = json!(true);
            let r = lock(&rt)?;
            let status = r.store.as_ref().map(|s| s.sync_status(&company_id, now())).transpose()?;
            return Ok(json!({ "ok": true, "summary": summary, "status": status, "revoked": true }));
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
            Ok(r) => {
                // 410 on a device-authenticated request means the instance revoked this device: stop operating now,
                // not at the next renewal. Pending work stays deliverable and recoverable.
                let gone = r.status().as_u16() == 410;
                summary["pull"] = json!({ "error": crate::net::answer_reason(r).await });
                if gone { lock(&rt)?.apply_revocation(now())?; summary["revoked"] = json!(true); }
                break;
            }
            Err(e) => { summary["pull"] = json!({ "error": crate::net::reason(&e) }); break; }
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
    if real && summary["pull"]["error"].is_null() { summary["commercial"] = commercial_sync(&rt, &http, &base, &device_id, &company_id, &instance_id).await; }
    let r = lock(&rt)?;
    let status = r.store.as_ref().map(|s| s.sync_status(&company_id, now())).transpose()?;
    Ok(json!({ "ok": true, "summary": summary, "status": status }))
}

/// F02-B: terminal stock quota and folio lease, both signed with the device key (no user session).
/// A lost reply to the lease request is retried with the SAME request id, so the instance returns the same range.
async fn commercial_sync(rt: &Rt<'_>, http: &reqwest::Client, base: &str, device_id: &str, company_id: &str, instance_id: &str) -> Value {
    let mut out = json!({});
    let ctx = match lock(rt).and_then(|r| r.pos_terminal()) { Ok(Some(t)) => t, _ => return out };
    // 1. quotas (never under an Edge: its ledger is the only stock authority, a register holds no quota)
    let path = "/offline-devices/sync/stock-quotas";
    let ts = now();
    if !crate::store::edge_mode() { if let Ok(proof) = lock(rt).and_then(|r| r.sign_sync(instance_id, device_id, ts, path.as_bytes())) {
        match http.get(format!("{base}{path}")).header("x-runly-device", device_id).header("x-runly-timestamp", ts.to_string()).header("x-runly-proof", proof).send().await {
            Ok(r) if r.status().is_success() => {
                let body: Value = r.json().await.unwrap_or(Value::Null);
                let list = body["quotas"].as_array().cloned().unwrap_or_default();
                out["quotas"] = lock(rt).and_then(|mut r| r.store_mut()?.quota_install(company_id, &ctx, &list, now())).unwrap_or_else(|e| json!({ "error": e }));
            }
            Ok(r) => out["quotas"] = json!({ "error": format!("HTTP_{}", r.status().as_u16()) }),
            Err(e) => out["quotas"] = json!({ "error": crate::net::reason(&e) }),
        }
    } }
    // 1b. F02-D receipt profile (header, messages, validated logo) kept for offline documents
    let path = "/offline-devices/sync/receipt-profile";
    let ts = now();
    if let Ok(proof) = lock(rt).and_then(|r| r.sign_sync(instance_id, device_id, ts, path.as_bytes())) {
        match http.get(format!("{base}{path}")).header("x-runly-device", device_id).header("x-runly-timestamp", ts.to_string()).header("x-runly-proof", proof).send().await {
            Ok(r) if r.status().is_success() => {
                let body: Value = r.json().await.unwrap_or(Value::Null);
                out["receiptProfile"] = lock(rt).and_then(|mut r| r.store_mut()?.profile_install(company_id, &body["profile"], now())).unwrap_or_else(|e| json!({ "error": e }));
            }
            Ok(r) => out["receiptProfile"] = json!({ "error": format!("HTTP_{}", r.status().as_u16()) }),
            Err(e) => out["receiptProfile"] = json!({ "error": crate::net::reason(&e) }),
        }
    }
    // 2. folio lease when the device has little or nothing left (or never had one)
    let (need, req, epoch) = match lock(rt).and_then(|mut r| r.folio_lease_need(company_id)) { Ok(v) => v, Err(_) => return out };
    if need {
        let high = lock(rt).and_then(|r| r.store.as_ref().ok_or_else(|| "STORE_UNAVAILABLE".to_string())?.folio_high_water(company_id)).unwrap_or(0);
        let body = serde_json::to_vec(&json!({ "requestId": req, "restoreEpoch": epoch, "size": 500, "highWater": high })).unwrap_or_default();
        let ts = now();
        if let Ok(proof) = lock(rt).and_then(|r| r.sign_sync(instance_id, device_id, ts, &body)) {
            let url = format!("{base}/offline-devices/sync/folio-lease");
            match http.post(url).header("x-runly-device", device_id).header("x-runly-timestamp", ts.to_string()).header("x-runly-proof", proof).header("content-type", "application/json").body(body).send().await {
                Ok(r) if r.status().is_success() => {
                    let b: Value = r.json().await.unwrap_or(Value::Null);
                    out["folio"] = lock(rt).and_then(|mut r| r.folio_lease_install(company_id, &b, now())).unwrap_or_else(|e| json!({ "error": e }));
                }
                Ok(r) => { let code = r.json::<Value>().await.ok().and_then(|v| v["code"].as_str().map(String::from)); out["folio"] = json!({ "error": code.unwrap_or_else(|| "HTTP".into()) }); }
                Err(e) => out["folio"] = json!({ "error": crate::net::reason(&e) }),
            }
        }
    }
    out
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
    // Unpaid carts travel apart from confirmed operations: they are drafts and never become sales by being recovered.
    let drafts = match r.store.as_ref() { Some(st) => st.draft_export()?, None => vec![] };
    Ok(json!({ "ok": true, "reason": reason, "items": items, "unpaidDrafts": drafts }))
}

/// F02-F: what this binary is (for the diagnostics screen and support). No secrets, no business data.
#[tauri::command]
pub fn app_info(app: tauri::AppHandle, window: WebviewWindow) -> Result<Value, String> {
    guard(&window)?;
    let p = app.package_info();
    Ok(json!({
        "product": p.name, "version": p.version.to_string(), "identifier": app.config().identifier, "build": crate::net::BUILD_KIND,
        "appId": crate::runtime::APP_ID, "runtime": env!("CARGO_PKG_VERSION"),
        "localSchema": crate::store::migrations::MIGRATIONS.last().map(|m| m.version), "sqlite": rusqlite::version(),
        "protocols": { "provision": "runly.offline-provision/v1", "renew": "runly.offline-renew/v1", "sale": "runly.sale-envelope/v2", "receipt": "runly.receipt-snapshot/v2",
            "refund": "runly.refund/v1", "refundRelease": "runly.refund-release/v1", "refundReceipt": "runly.refund-snapshot/v1", "ack": "runly.commerce-ack/v1" },
        "tls": if cfg!(debug_assertions) { "debug: http loopback allowed" } else if cfg!(feature = "lab") { "https only; may add one laboratory CA root" } else { "https only; public web PKI roots" },
    }))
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
