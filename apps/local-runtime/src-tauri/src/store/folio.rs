//! ADR-05 on the device: folio series, leased ranges and issuance. A folio and the operation that uses it are
//! committed in ONE transaction (`commit`), so a rolled-back or crashed operation leaves no number consumed and a
//! committed one can never lose its number. Issued numbers are append-only; gaps (a lease abandoned by a
//! restore, a revoked series) are explainable by the server and never mean a missing sale.
//!
//! Limit stated honestly: a SQLite counter alone cannot stop a restored old copy from re-issuing numbers. What
//! stops it is the restore epoch: restoring raises it, every lease older than the epoch is dead, and issuing
//! stays blocked (LEASE_FROM_BEFORE_RESTORE) until a NEW lease is installed online. A cloned disk that never
//! comes online cannot be detected locally; the server's permanent unique folio index catches it on sync.
use super::journal::{Actor, Op};
use super::{db_err, Store};
use rusqlite::{params, OptionalExtension};
use serde_json::{json, Value};

pub const OP_FOLIO: &str = "commerce.folio.issue";
const KINDS: [&str; 4] = ["SALE", "REFUND", "CASH_MOVEMENT", "LAB"];

fn is_series_code(s: &str) -> bool {
    let groups: Vec<&str> = s.split('-').collect();
    (1..=3).contains(&groups.len()) && groups.iter().all(|g| (1..=8).contains(&g.len()) && g.bytes().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()))
}
pub fn folio_text(code: &str, n: i64) -> String { format!("{code}-{n:08}") }
pub struct Taken { pub code: String, pub number: i64, pub text: String, pub lease_id: String, pub generation: i64, pub remaining: i64 }

impl Store {
    /// Installs/updates a series descriptor delivered online. A revoked series never becomes active again here.
    pub fn folio_install_series(&mut self, company: &str, s: &Value, now: i64) -> Result<Value, String> {
        let get = |k: &str| s[k].as_str().filter(|v| !v.is_empty()).ok_or(format!("INVALID_SERIES:{k}"));
        let (id, code, outlet, terminal) = (get("seriesId")?, get("code")?, get("outletId")?, get("terminalId")?);
        if !is_series_code(code) { return Err("INVALID_SERIES:code".into()); }
        let status = s["status"].as_str().unwrap_or("ACTIVE");
        if !["ACTIVE", "REVOKED", "RETIRED"].contains(&status) { return Err("INVALID_SERIES:status".into()); }
        let gen = s["generation"].as_i64().filter(|g| *g >= 1).ok_or("INVALID_SERIES:generation")?;
        let prior: Option<String> = self.conn.query_row("SELECT status FROM folio_series WHERE company_id=?1 AND series_id=?2", [company, id], |r| r.get(0)).optional().map_err(db_err)?;
        if prior.as_deref().is_some_and(|p| p != "ACTIVE") && status == "ACTIVE" { return Err("SERIES_REVOKED".into()); }
        self.conn.execute("INSERT INTO folio_series(company_id,series_id,code,outlet_id,terminal_id,generation,status,installed_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8) \
            ON CONFLICT(company_id,series_id) DO UPDATE SET status=excluded.status", params![company, id, code, outlet, terminal, gen, status, now]).map_err(db_err)?;
        Ok(json!({ "ok": true, "seriesId": id, "status": status }))
    }

    /// Installs a leased range. Refused when it is older than this device's restore epoch, malformed, or overlaps
    /// a range already held for the series (the server enforces the same rule globally with an exclusion constraint).
    pub fn folio_install_lease(&mut self, company: &str, l: &Value, now: i64) -> Result<Value, String> {
        let (lease, series) = (l["leaseId"].as_str().ok_or("INVALID_LEASE")?, l["seriesId"].as_str().ok_or("INVALID_LEASE")?);
        let (from, to, epoch) = (l["from"].as_i64().ok_or("INVALID_LEASE")?, l["to"].as_i64().ok_or("INVALID_LEASE")?, l["epoch"].as_i64().ok_or("INVALID_LEASE")?);
        if from < 1 || to < from || epoch < 0 { return Err("INVALID_LEASE".into()); }
        let purpose = match l["purpose"].as_str() { None | Some("NORMAL") => "NORMAL", Some("CONTINGENCY") => "CONTINGENCY", _ => return Err("INVALID_LEASE".into()) };
        if epoch < self.restore_epoch()? { return Err("LEASE_FROM_BEFORE_RESTORE".into()); }
        let st: Option<String> = self.conn.query_row("SELECT status FROM folio_series WHERE company_id=?1 AND series_id=?2", [company, series], |r| r.get(0)).optional().map_err(db_err)?;
        match st.as_deref() { None => return Err("SERIES_UNKNOWN".into()), Some("ACTIVE") => {}, Some(_) => return Err("SERIES_REVOKED".into()) }
        let tx = self.conn.transaction().map_err(db_err)?;
        let clash: i64 = tx.query_row("SELECT COUNT(*) FROM folio_lease WHERE company_id=?1 AND series_id=?2 AND lease_id<>?3 AND range_from<=?5 AND ?4<=range_to", params![company, series, lease, from, to], |r| r.get(0)).map_err(db_err)?;
        if clash > 0 { return Err("LEASE_OVERLAP".into()); }
        let same: Option<(i64, i64)> = tx.query_row("SELECT range_from,range_to FROM folio_lease WHERE company_id=?1 AND lease_id=?2", [company, lease], |r| Ok((r.get(0)?, r.get(1)?))).optional().map_err(db_err)?;
        match same { Some((f, t)) if f == from && t == to => {}, Some(_) => return Err("LEASE_ID_REUSED".into()),
            None => {
                // F03-E: the issuer's signed grant, kept verbatim as evidence for a restored issuer.
                let evidence = if l["evidence"].is_object() { Some(l["evidence"].to_string()) } else { None };
                tx.execute("INSERT INTO folio_lease(company_id,lease_id,series_id,epoch,range_from,range_to,status,installed_at,purpose,grant_evidence) VALUES(?1,?2,?3,?4,?5,?6,'ACTIVE',?7,?8,?9)", params![company, lease, series, epoch, from, to, now, purpose, evidence]).map_err(db_err)?;
            } }
        tx.commit().map_err(db_err)?;
        Ok(json!({ "ok": true, "leaseId": lease, "from": from, "to": to, "purpose": purpose }))
    }

    /// Ranges belong to the device that received them: the instance refuses a folio another device takes from them. A
    /// register that is linked again is a new device, so what the previous one had left stops issuing (numbers already
    /// issued stay issued) and the next sync asks for a new range. `before`: only ranges installed before that moment.
    pub fn folio_retire_leases(&mut self, before: i64) -> Result<usize, String> {
        let n = self.conn.execute("UPDATE folio_lease SET status='EXHAUSTED' WHERE status='ACTIVE' AND installed_at<?1", [before]).map_err(db_err)?;
        Ok(n)
    }
    /// A request left without an answer would be replayed with the previous device's range.
    pub fn folio_forget_requests(&mut self) -> Result<(), String> {
        self.conn.execute("DELETE FROM runtime_meta WHERE key IN ('folio_lease_req','contingency_lease_req')", []).map_err(db_err)?;
        Ok(())
    }

    /// Server revocation: the lease stops issuing; numbers already issued stay issued.
    pub fn folio_revoke_lease(&mut self, company: &str, lease: &str) -> Result<(), String> {
        self.conn.execute("UPDATE folio_lease SET status='REVOKED' WHERE company_id=?1 AND lease_id=?2", [company, lease]).map_err(db_err)?;
        Ok(())
    }

    /// Issues the next folio of `series_id` for `op_id` together with the journal row. Idempotent per op id:
    /// a retry returns the same folio. `payload` is the (sealed) operation body; the folio is added to it.
    pub fn folio_issue(&mut self, actor: &Actor, series_id: &str, op_id: &str, op_type: &str, kind: &str, identity: Option<(&str, &str, &str)>, payload: Value, now: i64) -> Result<Value, String> {
        if !KINDS.contains(&kind) { return Err("INVALID_KIND".into()); }
        let epoch = self.restore_epoch()?;
        let (company, sid, k) = (actor.company_id.clone(), series_id.to_string(), kind.to_string());
        let ident = identity.map(|(a, b, c)| (a.to_string(), b.to_string(), c.to_string()));
        let oid = op_id.to_string();
        let mut body = payload;
        body["folioSeries"] = json!(series_id);
        let op = Op { op_id, op_type, contract_version: 1, payload: body };
        let out = self.commit(actor, &op, now, move |tx| {
            let t = Self::folio_take(tx, &company, &sid, op_id, &k, epoch, now)?;
            let (code, number, text) = (t.code, t.number, t.text);
            if let Some((ik, iid, hash)) = &ident {
                // Same transaction as the folio: a conflicting identity rolls the folio back, nothing is consumed.
                let prior: Option<String> = tx.query_row("SELECT payload_hash FROM commercial_identity WHERE company_id=?1 AND kind=?2 AND id=?3", [&company, ik, iid], |r| r.get(0)).optional().map_err(db_err)?;
                match prior {
                    Some(h) if h == *hash => return Err("IDENTITY_KNOWN".into()),
                    Some(_) => return Err("IDENTITY_CONFLICT".into()),
                    None => { tx.execute("INSERT INTO commercial_identity(company_id,kind,id,op_id,payload_hash,folio_text,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7)", params![company, ik, iid, oid, hash, text, now]).map_err(db_err)?; }
                }
            }
            Ok(json!({ "series": code, "number": number, "text": text }))
        })?;
        // A replay does not re-run `apply`: read back what the first commit issued.
        if out["replayed"] == json!(true) {
            let (code, n): (String, i64) = self.conn.query_row("SELECT s.code,f.number FROM folio_issued f JOIN folio_series s ON s.series_id=f.series_id WHERE f.op_id=?1", [op_id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(db_err)?;
            return Ok(json!({ "ok": true, "replayed": true, "opId": op_id, "folio": { "series": code, "number": n, "text": folio_text(&code, n) } }));
        }
        Ok(json!({ "ok": true, "replayed": false, "opId": op_id, "seq": out["seq"], "folio": out["result"] }))
    }

    /// Takes the next number of `series_id` inside the CALLER's transaction: rolled back with it, never consumed alone.
    pub fn folio_take(tx: &rusqlite::Transaction, company: &str, sid: &str, op_id: &str, kind: &str, epoch: i64, now: i64) -> Result<Taken, String> {
        let series: Option<(String, String, i64)> = tx.query_row("SELECT code,status,generation FROM folio_series WHERE company_id=?1 AND series_id=?2", [company, sid], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).optional().map_err(db_err)?;
        let (code, status, generation) = series.ok_or("SERIES_UNKNOWN")?;
        if status != "ACTIVE" { return Err("SERIES_REVOKED".into()); }
        let last: i64 = tx.query_row("SELECT COALESCE(MAX(number),0) FROM folio_issued WHERE series_id=?1", [sid], |r| r.get(0)).map_err(db_err)?;
        let leases: Vec<(String, i64, i64, i64)> = {
            let mut q = tx.prepare("SELECT lease_id,epoch,range_from,range_to FROM folio_lease WHERE company_id=?1 AND series_id=?2 AND status='ACTIVE' AND purpose=?3 ORDER BY range_from").map_err(db_err)?;
            let purpose = if super::contingency() { "CONTINGENCY" } else { "NORMAL" };
            let rows = q.query_map([company, sid, purpose], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map_err(db_err)?;
            rows.collect::<Result<_, _>>().map_err(db_err)?
        };
        if leases.is_empty() { return Err("LEASE_REQUIRED".into()); }
        let live: Vec<_> = leases.iter().filter(|l| l.1 >= epoch).collect();
        if live.is_empty() { return Err("LEASE_FROM_BEFORE_RESTORE".into()); }
        // Numbers are strictly increasing per series: the next one is above everything ever issued.
        let (number, lease) = live.iter().map(|l| ((last + 1).max(l.2), *l)).find(|(n, l)| *n <= l.3).ok_or("LEASE_EXHAUSTED")?;
        tx.execute("INSERT INTO folio_issued(series_id,number,op_id,kind,restore_epoch,issued_at) VALUES(?1,?2,?3,?4,?5,?6)", params![sid, number, op_id, kind, epoch, now]).map_err(db_err)?;
        Ok(Taken { text: folio_text(&code, number), code, number, lease_id: lease.0.clone(), generation, remaining: live.iter().map(|l| (l.3 - number.max(l.2 - 1)).max(0)).sum() })
    }

    /// Permanent identity of a commercial document. Same id + same hash = already known (retry); same id with a
    /// different hash = grave integrity conflict, nothing is overwritten.
    pub fn identity_register(&mut self, company: &str, kind: &str, id: &str, op_id: &str, payload_hash: &str, folio: Option<&str>, now: i64) -> Result<&'static str, String> {
        let prior: Option<String> = self.conn.query_row("SELECT payload_hash FROM commercial_identity WHERE company_id=?1 AND kind=?2 AND id=?3", [company, kind, id], |r| r.get(0)).optional().map_err(db_err)?;
        match prior {
            Some(h) if h == payload_hash => Ok("KNOWN"),
            Some(_) => Err("IDENTITY_CONFLICT".into()),
            None => { self.conn.execute("INSERT INTO commercial_identity(company_id,kind,id,op_id,payload_hash,folio_text,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7)", params![company, kind, id, op_id, payload_hash, folio, now]).map_err(db_err)?; Ok("NEW") }
        }
    }
}

impl Store {
    /// Folios left across active leases of the company's series, for the renewal decision and the admin view.
    pub fn folio_status(&self, company: &str) -> Result<Value, String> {
        let mut st = self.conn.prepare("SELECT s.series_id,s.code,s.status,s.generation,s.terminal_id FROM folio_series s WHERE s.company_id=?1 ORDER BY s.installed_at").map_err(db_err)?;
        let rows = st.query_map([company], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, i64>(3)?, r.get::<_, String>(4)?))).map_err(db_err)?;
        let mut out = vec![];
        for r in rows {
            let (sid, code, status, gen, terminal) = r.map_err(db_err)?;
            let last: i64 = self.conn.query_row("SELECT COALESCE(MAX(number),0) FROM folio_issued WHERE series_id=?1", [&sid], |r| r.get(0)).map_err(db_err)?;
            let epoch = self.restore_epoch()?;
            let mut q = self.conn.prepare("SELECT lease_id,range_from,range_to,epoch,status,purpose FROM folio_lease WHERE company_id=?1 AND series_id=?2 ORDER BY range_from").map_err(db_err)?;
            let leases: Vec<Value> = q.query_map(params![company, sid], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?, r.get::<_, i64>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?))).map_err(db_err)?
                .collect::<Result<Vec<_>, _>>().map_err(db_err)?.into_iter()
                .map(|(id, f, t, e, s, p)| json!({ "leaseId": id, "from": f, "to": t, "epoch": e, "status": s, "purpose": p, "usable": s == "ACTIVE" && e >= epoch, "remaining": if s == "ACTIVE" && e >= epoch { (t - last.max(f - 1)).max(0) } else { 0 } })).collect();
            let remaining: i64 = leases.iter().filter(|l| l["purpose"] == "NORMAL").map(|l| l["remaining"].as_i64().unwrap_or(0)).sum();
            let contingency_remaining: i64 = leases.iter().filter(|l| l["purpose"] == "CONTINGENCY").map(|l| l["remaining"].as_i64().unwrap_or(0)).sum();
            out.push(json!({ "seriesId": sid, "code": code, "terminalId": terminal, "status": status, "generation": gen, "lastIssued": last, "remaining": remaining, "contingencyRemaining": contingency_remaining, "leases": leases }));
        }
        Ok(json!({ "series": out, "restoreEpoch": self.restore_epoch()? }))
    }
}
