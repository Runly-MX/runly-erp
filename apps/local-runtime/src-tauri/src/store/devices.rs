//! F04-B: device registry (several printers and one cash drawer per terminal), purpose assignments with a MANUAL alternate,
//! and the physical-action ledger (drawer opening). Commercial events create physical INTENTS inside their own transaction;
//! sending happens afterwards, outside the runtime lock. Nothing here is ever decided by a page or a module: Rust validates
//! every field, every address is policy-checked (crate::transport) and no operation carries bytes.
use super::cart::Who;
use super::{db_err, Store};
use crate::escpos;
use crate::store::docs::PrintTask;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub const AUTO_TTL_MS: i64 = 90_000;
pub const MAX_PRINTERS: i64 = 8;
pub const PURPOSES: [&str; 3] = ["SALE", "REFUND", "CASH_CLOSE"];
const TRIGGERS: [&str; 4] = ["SALE", "REFUND", "IN", "OUT"];

#[derive(Debug, Clone)]
pub struct Dev {
    pub id: String, pub kind: String, pub name: String, pub transport: Option<String>, pub target: Option<String>, pub host: Option<String>, pub port: Option<i64>,
    pub connect_ms: i64, pub write_ms: i64, pub profile: Option<String>, pub columns: Option<i64>, pub paper: Option<i64>, pub margin: i64,
    pub parent: Option<String>, pub pin: Option<i64>, pub on_ms: Option<i64>, pub off_ms: Option<i64>, pub open_on: String, pub manual: bool, pub manual_sup: bool, pub enabled: bool, pub version: i64,
}

/// Where and how one job or action goes. `adapter` is what crate::print dispatches on.
#[derive(Debug, Clone)]
pub struct Route { pub adapter: String, pub printer: String, pub target: String, pub port: u16, pub connect_ms: u64, pub write_ms: u64, pub columns: usize, pub paper: i64, pub margin: i64, pub profile: String, pub device_id: Option<String> }

const COLS: &str = "device_id,kind,name,transport,target,host,port,connect_timeout_ms,write_timeout_ms,profile,columns,paper,margin_mm,parent_device_id,drawer_pin,pulse_on_ms,pulse_off_ms,open_on,manual_open,manual_needs_supervisor,enabled,version";
fn dev_of(r: &rusqlite::Row) -> rusqlite::Result<Dev> {
    Ok(Dev { id: r.get(0)?, kind: r.get(1)?, name: r.get(2)?, transport: r.get(3)?, target: r.get(4)?, host: r.get(5)?, port: r.get(6)?, connect_ms: r.get(7)?, write_ms: r.get(8)?, profile: r.get(9)?, columns: r.get(10)?, paper: r.get(11)?, margin: r.get(12)?,
        parent: r.get(13)?, pin: r.get(14)?, on_ms: r.get(15)?, off_ms: r.get(16)?, open_on: r.get(17)?, manual: r.get::<_, i64>(18)? == 1, manual_sup: r.get::<_, i64>(19)? == 1, enabled: r.get::<_, i64>(20)? == 1, version: r.get(21)? })
}
fn clean_name(v: &Value, k: &str, max: usize) -> Result<String, String> {
    let s = v[k].as_str().map(str::trim).filter(|s| !s.is_empty() && s.chars().count() <= max && !s.chars().any(char::is_control)).ok_or_else(|| format!("INVALID_ARG:{k}"))?;
    Ok(s.to_string())
}
fn purpose_of(kind: &str) -> Option<&'static str> { match kind { "SALE" => Some("SALE"), "REFUND" => Some("REFUND"), "CASH_CLOSE" => Some("CASH_CLOSE"), _ => None } }

impl Dev {
    pub fn json(&self) -> Value {
        let prof = self.profile.as_deref().and_then(escpos::profile);
        json!({ "deviceId": self.id, "kind": self.kind, "name": self.name, "transport": self.transport, "target": if self.transport.as_deref() == Some("TCP") { json!(null) } else { json!(self.target) }, "host": self.host, "port": self.port,
            "connectTimeoutMs": self.connect_ms, "writeTimeoutMs": self.write_ms, "profile": self.profile, "profileInfo": prof.map(escpos::describe), "columns": self.columns, "paper": self.paper, "marginMm": self.margin,
            "parentDeviceId": self.parent, "drawerPin": self.pin, "pulseOnMs": self.on_ms, "pulseOffMs": self.off_ms, "openOn": self.open_on.split(',').filter(|x| !x.is_empty()).collect::<Vec<_>>(),
            "manualOpen": self.manual, "manualNeedsSupervisor": self.manual_sup, "enabled": self.enabled, "version": self.version, "physicallyCertified": false })
    }
}

impl Store {
    pub fn device_row(&self, conn: &Connection, who: &Who, id: &str) -> Result<Option<Dev>, String> {
        conn.query_row(&format!("SELECT {COLS} FROM device WHERE device_id=?1 AND company_id=?2 AND terminal_id=?3"), [id, who.company, who.terminal], dev_of).optional().map_err(db_err)
    }
    pub fn devices_list(&self, conn: &Connection, who: &Who) -> Result<Vec<Dev>, String> {
        let mut st = conn.prepare(&format!("SELECT {COLS} FROM device WHERE company_id=?1 AND terminal_id=?2 AND enabled=1 ORDER BY kind, name, device_id")).map_err(db_err)?;
        let rows = st.query_map([who.company, who.terminal], dev_of).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        Ok(rows)
    }
    pub fn drawer_get(&self, conn: &Connection, who: &Who) -> Result<Option<Dev>, String> {
        match conn.query_row(&format!("SELECT {COLS} FROM device WHERE company_id=?1 AND terminal_id=?2 AND kind='DRAWER' AND enabled=1"), [who.company, who.terminal], dev_of).optional() {
            // shortcut: a store still below schema 14 (only the historical upgrade tests write through one) has no drawer.
            Err(e) if e.to_string().contains("no such table: device") => Ok(None),
            r => r.map_err(db_err),
        }
    }
    pub fn role_device(&self, conn: &Connection, who: &Who, purpose: &str) -> Result<Option<String>, String> {
        conn.query_row("SELECT d.device_id FROM device_role r JOIN device d ON d.device_id=r.device_id WHERE r.company_id=?1 AND r.terminal_id=?2 AND r.purpose=?3 AND d.enabled=1", [who.company, who.terminal, purpose], |r| r.get(0)).optional().map_err(db_err)
    }
    pub fn roles_json(&self, who: &Who) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT purpose,device_id,alternate_device_id FROM device_role WHERE company_id=?1 AND terminal_id=?2").map_err(db_err)?;
        let rows: Vec<Value> = st.query_map([who.company, who.terminal], |r| Ok(json!({ "purpose": r.get::<_, String>(0)?, "deviceId": r.get::<_, String>(1)?, "alternateDeviceId": r.get::<_, Option<String>>(2)? }))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        Ok(json!(rows))
    }

    /// Create or update a printer or the drawer. `pinned` is the address Rust resolved and policy-checked for a TCP printer
    /// (the caller never supplies it); `com_ok` that the Bluetooth port exists on this machine.
    pub fn device_save(&mut self, who: &Who, a: &Value, pinned: Option<String>, com_ok: bool, now: i64) -> Result<Value, String> {
        let kind = a["kind"].as_str().filter(|k| ["PRINTER", "DRAWER"].contains(k)).ok_or("INVALID_ARG:kind")?;
        let name = clean_name(a, "name", 60)?;
        let existing = match a["deviceId"].as_str() { Some(id) => Some(self.device_row(&self.conn, who, id)?.ok_or("DEVICE_NOT_FOUND")?), None => None };
        if let Some(e) = &existing { if e.kind != kind || a["version"].as_i64() != Some(e.version) { return Err("VERSION_CONFLICT".into()); } }
        let tx = self.begin()?;
        let id = match &existing { Some(e) => e.id.clone(), None => crate::runtime::uuid_v4()? };
        let ver = existing.as_ref().map_or(1, |e| e.version + 1);
        if kind == "PRINTER" {
            let n: i64 = tx.query_row("SELECT COUNT(*) FROM device WHERE company_id=?1 AND terminal_id=?2 AND kind='PRINTER' AND enabled=1 AND device_id<>?3", [who.company, who.terminal, &id], |r| r.get(0)).map_err(db_err)?;
            if n >= MAX_PRINTERS { return Err("TOO_MANY_DEVICES".into()); }
            let transport = a["transport"].as_str().filter(|t| ["WINDOWS_GDI", "WINDOWS_RAW", "TCP", "BLUETOOTH_COM"].contains(t)).ok_or("INVALID_ARG:transport")?;
            let prof = if transport == "WINDOWS_GDI" { None } else { Some(escpos::profile(a["profile"].as_str().unwrap_or("")).ok_or("INVALID_ARG:profile")?) };
            let paper = match prof { Some(p) => p.paper_mm, None => a["paper"].as_i64().filter(|p| [58, 80].contains(p)).ok_or("INVALID_ARG:paper")? };
            let columns = a["columns"].as_i64().unwrap_or(prof.map_or(super::docs::columns_for(paper), |p| p.columns) as i64);
            if !(24..=64).contains(&columns) || prof.is_some_and(|p| columns > p.columns as i64) { return Err("INVALID_ARG:columns".into()); }
            let margin = a["marginMm"].as_i64().unwrap_or(0);
            if !(0..=10).contains(&margin) { return Err("INVALID_ARG:marginMm".into()); }
            let (target, host, port): (String, Option<String>, Option<i64>) = match transport {
                "WINDOWS_GDI" | "WINDOWS_RAW" => (clean_name(a, "target", 256)?, None, None),
                "TCP" => {
                    let port = a["port"].as_i64().unwrap_or(crate::transport::DEFAULT_PORT as i64);
                    crate::transport::port_allowed(u16::try_from(port).map_err(|_| "DEST_PORT_NOT_ALLOWED")?).map_err(String::from)?;
                    (pinned.ok_or("DEST_UNRESOLVED")?, Some(clean_name(a, "host", 253)?), Some(port))
                }
                _ => { let t = clean_name(a, "target", 16)?; if !com_ok { return Err("BT_PORT_NOT_AVAILABLE".into()); } (t, None, None) }
            };
            let (cm, wm) = (a["connectTimeoutMs"].as_i64().unwrap_or(3000), a["writeTimeoutMs"].as_i64().unwrap_or(5000));
            if !(300..=15000).contains(&cm) || !(300..=30000).contains(&wm) { return Err("INVALID_ARG:timeout".into()); }
            tx.execute("INSERT INTO device(device_id,company_id,terminal_id,kind,name,transport,target,host,port,connect_timeout_ms,write_timeout_ms,profile,columns,paper,margin_mm,version,updated_at,updated_by) VALUES(?1,?2,?3,'PRINTER',?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17) \
                ON CONFLICT(device_id) DO UPDATE SET name=excluded.name,transport=excluded.transport,target=excluded.target,host=excluded.host,port=excluded.port,connect_timeout_ms=excluded.connect_timeout_ms,write_timeout_ms=excluded.write_timeout_ms,profile=excluded.profile,columns=excluded.columns,paper=excluded.paper,margin_mm=excluded.margin_mm,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by",
                params![id, who.company, who.terminal, name, transport, target, host, port, cm, wm, prof.map(|p| p.id), columns, paper, margin, ver, now, who.user]).map_err(db_err)?;
        } else {
            let parent = a["parentDeviceId"].as_str().unwrap_or("");
            let prof_id: String = if parent.is_empty() {
                let c = self.printer_get(&tx, who)?;
                if c["adapter"] != "ESCPOS_RAW" || c["printer"].is_null() { return Err("DRAWER_NEEDS_ESCPOS_PRINTER".into()); }
                c["profile"].as_str().unwrap_or("").into()
            } else {
                let p = self.device_row(&tx, who, parent)?.filter(|p| p.kind == "PRINTER" && p.enabled).ok_or("DRAWER_PARENT")?;
                if p.transport.as_deref() == Some("WINDOWS_GDI") { return Err("DRAWER_NEEDS_ESCPOS_PRINTER".into()); }
                p.profile.clone().unwrap_or_default()
            };
            let (pin, on, off) = (a["drawerPin"].as_i64().unwrap_or(2), a["pulseOnMs"].as_i64().unwrap_or(100), a["pulseOffMs"].as_i64().unwrap_or(200));
            escpos::drawer_pulse(escpos::profile(&prof_id).ok_or("PROFILE_UNKNOWN")?, pin, on, off)?;
            let mut open: Vec<&str> = a["openOn"].as_array().map(|l| l.iter().filter_map(|x| x.as_str()).collect()).unwrap_or_default();
            if open.iter().any(|t| !TRIGGERS.contains(t)) { return Err("INVALID_ARG:openOn".into()); }
            open.sort_unstable(); open.dedup();
            let others: i64 = tx.query_row("SELECT COUNT(*) FROM device WHERE company_id=?1 AND terminal_id=?2 AND kind='DRAWER' AND enabled=1 AND device_id<>?3", [who.company, who.terminal, &id], |r| r.get(0)).map_err(db_err)?;
            if others > 0 { return Err("DRAWER_ALREADY".into()); }
            tx.execute("INSERT INTO device(device_id,company_id,terminal_id,kind,name,parent_device_id,drawer_pin,pulse_on_ms,pulse_off_ms,open_on,manual_open,manual_needs_supervisor,version,updated_at,updated_by) VALUES(?1,?2,?3,'DRAWER',?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14) \
                ON CONFLICT(device_id) DO UPDATE SET name=excluded.name,parent_device_id=excluded.parent_device_id,drawer_pin=excluded.drawer_pin,pulse_on_ms=excluded.pulse_on_ms,pulse_off_ms=excluded.pulse_off_ms,open_on=excluded.open_on,manual_open=excluded.manual_open,manual_needs_supervisor=excluded.manual_needs_supervisor,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by",
                params![id, who.company, who.terminal, name, parent, pin, on, off, open.join(","), a["manualOpen"].as_bool().unwrap_or(true) as i64, a["manualNeedsSupervisor"].as_bool().unwrap_or(true) as i64, ver, now, who.user]).map_err(db_err)?;
        }
        let out = self.device_row(&tx, who, &id)?.ok_or("DEVICE_NOT_FOUND")?.json();
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "device": out }))
    }

    /// Soft removal: roles pointing at it fall back to the terminal printer, a drawer wired to it is disabled. History stays.
    pub fn device_disable(&mut self, who: &Who, id: &str, version: i64, now: i64) -> Result<Value, String> {
        let d = self.device_row(&self.conn, who, id)?.ok_or("DEVICE_NOT_FOUND")?;
        if d.version != version { return Err("VERSION_CONFLICT".into()); }
        let tx = self.begin()?;
        tx.execute("UPDATE device SET enabled=0, version=version+1, updated_at=?2, updated_by=?3 WHERE device_id=?1", params![id, now, who.user]).map_err(db_err)?;
        tx.execute("DELETE FROM device_role WHERE company_id=?1 AND terminal_id=?2 AND device_id=?3", params![who.company, who.terminal, id]).map_err(db_err)?;
        tx.execute("UPDATE device_role SET alternate_device_id=NULL WHERE company_id=?1 AND terminal_id=?2 AND alternate_device_id=?3", params![who.company, who.terminal, id]).map_err(db_err)?;
        tx.execute("UPDATE device SET enabled=0, version=version+1 WHERE company_id=?1 AND terminal_id=?2 AND kind='DRAWER' AND parent_device_id=?3", params![who.company, who.terminal, id]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true }))
    }

    /// Main printer (and optional manual alternate) of a purpose. `None` main = back to the F04-A terminal printer.
    pub fn role_set(&mut self, who: &Who, purpose: &str, main: Option<&str>, alternate: Option<&str>, now: i64) -> Result<Value, String> {
        if !PURPOSES.contains(&purpose) { return Err("INVALID_ARG:purpose".into()); }
        let ok = |s: &Store, id: &str| -> Result<(), String> { s.device_row(&s.conn, who, id)?.filter(|d| d.kind == "PRINTER" && d.enabled).map(|_| ()).ok_or_else(|| "DEVICE_NOT_FOUND".to_string()) };
        match main {
            None => { if alternate.is_some() { return Err("ALTERNATE_NEEDS_MAIN".into()); } self.conn.execute("DELETE FROM device_role WHERE company_id=?1 AND terminal_id=?2 AND purpose=?3", params![who.company, who.terminal, purpose]).map_err(db_err)?; }
            Some(m) => {
                ok(self, m)?;
                if let Some(a) = alternate { ok(self, a)?; if a == m { return Err("ALTERNATE_SAME".into()); } }
                self.conn.execute("INSERT INTO device_role(company_id,terminal_id,purpose,device_id,alternate_device_id,updated_at,updated_by) VALUES(?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(company_id,terminal_id,purpose) DO UPDATE SET device_id=excluded.device_id,alternate_device_id=excluded.alternate_device_id,updated_at=excluded.updated_at,updated_by=excluded.updated_by",
                    params![who.company, who.terminal, purpose, m, alternate, now, who.user]).map_err(db_err)?;
            }
        }
        Ok(json!({ "ok": true, "roles": self.roles_json(who)? }))
    }

    /// Resolves where a job goes: its device if it has one (must still be enabled), else the F04-A terminal printer.
    pub fn route_for(&self, conn: &Connection, who: &Who, device_id: Option<&str>, fallback_printer: Option<&str>) -> Result<Route, String> {
        if let Some(id) = device_id {
            let d = self.device_row(conn, who, id)?.filter(|d| d.enabled && d.kind == "PRINTER").ok_or("DEVICE_NOT_AVAILABLE")?;
            let (t, prof) = (d.transport.clone().unwrap_or_default(), d.profile.clone());
            let adapter = match t.as_str() { "WINDOWS_GDI" => "WINDOWS_GDI", "WINDOWS_RAW" => "ESCPOS_RAW", "TCP" => "ESCPOS_TCP", _ => "ESCPOS_COM" };
            return Ok(Route { adapter: adapter.into(), printer: if t.starts_with("WINDOWS") { d.target.clone().unwrap_or_default() } else { d.name.clone() }, target: d.target.clone().unwrap_or_default(), port: d.port.unwrap_or(0) as u16,
                connect_ms: d.connect_ms as u64, write_ms: d.write_ms as u64, columns: d.columns.unwrap_or(48) as usize, paper: d.paper.unwrap_or(80), margin: d.margin, profile: prof.unwrap_or_default(), device_id: Some(d.id) });
        }
        let c = self.printer_get(conn, who)?;
        let printer = c["printer"].as_str().or(fallback_printer).ok_or("NO_PRINTER")?.to_string();
        Ok(Route { adapter: c["adapter"].as_str().unwrap_or("WINDOWS_GDI").into(), printer, target: String::new(), port: 0, connect_ms: 3000, write_ms: 5000, columns: c["columns"].as_i64().unwrap_or(48) as usize,
            paper: c["paper"].as_i64().unwrap_or(80), margin: c["marginMm"].as_i64().unwrap_or(0), profile: c["profile"].as_str().unwrap_or("generic-80").into(), device_id: None })
    }

    /// Attach the purpose's device to a freshly inserted job (called by job_insert).
    pub fn job_route_attach(&self, conn: &Connection, who: &Who, job: &str, kind: &str, explicit: Option<&str>) -> Result<(), String> {
        let id = match explicit { Some(e) => Some(e.to_string()), None => match purpose_of(kind) { Some(p) => self.role_device(conn, who, p)?, None => None } };
        if let Some(id) = id {
            let d = self.device_row(conn, who, &id)?.filter(|d| d.enabled && d.kind == "PRINTER").ok_or("DEVICE_NOT_FOUND")?;
            conn.execute("UPDATE print_job SET device_id=?2, printer=?3 WHERE job_id=?1", params![job, id, d.name]).map_err(db_err)?;
        }
        Ok(())
    }

    /// Manual substitution on the purpose's alternate. Only a job that CERTAINLY did not go out (FAILED/QUEUED) can move; an
    /// UNKNOWN one must first be resolved by a person. The new job points at the old one; the old one is closed, never reused.
    pub fn job_reassign(&mut self, who: &Who, job: &str, now: i64) -> Result<Value, String> { self.job_replace(who, job, true, now) }

    /// A resend after an incident is a NEW job pointing at the old one (`replaces_job`), never the old one again, and never
    /// more than one per old job. Allowed from FAILED/QUEUED (certainly not out) or from a job a supervisor closed as
    /// RESOLVED_NOT_PRINTED; an UNKNOWN one must be resolved first. `alternate`: the purpose's alternate printer, else the
    /// same device/printer. No sale, folio, payment or movement is created (the job only references the issued document).
    pub fn job_replace(&mut self, who: &Who, job: &str, alternate: bool, now: i64) -> Result<Value, String> {
        let j = self.job_get(who, job)?;
        let state = j["state"].as_str().unwrap_or("");
        match state { "FAILED" | "QUEUED" => {} "CANCELLED" if j["error"] == "RESOLVED_NOT_PRINTED" => {} "UNKNOWN" => return Err("RESOLVE_FIRST".into()), s => return Err(format!("JOB_NOT_REASSIGNABLE:{s}")) }
        let taken: i64 = self.conn.query_row("SELECT COUNT(*) FROM print_job WHERE replaces_job=?1", [job], |r| r.get(0)).map_err(db_err)?;
        if taken > 0 { return Err("ALREADY_REPLACED".into()); }
        let kind = j["docKind"].as_str().unwrap_or("");
        let (dev, name) = if alternate {
            let purpose = purpose_of(kind).ok_or("JOB_NOT_REASSIGNABLE:KIND")?;
            let alt: Option<String> = self.conn.query_row("SELECT alternate_device_id FROM device_role WHERE company_id=?1 AND terminal_id=?2 AND purpose=?3", [who.company, who.terminal, purpose], |r| r.get(0)).optional().map_err(db_err)?.flatten();
            let alt = alt.ok_or("NO_ALTERNATE")?;
            let d = self.device_row(&self.conn, who, &alt)?.filter(|d| d.enabled).ok_or("DEVICE_NOT_AVAILABLE")?;
            (Some(alt), Some(d.name))
        } else { (j["deviceId"].as_str().map(String::from), j["printer"].as_str().map(String::from)) };
        let tx = self.begin()?;
        let note = if alternate { format!("Reasignada desde {} a {}", &job[..8.min(job.len())], name.as_deref().unwrap_or("-")) } else { format!("Reenvio del trabajo {}", &job[..8.min(job.len())]) };
        let id = self.job_insert(&tx, who, kind, j["docId"].as_str(), "MANUAL", name.as_deref(), Some(&note), now)?;
        tx.execute("UPDATE print_job SET device_id=COALESCE(?2,device_id), printer=COALESCE(?3,printer), replaces_job=?4 WHERE job_id=?1", params![id, dev, name, job]).map_err(db_err)?;
        if state != "CANCELLED" { tx.execute("UPDATE print_job SET state='CANCELLED', error=?4, resolved_by=?2, updated_at=?3 WHERE job_id=?1", params![job, who.user, now, if alternate { "REASSIGNED" } else { "RESENT" }]).map_err(db_err)?; }
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "jobId": id, "replaces": job }))
    }

    // ---- physical actions: drawer ---------------------------------------------------------------------------------
    /// Inside the commercial transaction: queue ONE automatic opening for this confirmed event, if the policy says so.
    pub fn drawer_intent(&self, conn: &Connection, who: &Who, trigger: &str, event_id: &str, now: i64) -> Result<Option<String>, String> {
        let Some(d) = self.drawer_get(conn, who)? else { return Ok(None) };
        if !d.open_on.split(',').any(|t| t == trigger) { return Ok(None); }
        if trigger == "SALE" {
            // A sale confirmed long ago (an old Edge ack read again) never opens the drawer now.
            let at: i64 = conn.query_row("SELECT created_at FROM sale WHERE sale_id=?1", [event_id], |r| r.get(0)).map_err(db_err)?;
            if now - at > AUTO_TTL_MS { return Ok(None); }
            let cash: i64 = conn.query_row("SELECT COUNT(*) FROM sale_payment WHERE sale_id=?1 AND method='CASH'", [event_id], |r| r.get(0)).map_err(db_err)?;
            if cash == 0 { return Ok(None); }
        }
        let id = crate::runtime::uuid_v4()?;
        let n = conn.execute("INSERT OR IGNORE INTO device_action(action_id,company_id,terminal_id,device_id,kind,origin,trigger_kind,trigger_ref,requested_by,state,created_at,updated_at) VALUES(?1,?2,?3,?4,'DRAWER_OPEN','AUTO',?5,?6,?7,'QUEUED',?8,?8)",
            params![id, who.company, who.terminal, d.id, trigger, event_id, who.user, now]).map_err(db_err)?;
        Ok(if n == 1 { Some(id) } else { None })
    }

    /// Manual opening: an operator with the cash capability (and a supervisor when the drawer says so) gives a reason. The
    /// request id makes a double Enter or a retry the SAME action. It never creates a cash movement.
    pub fn drawer_manual(&mut self, who: &Who, request_id: &str, reason: &str, approver: Option<&str>, now: i64) -> Result<Value, String> {
        let d = self.drawer_get(&self.conn, who)?.ok_or("DRAWER_NOT_CONFIGURED")?;
        if !d.manual { return Err("DRAWER_MANUAL_DISABLED".into()); }
        let reason = reason.trim();
        if reason.chars().count() < 3 || reason.chars().count() > 120 || reason.chars().any(char::is_control) { return Err("REASON_REQUIRED".into()); }
        if d.manual_sup && approver.is_none() { return Err("SUPERVISOR_REQUIRED".into()); }
        if let Some(a) = self.conn.query_row("SELECT action_id,terminal_id,state FROM device_action WHERE action_id=?1", [request_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))).optional().map_err(db_err)? {
            if a.1 != who.terminal { return Err("REQUEST_ID_REUSED".into()); }
            return Ok(json!({ "ok": true, "actionId": a.0, "replayed": true, "state": a.2 }));
        }
        let open: i64 = self.conn.query_row("SELECT COUNT(*) FROM till_session WHERE company_id=?1 AND terminal_id=?2 AND state='OPEN'", [who.company, who.terminal], |r| r.get(0)).map_err(db_err)?;
        if open == 0 { return Err("NO_OPEN_SESSION".into()); }
        self.conn.execute("INSERT INTO device_action(action_id,company_id,terminal_id,device_id,kind,origin,trigger_kind,trigger_ref,reason,requested_by,approved_by,state,created_at,updated_at) VALUES(?1,?2,?3,?4,'DRAWER_OPEN','MANUAL','MANUAL',?1,?5,?6,?7,'QUEUED',?8,?8)",
            params![request_id, who.company, who.terminal, d.id, reason, who.user, approver, now]).map_err(db_err)?;
        Ok(json!({ "ok": true, "actionId": request_id, "replayed": false, "state": "QUEUED" }))
    }

    pub fn action_get(&self, who: &Who, id: &str) -> Result<Value, String> {
        self.conn.query_row("SELECT action_id,device_id,origin,trigger_kind,trigger_ref,state,attempts,error,requested_by,approved_by,created_at,updated_at,resolved_by FROM device_action WHERE action_id=?1 AND company_id=?2 AND terminal_id=?3", [id, who.company, who.terminal],
            |r| Ok(json!({ "actionId": r.get::<_, String>(0)?, "deviceId": r.get::<_, String>(1)?, "origin": r.get::<_, String>(2)?, "triggerKind": r.get::<_, Option<String>>(3)?, "triggerRef": r.get::<_, Option<String>>(4)?, "state": r.get::<_, String>(5)?,
                "attempts": r.get::<_, i64>(6)?, "error": r.get::<_, Option<String>>(7)?, "requestedBy": r.get::<_, String>(8)?, "approvedBy": r.get::<_, Option<String>>(9)?, "createdAt": r.get::<_, i64>(10)?, "updatedAt": r.get::<_, i64>(11)?, "resolvedBy": r.get::<_, Option<String>>(12)? })))
            .optional().map_err(db_err)?.ok_or_else(|| "ACTION_NOT_FOUND".to_string())
    }
    pub fn actions_list(&self, who: &Who, open_only: bool, limit: i64) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT action_id FROM device_action WHERE company_id=?1 AND terminal_id=?2 AND (?3=0 OR state IN ('QUEUED','SENDING','DELIVERED','FAILED','UNKNOWN')) ORDER BY created_at DESC, action_id DESC LIMIT ?4").map_err(db_err)?;
        let ids: Vec<String> = st.query_map(params![who.company, who.terminal, open_only as i64, limit.clamp(1, 200)], |r| r.get(0)).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        Ok(json!({ "ok": true, "actions": ids.iter().map(|i| self.action_get(who, i)).collect::<Result<Vec<_>, _>>()? }))
    }
    /// Auto actions waiting to be sent (the UI flushes them after a commercial event). Stale ones are closed, never sent late.
    pub fn actions_pending(&mut self, who: &Who, now: i64) -> Result<Vec<String>, String> {
        self.conn.execute("UPDATE device_action SET state='CANCELLED', error='EXPIRED_NOT_SENT', updated_at=?3 WHERE company_id=?1 AND terminal_id=?2 AND origin='AUTO' AND state IN ('QUEUED','FAILED') AND ?3-created_at>?4", params![who.company, who.terminal, now, AUTO_TTL_MS]).map_err(db_err)?;
        let mut st = self.conn.prepare("SELECT action_id FROM device_action WHERE company_id=?1 AND terminal_id=?2 AND state='QUEUED' ORDER BY created_at").map_err(db_err)?;
        let v = st.query_map([who.company, who.terminal], |r| r.get(0)).map_err(db_err)?.collect::<Result<Vec<String>, _>>().map_err(db_err)?;
        Ok(v)
    }

    /// QUEUED/FAILED -> SENDING (committed before any byte moves). The pulse is built here from the validated configuration.
    pub fn action_claim(&mut self, who: &Who, id: &str, now: i64) -> Result<PrintTask, String> {
        let a = self.action_get(who, id)?;
        let state = a["state"].as_str().unwrap_or("");
        if !["QUEUED", "FAILED"].contains(&state) { return Err(format!("ACTION_NOT_DISPATCHABLE:{state}")); }
        if a["origin"] == "AUTO" && now - a["createdAt"].as_i64().unwrap_or(0) > AUTO_TTL_MS {
            self.conn.execute("UPDATE device_action SET state='CANCELLED', error='EXPIRED_NOT_SENT', updated_at=?2 WHERE action_id=?1", params![id, now]).map_err(db_err)?;
            return Err("ACTION_EXPIRED".into());
        }
        let d = self.device_row(&self.conn, who, a["deviceId"].as_str().unwrap_or(""))?.filter(|d| d.enabled && d.kind == "DRAWER").ok_or("DEVICE_NOT_AVAILABLE")?;
        let parent = d.parent.clone().unwrap_or_default();
        let route = if parent.is_empty() { self.route_for(&self.conn, who, None, None)? } else { self.route_for(&self.conn, who, Some(&parent), None)? };
        if route.adapter == "WINDOWS_GDI" { return Err("DRAWER_NEEDS_ESCPOS_PRINTER".into()); }
        let bytes = escpos::drawer_pulse(escpos::profile(&route.profile).ok_or("PROFILE_UNKNOWN")?, d.pin.unwrap_or(2), d.on_ms.unwrap_or(100), d.off_ms.unwrap_or(200))?;
        let tx = self.begin()?;
        tx.execute("UPDATE device_action SET state='SENDING', attempts=attempts+1, error=NULL, updated_at=?2 WHERE action_id=?1", params![id, now]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(PrintTask { job_id: id.into(), printer: route.printer, title: "Apertura de cajon".into(), lines: vec![], logo_png: None, columns: route.columns, paper_mm: route.paper, margin_mm: 0, adapter: route.adapter, bytes: Some(bytes),
            device_id: route.device_id, target: route.target, port: route.port, connect_ms: route.connect_ms, write_ms: route.write_ms })
    }
    pub fn action_finish(&mut self, who: &Who, id: &str, outcome: &Result<i64, String>, now: i64) -> Result<Value, String> {
        let n = match outcome {
            Ok(_) => self.conn.execute("UPDATE device_action SET state='DELIVERED', updated_at=?2 WHERE action_id=?1 AND state='SENDING'", params![id, now]),
            Err(c) if crate::transport::is_uncertain(c) => self.conn.execute("UPDATE device_action SET state='UNKNOWN', error=?2, updated_at=?3 WHERE action_id=?1 AND state='SENDING'", params![id, c, now]),
            Err(c) => self.conn.execute("UPDATE device_action SET state='FAILED', error=?2, updated_at=?3 WHERE action_id=?1 AND state='SENDING'", params![id, c.chars().take(120).collect::<String>(), now]),
        }.map_err(db_err)?;
        if n != 1 { return Err("ACTION_STATE_CHANGED".into()); }
        self.action_get(who, id)
    }
    /// Startup: a pulse that was SENDING may or may not have happened; a stale automatic one that never left is closed.
    pub fn action_recover(&self) -> Result<i64, String> {
        let a = self.conn.execute("UPDATE device_action SET state='UNKNOWN', error='INTERRUPTED_WHILE_SENDING' WHERE state='SENDING'", []).map_err(db_err)?;
        let b = self.conn.execute("UPDATE device_action SET state='CANCELLED', error='EXPIRED_NOT_SENT' WHERE origin='AUTO' AND state IN ('QUEUED','FAILED') AND (strftime('%s','now')*1000)-created_at>?1", [AUTO_TTL_MS]).map_err(db_err)?;
        Ok((a + b) as i64)
    }
    /// A person's decision about an uncertain or delivered pulse. Nothing is ever resent by the system.
    pub fn action_resolve(&mut self, who: &Who, id: &str, outcome: &str, now: i64) -> Result<Value, String> {
        let a = self.action_get(who, id)?;
        let state = a["state"].as_str().unwrap_or("").to_string();
        let (to, allowed): (&str, &[&str]) = match outcome {
            "OPENED" => ("CONFIRMED", &["DELIVERED", "UNKNOWN"]),
            "NOT_OPENED" => ("FAILED", &["DELIVERED", "UNKNOWN"]),
            "CANCEL" => ("CANCELLED", &["QUEUED", "FAILED", "UNKNOWN"]),
            _ => return Err("INVALID_ARG:outcome".into()),
        };
        if !allowed.contains(&state.as_str()) { return Err(format!("INVALID_TRANSITION:{state}")); }
        let err = if outcome == "NOT_OPENED" { Some("OPERATOR_NOT_OPENED") } else { None };
        self.conn.execute("UPDATE device_action SET state=?2, resolved_by=?3, error=COALESCE(?4,error), updated_at=?5 WHERE action_id=?1 AND state=?6", params![id, to, who.user, err, now, state]).map_err(db_err)?;
        self.action_get(who, id)
    }

    /// F04-E: raw inventory for device_evidence::report (targets kept for OS detection; the report sanitizes them). Only
    /// reachable through Runtime::device_inventory, never as a pos_doc action.
    pub fn device_inventory(&self, who: &Who) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT device_id,doc_kind,state,error,created_at,origin,adapter,payload_bytes,payload_sha,attempts FROM print_job WHERE company_id=?1 AND terminal_id=?2 ORDER BY created_at DESC LIMIT 200").map_err(db_err)?;
        let jobs: Vec<Value> = st.query_map([who.company, who.terminal], |r| Ok(json!({ "deviceId": r.get::<_, Option<String>>(0)?, "docKind": r.get::<_, String>(1)?, "state": r.get::<_, String>(2)?, "error": r.get::<_, Option<String>>(3)?, "createdAt": r.get::<_, i64>(4)?,
            "origin": r.get::<_, String>(5)?, "adapter": r.get::<_, Option<String>>(6)?, "payloadBytes": r.get::<_, Option<i64>>(7)?, "payloadSha256": r.get::<_, Option<String>>(8)?, "attempts": r.get::<_, i64>(9)? }))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        let mut st = self.conn.prepare("SELECT device_id,state,error,created_at FROM device_action WHERE company_id=?1 AND terminal_id=?2 ORDER BY created_at DESC LIMIT 200").map_err(db_err)?;
        let actions: Vec<Value> = st.query_map([who.company, who.terminal], |r| Ok(json!({ "deviceId": r.get::<_, String>(0)?, "state": r.get::<_, String>(1)?, "error": r.get::<_, Option<String>>(2)?, "createdAt": r.get::<_, i64>(3)? }))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        let peripherals = self.peripherals_list(who)?;
        let devices: Vec<Value> = self.devices_list(&self.conn, who)?.iter().map(|d| match peripherals.iter().find(|p| p.id == d.id) {
            Some(p) => { let mut j = p.json(); j["target"] = json!(p.target); j }
            None => { let mut j = d.json(); j["target"] = json!(d.target); j }
        }).collect();
        // F05-B: which design version each document type uses (ids, versions and hashes only; never the design text).
        let t = self.templates_state(who.company)?;
        let templates = json!({ "active": t["active"], "versions": t["versions"].as_array().map(|v| v.len()).unwrap_or(0) });
        Ok(json!({ "devices": devices, "jobs": jobs, "actions": actions, "roles": self.roles_json(who)?, "templates": templates }))
    }

    /// Sanitized diagnostic: configuration, counters, hashes and sizes. No ticket content, reasons, PINs, tokens or amounts.
    pub fn device_diagnostics(&self, who: &Who, now: i64) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT job_id,doc_kind,origin,state,adapter,device_id,payload_bytes,payload_sha,attempts,error,created_at FROM print_job WHERE company_id=?1 AND terminal_id=?2 ORDER BY created_at DESC LIMIT 100").map_err(db_err)?;
        let jobs: Vec<Value> = st.query_map([who.company, who.terminal], |r| Ok(json!({ "jobId": r.get::<_, String>(0)?, "docKind": r.get::<_, String>(1)?, "origin": r.get::<_, String>(2)?, "state": r.get::<_, String>(3)?, "adapter": r.get::<_, Option<String>>(4)?, "deviceId": r.get::<_, Option<String>>(5)?,
            "payloadBytes": r.get::<_, Option<i64>>(6)?, "payloadSha256": r.get::<_, Option<String>>(7)?, "attempts": r.get::<_, i64>(8)?, "error": r.get::<_, Option<String>>(9)?, "createdAt": r.get::<_, i64>(10)? }))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        let mut st = self.conn.prepare("SELECT action_id,origin,trigger_kind,state,attempts,error,created_at FROM device_action WHERE company_id=?1 AND terminal_id=?2 ORDER BY created_at DESC LIMIT 100").map_err(db_err)?;
        let actions: Vec<Value> = st.query_map([who.company, who.terminal], |r| Ok(json!({ "actionId": r.get::<_, String>(0)?, "origin": r.get::<_, String>(1)?, "triggerKind": r.get::<_, Option<String>>(2)?, "state": r.get::<_, String>(3)?, "attempts": r.get::<_, i64>(4)?, "error": r.get::<_, Option<String>>(5)?, "createdAt": r.get::<_, i64>(6)? }))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        let cfg = self.printer_get(&self.conn, who)?;
        let devices: Vec<Value> = self.devices_list(&self.conn, who)?.iter().map(|d| { let mut j = d.json(); j["host"] = json!(null); j["target"] = json!(null); j }).collect();
        Ok(json!({ "contract": "runly.device-diagnostics/v1", "generatedAt": now, "terminalPrinter": { "adapter": cfg["adapter"], "profile": cfg["profile"], "paper": cfg["paper"], "columns": cfg["columns"], "configured": !cfg["printer"].is_null() },
            "devices": devices, "roles": self.roles_json(who)?, "jobs": jobs, "actions": actions, "note": "Sin contenido de comprobantes, motivos, claves ni importes. Hashes y tamanos de los bytes enviados." }))
    }
}
