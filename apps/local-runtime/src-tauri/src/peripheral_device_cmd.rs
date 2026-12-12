//! F04-D peripheral actions of `pos_print`: scales (MT-SICS), label printers and the customer display. Registry and
//! authorization are decided in Rust (peripherals_cmd.rs); ports, monitors and printers are checked here, outside the
//! runtime lock. A reading never adds anything to a sale.
use crate::commands::{lock, now, Rt};
use serde_json::{json, Value};
use tauri::{Manager, WebviewWindow};

pub(crate) async fn action(window: &WebviewWindow, rt: &Rt<'_>, action: &str, a: &Value) -> Result<Value, String> {
    let blocking = |f: Box<dyn FnOnce() -> Result<Value, String> + Send>| async move { tauri::async_runtime::spawn_blocking(f).await.map_err(|_| "PRINT_THREAD".to_string())? };
    match action {
        "peripheralSave" => {
            let kind = a["kind"].as_str().unwrap_or("").to_string();
            let tgt = a["target"].as_str().unwrap_or("").to_string();
            let tcp = kind == "LABEL_PRINTER" && a["transport"] == json!("TCP");
            let pinned = if tcp {
                let host = a["host"].as_str().filter(|h| !h.is_empty() && h.len() <= 253).ok_or("INVALID_ARG:host")?.to_string();
                let port = u16::try_from(a["port"].as_i64().unwrap_or(i64::from(crate::transport::DEFAULT_PORT))).map_err(|_| "DEST_PORT_NOT_ALLOWED".to_string())?;
                match blocking(Box::new(move || crate::transport::resolve_for_save(&host, port).map(|ip| json!(ip.to_string())))).await { Ok(v) => v.as_str().map(String::from), Err(code) => return Ok(json!({ "ok": false, "reason": code })) }
            } else { None };
            let bt = a["transport"] == json!("BLUETOOTH_COM");
            if kind == "LABEL_PRINTER" && a["transport"] == json!("WINDOWS_RAW") {
                // A label printer on the spooler must be a real, non-virtual Windows printer the person picked (never
                // OneNote/PDF/XPS/Fax, never an automatic choice); in lab builds the controlled sink is also accepted.
                let ok = (tgt == crate::print::LAB_SINK_PRINTER && crate::print::lab_raw_sink().is_some())
                    || blocking(Box::new(|| crate::print::printers())).await.ok().and_then(|v| v["printers"].as_array().cloned()).is_some_and(|list| list.iter().any(|p| p["name"] == json!(tgt) && p["virtual"] != json!(true)));
                return lock(rt)?.peripheral_save(a, None, ok, now());
            }
            if kind == "DISPLAY" {
                let ok = crate::display::monitors(window.app_handle()).iter().any(|m| m.name == tgt);
                return lock(rt)?.peripheral_save(a, None, ok, now());
            }
            let port_ok = blocking(Box::new(move || Ok(json!(if kind == "SCALE" { crate::scale::port_allowed(&tgt) } else if bt { crate::transport::com_ports().iter().any(|p| p.name == tgt && p.bluetooth) } else { true })))).await? == json!(true);
            lock(rt)?.peripheral_save(a, pinned, port_ok, now())
        }
        "peripherals" => lock(rt)?.peripherals(now()),
        "labelTemplates" => { let auth = lock(rt)?.peripherals(now())?; if auth["ok"] == json!(false) { return Ok(auth); } Ok(json!({ "ok": true, "templates": crate::label::templates(), "maxQuantity": crate::label::MAX_QTY, "supervisorQuantity": crate::label::SUPERVISOR_QTY })) }
        "labelPreview" | "labelPrint" => lock(rt)?.label_request(a, action == "labelPrint", now()),
        "labelConfirm" => lock(rt)?.label_confirm(a, now()),
        "displayMonitors" | "displayOpen" | "displayClose" | "displayStatus" | "displayTest" => {
            let manage = matches!(action, "displayMonitors" | "displayTest");
            let app = window.app_handle().clone();
            let cfg = {
                let mut r = lock(rt)?;
                if let Err(d) = r.display_gate(manage, now())? { return Ok(d); }
                r.display_cfg()
            };
            if action == "displayMonitors" { return Ok(json!({ "ok": true, "monitors": crate::display::monitors_json(&app) })); }
            if action == "displayClose" { crate::display::close(&app, true); return Ok(json!({ "ok": true, "status": crate::display::status(&app) })); }
            let Some(((co, term), cfg)) = cfg else { return Ok(json!({ "ok": false, "reason": "DISPLAY_NOT_CONFIGURED", "status": crate::display::status(&app) })); };
            match action {
                "displayStatus" => {
                    let present = crate::display::monitors(&app).iter().any(|m| Some(m.name.as_str()) == cfg["monitor"].as_str());
                    Ok(json!({ "ok": true, "status": crate::display::status(&app), "monitorPresent": present, "monitor": cfg["monitor"], "mode": cfg["mode"] }))
                }
                "displayTest" => { crate::display::test((&co, &term), cfg); crate::display::flush(&app); Ok(json!({ "ok": true, "status": crate::display::status(&app) })) }
                _ => Ok(crate::display::open(&app, (&co, &term), &cfg, a["auto"] == json!(true))),
            }
        }
        "scalePorts" => {
            let auth = lock(rt)?.pos_doc("manageCheck", &Value::Null, now())?;
            if auth["ok"] == json!(false) { return Ok(auth); }
            blocking(Box::new(|| Ok(json!({ "ok": true, "ports": crate::scale::ports(), "protocols": crate::scale::PROTOCOLS, "units": crate::scale::UNITS, "bauds": crate::scale::BAUDS })))).await
        }
        "scaleRead" | "scaleTest" | "scaleTare" => {
            let id = a["deviceId"].as_str().filter(|j| crate::runtime::is_uuid(j)).ok_or("INVALID_ARG:deviceId")?.to_string();
            let t = match lock(rt)?.scale_target(&id, action != "scaleRead", now())? { Ok(t) => t, Err(d) => return Ok(d) };
            // A reading never adds anything to a sale: the only contexts are a preview and the hub test.
            let ctx = if action == "scaleRead" { a["context"].as_str().filter(|c| *c == "PREVIEW").unwrap_or("PREVIEW") } else { "TEST" }.to_string();
            let (tare, test) = (action == "scaleTare", action == "scaleTest");
            blocking(Box::new(move || {
                use crate::scale::{exchange, parse, Cmd};
                let started = std::time::Instant::now();
                let mut raw = vec![];
                let mut ask = |cmd: Cmd| { let line = exchange(&t.serial, cmd); if let Ok(l) = &line { raw.push(l.clone()); } line.and_then(|l| parse(cmd, &l)) };
                let tare_result = if tare { Some(ask(Cmd::Tare)) } else { None };
                let w = ask(Cmd::Immediate);
                let tv = if t.read_tare && w.is_ok() { Some(ask(Cmd::TareQuery)) } else { None };
                let ev = crate::scale::event(&t.device_id, &t.serial.port, &t.unit, w, tv, Some(&ctx), now());
                let mut out = json!({ "ok": true, "event": ev, "ms": started.elapsed().as_millis() as u64 });
                if test { out["raw"] = json!(raw); }
                if let Some(r) = tare_result { out["tare"] = match r { Ok(crate::scale::Frame::Tare { value, unit }) => json!({ "status": "TARED", "value": value.text(), "unit": unit, "source": "SCALE" }), Ok(crate::scale::Frame::Busy) => json!({ "status": "BUSY" }), Ok(_) => json!({ "status": "REFUSED_BY_SCALE" }), Err(e) => json!({ "status": "FAILED", "error": e }) }; }
                Ok(out)
            })).await
        }
        _ => Err("UNKNOWN_ACTION".into()),
    }
}
