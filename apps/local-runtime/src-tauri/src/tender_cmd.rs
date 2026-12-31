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

/// Sync round: releases the holds no sale of this register will use (see `Store::holds_to_release`). A hold the
/// central no longer has, or already consumed, needs nothing more; a network failure leaves it for the next round.
pub(crate) async fn release_unused_holds(rt: &Rt<'_>, http: &reqwest::Client, base: &str, device_id: &str, company: &str, instance_id: &str) -> Value {
    let due = match lock(rt).and_then(|r| r.store.as_ref().ok_or("STORE_UNAVAILABLE".to_string())?.holds_to_release(company)) { Ok(v) => v, Err(e) => return json!({ "error": e }) };
    let (mut released, mut left) = (0, 0);
    for (attempt, method) in due {
        let done = match signed_post(rt, http, base, "/offline-devices/sync/tender-release", device_id, instance_id, &json!({ "attemptId": attempt, "method": method })).await {
            Ok(_) => true,
            Err(e) => matches!(e.as_str(), "NOT_FOUND" | "INVALID_TRANSITION"),
        };
        if done && lock(rt).and_then(|mut r| r.store_mut()?.hold_released(company, &attempt, &method, now())).is_ok() { released += 1 } else { left += 1 }
    }
    json!({ "released": released, "left": left })
}

/// `action`: authorize (CREDIT/POINTS), transfer (register a transfer to verify), transferStatus, release (CREDIT/POINTS);
/// cardContext, cardCharge, cardStatus, cardCancel, cardSimulate, cardRefund: the card terminal connected to this register.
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
                // Noted first: if the answer is lost or the sale is dropped, the next sync round releases the hold.
                { let (_, company, _) = lock(&rt)?.sync_context()?; lock(&rt)?.store_mut()?.hold_intent(&company, &attempt, &method, now())?; }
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
        "cardContext" | "cardCharge" | "cardStatus" | "cardCancel" | "cardSimulate" => {
            let (path, mut body) = match action.as_str() {
                "cardContext" => ("/offline-devices/sync/card-context", json!({})),
                "cardCharge" => ("/offline-devices/sync/card-charge", json!({ "amount": amount })),
                "cardStatus" => ("/offline-devices/sync/card-status", json!({ "chargeId": s("chargeId") })),
                "cardCancel" => ("/offline-devices/sync/card-cancel", json!({ "chargeId": s("chargeId") })),
                _ => ("/offline-devices/sync/card-simulate", json!({ "chargeId": s("chargeId"), "approved": args["approved"] })),
            };
            if matches!(action.as_str(), "cardContext" | "cardCharge") {
                let chk = till(&rt, "tenderOnlineCheck", json!({ "attemptId": attempt, "amount": if amount.is_empty() { "0.01" } else { amount.as_str() } }))?;
                if chk["ok"] != json!(true) { return Ok(chk); }
                body["operatorId"] = chk["operator"].clone();
                body["used"] = chk["codes"].clone();
            }
            body["attemptId"] = json!(attempt);
            let r = match call(path, body).await { Ok(v) => v, Err(e) => return Ok(refused(e)) };
            let c = &r["charge"];
            if c["state"] != "APPROVED" { return Ok(json!({ "ok": true, "reader": r["reader"], "charge": c })); }
            // Approved: recorded at once like any card. The charge id is the tender id, so asking twice never records it twice.
            let mut tender = json!({ "method": "CARD", "amount": c["amount"], "authCode": c["code"] });
            if c["last4"].is_string() { tender["last4"] = c["last4"].clone(); }
            let mut out = till(&rt, "chargeTender", json!({ "attemptId": attempt, "tenderId": c["id"], "tender": tender }))?;
            out["reader"] = r["reader"].clone();
            out["charge"] = c.clone();
            Ok(out)
        }
        "cardRefund" => {
            // `refund`: the refund about to be confirmed, checked first so no money goes back for one this register would refuse.
            // Without it: a charge a supervisor just removed from the sale.
            let operator = if args["refund"].is_object() {
                let mut req = args["refund"].clone();
                req["check"] = json!(true);
                let chk = till(&rt, "refund", req)?;
                if chk["ok"] != json!(true) { return Ok(chk); }
                chk["operator"].clone()
            } else {
                let chk = till(&rt, "tenderOnlineCheck", json!({ "attemptId": attempt, "amount": "0.01" }))?;
                if chk["ok"] != json!(true) { return Ok(chk); }
                if chk["codes"].as_array().is_some_and(|c| c.contains(&args["authCode"])) { return Ok(refused("TENDER_RECORDED")); }
                chk["operator"].clone()
            };
            let r = match call("/offline-devices/sync/card-refund", json!({ "operatorId": operator, "authCode": args["authCode"], "amount": amount })).await { Ok(v) => v, Err(e) => return Ok(refused(e)) };
            Ok(json!({ "ok": true, "authCode": r["refund"]["code"], "last4": r["refund"]["last4"] }))
        }
        _ => Ok(refused("UNKNOWN_ACTION")),
    }
}
