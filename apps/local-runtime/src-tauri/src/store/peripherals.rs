//! F04-D: scales, label printers and the customer display live in the F04-B device registry (table `device`), scoped to
//! company + terminal like every other device. Kind-specific settings are a closed JSON object in `options`, validated by
//! the caller (crate::scale, crate::label, crate::display) before it reaches here; this layer adds limits and versions.
use super::cart::Who;
use super::{db_err, Store};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub const KINDS: [&str; 3] = ["SCALE", "LABEL_PRINTER", "DISPLAY"];
fn limit(kind: &str) -> i64 { match kind { "DISPLAY" => 1, _ => 4 } }

#[derive(Debug, Clone)]
pub struct Peripheral { pub id: String, pub kind: String, pub name: String, pub transport: String, pub target: Option<String>, pub host: Option<String>, pub port: Option<i64>, pub options: Value, pub version: i64 }
impl Peripheral {
    pub fn json(&self) -> Value {
        // A LAN label printer's pinned address stays inside Rust, like F04-B printers.
        json!({ "deviceId": self.id, "kind": self.kind, "name": self.name, "transport": self.transport, "target": if self.transport == "TCP" { json!(null) } else { json!(self.target) }, "host": self.host, "port": self.port,
            "options": self.options, "version": self.version, "physicallyCertified": false })
    }
}
const COLS: &str = "device_id,kind,name,transport,target,host,port,options,version";
fn row(r: &rusqlite::Row) -> rusqlite::Result<Peripheral> {
    let o: Option<String> = r.get(7)?;
    Ok(Peripheral { id: r.get(0)?, kind: r.get(1)?, name: r.get(2)?, transport: r.get::<_, Option<String>>(3)?.unwrap_or_default(), target: r.get(4)?, host: r.get(5)?, port: r.get(6)?, options: o.and_then(|s| serde_json::from_str(&s).ok()).unwrap_or(Value::Null), version: r.get(8)? })
}

impl Store {
    pub fn peripheral_get(&self, conn: &Connection, who: &Who, id: &str) -> Result<Option<Peripheral>, String> {
        conn.query_row(&format!("SELECT {COLS} FROM device WHERE device_id=?1 AND company_id=?2 AND terminal_id=?3 AND enabled=1 AND kind IN ('SCALE','LABEL_PRINTER','DISPLAY')"), [id, who.company, who.terminal], row).optional().map_err(db_err)
    }
    pub fn peripherals_list(&self, who: &Who) -> Result<Vec<Peripheral>, String> {
        let mut st = self.conn.prepare(&format!("SELECT {COLS} FROM device WHERE company_id=?1 AND terminal_id=?2 AND enabled=1 AND kind IN ('SCALE','LABEL_PRINTER','DISPLAY') ORDER BY kind, name, device_id")).map_err(db_err)?;
        let rows = st.query_map([who.company, who.terminal], row).map_err(db_err)?.collect::<Result<Vec<_>, _>>().map_err(db_err)?;
        Ok(rows)
    }

    /// Create or update one peripheral. Everything kind-specific arrives already validated (`options`, `target`, `host`/`port`).
    #[allow(clippy::too_many_arguments)]
    pub fn peripheral_save(&mut self, who: &Who, a: &Value, kind: &str, transport: &str, target: Option<String>, host: Option<String>, port: Option<i64>, options: Value, now: i64) -> Result<Value, String> {
        if !KINDS.contains(&kind) { return Err("INVALID_ARG:kind".into()); }
        let name = a["name"].as_str().map(str::trim).filter(|s| !s.is_empty() && s.chars().count() <= 60 && !s.chars().any(char::is_control)).ok_or("INVALID_ARG:name")?.to_string();
        let existing = match a["deviceId"].as_str() { Some(id) => Some(self.peripheral_get(&self.conn, who, id)?.ok_or("DEVICE_NOT_FOUND")?), None => None };
        if let Some(e) = &existing { if e.kind != kind || a["version"].as_i64() != Some(e.version) { return Err("VERSION_CONFLICT".into()); } }
        let tx = self.begin()?;
        let id = match &existing { Some(e) => e.id.clone(), None => crate::runtime::uuid_v4()? };
        let n: i64 = tx.query_row("SELECT COUNT(*) FROM device WHERE company_id=?1 AND terminal_id=?2 AND kind=?3 AND enabled=1 AND device_id<>?4", params![who.company, who.terminal, kind, id], |r| r.get(0)).map_err(db_err)?;
        if n >= limit(kind) { return Err("TOO_MANY_DEVICES".into()); }
        let ver = existing.as_ref().map_or(1, |e| e.version + 1);
        tx.execute("INSERT INTO device(device_id,company_id,terminal_id,kind,name,transport,target,host,port,options,version,updated_at,updated_by) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13) \
            ON CONFLICT(device_id) DO UPDATE SET name=excluded.name,transport=excluded.transport,target=excluded.target,host=excluded.host,port=excluded.port,options=excluded.options,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by",
            params![id, who.company, who.terminal, kind, name, transport, target, host, port, options.to_string(), ver, now, who.user]).map_err(db_err)?;
        let out = self.peripheral_get(&tx, who, &id)?.ok_or("DEVICE_NOT_FOUND")?.json();
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "device": out }))
    }
}
