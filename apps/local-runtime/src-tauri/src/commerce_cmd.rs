//! F02-E: HTTP side of commercial synchronization and of revoked-device recovery. The runtime lock is never held
//! across a network call. Every request is signed with the device key over the exact body.
use crate::commands::{guard, https_or_debug, lock, now, Rt};
use crate::identity;
use crate::store::commerce_sync::{package_message, seal_recovery, RECOVERY_PACKAGE_VERSION, RECOVERY_TOKEN_VERSION};
use serde_json::{json, Value};
use tauri::{Manager, WebviewWindow};

const BATCH: i64 = 100;
const MAX_BATCHES: usize = 50;
const AUTH_PAUSE_MS: i64 = 15 * 60_000;
/// The instance answered 503 (e.g. SCHEMA_INCOMPATIBLE: its database lacks POS migrations): keep everything pending, retry later.
const SERVER_PAUSE_MS: i64 = 5 * 60_000;

/// Signed POST to an Edge sync route (device proof over the exact body).
pub(crate) async fn signed_post(rt: &Rt<'_>, http: &reqwest::Client, base: &str, path: &str, device_id: &str, instance_id: &str, body: &Value) -> Result<Value, String> {
    let body = serde_json::to_vec(body).map_err(|e| e.to_string())?;
    let t = now();
    let proof = lock(rt)?.sign_sync(instance_id, device_id, t, &body)?;
    let r = http.post(format!("{base}{path}")).header("content-type", "application/json").header("x-runly-device", device_id)
        .header("x-runly-timestamp", t.to_string()).header("x-runly-proof", proof).body(body).send().await.map_err(|e| crate::net::reason(&e))?;
    if !r.status().is_success() { return Err(crate::net::answer_reason(r).await); }
    r.json::<Value>().await.map_err(|_| "BAD_RESPONSE".to_string())
}

/// F03-D/F03-E: re-declares every non-revoked folio lease with the grant evidence the issuing Edge signed. The restored
/// Edge records again only ranges whose evidence verifies; a refused range is closed here (no new folio from it).
async fn reattest_leases(rt: &Rt<'_>, http: &reqwest::Client, base: &str, device_id: &str, instance_id: &str) -> Result<Value, String> {
    let (company, leases) = { let r = lock(rt)?; let (_, company, _) = r.sync_context()?; let l = r.store.as_ref().ok_or("STORE_UNAVAILABLE")?.restore_leases(&company)?; (company, l) };
    let mut results = vec![];
    for chunk in leases.chunks(20) {
        let v = signed_post(rt, http, base, "/offline-devices/sync/folio-reattest", device_id, instance_id, &json!({ "leases": chunk })).await?;
        results.extend(v["results"].as_array().cloned().unwrap_or_default());
    }
    for r in results.iter().filter(|r| r["state"] == "REFUSED" || r["state"] == "CONFLICT") {
        if let Some(id) = r["leaseId"].as_str() { lock(rt)?.store_mut()?.close_recovered_lease(&company, id)?; }
    }
    Ok(json!(results))
}

/// F03-E: clock-free re-delivery to a restored Edge. Fixes the boundary, then walks the acknowledged operations page by
/// page; the Edge answers which ones its restored database lacks or holds with other content, and those are queued again.
async fn reconcile_restore(rt: &Rt<'_>, http: &reqwest::Client, base: &str, device_id: &str, instance_id: &str, restore_id: &str) -> Result<Value, String> {
    let (boundary, _, mut done) = lock(rt)?.store_mut()?.restore_begin(restore_id, now())?;
    let (mut requeued, mut divergent) = (0i64, 0i64);
    while !done {
        let page = lock(rt)?.store.as_ref().ok_or("STORE_UNAVAILABLE")?.restore_page(restore_id, 500)?;
        let last = page.len() < 500;
        let cursor = page.last().and_then(|o| o["seq"].as_i64()).unwrap_or(0);
        let v = signed_post(rt, http, base, "/offline-devices/sync/restore-reconcile", device_id, instance_id, &json!({ "restoreId": restore_id, "boundarySeq": boundary, "ops": page, "last": last })).await?;
        let ids = |k: &str| v[k].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(String::from)).collect::<Vec<_>>();
        let (unknown, div) = (ids("unknown"), ids("divergent"));
        let all: Vec<String> = unknown.iter().chain(div.iter()).cloned().collect();
        requeued += lock(rt)?.store_mut()?.restore_apply(restore_id, &all, div.len() as i64, cursor, last, now())?;
        divergent += div.len() as i64;
        done = last;
    }
    Ok(json!({ "boundarySeq": boundary, "requeued": requeued, "divergent": divergent }))
}

/// Delivers due commercial operations in journal order, batch by batch. Stops at the first transport problem.
/// 410 = revoked (the device stops; pending work waits for an authorized recovery); 401/403 = paused, not retried hot.
pub async fn commerce_push(rt: &Rt<'_>, http: &reqwest::Client, base: &str, device_id: &str, instance_id: &str) -> Value {
    let mut out = json!({ "batches": 0, "sent": 0 });
    // F03-D: an Edge restored from a backup announces it on its identity; re-deliver what it acknowledged since then.
    if crate::store::EDGE_MODE.load(std::sync::atomic::Ordering::Relaxed) {
        if let Ok(r) = http.get(format!("{base}/edge/identity")).send().await {
            let restore = r.json::<Value>().await.ok().map(|v| v["data"]["restore"].clone()).unwrap_or(Value::Null);
            let seen = lock(rt).and_then(|r| r.store.as_ref().ok_or_else(|| "STORE_UNAVAILABLE".to_string())?.meta("edge_restore_seen")).ok().flatten();
            if let Some(id) = restore["restoreId"].as_str() {
                // Leases first (the restored issuer may have lost ranges granted after its backup), then the walk. Until
                // both finish the restore stays "unseen" and this runs again on the next push (both are idempotent).
                if seen.as_deref() != Some(id) {
                    match reattest_leases(rt, http, base, device_id, instance_id).await {
                        Ok(v) => out["leasesReattested"] = v,
                        Err(e) => { out["error"] = json!(e); return out; }
                    }
                    match reconcile_restore(rt, http, base, device_id, instance_id, id).await {
                        Ok(v) => out["restore"] = v,
                        Err(e) => { out["error"] = json!(e); return out; }
                    }
                }
            }
        }
    }
    for _ in 0..MAX_BATCHES {
        let batch = match lock(rt).and_then(|mut r| r.store_mut()?.claim_commerce(now(), BATCH)) { Ok(b) => b, Err(e) => { out["error"] = json!(e); break; } };
        if batch.is_empty() { break; }
        let sent: Vec<(String, String)> = batch.iter().map(|o| (o["opId"].as_str().unwrap_or("").to_string(), o["hash"].as_str().unwrap_or("").to_string())).collect();
        let ops: Vec<Value> = batch.into_iter().map(|mut o| { o.as_object_mut().map(|m| m.remove("hash")); o }).collect();
        let body = match serde_json::to_vec(&json!({ "ops": ops })) { Ok(b) => b, Err(e) => { out["error"] = json!(e.to_string()); break; } };
        let t = now();
        let proof = match lock(rt).and_then(|r| r.sign_sync(instance_id, device_id, t, &body)) { Ok(p) => p, Err(e) => { out["error"] = json!(e); break; } };
        let res = http.post(format!("{base}/offline-devices/sync/commerce")).timeout(std::time::Duration::from_secs(60)).header("content-type", "application/json")
            .header("x-runly-device", device_id).header("x-runly-timestamp", t.to_string()).header("x-runly-proof", proof).body(body).send().await;
        let outcome: Result<Value, (String, Option<i64>, bool)> = match res {
            Ok(r) if r.status().is_success() => r.json::<Value>().await.map_err(|_| ("REPLY_LOST".to_string(), None, false)),
            Ok(r) if r.status().as_u16() == 410 => Err(("REVOKED".into(), Some(AUTH_PAUSE_MS), true)),
            Ok(r) if [401, 403].contains(&r.status().as_u16()) => {
                let code = r.json::<Value>().await.ok().and_then(|v| v["code"].as_str().map(String::from)).unwrap_or_else(|| "AUTH".into());
                Err((format!("AUTH_PAUSED:{code}"), Some(AUTH_PAUSE_MS), false))
            }
            Ok(r) if r.status().as_u16() == 503 => Err((crate::net::answer_reason(r).await, Some(SERVER_PAUSE_MS), false)),
            // F03-A: an Edge without commercial authority keeps answering 409 until it gets it: pause like an outdated instance.
            Ok(r) if r.status().as_u16() == 409 => { let c = crate::net::answer_reason(r).await; let p = (c == "EDGE_AUTHORITY_NOT_IMPLEMENTED").then_some(SERVER_PAUSE_MS); Err((c, p, false)) }
            Ok(r) => Err((format!("HTTP_{}", r.status().as_u16()), None, false)),
            Err(e) if e.is_timeout() => Err(("TIMEOUT".into(), None, false)),
            Err(e) => Err((crate::net::reason(&e).into(), None, false)),
        };
        let mut r = match lock(rt) { Ok(r) => r, Err(e) => { out["error"] = json!(e); break; } };
        match outcome {
            Ok(reply) => {
                let acks = reply["acks"].as_array().cloned().unwrap_or_default();
                let trust = match r.identity().ok().and_then(|i| i.trust) { Some(t) => t, None => { out["error"] = json!("NOT_PROVISIONED"); break; } };
                match r.store_mut().and_then(|s| s.apply_commerce_acks(&sent, &acks, &trust, device_id, now())) {
                    Ok(tally) => { out["batches"] = json!(out["batches"].as_i64().unwrap_or(0) + 1); out["sent"] = json!(out["sent"].as_i64().unwrap_or(0) + sent.len() as i64); merge(&mut out, &tally); }
                    Err(e) => { out["error"] = json!(e); break; }
                }
                // A batch where nothing moved forward (all waiting / reconcile) ends this round.
                if out["acknowledged"].as_i64().unwrap_or(0) == 0 && sent.len() < BATCH as usize { break; }
            }
            Err((code, delay, revoked)) => {
                let _ = r.store_mut().and_then(|s| s.commerce_failed(&sent, &code, delay, now()));
                if revoked { let _ = r.apply_revocation(now()); out["revoked"] = json!(true); }
                out["error"] = json!(code);
                break;
            }
        }
    }
    out
}

fn merge(out: &mut Value, tally: &Value) {
    for (k, v) in tally.as_object().into_iter().flatten() { out[k] = json!(out[k].as_i64().unwrap_or(0) + v.as_i64().unwrap_or(0)); }
}

/// Builds (or reuses) the recovery package for an instance-signed recovery authorization. The token is the authority:
/// it is verified against the PINNED trust and must name this device and company. Works on a revoked device.
fn build_package(rt: &Rt<'_>, token: &str) -> Result<(Value, i64, String), String> {
    let r = lock(rt)?;
    let id = r.identity()?;
    let trust = id.trust.clone().ok_or("NOT_PROVISIONED")?;
    let (device_id, company_id) = (id.device_id.clone().ok_or("NOT_PROVISIONED")?, id.company_id.clone().ok_or("NOT_PROVISIONED")?);
    let claims = identity::decode_verified(token.trim(), &trust.keys).map_err(|e| format!("TOKEN_{e}"))?;
    if claims["v"].as_str() != Some(RECOVERY_TOKEN_VERSION) || claims["instanceId"].as_str() != Some(trust.instance_id.as_str()) { return Err("TOKEN_INVALID".into()); }
    if claims["deviceId"].as_str() != Some(device_id.as_str()) || claims["companyId"].as_str() != Some(company_id.as_str()) { return Err("TOKEN_OTHER_DEVICE".into()); }
    let recovery_id = claims["recoveryId"].as_str().ok_or("TOKEN_INVALID")?.to_string();
    let st = r.store.as_ref().ok_or("NO_STORE")?;
    if let Some((pkg, n)) = st.recovery_existing(&recovery_id)? { return Ok((pkg, n, recovery_id)); }
    // A new package is only built while the authorization is valid by this device's clock.
    if claims["exp"].as_i64().unwrap_or(0) < now() { return Err("TOKEN_EXPIRED".into()); }
    let ops = st.recovery_ops()?;
    let last_seq = st.max_seq()?;
    let plain = serde_json::to_vec(&json!({ "recoveryId": recovery_id, "deviceId": device_id, "ops": ops.iter().map(|o| { let mut o = o.clone(); o.as_object_mut().map(|m| m.remove("hash")); o }).collect::<Vec<_>>(),
        "pendingCount": ops.len(), "lastSeq": last_seq })).map_err(|e| e.to_string())?;
    let (epk, nonce, ciphertext) = seal_recovery(claims["recoveryKey"].as_str().ok_or("TOKEN_INVALID")?, &recovery_id, &device_id, &plain)?;
    let mut pkg = json!({ "v": RECOVERY_PACKAGE_VERSION, "recoveryId": recovery_id, "deviceId": device_id, "companyId": company_id, "createdAt": now(), "epk": epk, "nonce": nonce, "ciphertext": ciphertext });
    pkg["sig"] = json!(r.sign_recovery_package(&package_message(&pkg))?);
    st.recovery_record(&recovery_id, ops.len() as i64, &pkg, now())?;
    r.audit(now(), "recovery-package", None)?;
    Ok((pkg, ops.len() as i64, recovery_id))
}

/// mode "file": returns the package for the operator to save and upload in the ERP. mode "network": sends it now.
#[tauri::command]
pub async fn commerce_recovery(window: WebviewWindow, rt: Rt<'_>, token: String, mode: String, base_url: Option<String>) -> Result<Value, String> {
    guard(&window)?;
    let (pkg, n, recovery_id) = match build_package(&rt, &token) { Ok(v) => v, Err(e) => return Ok(json!({ "ok": false, "reason": e })) };
    if mode != "network" { return Ok(json!({ "ok": true, "ops": n, "recoveryId": recovery_id, "package": pkg })); }
    let base = https_or_debug(&lock(&rt)?.resolve_base(base_url.as_deref().unwrap_or(""))?)?;
    let (device_id, _, instance_id) = lock(&rt)?.sync_context()?;
    let body = serde_json::to_vec(&pkg).map_err(|e| e.to_string())?;
    let t = now();
    let proof = lock(&rt)?.sign_sync(&instance_id, &device_id, t, &body)?;
    let http = crate::net::client_pinned(120, lock(&rt)?.edge_pin_for(&base)?.as_deref())?;
    let res = http.post(format!("{base}/offline-devices/sync/commerce-recovery")).header("content-type", "application/json").header("x-runly-device", &device_id)
        .header("x-runly-timestamp", t.to_string()).header("x-runly-proof", proof).body(body).send().await;
    let reply: Value = match res {
        Ok(r) if r.status().is_success() => match r.json().await { Ok(v) => v, Err(_) => return Ok(json!({ "ok": false, "reason": "REPLY_LOST", "ops": n, "recoveryId": recovery_id })) },
        Ok(r) => { let s = r.status().as_u16(); let code = r.json::<Value>().await.ok().and_then(|v| v["code"].as_str().map(String::from)); return Ok(json!({ "ok": false, "reason": code.unwrap_or_else(|| format!("HTTP_{s}")), "ops": n, "recoveryId": recovery_id })); }
        Err(e) => return Ok(json!({ "ok": false, "reason": crate::net::reason(&e), "ops": n, "recoveryId": recovery_id })),
    };
    let mut r = lock(&rt)?;
    let trust = r.identity()?.trust.ok_or("NOT_PROVISIONED")?;
    let sent: Vec<(String, String)> = r.store.as_ref().ok_or("NO_STORE")?.recovery_ops()?.iter().map(|o| (o["opId"].as_str().unwrap_or("").to_string(), o["hash"].as_str().unwrap_or("").to_string())).collect();
    let acks = reply["acks"].as_array().cloned().unwrap_or_default();
    // Only ops still unacknowledged locally are updated; their acks are verified exactly as in ordinary sync.
    let tally = r.store_mut()?.apply_commerce_acks(&sent, &acks, &trust, &device_id, now())?;
    r.store.as_ref().ok_or("NO_STORE")?.recovery_delivered(&recovery_id, now())?;
    r.audit(now(), "recovery-delivered", None)?;
    Ok(json!({ "ok": true, "ops": n, "recoveryId": recovery_id, "summary": reply["summary"], "replayed": reply["replayed"], "result": tally }))
}

/// Cashier-facing commercial sync state (counters, oldest pending, last ack) and per-sale states.
#[tauri::command]
pub fn commerce_status(window: WebviewWindow, rt: Rt<'_>, sale_ids: Option<Vec<String>>) -> Result<Value, String> {
    guard(&window)?;
    let r = lock(&rt)?;
    let Some(st) = r.store.as_ref() else { return Ok(json!({ "ok": true, "status": null })) };
    let revoked = r.identity().map(|i| i.revoked).unwrap_or(false);
    let ids = sale_ids.unwrap_or_default();
    Ok(json!({ "ok": true, "revoked": revoked, "status": st.commerce_status()?, "sales": if ids.is_empty() { Value::Null } else { st.commerce_sale_states(&ids[..ids.len().min(200)])? } }))
}

/// F03-B2: confirms a sale under a Runly Edge. Sends the pending commercial operations to the LINKED Edge (never to
/// another base), then reads what the Edge decided from its verified, signed ack: CONFIRMED_EDGE, VOIDED (the Edge refused
/// it; nothing was sold) or PENDING_VERIFICATION (no usable answer: the same operation is resent unchanged, nothing is
/// charged again). A successful HTTP reply alone confirms nothing.
#[tauri::command]
pub async fn edge_sale_commit(window: WebviewWindow, rt: Rt<'_>, sale_id: String) -> Result<Value, String> {
    guard(&window)?;
    let (base, device_id, instance_id) = {
        let r = lock(&rt)?;
        let link = r.identity()?.edge.ok_or("NOT_EDGE_LINKED")?;
        let (d, _, i) = r.sync_context()?;
        (link.base, d, i)
    };
    let base = https_or_debug(&base)?;
    let http = crate::net::client_pinned(15, lock(&rt)?.edge_pin_for(&base)?.as_deref())?;
    let push = commerce_push(&rt, &http, &base, &device_id, &instance_id).await;
    let mut out = lock(&rt)?.pos_till("edgeResolve", &json!({ "saleId": sale_id }), now())?;
    out["push"] = json!({ "error": push["error"], "acknowledged": push["acknowledged"], "waiting": push["waiting"], "reconcile": push["reconcile"] });
    // F04-E: the customer display follows the Edge's verdict for the sale it shows as PROCESSING.
    let cfg = lock(&rt)?.display_cfg();
    if let Some(((co, t), cfg)) = cfg { crate::display::after_edge((&co, &t), cfg, &out); crate::display::flush(window.app_handle()); }
    Ok(out)
}

/// F03-B2: live reads from the LINKED Edge (device-signed GET, pinned TLS). Closed set: inventory, history, sale. What
/// comes back is information for the cashier, never authorization: the Edge re-validates everything when it confirms.
#[tauri::command]
pub async fn edge_read(window: WebviewWindow, rt: Rt<'_>, kind: String, arg: Option<String>, query: Option<Value>) -> Result<Value, String> {
    guard(&window)?;
    let capability=match kind.as_str(){"inventory"=>"catalog.read","history"|"sessions" if arg.as_deref()!=Some("outlet")=>"sale.create","history"|"sessions"|"sale"|"session"=>"return.create",_=>return Err("UNKNOWN_READ".into())};
    let (allow,reason)=lock(&rt)?.authorize(&crate::runtime::cap(capability),"read",now())?;
    if !allow{return Ok(json!({"ok":false,"reason":reason}));}
    edge_get_query(&rt,&kind,arg.as_deref(),query.as_ref()).await
}

async fn edge_get(rt: &Rt<'_>, kind: &str, arg: Option<&str>) -> Result<Value,String> {
    edge_get_query(rt,kind,arg,None).await
}

async fn edge_get_query(rt: &Rt<'_>, kind: &str, arg: Option<&str>,query:Option<&Value>) -> Result<Value,String> {
    let enc = |s: &str| s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>();
    let mut path = match (kind, arg) {
        ("inventory", _) => "/offline-devices/sync/inventory".to_string(),
        ("history", Some(scope)) if scope == "terminal" || scope == "outlet" => format!("/offline-devices/sync/history?scope={scope}"),
        ("sessions", Some(scope)) if scope == "terminal" || scope == "outlet" => format!("/offline-devices/sync/history?kind=sessions&scope={scope}"),
        ("session", Some(id)) if crate::runtime::is_uuid(id) => format!("/offline-devices/sync/history?kind=session&scope=outlet&id={}",enc(id)),
        ("sale", Some(id)) if !id.is_empty() && id.len() <= 80 => format!("/offline-devices/sync/sales/{}", enc(id)),
        _ => return Err("UNKNOWN_READ".into()),
    };
    if let Some(q)=query{
        if let Some(n)=q["limit"].as_i64(){if !(1..=200).contains(&n){return Err("BAD_CURSOR".into());}path.push_str(&format!("{}limit={n}",if path.contains('?'){'&'}else{'?'}));}
        for (key,max) in [("after",300),("search",100),("operatorId",80)]{
            if !q[key].is_null(){let value=q[key].as_str().filter(|s|s.len()<=max).ok_or("BAD_QUERY")?;path.push_str(&format!("{}{key}={}",if path.contains('?'){'&'}else{'?'},enc(value)));}
        }
    }
    let (base, device_id, instance_id) = {
        let r = lock(&rt)?;
        let link = r.identity()?.edge.ok_or("NOT_EDGE_LINKED")?;
        let (d, _, i) = r.sync_context()?;
        (link.base, d, i)
    };
    let base = https_or_debug(&base)?;
    let http = crate::net::client_pinned(15, lock(&rt)?.edge_pin_for(&base)?.as_deref())?;
    let t = now();
    let proof = lock(&rt)?.sign_sync(&instance_id, &device_id, t, path.as_bytes())?;
    match http.get(format!("{base}{path}")).header("x-runly-device", &device_id).header("x-runly-timestamp", t.to_string()).header("x-runly-proof", proof).send().await {
        Ok(r) if r.status().is_success() => Ok(json!({ "ok": true, "edge": r.json::<Value>().await.unwrap_or(Value::Null) })),
        Ok(r) => { let s = r.status().as_u16(); let code = r.json::<Value>().await.ok().and_then(|v| v["code"].as_str().map(String::from)); Ok(json!({ "ok": false, "reason": code.unwrap_or_else(|| format!("HTTP_{s}")) })) }
        Err(e) => Ok(json!({ "ok": false, "reason": crate::net::reason(&e) })),
    }
}

/// Closed refund flow: authoritative sale reads stay inside Rust, retries keep their sealed operation.
#[tauri::command]
pub async fn edge_refund(window: WebviewWindow, rt: Rt<'_>, action: String, args: Value) -> Result<Value,String> {
    guard(&window)?;
    if !matches!(action.as_str(),"quote"|"confirm"|"recover") { return Err("UNKNOWN_ACTION".into()); }
    let mut state = json!({ "state": "NOT_REGISTERED" });
    let mut reused = action == "recover";
    if action == "confirm" {
        state = lock(&rt)?.pos_edge_refund("existing",&args,&Value::Null,now())?;
        if state["ok"] == false { return Ok(state); }
        reused = state["state"] != "NOT_REGISTERED";
    }
    if action == "quote" || (action == "confirm" && state["state"] == "NOT_REGISTERED") {
        // Authorize before a network read, then re-authorize under the lock after it returns.
        let check = lock(&rt)?.pos_edge_refund("refundPending",&json!({}),&Value::Null,now())?;
        if check["ok"] == false { return Ok(check); }
        let id = args["saleId"].as_str().or_else(||args["folio"].as_str()).ok_or("INVALID_ARG:saleId")?;
        let got = edge_get(&rt,"sale",Some(id)).await?;
        if got["ok"] != true { return Ok(got); }
        state = lock(&rt)?.pos_edge_refund(if action == "quote" { "quote" } else { "prepare" },&args,&got["edge"]["sale"],now())?;
        if action == "quote" || state["ok"] == false { return Ok(state); }
    }
    let attempt = args["attemptId"].as_str().filter(|s| crate::runtime::is_uuid(s)).ok_or("INVALID_ARG:attemptId")?;
    if reused {
        let mut r = lock(&rt)?;
        let st = r.store_mut()?;
        if let Ok(id) = st.conn.query_row("SELECT refund_id FROM edge_refund_intent WHERE attempt_id=?1",[attempt],|r|r.get::<_,String>(0)) {
            st.attempts_this_run.retain(|r| *r != id);
        }
    }
    // Resolve any previously stored ack first (also creates the print intent once).
    let resolved = lock(&rt)?.pos_edge_refund("resolve",&json!({ "attemptId": attempt }),&Value::Null,now())?;
    if resolved["ok"] == false || !matches!(resolved["state"].as_str(),Some("PENDING_VERIFICATION"|"IN_RECONCILIATION")) { return Ok(resolved); }
    let (base,device,instance) = {
        let r = lock(&rt)?;
        let link = r.identity()?.edge.ok_or("NOT_EDGE_LINKED")?;
        let (d,_,i) = r.sync_context()?;
        (link.base,d,i)
    };
    let http = crate::net::client_pinned(15,lock(&rt)?.edge_pin_for(&base)?.as_deref())?;
    let checked=lock(&rt)?.pos_edge_refund("recheck",&json!({"attemptId":attempt}),&Value::Null,now())?;
    if checked["ok"]==false{return Ok(checked);}
    let push = commerce_push(&rt,&http,&base,&device,&instance).await;
    let sale_id = {
        let mut r = lock(&rt)?;
        let st = r.store_mut()?;
        st.conn.query_row("SELECT sale_id FROM edge_refund_intent WHERE attempt_id=?1",[attempt],|r|r.get::<_,String>(0)).map_err(crate::store::db_err)?
    };
    let authoritative = edge_get(&rt,"sale",Some(&sale_id)).await.unwrap_or(Value::Null);
    let mut out = lock(&rt)?.pos_edge_refund("resolve",&json!({ "attemptId": attempt }),&authoritative["edge"]["sale"],now())?;
    out["error"] = push["error"].clone();
    Ok(out)
}
