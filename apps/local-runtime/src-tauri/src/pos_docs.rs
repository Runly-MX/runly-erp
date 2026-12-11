//! F02-D: document, printer and print-queue actions of the POS. Rust authorizes every call (capabilities
//! pos.receipt.read, pos.printer.manage, pos.session.close for cut documents). Printing itself happens in the async
//! command (commands::pos_print) between `doc_claim` and `doc_finish`, never under the runtime lock.
use crate::identity::has_cap;
use crate::receipt::{receipt_html, Line};
use crate::runtime::{cap, Runtime, APP_ID};
use crate::store::cart::Who;
use crate::store::docs::{columns_for, PrintTask};
use serde_json::{json, Value};

struct Ctx { company: String, outlet: String, terminal: String, user: String, claims: Value }
impl Ctx {
    fn who(&self) -> Who<'_> { Who { company: &self.company, outlet: &self.outlet, terminal: &self.terminal, user: &self.user, can_discount: false, is_supervisor: has_cap(&self.claims, &self.user, "device.recover") } }
    fn name(&self, id: &str) -> Option<String> { self.claims["users"].as_array()?.iter().find(|u| u["userId"] == id)?["name"].as_str().map(String::from) }
}

fn arg<'a>(a: &'a Value, k: &str) -> Result<&'a str, String> { a[k].as_str().filter(|v| !v.is_empty() && v.len() <= 200).ok_or_else(|| format!("INVALID_ARG:{k}")) }

impl Runtime {
    fn doc_ctx(&mut self, capname: &str, intent: &str, now: i64) -> Result<Result<Ctx, Value>, String> {
        if APP_ID != "runly.pos" { return Err("NOT_POS".into()); }
        let (id, user) = match self.gate(&cap(capname), intent, now)? { Ok(v) => v, Err(denied) => return Ok(Err(denied)) };
        let claims = self.claims(&id).ok_or("NOT_PROVISIONED")?;
        Ok(Ok(Ctx { company: id.company_id.clone().ok_or("NOT_PROVISIONED")?, outlet: claims["branchId"].as_str().ok_or("NO_TERMINAL")?.into(), terminal: claims["terminalId"].as_str().ok_or("NO_TERMINAL")?.into(), user, claims }))
    }

    /// Capability an action on a document kind needs: cut documents follow the close permission.
    fn doc_cap(kind: &str) -> &'static str { if kind == "CASH_CLOSE" { "session.close" } else if kind == "TEST" { "printer.manage" } else { "receipt.read" } }

    /// Closed action set (no printing here). Returns `{ok:false, reason}` for authorization denials.
    pub fn pos_doc(&mut self, action: &str, a: &Value, now: i64) -> Result<Value, String> {
        let kind = a["kind"].as_str().unwrap_or("SALE");
        let (capname, intent) = match action {
            "printerSet" => ("printer.manage", "create"),
            "enqueue" => (Self::doc_cap(kind), "create"),
            "resolve" => ("receipt.read", "create"),
            "closes" => ("session.close", "read"),
            "preview" => (Self::doc_cap(kind), "read"),
            "profile" | "printer" | "devices" | "jobs" | "job" | "history" | "sale" => ("receipt.read", "read"),
            _ => return Err("UNKNOWN_ACTION".into()),
        };
        let c = match self.doc_ctx(capname, intent, now)? { Ok(c) => c, Err(d) => return Ok(d) };
        let who = c.who();
        let st = self.store_mut()?;
        let r = match action {
            "profile" => json!({ "ok": true, "profile": st.profile_get(&st.conn, &c.company)?, "printer": st.printer_get(&st.conn, &who)? }),
            "printer" => json!({ "ok": true, "printer": st.printer_get(&st.conn, &who)? }),
            "devices" => st.device_hub(&who)?,
            "printerSet" => json!({ "ok": true, "printer": st.printer_set(&who, a, now)? }),
            "jobs" => st.print_jobs(&who, a)?,
            "job" => json!({ "ok": true, "job": st.job_get(&who, arg(a, "jobId")?)? }),
            "history" => st.sales_list(&who, a)?,
            "sale" => st.sale_get(&who, a["saleId"].as_str(), a["folio"].as_str())?,
            "closes" => st.till_history(&who, a["limit"].as_i64().unwrap_or(30))?,
            "resolve" => json!({ "ok": true, "job": st.print_resolve(&who, arg(a, "jobId")?, arg(a, "outcome")?, now)? }),
            "preview" => {
                let cfg = st.printer_get(&st.conn, &who)?;
                let columns = a["paper"].as_i64().map(columns_for).unwrap_or(cfg["columns"].as_u64().unwrap_or(48) as usize);
                let (lines, title) = st.doc_lines(&st.conn, &who, kind, a["id"].as_str(), a["copy"] == json!(true), None, columns, cfg["printer"].as_str().unwrap_or("-"))?;
                let logo = logo_b64(st, &lines)?;
                json!({ "ok": true, "title": title, "columns": columns, "lines": lines, "html": receipt_html(&lines, &title, columns, logo.as_deref()) })
            }
            "enqueue" => {
                let origin = match (kind, a["origin"].as_str()) { ("TEST", _) => "TEST", (_, Some("REPRINT")) => "REPRINT", _ => "MANUAL" };
                let reason = a["reason"].as_str().map(str::trim).filter(|r| !r.is_empty() && r.len() <= 120);
                // A reprint says when and by whom, on the paper itself; it creates no sale, folio, payment or movement.
                let note = (origin == "REPRINT").then(|| format!("Reimpresion {} por {}{}", crate::localtime::local_text(now), c.name(&c.user).unwrap_or_else(|| c.user.chars().take(8).collect()), reason.map(|r| format!(" ({r})")).unwrap_or_default()));
                let job = st.job_enqueue(&who, kind, a["id"].as_str(), origin, note.as_deref(), now)?;
                json!({ "ok": true, "jobId": job })
            }
            _ => unreachable!(),
        };
        if matches!(action, "printerSet" | "resolve") || (action == "enqueue" && a["origin"] == "REPRINT") {
            let event = if action == "enqueue" { "receipt-reprint".to_string() } else { format!("print-{action}") };
            self.audit(now, &event, Some(&c.user))?;
        }
        Ok(r)
    }

    /// Authorizes and claims a job for printing (QUEUED/FAILED -> SENDING, committed).
    pub fn doc_claim(&mut self, job: &str, now: i64) -> Result<Result<PrintTask, Value>, String> {
        let kind = { let c = match self.doc_ctx("receipt.read", "read", now)? { Ok(c) => c, Err(d) => return Ok(Err(d)) }; let who = c.who(); self.store_mut()?.job_get(&who, job)?["docKind"].as_str().unwrap_or("SALE").to_string() };
        let c = match self.doc_ctx(Self::doc_cap(&kind), "create", now)? { Ok(c) => c, Err(d) => return Ok(Err(d)) };
        let who = c.who();
        let task = self.store_mut()?.print_claim(&who, job, now)?;
        Ok(Ok(task))
    }

    /// Records what the spooler said. Authorization was checked at claim time; the job id binds it to this terminal.
    pub fn doc_finish(&mut self, job: &str, outcome: &Result<i64, String>, now: i64) -> Result<Value, String> {
        let id = self.identity()?;
        let claims = self.claims(&id).ok_or("NOT_PROVISIONED")?;
        let user = self.session.as_ref().map(|s| s.user_id.clone()).unwrap_or_default();
        let (company, terminal) = (id.company_id.clone().ok_or("NOT_PROVISIONED")?, claims["terminalId"].as_str().ok_or("NO_TERMINAL")?.to_string());
        let who = Who { company: &company, outlet: "", terminal: &terminal, user: &user, can_discount: false, is_supervisor: false };
        let r = self.store_mut()?.print_finish(&who, job, outcome, now)?;
        self.audit(now, if outcome.is_ok() { "print-submitted" } else { "print-failed" }, Some(&user))?;
        Ok(r)
    }

    /// Lines + HTML of a document for export (same authorization as a preview).
    pub fn doc_export(&mut self, kind: &str, id: Option<&str>, now: i64) -> Result<Result<(String, String, PrintTask), Value>, String> {
        let c = match self.doc_ctx(Self::doc_cap(kind), "read", now)? { Ok(c) => c, Err(d) => return Ok(Err(d)) };
        let who = c.who();
        let st = self.store_mut()?;
        let cfg = st.printer_get(&st.conn, &who)?;
        let columns = cfg["columns"].as_u64().unwrap_or(48) as usize;
        let (lines, title) = st.doc_lines(&st.conn, &who, kind, id, false, None, columns, "-")?;
        let logo = logo_b64(st, &lines)?;
        let html = receipt_html(&lines, &title, columns, logo.as_deref());
        let logo_png = logo.and_then(|b| { use base64::Engine; base64::engine::general_purpose::STANDARD.decode(b).ok() });
        let task = PrintTask { job_id: String::new(), printer: String::new(), title: title.clone(), lines, logo_png, columns, paper_mm: cfg["paper"].as_i64().unwrap_or(80), margin_mm: 0, adapter: "WINDOWS_GDI".into(), bytes: None };
        self.audit(now, "doc-export", Some(&c.user))?;
        Ok(Ok((title, html, task)))
    }
}

fn logo_b64(st: &crate::store::Store, lines: &[Line]) -> Result<Option<String>, String> {
    use base64::Engine;
    use rusqlite::OptionalExtension;
    let Some(Line::Logo { logo }) = lines.first() else { return Ok(None) };
    let png: Option<Vec<u8>> = st.conn.query_row("SELECT png FROM brand_asset WHERE sha256=?1", [logo], |r| r.get(0)).optional().map_err(crate::store::db_err)?;
    Ok(png.map(|p| base64::engine::general_purpose::STANDARD.encode(p)))
}
