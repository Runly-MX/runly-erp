//! AirFlow closure D1/D2: credit, points and transfer tenders, decided only by the central instance.
//! The register checks the attempt locally, asks the central with its device proof (operator included in the signed
//! body), and records the tender only with the id the central returned: a hold (credit, points) or a transfer request a
//! person confirmed against the bank. Never under an Edge, never offline, never a confirmation invented here.
use crate::commands::{guard, https_or_debug, lock, now, Rt};
use crate::commerce_cmd::signed_post;
use serde_json::{json, Value};
use tauri::WebviewWindow;

fn till(rt: &Rt<'_>, action: &str, a: Value) -> Result<Value, String> { lock(rt)?.pos_till(action, &a, now()) }
fn refused(reason: impl Into<String>) -> Value { json!({ "ok": false, "reason": reason.into() }) }

/// `action`: authorize (CREDIT/POINTS), transfer (register a transfer to verify), transferStatus, release (CREDIT/POINTS).
#[tauri::command]
pub async fn tender_online(window: WebviewWindow, rt: Rt<'_>, action: String, args: Value) -> Result<Value, String> {
    guard(&window)?;
    let s = |k: &str| args[k].as_str().unwrap_or("").to_string();
    let (attempt, method, amount) = (s("attemptId"), s("method"), s("amount"));
    if lock(&rt)?.identity()?.edge.is_some() { return Ok(refused("EDGE_ONLINE_ONLY")); }
    let base = https_or_debug(&lock(&rt)?.resolve_base("")?)?;
    let (device_id, _, instance_id) = lock(&rt)?.sync_context()?;
    let http = crate::net::client_pinned(30, None)?;
    let call = |path: &'static str, body: Value| { let (rt, http, base, d, i) = (&rt, &http, base.clone(), device_id.clone(), instance_id.clone()); async move { signed_post(rt, http, &base, path, &d, &i, &body).await } };
    // Records a central id on the attempt (the id doubles as the tender id, so a repeat is a replay, never a second tender).
    let record = |m: &str, amount: &str, central: &Value, contact: Value| till(&rt, "tenderOnlineRecord", json!({ "attemptId": attempt, "tenderId": central, "tender": { "method": m, "amount": amount, "centralId": central, "contactId": contact } }));
    match action.as_str() {
        "authorize" | "transfer" => {
            if action == "authorize" && !matches!(method.as_str(), "CREDIT" | "POINTS") { return Ok(refused("INVALID_PAYMENT")); }
            let chk = till(&rt, "tenderOnlineCheck", json!({ "attemptId": attempt, "amount": amount }))?;
            if chk["ok"] != json!(true) { return Ok(chk); }
            let operator = chk["operator"].clone();
            if action == "authorize" {
                let r = match call("/offline-devices/sync/tender-authorize", json!({ "attemptId": attempt, "method": method, "contactId": s("contactId"), "amount": amount, "operatorId": operator })).await { Ok(v) => v, Err(e) => return Ok(refused(e)) };
                return record(&method, &amount, &r["hold"]["id"], json!(s("contactId")));
            }
            let r = match call("/offline-devices/sync/transfer-request", json!({ "attemptId": attempt, "amount": amount, "reference": s("reference"), "bank": args["bank"], "operatorId": operator })).await { Ok(v) => v, Err(e) => return Ok(refused(e)) };
            if r["transfer"]["state"] == "CONFIRMED" { return record("TRANSFER", &amount, &r["transfer"]["id"], Value::Null); }
            Ok(json!({ "ok": true, "pending": true, "transfer": r["transfer"] }))
        }
        "transferStatus" => {
            let r = match call("/offline-devices/sync/transfer-status", json!({ "attemptId": attempt })).await { Ok(v) => v, Err(e) => return Ok(refused(e)) };
            let t = &r["transfer"];
            if t["state"] == "CONFIRMED" { return record("TRANSFER", t["amount"].as_str().unwrap_or(""), &t["id"], Value::Null); }
            Ok(json!({ "ok": true, "pending": t["state"] == "PENDING", "transfer": t }))
        }
        "release" => {
            // The hold is released at the central first; only then the tender leaves the attempt. Offline: refused, kept.
            if let Err(e) = call("/offline-devices/sync/tender-release", json!({ "attemptId": attempt, "method": method })).await { return Ok(refused(e)); }
            till(&rt, "tenderOnlineVoid", json!({ "attemptId": attempt, "tenderId": s("tenderId") }))
        }
        _ => Ok(refused("UNKNOWN_ACTION")),
    }
}
