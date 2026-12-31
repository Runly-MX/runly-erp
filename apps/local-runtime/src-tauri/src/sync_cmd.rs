//! Sync commands: one push/pull round against the instance or an Edge, and the terminal's commercial sync
//! (quotas, receipt profile, folio lease). The runtime lock is never held across a network call.
use crate::commands::{guard, https_or_debug, lock, now, Rt};
use serde_json::{json, Value};
use tauri::WebviewWindow;

/// F05-C0: this runtime counts exact quantities (thousandths); the instance sends it measured items and their quotas only on this declaration.
const QUANTITY_CONTRACT: &str = "exact-v1";

/// One sync round: send due operations (same op ids on every retry), then download catalog changes by cursor.
/// The runtime lock is never held across a network call.
/// `approver` (a supervisor's id and PIN) moves the register to another address of its own instance; see `change_instance_url`.
#[tauri::command]
pub async fn sync_run(window: WebviewWindow, rt: Rt<'_>, base_url: String, real: Option<bool>, approver: Option<Value>) -> Result<Value, String> {
    guard(&window)?;
    if let Some(ap) = approver { change_instance_url(&rt, &base_url, ap).await?; }
    let base = https_or_debug(&lock(&rt)?.resolve_base(&base_url)?)?;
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
        let res = match http.get(&url).header("x-runly-device", &device_id).header("x-runly-timestamp", ts.to_string()).header("x-runly-proof", proof).header("x-runly-quantity", QUANTITY_CONTRACT).send().await {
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
                // An instance from before this field says nothing and nothing changes.
                if let Some(people) = page["people"].as_array() {
                    let active: Vec<String> = people.iter().filter_map(|x| x.as_str().map(String::from)).collect();
                    lock(&rt)?.set_people(&active, now())?;
                }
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
    // D1: a device provisioned before the URL was kept in its identity adopts it once the instance accepted its signed requests.
    if real && summary["pull"]["error"].is_null() { lock(&rt)?.set_instance_url(&base, true)?; }
    if real && summary["pull"]["error"].is_null() { summary["commercial"] = commercial_sync(&rt, &http, &base, &device_id, &company_id, &instance_id).await; }
    if real && summary["pull"]["error"].is_null() && !crate::store::edge_mode() && lock(&rt)?.identity()?.edge.is_none() { summary["holds"] = crate::tender_cmd::release_unused_holds(&rt, &http, &base, &device_id, &company_id, &instance_id).await; }
    if real && summary["pull"]["error"].is_null() && !crate::store::edge_mode() { summary["images"] = image_sync(&rt, &http, &base, &device_id, &company_id, &instance_id).await; }
    let r = lock(&rt)?;
    let status = r.store.as_ref().map(|s| s.sync_status(&company_id, now())).transpose()?;
    Ok(json!({ "ok": true, "summary": summary, "status": status }))
}

/// AirFlow closure: the instance moved to a new domain or behind a proxy. A DIFFERENT enrolled supervisor (device.recover)
/// approves with their PIN, and the new address must accept this device's signed request (only its own instance knows
/// the device key) before it replaces the stored one. An Edge-linked register is re-linked instead; nothing else changes.
async fn change_instance_url(rt: &Rt<'_>, requested: &str, approver: Value) -> Result<(), String> {
    let base = https_or_debug(requested.trim().trim_end_matches('/'))?;
    {
        let mut r = lock(rt)?;
        let id = r.identity()?;
        if id.edge.is_some() { return Err("EDGE_LINKED".into()); }
        if id.instance_url.as_deref() == Some(base.as_str()) { return Ok(()); }
        let claims = r.claims(&id).ok_or("NOT_PROVISIONED")?;
        let user = r.session.as_ref().map(|s| s.user_id.clone()).unwrap_or_default();
        match r.approver(&claims, &user, &json!({ "approver": approver }), "device.recover", "instance-url-change-approved", now())? {
            Ok(Some(_)) => {}
            Ok(None) => return Err("SUPERVISOR_REQUIRED".into()),
            Err(denied) => return Err(denied["reason"].as_str().unwrap_or("APPROVER_NOT_AUTHORIZED").into()),
        }
    }
    let (device_id, _, instance_id) = lock(rt)?.sync_context()?;
    let http = crate::net::client_pinned(15, None)?;
    let path = "/offline-devices/sync/catalog?limit=1";
    let ts = now();
    let proof = lock(rt)?.sign_sync(&instance_id, &device_id, ts, path.as_bytes())?;
    match http.get(format!("{base}{path}")).header("x-runly-device", &device_id).header("x-runly-timestamp", ts.to_string()).header("x-runly-proof", proof).header("x-runly-quantity", QUANTITY_CONTRACT).send().await {
        Ok(res) if res.status().is_success() => {}
        Ok(_) => return Err("INSTANCE_URL_REFUSED".into()),
        Err(e) => return Err(crate::net::reason(&e).into()),
    }
    let r = lock(rt)?;
    r.set_instance_url(&base, false)?;
    r.audit(now(), "instance-url-changed", None)
}

/// AirFlow D2 photos: fetch a bounded batch of missing product thumbnails (each verified by SHA-256 before it is kept),
/// then trim the cache. A failure never affects selling: the grid shows the monogram until the photo arrives.
async fn image_sync(rt: &Rt<'_>, http: &reqwest::Client, base: &str, device_id: &str, company_id: &str, instance_id: &str) -> Value {
    let refs = match lock(rt).and_then(|r| r.store.as_ref().ok_or_else(|| "STORE_UNAVAILABLE".to_string())?.missing_image_refs(company_id, now(), 60)) { Ok(v) => v, Err(e) => return json!({ "error": e }) };
    let (mut stored, mut failed) = (0, 0);
    for image_ref in &refs {
        let path = format!("/offline-devices/sync/catalog-image?ref={image_ref}");
        let ts = now();
        let Ok(proof) = lock(rt).and_then(|r| r.sign_sync(instance_id, device_id, ts, path.as_bytes())) else { break };
        let reason = match http.get(format!("{base}{path}")).header("x-runly-device", device_id).header("x-runly-timestamp", ts.to_string()).header("x-runly-proof", proof).send().await {
            Ok(r) if r.status().is_success() => {
                let sha = r.headers().get("x-runly-sha256").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
                if r.content_length().is_some_and(|n| n as usize > crate::store::images::MAX_IMAGE_BYTES) { Some("IMAGE_TOO_LARGE".to_string()) }
                else { match r.bytes().await { Ok(b) => lock(rt).and_then(|mut x| x.store_mut()?.image_put(company_id, image_ref, &b, &sha, now())).err(), Err(_) => { failed += 1; break } } }
            }
            Ok(r) if matches!(r.status().as_u16(), 404 | 409 | 413) => Some(format!("HTTP_{}", r.status().as_u16())),
            // Offline or a server error: stop for this round, nothing is marked as missing.
            _ => { failed += 1; break }
        };
        match reason {
            None => stored += 1,
            Some(why) => { failed += 1; if why.starts_with("HTTP_") { let _ = lock(rt).and_then(|mut x| x.store_mut()?.image_miss(company_id, image_ref, &why, now())); } }
        }
    }
    let pruned = lock(rt).and_then(|mut r| r.store_mut()?.image_prune(company_id, crate::store::images::CACHE_CAP_BYTES)).unwrap_or_else(|e| json!({ "error": e }));
    json!({ "requested": refs.len(), "stored": stored, "failed": failed, "cache": pruned })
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
        match http.get(format!("{base}{path}")).header("x-runly-device", device_id).header("x-runly-timestamp", ts.to_string()).header("x-runly-proof", proof).header("x-runly-quantity", QUANTITY_CONTRACT).send().await {
            Ok(r) if r.status().is_success() => {
                let body: Value = r.json().await.unwrap_or(Value::Null);
                let list = body["quotas"].as_array().cloned().unwrap_or_default();
                out["quotas"] = lock(rt).and_then(|mut r| r.store_mut()?.quota_install(company_id, &ctx, &list, now())).unwrap_or_else(|e| json!({ "error": e }));
            }
            Ok(r) => out["quotas"] = json!({ "error": format!("HTTP_{}", r.status().as_u16()) }),
            Err(e) => out["quotas"] = json!({ "error": crate::net::reason(&e) }),
        }
    } }
    // 1a. F05-C price rule set (versioned; the register only ever moves forward). Kept offline for price lists and promotions.
    let path = "/offline-devices/sync/price-rules";
    let ts = now();
    if let Ok(proof) = lock(rt).and_then(|r| r.sign_sync(instance_id, device_id, ts, path.as_bytes())) {
        match http.get(format!("{base}{path}")).header("x-runly-device", device_id).header("x-runly-timestamp", ts.to_string()).header("x-runly-proof", proof).send().await {
            Ok(r) if r.status().is_success() => {
                let body: Value = r.json().await.unwrap_or(Value::Null);
                if let (Some(v), Some(rules)) = (body["version"].as_i64(), body.get("rules")) {
                    out["priceRules"] = lock(rt).and_then(|mut r| r.store_mut()?.price_rules_install(company_id, v, rules, now())).unwrap_or_else(|e| json!({ "error": e }));
                }
            }
            Ok(r) => out["priceRules"] = json!({ "error": format!("HTTP_{}", r.status().as_u16()) }),
            Err(e) => out["priceRules"] = json!({ "error": crate::net::reason(&e) }),
        }
    }
    // 1a'. AirFlow D2 customers (id, name, price group); an older instance answers 404 and the register simply has none.
    if !crate::store::edge_mode() {
        let path = "/offline-devices/sync/customers";
        let ts = now();
        if let Ok(proof) = lock(rt).and_then(|r| r.sign_sync(instance_id, device_id, ts, path.as_bytes())) {
            match http.get(format!("{base}{path}")).header("x-runly-device", device_id).header("x-runly-timestamp", ts.to_string()).header("x-runly-proof", proof).send().await {
                Ok(r) if r.status().is_success() => {
                    let body: Value = r.json().await.unwrap_or(Value::Null);
                    if let Some(list) = body["customers"].as_array() { out["customers"] = lock(rt).and_then(|mut r| r.store_mut()?.customers_install(company_id, list, now())).unwrap_or_else(|e| json!({ "error": e })); }
                }
                Ok(r) => out["customers"] = json!({ "error": format!("HTTP_{}", r.status().as_u16()) }),
                Err(e) => out["customers"] = json!({ "error": crate::net::reason(&e) }),
            }
        }
    }
    // 1b. F02-D receipt profile (header, messages, validated logo) kept for offline documents
    // Historical template versions this register's own documents reference but it lacks (a restored copy) are requested by hash; the query is part of the signed path.
    let need = lock(rt).and_then(|mut r| r.store_mut()?.missing_template_shas(company_id, &ctx, 20)).unwrap_or_default();
    let need_logo = lock(rt).and_then(|mut r| r.store_mut()?.missing_logo_shas(company_id, &ctx, 10)).unwrap_or_default();
    let mut qs: Vec<String> = vec![];
    if !need.is_empty() { qs.push(format!("need={}", need.join(","))); }
    if !need_logo.is_empty() { qs.push(format!("needLogo={}", need_logo.join(","))); }
    let path = if qs.is_empty() { "/offline-devices/sync/receipt-profile".to_string() } else { format!("/offline-devices/sync/receipt-profile?{}", qs.join("&")) };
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
    } else if let Ok(n) = lock(rt).and_then(|r| r.folio_remaining(company_id)) {
        out["folio"] = json!({ "ok": true, "remaining": n });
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
