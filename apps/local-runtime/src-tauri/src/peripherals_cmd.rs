//! F04-D: authorization and validation for scales, label printers and the customer display. Configuration and physical
//! actions need printer.manage (decided here, in Rust, on every call); reading a weight needs the operator's receipt.read.
use crate::runtime::Runtime;
use serde_json::{json, Value};

fn target(a: &Value, max: usize) -> Result<String, String> {
    a["target"].as_str().map(str::trim).filter(|s| !s.is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control)).map(String::from).ok_or_else(|| "INVALID_ARG:target".to_string())
}

/// What a weight command needs from the registry. `tare` asks for the physical tare (printer.manage).
pub struct ScaleTarget { pub serial: crate::scale::Serial, pub unit: String, pub read_tare: bool, pub device_id: String }

impl Runtime {
    /// `pinned`: a LAN label printer's address resolved and policy-checked outside the lock; `port_ok`: the serial/COM
    /// port exists on this machine. Neither can come from the page.
    pub fn peripheral_save(&mut self, a: &Value, pinned: Option<String>, port_ok: bool, now: i64) -> Result<Value, String> {
        let c = match self.doc_ctx("printer.manage", "create", now)? { Ok(c) => c, Err(d) => return Ok(d) };
        let kind = a["kind"].as_str().unwrap_or("");
        let (transport, tgt, host, port, options): (String, Option<String>, Option<String>, Option<i64>, Value) = match kind {
            "SCALE" => {
                let t = target(a, 16)?;
                if !port_ok { return Err("SCALE_PORT_NOT_AVAILABLE".into()); }
                ("SERIAL".into(), Some(t), None, None, crate::scale::check_options(&a["options"])?)
            }
            "LABEL_PRINTER" => {
                let options = crate::label::check_profile(&a["options"])?;
                match a["transport"].as_str().unwrap_or("") {
                    "TCP" => {
                        let port = a["port"].as_i64().unwrap_or(i64::from(crate::transport::DEFAULT_PORT));
                        crate::transport::port_allowed(u16::try_from(port).map_err(|_| "DEST_PORT_NOT_ALLOWED")?).map_err(String::from)?;
                        let host = a["host"].as_str().map(str::trim).filter(|h| !h.is_empty() && h.len() <= 253).ok_or("INVALID_ARG:host")?.to_string();
                        ("TCP".into(), Some(pinned.ok_or("DEST_UNRESOLVED")?), Some(host), Some(port), options)
                    }
                    "WINDOWS_RAW" => ("WINDOWS_RAW".into(), Some(target(a, 256)?), None, None, options),
                    "BLUETOOTH_COM" => { let t = target(a, 16)?; if !port_ok { return Err("BT_PORT_NOT_AVAILABLE".into()); } ("BLUETOOTH_COM".into(), Some(t), None, None, options) }
                    _ => return Err("INVALID_ARG:transport".into()),
                }
            }
            "DISPLAY" => { let t = target(a, 120)?; if !port_ok { return Err("DISPLAY_MONITOR_NOT_AVAILABLE".into()); } ("NATIVE_WINDOW".into(), Some(t), None, None, crate::display::check_options(&a["options"])?) }
            _ => return Err("INVALID_ARG:kind".into()),
        };
        let who = c.who();
        let r = self.store_mut()?.peripheral_save(&who, a, kind, &transport, tgt, host, port, options, now)?;
        self.audit(now, "peripheral-save", Some(&c.user))?;
        Ok(r)
    }

    pub fn peripherals(&mut self, now: i64) -> Result<Value, String> {
        let c = match self.doc_ctx("receipt.read", "read", now)? { Ok(c) => c, Err(d) => return Ok(d) };
        let who = c.who();
        let list = self.store_mut()?.peripherals_list(&who)?;
        Ok(json!({ "ok": true, "devices": list.iter().map(|p| { let mut j = p.json(); if p.kind == "SCALE" { j["last"] = crate::scale::last(&p.id, now).unwrap_or(Value::Null); } j }).collect::<Vec<_>>() }))
    }

    /// The terminal's customer display, if one is configured: ((company, terminal), options + monitor). Not gated on purpose:
    /// it is only used to mirror the result of a call Rust already authorized, or to clear the screen.
    pub fn display_cfg(&mut self) -> Option<((String, String), Value)> {
        let id = self.identity().ok()?;
        let claims = self.claims(&id)?;
        let (company, terminal) = (id.company_id.clone()?, claims["terminalId"].as_str()?.to_string());
        let who = crate::store::cart::Who { company: &company, outlet: "", terminal: &terminal, user: "", can_discount: false, is_supervisor: false };
        let p = self.store_mut().ok()?.peripherals_list(&who).ok()?.into_iter().find(|p| p.kind == "DISPLAY")?;
        let mut cfg = p.options.clone();
        cfg["monitor"] = json!(p.target); cfg["deviceId"] = json!(p.id);
        Some(((company, terminal), cfg))
    }

    /// Display actions: open/close/status need receipt.read (any operator may bring the screen back); monitors and the
    /// test projection need printer.manage.
    pub fn display_gate(&mut self, manage: bool, now: i64) -> Result<Result<(), Value>, String> {
        let c = match self.doc_ctx(if manage { "printer.manage" } else { "receipt.read" }, if manage { "create" } else { "read" }, now)? { Ok(c) => c, Err(d) => return Ok(Err(d)) };
        if manage { self.audit(now, "display-manage", Some(&c.user))?; }
        Ok(Ok(()))
    }

    /// Reading: any operator with receipt.read. Test and tare: printer.manage. The scale must be this terminal's.
    pub fn scale_target(&mut self, id: &str, manage: bool, now: i64) -> Result<Result<ScaleTarget, Value>, String> {
        let c = match self.doc_ctx(if manage { "printer.manage" } else { "receipt.read" }, if manage { "create" } else { "read" }, now)? { Ok(c) => c, Err(d) => return Ok(Err(d)) };
        let who = c.who();
        let st = self.store_mut()?;
        let p = st.peripheral_get(&st.conn, &who, id)?.filter(|p| p.kind == "SCALE").ok_or("DEVICE_NOT_FOUND")?;
        let port = p.target.clone().unwrap_or_default();
        if manage { self.audit(now, "scale-manage", Some(&c.user))?; }
        Ok(Ok(ScaleTarget { serial: crate::scale::serial_of(&port, &p.options), unit: p.options["unit"].as_str().unwrap_or("kg").into(), read_tare: p.options["readTare"].as_bool().unwrap_or(true), device_id: p.id }))
    }
}
