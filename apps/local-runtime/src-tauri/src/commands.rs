//! Scoped native commands. Each one checks that it was invoked by the packaged UI of the main window (the
//! capability already denies remote origins; this is the second wall). Nothing here runs SQL, spawns
//! processes, touches arbitrary paths or returns key material.
use crate::runtime::Runtime;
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

#[tauri::command]
pub fn local_catalog_search(window: WebviewWindow, rt: Rt, query: Option<String>, limit: Option<i64>, after: Option<String>) -> Result<Value, String> {
    guard(&window)?;
    lock(&rt)?.catalog_search(query.as_deref().unwrap_or("").chars().take(80).collect::<String>().as_str(), limit.unwrap_or(25), after, now())
}

/// AirFlow D2: cached product photos as data: URLs (at most 200 refs per call).
#[tauri::command]
pub fn catalog_images(window: WebviewWindow, rt: Rt, refs: Vec<String>) -> Result<Value, String> {
    guard(&window)?;
    lock(&rt)?.catalog_images(&refs.into_iter().take(200).collect::<Vec<_>>(), now())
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
pub(crate) fn display_reset(window: &WebviewWindow, r: &mut Runtime) {
    if let Some(((co, t), cfg)) = r.display_cfg() { crate::display::reset((&co, &t), cfg); crate::display::flush(window.app_handle()); }
}

/// F02-D: documents, printer configuration and print queue (no printing). Closed action set, decided in Rust.
#[tauri::command]
pub fn pos_doc(window: WebviewWindow, rt: Rt, action: String, args: Option<Value>) -> Result<Value, String> {
    guard(&window)?;
    lock(&rt)?.pos_doc(&action, &args.unwrap_or(Value::Null), now())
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

pub(crate) fn https_or_debug(base: &str) -> Result<String, String> {
    let base = base.trim_end_matches('/').to_string();
    if base.starts_with("https://") || (cfg!(debug_assertions) && base.starts_with("http://")) { Ok(base) } else { Err("HTTPS_REQUIRED".into()) }
}

/// F04-E: functional build identity (source hash, local schema, app id, build kind), read from the executable by the lab
/// preflight without launching it. No secrets: a hash of the sources it was built from.
#[used]
pub static BUILD_MARK: &str = env!("RUNLY_LR_BUILD_MARK");

/// F02-F: what this binary is (for the diagnostics screen and support). No secrets, no business data.
#[tauri::command]
pub fn app_info(app: tauri::AppHandle, window: WebviewWindow) -> Result<Value, String> {
    guard(&window)?;
    let p = app.package_info();
    Ok(json!({
        "product": p.name, "version": p.version.to_string(), "identifier": app.config().identifier, "build": crate::net::BUILD_KIND,
        "appId": crate::runtime::APP_ID, "runtime": env!("CARGO_PKG_VERSION"), "buildMark": BUILD_MARK,
        "localSchema": crate::store::migrations::MIGRATIONS.last().map(|m| m.version), "sqlite": rusqlite::version(),
        "protocols": { "provision": "runly.offline-provision/v1", "renew": "runly.offline-renew/v1", "sale": "runly.sale-envelope/v2", "receipt": "runly.receipt-snapshot/v2",
            "refund": "runly.refund/v1", "refundRelease": "runly.refund-release/v1", "refundReceipt": "runly.refund-snapshot/v1", "ack": "runly.commerce-ack/v1" },
        "tls": if cfg!(debug_assertions) { "debug: http loopback allowed" } else if cfg!(feature = "lab") { "https only; may add one laboratory CA root" } else { "https only; public web PKI roots" },
    }))
}
