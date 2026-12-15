//! F03-D checkpoint 2: supervised commercial contingency under a Runly Edge. While the Edge is reachable the register
//! PREPARES: it installs the contingency quotas the Edge reserved for it (stock the Edge can no longer sell to anyone
//! else) and an exclusive contingency folio lease. If the Edge becomes unreachable, a supervisor may ACTIVATE the
//! contingency: the register then sells with the F02 autonomous engine (CONFIRMED_LOCAL, quotas, outbox) in the same
//! parent cash session. Activation is refused while any operation has an unknown result (it stays pending for the
//! Edge, never replayed here). On RETURN the register delivers everything to the Edge over the pinned channel; the Edge
//! consumes the contingency quota for each sale, and Edge mode resumes once every contingency sale is consolidated.
//! States: EDGE_CONNECTED, EDGE_UNREACHABLE, RECOVERY_REQUIRED, CONTINGENCY_READY, CONTINGENCY_ACTIVE, RECONCILING,
//! EDGE_RESTORED, BLOCKED.
use crate::commands::{guard, https_or_debug, lock, now, Rt};
use crate::commerce_cmd::commerce_push;
use crate::runtime::cap;
use rusqlite::params;
use serde_json::{json, Value};
use tauri::WebviewWindow;

const CONTINGENCY_LEASE: i64 = 200;

fn set_flag(on: bool) { crate::store::CONTINGENCY.store(on, std::sync::atomic::Ordering::Relaxed); }

/// Base URL and pinned client of the linked Edge, plus the sync identity.
fn link(rt: &Rt<'_>, timeout: u64) -> Result<(String, reqwest::Client, String, String, String, String), String> {
    let r = lock(rt)?;
    let edge = r.identity()?.edge.ok_or("NOT_EDGE_LINKED")?;
    let (device, company, instance) = r.sync_context()?;
    let terminal = r.pos_terminal()?.ok_or("NO_TERMINAL")?;
    let base = https_or_debug(&edge.base)?;
    let http = crate::net::client_pinned(timeout, r.edge_pin_for(&base)?.as_deref())?;
    Ok((base, http, device, company, instance, terminal))
}

async fn reachable(http: &reqwest::Client, base: &str) -> bool {
    matches!(http.get(format!("{base}/edge/identity")).send().await, Ok(r) if r.status().is_success())
}

/// Operations whose result the Edge never confirmed (sent or not, nothing came back): money or session at stake.
fn unknown_results(rt: &Rt<'_>) -> Result<i64, String> {
    let r = lock(rt)?;
    let st = r.store.as_ref().ok_or("STORE_UNAVAILABLE")?;
    st.conn.query_row("SELECT COUNT(*) FROM outbox o JOIN journal j USING(op_id) WHERE o.state IN ('PENDING','IN_FLIGHT','RETRYABLE') AND j.op_type LIKE 'commerce.%' AND o.op_id NOT IN (SELECT s.op_id FROM sale s JOIN contingency_sale c ON c.sale_id=s.sale_id)", [], |x| x.get(0)).map_err(crate::store::db_err)
}

/// The contingency grant installed on this register: valid quotas and an exclusive lease with numbers left.
fn grant(rt: &Rt<'_>, company: &str) -> Result<Value, String> {
    let r = lock(rt)?;
    let st = r.store.as_ref().ok_or("STORE_UNAVAILABLE")?;
    let quotas = st.quota_status(company, now())?;
    let mut folio = st.folio_status(company)?;
    // F04-E: only this terminal's series (a previous terminal's lease is evidence, not a grant for this one).
    if let (Some(t), Some(list)) = (r.pos_terminal()?, folio["series"].as_array_mut()) { list.retain(|s| s["terminalId"] == t.as_str()); }
    let lease_left: i64 = folio["series"].as_array().into_iter().flatten().filter(|s| s["status"] == "ACTIVE").map(|s| s["contingencyRemaining"].as_i64().unwrap_or(0)).sum();
    let live = quotas["quotas"].as_array().into_iter().flatten().filter(|q| q["expired"] != json!(true) && q["available"].as_f64().unwrap_or(0.0) > 0.0).count();
    let restore_blocked = folio["series"].as_array().into_iter().flatten().flat_map(|s| s["leases"].as_array().cloned().unwrap_or_default()).any(|l| l["purpose"] == "CONTINGENCY" && l["status"] == "ACTIVE" && l["usable"] == json!(false));
    Ok(json!({ "quotas": live, "leaseRemaining": lease_left, "valid": live > 0 && lease_left > 0, "recoveryRequired": restore_blocked }))
}

fn state_meta(rt: &Rt<'_>) -> Result<Option<Value>, String> {
    let r = lock(rt)?;
    Ok(r.store.as_ref().ok_or("STORE_UNAVAILABLE")?.meta("contingency")?.and_then(|m| serde_json::from_str(&m).ok()))
}

async fn compute(rt: &Rt<'_>) -> Result<Value, String> {
    let (base, http, _, company, _, _) = link(rt, 4)?;
    if let Some(m) = state_meta(rt)? { return Ok(json!({ "ok": true, "state": if m["state"] == "RECONCILING" { "RECONCILING" } else { "CONTINGENCY_ACTIVE" }, "contingency": m, "grant": grant(rt, &company)? })); }
    let up = reachable(&http, &base).await;
    let g = grant(rt, &company)?;
    let unknown = unknown_results(rt)?;
    let (state, reason) = if up { ("EDGE_CONNECTED", Value::Null) }
        else if g["recoveryRequired"] == json!(true) { ("RECOVERY_REQUIRED", json!("LEASE_FROM_BEFORE_RESTORE")) }
        else if unknown > 0 { ("BLOCKED", json!("UNKNOWN_RESULTS_PENDING")) }
        else if g["valid"] != json!(true) { ("EDGE_UNREACHABLE", json!("NO_CONTINGENCY_GRANT")) }
        else { ("CONTINGENCY_READY", Value::Null) };
    Ok(json!({ "ok": true, "state": state, "reason": reason, "edgeReachable": up, "grant": g, "unknownResults": unknown }))
}

/// While connected: installs the contingency quotas the Edge reserved for this register and an exclusive contingency lease.
#[tauri::command]
pub async fn edge_contingency_prepare(window: WebviewWindow, rt: Rt<'_>) -> Result<Value, String> {
    guard(&window)?;
    let (base, http, device, company, instance, terminal) = link(&rt, 15)?;
    let path = "/offline-devices/sync/stock-quotas";
    let t = now();
    let proof = lock(&rt)?.sign_sync(&instance, &device, t, path.as_bytes())?;
    let r = http.get(format!("{base}{path}")).header("x-runly-device", &device).header("x-runly-timestamp", t.to_string()).header("x-runly-proof", proof).header("x-runly-quantity", "exact-v1").send().await.map_err(|e| crate::net::reason(&e).to_string())?; // CP3-C: without the contract the Edge withholds measured (kg, L, m) quotas
    if !r.status().is_success() { return Err(crate::net::answer_reason(r).await); }
    let list = r.json::<Value>().await.map_err(|_| "BAD_RESPONSE")?["quotas"].as_array().cloned().unwrap_or_default();
    let quotas = lock(&rt)?.store_mut()?.quota_install(&company, &terminal, &list, now())?;
    // Same request id until installed: a lost reply returns the same range, never a second one.
    let (req, epoch) = { let mut r = lock(&rt)?; let st = r.store_mut()?; let req = match st.meta("contingency_lease_req")? { Some(x) => x, None => { let x = crate::runtime::uuid_v4()?; st.set_meta("contingency_lease_req", &x)?; x } }; (req, st.restore_epoch()?) };
    let body = serde_json::to_vec(&json!({ "requestId": req, "restoreEpoch": epoch, "size": CONTINGENCY_LEASE, "purpose": "CONTINGENCY", "highWater": lock(&rt)?.store.as_ref().ok_or("STORE_UNAVAILABLE")?.folio_high_water(&company)? })).map_err(|e| e.to_string())?;
    let t = now();
    let proof = lock(&rt)?.sign_sync(&instance, &device, t, &body)?;
    let r = http.post(format!("{base}/offline-devices/sync/folio-lease")).header("content-type", "application/json").header("x-runly-device", &device).header("x-runly-timestamp", t.to_string()).header("x-runly-proof", proof).body(body).send().await.map_err(|e| crate::net::reason(&e).to_string())?;
    if !r.status().is_success() { return Err(crate::net::answer_reason(r).await); }
    let mut b: Value = r.json().await.map_err(|_| "BAD_RESPONSE")?;
    b["lease"]["purpose"] = json!("CONTINGENCY");
    let lease = { let mut r = lock(&rt)?; let out = r.folio_lease_install(&company, &b, now())?; r.store_mut()?.conn.execute("DELETE FROM runtime_meta WHERE key='contingency_lease_req'", []).map_err(crate::store::db_err)?; r.audit(now(), "contingency-prepared", None)?; out };
    Ok(json!({ "ok": true, "quotas": quotas, "lease": lease, "grant": grant(&rt, &company)? }))
}

#[tauri::command]
pub async fn edge_contingency_status(window: WebviewWindow, rt: Rt<'_>) -> Result<Value, String> {
    guard(&window)?;
    compute(&rt).await
}

/// Supervised activation: a DIFFERENT enrolled supervisor proves their PIN. Only from CONTINGENCY_READY.
#[tauri::command]
pub async fn edge_contingency_activate(window: WebviewWindow, rt: Rt<'_>, args: Value) -> Result<Value, String> {
    guard(&window)?;
    let status = compute(&rt).await?;
    if status["state"] != "CONTINGENCY_READY" { return Ok(json!({ "ok": false, "state": status["state"], "reason": status["reason"] })); }
    let t = now();
    let mut r = lock(&rt)?;
    let (id, user) = match r.gate(&cap("sale.create"), "create", t)? { Ok(v) => v, Err(denied) => return Ok(denied) };
    let claims = r.claims(&id).ok_or("NOT_PROVISIONED")?;
    if !args["approver"].is_object() { return Ok(json!({ "ok": false, "reason": "SUPERVISOR_REQUIRED" })); }
    let approver = match r.approver(&claims, &user, &args, &cap("sale.create"), "contingency-activated", t)? { Ok(Some(a)) => a, Ok(None) => return Ok(json!({ "ok": false, "reason": "SUPERVISOR_REQUIRED" })), Err(d) => return Ok(d) };
    let (company, terminal) = (id.company_id.clone().ok_or("NOT_PROVISIONED")?, claims["terminalId"].as_str().ok_or("NO_TERMINAL")?.to_string());
    let st = r.store_mut()?;
    let parent: Option<String> = st.conn.query_row("SELECT session_id FROM till_session WHERE company_id=?1 AND terminal_id=?2 AND state='OPEN' ORDER BY opened_at DESC LIMIT 1", params![company, terminal], |x| x.get(0)).ok();
    let parent = match parent { Some(p) => p, None => return Ok(json!({ "ok": false, "reason": "NO_OPEN_SESSION" })) };
    let meta = json!({ "contingencyId": crate::runtime::uuid_v4()?, "state": "ACTIVE", "parentSessionId": parent, "activatedBy": approver, "operator": user, "activatedAt": t, "declaredCash": args["declaredCash"] });
    st.set_meta("contingency", &meta.to_string())?;
    set_flag(true);
    Ok(json!({ "ok": true, "state": "CONTINGENCY_ACTIVE", "contingency": meta }))
}

/// Return to the Edge: delivers every pending operation over the pinned channel and resumes Edge mode once every
/// contingency sale is consolidated (or held in the Edge's reconciliation). Until then the state is RECONCILING.
#[tauri::command]
pub async fn edge_contingency_return(window: WebviewWindow, rt: Rt<'_>) -> Result<Value, String> {
    guard(&window)?;
    let meta = state_meta(&rt)?.ok_or("NOT_IN_CONTINGENCY")?;
    let (base, http, device, _, instance, _) = link(&rt, 15)?;
    if !reachable(&http, &base).await { return Ok(json!({ "ok": false, "state": "CONTINGENCY_ACTIVE", "reason": "EDGE_UNREACHABLE" })); }
    { let mut m = meta.clone(); m["state"] = json!("RECONCILING"); lock(&rt)?.store_mut()?.set_meta("contingency", &m.to_string())?; }
    let push = commerce_push(&rt, &http, &base, &device, &instance).await;
    let cid = meta["contingencyId"].as_str().unwrap_or("").to_string();
    let open: i64 = { let r = lock(&rt)?; r.store.as_ref().ok_or("STORE_UNAVAILABLE")?.conn.query_row("SELECT COUNT(*) FROM contingency_sale c JOIN sale s ON s.sale_id=c.sale_id JOIN outbox o ON o.op_id=s.op_id WHERE c.contingency_id=?1 AND o.state NOT IN ('ACKNOWLEDGED','CONFLICT')", [&cid], |x| x.get(0)).map_err(crate::store::db_err)? };
    if open > 0 { return Ok(json!({ "ok": true, "state": "RECONCILING", "pending": open, "push": push })); }
    let mut r = lock(&rt)?;
    let st = r.store_mut()?;
    let mut done = meta.clone(); done["state"] = json!("RESTORED"); done["restoredAt"] = json!(now());
    st.set_meta("contingency_last", &done.to_string())?;
    st.conn.execute("DELETE FROM runtime_meta WHERE key='contingency'", []).map_err(crate::store::db_err)?;
    set_flag(false);
    r.audit(now(), "contingency-restored", None)?;
    Ok(json!({ "ok": true, "state": "EDGE_RESTORED", "contingency": done, "push": push }))
}
