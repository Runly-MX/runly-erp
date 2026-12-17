//! F04-D CP2: customer display. A second native window ("customer") on a monitor the operator chose explicitly. It has NO
//! capability (capabilities/local.json lists only "main"), loads only the packaged customer.html and cannot navigate away.
//! Its content is a closed projection built here from what Rust itself just authorized (cart, charge, sale): Rust pushes it
//! with `eval`; the page can neither ask for data nor run a command. A cart in preparation, a pending charge and a confirmed
//! sale are distinct phases; success is shown only for a sale Rust confirmed (never for PENDING_EDGE).
use crate::money::cents;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "customer";
pub const PROJECTION_VERSION: &str = "runly.customer-display/v1";
const MODES: [&str; 2] = ["FULLSCREEN", "WINDOW"];
const MAX_LINES: usize = 60;

fn text(o: &Value, k: &str, max: usize, default: &str) -> Result<String, String> {
    let v = o[k].as_str().map(str::trim).unwrap_or(default);
    if v.chars().count() > max || v.chars().any(char::is_control) { return Err(format!("INVALID_ARG:{k}")); }
    Ok(v.to_string())
}

pub fn check_options(o: &Value) -> Result<Value, String> {
    let mode = o["mode"].as_str().unwrap_or("WINDOW");
    if !MODES.contains(&mode) { return Err("INVALID_ARG:mode".into()); }
    let back = o["returnAfterMs"].as_i64().unwrap_or(8000);
    if !(3000..=60000).contains(&back) { return Err("INVALID_ARG:returnAfterMs".into()); }
    let title = text(o, "welcomeTitle", 60, "Bienvenido")?;
    if title.is_empty() { return Err("INVALID_ARG:welcomeTitle".into()); }
    Ok(json!({ "mode": mode, "returnAfterMs": back, "welcomeTitle": title, "welcomeMessage": text(o, "welcomeMessage", 140, "")? }))
}

// ---- projection (closed: only these fields ever reach the customer window) ------------------------------------------
fn clean(v: &Value, max: usize) -> Value { v.as_str().map(|s| json!(s.chars().filter(|c| !c.is_control()).take(max).collect::<String>())).unwrap_or(Value::Null) }
fn amount(v: &Value) -> Value { v.as_str().filter(|s| cents(s).is_ok()).map(|s| json!(s)).unwrap_or(Value::Null) }

fn lines_of(lines: &Value) -> (Vec<Value>, usize, i128) {
    let all = lines.as_array().cloned().unwrap_or_default();
    let mut discount = 0i128;
    let out = all.iter().map(|l| {
        let d = l["discount"]["amount"].as_str().and_then(|s| cents(s).ok()).unwrap_or(0);
        discount += d;
        json!({ "name": clean(&l["name"], 80), "variant": clean(&l["variantLabel"], 40), "qty": if l["qtyText"].is_string() { l["qtyText"].clone() } else { json!(l["qty"].as_i64()) }, "unit": l["unit"].as_str().filter(|u| *u != "PIECE"), "unitPrice": amount(&l["unitPrice"]),
            "discount": if d > 0 { amount(&l["discount"]["amount"]) } else { Value::Null }, "total": amount(&l["totalAmount"]) })
    }).collect::<Vec<_>>();
    let hidden = out.len().saturating_sub(MAX_LINES);
    (out.into_iter().skip(hidden).collect(), hidden, discount)
}
fn money(c: i128) -> String { format!("{}{}.{:02}", if c < 0 { "-" } else { "" }, c.abs() / 100, c.abs() % 100) }

/// `phase`: CART (in preparation), REVIEW (prepared, awaiting payment), PENDING (charge started), PROCESSING (sale sent,
/// not yet confirmed), CONFIRMED, REJECTED, WELCOME, TEST.
fn project(phase: &str, lines: &Value, totals: &Value, currency: &Value, payment: Value, note: Option<&str>) -> Value {
    let (l, hidden, discount) = lines_of(lines);
    json!({ "phase": phase, "lines": l, "hiddenLines": hidden, "currency": clean(currency, 3), "note": note,
        "totals": { "subtotal": amount(&totals["netBase"]), "tax": amount(&totals["taxAmount"]), "total": amount(&totals["totalAmount"]), "discount": if discount > 0 { json!(money(discount)) } else { Value::Null } },
        "payment": payment })
}
fn welcome() -> Value { json!({ "phase": "WELCOME", "lines": [], "totals": {}, "payment": null }) }

/// `pending_sale`: the sale shown as PROCESSING (sent to the Edge, verdict pending); only ITS verdict may replace it.
struct State { owner: Option<(String, String)>, last: Value, cart: Option<Value>, seq: u64, cfg: Value, closed_by_operator: bool, status: &'static str, pending_sale: Option<String> }
static STATE: Mutex<State> = Mutex::new(State { owner: None, last: Value::Null, cart: None, seq: 0, cfg: Value::Null, closed_by_operator: false, status: "CLOSED", pending_sale: None });
fn state() -> std::sync::MutexGuard<'static, State> { STATE.lock().unwrap_or_else(|e| e.into_inner()) }

/// Records the next projection for (company, terminal). A different owner (company or terminal change) starts clean.
fn set(owner: (&str, &str), cfg: Value, p: Value) {
    let mut s = state();
    if s.owner.as_ref().map(|(c, t)| (c.as_str(), t.as_str())) != Some(owner) { s.owner = Some((owner.0.into(), owner.1.into())); s.cart = None; s.closed_by_operator = false; }
    s.seq += 1;
    let mut p = p;
    p["v"] = json!(PROJECTION_VERSION); p["seq"] = json!(s.seq);
    p["welcome"] = json!({ "title": cfg["welcomeTitle"], "message": cfg["welcomeMessage"] }); p["returnAfterMs"] = cfg["returnAfterMs"].clone();
    if matches!(p["phase"].as_str(), Some("CART" | "REVIEW" | "PENDING")) { s.cart = Some(p.clone()); }
    if matches!(p["phase"].as_str(), Some("WELCOME" | "CONFIRMED")) { s.cart = None; }
    if p["phase"] != "PROCESSING" { s.pending_sale = None; }
    s.cfg = cfg; s.last = p;
}

/// Called after a pos_cart action Rust authorized and completed.
pub fn after_cart(owner: (&str, &str), cfg: Value, action: &str, r: &Value) {
    match action {
        "create" | "add" | "setQty" | "discount" | "accept" | "resume" => set(owner, cfg, project("CART", &r["lines"], &r["totals"], &r["currency"], Value::Null, None)),
        "prepare" => set(owner, cfg, project("REVIEW", &r["lines"], &r["totals"], &r["currency"], Value::Null, None)),
        "cancel" | "suspend" => set(owner, cfg, welcome()),
        _ => {}
    }
}
/// Called after a pos_till charge action. `r` is Err for a refused or failed charge: the customer sees their cart again.
pub fn after_till(owner: (&str, &str), cfg: Value, action: &str, r: Result<&Value, &str>) {
    let cart = state().cart.clone();
    let again = |note: &str| cart.as_ref().map(|c| { let mut c = c.clone(); c["phase"] = json!("CART"); c["note"] = json!(note); c }).unwrap_or_else(welcome);
    match (action, r) {
        ("chargeBegin", Ok(_)) => if let Some(mut c) = cart.clone() { c["phase"] = json!("PENDING"); c["note"] = Value::Null; set(owner, cfg, c) },
        ("chargeAbandon", Ok(_)) => set(owner, cfg, again("Pago cancelado")),
        ("charge", Ok(sale)) => {
            let rec = &sale["receipt"];
            let pay = json!({ "tendered": amount(&sale["tendered"]), "change": amount(&sale["change"]) });
            let p = match sale["state"].as_str() {
                Some("CONFIRMED_LOCAL" | "CONFIRMED_EDGE") => project("CONFIRMED", &rec["lines"], &rec["totals"], &rec["currency"], pay, None),
                Some("VOIDED") => again("El pago no se completo"),
                _ => project("PROCESSING", &rec["lines"], &rec["totals"], &rec["currency"], Value::Null, None),
            };
            let processing = p["phase"] == "PROCESSING";
            set(owner, cfg, p);
            if processing { state().pending_sale = sale["saleId"].as_str().map(String::from); }
        }
        ("charge", Err(_)) => set(owner, cfg, again("El pago no se completo")),
        _ => {}
    }
}
/// F04-E: the Edge's verdict on a sale the customer is watching as PROCESSING (edge_sale_commit). CONFIRMED_EDGE shows
/// success with Rust's totals and change; VOIDED returns to the cart; anything else (still pending, reconciliation) keeps
/// PROCESSING. A verdict for any other sale (a later recovery from the Edge workspace) never touches the screen.
pub fn after_edge(owner: (&str, &str), cfg: Value, r: &Value) {
    let Some(id) = r["saleId"].as_str() else { return };
    if state().pending_sale.as_deref() != Some(id) { return; }
    match r["state"].as_str() {
        Some("CONFIRMED_EDGE") if r["sale"]["receipt"].is_object() => after_till(owner, cfg, "charge", Ok(&json!({ "state": "CONFIRMED_EDGE", "receipt": r["sale"]["receipt"], "tendered": r["sale"]["tendered"], "change": r["sale"]["change"] }))),
        Some("VOIDED") => after_till(owner, cfg, "charge", Ok(&json!({ "state": "VOIDED" }))),
        _ => {}
    }
}
/// Operator change, logout or lock: nothing from the previous operation stays on the customer's screen.
pub fn reset(owner: (&str, &str), cfg: Value) { set(owner, cfg, welcome()) }
/// A clearly marked sample for the hub's test (no real cart).
pub fn test(owner: (&str, &str), cfg: Value) {
    let lines = json!([{ "name": "Producto de prueba", "qty": 2, "unitPrice": "10.00", "totalAmount": "20.00", "discount": { "amount": "0" } }]);
    set(owner, cfg, project("TEST", &lines, &json!({ "netBase": "17.24", "taxAmount": "2.76", "totalAmount": "20.00" }), &json!("MXN"), Value::Null, Some("Prueba de pantalla")))
}
/// Provisioning another company/terminal: forget everything.
pub fn forget() { let mut s = state(); s.owner = None; s.cart = None; s.last = Value::Null; s.closed_by_operator = false; }

// ---- monitors and window -------------------------------------------------------------------------------------------
pub struct Mon { pub name: String, pub x: i32, pub y: i32, pub w: u32, pub h: u32, pub scale: f64, pub primary: bool, pub simulated: bool }
/// Lab only: extra monitors listed in RUNLY_LR_DISPLAY_SIM_FILE (JSON array of names), placed on the primary monitor.
/// Removing a name from the file simulates unplugging it.
fn sim_names() -> Vec<String> {
    if !crate::net::LAB_OVERRIDES { return vec![]; }
    std::env::var("RUNLY_LR_DISPLAY_SIM_FILE").ok().and_then(|f| std::fs::read_to_string(f).ok()).and_then(|t| serde_json::from_str::<Vec<String>>(&t).ok()).unwrap_or_default()
        .into_iter().filter(|n| n.starts_with("LAB-MONITOR-") && n.len() <= 40).collect()
}
pub fn monitors(app: &AppHandle) -> Vec<Mon> {
    let primary = app.primary_monitor().ok().flatten().and_then(|m| m.name().cloned());
    let mut out: Vec<Mon> = app.available_monitors().unwrap_or_default().iter().map(|m| Mon { name: m.name().cloned().unwrap_or_default(), x: m.position().x, y: m.position().y, w: m.size().width, h: m.size().height, scale: m.scale_factor(), primary: m.name().cloned() == primary, simulated: false }).collect();
    if let Some(p) = out.iter().find(|m| m.primary).map(|m| (m.x, m.y, m.w, m.h, m.scale)) {
        for n in sim_names() { out.push(Mon { name: n, x: p.0, y: p.1, w: p.2, h: p.3, scale: p.4, primary: false, simulated: true }); }
    }
    out
}
pub fn monitors_json(app: &AppHandle) -> Value {
    json!(monitors(app).iter().map(|m| json!({ "name": m.name, "width": m.w, "height": m.h, "primary": m.primary, "simulated": m.simulated })).collect::<Vec<_>>())
}

fn js(p: &Value) -> String { format!("window.__runlyDisplay&&window.__runlyDisplay({p})") }
fn push_to(w: &WebviewWindow) { let p = state().last.clone(); if !p.is_null() { let _ = w.eval(js(&p)); } }

/// Sends the latest projection to the window if it is open. If its monitor is gone the window is closed (never moved
/// onto the operator's screen on its own).
pub fn flush(app: &AppHandle) {
    let Some(w) = app.get_webview_window(LABEL) else { return };
    let monitor = state().cfg["monitor"].as_str().map(String::from);
    if let Some(m) = monitor { if !monitors(app).iter().any(|x| x.name == m) { let _ = w.destroy(); state().status = "MONITOR_MISSING"; return; } }
    push_to(&w);
}

/// Opens (or reuses: never two) the customer window on the configured monitor. `auto` respects an operator's close.
/// `cfg` is the display's validated options plus "monitor".
/// B3-19: every WebView2 window of the process must share the main window's browser arguments (same user-data folder), and those
/// contain the network: no resolution but loopback, and a dead local proxy for anything that would still try (tauri.pos.conf.json).
#[cfg(windows)]
fn browser_args(app: &AppHandle) -> String {
    app.config().app.windows.first().and_then(|w| w.additional_browser_args.clone()).unwrap_or_default()
}
/// Android has one screen: there is no second window (the operator sees DISPLAY_UNSUPPORTED, never a fake open).
#[cfg(mobile)]
pub fn open(_: &AppHandle, _: (&str, &str), _: &Value, _: bool) -> Value { json!({ "ok": false, "reason": "DISPLAY_UNSUPPORTED" }) }
#[cfg(desktop)]
pub fn open(app: &AppHandle, owner: (&str, &str), cfg: &Value, auto: bool) -> Value {
    let monitor = cfg["monitor"].as_str().unwrap_or("");
    if auto && state().closed_by_operator { return json!({ "ok": false, "reason": "DISPLAY_CLOSED_BY_OPERATOR" }); }
    let mons = monitors(app);
    let Some(m) = mons.iter().find(|x| x.name == monitor) else {
        if let Some(w) = app.get_webview_window(LABEL) { let _ = w.destroy(); }
        state().status = "MONITOR_MISSING";
        return json!({ "ok": false, "reason": "DISPLAY_MONITOR_MISSING" });
    };
    let full = cfg["mode"] == json!("FULLSCREEN");
    let (lx, ly) = (f64::from(m.x) / m.scale, f64::from(m.y) / m.scale);
    let fresh = { let s = state(); s.last.is_null() || s.owner.as_ref().map(|(c, t)| (c.as_str(), t.as_str())) != Some(owner) };
    if fresh { set(owner, cfg.clone(), welcome()); } else { state().cfg = cfg.clone(); }
    state().closed_by_operator = false;
    if let Some(w) = app.get_webview_window(LABEL) {
        // Reused: follow a monitor or mode change without a second window.
        let _ = w.set_fullscreen(false);
        let _ = w.set_position(tauri::LogicalPosition::new(lx + 40.0, ly + 40.0));
        if full { let _ = w.set_fullscreen(true); }
        push_to(&w);
        state().status = "OPEN";
        return json!({ "ok": true, "open": true, "reused": true, "simulatedMonitor": m.simulated });
    }
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("customer.html".into()))
        .title("Pantalla del cliente").focused(false).position(lx + 40.0, ly + 40.0).inner_size(800.0, 600.0).fullscreen(full)
        .on_navigation(|u| crate::commands::local_ui(u) && u.path() == "/customer.html")
        .on_page_load(|w, p| if p.event() == tauri::webview::PageLoadEvent::Finished { push_to(&w) })
        ;
    #[cfg(windows)]
    { let a = browser_args(app); if !a.is_empty() { builder = builder.additional_browser_args(&a); } }
    let built = builder.build();
    match built {
        Ok(_) => { state().status = "OPEN"; json!({ "ok": true, "open": true, "reused": false, "simulatedMonitor": m.simulated }) }
        Err(e) => { state().status = "FAILED"; json!({ "ok": false, "reason": "DISPLAY_OPEN_FAILED", "detail": e.to_string().chars().take(160).collect::<String>() }) }
    }
}
pub fn close(app: &AppHandle, by_operator: bool) {
    if let Some(w) = app.get_webview_window(LABEL) { let _ = w.destroy(); }
    let mut s = state(); s.status = "CLOSED"; if by_operator { s.closed_by_operator = true; }
}
pub fn status(app: &AppHandle) -> Value {
    let open = app.get_webview_window(LABEL).is_some();
    let s = state();
    let status = if open { "OPEN" } else if s.status == "OPEN" { "CLOSED" } else { s.status };
    json!({ "open": open, "status": status, "phase": s.last["phase"], "seq": s.last["seq"], "closedByOperator": s.closed_by_operator })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_projection_is_closed_and_success_needs_a_confirmed_sale() {
        let cfg = check_options(&json!({ "welcomeTitle": "Hola" })).unwrap();
        let cart = json!({ "lines": [{ "name": "Pan\u{7}", "qty": 2, "unitPrice": "10.00", "totalAmount": "18.00", "discount": { "amount": "2.00" }, "cost": "4.00", "sku": "S1", "margin": "5" }],
            "totals": { "netBase": "15.52", "taxAmount": "2.48", "totalAmount": "18.00" }, "currency": "MXN", "operatorId": "u1", "authorizations": [{ "by": "sup" }] });
        after_cart(("co", "t1"), cfg.clone(), "add", &cart);
        let p = state().last.clone();
        let txt = p.to_string();
        for leak in ["cost", "sku", "margin", "operatorId", "authorizations", "4.00", "sup"] { assert!(!txt.contains(leak), "{leak} leaked: {txt}"); }
        assert_eq!((p["phase"].as_str(), p["lines"][0]["name"].as_str(), p["totals"]["discount"].as_str()), (Some("CART"), Some("Pan"), Some("2.00")));
        after_till(("co", "t1"), cfg.clone(), "chargeBegin", Ok(&json!({})));
        assert_eq!(state().last["phase"], json!("PENDING"));
        let sale = |st: &str| json!({ "state": st, "tendered": "20.00", "change": "2.00", "receipt": cart });
        after_till(("co", "t1"), cfg.clone(), "charge", Ok(&sale("PENDING_EDGE")));
        assert_eq!(state().last["phase"], json!("PROCESSING"), "an Edge intent is not a success");
        after_till(("co", "t1"), cfg.clone(), "charge", Err("SPLIT_NOT_ENABLED"));
        let l = state().last.clone();
        assert_eq!((l["phase"].as_str(), l["note"].as_str()), (Some("CART"), Some("El pago no se completo")));
        after_till(("co", "t1"), cfg.clone(), "charge", Ok(&sale("CONFIRMED_LOCAL")));
        let l = state().last.clone();
        assert_eq!((l["phase"].as_str(), l["payment"]["change"].as_str()), (Some("CONFIRMED"), Some("2.00")));
        // F04-E: the Edge's verdict replaces PROCESSING only for the sale being shown.
        let edge = |id: &str, st: &str| json!({ "saleId": id, "state": st, "sale": { "receipt": cart, "tendered": "20.00", "change": "2.00" } });
        after_cart(("co", "t1"), cfg.clone(), "add", &cart);
        after_till(("co", "t1"), cfg.clone(), "charge", Ok(&json!({ "state": "PENDING_EDGE", "saleId": "s1", "receipt": cart })));
        after_edge(("co", "t1"), cfg.clone(), &edge("s0", "CONFIRMED_EDGE"));
        assert_eq!(state().last["phase"], json!("PROCESSING"), "another sale's verdict never touches the screen");
        after_edge(("co", "t1"), cfg.clone(), &json!({ "saleId": "s1", "state": "PENDING_VERIFICATION" }));
        assert_eq!(state().last["phase"], json!("PROCESSING"));
        after_edge(("co", "t1"), cfg.clone(), &edge("s1", "CONFIRMED_EDGE"));
        let l = state().last.clone();
        assert_eq!((l["phase"].as_str(), l["payment"]["change"].as_str()), (Some("CONFIRMED"), Some("2.00")));
        after_edge(("co", "t1"), cfg.clone(), &edge("s1", "VOIDED"));
        assert_eq!(state().last["phase"], json!("CONFIRMED"), "a verdict applies once: the screen moved on");
        after_cart(("co", "t1"), cfg.clone(), "add", &cart);
        after_till(("co", "t1"), cfg.clone(), "charge", Ok(&json!({ "state": "PENDING_EDGE", "saleId": "s2", "receipt": cart })));
        after_edge(("co", "t1"), cfg.clone(), &edge("s2", "VOIDED"));
        let l = state().last.clone();
        assert_eq!((l["phase"].as_str(), l["note"].as_str()), (Some("CART"), Some("El pago no se completo")));
        reset(("co2", "t1"), cfg);
        assert_eq!(state().last["phase"], json!("WELCOME"));
        assert!(check_options(&json!({ "mode": "KIOSK" })).is_err() && check_options(&json!({ "returnAfterMs": 10 })).is_err() && check_options(&json!({ "welcomeTitle": "a\nb" })).is_err());
    }
}
