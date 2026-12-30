//! F02-D: local documents. Receipt profile and brand assets (downloaded, validated), this terminal's printer, the
//! persistent print queue, reprints and the cash-close document. Printing is an effect AFTER the commercial commit:
//! nothing here changes a sale, a folio, a payment, stock or cash. The Windows printing itself (crate::print) runs
//! outside the runtime lock; this module only moves a job QUEUED/FAILED -> SENDING -> SUBMITTED/FAILED.
use super::cart::Who;
use super::{db_err, Store};
use crate::escpos;
use crate::receipt::{center, wrap, DocOpts, Line, COLUMNS_58, COLUMNS_80, MAX_COLUMNS, MIN_COLUMNS};
use ring::digest;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub const LOGO_MAX_BYTES: usize = 64 * 1024;
pub const LOGO_MAX_PX: u32 = 576;
const CHUNKS: [&[u8; 4]; 11] = [b"IHDR", b"PLTE", b"IDAT", b"IEND", b"tRNS", b"gAMA", b"cHRM", b"sRGB", b"pHYs", b"sBIT", b"bKGD"];

/// What the printer thread needs; built under the lock, used without it.
#[derive(Debug, Clone)]
pub struct PrintTask {
    pub job_id: String,
    pub printer: String,
    pub title: String,
    pub lines: Vec<Line>,
    pub logo_png: Option<Vec<u8>>,
    pub columns: usize,
    pub paper_mm: i64,
    pub margin_mm: i64,
    /// F04-A: WINDOWS_GDI (rendered by the driver) or ESCPOS_RAW (bytes below, generated at claim time).
    pub adapter: String,
    pub bytes: Option<Vec<u8>>,
    /// F04-B: registry device and its transport parameters (TCP/COM); empty for the F04-A terminal printer.
    pub device_id: Option<String>,
    pub target: String,
    pub port: u16,
    pub connect_ms: u64,
    pub write_ms: u64,
}

fn aad(kind: &str, company: &str, id: &str) -> String { format!("{kind}|{company}|{id}") }
fn hex(b: &[u8]) -> String { b.iter().map(|x| format!("{x:02x}")).collect() }

/// Same rules as the instance (pos-receipt-profile-service.js validateLogoPng), re-checked on the device, plus a full
/// decode: signature, IHDR first, pixel/colour chunks only, IEND last with nothing after, <= 64 KiB, <= 576 px.
pub fn validate_png(png: &[u8]) -> Result<(u32, u32, String), String> {
    if png.len() < 45 || png.len() > LOGO_MAX_BYTES { return Err("LOGO_SIZE".into()); }
    if png[..8] != [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] { return Err("LOGO_NOT_PNG".into()); }
    let (mut at, mut first, mut end) = (8usize, true, false);
    while at + 12 <= png.len() {
        let size = u32::from_be_bytes(png[at..at + 4].try_into().unwrap()) as usize;
        let ty: &[u8; 4] = png[at + 4..at + 8].try_into().unwrap();
        if at + 12 + size > png.len() || !CHUNKS.contains(&ty) || (first && ty != b"IHDR") { return Err("LOGO_CHUNKS".into()); }
        first = false;
        at += 12 + size;
        if ty == b"IEND" { end = true; break; }
    }
    if !end || at != png.len() { return Err("LOGO_TRAILING".into()); }
    let mono = mono_logo(png)?;
    if mono.0 == 0 || mono.1 == 0 || mono.0 > LOGO_MAX_PX || mono.1 > LOGO_MAX_PX { return Err("LOGO_DIMENSIONS".into()); }
    Ok((mono.0, mono.1, hex(digest::digest(&digest::SHA256, png).as_ref())))
}

/// Decodes the PNG and thresholds it to 1 bit (true = black). Returns (width, height, row-major pixels).
pub fn mono_logo(png: &[u8]) -> Result<(u32, u32, Vec<bool>), String> {
    let mut dec = png::Decoder::new(std::io::Cursor::new(png));
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = dec.read_info().map_err(|_| "LOGO_DECODE")?;
    let (w, h) = (reader.info().width, reader.info().height);
    if w == 0 || h == 0 || w > LOGO_MAX_PX || h > LOGO_MAX_PX { return Err("LOGO_DIMENSIONS".into()); }
    let mut buf = vec![0u8; reader.output_buffer_size().ok_or("LOGO_DECODE")?];
    let info = reader.next_frame(&mut buf).map_err(|_| "LOGO_DECODE")?;
    let ch = match info.color_type { png::ColorType::Grayscale => 1, png::ColorType::GrayscaleAlpha => 2, png::ColorType::Rgb => 3, png::ColorType::Rgba => 4, png::ColorType::Indexed => return Err("LOGO_DECODE".into()) };
    let mut px = Vec::with_capacity((w * h) as usize);
    for y in 0..h as usize {
        let row = &buf[y * info.line_size..y * info.line_size + w as usize * ch];
        for x in 0..w as usize {
            let p = &row[x * ch..x * ch + ch];
            let (luma, alpha) = match ch { 1 => (p[0] as u32, 255), 2 => (p[0] as u32, p[1] as u32), 3 => ((p[0] as u32 * 299 + p[1] as u32 * 587 + p[2] as u32 * 114) / 1000, 255), _ => ((p[0] as u32 * 299 + p[1] as u32 * 587 + p[2] as u32 * 114) / 1000, p[3] as u32) };
            px.push(alpha >= 128 && luma < 128);
        }
    }
    Ok((w, h, px))
}

pub fn columns_for(paper: i64) -> usize { if paper == 58 { COLUMNS_58 } else { COLUMNS_80 } }

impl Store {
    // ---- receipt profile ---------------------------------------------------------------------------------------
    /// Installs the profile downloaded from the instance. An older version never replaces a newer one; an invalid
    /// logo is dropped (text fallback) and reported, never stored.
    pub fn profile_install(&mut self, company: &str, p: &Value, now: i64) -> Result<Value, String> {
        let version = p["version"].as_i64().ok_or("BAD_PROFILE")?;
        let current: Option<i64> = self.conn.query_row("SELECT version FROM receipt_profile WHERE company_id=?1", [company], |r| r.get(0)).optional().map_err(db_err)?;
        if current.is_some_and(|c| c > version) { return Ok(json!({ "installed": false, "reason": "OLDER_VERSION", "version": current })); }
        let tx = self.begin()?;
        let (mut logo, mut rejected) = (None::<String>, Value::Null);
        if let Some(b64) = p["logoPngBase64"].as_str() {
            use base64::Engine;
            match base64::engine::general_purpose::STANDARD.decode(b64).map_err(|_| "LOGO_BASE64".to_string()).and_then(|png| validate_png(&png).map(|v| (png, v))) {
                Ok((png, (w, h, sha))) => {
                    tx.execute("INSERT OR IGNORE INTO brand_asset(sha256,png,width,height,created_at) VALUES(?1,?2,?3,?4,?5)", params![sha, png, w, h, now]).map_err(db_err)?;
                    logo = Some(sha);
                }
                Err(e) => rejected = json!(e),
            }
        }
        // R04/R05: historical logos the register asked for. Each is verified against its own hash and stored by hash only;
        // it never becomes the current logo and a tampered one is skipped.
        let mut recovered = 0;
        for a in p["logoHistory"].as_array().map(|v| v.as_slice()).unwrap_or(&[]).iter().take(10) {
            use base64::Engine;
            let (Some(want), Some(b64)) = (a["sha256"].as_str(), a["pngBase64"].as_str()) else { continue };
            let Ok(png) = base64::engine::general_purpose::STANDARD.decode(b64) else { continue };
            let Ok((w, h, sha)) = validate_png(&png) else { continue };
            if sha != want { continue; }
            if tx.execute("INSERT OR IGNORE INTO brand_asset(sha256,png,width,height,created_at) VALUES(?1,?2,?3,?4,?5)", params![sha, png, w, h, now]).map_err(db_err)? > 0 { recovered += 1; }
        }
        let mut body = p.clone();
        if let Some(o) = body.as_object_mut() { for k in ["logoPngBase64", "hasLogo", "updatedAt", "logoHistory"] { o.remove(k); } }
        body["logoSha256"] = json!(logo);
        // Company logo and accent of the screen. A reply without them (an Edge, a failed read) keeps the ones already here; an
        // invalid logo is dropped.
        match body.get_mut("brand").filter(|b| b.is_object()) {
            Some(b) => {
                use base64::Engine;
                let ok = b["logoPngBase64"].as_str().is_some_and(|s| base64::engine::general_purpose::STANDARD.decode(s).is_ok_and(|png| validate_png(&png).is_ok()));
                if !ok { b["logoPngBase64"] = Value::Null; }
            }
            None => {
                let old: Option<String> = tx.query_row("SELECT body FROM receipt_profile WHERE company_id=?1", [company], |r| r.get(0)).optional().map_err(db_err)?;
                body["brand"] = old.and_then(|o| serde_json::from_str::<Value>(&o).ok()).map_or(Value::Null, |o| o["brand"].clone());
            }
        }
        // F05-B: templates travel with the profile and install in the same transaction (all or none, last valid kept).
        let templates = if p.get("templates").is_some() { Store::templates_install(&tx, company, &p["templates"], now)? } else { Value::Null };
        if let Some(o) = body.as_object_mut() { o.remove("templates"); }
        tx.execute("INSERT INTO receipt_profile(company_id,version,body,logo_sha256,fetched_at) VALUES(?1,?2,?3,?4,?5) ON CONFLICT(company_id) DO UPDATE SET version=excluded.version,body=excluded.body,logo_sha256=excluded.logo_sha256,fetched_at=excluded.fetched_at",
            params![company, version, body.to_string(), logo, now]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(json!({ "installed": true, "version": version, "logo": logo.is_some(), "logoRejected": rejected, "templates": templates, "logosRecovered": recovered }))
    }

    pub fn profile_get(&self, conn: &Connection, company: &str) -> Result<Option<Value>, String> {
        let row: Option<(String, i64)> = conn.query_row("SELECT body,fetched_at FROM receipt_profile WHERE company_id=?1", [company], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)?;
        Ok(row.and_then(|(b, at)| serde_json::from_str::<Value>(&b).ok().map(|mut v| { v["fetchedAt"] = json!(at); v })))
    }

    /// Header and presentation a NEW sale copies into its immutable snapshot (v2). Without a downloaded profile the
    /// fields stay empty: nothing is invented.
    pub fn doc_header(&self, conn: &Connection, company: &str) -> Result<(Value, Value, i64), String> {
        let p = self.profile_get(conn, company)?.unwrap_or(Value::Null);
        let f = |k: &str| p[k].as_str().filter(|s| !s.is_empty()).map(String::from);
        let header = json!({ "businessName": f("businessName"), "address": f("address"), "phone": f("phone"), "taxId": f("taxId"), "outletName": f("outletName"), "terminalName": f("terminalName"), "logoSha256": f("logoSha256") });
        let presentation = json!({ "showLogo": p["showLogo"] != json!(false), "showSku": p["showSku"] == json!(true), "showTaxBreakdown": p["showTaxBreakdown"] == json!(true), "showCashier": p["showCashier"] != json!(false),
            "thanks": f("thanks"), "promo": f("promo"), "returnPolicy": f("returnPolicy") });
        Ok((header, presentation, p["version"].as_i64().unwrap_or(0)))
    }

    // ---- printer of this terminal -------------------------------------------------------------------------------
    pub fn printer_get(&self, conn: &Connection, who: &Who) -> Result<Value, String> {
        let row = conn.query_row("SELECT printer,paper,columns,margin_mm,mode,version,updated_at,updated_by,adapter,profile,alias FROM printer_config WHERE company_id=?1 AND terminal_id=?2", [who.company, who.terminal],
            |r| Ok(json!({ "printer": r.get::<_, Option<String>>(0)?, "paper": r.get::<_, i64>(1)?, "columns": r.get::<_, i64>(2)?, "marginMm": r.get::<_, i64>(3)?, "mode": r.get::<_, String>(4)?, "version": r.get::<_, i64>(5)?, "updatedAt": r.get::<_, i64>(6)?, "updatedBy": r.get::<_, String>(7)?,
                "adapter": r.get::<_, String>(8)?, "profile": r.get::<_, String>(9)?, "alias": r.get::<_, Option<String>>(10)? }))).optional().map_err(db_err)?;
        Ok(row.unwrap_or_else(|| json!({ "printer": null, "paper": 80, "columns": COLUMNS_80, "marginMm": 0, "mode": "MANUAL", "version": 0, "adapter": "WINDOWS_GDI", "profile": "generic-80", "alias": null })))
    }

    /// Optimistic update (`version` = the one the screen loaded). The printer name is whatever Windows enumerated.
    pub fn printer_set(&mut self, who: &Who, c: &Value, now: i64) -> Result<Value, String> {
        let adapter = c["adapter"].as_str().unwrap_or("WINDOWS_GDI");
        if !["WINDOWS_GDI", "ESCPOS_RAW"].contains(&adapter) { return Err("INVALID_ARG:adapter".into()); }
        // The profile is DECLARED capability, never detected. For raw ESC/POS it fixes the paper and the column ceiling.
        let prof = if adapter == "ESCPOS_RAW" { Some(escpos::profile(c["profile"].as_str().unwrap_or("")).ok_or("INVALID_ARG:profile")?) } else { None };
        let paper = match prof { Some(p) => p.paper_mm, None => c["paper"].as_i64().filter(|p| [58, 80].contains(p)).ok_or("INVALID_ARG:paper")? };
        let profile_id = prof.map_or_else(|| escpos::default_profile(paper).id, |p| p.id);
        let columns = c["columns"].as_i64().unwrap_or(prof.map_or(columns_for(paper), |p| p.columns) as i64);
        if prof.is_some_and(|p| columns > p.columns as i64) { return Err("INVALID_ARG:columns".into()); }
        let alias = c["alias"].as_str().map(str::trim).filter(|a| !a.is_empty());
        if alias.is_some_and(|a| a.chars().count() > 60 || a.chars().any(char::is_control)) { return Err("INVALID_ARG:alias".into()); }
        if !(MIN_COLUMNS as i64..=MAX_COLUMNS as i64).contains(&columns) { return Err("INVALID_ARG:columns".into()); }
        let margin = c["marginMm"].as_i64().unwrap_or(0);
        if !(0..=10).contains(&margin) { return Err("INVALID_ARG:marginMm".into()); }
        let mode = c["mode"].as_str().filter(|m| ["AUTO", "ASK", "MANUAL", "OFF"].contains(m)).ok_or("INVALID_ARG:mode")?;
        let printer = c["printer"].as_str().map(str::trim).filter(|p| !p.is_empty() && p.len() <= 256 && !p.chars().any(char::is_control));
        if mode == "AUTO" && printer.is_none() && self.role_device(&self.conn, who, "SALE")?.is_none() { return Err("PRINTER_REQUIRED".into()); }
        let tx = self.begin()?;
        let current = self.printer_get(&tx, who)?["version"].as_i64().unwrap_or(0);
        if c["version"].as_i64() != Some(current) { return Err("VERSION_CONFLICT".into()); }
        tx.execute("INSERT INTO printer_config(company_id,terminal_id,printer,paper,columns,margin_mm,mode,version,updated_at,updated_by,adapter,profile,alias) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13) \
            ON CONFLICT(company_id,terminal_id) DO UPDATE SET printer=excluded.printer,paper=excluded.paper,columns=excluded.columns,margin_mm=excluded.margin_mm,mode=excluded.mode,version=excluded.version,updated_at=excluded.updated_at,updated_by=excluded.updated_by,adapter=excluded.adapter,profile=excluded.profile,alias=excluded.alias",
            params![who.company, who.terminal, printer, paper, columns, margin, mode, current + 1, now, who.user, adapter, profile_id, alias]).map_err(db_err)?;
        let out = self.printer_get(&tx, who)?;
        tx.commit().map_err(db_err)?;
        Ok(out)
    }

    /// The printer an AUTO job goes to, if this terminal prints automatically: the one assigned to its purpose (a LAN or
    /// Bluetooth printer needs no Windows one), else the terminal printer.
    pub fn auto_printer(&self, conn: &Connection, who: &Who, policy_kind: &str) -> Result<Option<String>, String> {
        let c = self.printer_get(conn, who)?;
        if c["mode"] != "AUTO" { return Ok(None); }
        let device = self.role_device(conn, who, if policy_kind == "SALE" { "SALE" } else { "REFUND" })?;
        match device { Some(id) => Ok(self.device_row(conn, who, &id)?.map(|d| d.name)), None => Ok(c["printer"].as_str().map(String::from)) }
    }

    // ---- R08: mandatory printing policy of this terminal (offline copy) -----------------------------------------------
    pub fn print_policy_get(&self, conn: &Connection, who: &Who) -> Result<Value, String> {
        let row = conn.query_row("SELECT version,mandatory_sale,mandatory_cancellation,mandatory_refund,copies,primary_printer,fallback_printer,source FROM print_policy_local WHERE company_id=?1 AND terminal_id=?2", [who.company, who.terminal],
            |r| Ok(json!({ "version": r.get::<_, i64>(0)?, "mandatory": { "SALE": r.get::<_, i64>(1)? == 1, "CANCELLATION": r.get::<_, i64>(2)? == 1, "REFUND": r.get::<_, i64>(3)? == 1 }, "copies": r.get::<_, i64>(4)?, "primaryPrinter": r.get::<_, Option<String>>(5)?, "fallbackPrinter": r.get::<_, Option<String>>(6)?, "source": r.get::<_, String>(7)? }))).optional().map_err(db_err)?;
        Ok(row.unwrap_or_else(|| json!({ "version": 0, "mandatory": { "SALE": false, "CANCELLATION": false, "REFUND": false }, "copies": 1, "primaryPrinter": null, "fallbackPrinter": null, "source": null })))
    }

    /// Stores the effective policy. CENTRAL policies are monotonic (an older or equal version is ignored, never lowered);
    /// EDGE_LOCAL ones use the optimistic `version` like the printer configuration. An obligation is never removed by absence.
    pub fn print_policy_set(&mut self, who: &Who, c: &Value, now: i64) -> Result<Value, String> {
        let source = c["source"].as_str().filter(|s| matches!(*s, "CENTRAL" | "EDGE_LOCAL")).ok_or("INVALID_ARG:source")?;
        let copies = c["copies"].as_i64().unwrap_or(1);
        if !(1..=5).contains(&copies) { return Err("INVALID_ARG:copies".into()); }
        let flag = |k: &str| c["mandatory"][k].as_bool().unwrap_or(false) as i64;
        let tx = self.begin()?;
        let cur = self.print_policy_get(&tx, who)?;
        let current = cur["version"].as_i64().unwrap_or(0);
        let next = if source == "CENTRAL" {
            let v = c["version"].as_i64().ok_or("INVALID_ARG:version")?;
            if v <= current { drop(tx); return Ok(cur); }
            v
        } else {
            if cur["source"] == "CENTRAL" { return Err("POLICY_OWNED_BY_CENTRAL".into()); }
            if c["version"].as_i64() != Some(current) { return Err("VERSION_CONFLICT".into()); }
            current + 1
        };
        tx.execute("INSERT INTO print_policy_local(company_id,terminal_id,version,mandatory_sale,mandatory_cancellation,mandatory_refund,copies,primary_printer,fallback_printer,source,updated_at,updated_by) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12) \
            ON CONFLICT(company_id,terminal_id) DO UPDATE SET version=excluded.version,mandatory_sale=excluded.mandatory_sale,mandatory_cancellation=excluded.mandatory_cancellation,mandatory_refund=excluded.mandatory_refund,copies=excluded.copies,primary_printer=excluded.primary_printer,fallback_printer=excluded.fallback_printer,source=excluded.source,updated_at=excluded.updated_at,updated_by=excluded.updated_by",
            params![who.company, who.terminal, next, flag("SALE"), flag("CANCELLATION"), flag("REFUND"), copies, c["primaryPrinter"].as_str(), c["fallbackPrinter"].as_str(), source, now, who.user]).map_err(db_err)?;
        let out = self.print_policy_get(&tx, who)?;
        tx.commit().map_err(db_err)?;
        Ok(out)
    }

    /// The printers of the AUTO jobs of one document, one entry per authorised copy. A mandatory kind always yields its
    /// copies (to the primary printer, else the configured one, else unassigned: the obligation exists even then);
    /// otherwise the old behaviour, one job when this terminal prints automatically. The fallback printer is never used
    /// here: it only applies after a CONFIRMED failure, never after an unknown result.
    pub fn auto_plan(&self, conn: &Connection, who: &Who, policy_kind: &str) -> Result<Option<(Option<String>, i64)>, String> {
        let p = self.print_policy_get(conn, who)?;
        if p["mandatory"][policy_kind] == json!(true) {
            let printer = p["primaryPrinter"].as_str().map(String::from).or_else(|| self.printer_get(conn, who).ok().and_then(|c| c["printer"].as_str().map(String::from)));
            return Ok(Some((printer, p["copies"].as_i64().unwrap_or(1))));
        }
        Ok(self.auto_printer(conn, who, policy_kind)?.map(|pr| (Some(pr), 1)))
    }

    /// Creates the AUTO jobs a document owes (policy kind SALE | REFUND | CANCELLATION).
    pub fn auto_jobs(&self, conn: &Connection, who: &Who, kind: &str, policy_kind: &str, doc: &str, now: i64) -> Result<(), String> {
        if let Some((printer, copies)) = self.auto_plan(conn, who, policy_kind)? {
            let id = self.job_insert(conn, who, kind, Some(doc), "AUTO", printer.as_deref(), None, now)?;
            if copies > 1 { conn.execute("UPDATE print_job SET copies=?2 WHERE job_id=?1", params![id, copies]).map_err(db_err)?; }
        }
        Ok(())
    }

    // ---- print queue --------------------------------------------------------------------------------------------
    /// A new job. It is a copy when it is a reprint, or when any earlier job of the same document may already have
    /// produced paper (SENDING/SUBMITTED/UNKNOWN/PRINTED_CONFIRMED): two "originals" are never printed.
    #[allow(clippy::too_many_arguments)]
    pub fn job_insert(&self, conn: &Connection, who: &Who, kind: &str, doc: Option<&str>, origin: &str, printer: Option<&str>, note: Option<&str>, now: i64) -> Result<String, String> {
        let prior: i64 = match doc {
            Some(d) => conn.query_row("SELECT COUNT(*) FROM print_job WHERE company_id=?1 AND doc_id=?2 AND state IN ('SENDING','SUBMITTED','UNKNOWN','PRINTED_CONFIRMED')", [who.company, d], |r| r.get(0)).map_err(db_err)?,
            None => 0,
        };
        let copy = origin == "REPRINT" || prior > 0;
        let id = crate::runtime::uuid_v4()?;
        // F02-E: the reprint note (who and why) is sealed; the plain column stays empty for new jobs.
        let (nb, nm) = match note { Some(n) => { let (b, m) = self.seal_json(&format!("print-note|{}|{}", who.company, id), &json!(n))?; (Some(b), Some(m)) } None => (None, None) };
        conn.execute("INSERT INTO print_job(job_id,company_id,terminal_id,doc_kind,doc_id,origin,copy,state,printer,note,note_sealed,note_mac,created_by,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,'QUEUED',?8,NULL,?9,?10,?11,?12,?12)",
            params![id, who.company, who.terminal, kind, doc, origin, copy as i64, printer, nb, nm, who.user, now]).map_err(db_err)?;
        // F04-B: every new job (AUTO included) goes to the printer assigned to its purpose, if any.
        self.job_route_attach(conn, who, &id, kind, None)?;
        Ok(id)
    }

    pub fn job_enqueue(&mut self, who: &Who, kind: &str, doc: Option<&str>, origin: &str, note: Option<&str>, now: i64) -> Result<String, String> {
        let tx = self.begin()?;
        match kind {
            "SALE" => { self.sale_row(&tx, who, doc.ok_or("INVALID_ARG:saleId")?)?; }
            "CASH_CLOSE" => { self.close_body(&tx, who, doc.ok_or("INVALID_ARG:sessionId")?)?; }
            "REFUND" => { tx.query_row("SELECT 1 FROM refund WHERE refund_id=?1 AND company_id=?2 AND terminal_id=?3 UNION ALL SELECT 1 FROM edge_refund_intent i JOIN edge_refund_result r USING(refund_id) WHERE i.refund_id=?1 AND i.company_id=?2 AND i.terminal_id=?3 AND r.state='CONFIRMED_EDGE'", [doc.ok_or("INVALID_ARG:refundId")?, who.company, who.terminal], |_| Ok(())).optional().map_err(db_err)?.ok_or("REFUND_NOT_FOUND")?; }
            "TEST" => {}
            _ => return Err("INVALID_ARG:kind".into()),
        }
        let printer = self.printer_get(&tx, who)?["printer"].as_str().map(String::from);
        let id = self.job_insert(&tx, who, kind, doc, origin, printer.as_deref(), note, now)?;
        tx.commit().map_err(db_err)?;
        Ok(id)
    }

    fn job_row(&self, conn: &Connection, who: &Who, job: &str) -> Result<Value, String> {
        let mut v = conn.query_row("SELECT job_id,doc_kind,doc_id,origin,copy,state,printer,attempts,spool_job,error,note,created_by,created_at,updated_at,resolved_by,note_sealed,note_mac,adapter,payload_bytes,device_id,(SELECT r.job_id FROM print_job r WHERE r.replaces_job=print_job.job_id LIMIT 1) FROM print_job WHERE job_id=?1 AND company_id=?2 AND terminal_id=?3", [job, who.company, who.terminal],
            |r| Ok((r.get::<_, Option<Vec<u8>>>(15)?, r.get::<_, Option<String>>(16)?, json!({ "jobId": r.get::<_, String>(0)?, "docKind": r.get::<_, String>(1)?, "docId": r.get::<_, Option<String>>(2)?, "origin": r.get::<_, String>(3)?, "copy": r.get::<_, i64>(4)? == 1,
                "state": r.get::<_, String>(5)?, "printer": r.get::<_, Option<String>>(6)?, "attempts": r.get::<_, i64>(7)?, "spoolJob": r.get::<_, Option<i64>>(8)?, "error": r.get::<_, Option<String>>(9)?,
                "note": r.get::<_, Option<String>>(10)?, "createdBy": r.get::<_, String>(11)?, "createdAt": r.get::<_, i64>(12)?, "updatedAt": r.get::<_, i64>(13)?, "resolvedBy": r.get::<_, Option<String>>(14)?,
                "adapter": r.get::<_, Option<String>>(17)?, "payloadBytes": r.get::<_, Option<i64>>(18)?, "deviceId": r.get::<_, Option<String>>(19)?, "replacedBy": r.get::<_, Option<String>>(20)? }))))
            .optional().map_err(db_err)?.ok_or_else(|| "JOB_NOT_FOUND".to_string())?;
        if let (Some(b), Some(m)) = (&v.0, &v.1) { v.2["note"] = self.open_json(&format!("print-note|{}|{}", who.company, job), b, m)?; }
        // R08: how many copies the policy asks for and what happened to each one (never a physical confirmation).
        let mut stmt = conn.prepare("SELECT copy_no,state FROM print_job_copy WHERE job_id=?1 ORDER BY copy_no").map_err(db_err)?;
        let results: Vec<Value> = stmt.query_map([job], |r| Ok(json!({ "copy": r.get::<_, i64>(0)?, "state": r.get::<_, String>(1)? }))).map_err(db_err)?.filter_map(Result::ok).collect();
        let copies: i64 = conn.query_row("SELECT copies FROM print_job WHERE job_id=?1", [job], |r| r.get(0)).map_err(db_err)?;
        v.2["copies"] = json!(copies);
        v.2["copyResults"] = json!(results);
        Ok(v.2)
    }
    pub fn job_get(&self, who: &Who, job: &str) -> Result<Value, String> { self.job_row(&self.conn, who, job) }

    /// QUEUED/FAILED -> SENDING, committed BEFORE anything reaches Windows: a crash while sending leaves SENDING,
    /// which the next start turns into UNKNOWN (never retried automatically). UNKNOWN must be resolved by a person.
    pub fn print_claim(&mut self, who: &Who, job: &str, now: i64) -> Result<PrintTask, String> {
        let tx = self.begin()?;
        let j = self.job_row(&tx, who, job)?;
        let state = j["state"].as_str().unwrap_or("");
        if !["QUEUED", "FAILED"].contains(&state) { return Err(format!("JOB_NOT_DISPATCHABLE:{state}")); }
        if j["docKind"] == "LABEL" { return self.label_claim(tx, who, job, &j, now); }
        let dev: Option<String> = tx.query_row("SELECT device_id FROM print_job WHERE job_id=?1", [job], |r| r.get(0)).map_err(db_err)?;
        let route = self.route_for(&tx, who, dev.as_deref(), j["printer"].as_str())?;
        let printer = route.printer.clone();
        let columns = route.columns;
        let cfg = json!({ "adapter": route.adapter, "profile": route.profile, "paper": route.paper, "marginMm": route.margin });
        let (lines, title) = self.doc_lines(&tx, who, j["docKind"].as_str().unwrap_or(""), j["docId"].as_str(), j["copy"] == json!(true), j["note"].as_str(), columns, &printer)?;
        let logo_png = match lines.iter().find(|l| matches!(l, Line::Logo { .. })) {
            Some(Line::Logo { logo }) => tx.query_row("SELECT png FROM brand_asset WHERE sha256=?1", [logo], |r| r.get::<_, Vec<u8>>(0)).optional().map_err(db_err)?,
            _ => None,
        };
        let adapter = cfg["adapter"].as_str().unwrap_or("WINDOWS_GDI").to_string();
        // Raw ESC/POS: the bytes are generated HERE from the issued document and the declared profile, and hashed, so the
        // job records exactly what was handed to the spooler. A document that cannot be rendered fails before SENDING.
        let bytes = if adapter != "WINDOWS_GDI" {
            let prof = escpos::profile(cfg["profile"].as_str().unwrap_or("")).ok_or("PROFILE_UNKNOWN")?;
            let logo = logo_png.as_deref().and_then(|p| mono_logo(p).ok());
            let elems = if j["docKind"] == "TEST" { escpos::test_page(&lines) } else { escpos::from_lines(&lines, logo) };
            Some(escpos::render(prof, &elems)?.bytes)
        } else { None };
        let (sha, len) = bytes.as_ref().map_or((None, None), |b| (Some(hex(digest::digest(&digest::SHA256, b).as_ref())), Some(b.len() as i64)));
        tx.execute("UPDATE print_job SET state='SENDING', printer=?2, attempts=attempts+1, error=NULL, updated_at=?3, adapter=?4, payload_sha=?5, payload_bytes=?6 WHERE job_id=?1", params![job, printer, now, adapter, sha, len]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(PrintTask { job_id: job.into(), printer, title, lines, logo_png, columns, paper_mm: cfg["paper"].as_i64().unwrap_or(80), margin_mm: cfg["marginMm"].as_i64().unwrap_or(0), adapter, bytes,
            device_id: route.device_id, target: route.target, port: route.port, connect_ms: route.connect_ms, write_ms: route.write_ms })
    }

    /// F04-D: a LABEL job. Its ZPL/TSPL bytes are generated HERE from the frozen request and the printer's current profile,
    /// hashed and recorded before SENDING, exactly like a raw receipt; the transports are the F04-B ones.
    fn label_claim(&self, tx: rusqlite::Transaction, who: &Who, job: &str, j: &Value, now: i64) -> Result<PrintTask, String> {
        let dev_id: Option<String> = tx.query_row("SELECT device_id FROM print_job WHERE job_id=?1", [job], |r| r.get(0)).map_err(db_err)?;
        let (dev, doc, qty) = self.label_job_parts(&tx, who, j["docId"].as_str().ok_or("LABEL_REQUEST_NOT_FOUND")?, dev_id.as_deref())?;
        let bytes = crate::label::render(&doc, &dev.options, qty)?.bytes;
        let adapter = match dev.transport.as_str() { "TCP" => "ESCPOS_TCP", "WINDOWS_RAW" => "ESCPOS_RAW", "BLUETOOTH_COM" => "ESCPOS_COM", _ => return Err("DEVICE_NOT_AVAILABLE".into()) };
        let printer = if dev.transport == "WINDOWS_RAW" { dev.target.clone().unwrap_or_default() } else { dev.name.clone() };
        let sha = hex(digest::digest(&digest::SHA256, &bytes).as_ref());
        tx.execute("UPDATE print_job SET state='SENDING', printer=?2, attempts=attempts+1, error=NULL, updated_at=?3, adapter=?4, payload_sha=?5, payload_bytes=?6 WHERE job_id=?1", params![job, printer, now, adapter, sha, bytes.len() as i64]).map_err(db_err)?;
        tx.commit().map_err(db_err)?;
        Ok(PrintTask { job_id: job.into(), printer, title: "Etiqueta".into(), lines: vec![], logo_png: None, columns: 0, paper_mm: dev.options["widthMm"].as_i64().unwrap_or(50), margin_mm: 0, adapter: adapter.into(), bytes: Some(bytes),
            device_id: Some(dev.id.clone()), target: dev.target.clone().unwrap_or_default(), port: dev.port.unwrap_or(0) as u16, connect_ms: 3000, write_ms: 5000 })
    }

    /// SENDING -> SUBMITTED (the spooler accepted it; NOT paper confirmed) or FAILED with a stable code.
    pub fn print_finish(&mut self, who: &Who, job: &str, outcome: &Result<i64, String>, now: i64) -> Result<Value, String> {
        let n = match outcome {
            Ok(spool) => self.conn.execute("UPDATE print_job SET state='SUBMITTED', spool_job=?2, updated_at=?3 WHERE job_id=?1 AND state='SENDING'", params![job, spool, now]),
            // The spooler did not answer in time: the paper may still come out, so it is UNKNOWN (never auto-resent).
            Err(code) if code == "SPOOLER_TIMEOUT" || crate::transport::is_uncertain(code) => self.conn.execute("UPDATE print_job SET state='UNKNOWN', error=?2, updated_at=?3 WHERE job_id=?1 AND state='SENDING'", params![job, code, now]),
            Err(code) => self.conn.execute("UPDATE print_job SET state='FAILED', error=?2, updated_at=?3 WHERE job_id=?1 AND state='SENDING'", params![job, code.chars().take(120).collect::<String>(), now]),
        }.map_err(db_err)?;
        if n != 1 { return Err("JOB_STATE_CHANGED".into()); }
        // R08: ONLY a confirmed failure (FAILED, never UNKNOWN) of an automatic job moves it, once, to the policy's alternate
        // printer (and to its Device Hub device when one has that name, else to the plain printer: a stale device_id would keep routing to the failed one);
        // a failure on the alternate stays FAILED for the operator. Nothing else about the document changes.
        const FALLBACK: &str = "(SELECT fallback_printer FROM print_policy_local p WHERE p.company_id=print_job.company_id AND p.terminal_id=print_job.terminal_id)";
        self.conn.execute(&format!("UPDATE print_job SET printer={FALLBACK}, device_id=(SELECT d.device_id FROM device d WHERE d.company_id=print_job.company_id AND d.terminal_id=print_job.terminal_id AND d.kind='PRINTER' AND d.enabled=1 AND d.name={FALLBACK} LIMIT 1), state='QUEUED', error='FALLBACK_AFTER_'||COALESCE(error,'FAILED'), updated_at=?2 WHERE job_id=?1 AND state='FAILED' AND origin='AUTO' AND {FALLBACK} IS NOT NULL AND printer IS NOT {FALLBACK}"), params![job, now]).map_err(db_err)?;
        self.job_get(who, job)
    }

    /// Startup: a job left SENDING may or may not have reached the printer. It becomes UNKNOWN until a person decides.
    pub fn print_recover(&self) -> Result<i64, String> {
        Ok(self.conn.execute("UPDATE print_job SET state='UNKNOWN', error='INTERRUPTED_WHILE_SENDING' WHERE state='SENDING'", []).map_err(db_err)? as i64)
    }

    /// A person's decision. PRINTED: they saw the paper (visual confirmation of a SUBMITTED job: any operator who may read
    /// receipts). Deciding an UNKNOWN job, or saying a document did NOT come out, opens the way to another paper, so it
    /// needs a supervisor (`who.is_supervisor`, the approver when one proved their PIN). NOT_PRINTED closes the job
    /// (CANCELLED, RESOLVED_NOT_PRINTED) and prints nothing: a resend is a NEW job linked to it (`job_replace`).
    pub fn print_resolve(&mut self, who: &Who, job: &str, outcome: &str, now: i64) -> Result<Value, String> {
        let j = self.job_get(who, job)?;
        let state = j["state"].as_str().unwrap_or("").to_string();
        let (to, allowed): (&str, &[&str]) = match outcome {
            "PRINTED" => ("PRINTED_CONFIRMED", &["SUBMITTED", "UNKNOWN"]),
            "NOT_PRINTED" => ("CANCELLED", &["SUBMITTED", "UNKNOWN"]),
            "CANCEL" => ("CANCELLED", &["QUEUED", "FAILED", "UNKNOWN"]),
            _ => return Err("INVALID_ARG:outcome".into()),
        };
        if !allowed.contains(&state.as_str()) { return Err(format!("INVALID_TRANSITION:{state}")); }
        // R08: closing a MANDATORY automatic job without paper is an exception, never an ordinary cancel.
        if to == "CANCELLED" && self.print_is_mandatory(&j, who)? { return Err("PRINT_MANDATORY_EXCEPTION_REQUIRED".into()); }
        // A test page carries no document: its operator (pos.printer.manage) decides alone.
        if j["docKind"] != "TEST" && (state == "UNKNOWN" || outcome == "NOT_PRINTED") && !who.is_supervisor { return Err("SUPERVISOR_REQUIRED".into()); }
        let err = if outcome == "NOT_PRINTED" { Some("RESOLVED_NOT_PRINTED") } else { None };
        self.conn.execute("UPDATE print_job SET state=?2, resolved_by=?3, error=COALESCE(?4,error), updated_at=?5 WHERE job_id=?1 AND state=?6", params![job, to, who.user, err, now, state]).map_err(db_err)?;
        self.job_get(who, job)
    }

    /// (authorised copies, copies already SUBMITTED) of a job of this terminal: a retry sends only the rest.
    pub fn print_copy_plan(&self, who: &Who, job: &str) -> Result<(i64, i64), String> {
        let copies: i64 = self.conn.query_row("SELECT copies FROM print_job WHERE job_id=?1 AND company_id=?2 AND terminal_id=?3", params![job, who.company, who.terminal], |r| r.get(0)).map_err(db_err)?;
        let done: i64 = self.conn.query_row("SELECT COUNT(*) FROM print_job_copy WHERE job_id=?1 AND state='SUBMITTED'", [job], |r| r.get(0)).map_err(db_err)?;
        Ok((copies, done))
    }

    /// Records the result of one copy (idempotent per copy number).
    pub fn print_copy_record(&mut self, who: &Who, job: &str, copy_no: i64, outcome: &Result<i64, String>, now: i64) -> Result<(), String> {
        self.print_copy_plan(who, job)?; // the job must belong to this terminal
        let (state, spool, err) = match outcome {
            Ok(id) => ("SUBMITTED", Some(*id), None),
            Err(c) if c == "SPOOLER_TIMEOUT" || crate::transport::is_uncertain(c) => ("UNKNOWN", None, Some(c.clone())),
            Err(c) => ("FAILED", None, Some(c.chars().take(120).collect::<String>())),
        };
        self.conn.execute("INSERT INTO print_job_copy(job_id,copy_no,state,spool_job,error,updated_at) VALUES(?1,?2,?3,?4,?5,?6) ON CONFLICT(job_id,copy_no) DO UPDATE SET state=excluded.state,spool_job=excluded.spool_job,error=excluded.error,updated_at=excluded.updated_at", params![job, copy_no, state, spool, err, now]).map_err(db_err)?;
        Ok(())
    }

    /// True when `j` is an automatic job of a document kind this terminal must print (policy flags; a REFUND document counts
    /// when either refunds or cancellations are mandatory, since both are REFUND documents on this side).
    fn print_is_mandatory(&self, j: &Value, who: &Who) -> Result<bool, String> {
        if j["origin"] != "AUTO" { return Ok(false); }
        let p = self.print_policy_get(&self.conn, who)?;
        Ok(match j["docKind"].as_str().unwrap_or("") { "SALE" => p["mandatory"]["SALE"] == json!(true), "REFUND" => p["mandatory"]["REFUND"] == json!(true) || p["mandatory"]["CANCELLATION"] == json!(true), _ => false })
    }

    /// R08: an authorised exception to a mandatory print. Needs the approver's authority (decided by the caller), a reason of at
    /// least 5 characters; it is idempotent per job, closes the job without claiming paper and never touches the document.
    pub fn print_exception(&mut self, who: &Who, actor: &super::journal::Actor, job: &str, reason: &str, now: i64) -> Result<Value, String> {
        let reason = reason.trim();
        if reason.chars().count() < 5 { return Err("INVALID_ARG:reason".into()); }
        let j = self.job_get(who, job)?;
        if !self.print_is_mandatory(&j, who)? { return Err("PRINT_NOT_MANDATORY".into()); }
        let state = j["state"].as_str().unwrap_or("").to_string();
        let tx = self.begin()?;
        let done: i64 = tx.query_row("SELECT COUNT(*) FROM print_exception_local WHERE job_id=?1", [job], |r| r.get(0)).map_err(db_err)?;
        if done == 0 {
            if !["QUEUED", "FAILED", "UNKNOWN"].contains(&state.as_str()) { return Err(format!("INVALID_TRANSITION:{state}")); }
            tx.execute("INSERT INTO print_exception_local(job_id,company_id,terminal_id,doc_kind,doc_id,reason,approved_by,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                params![job, who.company, who.terminal, j["docKind"].as_str(), j["docId"].as_str(), reason, who.user, now]).map_err(db_err)?;
            tx.execute("UPDATE print_job SET state='CANCELLED', error='EXCEPTION_AUTHORIZED', resolved_by=?2, updated_at=?3 WHERE job_id=?1 AND state=?4", params![job, who.user, now, state]).map_err(db_err)?;
            // The excuse travels to the instance like any other commercial operation (idempotent there per receipt).
            let doc = j["docId"].as_str().ok_or("PRINT_EXCEPTION_NO_DOCUMENT")?.to_string();
            let refund_doc = j["docKind"] == "REFUND";
            let sale_id: String = if refund_doc {
                match tx.query_row("SELECT sale_id FROM refund WHERE refund_id=?1", [&doc], |r| r.get::<_, String>(0)).optional().map_err(db_err)? {
                    Some(s) => s,
                    None => self.edge_refund_receipt(&tx, who, &doc, false)?["saleId"].as_str().ok_or("PRINT_EXCEPTION_NO_SALE")?.to_string(),
                }
            } else { doc.clone() };
            let (op_id, exception_id) = (crate::runtime::uuid_v4()?, crate::runtime::uuid_v4()?);
            let env = json!({ "contract": "runly.print-exception/v1", "kind": "PRINT_EXCEPTION", "exceptionId": exception_id, "saleId": sale_id, "docKind": if refund_doc { "REFUND" } else { "SALE" }, "docId": doc,
                "deviceId": actor.device_id, "companyId": who.company, "terminalId": who.terminal, "operatorId": who.user, "approvedBy": who.user, "reason": reason, "localAt": now, "grantSerial": actor.grant_serial,
                "dependsOn": if refund_doc { json!([sale_id, doc]) } else { json!([sale_id]) } });
            self.journal_append(&tx, actor, &super::journal::Op { op_id: &op_id, op_type: "commerce.print.exception", contract_version: 2, payload: env }, now)?;
        }
        tx.commit().map_err(db_err)?;
        self.job_get(who, job)
    }

    /// F04-A: Device Hub view of this terminal. Detected Windows printers are listed by the native command; this is the
    /// CONFIGURED device, what a test proved so far and a diagnostic that carries no sale content.
    pub fn device_hub(&self, who: &Who) -> Result<Value, String> {
        let cfg = self.printer_get(&self.conn, who)?;
        let prof = escpos::profile(cfg["profile"].as_str().unwrap_or("")).filter(|_| cfg["adapter"] == "ESCPOS_RAW");
        let last: Option<(String, String, i64, Option<String>, Option<String>)> = self.conn.query_row(
            "SELECT job_id,state,updated_at,error,printer FROM print_job WHERE company_id=?1 AND terminal_id=?2 AND doc_kind='TEST' ORDER BY created_at DESC, job_id DESC LIMIT 1", [who.company, who.terminal],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))).optional().map_err(db_err)?;
        // Only a test of the CURRENT printer counts: changing the printer resets the evidence.
        let last = last.filter(|l| l.4.as_deref() == cfg["printer"].as_str());
        let test_level = match last.as_ref().map(|l| l.1.as_str()) { Some("PRINTED_CONFIRMED") => "OPERATOR_CONFIRMED", Some("SUBMITTED") => "SENT", Some("FAILED") | Some("UNKNOWN") => "FAILED_OR_UNKNOWN", Some(_) => "PENDING", None => "NONE" };
        let mut st = self.conn.prepare("SELECT state,COUNT(*) FROM print_job WHERE company_id=?1 AND terminal_id=?2 GROUP BY state").map_err(db_err)?;
        let by_state: serde_json::Map<String, Value> = st.query_map([who.company, who.terminal], |r| Ok((r.get::<_, String>(0)?, json!(r.get::<_, i64>(1)?)))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        let mut st = self.conn.prepare("SELECT error,COUNT(*) FROM print_job WHERE company_id=?1 AND terminal_id=?2 AND error IS NOT NULL GROUP BY error ORDER BY COUNT(*) DESC LIMIT 5").map_err(db_err)?;
        let errors: Vec<Value> = st.query_map([who.company, who.terminal], |r| Ok(json!({ "code": r.get::<_, String>(0)?, "count": r.get::<_, i64>(1)? }))).map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        let configured = cfg["printer"].as_str().is_some();
        let device = json!({ "deviceId": format!("receipt_printer:{}", who.terminal), "role": "receipt_printer", "type": "RECEIPT_PRINTER", "transport": "WINDOWS_SPOOLER", "adapter": cfg["adapter"], "name": cfg["printer"], "alias": cfg["alias"],
            "profile": prof.map(escpos::describe), "capabilities": prof.map(escpos::capabilities).unwrap_or_else(|| json!({ "text": true, "bold": true, "accents": true, "raster": true, "qr": false, "barcode": false, "cut": false, "drawer": false, "status": false })),
            "state": if configured { "CONFIGURED" } else { "UNCONFIGURED" }, "compatibility": if prof.is_some() { "BY_PROFILE" } else { "DRIVER_RENDERED" }, "testLevel": test_level,
            "lastTest": last.map(|l| json!({ "jobId": l.0, "state": l.1, "at": l.2, "error": l.3 })), "physicallyCertified": false, "terminalId": who.terminal, "config": cfg });
        Ok(json!({ "ok": true, "devices": if configured { vec![device.clone()] } else { vec![] }, "unconfigured": if configured { Value::Null } else { device },
            "profiles": escpos::PROFILES.iter().map(escpos::describe).collect::<Vec<_>>(), "adapters": ["WINDOWS_GDI", "ESCPOS_RAW"],
            "notImplemented": ["scale", "customer_display", "label_printer"],
            "diagnostics": { "jobsByState": by_state, "topErrors": errors } }))
    }

    pub fn print_jobs(&self, who: &Who, f: &Value) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT job_id FROM print_job WHERE company_id=?1 AND terminal_id=?2 AND (?3 IS NULL OR state=?3) AND (?4 IS NULL OR doc_id=?4) \
            AND (?5 = 0 OR state IN ('QUEUED','SENDING','FAILED','UNKNOWN','SUBMITTED')) ORDER BY created_at DESC, job_id DESC LIMIT ?6").map_err(db_err)?;
        let ids: Vec<String> = st.query_map(params![who.company, who.terminal, f["state"].as_str(), f["docId"].as_str(), f["open"].as_bool().unwrap_or(false) as i64, f["limit"].as_i64().unwrap_or(50).clamp(1, 200)], |r| r.get(0))
            .map_err(db_err)?.collect::<Result<_, _>>().map_err(db_err)?;
        let jobs = ids.iter().map(|id| self.job_get(who, id)).collect::<Result<Vec<_>, _>>()?;
        Ok(json!({ "ok": true, "jobs": jobs }))
    }

    /// Template versions referenced by this terminal's stored documents (newest first) that this device does not hold, e.g. after a restore. At most `limit`.
    pub fn missing_template_shas(&self, company: &str, terminal: &str, limit: usize) -> Result<Vec<String>, String> {
        let mut out: Vec<String> = vec![];
        for (sql, kind) in [("SELECT sale_id,receipt,receipt_mac FROM sale WHERE company_id=?1 AND terminal_id=?2 ORDER BY created_at DESC LIMIT 400", "receipt"),
                            ("SELECT refund_id,receipt,receipt_mac FROM refund WHERE company_id=?1 AND terminal_id=?2 ORDER BY created_at DESC LIMIT 200", "refund")] {
            let mut q = self.conn.prepare(sql).map_err(db_err)?;
            let rows: Vec<(String, Vec<u8>, String)> = q.query_map([company, terminal], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(db_err)?.filter_map(Result::ok).collect();
            for (id, b, m) in rows {
                if out.len() >= limit { return Ok(out); }
                let Ok(j) = self.open_json(&aad(kind, company, &id), &b, &m) else { continue };
                let Some(sha) = j["presentation"]["template"]["sha256"].as_str().filter(|x| x.len() == 64 && x.bytes().all(|c| c.is_ascii_hexdigit())) else { continue };
                if out.iter().any(|x| x == sha) { continue; }
                let have: i64 = self.conn.query_row("SELECT count(*) FROM receipt_template_version WHERE company_id=?1 AND sha256=?2", params![company, sha], |r| r.get(0)).map_err(db_err)?;
                if have == 0 { out.push(sha.to_string()); }
            }
        }
        Ok(out)
    }

    /// R04/R05: logo hashes the recent documents of this terminal reference that this register no longer holds
    /// (a restored backup). Only those are requested from the instance; nothing is downloaded blindly.
    pub fn missing_logo_shas(&self, company: &str, terminal: &str, limit: usize) -> Result<Vec<String>, String> {
        let mut out: Vec<String> = vec![];
        for (sql, kind) in [("SELECT sale_id,receipt,receipt_mac FROM sale WHERE company_id=?1 AND terminal_id=?2 ORDER BY created_at DESC LIMIT 400", "receipt"),
                            ("SELECT refund_id,receipt,receipt_mac FROM refund WHERE company_id=?1 AND terminal_id=?2 ORDER BY created_at DESC LIMIT 200", "refund")] {
            let mut q = self.conn.prepare(sql).map_err(db_err)?;
            let rows: Vec<(String, Vec<u8>, String)> = q.query_map([company, terminal], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(db_err)?.filter_map(Result::ok).collect();
            for (id, b, m) in rows {
                if out.len() >= limit { return Ok(out); }
                let Ok(j) = self.open_json(&aad(kind, company, &id), &b, &m) else { continue };
                let Some(sha) = j["header"]["logoSha256"].as_str().filter(|x| x.len() == 64 && x.bytes().all(|c| c.is_ascii_hexdigit())) else { continue };
                if out.iter().any(|x| x == sha) { continue; }
                let have: i64 = self.conn.query_row("SELECT count(*) FROM brand_asset WHERE sha256=?1", [sha], |r| r.get(0)).map_err(db_err)?;
                if have == 0 { out.push(sha.to_string()); }
            }
        }
        Ok(out)
    }

    // ---- documents ----------------------------------------------------------------------------------------------
    fn sale_row(&self, conn: &Connection, who: &Who, sale: &str) -> Result<(String, Value), String> {
        let (folio, b, m): (String, Vec<u8>, String) = conn.query_row("SELECT folio_text,receipt,receipt_mac FROM sale WHERE sale_id=?1 AND company_id=?2 AND terminal_id=?3", [sale, who.company, who.terminal], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional().map_err(db_err)?.ok_or("SALE_NOT_FOUND")?;
        Ok((folio, self.open_json(&aad("receipt", who.company, sale), &b, &m)?))
    }

    /// The immutable close snapshot of a CLOSED session of this terminal, and its sync label.
    pub fn close_body(&self, conn: &Connection, who: &Who, session: &str) -> Result<(Value, String), String> {
        let (state, b, m, ob): (String, Vec<u8>, String, Option<String>) = conn.query_row(
            "SELECT t.state,t.body,t.body_mac,o.state FROM till_session t LEFT JOIN outbox o ON o.op_id=t.close_op_id WHERE t.session_id=?1 AND t.company_id=?2 AND t.terminal_id=?3", [session, who.company, who.terminal],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).optional().map_err(db_err)?.ok_or("SESSION_NOT_FOUND")?;
        if state != "CLOSED" { return Err("SESSION_NOT_CLOSED".into()); }
        let body = self.open_json(&aad("till", who.company, session), &b, &m)?;
        let label = match ob.as_deref() { Some("ACKNOWLEDGED") => "Sincronizado", Some("CONFLICT") => "Requiere atencion", Some("RECONCILIATION_REQUIRED") => "En conciliacion", _ => "Pendiente de sincronizar" };
        Ok((body["close"].clone(), label.into()))
    }

    /// Lines of a document at `columns`. Sales and closes come from their immutable snapshots; a copy is marked.
    #[allow(clippy::too_many_arguments)]
    pub fn doc_lines(&self, conn: &Connection, who: &Who, kind: &str, doc: Option<&str>, copy: bool, note: Option<&str>, columns: usize, printer: &str) -> Result<(Vec<Line>, String), String> {
        let opts = |local: Option<String>, sync: Option<String>| DocOpts { copy, copy_note: note.map(String::from), local_time: local, sync_label: sync };
        match kind {
            "SALE" => {
                let (folio, r) = self.sale_row(conn, who, doc.ok_or("INVALID_ARG:saleId")?)?;
                // v1 snapshots have no local time: the stored instant is converted when printing (not invented).
                let local = r["issuedAt"].as_i64().map(crate::localtime::local_text);
                Ok((self.snapshot_lines(conn, who.company, "SALE", &r, &opts(local, None), columns)?, folio))
            }
            "CASH_CLOSE" => {
                let sid = doc.ok_or("INVALID_ARG:sessionId")?;
                let (c, label) = self.close_body(conn, who, sid)?;
                let mut c = c;
                if c["closedLocal"].is_null() { if let Some(at) = c["closedAt"].as_i64() { c["closedLocal"] = json!(crate::localtime::local_text(at)); } }
                Ok((self.snapshot_lines(conn, who.company, "CASH_CLOSE", &c, &opts(None, Some(label)), columns)?, format!("Corte {}", &sid[..8.min(sid.len())])))
            }
            "REFUND" => {
                let id = doc.ok_or("INVALID_ARG:refundId")?;
                if super::edge_mode() {
                    let r = self.edge_refund_receipt(conn,who,id,true)?;
                    return Ok((self.snapshot_lines(conn, who.company, "REFUND", &r, &opts(None, None), columns)?, r["folio"]["text"].as_str().unwrap_or("").to_string()));
                }
                let (folio, b, m): (String, Vec<u8>, String) = conn.query_row("SELECT folio_text,receipt,receipt_mac FROM refund WHERE refund_id=?1 AND company_id=?2 AND terminal_id=?3", [id, who.company, who.terminal], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                    .optional().map_err(db_err)?.ok_or("REFUND_NOT_FOUND")?;
                let r = self.open_json(&aad("refund", who.company, id), &b, &m)?;
                Ok((self.snapshot_lines(conn, who.company, "REFUND", &r, &opts(None, None), columns)?, folio))
            }
            // F05-B: a TEST job naming a template version prints that design over demonstration data.
            "TEST" => match doc.map(|sha| self.template_body(conn, who.company, sha)).transpose()?.flatten() {
                Some(body) => Ok((self.template_test_lines(conn, who.company, &body, columns)?, "Prueba de diseno".into())),
                None => Ok((test_page(columns, printer), "Prueba de impresion".into())),
            },
            _ => Err("INVALID_ARG:kind".into()),
        }
    }
}

/// Test page: a ruler of exactly `columns` characters shows whether the configured width fits the paper.
pub fn test_page(columns: usize, printer: &str) -> Vec<Line> {
    let w = columns.clamp(MIN_COLUMNS, MAX_COLUMNS);
    let ruler: String = (1..=w).map(|i| char::from(b'0' + (i % 10) as u8)).collect();
    let mut out = vec![Line::Text { t: center("PRUEBA DE IMPRESION", w), b: 1 }, Line::Text { t: "-".repeat(w), b: 0 }];
    out.extend(wrap(&format!("Impresora: {printer}"), w).into_iter().map(|t| Line::Text { t, b: 0 }));
    out.push(Line::Text { t: format!("Columnas: {w}"), b: 0 });
    // Accents, enie, inverted marks and currency symbols: the characters Spanish receipts need on any code page.
    out.extend(wrap("Acentos: \u{e1}\u{e9}\u{ed}\u{f3}\u{fa} \u{f1}\u{d1} \u{bf}? \u{a1}! \u{20ac} $ \u{a3}", w).into_iter().map(|t| Line::Text { t, b: 0 }));
    out.push(Line::Text { t: ruler, b: 0 });
    out.extend(wrap("Si la regla cabe en una sola linea, el ancho es correcto. Este papel no es un comprobante.", w).into_iter().map(|t| Line::Text { t, b: 0 }));
    out
}
