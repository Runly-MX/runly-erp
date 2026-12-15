//! F02-D: document, printer and print-queue actions of the POS. Rust authorizes every call (capabilities
//! pos.receipt.read, pos.printer.manage, pos.session.close for cut documents). Printing itself happens in the async
//! command (print_cmd::pos_print) between `doc_claim` and `doc_finish`, never under the runtime lock.
use crate::identity::has_cap;
use crate::receipt::{receipt_html, Line};
use crate::runtime::{cap, Runtime, APP_ID};
use crate::store::cart::Who;
use crate::store::docs::{columns_for, PrintTask};
use serde_json::{json, Value};

pub(crate) struct Ctx { pub(crate) company: String, outlet: String, terminal: String, pub(crate) user: String, pub(crate) claims: Value }
impl Ctx {
    pub(crate) fn who(&self) -> Who<'_> { Who { company: &self.company, outlet: &self.outlet, terminal: &self.terminal, user: &self.user, can_discount: false, is_supervisor: has_cap(&self.claims, &self.user, "device.recover") } }
    fn name(&self, id: &str) -> Option<String> { self.claims["users"].as_array()?.iter().find(|u| u["userId"] == id)?["name"].as_str().map(String::from) }
}

fn arg<'a>(a: &'a Value, k: &str) -> Result<&'a str, String> { a[k].as_str().filter(|v| !v.is_empty() && v.len() <= 200).ok_or_else(|| format!("INVALID_ARG:{k}")) }

impl Runtime {
    pub(crate) fn doc_ctx(&mut self, capname: &str, intent: &str, now: i64) -> Result<Result<Ctx, Value>, String> {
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
            "printerSet" | "deviceDisable" | "roleSet" => ("printer.manage", "create"),
            "diagnostics" | "manageCheck" => ("printer.manage", "read"),
            // F04-C: configuring how readers deliver codes is device configuration; every operator reads the profile in use.
            "scanProfileSave" | "scanProfileDisable" | "scanTest" => ("printer.manage", "create"),
            "scanProfiles" => ("receipt.read", "read"),
            // R08: the printing policy in force on this register (read) and its local administration (Edge-owned only).
            "printPolicy" => ("receipt.read", "read"),
            "printPolicySet" => ("printer.manage", "create"),
            "printException" => ("print.exception", "create"),
            // F05-B: templates installed on this register; a test print of one needs its own capability.
            "templates" => ("receipt.read", "read"),
            "templateTest" => ("receipt.designTest", "create"),
            "reassign" | "retry" | "actionResolve" => ("receipt.read", "create"),
            // R08: a reprint is its own capability (reading a receipt never grants new copies); the first, automatic print is not an enqueue.
            "enqueue" if a["origin"] == "REPRINT" => ("receipt.reprint", "create"),
            "enqueue" => (Self::doc_cap(kind), "create"),
            "resolve" => ("receipt.read", "create"),
            "closes" => ("session.close", "read"),
            "preview" => (Self::doc_cap(kind), "read"),
            "profile" | "printer" | "devices" | "deviceRegistry" | "actionsList" | "jobs" | "job" | "history" | "sale" => ("receipt.read", "read"),
            _ => return Err("UNKNOWN_ACTION".into()),
        };
        let c = match self.doc_ctx(capname, intent, now)? { Ok(c) => c, Err(d) => return Ok(d) };
        // Deciding a physical result of unknown outcome: the operator's own supervisor capability, or a DIFFERENT supervisor
        // who proves their PIN for this call (then that supervisor is the one recorded as resolver).
        let approver = if matches!(action, "resolve" | "actionResolve") {
            match self.approver(&c.claims, &c.user, a, &cap("receipt.read"), if action == "resolve" { "print-resolve-approved" } else { "drawer-resolve-approved" }, now)? { Ok(v) => v, Err(d) => return Ok(d) }
        } else { None };
        let who = match approver.as_deref() { Some(ap) => Who { user: ap, is_supervisor: true, ..c.who() }, None => c.who() };
        let exception_actor = if action == "printException" { let id = self.identity()?; Some(self.actor(&id, &c.user)?) } else { None };
        let st = self.store_mut()?;
        let r = match action {
            "profile" => json!({ "ok": true, "profile": st.profile_get(&st.conn, &c.company)?, "printer": st.printer_get(&st.conn, &who)? }),
            "printer" => json!({ "ok": true, "printer": st.printer_get(&st.conn, &who)? }),
            "devices" => st.device_hub(&who)?,
            "printerSet" => json!({ "ok": true, "printer": st.printer_set(&who, a, now)? }),
            "printPolicy" => json!({ "ok": true, "policy": st.print_policy_get(&st.conn, &who)? }),
            "printException" => match st.print_exception(&who, exception_actor.as_ref().ok_or("NOT_PROVISIONED")?, arg(a, "jobId")?, a["reason"].as_str().unwrap_or(""), now) {
                Ok(j) => json!({ "ok": true, "job": j }),
                Err(e) if e == "PRINT_NOT_MANDATORY" || e.starts_with("INVALID_TRANSITION") => return Ok(json!({ "ok": false, "reason": e })),
                Err(e) => return Err(e),
            },
            "printPolicySet" => {
                // The UI can only write the local (EDGE_LOCAL) policy; CENTRAL ones come signed inside the grant.
                let mut c = a.clone(); c["source"] = json!("EDGE_LOCAL");
                match st.print_policy_set(&who, &c, now) {
                    Ok(p) => json!({ "ok": true, "policy": p }),
                    Err(e) if e == "POLICY_OWNED_BY_CENTRAL" || e == "VERSION_CONFLICT" => return Ok(json!({ "ok": false, "reason": e })),
                    Err(e) => return Err(e),
                }
            }
            "deviceRegistry" => json!({ "ok": true, "devices": st.devices_list(&st.conn, &who)?.iter().map(|d| d.json()).collect::<Vec<_>>(), "roles": st.roles_json(&who)?, "actions": st.actions_list(&who, true, 20)?["actions"] }),
            "deviceDisable" => st.device_disable(&who, arg(a, "deviceId")?, a["version"].as_i64().ok_or("INVALID_ARG:version")?, now)?,
            "roleSet" => st.role_set(&who, arg(a, "purpose")?, a["deviceId"].as_str(), a["alternateDeviceId"].as_str(), now)?,
            "reassign" | "retry" => match st.job_replace(&who, arg(a, "jobId")?, action == "reassign", now) {
                Ok(v) => v,
                Err(e) if e == "RESOLVE_FIRST" || e == "ALREADY_REPLACED" || e == "NO_ALTERNATE" || e.starts_with("JOB_NOT_REASSIGNABLE") => return Ok(json!({ "ok": false, "reason": e })),
                Err(e) => return Err(e),
            },
            "actionsList" => st.actions_list(&who, a["open"] == json!(true), a["limit"].as_i64().unwrap_or(50))?,
            "diagnostics" => st.device_diagnostics(&who, now)?,
            "manageCheck" => json!({ "ok": true }),
            "scanProfiles" | "scanProfileSave" | "scanProfileDisable" | "scanTest" => {
                let r = match action {
                    "scanProfiles" => st.scan_profiles(&who, APP_ID),
                    "scanProfileSave" => st.scan_profile_save(&who, APP_ID, a, now),
                    "scanProfileDisable" => st.scan_profile_disable(&who, APP_ID, arg(a, "profileId")?, a["version"].as_i64().ok_or("INVALID_ARG:version")?, now),
                    _ => st.scan_test_record(&who, APP_ID, arg(a, "profileId")?, a, now),
                };
                match r { Ok(v) => v, Err(e) if e.starts_with("INVALID_ARG") || ["VERSION_CONFLICT", "TOO_MANY_PROFILES", "PROFILE_NOT_FOUND"].contains(&e.as_str()) => return Ok(json!({ "ok": false, "reason": e })), Err(e) => return Err(e) }
            }
            // A person's decision about a drawer pulse of unknown result: only a supervisor, never the system.
            "actionResolve" => { if !who.is_supervisor { return Ok(json!({ "ok": false, "reason": "SUPERVISOR_REQUIRED" })); } st.action_resolve(&who, arg(a, "actionId")?, arg(a, "outcome")?, now)? }
            "templates" => json!({ "ok": true, "templates": st.templates_state(&c.company)? }),
            "templateTest" => {
                let sha = arg(a, "sha256")?;
                if st.template_body(&st.conn, &c.company, sha)?.is_none() { return Ok(json!({ "ok": false, "reason": "TEMPLATE_NOT_INSTALLED" })); }
                let job = st.job_enqueue(&who, "TEST", Some(sha), "TEST", None, now)?;
                if let Some(dev) = a["deviceId"].as_str() { st.job_route_attach(&st.conn, &who, &job, "TEST", Some(dev))?; }
                json!({ "ok": true, "jobId": job })
            }
            "jobs" => st.print_jobs(&who, a)?,
            "job" => json!({ "ok": true, "job": st.job_get(&who, arg(a, "jobId")?)? }),
            "history" => st.sales_list(&who, a)?,
            "sale" => st.sale_get(&who, a["saleId"].as_str(), a["folio"].as_str())?,
            "closes" => st.till_history(&who, a["limit"].as_i64().unwrap_or(30))?,
            "resolve" => match st.print_resolve(&who, arg(a, "jobId")?, arg(a, "outcome")?, now) {
                Ok(j) => json!({ "ok": true, "job": j }),
                Err(e) if e == "SUPERVISOR_REQUIRED" || e.starts_with("INVALID_TRANSITION") => return Ok(json!({ "ok": false, "reason": e })),
                Err(e) => return Err(e),
            },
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
                // A design test goes only through templateTest (its own capability): a plain test page never names a template.
                let id = if kind == "TEST" { None } else { a["id"].as_str() };
                let job = st.job_enqueue(&who, kind, id, origin, note.as_deref(), now)?;
                // A test page may target one registered printer (any other document follows its purpose).
                if kind == "TEST" { if let Some(dev) = a["deviceId"].as_str() { st.job_route_attach(&st.conn, &who, &job, "TEST", Some(dev))?; } }
                json!({ "ok": true, "jobId": job })
            }
            _ => unreachable!(),
        };
        if matches!(action, "printerSet" | "printPolicySet" | "printException" | "templateTest" | "resolve" | "deviceDisable" | "roleSet" | "reassign" | "retry" | "actionResolve" | "scanProfileSave" | "scanProfileDisable") || (action == "enqueue" && a["origin"] == "REPRINT") {
            let event = if action == "enqueue" { "receipt-reprint".to_string() } else { format!("print-{action}") };
            self.audit(now, &event, Some(&c.user))?;
        }
        Ok(r)
    }

    /// F04-B: create or update a device. `pinned` was resolved and policy-checked by the async command, outside this lock.
    pub fn device_save(&mut self, a: &Value, pinned: Option<String>, com_ok: bool, now: i64) -> Result<Value, String> {
        let c = match self.doc_ctx("printer.manage", "create", now)? { Ok(c) => c, Err(d) => return Ok(d) };
        let who = c.who();
        let r = self.store_mut()?.device_save(&who, a, pinned, com_ok, now)?;
        self.audit(now, "device-save", Some(&c.user))?;
        Ok(r)
    }

    /// F04-B: manual drawer opening request (cash capability, reason, supervisor when the drawer demands it). Records the
    /// action QUEUED; the async command sends it. The request id makes a repeat the same action.
    pub fn drawer_request(&mut self, a: &Value, now: i64) -> Result<Value, String> {
        let c = match self.doc_ctx("cash.movement", "create", now)? { Ok(c) => c, Err(d) => return Ok(d) };
        let approver = match self.approver(&c.claims, &c.user, a, &cap("cash.movement"), "drawer-open-approved", now)? { Ok(v) => v, Err(d) => return Ok(d) };
        let who = c.who();
        let rid = arg(a, "requestId").ok().filter(|r| crate::runtime::is_uuid(r)).ok_or("INVALID_ARG:requestId")?.to_string();
        let r = match self.store_mut()?.drawer_manual(&who, &rid, a["reason"].as_str().unwrap_or(""), approver.as_deref(), now) {
            Ok(v) => v,
            Err(e) if ["SUPERVISOR_REQUIRED", "REASON_REQUIRED", "DRAWER_NOT_CONFIGURED", "DRAWER_MANUAL_DISABLED", "NO_OPEN_SESSION", "REQUEST_ID_REUSED"].contains(&e.as_str()) => return Ok(json!({ "ok": false, "reason": e })),
            Err(e) => return Err(e),
        };
        if r["replayed"] != json!(true) { self.audit(now, "drawer-open-manual", Some(&c.user))?; }
        Ok(r)
    }

    /// Ids of drawer pulses waiting to be sent (stale automatic ones are closed, never sent late).
    pub fn actions_pending(&mut self, now: i64) -> Result<Result<Vec<String>, Value>, String> {
        let c = match self.doc_ctx("receipt.read", "read", now)? { Ok(c) => c, Err(d) => return Ok(Err(d)) };
        let who = c.who();
        Ok(Ok(self.store_mut()?.actions_pending(&who, now)?))
    }
    pub fn action_claim(&mut self, id: &str, now: i64) -> Result<Result<PrintTask, Value>, String> {
        let c = match self.doc_ctx("receipt.read", "create", now)? { Ok(c) => c, Err(d) => return Ok(Err(d)) };
        let who = c.who();
        Ok(Ok(self.store_mut()?.action_claim(&who, id, now)?))
    }
    pub fn action_finish(&mut self, id: &str, outcome: &Result<i64, String>, now: i64) -> Result<Value, String> {
        let id_ = self.identity()?;
        let claims = self.claims(&id_).ok_or("NOT_PROVISIONED")?;
        let user = self.session.as_ref().map(|s| s.user_id.clone()).unwrap_or_default();
        let (company, terminal) = (id_.company_id.clone().ok_or("NOT_PROVISIONED")?, claims["terminalId"].as_str().ok_or("NO_TERMINAL")?.to_string());
        let who = Who { company: &company, outlet: "", terminal: &terminal, user: &user, can_discount: false, is_supervisor: false };
        let r = self.store_mut()?.action_finish(&who, id, outcome, now)?;
        self.audit(now, if outcome.is_ok() { "drawer-delivered" } else { "drawer-failed" }, Some(&user))?;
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

    /// R08: (copies, copies already SUBMITTED) of a claimed job, and the record of each copy's own result.
    pub fn doc_copy_plan(&mut self, job: &str) -> Result<(i64, i64), String> {
        let id = self.identity()?; let claims = self.claims(&id).ok_or("NOT_PROVISIONED")?;
        let (company, terminal) = (id.company_id.clone().ok_or("NOT_PROVISIONED")?, claims["terminalId"].as_str().ok_or("NO_TERMINAL")?.to_string());
        let who = Who { company: &company, outlet: "", terminal: &terminal, user: "", can_discount: false, is_supervisor: false };
        self.store_mut()?.print_copy_plan(&who, job)
    }
    pub fn doc_copy_done(&mut self, job: &str, copy_no: i64, outcome: &Result<i64, String>, now: i64) -> Result<(), String> {
        let id = self.identity()?; let claims = self.claims(&id).ok_or("NOT_PROVISIONED")?;
        let (company, terminal) = (id.company_id.clone().ok_or("NOT_PROVISIONED")?, claims["terminalId"].as_str().ok_or("NO_TERMINAL")?.to_string());
        let who = Who { company: &company, outlet: "", terminal: &terminal, user: "", can_discount: false, is_supervisor: false };
        self.store_mut()?.print_copy_record(&who, job, copy_no, outcome, now)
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
        let task = PrintTask { job_id: String::new(), printer: String::new(), title: title.clone(), lines, logo_png, columns, paper_mm: cfg["paper"].as_i64().unwrap_or(80), margin_mm: 0, adapter: "WINDOWS_GDI".into(), bytes: None, device_id: None, target: String::new(), port: 0, connect_ms: 3000, write_ms: 5000 };
        self.audit(now, "doc-export", Some(&c.user))?;
        Ok(Ok((title, html, task)))
    }
}

fn logo_b64(st: &crate::store::Store, lines: &[Line]) -> Result<Option<String>, String> {
    use base64::Engine;
    use rusqlite::OptionalExtension;
    let Some(Line::Logo { logo }) = lines.iter().find(|l| matches!(l, Line::Logo { .. })) else { return Ok(None) };
    let png: Option<Vec<u8>> = st.conn.query_row("SELECT png FROM brand_asset WHERE sha256=?1", [logo], |r| r.get(0)).optional().map_err(crate::store::db_err)?;
    Ok(png.map(|p| base64::engine::general_purpose::STANDARD.encode(p)))
}
