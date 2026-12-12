//! F04-E: one evidence ladder per device and the unified, sanitized Device Hub diagnostic. Built from what the registry,
//! the queue and the operating system already know: nothing here opens a port, connects a socket or sends a byte.
//! The levels are separate facts, never one green light: configured, detected (the OS shows the target), reachable (a
//! connection or reading succeeded), simulated (lab sink, simulated port or monitor, loopback receiver), sent (bytes
//! handed to the transport), unknown results, confirmed by a person, and physically certified, which is always false:
//! no model has been certified.
use serde_json::{json, Value};

pub const CONTRACT: &str = "runly.device-hub-diagnostics/v1";

/// What the OS showed at the moment of the diagnostic (listed outside the runtime lock; listing opens nothing).
pub struct Seen {
    /// (name, virtual) Windows printers.
    pub printers: Vec<(String, bool)>,
    /// (name, simulated) serial / Bluetooth COM ports.
    pub com: Vec<(String, bool)>,
    /// (name, simulated) monitors.
    pub monitors: Vec<(String, bool)>,
    /// The lab RAW sink is active (lab builds only).
    pub sink: bool,
}

const LEVELS: [&str; 5] = ["CONFIGURED", "DETECTED", "REACHABLE", "SENT", "CONFIRMED_BY_PERSON"];

fn restrictions(kind: &str, transport: &str, virtual_printer: bool) -> Vec<&'static str> {
    let mut r = match kind {
        "PRINTER" => vec!["Enviado no significa impreso: solo una persona confirma el papel"],
        "DRAWER" => vec!["El sistema no puede confirmar que el cajon se abrio", "Un pulso solo despues de una venta confirmada; nunca se repite solo"],
        "SCALE" => vec!["MT-SICS nivel 0 por COM", "Una lectura nunca entra a una venta: venta por peso bloqueada"],
        "DISPLAY" => vec!["Proyeccion cerrada desde Rust; la ventana no ejecuta comandos"],
        "LABEL_PRINTER" => vec!["ZPL o TSPL; la vista previa es aproximada", "Hasta 50 etiquetas por solicitud sin supervisor"],
        _ => vec![],
    };
    match transport {
        "TCP" => r.push("Solo red privada, puertos 9100-9109"),
        "BLUETOOTH_COM" => r.push("Bluetooth Classic por puerto COM; BLE no se trata como serie"),
        _ => {}
    }
    if virtual_printer { r.push("Impresora virtual de Windows: no produce papel"); }
    r
}

fn capabilities(kind: &str) -> Vec<&'static str> {
    match kind {
        "PRINTER" => vec!["ESC_POS_OR_GDI_RECEIPTS", "PRINT_QUEUE", "TEST_PAGE"],
        "DRAWER" => vec!["PULSE_AFTER_CONFIRMED_SALE", "SUPERVISED_MANUAL_OPEN"],
        "SCALE" => vec!["READ_STABLE", "READ_IMMEDIATE", "TARE_QUERY", "TARE"],
        "DISPLAY" => vec!["CUSTOMER_PROJECTION_V1"],
        "LABEL_PRINTER" => vec!["ZPL", "TSPL", "PRINT_QUEUE"],
        _ => vec![],
    }
}

/// The ladder for one device. `d`: registry JSON with target/host still present (sanitized later by `report`).
pub fn evidence(d: &Value, jobs: &[Value], actions: &[Value], seen: &Seen, now: i64) -> Value {
    let id = d["deviceId"].as_str().unwrap_or("");
    let kind = d["kind"].as_str().unwrap_or("");
    let transport = d["transport"].as_str().unwrap_or("");
    let target = d["target"].as_str().unwrap_or("");
    let host = d["host"].as_str().unwrap_or("");
    let mut virtual_printer = false;
    // detected: null = the OS cannot tell (LAN printer before a probe, a drawer behind its printer, keyboard readers).
    let (detected, simulated): (Value, bool) = match transport {
        "WINDOWS_GDI" | "WINDOWS_RAW" if target == crate::print::LAB_SINK_PRINTER => (json!(seen.sink), true),
        "WINDOWS_GDI" | "WINDOWS_RAW" => match seen.printers.iter().find(|p| p.0 == target) { Some(p) => { virtual_printer = p.1; (json!(true), false) } None => (json!(false), false) },
        "BLUETOOTH_COM" | "SERIAL" => match seen.com.iter().find(|p| p.0 == target) { Some(p) => (json!(true), p.1), None => (json!(false), false) },
        "NATIVE_WINDOW" => match seen.monitors.iter().find(|m| m.0 == target) { Some(m) => (json!(true), m.1), None => (json!(false), false) },
        "TCP" => (Value::Null, host.starts_with("127.") || host == "::1"),
        _ => (Value::Null, false),
    };
    let own: Vec<&Value> = jobs.iter().filter(|j| j["deviceId"].as_str() == Some(id)).collect();
    let acts: Vec<&Value> = actions.iter().filter(|a| a["deviceId"].as_str() == Some(id)).collect();
    let state = |v: &&Value| v["state"].as_str().unwrap_or("").to_string();
    let sent = own.iter().any(|j| matches!(state(j).as_str(), "SUBMITTED" | "PRINTED_CONFIRMED")) || acts.iter().any(|a| matches!(state(a).as_str(), "DELIVERED" | "CONFIRMED"));
    let confirmed = own.iter().any(|j| state(j) == "PRINTED_CONFIRMED") || acts.iter().any(|a| state(a) == "CONFIRMED");
    let unknown = own.iter().filter(|j| state(j) == "UNKNOWN").count() + acts.iter().filter(|a| state(a) == "UNKNOWN").count();
    let pending = own.iter().filter(|j| matches!(state(j).as_str(), "QUEUED" | "SENDING")).count() + acts.iter().filter(|a| matches!(state(a).as_str(), "QUEUED" | "SENDING")).count();
    let failed = own.iter().filter(|j| state(j) == "FAILED").count() + acts.iter().filter(|a| state(a) == "FAILED").count();
    // The scale answered (any parsed frame); a timeout, closed port or malformed answer is not "reachable".
    let reading_ok = kind == "SCALE" && d["last"]["status"].as_str().is_some_and(|s| matches!(s, "OK" | "ZERO" | "NEGATIVE" | "UNIT_MISMATCH" | "BUSY" | "OVERLOAD" | "UNDERLOAD"));
    let reachable = sent || reading_ok;
    let last_check = own.iter().chain(acts.iter()).filter_map(|v| v["createdAt"].as_i64()).chain(d["last"]["at"].as_i64()).max();
    let level = if confirmed { 4 } else if sent { 3 } else if reachable { 2 } else if detected == json!(true) { 1 } else { 0 };
    json!({
        "configured": true, "detected": detected, "reachable": if reachable { json!(true) } else { Value::Null }, "simulated": simulated,
        "sent": sent, "unknown": unknown, "pending": pending, "failed": failed, "confirmedByPerson": confirmed, "physicallyCertified": false,
        "level": LEVELS[level], "lastCheckAt": last_check, "lastCheckAgeMs": last_check.map(|t| now - t),
        "restrictions": restrictions(kind, transport, virtual_printer), "capabilities": capabilities(kind),
    })
}

/// Unified report. `inv`: raw inventory from the registry (devices with targets, jobs, actions, roles); `app`: version info.
/// The output never carries targets, hosts, ticket content, scanned codes, reasons, PINs, tokens or amounts.
pub fn report(inv: &Value, seen: &Seen, app: Value, now: i64) -> Value {
    let jobs = inv["jobs"].as_array().cloned().unwrap_or_default();
    let actions = inv["actions"].as_array().cloned().unwrap_or_default();
    let roles = inv["roles"].as_array().cloned().unwrap_or_default();
    let devices: Vec<Value> = inv["devices"].as_array().cloned().unwrap_or_default().iter().map(|d| {
        let id = d["deviceId"].as_str().unwrap_or("");
        let purposes: Vec<Value> = roles.iter().filter_map(|r| {
            if r["deviceId"].as_str() == Some(id) { Some(json!({ "purpose": r["purpose"], "role": "MAIN" })) }
            else if r["alternateDeviceId"].as_str() == Some(id) { Some(json!({ "purpose": r["purpose"], "role": "ALTERNATE" })) } else { None }
        }).collect();
        json!({ "deviceId": id, "kind": d["kind"], "name": d["name"], "transport": d["transport"], "profile": d["profile"], "purposes": purposes,
            "openOn": d["openOn"], "options": sanitize_options(&d["options"]), "evidence": evidence(d, &jobs, &actions, seen, now) })
    }).collect();
    let count = |list: &[Value], s: &str| list.iter().filter(|v| v["state"] == json!(s)).count();
    let mut errors: Vec<(String, usize)> = vec![];
    for e in jobs.iter().chain(actions.iter()).filter_map(|v| v["error"].as_str()) {
        let code = code_of(e);
        match errors.iter_mut().find(|x| x.0 == code) { Some(x) => x.1 += 1, None => errors.push((code, 1)) }
    }
    errors.sort_by(|a, b| b.1.cmp(&a.1));
    json!({
        "contract": CONTRACT, "generatedAt": now, "app": app,
        "os": { "family": std::env::consts::OS, "arch": std::env::consts::ARCH },
        "adapters": [
            { "id": "ESCPOS_RAW", "transport": "Spooler de Windows (RAW)", "compatibility": "SOFTWARE_VERIFIED" },
            { "id": "WINDOWS_GDI", "transport": "Controlador de Windows", "compatibility": "SOFTWARE_VERIFIED" },
            { "id": "TCP_9100", "transport": "Red local", "compatibility": "SOFTWARE_VERIFIED" },
            { "id": "BLUETOOTH_COM", "transport": "Bluetooth Classic (COM)", "compatibility": "SOFTWARE_VERIFIED" },
            { "id": "MT_SICS_L0", "transport": "Serie (COM)", "compatibility": "SOFTWARE_VERIFIED" },
            { "id": "CUSTOMER_WINDOW", "transport": "Ventana nativa", "compatibility": "SOFTWARE_VERIFIED" },
            { "id": "ZPL_TSPL", "transport": "Red local / spooler / COM", "compatibility": "SOFTWARE_VERIFIED" },
            { "id": "HID_KEYBOARD", "transport": "Teclado (ventana del POS)", "compatibility": "SOFTWARE_VERIFIED" }
        ],
        "systemSeen": { "windowsPrinters": seen.printers.len(), "comPorts": seen.com.len(), "monitors": seen.monitors.len(), "labSink": seen.sink },
        "devices": devices,
        "queue": { "jobsPending": count(&jobs, "QUEUED") + count(&jobs, "SENDING"), "jobsUnknown": count(&jobs, "UNKNOWN"), "jobsFailed": count(&jobs, "FAILED"),
            "actionsPending": count(&actions, "QUEUED") + count(&actions, "SENDING"), "actionsUnknown": count(&actions, "UNKNOWN"), "sample": jobs.len() + actions.len() },
        // Support correlates a job by size and hash of the bytes sent; the bytes themselves never leave the terminal.
        "recentJobs": jobs.iter().take(50).map(|j| json!({ "deviceId": j["deviceId"], "docKind": j["docKind"], "origin": j["origin"], "state": j["state"], "adapter": j["adapter"],
            "payloadBytes": j["payloadBytes"], "payloadSha256": j["payloadSha256"], "attempts": j["attempts"], "error": j["error"].as_str().map(code_of), "createdAt": j["createdAt"] })).collect::<Vec<_>>(),
        "recentErrors": errors.into_iter().take(10).map(|(code, n)| json!({ "code": code, "count": n })).collect::<Vec<_>>(),
        "templates": inv["templates"],
        "physicallyCertified": [],
        "note": "Sin contenido de comprobantes ni etiquetas, codigos leidos, motivos, claves, PIN, tokens, importes, direcciones ni puertos. El diagnostico no abre dispositivos ni envia comandos.",
    })
}

/// An error code without any free text that may follow it (addresses, messages).
fn code_of(e: &str) -> String { e.chars().take_while(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || *c == '_' || *c == ':').take(48).collect() }

/// Peripheral options keep only non-identifying settings (mode, unit, protocol, sizes); free text is dropped.
fn sanitize_options(o: &Value) -> Value {
    let Some(m) = o.as_object() else { return Value::Null };
    let keep = ["mode", "unit", "protocol", "baud", "dataBits", "parity", "stopBits", "timeoutMs", "readTare", "language", "dpi", "widthMm", "heightMm", "gapMm", "returnAfterMs", "verified"];
    Value::Object(m.iter().filter(|(k, _)| keep.contains(&k.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn seen() -> Seen { Seen { printers: vec![("EPSON TM".into(), false), ("Microsoft Print to PDF".into(), true)], com: vec![("COM3".into(), false), ("LABBT1".into(), true)], monitors: vec![("LAB-MONITOR-2".into(), true)], sink: false } }

    #[test]
    fn each_level_is_its_own_fact_and_nothing_is_certified() {
        let s = seen();
        let p = json!({ "deviceId": "p1", "kind": "PRINTER", "transport": "WINDOWS_RAW", "target": "EPSON TM" });
        let e = evidence(&p, &[], &[], &s, 10);
        assert_eq!((e["detected"].clone(), e["level"].as_str(), e["sent"].clone(), e["physicallyCertified"].clone()), (json!(true), Some("DETECTED"), json!(false), json!(false)));
        let jobs = [json!({ "deviceId": "p1", "state": "SUBMITTED", "createdAt": 5 }), json!({ "deviceId": "p1", "state": "UNKNOWN", "createdAt": 7 }), json!({ "deviceId": "x", "state": "PRINTED_CONFIRMED" })];
        let e = evidence(&p, &jobs, &[], &s, 10);
        assert_eq!((e["level"].as_str(), e["unknown"].as_u64(), e["confirmedByPerson"].clone(), e["lastCheckAgeMs"].as_i64()), (Some("SENT"), Some(1), json!(false), Some(3)), "another device's confirmation never counts");
        let gone = json!({ "deviceId": "p2", "kind": "PRINTER", "transport": "WINDOWS_GDI", "target": "Removed" });
        assert_eq!((evidence(&gone, &[], &[], &s, 0)["detected"].clone(), evidence(&gone, &[], &[], &s, 0)["level"].as_str()), (json!(false), Some("CONFIGURED")));
        let pdf = json!({ "deviceId": "p3", "kind": "PRINTER", "transport": "WINDOWS_GDI", "target": "Microsoft Print to PDF" });
        assert!(evidence(&pdf, &[], &[], &s, 0)["restrictions"].to_string().contains("virtual"));
        let lan = json!({ "deviceId": "p4", "kind": "PRINTER", "transport": "TCP", "host": "127.0.0.1" });
        let e = evidence(&lan, &[], &[], &s, 0);
        assert_eq!((e["detected"].clone(), e["simulated"].clone()), (Value::Null, json!(true)), "a LAN printer is not detectable without a probe; loopback is a lab receiver");
        let drawer = json!({ "deviceId": "d1", "kind": "DRAWER", "transport": null });
        let e = evidence(&drawer, &[], &[json!({ "deviceId": "d1", "state": "CONFIRMED", "createdAt": 1 })], &s, 2);
        assert_eq!((e["level"].as_str(), e["physicallyCertified"].clone()), (Some("CONFIRMED_BY_PERSON"), json!(false)));
        let mon = json!({ "deviceId": "m1", "kind": "DISPLAY", "transport": "NATIVE_WINDOW", "target": "LAB-MONITOR-2" });
        assert_eq!(evidence(&mon, &[], &[], &s, 0)["simulated"], json!(true));
        let scale = json!({ "deviceId": "s1", "kind": "SCALE", "transport": "SERIAL", "target": "COM3", "last": { "status": "OK", "at": 9 } });
        let e = evidence(&scale, &[], &[], &s, 10);
        assert_eq!((e["level"].as_str(), e["simulated"].clone(), e["lastCheckAt"].as_i64()), (Some("REACHABLE"), json!(false), Some(9)));
    }

    #[test]
    fn the_report_is_sanitized() {
        let inv = json!({ "devices": [{ "deviceId": "p1", "kind": "PRINTER", "name": "Caja", "transport": "TCP", "host": "192.168.1.50", "port": 9100, "target": null, "profile": "generic-80",
            "options": { "welcomeTitle": "Hola Juan", "mode": "WINDOW" } }],
            "jobs": [{ "deviceId": "p1", "state": "FAILED", "error": "TCP_CONNECT_TIMEOUT 192.168.1.50:9100 secret" }], "actions": [], "roles": [{ "purpose": "SALE", "deviceId": "p1", "alternateDeviceId": null }] });
        let r = report(&inv, &seen(), json!({ "version": "x" }), 1);
        let t = r.to_string();
        for leak in ["192.168", "9100,", "Hola Juan", "secret"] { assert!(!t.contains(leak), "{leak} leaked: {t}"); }
        assert_eq!((r["recentErrors"][0]["code"].as_str(), r["devices"][0]["purposes"][0]["purpose"].as_str(), r["queue"]["jobsFailed"].as_u64()), (Some("TCP_CONNECT_TIMEOUT"), Some("SALE"), Some(1)));
        assert_eq!(r["devices"][0]["options"], json!({ "mode": "WINDOW" }));
    }
}
