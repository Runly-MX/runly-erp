//! Printing and device commands (`pos_print`): Windows printers, print jobs, the device registry, LAN probe, serial and
//! Bluetooth ports, the cash drawer, diagnostics and document export. The runtime lock is never held while a spooler,
//! socket or port works. Scales, label printers and the customer display live in peripheral_device_cmd.rs.
use crate::commands::{guard, lock, now, Rt};
use serde_json::{json, Value};
use tauri::{Manager, WebviewWindow};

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
            // R08: every authorised copy is its own spooler job with its own result; a retry sends only the copies not yet SUBMITTED.
            let (copies, done) = lock(&rt)?.doc_copy_plan(&job)?;
            let mut outcome: Result<i64, String> = Ok(0); // nothing left to send: every copy was already SUBMITTED
            for copy_no in (done + 1)..=copies.max(1) {
              let t2 = task.clone();
            // F02-E: a hung spooler must not freeze the till. After the timeout the job becomes UNKNOWN (it may still
            // print) and is never resent automatically; the detached thread finishes or dies on its own.
              let output = output.clone();
              outcome = tauri::async_runtime::spawn_blocking(move || {
                let (tx, rx) = std::sync::mpsc::channel();
                std::thread::spawn(move || {
                    if cfg!(debug_assertions) { if let Some(ms) = std::env::var("RUNLY_LR_PRINT_HANG_MS").ok().and_then(|v| v.parse::<u64>().ok()) { std::thread::sleep(std::time::Duration::from_millis(ms)); } }
                    let _ = tx.send(crate::print::print(&t2, output.as_deref()));
                });
                rx.recv_timeout(spooler_timeout()).unwrap_or_else(|_| Err("SPOOLER_TIMEOUT".to_string()))
              }).await.map_err(|_| "PRINT_THREAD".to_string())?;
              lock(&rt)?.doc_copy_done(&job, copy_no, &outcome, now())?;
              if outcome.is_err() { break; }
            }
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
            #[cfg(target_os = "android")]
            if a["ask"] == json!(true) { let _ = window.with_webview(|w| w.jni_handle().exec(|e, activity, _| { let _ = crate::bt_android::ask(e, activity); let _ = e.exception_clear(); })); }
            blocking(Box::new(|| Ok(json!({ "ok": true, "ports": crate::transport::com_ports().iter().map(|p| json!({ "name": p.name, "label": p.label, "bluetooth": p.bluetooth, "simulated": p.simulated })).collect::<Vec<_>>(),
                "note": "Bluetooth Classic por puerto COM virtual de Windows; BLE no se trata como serie." })))).await
        }
        // F04-D: scales, label printers and the customer display (peripheral_device_cmd.rs).
        "peripheralSave" | "peripherals" | "labelTemplates" | "labelPreview" | "labelPrint" | "labelConfirm" | "displayMonitors" | "displayOpen" | "displayClose" | "displayStatus" | "displayTest" | "scalePorts" | "scaleRead" | "scaleTest" | "scaleTare" => crate::peripheral_device_cmd::action(&window, &rt, &action, &a).await,
        "drawerOpen" => {
            let req = lock(&rt)?.drawer_request(&a, now())?;
            if req["ok"] != json!(true) || req["replayed"] == json!(true) { return Ok(req); }
            let id = req["actionId"].as_str().ok_or("ACTION_ID")?.to_string();
            run_action(&rt, &id).await
        }
        // F04-E: unified, sanitized Device Hub diagnostic (device_evidence.rs). Lists printers, ports and monitors; opens nothing.
        "diagnostics" | "diagnosticsExport" => {
            let inv = match lock(&rt)?.device_inventory(now())? { Ok(v) => v, Err(d) => return Ok(d) };
            let app = window.app_handle().clone();
            let monitors: Vec<(String, bool)> = crate::display::monitors(&app).into_iter().map(|m| (m.name, m.simulated)).collect();
            let os = blocking(Box::new(|| {
                let printers = crate::print::printers()?["printers"].as_array().cloned().unwrap_or_default();
                let mut com: Vec<Value> = crate::transport::com_ports().iter().map(|p| json!([p.name, p.simulated])).collect();
                com.extend(crate::scale::ports().iter().filter(|p| p["simulated"] == json!(true)).map(|p| json!([p["name"], true])));
                Ok(json!({ "printers": printers.iter().map(|p| json!([p["name"], p["virtual"] == json!(true)])).collect::<Vec<_>>(), "com": com }))
            })).await?;
            let pairs = |v: &Value| v.as_array().map(|a| a.iter().filter_map(|x| Some((x[0].as_str()?.to_string(), x[1].as_bool().unwrap_or(false)))).collect()).unwrap_or_default();
            let seen = crate::device_evidence::Seen { printers: pairs(&os["printers"]), com: pairs(&os["com"]), monitors, sink: crate::print::lab_raw_sink().is_some() };
            let p = app.package_info();
            let info = json!({ "product": p.name, "version": p.version.to_string(), "runtime": env!("CARGO_PKG_VERSION"), "build": crate::net::BUILD_KIND, "buildMark": crate::commands::BUILD_MARK, "localSchema": crate::store::migrations::MIGRATIONS.last().map(|m| m.version) });
            let mut report = crate::device_evidence::report(&inv, &seen, info, now());
            report["ok"] = json!(true);
            if action == "diagnostics" { return Ok(report); }
            let dir = export_dir(&window)?.parent().map(|p| p.join("Diagnosticos")).ok_or("EXPORT_DIR")?;
            let dir = if cfg!(debug_assertions) && std::env::var("RUNLY_LR_EXPORT_DIR").is_ok() { export_dir(&window)? } else { dir };
            std::fs::create_dir_all(&dir).map_err(|_| "EXPORT_DIR")?;
            let path = dir.join(format!("diagnostico-dispositivos-{}.json", now()));
            std::fs::write(&path, serde_json::to_vec_pretty(&report).map_err(|_| "EXPORT_WRITE")?).map_err(|_| "EXPORT_WRITE")?;
            Ok(json!({ "ok": true, "path": path.to_string_lossy(), "contract": crate::device_evidence::CONTRACT }))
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
pub(crate) async fn run_action(rt: &Rt<'_>, id: &str) -> Result<Value, String> {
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
pub(crate) fn export_dir(window: &WebviewWindow) -> Result<std::path::PathBuf, String> {
    use tauri::Manager;
    if cfg!(debug_assertions) { if let Ok(d) = std::env::var("RUNLY_LR_EXPORT_DIR") { if !d.is_empty() { return Ok(d.into()); } } }
    Ok(window.app_handle().path().document_dir().map_err(|_| "EXPORT_DIR")?.join("Runly POS").join("Comprobantes"))
}

pub(crate) fn spooler_timeout() -> std::time::Duration {
    let lab = if cfg!(debug_assertions) { std::env::var("RUNLY_LR_SPOOLER_TIMEOUT_MS").ok().and_then(|v| v.parse::<u64>().ok()) } else { None };
    std::time::Duration::from_millis(lab.unwrap_or(45_000))
}
