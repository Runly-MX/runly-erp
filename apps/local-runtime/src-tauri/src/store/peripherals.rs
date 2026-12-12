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

    // ---- labels (F04-D CP3) ----------------------------------------------------------------------------------------
    /// Freezes the validated document as an immutable label_request and queues ONE print job for it (the whole batch:
    /// an UNKNOWN job is never repeated automatically, a resend is a new job through the F04-B rules).
    #[allow(clippy::too_many_arguments)]
    pub fn label_enqueue(&mut self, who: &Who, dev: &Peripheral, doc: &Value, qty: i64, item_id: Option<&str>, approved_by: Option<&str>, now: i64) -> Result<Value, String> {
        let req = crate::runtime::uuid_v4()?;
        let body = doc.to_string();
        let sha: String = ring::digest::digest(&ring::digest::SHA256, body.as_bytes()).as_ref().iter().map(|b| format!("{b:02x}")).collect();
        let tx = self.begin()?;
        tx.execute("INSERT INTO label_request(request_id,company_id,terminal_id,template_id,language,document,quantity,device_id,item_id,document_sha,created_by,approved_by,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
            params![req, who.company, who.terminal, doc["template"].as_str().unwrap_or(""), dev.options["language"].as_str().unwrap_or(""), body, qty, dev.id, item_id, sha, who.user, approved_by, now]).map_err(db_err)?;
        let job = self.job_insert(&tx, who, "LABEL", Some(&req), "MANUAL", Some(&dev.name), None, now)?;
        tx.execute("UPDATE print_job SET device_id=?2 WHERE job_id=?1", params![job, dev.id]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "jobId": job, "requestId": req, "documentSha": sha }))
    }

    /// What a LABEL job prints: its request (document + quantity) and the label printer it is assigned to (enabled, this
    /// terminal's). The profile is read NOW, so a job prints with the printer's current, validated profile.
    pub fn label_job_parts(&self, conn: &Connection, who: &Who, request_id: &str, device_id: Option<&str>) -> Result<(Peripheral, Value, i64), String> {
        let (doc, qty, req_dev): (String, i64, String) = conn.query_row("SELECT document,quantity,device_id FROM label_request WHERE request_id=?1 AND company_id=?2 AND terminal_id=?3", [request_id, who.company, who.terminal],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(db_err)?.ok_or("LABEL_REQUEST_NOT_FOUND")?;
        let dev = self.peripheral_get(conn, who, device_id.unwrap_or(&req_dev))?.filter(|d| d.kind == "LABEL_PRINTER").ok_or("DEVICE_NOT_AVAILABLE")?;
        Ok((dev, serde_json::from_str(&doc).map_err(|_| "LABEL_REQUEST_CORRUPT")?, qty))
    }

    /// A person saw a test label and confirms one declared capability works on this printer. Changing the profile later
    /// (peripheral_save) replaces the options and with them this evidence.
    pub fn label_confirm(&mut self, who: &Who, id: &str, capability: &str, now: i64) -> Result<Value, String> {
        let d = self.peripheral_get(&self.conn, who, id)?.filter(|d| d.kind == "LABEL_PRINTER").ok_or("DEVICE_NOT_FOUND")?;
        if !d.options["declared"].as_array().is_some_and(|a| a.iter().any(|c| c == capability)) { return Err("INVALID_ARG:capability".into()); }
        let mut o = d.options.clone();
        let mut v: Vec<Value> = o["verified"].as_array().cloned().unwrap_or_default();
        v.retain(|x| x["capability"] != capability);
        v.push(json!({ "capability": capability, "by": who.user, "at": now, "evidence": "PERSON_SAW_TEST_LABEL" }));
        o["verified"] = json!(v);
        self.conn.execute("UPDATE device SET options=?2, version=version+1, updated_at=?3, updated_by=?4 WHERE device_id=?1", params![id, o.to_string(), now, who.user]).map_err(db_err)?;
        Ok(json!({ "ok": true, "device": self.peripheral_get(&self.conn, who, id)?.ok_or("DEVICE_NOT_FOUND")?.json() }))
    }
}
