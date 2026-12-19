//! AirFlow closure D: quotes from the register, kept and priced only by the central instance (pos-quote-service). The
//! register sends the signed request with the operator in the body; charging one builds a pinned cart (`fromQuote`).
//! Never under an Edge and never offline: without the central there is no quote.
use crate::commands::{guard, https_or_debug, lock, now, Rt};
use crate::commerce_cmd::signed_post;
use serde_json::{json, Value};
use tauri::WebviewWindow;

/// `action`: create (from `cartId`), list (optional `number`), get / refresh / cancel (`quoteId`).
#[tauri::command]
pub async fn quote_online(window: WebviewWindow, rt: Rt<'_>, action: String, args: Value) -> Result<Value, String> {
    guard(&window)?;
    let path = match action.as_str() {
        "create" => "/offline-devices/sync/quote-create",
        "list" => "/offline-devices/sync/quotes",
        "get" => "/offline-devices/sync/quote-get",
        "refresh" => "/offline-devices/sync/quote-refresh",
        "cancel" => "/offline-devices/sync/quote-cancel",
        _ => return Ok(json!({ "ok": false, "reason": "UNKNOWN_ACTION" })),
    };
    if lock(&rt)?.identity()?.edge.is_some() { return Ok(json!({ "ok": false, "reason": "EDGE_ONLINE_ONLY" })); }
    // The local gate (sale.create, operator signed in) and, for create, the cart's lines and customer.
    let ctx = lock(&rt)?.pos_cart("quoteContext", &json!({ "cartId": if action == "create" { args["cartId"].clone() } else { Value::Null } }), now())?;
    if ctx["ok"] != json!(true) { return Ok(ctx); }
    let mut body = json!({ "operatorId": ctx["operator"], "quoteId": args["quoteId"], "number": args["number"], "validDays": args["validDays"], "note": args["note"] });
    if action == "create" { body["lines"] = ctx["lines"].clone(); body["contactId"] = ctx["contactId"].clone(); }
    let base = https_or_debug(&lock(&rt)?.resolve_base("")?)?;
    let (device_id, _, instance_id) = lock(&rt)?.sync_context()?;
    let http = crate::net::client_pinned(30, None)?;
    match signed_post(&rt, &http, &base, path, &device_id, &instance_id, &body).await {
        Ok(mut v) => { v["ok"] = json!(true); Ok(v) }
        Err(e) => Ok(json!({ "ok": false, "reason": e })),
    }
}
